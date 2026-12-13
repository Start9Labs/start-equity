import { MANIFEST, type OcfFiles } from '@start-equity/engine'

/** The files of a zipped OCF package, relative to its manifest's folder. */
export async function unzipOcf(data: Uint8Array): Promise<OcfFiles> {
  const { strFromU8, unzipSync } = await import('fflate')
  let entries: Record<string, Uint8Array>
  try {
    entries = unzipSync(data)
  } catch {
    throw new Error('This is not a zip file')
  }
  const root = Object.keys(entries)
    .filter(
      path =>
        (path === MANIFEST || path.endsWith(`/${MANIFEST}`)) &&
        !path.startsWith('__MACOSX/'),
    )
    .map(path => path.slice(0, -MANIFEST.length))
    .sort((a, b) => a.length - b.length)[0]
  if (root === undefined) throw new Error(`The zip holds no ${MANIFEST}`)
  return Object.fromEntries(
    Object.entries(entries)
      .filter(([path]) => path.startsWith(root) && !path.endsWith('/'))
      .map(([path, bytes]) => [path.slice(root.length), strFromU8(bytes)]),
  )
}
