import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { returnToPool, type Package } from '@start-equity/engine'

const migrations = fileURLToPath(new URL('../migrations/', import.meta.url))

/** Migrations that need the engine, numbered in the same sequence as the `.sql` files. */
const steps: Record<string, (db: DatabaseSync) => void> = {
  '003-pool-returns': db => {
    const row = db
      .prepare('SELECT package FROM package_version ORDER BY seq DESC LIMIT 1')
      .get() as { package: string } | undefined
    if (!row) return
    const pkg = JSON.parse(row.package) as Package
    // The fold read a plan with no default as returning to the pool.
    const returned = {
      ...returnToPool(
        {
          ...pkg,
          stockPlans: pkg.stockPlans.map(p => ({
            ...p,
            default_cancellation_behavior:
              p.default_cancellation_behavior ?? 'RETURN_TO_POOL',
          })),
        },
        new Date().toISOString().slice(0, 10),
      ),
      stockPlans: pkg.stockPlans,
    }
    if (returned.transactions.length === pkg.transactions.length) return
    db.prepare('INSERT INTO package_version (package, note) VALUES (?, ?)').run(
      JSON.stringify(returned),
      "Recorded each return to a plan's pool that its default behaviour implied",
    )
  },
}

export function transact<T>(db: DatabaseSync, operation: () => T): T {
  db.exec('BEGIN')
  try {
    const result = operation()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** Opens the database in `dir` (`:memory:` for tests) and applies every migration it has not seen. */
export function openDatabase(dir: string): DatabaseSync {
  if (dir !== ':memory:') mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(
    dir === ':memory:' ? dir : join(dir, 'start-equity.db'),
  )
  // Off while migrating, so a migration can rebuild a table others reference.
  db.exec(
    'PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = OFF',
  )
  const applied = Number(
    (db.prepare('PRAGMA user_version').get() as { user_version: number })
      .user_version,
  )
  const all = [
    ...readdirSync(migrations)
      .filter(f => /^\d{3}-.+\.sql$/.test(f))
      .map(f => ({
        name: f,
        run: () => db.exec(readFileSync(join(migrations, f), 'utf8')),
      })),
    ...Object.entries(steps).map(([name, step]) => ({
      name,
      run: () => step(db),
    })),
  ].sort((a, b) => a.name.localeCompare(b.name))
  for (const { name, run } of all.slice(applied)) {
    transact(db, () => {
      run()
      if (db.prepare('PRAGMA foreign_key_check').get()) {
        throw new Error(`${name} broke a foreign key`)
      }
      db.exec(`PRAGMA user_version = ${Number(name.slice(0, 3))}`)
    })
  }
  db.exec('PRAGMA foreign_keys = ON')
  return db
}
