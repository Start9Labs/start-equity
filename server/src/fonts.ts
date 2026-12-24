import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as fontkit from 'fontkit'

const files = new Map<string, Uint8Array>()
export function fontFile(name: string): Uint8Array {
  const cached = files.get(name)
  if (cached) return cached
  const bytes = readFileSync(
    fileURLToPath(new URL(`../fonts/${name}.ttf`, import.meta.url)),
  )
  files.set(name, bytes)
  return bytes
}

/** The bundled font closest to the template's: serif or sans, bold and italic alike. */
export function substitute(name: string): string {
  const serif =
    /times|serif|roman|georgia|garamond|cambria|book|palatino|century|minion|caslon|baskerville|charter|caladea|tinos/i
  const family = serif.test(name.replace(/sans-?serif/i, '')) ? 'Serif' : 'Sans'
  const bold = /bold|black|heavy|demi/i.test(name) ? 'Bold' : ''
  const italic = /italic|oblique/i.test(name) ? 'Italic' : ''
  return `Liberation${family}-${`${bold}${italic}` || 'Regular'}`
}

const metrics = new Map<string, fontkit.Font>()

/**
 * A character's width in one of PDF's built-in fonts, in thousandths of its size. The bundled
 * fonts share Helvetica's and Times's widths.
 */
export function builtInWidth(name: string, text: string): number {
  if (/courier/i.test(name)) return 600
  const file = substitute(name)
  let font = metrics.get(file)
  if (!font) {
    font = fontkit.create(Buffer.from(fontFile(file))) as fontkit.Font
    metrics.set(file, font)
  }
  const { advanceWidth } = font.glyphForCodePoint(text.codePointAt(0) ?? 0)
  return (advanceWidth / font.unitsPerEm) * 1000
}
