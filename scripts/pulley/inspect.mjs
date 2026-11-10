// Describe a workbook's shape without copying a single value out of it:
// sheet names, header rows, per-column value kinds and fill counts, number
// formats, formulas, and masked shapes of the values (letters → A/a, digits → 9).
//
//   node scripts/pulley/inspect.mjs <export.xlsx> [manifest.json]
import { writeFileSync } from 'node:fs'
import ExcelJS from 'exceljs'

const [, , input, output = 'manifest.json'] = process.argv
if (!input) {
  console.error(
    'usage: node scripts/pulley/inspect.mjs <export.xlsx> [manifest.json]',
  )
  process.exit(1)
}

const shape = value =>
  String(value)
    .replace(/[A-Z]/g, 'A')
    .replace(/[a-z]/g, 'a')
    .replace(/[0-9]/g, '9')
    .replace(/[^\x20-\x7e]/g, '?')
    .slice(0, 40)

const kindOf = cell => {
  const { value } = cell
  if (value === null || value === undefined || value === '') return 'empty'
  if (typeof value === 'number') return 'number'
  if (typeof value === 'boolean') return 'boolean'
  if (value instanceof Date) return 'date'
  if (typeof value === 'object') {
    if ('formula' in value || 'sharedFormula' in value) return 'formula'
    if ('richText' in value) return 'string'
    if ('hyperlink' in value) return 'hyperlink'
    if ('error' in value) return 'error'
  }
  return 'string'
}

const textOf = cell => {
  const { value } = cell
  if (value && typeof value === 'object') {
    if ('richText' in value) return value.richText.map(r => r.text).join('')
    if ('hyperlink' in value) return String(value.text ?? '')
    if ('result' in value) return String(value.result ?? '')
  }
  return String(value ?? '')
}

const workbook = new ExcelJS.Workbook()
await workbook.xlsx.readFile(input)

const manifest = {
  sheets: workbook.worksheets.map(sheet => {
    const columns = new Map()
    const column = index => {
      if (!columns.has(index)) {
        columns.set(index, {
          column: sheet.getColumn(index).letter,
          filled: 0,
          kinds: {},
          formats: {},
          shapes: new Set(),
          formulas: new Set(),
        })
      }
      return columns.get(index)
    }
    const headerRows = []
    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      let strings = 0
      let filled = 0
      row.eachCell({ includeEmpty: false }, (cell, index) => {
        const kind = kindOf(cell)
        if (kind === 'empty') return
        filled++
        if (kind === 'string') strings++
        const col = column(index)
        col.filled++
        col.kinds[kind] = (col.kinds[kind] ?? 0) + 1
        if (cell.numFmt)
          col.formats[cell.numFmt] = (col.formats[cell.numFmt] ?? 0) + 1
        if (kind === 'formula') {
          const formula =
            cell.value.formula ?? `shared:${cell.value.sharedFormula}`
          if (col.formulas.size < 3)
            col.formulas.add(`${cell.address}=${formula}`)
        } else if (col.shapes.size < 3) {
          col.shapes.add(
            shape(
              kind === 'date'
                ? cell.value.toISOString().slice(0, 10)
                : textOf(cell),
            ),
          )
        }
      })
      // A header row is all text, wide, and near the top; its cells are the only
      // values copied out, so review them before sharing the manifest.
      if (rowNumber <= 10 && filled >= 3 && strings === filled) {
        headerRows.push({
          row: rowNumber,
          filled,
          cells: Object.fromEntries(
            [...Array(row.cellCount)].flatMap((_, i) => {
              const cell = row.getCell(i + 1)
              return kindOf(cell) === 'empty'
                ? []
                : [[cell.address, textOf(cell)]]
            }),
          ),
        })
      }
    })
    return {
      name: sheet.name,
      state: sheet.state,
      rows: sheet.rowCount,
      columns: sheet.columnCount,
      merged: Object.keys(sheet._merges ?? {}).length,
      // An all-text data row passes the test above too; the header is the widest
      // candidate, so nothing below the first one that wide is kept.
      headerRows: headerRows
        .slice(
          0,
          headerRows.findIndex(
            h => h.filled === Math.max(...headerRows.map(c => c.filled)),
          ) + 1,
        )
        .map(({ filled, ...h }) => h),
      columnSummary: [...columns.values()]
        .sort((a, b) =>
          a.column.localeCompare(b.column, undefined, { numeric: true }),
        )
        .map(col => ({
          ...col,
          shapes: [...col.shapes],
          formulas: [...col.formulas],
        })),
    }
  }),
}

writeFileSync(output, JSON.stringify(manifest, null, 2) + '\n')
console.log(
  `${manifest.sheets.length} sheets → ${output}; review it before sharing (header rows are copied verbatim)`,
)
