import { text } from 'node:stream/consumers'
import { adminNames, setUser } from './auth.ts'
import { openDatabase } from './db.ts'

// The list flag cannot also be a valid sign-in name.
const LIST_ADMINS = '--list=admins'
const [, , username, role = 'admin'] = process.argv
const database = () => openDatabase(process.env['DATA_DIR'] ?? 'data')

try {
  if (username === LIST_ADMINS) {
    console.log(JSON.stringify(adminNames(database())))
  } else if (!username || (role !== 'admin' && role !== 'viewer')) {
    console.error(
      `usage: node build/admin.js <username-or-email> [admin|viewer] < password\n       node build/admin.js ${LIST_ADMINS}`,
    )
    process.exitCode = 1
  } else {
    const password = (await text(process.stdin)).split('\n')[0] ?? ''
    setUser(database(), username, password, role)
    console.log(`Password set for ${username} (${role})`)
  }
} catch (error) {
  console.error((error as Error).message)
  process.exitCode = 1
}
