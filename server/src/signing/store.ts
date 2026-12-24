import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { SecurityKind } from '@start-equity/engine'
import { docuseal } from './docuseal.ts'
import { documenso } from './documenso.ts'
import type { SigningService } from './service.ts'

const SERVICES = { documenso, docuseal }
export type ServiceKind = keyof typeof SERVICES
export const isServiceKind = (kind: unknown): kind is ServiceKind =>
  typeof kind === 'string' && Object.hasOwn(SERVICES, kind)

export interface ServiceSettings {
  kind: ServiceKind
  address: string
  apiKey: string
}

export type Connect = (settings: ServiceSettings) => SigningService
export const connect: Connect = ({ kind, address, apiKey }) =>
  SERVICES[kind](address, apiKey)

export interface AgreementTemplate {
  templateId: string
  /** The template's signer who is the holder. */
  holderSigner: string
  /** The template's other signers, by ID. */
  signers: Record<string, { name: string; email: string }>
  /** StartEquity's field for each template field it fills, by the template field's ID. */
  fields: Record<string, string>
}

export interface Agreement extends AgreementTemplate {
  id: string
  securityKind: SecurityKind
  name: string
  revision: number
}

/** What a document was made with. */
export interface Sent {
  stakeholderId: string
  holder: { name: string; email: string }
  /** By the template's field IDs. */
  values: Record<string, string>
}

export interface SigningDocument {
  id: number
  lineage: number
  securityId: string
  template: AgreementTemplate
  state:
    'sending' | 'pending' | 'cancelling' | 'signed' | 'declined' | 'cancelled'
  documentId: string | null
  sent: Sent | null
  /** Where each signer signs, by the template's signer IDs. */
  links: Record<string, string> | null
  problem: string | null
}

type Row<T, K extends keyof T> = Omit<T, K> & Record<K, string>

const AGREEMENT = `SELECT id, security_kind AS securityKind, name, template_id AS templateId,
  holder_signer AS holderSigner, signers, fields, revision FROM agreement`
const agreementOf = (row: Row<Agreement, 'signers' | 'fields'>): Agreement => ({
  ...row,
  signers: JSON.parse(row.signers),
  fields: JSON.parse(row.fields),
})

const DOCUMENT = `SELECT id, lineage, security_id AS securityId, template, state,
  document_id AS documentId, sent, links, problem FROM signing_document`
const UNFINISHED = "state IN ('sending', 'pending', 'cancelling')"
const documentOf = (row: {
  template: string
  sent: string | null
  links: string | null
}): SigningDocument =>
  ({
    ...row,
    template: JSON.parse(row.template),
    sent: row.sent && JSON.parse(row.sent),
    links: row.links && JSON.parse(row.links),
  }) as unknown as SigningDocument

