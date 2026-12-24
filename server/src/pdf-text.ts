import {
  decodePDFRawStream,
  PDFArray,
  PDFContentStream,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFStream,
  type PDFContext,
  type PDFObject,
  type PDFPage,
} from '@cantoo/pdf-lib'

import { builtInWidth } from './fonts.ts'

type Matrix = [number, number, number, number, number, number]
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]
const multiply = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[1] * b[2],
  a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2],
  a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4],
  a[4] * b[1] + a[5] * b[3] + b[5],
]

/** An operand: a number, a string's bytes, an array, or anything else as written. */
type Operand = number | Uint8Array | Operand[] | { raw: string }
interface Operation {
  operator: string
  operands: Operand[]
  start: number
  end: number
}

const latin1 = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1')
const SPACE = /[\0\t\n\f\r ]/
const DELIMITER = /[\0\t\n\f\r ()<>[\]{}/%]/

/** A content stream's operations, each with where it is written. */
function* operations(source: string): Generator<Operation> {
  let at = 0

  const skipSpace = () => {
    while (at < source.length) {
      if (SPACE.test(source[at]!)) at++
      else if (source[at] === '%')
        while (at < source.length && !/[\r\n]/.test(source[at]!)) at++
      else return
    }
  }
  const literal = (): Uint8Array => {
    const bytes: number[] = []
    const escapes: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12 }
    let depth = 1
    for (at++; at < source.length; at++) {
      const char = source[at]!
      if (char === '(') depth++
      if (char === ')' && --depth === 0) {
        at++
        break
      }
      if (char !== '\\') {
        bytes.push(char.charCodeAt(0))
        continue
      }
      const next = source[++at] ?? ''
      const octal = /^[0-7]{1,3}/.exec(source.slice(at, at + 3))
      if (octal) {
        bytes.push(parseInt(octal[0], 8) & 255)
        at += octal[0].length - 1
      } else if (next === '\r') {
        if (source[at + 1] === '\n') at++
      } else if (next !== '\n') {
        bytes.push(escapes[next] ?? next.charCodeAt(0))
      }
    }
    return Uint8Array.from(bytes)
  }
  const hex = (): Uint8Array => {
    const end = source.indexOf('>', at)
    const digits = source.slice(at + 1, end).replace(/[^0-9a-f]/gi, '')
    at = end < 0 ? source.length : end + 1
    return Uint8Array.from(
      Buffer.from(digits + (digits.length % 2 ? '0' : ''), 'hex'),
    )
  }
  const dictionary = (): Operand => {
    const start = at
    at += 2
    while (at < source.length && !source.startsWith('>>', at)) {
      skipSpace()
      if (source.startsWith('>>', at)) break
      operand()
    }
    at += 2
    return { raw: source.slice(start, at) }
  }
  const operand = (): Operand => {
    skipSpace()
    const char = source[at]
    if (char === '(') return literal()
    if (char === '<') return source[at + 1] === '<' ? dictionary() : hex()
    if (char === '[') {
      const items: Operand[] = []
      at++
      for (skipSpace(); at < source.length && source[at] !== ']'; skipSpace())
        items.push(operand())
      at++
      return items
    }
    const start = at++
    while (at < source.length && !DELIMITER.test(source[at]!)) at++
    const raw = source.slice(start, at)
    return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(raw) ? Number(raw) : { raw }
  }

  let operands: Operand[] = []
  let start = 0
  for (;;) {
    skipSpace()
    if (at >= source.length) return
    if (!operands.length) start = at
    const value = operand()
    if (
      typeof value === 'number' ||
      value instanceof Uint8Array ||
      Array.isArray(value) ||
      /^(\/|<<|true$|false$|null$)/.test(value.raw)
    ) {
      operands.push(value)
      continue
    }
    if (value.raw === 'ID') {
      const end = /[\0\t\n\f\r ]EI(?=[\0\t\n\f\r ]|$)/g
      end.lastIndex = at
      at = end.exec(source) ? end.lastIndex : source.length
    }
    yield { operator: value.raw, operands, start, end: at }
    operands = []
  }
}

interface Font {
  name: string
  bytesPerCode: 1 | 2
  text(code: number): string
  /** In thousandths of the font size. */
  width(code: number): number
}

// Windows-1252's own characters between 0x80 and 0x9f.
const WIN_ANSI = '€\ufffd‚ƒ„…†‡ˆ‰Š‹Œ\ufffdŽ\ufffd\ufffd‘’“”•–—˜™š›œ\ufffdžŸ'

const MAC_ROMAN = new TextDecoder('macintosh')

