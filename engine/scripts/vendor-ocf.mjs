import { execFileSync } from 'node:child_process'
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  cpSync,
  existsSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dest = new URL('../schema/ocf/', import.meta.url).pathname
const tag =
  process.argv[2] ?? readFileSync(join(dest, 'VERSION'), 'utf8').trim()
const tmp = mkdtempSync(join(tmpdir(), 'ocf-'))

const res = await fetch(
  `https://api.github.com/repos/Open-Cap-Table-Coalition/Open-Cap-Format-OCF/tarball/${tag}`,
)
if (!res.ok) throw new Error(`${res.status} fetching ${tag}`)
writeFileSync(join(tmp, 'ocf.tgz'), Buffer.from(await res.arrayBuffer()))
execFileSync('tar', ['-xzf', 'ocf.tgz', '--strip-components=1'], { cwd: tmp })

if (existsSync(dest)) rmSync(dest, { recursive: true })
cpSync(join(tmp, 'schema'), dest, { recursive: true })
writeFileSync(join(dest, 'VERSION'), `${tag}\n`)
rmSync(tmp, { recursive: true })
console.log(`vendored OCF ${tag} into ${dest}`)
