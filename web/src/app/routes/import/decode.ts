import { dec } from '@start-equity/engine'
import type { Cell, Workbook } from '@start-equity/engine/import/pulley'

/** An `.xlsx` file as the engine reads it: every non-empty cell, numbers as the decimal text of the stored value. */
export async function decodeWorkbook(data: ArrayBuffer): Promise<Workbook> {
  const { default: ExcelJS } = await import('exceljs')
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(data)
  return {
    sheets: book.worksheets.map(sheet => {
      const rows: Workbook['sheets'][number]['rows'] = []
      sheet.eachRow({ includeEmpty: false }, (row, number) => {
        const cells: Record<string, Cell> = {}
        row.eachCell({ includeEmpty: false }, cell => {
          const value = cellOf(cell.value)
          if (value) cells[cell.address.replace(/\d+$/, '')] = value
        })
        rows.push({ row: number, cells })
      })
      return { name: sheet.name, rows }
    }),
  }
}

function cellOf(value: unknown): Cell | undefined {
  if (value === null || value === undefined || value === '') return undefined
  if (typeof value === 'number') return { number: dec(value).toFixed() }
  if (typeof value === 'boolean') return { text: String(value) }
  if (value instanceof Date) return { date: value.toISOString().slice(0, 10) }
  if (typeof value === 'object') {
    if ('formula' in value) return { formula: String(value.formula) }
    if ('sharedFormula' in value)
      return { formula: `shared:${value.sharedFormula}` }
    if ('richText' in value && Array.isArray(value.richText)) {
      return {
        text: value.richText.map((r: { text: string }) => r.text).join(''),
      }
    }
    if ('text' in value) return { text: String(value.text) }
    if ('error' in value) return { text: String(value.error) }
  }
  return { text: String(value) }
}
