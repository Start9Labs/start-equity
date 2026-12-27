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

/** What the host says about signing. Without it, admins connect a service themselves. */
export interface HostedSigning {
  /** Null when the host wants none. */
  kind: ServiceKind | null
  /** Absent while the service can't be reached yet. */
  settings?: ServiceSettings
  /** Previous services’ addresses by API key; null suspends contact. */
  others?: ReadonlyMap<string, string | null>
}

function otherServices(json: string | undefined) {
  if (!json) return undefined
  try {
    const values: unknown = JSON.parse(json)
    if (!values || typeof values !== 'object' || Array.isArray(values))
      throw new Error()
    const entries = Object.entries(values as Record<string, unknown>)
    return new Map(
      entries.map(([apiKey, value]) => {
        const address = value === null ? null : signingAddress(value)
        if (!apiKey || address === undefined) throw new Error()
        return [apiKey, address] as const
      }),
    )
  } catch {
    throw new Error(
      'SIGNING_OTHERS must be a JSON object that gives each other service’s web address, or null, by its API key',
    )
  }
}

export function hostedSigning(
  env: Record<string, string | undefined>,
): HostedSigning | undefined {
  const kind = env['SIGNING_SERVICE']
  const address = env['SIGNING_ADDRESS']
  const apiKey = env['SIGNING_API_KEY']
  const known = otherServices(env['SIGNING_OTHERS'])
  if (!kind && !address && !apiKey && !known) return undefined
  const others = known && { others: known }
  if (kind === 'none' && !address && !apiKey) return { kind: null, ...others }
  if (isServiceKind(kind)) {
    if (!address && !apiKey) return { kind, ...others }
    const at = signingAddress(address)
    if (at && apiKey) {
      if (known?.has(apiKey))
        throw new Error('SIGNING_OTHERS must not list the SIGNING_API_KEY')
      return { kind, settings: { kind, address: at, apiKey }, ...others }
    }
  }
  throw new Error(
    'SIGNING_SERVICE must be none, documenso or docuseal. A service comes with both its SIGNING_ADDRESS, an HTTP or HTTPS address without credentials, a query, or a fragment, and its SIGNING_API_KEY, or with neither while it is unavailable',
  )
}

export type Connect = (settings: ServiceSettings) => SigningService
export const connect: Connect = ({ kind, address, apiKey }) =>
  SERVICES[kind](address, apiKey)

/** The connected service. Its address is empty until the host gives it again. */
export interface Connection extends ServiceSettings {
  id: string
  /** Whether the host configured it, rather than an admin. */
  hosted: boolean
}

interface HostedConnection {
  superseded: boolean
  /** Undefined keeps the saved settings. Null forbids contacting the connected service. */
  settings?: ServiceSettings | null
}

/** Listed previous services keep their identity even at a reused address. */
export function hostedConnection(
  host: HostedSigning | undefined,
  current: Connection | undefined,
): HostedConnection {
  if (!host) return { superseded: false }
  const { kind, settings, others } = host
  if (current?.hosted) {
    const { kind, apiKey } = current
    const address = others?.get(apiKey)
    if (address !== undefined)
      return {
        superseded: true,
        settings: address === null ? null : { kind, address, apiKey },
      }
  }
  if (kind === null) return { superseded: !!current?.hosted }
  if (settings)
    return current?.kind === kind &&
      (current.address === settings.address ||
        current.apiKey === settings.apiKey)
      ? { superseded: false, settings }
      : { superseded: true }
  return {
    superseded: false,
    settings: current?.hosted && current.kind === kind ? null : undefined,
  }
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
  /** For an amendment, every term agreed once it is signed, shown on it or not. */
  agreed?: Record<string, string>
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
  /** Whether it amends an agreement already signed. */
  amendment: boolean
  state:
    'sending' | 'pending' | 'cancelling' | 'signed' | 'declined' | 'cancelled'
  documentId: string | null
  sent: Sent | null
  links: SigningLink[] | null
  problem: string | null
}

