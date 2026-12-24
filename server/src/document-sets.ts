import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import {
  isDraftKind,
  type Document,
  type Package,
  type SecurityIssuance,
  type SecurityKind,
} from '@start-equity/engine'
import {
  documentValues,
  missingFields,
  missingFieldsProblem,
  sampleValue,
  templateFieldProblem,
  type DocumentSetPdf,
  type DocumentsSource,
} from '@start-equity/engine/document-fields'
import type { fileStore } from './files.ts'
import { fillPdf, readFields, TemplateError, validatePdf } from './fill-pdf.ts'

/** A validated template or unchanged attachment. */
export interface DocumentSetFile extends DocumentSetPdf {
  fields: string[]
}

export interface DocumentSet {
  id: string
  kind: SecurityKind
  name: string
  files: DocumentSetFile[]
  revision: number
}

/** What a security's documents were made from. */
export interface GeneratedDocuments extends DocumentsSource {
  setId: string | null
  setRevision: number
}

type Files = ReturnType<typeof fileStore>
export type Fill = typeof fillPdf

/** Why a set can't be saved or its documents made, in words for the admin. */
export class DocumentSetError extends Error {}
export class DocumentSetConflict extends Error {}

const own = <T>(entries: Iterable<readonly [string, T]>): Record<string, T> =>
  Object.assign(Object.create(null), Object.fromEntries(entries))

const named = (name: string, error: unknown): never => {
  if (error instanceof TemplateError)
    throw new DocumentSetError(`${name}: ${error.message}`)
  throw error
}

const pathOf = (files: Files, { name, md5 }: DocumentSetPdf) => {
  const path = files.find(md5)
  if (!path) throw new DocumentSetError(`${name}: no such uploaded file`)
  return path
}

export function readFileChoice(input: unknown): DocumentSetPdf {
  const file = (input ?? {}) as Record<string, unknown>
  const { name, md5, attachUnchanged } = file
  if (typeof name !== 'string' || !name.trim() || typeof md5 !== 'string')
    throw new DocumentSetError('Expected each file’s name and checksum')
  if (attachUnchanged !== undefined && typeof attachUnchanged !== 'boolean')
    throw new DocumentSetError('Expected whether to attach the file unchanged')
  return {
    name: name.trim(),
    md5: md5.toLowerCase(),
    ...(attachUnchanged && { attachUnchanged }),
  }
}

/** Reads the uploaded PDF and the fields it names for this kind of security. */
export async function inspectFile(
  files: Files,
  kind: SecurityKind,
  file: DocumentSetPdf,
): Promise<DocumentSetFile> {
  const path = pathOf(files, file)
  try {
    if (file.attachUnchanged) {
      await validatePdf(path)
      return { ...file, fields: [] }
    }
    const fields = await readFields(path)
    if (!fields.length)
      throw new TemplateError(
        'No fillable fields found. Choose Attach unchanged for a supporting PDF.',
      )
    const problem = fields
      .map(field => templateFieldProblem(kind, field))
      .find(Boolean)
    if (problem) throw new TemplateError(problem)
    return { ...file, fields }
  } catch (error) {
    return named(file.name, error)
  }
}

/** The set an admin sent, with its files read, or an error naming what is wrong. */
export async function readDocumentSet(
  files: Files,
  input: unknown,
): Promise<Pick<DocumentSet, 'kind' | 'name' | 'files'>> {
  const { kind, name, files: listed } = (input ?? {}) as Record<string, unknown>
  if (!isDraftKind(kind) || typeof name !== 'string' || !Array.isArray(listed))
    throw new DocumentSetError('Expected a type of security, a name and files')
  if (!name.trim()) throw new DocumentSetError('Name is required')
  if (!listed.length) throw new DocumentSetError('Files are required')
  const read: DocumentSetFile[] = []
  for (const file of listed as unknown[])
    read.push(await inspectFile(files, kind, readFileChoice(file)))
  const paths = read.map(({ name }) => pdfName(name).toLowerCase())
  const repeated = read.find((_, i) => paths.indexOf(paths[i]!) !== i)
  if (repeated)
    throw new DocumentSetError(
      `Two files would make ${pdfName(repeated.name)}. Rename ${repeated.name}.`,
    )
  return { kind, name: name.trim(), files: read }
}

