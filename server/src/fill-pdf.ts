import { readFile } from 'node:fs/promises'
import {
  isMainThread,
  parentPort,
  Worker,
  workerData,
} from 'node:worker_threads'
import {
  beginText,
  endText,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFOperator,
  PDFRef,
  PDFStream,
  popGraphicsState,
  pushGraphicsState,
  setFontAndSize,
  setTextMatrix,
  showText,
  type PDFFont,
  type PDFObject,
  type PDFPage,
} from '@cantoo/pdf-lib'
import * as fontkit from 'fontkit'
import { fontFile, substitute } from './fonts.ts'
import { pageText, type Glyph } from './pdf-text.ts'

/** The smallest a value is drawn to fit its field, unless the template's own text is smaller. */
const MIN_SIZE = 8

/** Why a template can't be read or filled, in words for the admin who uploaded it. */
export class TemplateError extends Error {}

/** One line a field takes up: a value drawn here touches nothing else. */
interface Room {
  x: number
  y: number
  width: number
}

interface Field {
  name: string
  page: number
  size: number
  font: string
  color: string
  rooms: Room[]
}

const sameLine = (a: Glyph, b: Glyph) =>
  Math.abs(a.y - b.y) < Math.max(a.size, b.size) * 0.2

/** Where each field sits, and the characters that spell it. */
function findFields(glyphs: readonly Glyph[], page: number) {
  let text = ''
  const owners: Glyph[] = []
  for (const glyph of glyphs) {
    text += glyph.text
    for (let i = 0; i < glyph.text.length; i++) owners.push(glyph)
  }
  const erased: Glyph[] = []
  const fields: Field[] = []
  const rest = text.replace(
    /\{\{([^{}]*)\}\}/g,
    (written: string, inner: string, at: number) => {
      const name = inner.replace(/\s/g, '').replace(/_+$/, '')
      if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) return written
      const own = [...new Set(owners.slice(at, at + written.length))]
      if (own.some(glyph => !glyph.upright))
        throw new TemplateError(
          `{{${name}}} on page ${page} must be level text, not turned or slanted`,
        )
      if (own.some(glyph => !glyph.source))
        throw new TemplateError(
          `{{${name}}} on page ${page} is inside an embedded drawing. Type it in the document itself.`,
        )
      const lines: Glyph[][] = []
      for (const glyph of own) {
        const line = lines.at(-1)
        if (line && sameLine(line[0]!, glyph)) line.push(glyph)
        else lines.push([glyph])
      }
      const first = own[0]!
      erased.push(...own)
      fields.push({
        name,
        page,
        size: first.size,
        font: first.font.name,
        color: first.color,
        rooms: lines.map(line => {
          const x = Math.min(...line.map(g => g.x))
          return {
            x,
            y: line[0]!.y,
            width: Math.max(...line.map(g => g.end)) - x,
          }
        }),
      })
      return ''
    },
  )
  const broken = /.{0,30}(\{\{|\}\}).{0,30}/s.exec(rest)
  if (broken)
    throw new TemplateError(
      `A field must look like {{holder_name}}. Check “${broken[0].trim()}” on page ${page}.`,
    )
  return { fields, erased }
}

async function open(bytes: Uint8Array): Promise<PDFDocument> {
  if (Buffer.from(bytes.subarray(0, 5)).toString('latin1') !== '%PDF-')
    throw new TemplateError(
      'The file must be a PDF. Export one from Word or LibreOffice.',
    )
  let document: PDFDocument
  try {
    document = await PDFDocument.load(bytes, {
      updateMetadata: false,
      throwOnInvalidObject: true,
    })
    document.getPages()
  } catch (error) {
    throw new TemplateError(
      /encrypted|password/i.test((error as Error).message)
        ? 'The PDF is password-protected. Export it without a password.'
        : 'The PDF is damaged',
    )
  }
  if (document.isEncrypted)
    throw new TemplateError(
      'The PDF is password-protected. Export it without a password.',
    )
  if (!document.getPageCount()) throw new TemplateError('The PDF has no pages')
  return document
}

const scan = (document: PDFDocument) =>
  document.getPages().map((page, i) => {
    const read = () => {
      try {
        return pageText(page)
      } catch {
        throw new TemplateError(`Page ${i + 1} can't be read`)
      }
    }
    const content = read()
    if (content.unreadable)
      throw new TemplateError(
        `Page ${i + 1} has unreadable text. Export it with embedded, selectable text, or choose Attach unchanged if it has no fields to fill.`,
      )
    return { page, content, ...findFields(content.glyphs, i + 1) }
  })

async function read(bytes: Uint8Array): Promise<string[]> {
  const pages = scan(await open(bytes))
  return [...new Set(pages.flatMap(p => p.fields.map(field => field.name)))]
}

/** Drops every object nothing refers to: replaced page contents would still spell their fields. */
function purge({ context }: PDFDocument) {
  const reached = new Set<PDFRef>()
  const pending: (PDFObject | undefined)[] = [
    context.trailerInfo.Root,
    context.trailerInfo.Info,
  ]
  while (pending.length) {
    const object = pending.pop()
    if (object instanceof PDFRef) {
      if (reached.has(object)) continue
      reached.add(object)
      pending.push(context.lookup(object))
    } else if (object instanceof PDFArray) {
      pending.push(...object.asArray())
    } else if (object instanceof PDFDict) {
      pending.push(...object.values())
    } else if (object instanceof PDFStream) {
      pending.push(object.dict)
    }
  }
  for (const [ref] of context.enumerateIndirectObjects())
    if (!reached.has(ref)) context.delete(ref)
}

