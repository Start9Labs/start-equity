/** A zip of binary and UTF-8 text files. */
export async function zipFiles(files: Record<string, string | Uint8Array>) {
  const { strToU8, zipSync } = await import('fflate')
  return zipSync(
    Object.fromEntries(
      Object.entries(files).map(([path, file]) => [
        path,
        typeof file === 'string' ? strToU8(file) : file,
      ]),
    ),
  )
}