const pdfName = (name: string) =>
  `${name.replace(/\.pdf$/i, '').replace(/[\\/:\p{Cc}]/gu, '-')}.pdf`

async function filledPdf(
  path: string,
  file: DocumentSetFile,
  values: ReadonlyMap<string, string>,
  fill: Fill = fillPdf,
): Promise<Buffer> {
  try {
    return await fill(path, values)
  } catch (error) {
    return named(file.name, error)
  }
}

/** A template filled with sample values on the long side, to show what is tight. */
export const previewTemplate = (
  files: Files,
  file: DocumentSetFile,
): Promise<Buffer> => {
  const path = pathOf(files, file)
  return file.fields.length
    ? filledPdf(
        path,
        file,
        new Map(file.fields.map(field => [field, sampleValue(field)])),
      )
    : readFile(path)
}

/** The set's documents for one security, stored as PDFs and ready to attach to its issuance. */
export async function generateDocuments(
  files: Files,
  set: DocumentSet,
  pkg: Package,
  issuance: SecurityIssuance,
  customFields: Record<string, string>,
  fill?: Fill,
): Promise<{
  documents: Document[]
  generated: DocumentsSource
}> {
  const values = documentValues(pkg, issuance, customFields)
  const fields = [...new Set(set.files.flatMap(file => file.fields))]
  const problem = missingFieldsProblem(missingFields(fields, values))
  if (problem) throw new DocumentSetError(problem)
  const documents: Document[] = []
  for (const file of set.files) {
    const path = pathOf(files, file)
    const md5 = file.fields.length
      ? files.put(await filledPdf(path, file, values, fill)).md5
      : file.md5
    documents.push({
      id: randomUUID(),
      object_type: 'DOCUMENT',
      path: `${issuance.custom_id.replace(/[\\/:\p{Cc}]/gu, '-')}/${pdfName(file.name)}`,
      md5,
      related_objects: [
        { object_type: issuance.object_type, object_id: issuance.id },
      ],
    })
  }
  return {
    documents,
    generated: {
      customFields,
      values: own(fields.map(field => [field, values.get(field)!] as const)),
      documentIds: documents.map(({ id }) => id!),
    },
  }
}

export function detachGeneratedDocuments(
  pkg: Package,
  generated: GeneratedDocuments | undefined,
): { pkg: Package; removed: Document[] } {
  if (!generated) return { pkg, removed: [] }
  const ids = new Set(generated.documentIds)
  const documents: Document[] = []
  const removed: Document[] = []
  for (const doc of pkg.documents)
    (ids.has(String(doc.id)) ? removed : documents).push(doc)
  return { pkg: { ...pkg, documents }, removed }
}

interface SetRow {
  id: string
  kind: SecurityKind
  name: string
  files: string
  revision: number
}

interface GeneratedRow {
  securityId: string
  setId: string | null
  setRevision: number
  customFields: string
  values: string
  documentIds: string
}

const SELECT_GENERATED = `SELECT security_id AS securityId, set_id AS setId, set_revision AS setRevision,
  custom_fields AS customFields, field_values AS "values", document_ids AS documentIds
  FROM generated_documents WHERE lineage = ?`

const generatedOf = (row: GeneratedRow): GeneratedDocuments => ({
  setId: row.setId,
  setRevision: row.setRevision,
  customFields: JSON.parse(row.customFields),
  values: JSON.parse(row.values),
  documentIds: JSON.parse(row.documentIds),
})

const SET_COLUMNS = 'id, kind, name, files, revision'
const setOf = ({ files, ...row }: SetRow): DocumentSet => ({
  ...row,
  files: JSON.parse(files) as DocumentSetFile[],
})

