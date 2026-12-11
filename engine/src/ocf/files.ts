import { parseDate } from '../dates.ts'
import { md5 } from '../md5.ts'
import { EngineError, type Package } from '../package.ts'
import type { IsoDate } from './index.ts'

export const OCF_VERSION = '1.2.0'
export const MANIFEST = 'Manifest.ocf.json'

/** An OCF package's files by their path inside it, each JSON text. */
export type OcfFiles = Record<string, string>

type Collection = Exclude<keyof Package, 'issuer'>

/** OCF file type and manifest entry for each in-memory collection. */
export const OCF_COLLECTIONS = [
  [
    'stakeholders',
    'stakeholders_files',
    'OCF_STAKEHOLDERS_FILE',
    'Stakeholders.ocf.json',
  ],
  [
    'stockClasses',
    'stock_classes_files',
    'OCF_STOCK_CLASSES_FILE',
    'StockClasses.ocf.json',
  ],
  [
    'stockPlans',
    'stock_plans_files',
    'OCF_STOCK_PLANS_FILE',
    'StockPlans.ocf.json',
  ],
  [
    'stockLegendTemplates',
    'stock_legend_templates_files',
    'OCF_STOCK_LEGEND_TEMPLATES_FILE',
    'StockLegendTemplates.ocf.json',
  ],
  [
    'vestingTerms',
    'vesting_terms_files',
    'OCF_VESTING_TERMS_FILE',
    'VestingTerms.ocf.json',
  ],
  [
    'valuations',
    'valuations_files',
    'OCF_VALUATIONS_FILE',
    'Valuations.ocf.json',
  ],
  [
    'financings',
    'financings_files',
    'OCF_FINANCINGS_FILE',
    'Financings.ocf.json',
  ],
  ['documents', 'documents_files', 'OCF_DOCUMENTS_FILE', 'Documents.ocf.json'],
  [
    'transactions',
    'transactions_files',
    'OCF_TRANSACTIONS_FILE',
    'Transactions.ocf.json',
  ],
] as const satisfies readonly [Collection, string, string, string][]

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

/** The package as OCF files: a manifest naming one file per object type, each with its MD5. */
export function writeOcf(
  pkg: Package,
  { asOf, generatedAt }: { asOf: IsoDate; generatedAt: string },
): OcfFiles {
  const unlisted = pkg.transactions.find(
    tx => tx.object_type === 'TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT',
  )
  // OCF 1.2.0's transactions file schema omits this type.
  if (unlisted) {
    throw new EngineError(
      `${unlisted.id}: an OCF ${OCF_VERSION} transactions file cannot hold an issuer authorized shares adjustment`,
    )
  }
  const files: OcfFiles = {}
  const manifest: Record<string, unknown> = {
    ocf_version: OCF_VERSION,
    file_type: 'OCF_MANIFEST_FILE',
    issuer: pkg.issuer,
    as_of: asOf,
    generated_at: generatedAt,
  }
  for (const [collection, key, file_type, path] of OCF_COLLECTIONS) {
    files[path] = json({ file_type, items: pkg[collection] })
    manifest[key] = [{ filepath: path, md5: md5(files[path]) }]
  }
  return { [MANIFEST]: json(manifest), ...files }
}

const parse = (path: string, text: string | undefined): unknown => {
  if (text === undefined) throw new EngineError(`${path} is missing`)
  try {
    return JSON.parse(text)
  } catch {
    throw new EngineError(`${path} is not JSON`)
  }
}

const record = (value: unknown, what: string): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new EngineError(`${what} is not an object`)
  }
  return value as Record<string, unknown>
}

/**
 * Reads an OCF package from its files, checking the manifest's version, file
 * types and checksums. The objects are taken as they are: validate them
 * against the OCF schemas, and fold them, before trusting them.
 */
export function readOcf(files: OcfFiles): { package: Package; asOf: IsoDate } {
  const manifest = record(parse(MANIFEST, files[MANIFEST]), MANIFEST)
  if (manifest['file_type'] !== 'OCF_MANIFEST_FILE') {
    throw new EngineError(`${MANIFEST}: not an OCF manifest`)
  }
  if (manifest['ocf_version'] !== OCF_VERSION) {
    throw new EngineError(
      `${MANIFEST}: OCF ${String(manifest['ocf_version'])}, expected ${OCF_VERSION}`,
    )
  }
  const asOf = manifest['as_of']
  if (typeof asOf !== 'string') throw new EngineError(`${MANIFEST}: no as_of`)
  try {
    parseDate(asOf)
  } catch {
    throw new EngineError(`${MANIFEST}: as_of is not a calendar date`)
  }
  const pkg = {
    issuer: record(manifest['issuer'], `${MANIFEST}: issuer`),
  } as unknown as Package
  for (const [collection, key, fileType] of OCF_COLLECTIONS) {
    const listed = manifest[key] ?? []
    if (!Array.isArray(listed)) {
      throw new EngineError(`${MANIFEST}: ${key} is not a list`)
    }
    pkg[collection] = listed.flatMap((entry: unknown) => {
      const { filepath, md5: sum } = record(entry, `${MANIFEST}: ${key}`)
      if (typeof filepath !== 'string') {
        throw new EngineError(`${MANIFEST}: ${key} names no filepath`)
      }
      const text = files[filepath]
      const file = record(parse(filepath, text), filepath)
      if (typeof sum !== 'string' || md5(text!) !== sum.toLowerCase()) {
        throw new EngineError(
          `${filepath}: checksum does not match the manifest`,
        )
      }
      if (file['file_type'] !== fileType) {
        throw new EngineError(`${filepath}: not an ${fileType}`)
      }
      if (!Array.isArray(file['items'])) {
        throw new EngineError(`${filepath}: no items`)
      }
      return file['items']
    }) as never
  }
  return { package: pkg, asOf }
}
