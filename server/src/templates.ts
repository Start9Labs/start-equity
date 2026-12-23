import {
  DOMParser,
  XMLSerializer,
  type Document as XmlDocument,
  type Element,
  type Node,
  type Text,
} from '@xmldom/xmldom'
import { strToU8, unzipSync, zipSync, type Zippable } from 'fflate'

const MAX_UNPACKED_BYTES = 200 * 1024 * 1024

/** Why a template can't be read or filled, in words for the admin who uploaded it. */
export class TemplateError extends Error {}

interface Format {
  parts: RegExp
  paragraphs: ReadonlySet<string>
  /** Elements whose text the reader of the document sees; every element when absent. */
  text?: ReadonlySet<string>
  /** Elements whose content is not the document's own text. */
  skipped: ReadonlySet<string>
}

const FORMATS = {
  docx: {
    parts: /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/,
    paragraphs: new Set(['w:p']),
    text: new Set(['w:t']),
    skipped: new Set(['w:del', 'w:moveFrom']),
  },
  odt: {
    parts: /^(content|styles)\.xml$/,
    paragraphs: new Set(['text:p', 'text:h']),
    skipped: new Set(['office:annotation', 'text:tracked-changes']),
  },
} satisfies Record<string, Format>

export type TemplateFormat = keyof typeof FORMATS

const ELEMENT = 1
const TEXT = 3
const FIELD = /\{\{\s*([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g
const ODT_MIME = 'application/vnd.oasis.opendocument.text'

const isElement = (node: Node): node is Element => node.nodeType === ELEMENT
const isText = (node: Node): node is Text => node.nodeType === TEXT

function unpack(bytes: Uint8Array): Record<string, Uint8Array> {
  let total = 0
  try {
    return unzipSync(bytes, {
      filter: ({ originalSize }) => {
        total += originalSize
        if (total > MAX_UNPACKED_BYTES)
          throw new TemplateError('The template is too large when unpacked')
        return true
      },
    })
  } catch (error) {
    if (error instanceof TemplateError) throw error
    throw new TemplateError('The template must be a .docx or .odt file')
  }
}

const decode = (bytes: Uint8Array | undefined) =>
  bytes ? new TextDecoder().decode(bytes) : ''

function formatOf(files: Record<string, Uint8Array>): TemplateFormat {
  const names = Object.keys(files)
  const format = files['word/document.xml']
    ? 'docx'
    : files['content.xml'] && decode(files['mimetype']).trim() === ODT_MIME
      ? 'odt'
      : undefined
  if (!format)
    throw new TemplateError('The template must be a .docx or .odt file')
  if (names.some(name => /vbaProject|^(Basic|Scripts)\//i.test(name)))
    throw new TemplateError('The template must not contain macros')
  return format
}

function parse(name: string, bytes: Uint8Array): XmlDocument {
  try {
    return new DOMParser({
      onError: (level, message) => {
        if (level !== 'warning') throw new Error(message)
      },
    }).parseFromString(decode(bytes), 'text/xml')
  } catch {
    throw new TemplateError(`The template's ${name} is damaged`)
  }
}

const elements = (document: XmlDocument) =>
  Array.from(document.getElementsByTagName('*'))

/** The converter would read linked files and addresses, so a template carries everything it shows. */
function refuseLinks(
  format: TemplateFormat,
  files: Record<string, Uint8Array>,
) {
  for (const [name, bytes] of Object.entries(files)) {
    if (!(format === 'docx' ? /\.rels$/ : /\.xml$/).test(name)) continue
    const linked = elements(parse(name, bytes)).some(element =>
      format === 'docx'
        ? element.getAttribute('TargetMode') === 'External' &&
          !element.getAttribute('Type')?.endsWith('/hyperlink')
        : element.tagName !== 'text:a' &&
          /^(\/|\.\.|[a-z][a-z0-9+.-]*:)/i.test(
            element.getAttribute('xlink:href') ?? '',
          ),
    )
    if (linked)
      throw new TemplateError(
        'The template links to a file outside it. Embed the picture or section instead.',
      )
  }
}

function textNodes(format: Format, paragraph: Element): Text[] {
  const found: Text[] = []
  const visit = (parent: Element) => {
    for (const node of Array.from(parent.childNodes)) {
      if (isText(node)) {
        if (!format.text || format.text.has(parent.tagName)) found.push(node)
      } else if (
        isElement(node) &&
        !format.paragraphs.has(node.tagName) &&
        !format.skipped.has(node.tagName)
      ) {
        visit(node)
      }
    }
  }
  visit(paragraph)
  return found
}

/** Replaces each field in place, in the style of its first character, and returns the other text. */
function fillParagraph(nodes: Text[], value: (name: string) => string): string {
  const texts = nodes.map(node => node.data)
  const joined = texts.join('')
  const matches = [...joined.matchAll(FIELD)].map(match => ({
    from: match.index,
    to: match.index + match[0].length,
    text: value(match[1]!),
  }))
  if (matches.length) {
    let start = 0
    for (const [i, text] of texts.entries()) {
      const end = start + text.length
      let filled = ''
      let at = start
      for (const { from, to, text: replacement } of matches) {
        if (to <= start || from >= end) continue
        filled += text.slice(at - start, Math.max(from, start) - start)
        if (from >= start) filled += replacement
        at = Math.min(to, end)
      }
      filled += text.slice(at - start)
      if (filled !== text) {
        const node = nodes[i]!
        node.data = filled
        const parent = node.parentNode
        if (parent && isElement(parent) && parent.tagName === 'w:t')
          parent.setAttribute('xml:space', 'preserve')
      }
      start = end
    }
  }
  return joined.replaceAll(FIELD, '')
}

function process(bytes: Uint8Array, value: (name: string) => string) {
  const files = unpack(bytes)
  const format = formatOf(files)
  refuseLinks(format, files)
  const spec: Format = FORMATS[format]
  for (const [name, content] of Object.entries(files)) {
    if (!spec.parts.test(name)) continue
    const document = parse(name, content)
    for (const paragraph of elements(document)) {
      if (!spec.paragraphs.has(paragraph.tagName)) continue
      const rest = fillParagraph(textNodes(spec, paragraph), value)
      const broken = /.{0,30}(\{\{|\}\}).{0,30}/.exec(rest)
      if (broken)
        throw new TemplateError(
          `A field must look like {{holder_name}}. Check “${broken[0].trim()}”.`,
        )
    }
    files[name] = strToU8(new XMLSerializer().serializeToString(document))
  }
  return { format, files }
}

/** The fields a template names, each once. */
export function readTemplate(bytes: Uint8Array): {
  format: TemplateFormat
  fields: string[]
} {
  const fields = new Set<string>()
  const { format } = process(bytes, name => {
    fields.add(name)
    return ''
  })
  return { format, fields: [...fields] }
}

/** The template with every field replaced by its value. */
export function fillTemplate(
  bytes: Uint8Array,
  values: ReadonlyMap<string, string>,
): { format: TemplateFormat; bytes: Uint8Array } {
  const { format, files } = process(bytes, name => {
    const value = values.get(name)
    if (value === undefined) throw new TemplateError(`{{${name}}} has no value`)
    return value
  })
  const { mimetype, ...rest } = files
  const packed: Zippable = {
    // ODF requires mimetype first and uncompressed.
    ...(mimetype && { mimetype: [mimetype, { level: 0 }] }),
    ...rest,
  }
  return { format, bytes: zipSync(packed) }
}
