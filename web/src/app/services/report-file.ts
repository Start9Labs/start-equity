import type { ReportCell, ReportSheet } from '@start-equity/engine/report'

function cellValue(cell: ReportCell): string | number | null {
  if (cell === null || typeof cell === 'string') return cell
  if ('percent' in cell) return cell.percent.toDecimalPlaces(10).toNumber()
  const n = cell.toNumber()
  return cell.sd() <= 15 && Number.isFinite(n) && cell.eq(n)
    ? n
    : cell.toFixed()
}

/** A workbook that stores amounts beyond Excel's 15 significant digits as text. */
export async function reportXlsx(
  sheets: readonly ReportSheet[],
): Promise<Uint8Array<ArrayBuffer>> {
  const { default: ExcelJS } = await import('exceljs')
  const workbook = new ExcelJS.Workbook()
  for (const sheet of sheets) {
    const worksheet = workbook.addWorksheet(sheet.name)
    const widths: number[] = []
    sheet.rows.forEach((row, i) => {
      const values = row.map(cellValue)
      const added = worksheet.addRow(values)
      row.forEach((cell, j) => {
        if (cell && typeof cell === 'object' && 'percent' in cell) {
          added.getCell(j + 1).numFmt = '0.00%'
        }
        const text = String(values[j] ?? '')
        widths[j] = Math.max(widths[j] ?? 8, Math.min(text.length + 2, 40))
      })
      if (sheet.headings.includes(i)) added.font = { bold: true }
    })
    widths.forEach((width, j) => {
      worksheet.getColumn(j + 1).width = width
    })
  }
  return new Uint8Array(await workbook.xlsx.writeBuffer())
}
