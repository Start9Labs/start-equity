import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  decodePDFRawStream,
  degrees,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  rgb,
  StandardFonts,
} from '@cantoo/pdf-lib'
import * as fontkit from 'fontkit'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { fillPdf, readFields } from './fill-pdf.ts'
import { pageText } from './pdf-text.ts'

const font = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../fonts/${name}.ttf`, import.meta.url)))

/** A page whose content stream is written by hand, with a simple font /F1 and an embedded /F2. */
async function pdf(content: string) {
  const document = await PDFDocument.create()
  document.registerFontkit(fontkit)
  const page = document.addPage([400, 400])
  const simple = await document.embedFont(font('LiberationSerif-Bold'))
  page.node.setFontDictionary(PDFName.of('F1'), simple.ref)
  const hex = (text: string) => simple.encodeText(text).toString()
  page.node.set(
    PDFName.of('Contents'),
    document.context.register(
      document.context.flateStream(
        content.replace(/«([^»]*)»/g, (_, text: string) => hex(text)),
      ),
    ),
  )
  return document.save()
}

async function read(bytes: Uint8Array) {
  const [page] = (await PDFDocument.load(bytes)).getPages()
  return pageText(page!).glyphs
}
const textOf = async (bytes: Uint8Array) =>
  (await read(bytes)).map(g => g.text).join('')
/** Where a run of text starts and ends, and its size. */
async function find(bytes: Uint8Array, text: string) {
  const glyphs = await read(bytes)
  const at = glyphs
    .map(g => g.text)
    .join('')
    .indexOf(text)
  assert.ok(at >= 0, `${text} is not on the page`)
  const own = glyphs.slice(at, at + text.length)
  return {
    x: own[0]!.x,
    y: own[0]!.y,
    end: own.at(-1)!.end,
    size: own[0]!.size,
    font: own[0]!.font.name,
    color: own[0]!.color,
  }
}
const near = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 0.01, `${actual} ≠ ${expected}`)
const values = (fields: Record<string, string>) =>
  new Map(Object.entries(fields))

/** A page's text with where each run starts, as Mozilla's reader sees it. */
async function independently(bytes: Uint8Array) {
  const document = await getDocument({
    data: new Uint8Array(bytes),
    verbosity: 0,
  }).promise
  const { items } = await (await document.getPage(1)).getTextContent()
  return items.flatMap(item =>
    'str' in item && item.str.trim()
      ? [
          {
            text: item.str.trim(),
            x: Number(item.transform[4]),
            y: Number(item.transform[5]),
          },
        ]
      : [],
  )
}

describe('filling a PDF', () => {
  test('replaces a field split across strings and leaves the text around it in place', async () => {
    const file = await pdf(
      'BT /F1 12 Tf 20 300 Td [«To {{hol» 30 «der_»] TJ «name}} of » Tj «Acme» Tj ET',
    )
    assert.deepEqual(await readFields(file), ['holder_name'])
    const acme = await find(file, 'Acme')
    const filled = await fillPdf(file, values({ holder_name: 'Zoë Li' }))
    const text = await textOf(filled)
    assert.equal(text, 'To  of AcmeZoë Li')
    near((await find(filled, 'Acme')).x, acme.x)
    const value = await find(filled, 'Zoë Li')
    near(value.x, (await find(file, '{{')).x)
    near(value.y, 300)
    assert.match(value.font, /LiberationSerif-Bold/)
  })

  test('leaves text after a letter-spaced field in place', async () => {
    const file = await pdf(
      'BT /F1 12 Tf 2 Tc 20 300 Td «{{quantity}} shares» Tj ET',
    )
    const filled = await fillPdf(file, values({ quantity: '42' }))
    near((await find(filled, 'shares')).x, (await find(file, 'shares')).x)
  })

  test('keeps the field’s colour, page transform and size', async () => {
    const file = await pdf(
      'q 2 0 0 2 10 20 cm 0 0 1 rg BT /F1 10 Tf 5 50 Td «{{quantity}}» Tj ET Q q',
    )
    const { x, y, size, color } = await find(
      await fillPdf(file, values({ quantity: '5' })),
      '5',
    )
    near(x, 20)
    near(y, 120)
    near(size, 20)
    assert.equal(color, '0 0 1 rg')
  })

  test('shrinks a long value to its field, no smaller than 8 points, then refuses it', async () => {
    const file = await pdf(
      'BT /F1 12 Tf 20 300 Td «{{holder_name}} shall» Tj ET',
    )
    const room = await find(file, '{{holder_name}}')
    const name = 'Maximilian Stone'
    const value = await find(
      await fillPdf(file, values({ holder_name: name })),
      name,
    )
    assert.ok(value.size < 12 && value.size >= 8, String(value.size))
    assert.ok(value.end <= room.end + 0.01)
    await assert.rejects(
      fillPdf(file, values({ holder_name: 'Alexandria Montgomery-Stone' })),
      /doesn't fit \{\{holder_name\}\} on page 1\. Widen the field with underscores/,
    )
    const padded = await pdf(
      'BT /F1 12 Tf 20 300 Td «{{holder_name________________}} shall» Tj ET',
    )
    const wide = await find(
      await fillPdf(
        padded,
        values({ holder_name: 'Alexandria Montgomery-Stone' }),
      ),
      'Alexandria',
    )
    assert.equal(wide.size, 12)
  })

  test('a template’s own small print stays its size', async () => {
    const file = await pdf('BT /F1 6 Tf 20 300 Td «{{quantity}}» Tj ET')
    const { size } = await find(
      await fillPdf(file, values({ quantity: '10' })),
      '10',
    )
    assert.equal(size, 6)
  })

  test('a field over several lines wraps its value inside each', async () => {
    const file = await pdf(
      'BT /F1 12 Tf 14 TL 20 300 Td «{{vesting______________» Tj T* «________}} end» Tj ET',
    )
    assert.deepEqual(await readFields(file), ['vesting'])
    const filled = await fillPdf(
      file,
      values({ vesting: 'Monthly over the first four years' }),
    )
    const last = await find(filled, 'years')
    near(last.y, 286)
    near((await find(filled, 'Monthly')).y, 300)
    assert.ok(last.end <= (await find(file, ' end')).x + 0.01)
  })

  test('reads the ways a program can show text', async () => {
    const file = await pdf(
      'BT /F1 12 Tf 14 TL 20 300 Td «{{a}}» \' 0 0 «{{b}}» " 90 Tz 1 0 0 1 50 100 Tm «{{c}}» Tj ET % {{d}}\nBI /W 1 /H 1 ID {{e}} EI',
    )
    assert.deepEqual(await readFields(file), ['a', 'b', 'c'])
    const filled = await fillPdf(file, values({ a: 'X', b: 'Y', c: 'Z' }))
    near((await find(filled, 'X')).y, 286)
    near((await find(filled, 'Y')).y, 272)
    near((await find(filled, 'Z')).x, 50)
  })

  test('reads a built-in font, which carries neither a character map nor widths', async () => {
    const document = await PDFDocument.create()
    const page = document.addPage()
    page.drawText('Dear {{holder_name}}', {
      font: await document.embedFont(StandardFonts.Helvetica),
      color: rgb(1, 0, 0),
    })
    const file = await document.save()
    assert.deepEqual(await readFields(file), ['holder_name'])
    const { x, end } = await find(file, '{{holder_name}}')
    const helvetica = await document.embedFont(StandardFonts.Helvetica)
    near(
      (end - x) / 100,
      helvetica.widthOfTextAtSize('{{holder_name}}', 24) / 100,
    )
  })

  test('a LibreOffice export reads the same around its values in another reader', async () => {
    const file = readFileSync(
      fileURLToPath(new URL('./fixture/libreoffice.pdf', import.meta.url)),
    )
    assert.deepEqual(await readFields(file), [
      'company_name',
      'holder_name',
      'security_id',
      'issue_date',
      'custom_job_title',
    ])
    const fields = {
      company_name: 'Acme, Inc.',
      holder_name: 'Zoë Müller',
      security_id: 'CS-1',
      issue_date: 'March 1, 2026',
      custom_job_title: 'Engineer',
    }
    const filled = await independently(await fillPdf(file, values(fields)))
    const around = (await independently(file)).filter(
      item => !/[{}_]{2}/.test(item.text),
    )
    for (const item of around)
      assert.ok(
        filled.some(
          other =>
            other.text === item.text &&
            Math.abs(other.x - item.x) < 0.1 &&
            Math.abs(other.y - item.y) < 0.1,
        ),
        `${item.text} moved`,
      )
    const text = filled.map(item => item.text).join('\n')
    for (const value of Object.values(fields)) assert.ok(text.includes(value))
    assert.doesNotMatch(text, /[{}]/)
  })

  test('nothing in the filled file still spells a field', async () => {
    const file = await PDFDocument.create()
    file.addPage().drawText('Dear {{holder_name}}')
    const filled = await PDFDocument.load(
      await fillPdf(await file.save(), values({ holder_name: 'Al' })),
    )
    for (const [, object] of filled.context.enumerateIndirectObjects()) {
      if (!(object instanceof PDFRawStream)) continue
      const written = Buffer.from(decodePDFRawStream(object).decode())
      assert.doesNotMatch(written.toString('latin1'), /\{\{|7b7b/i)
    }
  })

  test('refuses to fill a PDF whose text can’t be read', async () => {
    const document = await PDFDocument.load(
      await pdf('BT /F1 12 Tf 20 300 Td «{{quantity}}» Tj ET'),
    )
    const fonts = document
      .getPage(0)
      .node.Resources()!
      .lookup(PDFName.of('Font'), PDFDict)
    fonts.lookup(PDFName.of('F1'), PDFDict).delete(PDFName.of('ToUnicode'))
    const file = await document.save()
    await assert.rejects(readFields(file), /unreadable text/)
    await assert.rejects(
      fillPdf(file, values({ quantity: '5' })),
      /unreadable text/,
    )
  })

  test('reads the Mac encoding, and takes jobs that arrive together in turn', async () => {
    const document = await PDFDocument.create()
    const page = document.addPage()
    page.drawText('Caf\u00e9 {{quantity}}', {
      font: await document.embedFont(StandardFonts.Helvetica),
    })
    const file = await PDFDocument.load(await document.save())
    const fonts = file
      .getPage(0)
      .node.Resources()!
      .lookup(PDFName.of('Font'), PDFDict)
    fonts
      .lookup(fonts.keys()[0]!, PDFDict)
      .set(PDFName.of('Encoding'), PDFName.of('MacRomanEncoding'))
    const bytes = await file.save()
    assert.deepEqual(
      await Promise.all([1, 2, 3].map(() => readFields(bytes))),
      [['quantity'], ['quantity'], ['quantity']],
    )
    // 0xe9 is é in Windows' encoding and È in the Mac's.
    assert.match(await textOf(bytes), /^CafÈ /)
  })

  test('refuses what it can’t fill exactly', async () => {
    const show = (text: string) => pdf(`BT /F1 12 Tf 20 300 Td «${text}» Tj ET`)
    await assert.rejects(readFields(Buffer.from('PK')), /must be a PDF/)
    await assert.rejects(readFields(Buffer.from('%PDF-1.7 x')), /damaged/)
    await assert.rejects(
      readFields(await show('{{holder name!}}')),
      /must look like/,
    )
    await assert.rejects(readFields(await show('{{holder')), /must look like/)
    await assert.rejects(
      fillPdf(await show('{{price}}'), values({})),
      /\{\{price\}\} has no value/,
    )
    await assert.rejects(
      fillPdf(await show('{{price}}'), values({ price: '株' })),
      /no font with “株”/,
    )
    const turned = await PDFDocument.create()
    turned.addPage().drawText('{{price}}', { rotate: degrees(90) })
    await assert.rejects(readFields(await turned.save()), /must be level text/)
    const inner = await PDFDocument.load(await show('{{price}}'))
    const outer = await PDFDocument.create()
    const [embedded] = await outer.embedPdf(inner)
    outer.addPage().drawPage(embedded!)
    await assert.rejects(
      readFields(await outer.save()),
      /inside an embedded drawing/,
    )
  })
})
