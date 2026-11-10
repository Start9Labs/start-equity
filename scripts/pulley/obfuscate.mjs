// Rewrite a workbook's identifying columns with deterministic pseudonyms so it
// can be shared: the same person becomes the same "Stakeholder 07" in every
// sheet, emails and phones follow that number, free text is blanked, literal
// substitutions (a company name) apply everywhere. Everything else is kept.
//
//   node scripts/pulley/obfuscate.mjs <export.xlsx> <map.json> <out.xlsx> [pseudonyms.json]
//
// map.json:
//   {
//     "replace": { "Acme Corp": "Example Robotics, Inc." },
//     "keep": ["Total", "Totals"],
//     "sheets": {
//       "*":          { "name": ["Stakeholder", "Holder"], "email": ["Email"], "phone": ["Phone"],
//                       "address": ["Address", "City", "Postal code"], "taxId": ["Tax ID"],
//                       "blank": ["Notes"] },
//       "Some sheet": { "name": ["B"] }
//     }
//   }
// Columns are named by header text, or by letter where no header matches; "*" applies to every sheet and a
// named sheet adds to it. Rows above the header row see only the substitutions;
// `keep` values (case-insensitive) stay as they are. The pseudonym table maps real
// values to fake ones, so it stays where the original lives: by default
// <export>.pseudonyms.json beside it. Pass the same table for every export of one
// company and an existing table is extended, so a person keeps one pseudonym across them.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import ExcelJS from 'exceljs'

const [
  ,
  ,
  input,
  mapPath,
  output,
  table = input?.replace(/\.xlsx$/i, '') + '.pseudonyms.json',
] = process.argv
if (!input || !mapPath || !output) {
  console.error(
    'usage: node scripts/pulley/obfuscate.mjs <export.xlsx> <map.json> <out.xlsx>',
  )
  process.exit(1)
}
const map = JSON.parse(readFileSync(mapPath, 'utf8'))
const replace = Object.entries(map.replace ?? {})
const keep = new Set(
  (map.keep ?? ['Total', 'Totals']).map(v => v.toLowerCase()),
)
const KINDS = ['name', 'email', 'phone', 'address', 'taxId', 'blank']

const saved = existsSync(table)
  ? JSON.parse(readFileSync(table, 'utf8'))
  : { people: [], pseudonyms: {} }
const people = new Map(saved.people)
const numberOf = key => {
  if (!people.has(key)) people.set(key, people.size + 1)
  return String(people.get(key)).padStart(2, '0')
}
const { pseudonyms } = saved
const remember = (kind, original, fake) => {
  ;(pseudonyms[kind] ??= {})[original] = fake
  return fake
}
const fake = (kind, original, person) => {
  const known = pseudonyms[kind]?.[original]
  if (known) return known
  const n = numberOf(person ?? `${kind}:${original}`)
  switch (kind) {
    case 'name':
      return remember(kind, original, `Stakeholder ${n}`)
    case 'email':
      return remember(kind, original, `stakeholder-${n}@example.com`)
    case 'phone':
      return remember(kind, original, `+1 555 010 00${n}`)
    case 'address':
      return remember(kind, original, `${n} Example Street`)
    case 'taxId':
      return remember(kind, original, `XX-XXX${n}`)
    default:
      return ''
  }
}

const textOf = cell => {
  const { value } = cell
  if (value && typeof value === 'object') {
    if ('richText' in value) return value.richText.map(r => r.text).join('')
    if ('hyperlink' in value) return String(value.text ?? '')
  }
  return value === null || value === undefined ? '' : String(value)
}
const isFormula = cell =>
  cell.value &&
  typeof cell.value === 'object' &&
  ('formula' in cell.value || 'sharedFormula' in cell.value)

const workbook = new ExcelJS.Workbook()
await workbook.xlsx.readFile(input)

for (const sheet of workbook.worksheets) {
  const rules = { ...(map.sheets?.['*'] ?? {}) }
  for (const [kind, columns] of Object.entries(
    map.sheets?.[sheet.name] ?? {},
  )) {
    rules[kind] = [...(rules[kind] ?? []), ...columns]
  }
  // The header row is the widest all-text row of three or more cells near the
  // top, and the first that wide: title rows above it and all-text data rows
  // below it pass the same test. inspect.mjs reports the same rows.
  let header
  let width = 0
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber > 10) return
    const cells = []
    row.eachCell({ includeEmpty: false }, cell => cells.push(cell))
    if (
      cells.length >= 3 &&
      cells.length > width &&
      cells.every(cell => typeof cell.value === 'string')
    ) {
      header = row
      width = cells.length
    }
  })
  const kindByColumn = new Map()
  for (const kind of KINDS) {
    for (const ref of rules[kind] ?? []) {
      let matched = false
      header?.eachCell({ includeEmpty: false }, (cell, index) => {
        if (textOf(cell).trim().toLowerCase() === ref.toLowerCase()) {
          kindByColumn.set(index, kind)
          matched = true
        }
      })
      // A header such as "SSN" is also a column letter; the header wins.
      if (!matched && /^[A-Z]{1,3}$/.test(ref))
        kindByColumn.set(sheet.getColumn(ref).number, kind)
    }
  }
  const counts = {}
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const aboveHeader = !!header && rowNumber <= header.number
    // Name first, so the row's email and phone take the same number.
    const nameCell = [...kindByColumn].find(([, kind]) => kind === 'name')
    const person =
      nameCell && rowNumber !== header?.number
        ? textOf(row.getCell(nameCell[0])).trim() || undefined
        : undefined
    row.eachCell({ includeEmpty: false }, (cell, index) => {
      if (isFormula(cell)) return
      const kind = aboveHeader ? undefined : kindByColumn.get(index)
      const original = textOf(cell)
      if (kind && original.trim() && !keep.has(original.trim().toLowerCase())) {
        cell.value = fake(
          kind,
          original.trim(),
          kind === 'name' ? original.trim() : person,
        )
        counts[kind] = (counts[kind] ?? 0) + 1
      } else if (typeof cell.value === 'string') {
        let text = cell.value
        for (const [from, to] of replace) text = text.split(from).join(to)
        if (text !== cell.value) {
          cell.value = text
          counts.replace = (counts.replace ?? 0) + 1
        }
      }
    })
  })
  console.log(`${sheet.name}: ${JSON.stringify(counts)}`)
}

await workbook.xlsx.writeFile(output)
writeFileSync(
  table,
  JSON.stringify({ people: [...people], pseudonyms }, null, 2) + '\n',
)
console.log(
  `wrote ${output}; the real-to-fake table is beside the original at ${table} — keep it private`,
)
