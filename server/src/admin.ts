import { text } from 'node:stream/consumers'
import { adminNames, setUser } from './auth.ts'
import { openDatabase } from './db.ts'

const [, , username, role = 'admin'] = process.argv
const database = () => openDatabase(process.env['DATA_DIR'] ?? 'data')
if (username === '--list') {
  console.log(JSON.stringify(adminNames(database())))
  process.exit()
}
if (!username || (role !== 'admin' && role !== 'viewer')) {
  console.error(
    'usage: node build/admin.js <username-or-email> [admin|viewer] < password\n       node build/admin.js --list',
  )
  process.exit(1)
}
const password = (await text(process.stdin)).split('\n')[0] ?? ''
try {
  setUser(database(), username, password, role)
  console.log(`Password set for ${username} (${role})`)
} catch (error) {
  console.error((error as Error).message)
  process.exit(1)
}
