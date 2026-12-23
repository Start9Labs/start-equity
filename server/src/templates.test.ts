import assert from 'node:assert/strict'
import { test } from 'node:test'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { fillTemplate, readTemplate, TemplateError } from './templates.ts'

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const pack = (files: Record<string, string>) =>
  zipSync(
    Object.fromEntries(
      Object.entries(files).map(([name, text]) => [name, strToU8(text)]),
    ),
  )
const docx = (body: string, extra: Record<string, string> = {}) =>
  pack({
    'word/document.xml': `<w:document xmlns:w="${W}"><w:body>${body}</w:body></w:document>`,
    ...extra,
  })
const odt = (body: string) =>
  pack({
    mimetype: 'application/vnd.oasis.opendocument.text',
    'content.xml': `<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"><office:body><office:text>${body}</office:text></office:body></office:document-content>`,
  })
const run = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`
const part = (bytes: Uint8Array, name: string) =>
  strFromU8(unzipSync(bytes)[name]!)
const values = new Map([
  ['holder_name', 'Ada & Sons'],
  ['quantity', '1,000'],
])

test('fills a Word field split across runs, in the style of its first character', () => {
  const file = docx(
    `<w:p>${run('To {{hol')}<w:r><w:rPr><w:b/></w:rPr><w:t>der_</w:t></w:r>${run('name}}, {{ quantity }} shares')}</w:p>`,
  )
  assert.deepEqual(readTemplate(file), {
    format: 'docx',
    fields: ['holder_name', 'quantity'],
  })
  const xml = part(fillTemplate(file, values).bytes, 'word/document.xml')
  const texts = [...xml.matchAll(/<w:t[^>]*?(?:\/>|>([^<]*)<\/w:t>)/g)]
  assert.deepEqual(
    texts.map(m => m[1] ?? ''),
    ['To Ada &amp; Sons', '', ', 1,000 shares'],
  )
})

test('fills a LibreOffice field split across spans, with mimetype first and stored', () => {
  const file = odt(
    '<text:p>To {{<text:span>holder</text:span>_name}}!</text:p><text:h>{{quantity}}</text:h>',
  )
  assert.deepEqual(readTemplate(file), {
    format: 'odt',
    fields: ['holder_name', 'quantity'],
  })
  const { bytes } = fillTemplate(file, values)
  const text = part(bytes, 'content.xml').replace(/<[^>]+>/g, '|')
  assert.match(text, /To Ada &amp; Sons\|+!\|+1,000/)
  assert.equal(strFromU8(bytes.slice(30, 38)), 'mimetype')
  assert.equal(bytes[8], 0)
})

test('fills headers, footers and text boxes, each in its own paragraph', () => {
  const file = docx(
    `<w:p>${run('{{quantity}} ')}<w:r><w:txbxContent><w:p>${run('{{holder_name}}')}</w:p></w:txbxContent></w:r>${run('shares')}</w:p>`,
    {
      'word/footer1.xml': `<w:ftr xmlns:w="${W}"><w:p>${run('{{quantity}}')}</w:p></w:ftr>`,
    },
  )
  const { bytes } = fillTemplate(file, values)
  assert.match(part(bytes, 'word/footer1.xml'), />1,000</)
  assert.match(part(bytes, 'word/document.xml'), />1,000 <.*>Ada &amp; Sons</)
})

test('a value that looks like a field stays as typed', () => {
  const { bytes } = fillTemplate(
    docx(`<w:p>${run('{{holder_name}} {{quantity}}')}</w:p>`),
    new Map([
      ['holder_name', '{{quantity}}'],
      ['quantity', '5'],
    ]),
  )
  assert.match(part(bytes, 'word/document.xml'), />\{\{quantity\}\} 5</)
})

test('refuses fields that are malformed, split across paragraphs or without a value', () => {
  assert.throws(
    () => readTemplate(docx(`<w:p>${run('{{holder name}}')}</w:p>`)),
    /must look like/,
  )
  assert.throws(
    () =>
      readTemplate(
        docx(`<w:p>${run('{{holder_')}</w:p><w:p>${run('name}}')}</w:p>`),
      ),
    /must look like/,
  )
  assert.throws(
    () => fillTemplate(docx(`<w:p>${run('{{price}}')}</w:p>`), values),
    /\{\{price\}\} has no value/,
  )
})

test('refuses other files, macros and links to files outside the template', () => {
  for (const file of [strToU8('%PDF-1.7'), pack({ a: 'b' })])
    assert.throws(() => readTemplate(file), /\.docx or \.odt/)
  assert.throws(
    () => readTemplate(docx('<w:p/>', { 'word/vbaProject.bin': 'x' })),
    /macros/,
  )
  const rels = (type: string) =>
    docx('<w:p/>', {
      'word/_rels/document.xml.rels': `<Relationships><Relationship Type="x/${type}" Target="https://example.com" TargetMode="External"/></Relationships>`,
    })
  assert.throws(() => readTemplate(rels('image')), /links to a file/)
  assert.doesNotThrow(() => readTemplate(rels('hyperlink')))
  const image = (href: string) =>
    odt(`<text:p><draw:image xlink:href="${href}"/></text:p>`)
  assert.throws(
    () => readTemplate(image('file:///data/start-equity.db')),
    /links to a file/,
  )
  assert.throws(() => readTemplate(image('../secret.png')), TemplateError)
  assert.doesNotThrow(() => readTemplate(image('Pictures/logo.png')))
  assert.doesNotThrow(() =>
    readTemplate(
      odt(
        '<text:p><text:a xlink:href="https://example.com">x</text:a></text:p>',
      ),
    ),
  )
})