export function signingStore(db: DatabaseSync) {
  const documents = (where: string, ...bindings: (string | number)[]) =>
    (
      db
        .prepare(`${DOCUMENT} ${where}`)
        .all(...bindings) as unknown as Parameters<typeof documentOf>[0][]
    ).map(documentOf)

  return {
    service: () =>
      db
        .prepare(
          'SELECT kind, address, api_key AS apiKey, revision FROM signing_service',
        )
        .get() as unknown as
        (ServiceSettings & { revision: string }) | undefined,
    connect({ kind, address, apiKey }: ServiceSettings) {
      db.prepare(
        `INSERT INTO signing_service (singleton, kind, address, api_key, revision) VALUES (1, ?, ?, ?, ?)
         ON CONFLICT (singleton) DO UPDATE SET
           kind = excluded.kind, address = excluded.address, api_key = excluded.api_key, revision = excluded.revision`,
      ).run(kind, address, apiKey, randomUUID())
    },
    /** Forgets the service and what names its templates, paused requests included. */
    disconnect() {
      db.exec(
        `UPDATE signing_document SET state = 'cancelled' WHERE state = 'sending';
         DELETE FROM agreement;
         DELETE FROM signing_service`,
      )
    },

    agreements: () =>
      (
        db
          .prepare(`${AGREEMENT} ORDER BY name COLLATE NOCASE`)
          .all() as unknown as Parameters<typeof agreementOf>[0][]
      ).map(agreementOf),
    agreement(id: string) {
      const row = db.prepare(`${AGREEMENT} WHERE id = ?`).get(id) as unknown as
        Parameters<typeof agreementOf>[0] | undefined
      return row && agreementOf(row)
    },
    saveAgreement(agreement: Agreement, revision: number | null) {
      const { id, securityKind, name, templateId, holderSigner } = agreement
      const signers = JSON.stringify(agreement.signers)
      const fields = JSON.stringify(agreement.fields)
      return revision === null
        ? db
            .prepare(
              `INSERT INTO agreement (id, security_kind, name, template_id, holder_signer, signers, fields)
               VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
            )
            .run(
              id,
              securityKind,
              name,
              templateId,
              holderSigner,
              signers,
              fields,
            ).changes
        : db
            .prepare(
              `UPDATE agreement SET name = ?, template_id = ?, holder_signer = ?, signers = ?,
                 fields = ?, revision = revision + 1
               WHERE id = ? AND security_kind = ? AND revision = ?`,
            )
            .run(
              name,
              templateId,
              holderSigner,
              signers,
              fields,
              id,
              securityKind,
              revision,
            ).changes
    },
    removeAgreement: (id: string, revision: number) =>
      db
        .prepare('DELETE FROM agreement WHERE id = ? AND revision = ?')
        .run(id, revision).changes,

    /** Each plan's default agreement by kind of security. */
    planDefaults(lineage: number) {
      const plans: Record<
        string,
        Partial<Record<SecurityKind, string>>
      > = Object.create(null)
      for (const { planId, kind, agreementId } of db
        .prepare(
          `SELECT plan_id AS planId, security_kind AS kind, agreement_id AS agreementId
           FROM plan_agreement WHERE lineage = ?`,
        )
        .all(lineage) as unknown as {
        planId: string
        kind: SecurityKind
        agreementId: string
      }[])
        (plans[planId] ??= {})[kind] = agreementId
      return plans
    },
    setPlanDefault(
      lineage: number,
      planId: string,
      kind: SecurityKind,
      agreementId: string | null,
    ) {
      db.prepare(
        'DELETE FROM plan_agreement WHERE lineage = ? AND plan_id = ? AND security_kind = ?',
      ).run(lineage, planId, kind)
      if (agreementId !== null)
        db.prepare(
          'INSERT INTO plan_agreement (lineage, plan_id, security_kind, agreement_id) VALUES (?, ?, ?, ?)',
        ).run(lineage, planId, kind, agreementId)
    },

    hasUnfinished: () =>
      !!db
        .prepare(`SELECT 1 FROM signing_document WHERE ${UNFINISHED} LIMIT 1`)
        .get(),
    /** Documents the service still has to be asked about. */
    unfinished: () => documents(`WHERE ${UNFINISHED} ORDER BY id`),
    /** The selected agreement survives a suspension of signing. */
    current: (lineage: number, securityId: string) =>
      documents(
        `WHERE lineage = ? AND security_id = ? AND state IN ('sending', 'pending', 'declined')`,
        lineage,
        securityId,
      )[0],
    documents: (lineage: number) =>
      documents(
        `WHERE lineage = ? AND (state IN ('sending', 'pending', 'declined') OR problem IS NOT NULL) ORDER BY id`,
        lineage,
      ),
    /** Changes to the reusable agreement do not affect this security's documents. */
    request(
      lineage: number,
      securityId: string,
      { templateId, holderSigner, signers, fields }: AgreementTemplate,
    ) {
      db.prepare(
        "INSERT INTO signing_document (lineage, security_id, template, state) VALUES (?, ?, ?, 'sending')",
      ).run(
        lineage,
        securityId,
        JSON.stringify({ templateId, holderSigner, signers, fields }),
      )
    },
    /** Stops the document a holder is to sign; the next sync tells the service. */
    withdraw(lineage: number, securityId: string) {
      db.prepare(
        `UPDATE signing_document SET problem = NULL,
           state = CASE WHEN state = 'pending' THEN 'cancelling' ELSE 'cancelled' END
         WHERE lineage = ? AND security_id = ? AND state IN ('sending', 'pending', 'declined')`,
      ).run(lineage, securityId)
    },
    /** Records a document the service made, unless it was withdrawn meanwhile. */
    sent(
      id: number,
      documentId: string,
      sent: Sent,
      links: Record<string, string>,
    ) {
      db.prepare(
        `UPDATE signing_document SET document_id = ?, sent = ?, links = ?, problem = NULL,
           state = CASE WHEN state = 'sending' THEN 'pending' ELSE 'cancelling' END
         WHERE id = ?`,
      ).run(documentId, JSON.stringify(sent), JSON.stringify(links), id)
    },
    finish(
      id: number,
      state: 'signed' | 'declined' | 'cancelled',
      problem: string | null = null,
    ) {
      db.prepare(
        'UPDATE signing_document SET state = ?, problem = ? WHERE id = ?',
      ).run(state, problem, id)
    },
    setProblem({ id, state }: SigningDocument, problem: string | null) {
      db.prepare(
        'UPDATE signing_document SET problem = ? WHERE id = ? AND state = ?',
      ).run(problem, id, state)
    },
  }
}

export type SigningStore = ReturnType<typeof signingStore>
