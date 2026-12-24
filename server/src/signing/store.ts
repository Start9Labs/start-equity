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

export function signingAddress(value: unknown): string | undefined {
  const url = typeof value === 'string' && URL.parse(value)
  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.href.includes('?') ||
    url.href.includes('#')
  )
    return undefined
  return url.href.replace(/\/+$/, '')
}

export interface ServiceSettings {
  kind: ServiceKind
  address: string
  apiKey: string
}

/** Address changes must keep the same signing installation and data. */
export type ProvidedService = Pick<ServiceSettings, 'kind' | 'address'>
export function providedService(
  env: Record<string, string | undefined>,
): ProvidedService | undefined {
  const kind = env['SIGNING_SERVICE']
  const configured = env['SIGNING_ADDRESS']
  if (!kind && !configured) return undefined
  const address = signingAddress(configured)
  if (!isServiceKind(kind) || !address)
    throw new Error(
      'SIGNING_SERVICE must be documenso or docuseal, and SIGNING_ADDRESS its HTTP or HTTPS address without credentials, a query, or a fragment',
    )
  return { kind, address }
}

export type Connect = (settings: ServiceSettings) => SigningService
export const connect: Connect = ({ kind, address, apiKey }) =>
  SERVICES[kind](address, apiKey)

type StoredConnection = Omit<ServiceSettings, 'address'> & {
  id: string
  address: string | null
}

/** The connected service. Its effective address is empty when it is no longer configured. */
export interface Connection extends ServiceSettings {
  id: string
  /** Null follows the host configuration for the stored kind. */
  storedAddress: string | null
}

/** Names a template with the connection it came from, so it can't be taken for another service's. */
export const templateRef = (connectionId: string, templateId: string) =>
  `${connectionId}:${templateId}`

/** The template's own ID, or undefined when it came from another connection. */
export const templateIdIn = (
  connection: Connection | undefined,
  ref: string,
): string | undefined => {
  const prefix = connection && templateRef(connection.id, '')
  return prefix && ref.startsWith(prefix) ? ref.slice(prefix.length) : undefined
}

/** What a document shows. */
export interface Sent {
  stakeholderId: string
  holder: { name: string; email: string }
  /** By StartEquity's field name. */
  values: Record<string, string>
}

export interface SigningLink {
  name: string
  url: string
  holder: boolean
}

export interface SigningDocument {
  id: number
  lineage: number
  securityId: string
  template: string
  state:
    'sending' | 'pending' | 'cancelling' | 'signed' | 'declined' | 'cancelled'
  documentId: string | null
  sent: Sent | null
  links: SigningLink[] | null
  problem: string | null
}

const DOCUMENT = `SELECT id, lineage, security_id AS securityId, template, state,
  document_id AS documentId, sent, links, problem FROM signing_document`
const UNFINISHED = "state IN ('sending', 'pending', 'cancelling')"
const documentOf = (row: {
  sent: string | null
  links: string | null
}): SigningDocument =>
  ({
    ...row,
    sent: row.sent && JSON.parse(row.sent),
    links: row.links && JSON.parse(row.links),
  }) as unknown as SigningDocument

export function signingStore(db: DatabaseSync, provided?: ProvidedService) {
  const addressOf = ({
    kind,
    address,
  }: Pick<StoredConnection, 'kind' | 'address'>) =>
    address ?? (kind === provided?.kind ? provided.address : undefined)

  const documents = (where: string, ...bindings: (string | number)[]) =>
    (
      db
        .prepare(`${DOCUMENT} ${where}`)
        .all(...bindings) as unknown as Parameters<typeof documentOf>[0][]
    ).map(documentOf)

  return {
    addressOf,
    connection(): Connection | undefined {
      const row = db
        .prepare(
          'SELECT id, kind, address, api_key AS apiKey FROM signing_service',
        )
        .get() as unknown as StoredConnection | undefined
      return (
        row && {
          ...row,
          storedAddress: row.address,
          address: addressOf(row) ?? '',
        }
      )
    },
    connect({ kind, address, apiKey }: Omit<StoredConnection, 'id'>) {
      db.prepare(
        'INSERT INTO signing_service (singleton, id, kind, address, api_key) VALUES (1, ?, ?, ?, ?)',
      ).run(randomUUID(), kind, address, apiKey)
    },
    setKey({ id, apiKey: previousKey }: Connection, apiKey: string) {
      return db
        .prepare(
          'UPDATE signing_service SET api_key = ? WHERE id = ? AND api_key = ?',
        )
        .run(apiKey, id, previousKey).changes
    },
    /** Forgets the service, its templates, and requests it holds no open document for. */
    disconnect() {
      db.exec(
        `UPDATE signing_document SET state = 'cancelled', problem = NULL WHERE state IN ('sending', 'declined');
         DELETE FROM plan_agreement;
         DELETE FROM signing_service`,
      )
    },

    /** Each plan's default template by kind of security. */
    planDefaults(lineage: number) {
      const plans: Record<
        string,
        Partial<Record<SecurityKind, string>>
      > = Object.create(null)
      for (const { planId, kind, template } of db
        .prepare(
          `SELECT plan_id AS planId, security_kind AS kind, template
           FROM plan_agreement WHERE lineage = ?`,
        )
        .all(lineage) as unknown as {
        planId: string
        kind: SecurityKind
        template: string
      }[])
        (plans[planId] ??= {})[kind] = template
      return plans
    },
    setPlanDefault(
      lineage: number,
      planId: string,
      kind: SecurityKind,
      template: string | null,
    ) {
      db.prepare(
        'DELETE FROM plan_agreement WHERE lineage = ? AND plan_id = ? AND security_kind = ?',
      ).run(lineage, planId, kind)
      if (template !== null)
        db.prepare(
          'INSERT INTO plan_agreement (lineage, plan_id, security_kind, template) VALUES (?, ?, ?, ?)',
        ).run(lineage, planId, kind, template)
    },

    hasUnfinished: () =>
      !!db
        .prepare(`SELECT 1 FROM signing_document WHERE ${UNFINISHED} LIMIT 1`)
        .get(),
    /** Documents the service still has to be asked about. */
    unfinished: () => documents(`WHERE ${UNFINISHED} ORDER BY id`),
    /** The chosen template survives a suspension of signing. */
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
    /** Asks for a document; the next sync sends it. */
    request(lineage: number, securityId: string, template: string) {
      db.prepare(
        "INSERT INTO signing_document (lineage, security_id, template, state) VALUES (?, ?, ?, 'sending')",
      ).run(lineage, securityId, template)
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
    sent(id: number, documentId: string, sent: Sent, links: SigningLink[]) {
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