const DOCUMENT = `SELECT id, lineage, security_id AS securityId, template, amendment, state,
  document_id AS documentId, sent, links, problem FROM signing_document`
const UNFINISHED = "state IN ('sending', 'pending', 'cancelling')"
const documentOf = (row: {
  amendment: number
  sent: string | null
  links: string | null
}): SigningDocument =>
  ({
    ...row,
    amendment: row.amendment === 1,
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
    connection(): Connection | undefined {
      const row = db
        .prepare(
          `SELECT id, kind, coalesce(address, '') AS address, api_key AS apiKey, hosted
           FROM signing_service`,
        )
        .get() as unknown as
        (Omit<Connection, 'hosted'> & { hosted: number }) | undefined
      return row && { ...row, hosted: row.hosted === 1 }
    },
    connect({ kind, address, apiKey }: ServiceSettings, hosted: boolean) {
      db.prepare(
        'INSERT INTO signing_service (singleton, id, kind, address, api_key, hosted) VALUES (1, ?, ?, ?, ?, ?)',
      ).run(randomUUID(), kind, address, apiKey, hosted ? 1 : 0)
    },
    /** Follows the connected service to where the host says it is now. */
    followHost({ address, apiKey }: ServiceSettings) {
      db.prepare(
        `UPDATE signing_service SET address = ?1, api_key = ?2, hosted = 1
         WHERE address IS NOT ?1 OR api_key <> ?2 OR hosted = 0`,
      ).run(address, apiKey)
    },
    setManualKey({ id, apiKey: previousKey }: Connection, apiKey: string) {
      return db
        .prepare(
          'UPDATE signing_service SET api_key = ?, hosted = 0 WHERE id = ? AND api_key = ?',
        )
        .run(apiKey, id, previousKey).changes
    },
    /** Forgets the service, its templates and every agreement still open there. */
    disconnect() {
      db.exec(
        `UPDATE signing_document SET state = 'cancelled', problem = NULL WHERE ${UNFINISHED} OR state = 'declined';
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
    hasCancellingAmendment: (lineage: number, securityId: string) =>
      !!db
        .prepare(
          "SELECT 1 FROM signing_document WHERE lineage = ? AND security_id = ? AND amendment = 1 AND state = 'cancelling' LIMIT 1",
        )
        .get(lineage, securityId),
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
    /** What the security's holder last signed. */
    lastSigned: (lineage: number, securityId: string) =>
      documents(
        `WHERE lineage = ? AND security_id = ? AND state = 'signed' AND sent IS NOT NULL ORDER BY id DESC LIMIT 1`,
        lineage,
        securityId,
      )[0],
    /** Asks for a document; the next sync sends it. */
    request(
      lineage: number,
      securityId: string,
      template: string,
      amendment = false,
    ) {
      db.prepare(
        "INSERT INTO signing_document (lineage, security_id, template, amendment, state) VALUES (?, ?, ?, ?, 'sending')",
      ).run(lineage, securityId, template, amendment ? 1 : 0)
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
    hasState: ({ id, state }: SigningDocument) =>
      !!db
        .prepare('SELECT 1 FROM signing_document WHERE id = ? AND state = ?')
        .get(id, state),
    /** Ignores replies to work the app has stopped following. */
    finish(
      { id, state: previous }: SigningDocument,
      state: 'signed' | 'declined' | 'cancelled',
      problem: string | null = null,
    ) {
      db.prepare(
        'UPDATE signing_document SET state = ?, problem = ? WHERE id = ? AND state = ?',
      ).run(state, problem, id, previous)
    },
    setProblem({ id, state }: SigningDocument, problem: string | null) {
      db.prepare(
        'UPDATE signing_document SET problem = ? WHERE id = ? AND state = ?',
      ).run(problem, id, state)
    },
  }
}

export type SigningStore = ReturnType<typeof signingStore>
