import { text } from 'node:stream/consumers'
import { activeAdmins, emailAddress, resetAdmin, setUser } from './auth.ts'
import { openDatabase } from './db.ts'

const [, , target, role = 'admin'] = process.argv
const database = () => openDatabase(process.env['DATA_DIR'] ?? 'data')
const password = async () => (await text(process.stdin)).split('\n')[0] ?? ''

try {
  // Only an email sign-in name can also hold a flag's `=`.
  const [, flag, value = ''] = emailAddress(target)
    ? []
    : (/^--(\w+)=(.*)$/.exec(target ?? '') ?? [])
  if (flag === 'list' && value === 'admins') {
    console.log(JSON.stringify(activeAdmins(database())))
  } else if (flag === 'reset' && /^\d+$/.test(value)) {
    console.log(resetAdmin(database(), Number(value), await password()))
  } else if (flag === 'create' && value) {
    setUser(database(), value, await password(), 'admin', true)
    console.log(value)
  } else if (flag || !target || (role !== 'admin' && role !== 'viewer')) {
    console.error(
      `usage: node build/admin.js <username-or-email> [admin|viewer] < password
       node build/admin.js --list=admins
       node build/admin.js --reset=<id> < password
       node build/admin.js --create=<username> < password`,
    )
    process.exitCode = 1
  } else {
    setUser(database(), target, await password(), role)
    console.log(`Password set for ${target} (${role})`)
  }
} catch (error) {
  console.error((error as Error).message)
  process.exitCode = 1
}
