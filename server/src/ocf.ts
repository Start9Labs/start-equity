import { OCF_COLLECTIONS, type Package } from '@start-equity/engine'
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
