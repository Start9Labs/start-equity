import {
  eventWithSubject,
  isIssuance,
  isSecurityTransaction,
  type Document,
  type ObjectReference,
  type OcfObject,
  type SecurityIssuance,
} from './ocf/index.ts'
import { OCF_COLLECTIONS } from './ocf/files.ts'
import { EngineError, issuanceOf, type Package } from './package.ts'

/** What a document is attached to: a security's issuance, another transaction, a stakeholder, a stock class, a plan, a valuation, a financing, or the company. */
export type DocumentTarget =
  | { kind: 'issuer' }
  | { kind: 'security'; securityId: string }
  | { kind: 'transaction'; transactionId: string }
  | { kind: 'stakeholder'; stakeholderId: string }
  | { kind: 'stockClass'; stockClassId: string }
  | { kind: 'plan'; planId: string }
  | { kind: 'valuation'; valuationId: string }
  | { kind: 'financing'; financingId: string }

/** Maximum size of one uploaded document file. */
export const MAX_DOCUMENT_BYTES = 100 * 1024 * 1024

/** The reference to a schema-valid OCF object. */
export const referenceOf = (object: OcfObject): ObjectReference => ({
  object_type: object.object_type,
  object_id: object.id,
})

/** Identity includes the object type, even when two objects share an ID. */
export const referenceKey = (ref: ObjectReference): string =>
  `${ref.object_type}:${ref.object_id}`

/** OCF objects indexed by their typed references. */
export function objectsByReference(pkg: Package): Map<string, OcfObject> {
  const objects = [
    pkg.issuer,
    ...OCF_COLLECTIONS.flatMap(([key]): OcfObject[] => pkg[key]),
  ]
  return new Map(
    objects.map(object => [referenceKey(referenceOf(object)), object]),
  )
}

/** The file name a document shows, from its path or URI. */
export const documentName = (doc: Document): string =>
  (doc.path ?? doc.uri ?? '').split(/[\\/]/).filter(Boolean).at(-1) ?? ''

/** The OCF reference a target takes, or undefined when the package has no such object. */
export function targetReference(
  pkg: Package,
  target: DocumentTarget,
): ObjectReference | undefined {
  switch (target.kind) {
    case 'issuer':
      return { object_type: 'ISSUER', object_id: pkg.issuer.id }
    case 'security': {
      const issuance = issuanceOf(pkg, target.securityId)
      return issuance && referenceOf(issuance)
    }
    case 'transaction': {
      const tx = pkg.transactions.find(t => t.id === target.transactionId)
      return tx && !isIssuance(tx) ? referenceOf(tx) : undefined
    }
    case 'stakeholder':
      return pkg.stakeholders.some(s => s.id === target.stakeholderId)
        ? { object_type: 'STAKEHOLDER', object_id: target.stakeholderId }
        : undefined
    case 'stockClass':
      return pkg.stockClasses.some(c => c.id === target.stockClassId)
        ? { object_type: 'STOCK_CLASS', object_id: target.stockClassId }
        : undefined
    case 'plan':
      return pkg.stockPlans.some(p => p.id === target.planId)
        ? { object_type: 'STOCK_PLAN', object_id: target.planId }
        : undefined
    case 'valuation':
      return pkg.valuations.some(v => v.id === target.valuationId)
        ? { object_type: 'VALUATION', object_id: target.valuationId }
        : undefined
    case 'financing':
      return pkg.financings.some(f => f.id === target.financingId)
        ? { object_type: 'FINANCING', object_id: target.financingId }
        : undefined
  }
}

/** Whether the document is attached to the referenced object. */
export function attachedTo(doc: Document, ref: ObjectReference): boolean {
  const key = referenceKey(ref)
  return doc.related_objects?.some(r => referenceKey(r) === key) ?? false
}

/** The package's documents attached to the referenced object. */
export const documentsFor = (pkg: Package, ref: ObjectReference) =>
  pkg.documents.filter(doc => attachedTo(doc, ref))