export function documentSetStore(db: DatabaseSync) {
  return {
    list: () =>
      (
        db
          .prepare(
            `SELECT ${SET_COLUMNS} FROM document_set ORDER BY name COLLATE NOCASE`,
          )
          .all() as unknown as SetRow[]
      ).map(setOf),
    find(id: string): DocumentSet | undefined {
      const row = db
        .prepare(`SELECT ${SET_COLUMNS} FROM document_set WHERE id = ?`)
        .get(id) as unknown as SetRow | undefined
      return row && setOf(row)
    },
    save(
      id: string,
      { kind, name, files }: Pick<DocumentSet, 'kind' | 'name' | 'files'>,
      revision: number | null,
      user: number,
    ) {
      const json = JSON.stringify(files)
      return revision === null
        ? db
            .prepare(
              `INSERT INTO document_set (id, kind, name, files, updated_by) VALUES (?, ?, ?, ?, ?)
               ON CONFLICT (id) DO NOTHING`,
            )
            .run(id, kind, name, json, user).changes
        : db
            .prepare(
              `UPDATE document_set SET name = ?, files = ?, revision = revision + 1, updated_by = ?,
                   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               WHERE id = ? AND kind = ? AND revision = ?`,
            )
            .run(name, json, user, id, kind, revision).changes
    },
    remove: (id: string, revision: number) =>
      db
        .prepare('DELETE FROM document_set WHERE id = ? AND revision = ?')
        .run(id, revision).changes,
    /** Each plan's default set by kind of security. */
    planDefaults(lineage: number) {
      const rows = db
        .prepare(
          'SELECT plan_id AS planId, kind, set_id AS setId FROM plan_document_set WHERE lineage = ?',
        )
        .all(lineage) as unknown as {
        planId: string
        kind: SecurityKind
        setId: string
      }[]
      const plans: Record<
        string,
        Partial<Record<SecurityKind, string>>
      > = Object.create(null)
      for (const { planId, kind, setId } of rows)
        (plans[planId] ??= {})[kind] = setId
      return plans
    },
    setPlanDefault(
      lineage: number,
      planId: string,
      kind: SecurityKind,
      setId: string | null,
    ) {
      if (setId === null) {
        db.prepare(
          'DELETE FROM plan_document_set WHERE lineage = ? AND plan_id = ? AND kind = ?',
        ).run(lineage, planId, kind)
        return
      }
      db.prepare(
        `INSERT INTO plan_document_set (lineage, plan_id, kind, set_id) VALUES (?, ?, ?, ?)
         ON CONFLICT (lineage, plan_id, kind) DO UPDATE SET set_id = excluded.set_id`,
      ).run(lineage, planId, kind, setId)
    },
    generated(lineage: number): Record<string, GeneratedDocuments> {
      const rows = db
        .prepare(SELECT_GENERATED)
        .all(lineage) as unknown as GeneratedRow[]
      return own(rows.map(row => [row.securityId, generatedOf(row)] as const))
    },
    findGenerated(lineage: number, securityId: string) {
      const row = db
        .prepare(`${SELECT_GENERATED} AND security_id = ?`)
        .get(lineage, securityId) as unknown as GeneratedRow | undefined
      return row && generatedOf(row)
    },
    /** Forgets what the documents said, but not that the security needs them made again. */
    withdrawGenerated(lineage: number, securityId: string) {
      db.prepare(
        `UPDATE generated_documents SET custom_fields = '{}', field_values = '{}', document_ids = '[]'
         WHERE lineage = ? AND security_id = ?`,
      ).run(lineage, securityId)
    },
    /** The caller saves the ledger version and generation provenance in one transaction. */
    recordGenerated(
      lineage: number,
      securityId: string,
      set: DocumentSet,
      { customFields, values, documentIds }: DocumentsSource,
    ) {
      const current = db
        .prepare(
          'SELECT 1 FROM document_set WHERE id = ? AND revision = ? AND kind = ? AND name = ? AND files = ?',
        )
        .get(
          set.id,
          set.revision,
          set.kind,
          set.name,
          JSON.stringify(set.files),
        )
      if (!current) throw new DocumentSetConflict()
      db.prepare(
        `INSERT INTO generated_documents
             (lineage, security_id, set_id, set_revision, custom_fields, field_values, document_ids)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (lineage, security_id) DO UPDATE SET
           set_id = excluded.set_id, set_revision = excluded.set_revision, custom_fields = excluded.custom_fields,
           field_values = excluded.field_values, document_ids = excluded.document_ids`,
      ).run(
        lineage,
        securityId,
        set.id,
        set.revision,
        JSON.stringify(customFields),
        JSON.stringify(values),
        JSON.stringify(documentIds),
      )
    },
  }
}
