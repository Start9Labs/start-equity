import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const migrations = fileURLToPath(new URL('../migrations/', import.meta.url))

/** Opens the database in `dir` (`:memory:` for tests) and applies every migration it has not seen. */
export function openDatabase(dir: string): DatabaseSync {
  if (dir !== ':memory:') mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(
    dir === ':memory:' ? dir : join(dir, 'start-equity.db'),
  )
  db.exec(
    'PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000',
  )
  const applied = Number(
    (db.prepare('PRAGMA user_version').get() as { user_version: number })
      .user_version,
  )
  const files = readdirSync(migrations)
    .filter(f => /^\d{3}-.+\.sql$/.test(f))
    .sort()
  for (const file of files.slice(applied)) {
    const version = Number(file.slice(0, 3))
    db.exec('BEGIN')
    try {
      db.exec(readFileSync(join(migrations, file), 'utf8'))
      db.exec(`PRAGMA user_version = ${version}`)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  return db
}
