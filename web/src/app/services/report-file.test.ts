import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Decimal } from '@start-equity/engine'
import ExcelJS from 'exceljs'
import { reportXlsx } from './report-file.ts'

test('stores values beyond Excel precision as text', async () => {
  const bytes = await reportXlsx([
    {
      name: 'Exact amounts',
      headings: [],
      rows: [[new Decimal('1234567890123456'), new Decimal('0.0000001')]],
    },
  ])
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(bytes.buffer)
  const sheet = book.getWorksheet('Exact amounts')!
  assert.equal(sheet.getCell('A1').value, '1234567890123456')
  assert.equal(sheet.getCell('B1').value, 0.0000001)
})
