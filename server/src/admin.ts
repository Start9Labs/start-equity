// Sets a user's password, read from the first line of stdin:
//   echo "$PASSWORD" | node build/admin.js <username> [admin|viewer]
import { text } from 'node:stream/consumers'
import { setUser } from './auth.ts'
import { openDatabase } from './db.ts'

const [, , username, role = 'admin'] = process.argv
if (!username || (role !== 'admin' && role !== 'viewer')) {
  console.error(
    'usage: node build/admin.js <username> [admin|viewer] < password',
  )
  process.exit(1)
}
const password = (await text(process.stdin)).split('\n')[0] ?? ''
try {
  setUser(
    openDatabase(process.env['DATA_DIR'] ?? 'data'),
    username,
    password,
    role,
  )
  console.log(`Password set for ${username} (${role})`)
} catch (error) {
  console.error((error as Error).message)
  process.exit(1)
}
