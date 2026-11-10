import assert from 'node:assert/strict'
import { test } from 'node:test'
import ExcelJS from 'exceljs'
import { decodeWorkbook } from './decode.ts'

test('decodes cells as the engine reads them', async () => {
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet('Ownership')
  sheet.getCell('A1').value = 'Example Robotics, Inc.'
  sheet.getCell('B1').value = 0.00001
  sheet.getCell('C1').value = 1e-7
  sheet.getCell('D1').value = 1458.3500000000001
  sheet.getCell('E1').value = new Date(Date.UTC(2024, 3, 15))
  sheet.getCell('F1').value = { formula: '(200000)' }
  sheet.getCell('G1').value = {
    richText: [{ text: 'Series ' }, { text: 'Seed' }],
  }
  sheet.getCell('A3').value = 12
  const data = await book.xlsx.writeBuffer()

  assert.deepEqual(await decodeWorkbook(data as ArrayBuffer), {
    sheets: [
      {
        name: 'Ownership',
        rows: [
          {
            row: 1,
            cells: {
              A: { text: 'Example Robotics, Inc.' },
              B: { number: '0.00001' },
              C: { number: '0.0000001' },
              D: { number: '1458.3500000000001' },
              E: { date: '2024-04-15' },
              F: { formula: '(200000)' },
              G: { text: 'Series Seed' },
            },
          },
          { row: 3, cells: { A: { number: '12' } } },
        ],
      },
    ],
  })
})