/** The value broken over the field's lines, or undefined when it needs more room. */
function wrap(
  value: string,
  rooms: readonly Room[],
  width: (text: string) => number,
): string[] | undefined {
  const words = value.split(/\s+/).filter(Boolean)
  const lines = rooms.map(room => {
    let line = ''
    while (words.length) {
      const longer = line ? `${line} ${words[0]}` : words[0]!
      if (width(longer) > room.width) break
      line = longer
      words.shift()
    }
    return line
  })
  return words.length ? undefined : lines
}

function draw(page: PDFPage, font: PDFFont, field: Field, value: string) {
  const least = Math.min(field.size, MIN_SIZE)
  const fit = (size: number) =>
    wrap(value, field.rooms, text => font.widthOfTextAtSize(text, size))
  let size = field.size
  let lines = fit(size)
  while (!lines && size > least) {
    size = Math.max(size - 0.25, least)
    lines = fit(size)
  }
  if (!lines)
    throw new TemplateError(
      `“${value}” doesn't fit {{${field.name}}} on page ${field.page}. Widen the field with underscores, as in {{${field.name}________}}, and export the PDF again.`,
    )
  page.pushOperators(
    pushGraphicsState(),
    ...field.color
      .split('\n')
      .filter(Boolean)
      .map(set => PDFOperator.of(set as never)),
    beginText(),
    setFontAndSize(page.node.newFontDictionary(font.name, font.ref), size),
    ...lines.flatMap((line, i) => {
      const { x, y } = field.rooms[i]!
      return line
        ? [setTextMatrix(1, 0, 0, 1, x, y), showText(font.encodeText(line))]
        : []
    }),
    endText(),
    popGraphicsState(),
  )
}

async function fill(
  bytes: Uint8Array,
  values: ReadonlyMap<string, string>,
): Promise<Uint8Array> {
  const document = await open(bytes)
  document.registerFontkit(fontkit)
  const fonts = new Map<string, { font: PDFFont; drawable: Set<number> }>()
  for (const { page, content, fields, erased } of scan(document)) {
    if (!fields.length) continue
    content.erase(erased)
    for (const field of fields) {
      const value = values.get(field.name)
      if (value === undefined)
        throw new TemplateError(`{{${field.name}}} has no value`)
      const name = substitute(field.font)
      let entry = fonts.get(name)
      if (!entry) {
        const font = await document.embedFont(fontFile(name), { subset: true })
        entry = { font, drawable: new Set(font.getCharacterSet()) }
        fonts.set(name, entry)
      }
      const { font, drawable } = entry
      const undrawable = [...new Set(value)].filter(
        char => !/\s/.test(char) && !drawable.has(char.codePointAt(0)!),
      )
      if (undrawable.length)
        throw new TemplateError(
          `{{${field.name}}} can't be printed: StartEquity has no font with ${undrawable.map(c => `“${c}”`).join(', ')}`,
        )
      draw(page, font, field, value)
    }
  }
  // Embeds the fonts, so what they need is reachable too.
  await document.flush()
  purge(document)
  return document.save()
}

type Input = string | Uint8Array
type Task = { input: Input } & (
  | { kind: 'read' }
  | { kind: 'validate' }
  | { kind: 'fill'; values: ReadonlyMap<string, string> }
)
type Outcome<T> = { done: T } | { problem: string }

const TIMEOUT_MS = 30_000
let queue: Promise<unknown> = Promise.resolve()

async function runWorker<T>(task: Task): Promise<T> {
  const worker = new Worker(new URL(import.meta.url), {
    workerData: task,
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 512 },
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<T>((resolve, reject) => {
      timer = setTimeout(
        () => reject(new TemplateError('The PDF takes too long to process')),
        TIMEOUT_MS,
      )
      worker.once('message', (outcome: Outcome<T>) =>
        'done' in outcome
          ? resolve(outcome.done)
          : reject(new TemplateError(outcome.problem)),
      )
      worker.once('error', (error: NodeJS.ErrnoException) =>
        reject(
          error.code === 'ERR_WORKER_OUT_OF_MEMORY'
            ? new TemplateError('The PDF is too large to process')
            : error,
        ),
      )
      worker.once('exit', () =>
        reject(new TemplateError('PDF processing stopped before it finished')),
      )
    })
  } finally {
    clearTimeout(timer)
    await worker.terminate()
  }
}

/** Runs one PDF job at a time, each once the worker before it has exited. */
function inWorker<T>(task: Task): Promise<T> {
  const job = queue.then(() => runWorker<T>(task))
  queue = job.catch(() => {})
  return job
}

/** The fields a PDF names, each once. Refuses unreadable page text. */
export const readFields = (input: Input): Promise<string[]> =>
  inWorker({ kind: 'read', input })

/** Validates an unchanged attachment without interpreting its page text. */
export const validatePdf = (input: Input): Promise<void> =>
  inWorker({ kind: 'validate', input })

/** The PDF with each field's own text taken out and its value drawn in the room that leaves. */
export const fillPdf = async (
  input: Input,
  values: ReadonlyMap<string, string>,
): Promise<Buffer> =>
  Buffer.from(await inWorker<Uint8Array>({ kind: 'fill', input, values }))

async function work(task: Task) {
  const bytes =
    typeof task.input === 'string' ? await readFile(task.input) : task.input
  switch (task.kind) {
    case 'read':
      return read(bytes)
    case 'validate':
      await open(bytes)
      return
    case 'fill':
      return fill(bytes, task.values)
  }
}

if (!isMainThread && parentPort) {
  const port = parentPort
  work(workerData as Task).then(
    done => port.postMessage({ done }),
    (error: unknown) => {
      if (!(error instanceof TemplateError)) throw error
      port.postMessage({ problem: error.message })
    },
  )
}
