import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

/** Document files on the data volume, each stored once under its MD5. */
export function fileStore(dir: string) {
  const root = resolve(dir)
  mkdirSync(root, { recursive: true })
  const path = (md5: string) => join(root, md5)
  return {
    find(md5: string): string | undefined {
      if (!/^[0-9a-f]{32}$/i.test(md5)) return undefined
      const file = path(md5.toLowerCase())
      return existsSync(file) ? file : undefined
    },
    put(bytes: Buffer) {
      const md5 = createHash('md5').update(bytes).digest('hex')
      if (!existsSync(path(md5))) {
        const partial = `${path(md5)}.partial`
        writeFileSync(partial, bytes)
        renameSync(partial, path(md5))
      }
      return { md5, size: bytes.length }
    },
  }
}