/**
 * Current attachments to the holder's record, issuances, their securities' other
 * transactions or the financings that list their issuances, independent of the
 * viewing date. Class, plan and company events confer no holder access, even when
 * they name a security.
 */
export function documentsForHolder(pkg: Package, stakeholderId: string) {
  const issuances = pkg.transactions.filter(
    (tx): tx is SecurityIssuance =>
      isIssuance(tx) && tx.stakeholder_id === stakeholderId,
  )
  const securities = new Map(
    issuances.map(tx => [referenceKey(referenceOf(tx)), tx.security_id]),
  )
  const own = new Set(securities.values())
  const financings = new Map(
    pkg.financings.flatMap(financing => {
      const securityIds = issuances
        .filter(tx => financing.issuance_ids.includes(tx.id))
        .map(tx => tx.security_id)
      return securityIds.length
        ? [
            [
              referenceKey(referenceOf(financing)),
              { id: financing.id, securityIds },
            ] as const,
          ]
        : []
    }),
  )
  const transactions = new Map(
    pkg.transactions.flatMap(tx =>
      isSecurityTransaction(tx) &&
      !isIssuance(tx) &&
      !eventWithSubject(tx) &&
      own.has(tx.security_id)
        ? [
            [
              referenceKey(referenceOf(tx)),
              { id: tx.id, securityId: tx.security_id },
            ] as const,
          ]
        : [],
    ),
  )
  const stakeholder: ObjectReference = {
    object_type: 'STAKEHOLDER',
    object_id: stakeholderId,
  }
  return pkg.documents.flatMap(doc => {
    const securityIds = (doc.related_objects ?? []).flatMap(ref => {
      const id = securities.get(referenceKey(ref))
      return id === undefined ? [] : [id]
    })
    const attachedTransactions = (doc.related_objects ?? []).flatMap(ref => {
      const tx = transactions.get(referenceKey(ref))
      return tx === undefined ? [] : [tx]
    })
    const attachedFinancings = (doc.related_objects ?? []).flatMap(ref => {
      const financing = financings.get(referenceKey(ref))
      return financing === undefined ? [] : [financing]
    })
    const attachedToStakeholder = attachedTo(doc, stakeholder)
    return securityIds.length ||
      attachedTransactions.length ||
      attachedFinancings.length ||
      attachedToStakeholder
      ? [
          {
            doc,
            securityIds,
            transactions: attachedTransactions,
            financings: attachedFinancings,
            attachedToStakeholder,
          },
        ]
      : []
  })
}

/** Why the new attachments cannot join the schema-valid package. */
export function attachmentProblem(
  pkg: Package,
  documents: readonly Document[],
): string | undefined {
  const objects = objectsByReference(pkg)
  for (const doc of documents) {
    const missing = doc.related_objects?.find(
      r => !objects.has(referenceKey(r)),
    )
    if (missing)
      return `No ${missing.object_type} ${missing.object_id} to attach to`
  }
}

