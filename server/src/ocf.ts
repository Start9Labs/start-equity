import {
  assignDocumentPaths,
  attachmentProblem,
  documentCollectionProblem,
  EngineError,
  OCF_COLLECTIONS,
  validateLedger,
  type Document,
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

const invalidOcf = (errors: string[]): string | undefined =>
  errors.length
    ? `Not valid OCF: ${errors.slice(0, 3).join('; ')}${errors.length > 3 ? `; and ${errors.length - 3} more` : ''}`
    : undefined

/** The reason a package cannot be saved, if any. */
export function packageProblem(
  pkg: Package,
  today: IsoDate,
): string | undefined {
  const invalid = invalidOcf(ocfErrors(pkg))
  if (invalid !== undefined) return invalid
  try {
    validateLedger(pkg, today)
  } catch (error) {
    if (error instanceof EngineError) return error.message
    throw error
  }
  return undefined
}

/** The schema-valid attachments and the package that names their assigned paths. */
export function prepareDocuments(base: Package, input: readonly unknown[]) {
  const invalid = invalidOcf(ocfObjectErrors([['OCF_DOCUMENTS_FILE', input]]))
  if (invalid !== undefined) return { problem: invalid }
  try {
    const added = assignDocumentPaths(
      base.documents,
      input as readonly Document[],
    )
    const documents = [...base.documents, ...added]
    const pkg = { ...base, documents }
    const problem =
      documentCollectionProblem(documents) ?? attachmentProblem(pkg, added)
    return problem === undefined ? { pkg, added } : { problem }
  } catch (error) {
    if (error instanceof EngineError) return { problem: error.message }
    throw error
  }
}
