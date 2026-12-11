// Checks the reference company's OCF export with the coalition's OCF-Tools.
// Usage: node scripts/ocf-tools.mjs <a built OCF-Tools checkout>
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { referenceCompany } from '../src/fixture/reference-company.ts'
import { writeOcf } from '../src/ocf/files.ts'

const tools = createRequire(import.meta.url)(
  join(resolve(process.argv[2]), 'dist/index.js'),
)
const dir = mkdtempSync(join(tmpdir(), 'ocf-'))
const files = writeOcf(referenceCompany, {
  asOf: '2025-12-31',
  generatedAt: new Date().toISOString(),
})
for (const [path, text] of Object.entries(files)) {
  mkdirSync(dirname(join(dir, path)), { recursive: true })
  writeFileSync(join(dir, path), text)
}

const { result, findings } = tools.ocfValidator(dir)
console.log(result)
const problems = findings.filter(f => f.outcome !== 'passed')
for (const f of problems) {
  console.log(
    `${f.severity} ${f.outcome} ${f.check} ${f.subject?.id ?? f.date}: ${f.message}`,
  )
}
if (problems.length || !/appears valid/.test(result)) process.exit(1)