function toUnicode(cmap: string): Map<number, string> {
  const map = new Map<number, string>()
  const text = (digits: string) =>
    Buffer.from(digits.length % 4 ? digits.padStart(4, '0') : digits, 'hex')
      .swap16()
      .toString('utf16le')
  for (const [, body] of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const [, code, to] of body!.matchAll(
      /<([0-9a-f]+)>\s*<([0-9a-f]+)>/gi,
    ))
      map.set(parseInt(code!, 16), text(to!))
  }
  for (const [, body] of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const [, from, to, single, list] of body!.matchAll(
      /<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*(?:<([0-9a-f]+)>|\[([^\]]*)\])/gi,
    )) {
      const first = parseInt(from!, 16)
      const last = Math.min(parseInt(to!, 16), first + 0xffff)
      const items = list?.match(/[0-9a-f]+/gi)
      const base = single && text(single)
      for (let code = first; code <= last; code++) {
        const item = items?.[code - first]
        if (item) map.set(code, text(item))
        else if (base)
          map.set(
            code,
            base.slice(0, -1) +
              String.fromCharCode(
                base.charCodeAt(base.length - 1) + code - first,
              ),
          )
      }
    }
  }
  return map
}

function readFont(context: PDFContext, dict: PDFDict): Font {
  const look = (from: PDFDict, key: string) =>
    context.lookup(from.get(PDFName.of(key)))
  const numberOf = (value: PDFObject | undefined) => {
    const number = context.lookup(value)
    return number instanceof PDFNumber ? number.asNumber() : undefined
  }
  const name = look(dict, 'BaseFont')?.toString().slice(1) ?? ''
  const cmap = look(dict, 'ToUnicode')
  const unicode =
    cmap instanceof PDFRawStream
      ? toUnicode(latin1(decodePDFRawStream(cmap).decode()))
      : new Map<number, string>()

  const encoding = look(dict, 'Encoding')
  const descendants = look(dict, 'DescendantFonts')
  if (descendants instanceof PDFArray) {
    const font = context.lookup(descendants.get(0))
    const widths = new Map<number, number>()
    let standard = 1000
    if (font instanceof PDFDict) {
      standard = numberOf(font.get(PDFName.of('DW'))) ?? 1000
      const list = look(font, 'W')
      if (list instanceof PDFArray) {
        for (let i = 0; i < list.size();) {
          const first = numberOf(list.get(i)) ?? 0
          const second = context.lookup(list.get(i + 1))
          if (second instanceof PDFArray) {
            for (let j = 0; j < second.size(); j++)
              widths.set(first + j, numberOf(second.get(j)) ?? standard)
            i += 2
          } else {
            const last = Math.min(
              numberOf(list.get(i + 1)) ?? first,
              first + 0xffff,
            )
            for (let code = first; code <= last; code++)
              widths.set(code, numberOf(list.get(i + 2)) ?? standard)
            i += 3
          }
        }
      }
    }
    return {
      name,
      bytesPerCode: 2,
      text: code =>
        encoding === PDFName.of('Identity-H')
          ? (unicode.get(code) ?? '\ufffd')
          : '\ufffd',
      width: code => widths.get(code) ?? standard,
    }
  }

  const first = numberOf(dict.get(PDFName.of('FirstChar'))) ?? 0
  const widths = look(dict, 'Widths')
  const descriptor = look(dict, 'FontDescriptor')
  const winAnsi = encoding === PDFName.of('WinAnsiEncoding')
  const macRoman = encoding === PDFName.of('MacRomanEncoding')
  const missing =
    (descriptor instanceof PDFDict &&
      numberOf(descriptor.get(PDFName.of('MissingWidth')))) ||
    0
  const text = (code: number) =>
    unicode.get(code) ??
    (macRoman
      ? MAC_ROMAN.decode(Uint8Array.of(code))
      : !winAnsi
        ? '\ufffd'
        : code >= 0x80 && code < 0xa0
          ? WIN_ANSI[code - 0x80]!
          : String.fromCharCode(code))

  return {
    name,
    bytesPerCode: 1,
    text,
    width: code =>
      widths instanceof PDFArray
        ? ((code >= first ? numberOf(widths.get(code - first)) : undefined) ??
          missing)
        : builtInWidth(name, text(code)),
  }
}

/** One drawn character, where it sits on the page, and where it is written. */
export interface Glyph {
  text: string
  x: number
  y: number
  end: number
  size: number
  font: Font
  /** Operators that set its fill colour, or empty for black. */
  color: string
  upright: boolean
  /** The code's location and advance in TJ units, absent inside a form. */
  source?: { operation: number; index: number; advance: number }
}