/** The relative ZIP entry named by an OCF path, or undefined for a non-relative path. */
export function documentArchivePath(path: string): string | undefined {
  const relative = path.replaceAll('\\', '/').replace(/^\.\//, '')
  if (
    /[:\p{Cc}]/u.test(relative) ||
    relative.split('/').some(part => !part || part === '.' || part === '..')
  )
    return undefined
  return relative
}

const archivePath = (path: string): string => {
  const relative = documentArchivePath(path)
  if (relative === undefined)
    throw new EngineError(`Invalid document path: ${path}`)
  return relative
}

const sameFile = (first: Document, second: Document) =>
  first.md5.toLowerCase() === second.md5.toLowerCase()

/** One file per relative OCF path. A path can be shared only by documents with the same checksum. */
export function documentArchive(
  documents: readonly Document[],
): Map<string, Document> {
  const entries = new Map<string, Document>()
  const ids = new Set<string>()
  for (const doc of documents) {
    if (!doc.id) throw new EngineError('A document needs an ID')
    if (ids.has(doc.id))
      throw new EngineError(`${String(doc.id)} is already in use`)
    ids.add(doc.id)
    if (doc.uri === '')
      throw new EngineError('A document needs a path or a URI')
    if (doc.path === undefined) continue
    const path = archivePath(doc.path)
    const previous = entries.get(path)
    if (previous && !sameFile(previous, doc)) {
      throw new EngineError(
        `Different document files use the same path: ${path}`,
      )
    }
    if (!previous) entries.set(path, doc)
  }
  return entries
}

/** Paths for new attachments, without displacing a file already named by the package. */
export function assignDocumentPaths(
  existing: readonly Document[],
  documents: readonly Document[],
): Document[] {
  const entries = documentArchive(existing)
  return documents.map(doc => {
    if (doc.path === undefined) return doc
    const path = archivePath(doc.path)
    let unique = path
    for (let n = 2; ; n++) {
      const previous = entries.get(unique)
      if (!previous || sameFile(previous, doc)) break
      unique = path.replace(/(\.[^./]+)?$/, ext => ` (${n})${ext}`)
    }
    const assigned = { ...doc, path: unique }
    entries.set(unique, assigned)
    return assigned
  })
}

/** Why a schema-valid document collection cannot be saved or exported. */
export function documentCollectionProblem(
  documents: readonly Document[],
): string | undefined {
  try {
    documentArchive(documents)
  } catch (error) {
    if (error instanceof EngineError) return error.message
    throw error
  }
}

const normalize = (text: string) => text.normalize('NFKC').trim().toLowerCase()

function uniqueTarget<T>(matches: T[], target: (match: T) => DocumentTarget) {
  return matches.length === 1 ? target(matches[0]!) : undefined
}

/**
 * Suggests a document target in priority order: security ID, valuation type and date,
 * stakeholder name, plan name, stock class name, then the company.
 * Multiple matches at the highest matching priority require an explicit target.
 */
export function matchDocument(
  pkg: Package,
  path: string,
): DocumentTarget | undefined {
  const segments = path.split(/[\\/]/).filter(Boolean)
  const stem = (segments.at(-1) ?? '').replace(/\.[^.]+$/, '')
  const folders = segments.slice(0, -1).map(normalize)
  const candidates = [...folders, normalize(stem)]
  const securities = pkg.transactions.filter(
    (tx): tx is SecurityIssuance =>
      isIssuance(tx) && candidates.includes(normalize(tx.custom_id)),
  )
  if (securities.length)
    return uniqueTarget(securities, tx => ({
      kind: 'security',
      securityId: tx.security_id,
    }))
  const text = normalize(segments.join('/'))
  const valuations = pkg.valuations.filter(
    v =>
      text.includes(v.effective_date) &&
      text.includes(normalize(v.valuation_type)),
  )
  if (valuations.length)
    return uniqueTarget(valuations, v => ({
      kind: 'valuation',
      valuationId: v.id,
    }))
  const named = (name: string) => folders.includes(normalize(name))
  const stakeholders = pkg.stakeholders.filter(s => named(s.name.legal_name))
  if (stakeholders.length)
    return uniqueTarget(stakeholders, s => ({
      kind: 'stakeholder',
      stakeholderId: s.id,
    }))
  const plans = pkg.stockPlans.filter(p => named(p.plan_name))
  if (plans.length)
    return uniqueTarget(plans, p => ({ kind: 'plan', planId: p.id }))
  const stockClasses = pkg.stockClasses.filter(c => named(c.name))
  if (stockClasses.length)
    return uniqueTarget(stockClasses, c => ({
      kind: 'stockClass',
      stockClassId: c.id,
    }))
  return { kind: 'issuer' }
}
