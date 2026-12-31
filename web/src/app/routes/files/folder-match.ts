import {
  documentArchive,
  documentArchivePath,
  type Document,
} from '@start-equity/engine'

/** Recognizes missing content anywhere and stored content at its archive path. */
export function folderFileMatcher(
  documents: readonly Document[],
  missingIds: ReadonlySet<string>,
) {
  const stored = new Map<string, string>()
  const missing = new Map<string, string[]>()
  for (const [path, doc] of documentArchive(documents)) {
    const md5 = doc.md5.toLowerCase()
    if (missingIds.has(String(doc.id))) {
      const paths = missing.get(md5)
      if (paths) paths.push(path)
      else missing.set(md5, [path])
    } else {
      stored.set(path, md5)
    }
  }
  return async (path: string, readChecksum: () => Promise<string>) => {
    const listed = stored.get(documentArchivePath(path) ?? '')
    if (!missing.size && listed === undefined) return undefined
    const md5 = await readChecksum()
    const paths = missing.get(md5)
    if (paths) return { kind: 'restore' as const, paths }
    return listed === md5 ? { kind: 'listed' as const } : undefined
  }
}
