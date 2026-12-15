import {
  assignDocumentPaths,
  attachmentProblem,
  documentCollectionProblem,
  EngineError,
  OCF_COLLECTIONS,
  validateAppendedVesting,
  validateLedger,
  validateShareChange,
  validateVestedRepurchases,
  withTransactions,
  type Document,
  type IsoDate,
  type Package,
  type Transaction,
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

function engineProblem(validate: () => void): string | undefined {
  try {
    validate()
  } catch (error) {
    if (error instanceof EngineError) return error.message
    throw error
  }
  return undefined
}

/** The reason a package cannot be saved, if any. */
export function packageProblem(
  pkg: Package,
  today: IsoDate,
): string | undefined {
  return (
    invalidOcf(ocfErrors(pkg)) ??
    engineProblem(() => validateLedger(pkg, today))
  )
}

function ledgerStructureProblem(
  previous: Package,
  pkg: Package,
  today: IsoDate,
): string | undefined {
  return (
    packageProblem(pkg, today) ??
    engineProblem(() => validateShareChange(previous, pkg))
  )
}

/** The reason this version cannot replace the current ledger in the same lineage. */
export function ledgerChangeProblem(
  previous: Package,
  pkg: Package,
  today: IsoDate,
): string | undefined {
  return (
    ledgerStructureProblem(previous, pkg, today) ??
    engineProblem(() => validateVestedRepurchases(previous, pkg))
  )
}

/** The validated package after an append, or the reason it cannot be saved. */
export function prepareAppend(
  previous: Package,
  added: readonly Transaction[],
  today: IsoDate,
): { pkg: Package } | { problem: string } {
  const pkg = withTransactions(previous, added)
  const problem =
    ledgerStructureProblem(previous, pkg, today) ??
    engineProblem(() => validateAppendedVesting(previous, pkg, added))
  return problem === undefined ? { pkg } : { problem }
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