interface TextState {
  matrix: Matrix
  color: string
  font?: Font
  size: number
  character: number
  word: number
  scale: number
  leading: number
  rise: number
}

const COLORS = new Set(['g', 'rg', 'k', 'cs', 'sc', 'scn'])
const SHOWS = new Set(['Tj', 'TJ', "'", '"'])

const written = (operand: Operand): string =>
  typeof operand === 'number'
    ? String(+operand.toFixed(4))
    : operand instanceof Uint8Array
      ? `<${Buffer.from(operand).toString('hex')}>`
      : Array.isArray(operand)
        ? `[${operand.map(written).join(' ')}]`
        : operand.raw

const streamText = (stream: PDFObject | undefined): string =>
  stream instanceof PDFRawStream
    ? latin1(decodePDFRawStream(stream).decode())
    : stream instanceof PDFContentStream
      ? latin1(stream.getUnencodedContents())
      : ''

/** A page's text in the order it is drawn, and the page without some of it. */
export function pageText(page: PDFPage) {
  const { context } = page.doc
  const contents = context.lookup(page.node.get(PDFName.of('Contents')))
  const source =
    contents instanceof PDFArray
      ? contents
          .asArray()
          .map(ref => streamText(context.lookup(ref)))
          .join('\n')
      : streamText(contents)
  const parsed = [...operations(source)]
  const glyphs: Glyph[] = []
  const fonts = new Map<PDFDict, Font>()
  let unreadable = false

  const resource = (from: PDFDict | undefined, kind: string, name: string) => {
    const group = context.lookup(from?.get(PDFName.of(kind)))
    return group instanceof PDFDict
      ? context.lookup(group.get(PDFName.of(name)))
      : undefined
  }

  const read = (
    list: readonly Operation[],
    resources: PDFDict | undefined,
    outer: TextState,
    depth: number,
  ) => {
    let state = { ...outer }
    let text: Matrix = IDENTITY
    let line: Matrix = IDENTITY
    const stack: TextState[] = []
    const number = (value: Operand | undefined) =>
      typeof value === 'number' ? value : 0
    const matrix = (values: Operand[]) =>
      Array.from({ length: 6 }, (_, i) => number(values[i])) as Matrix
    const move = (x: number, y: number) => {
      line = multiply([1, 0, 0, 1, x, y], line)
      text = line
    }
    const show = (items: Operand[], operation: number) => {
      const { font, size, scale } = state
      if (!font) {
        unreadable ||= items.some(
          item => item instanceof Uint8Array && !!item.length,
        )
        return
      }
      let index = 0
      for (const item of items) {
        if (typeof item === 'number') {
          text = multiply([1, 0, 0, 1, (-item / 1000) * size * scale, 0], text)
          continue
        }
        if (!(item instanceof Uint8Array)) continue
        unreadable ||= item.length % font.bytesPerCode !== 0
        for (
          let i = 0;
          i + font.bytesPerCode <= item.length;
          i += font.bytesPerCode
        ) {
          const code =
            font.bytesPerCode === 2 ? item[i]! * 256 + item[i + 1]! : item[i]!
          const spacing =
            state.character +
            (font.bytesPerCode === 1 && code === 32 ? state.word : 0)
          const width = font.width(code)
          const drawn = (width / 1000) * size * scale
          const at = multiply(
            multiply([1, 0, 0, 1, 0, state.rise], text),
            state.matrix,
          )
          const character = font.text(code)
          unreadable ||= character.includes('\ufffd')
          glyphs.push({
            text: character,
            x: at[4],
            y: at[5],
            end: at[4] + drawn * at[0],
            size: size * at[3],
            font,
            color: state.color,
            upright:
              Math.abs(at[1]) < 1e-3 &&
              Math.abs(at[2]) < 1e-3 &&
              at[0] * scale > 0 &&
              size * at[3] > 0,
            ...(depth === 0 && {
              source: {
                operation,
                index,
                advance: width + (size ? (spacing * 1000) / size : 0),
              },
            }),
          })
          index++
          text = multiply([1, 0, 0, 1, drawn + spacing * scale, 0], text)
        }
      }
    }
    for (const [i, { operator, operands }] of list.entries()) {
      const [a, b] = operands
      if (COLORS.has(operator)) {
        const set = `${operands.map(written).join(' ')} ${operator}`
        state.color =
          operator === 'sc' || operator === 'scn'
            ? `${state.color.split('\n').find(l => l.endsWith(' cs')) ?? ''}\n${set}`
            : set
        continue
      }
      switch (operator) {
        case 'q':
          stack.push({ ...state })
          break
        case 'Q':
          state = stack.pop() ?? state
          break
        case 'cm':
          state.matrix = multiply(matrix(operands), state.matrix)
          break
        case 'BT':
          text = line = IDENTITY
          break
        case 'Tf': {
          const name = a && typeof a === 'object' && 'raw' in a ? a.raw : ''
          const dict = resource(resources, 'Font', name.slice(1))
          if (dict instanceof PDFDict) {
            state.font = fonts.get(dict) ?? readFont(context, dict)
            fonts.set(dict, state.font)
          } else {
            state.font = undefined
          }
          state.size = number(b)
          break
        }
        case 'Tc':
          state.character = number(a)
          break
        case 'Tw':
          state.word = number(a)
          break
        case 'Tz':
          state.scale = number(a) / 100
          break
        case 'TL':
          state.leading = number(a)
          break
        case 'Ts':
          state.rise = number(a)
          break
        case 'Td':
          move(number(a), number(b))
          break
        case 'TD':
          state.leading = -number(b)
          move(number(a), number(b))
          break
        case 'Tm':
          text = line = matrix(operands)
          break
        case 'T*':
          move(0, -state.leading)
          break
        case 'Tj':
          show(operands, i)
          break
        case 'TJ':
          show(Array.isArray(a) ? a : [], i)
          break
        case "'":
          move(0, -state.leading)
          show(operands, i)
          break
        case '"':
          state.word = number(a)
          state.character = number(b)
          move(0, -state.leading)
          show(operands.slice(2), i)
          break
        case 'Do': {
          const name = a && typeof a === 'object' && 'raw' in a ? a.raw : ''
          const form = resource(resources, 'XObject', name.slice(1))
          if (
            depth < 8 &&
            form instanceof PDFStream &&
            form.dict.get(PDFName.of('Subtype')) === PDFName.of('Form')
          ) {
            const own = context.lookup(form.dict.get(PDFName.of('Matrix')))
            const inner =
              own instanceof PDFArray
                ? matrix(
                    own
                      .asArray()
                      .map(v => (v instanceof PDFNumber ? v.asNumber() : 0)),
                  )
                : IDENTITY
            const nested = context.lookup(
              form.dict.get(PDFName.of('Resources')),
            )
            read(
              [...operations(streamText(form))],
              nested instanceof PDFDict ? nested : resources,
              { ...state, matrix: multiply(inner, state.matrix) },
              depth + 1,
            )
          }
          break
        }
      }
    }
  }
  read(
    parsed,
    page.node.Resources(),
    {
      matrix: IDENTITY,
      color: '',
      size: 0,
      character: 0,
      word: 0,
      scale: 1,
      leading: 0,
      rise: 0,
    },
    0,
  )

  /** Takes the glyphs out of the page, leaving everything else where it was. */
  const erase = (removed: Iterable<Glyph>) => {
    const byOperation = new Map<number, Map<number, Glyph>>()
    for (const glyph of removed) {
      if (!glyph.source) continue
      const { operation, index } = glyph.source
      const indexes = byOperation.get(operation) ?? new Map<number, Glyph>()
      indexes.set(index, glyph)
      byOperation.set(operation, indexes)
    }
    let output = ''
    let at = 0
    for (const [i, { operator, operands, start, end }] of parsed.entries()) {
      const gone = byOperation.get(i)
      if (!gone || !SHOWS.has(operator)) continue
      const items = (
        operator === 'TJ' ? operands[0] : operands.slice(-1)
      ) as Operand[]
      const [any] = gone.values()
      const { font } = any!
      let index = 0
      const kept = items.flatMap((item): Operand[] => {
        if (!(item instanceof Uint8Array)) return [item]
        const parts: Operand[] = []
        for (let j = 0; j < item.length; j += font.bytesPerCode) {
          const code = item.subarray(j, j + font.bytesPerCode)
          const removed = gone.get(index++)?.source
          parts.push(removed ? -removed.advance : code)
        }
        return parts
      })
      const before =
        operator === "'"
          ? 'T* '
          : operator === '"'
            ? `${written(operands[0]!)} Tw ${written(operands[1]!)} Tc T* `
            : ''
      output += `${source.slice(at, start)}${before}${written(kept)} TJ`
      at = end
    }
    const open = parsed.reduce(
      (depth, { operator }) =>
        operator === 'q' ? depth + 1 : operator === 'Q' ? depth - 1 : depth,
      0,
    )
    // What is drawn next must start from the page's own coordinates.
    output = `q\n${output}${source.slice(at)}${'\nQ'.repeat(Math.max(open, 0) + 1)}\n`
    page.node.set(
      PDFName.of('Contents'),
      context.register(context.flateStream(Buffer.from(output, 'latin1'))),
    )
  }

  return { glyphs, erase, unreadable }
}
