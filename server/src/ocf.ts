import {
  EngineError,
  ledgerEnd,
  OCF_COLLECTIONS,
  snapshot,
  type IsoDate,
  type Package,
} from '@start-equity/engine'
import { ocfObjectErrors } from '@start-equity/engine/ocf/validate'

/** Every object in the package that its assigned OCF file cannot hold. */
export function ocfErrors(pkg: Package): string[] {
  return ocfObjectErrors([
    ['OCF_MANIFEST_FILE', [pkg.issuer]],
    ...OCF_COLLECTIONS.map(
      ([collection, , fileType]) => [fileType, pkg[collection]] as const,
    ),
  ])
}

/** The reason a package cannot be saved, if any. */
export function packageProblem(
  pkg: Package,
  today: IsoDate,
): string | undefined {
  const invalid = ocfErrors(pkg)
  if (invalid.length) {
    return `Not valid OCF: ${invalid.slice(0, 3).join('; ')}${invalid.length > 3 ? `; and ${invalid.length - 3} more` : ''}`
  }
  try {
    const end = ledgerEnd(pkg, today)
    snapshot(pkg, today)
    if (end !== today) snapshot(pkg, end)
  } catch (error) {
    if (error instanceof EngineError) return error.message
    throw error
  }
  return undefined
}
