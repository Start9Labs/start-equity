/** The OCF file schema error, if any. */
export function ocfFileError(
  fileType: string,
  file: unknown,
): string | undefined

/** Errors for objects that cannot be written to their assigned OCF file. */
export function ocfObjectErrors(
  groups: readonly (readonly [fileType: string, objects: readonly unknown[]])[],
): string[]
