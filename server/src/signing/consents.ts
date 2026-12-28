import type { DatabaseSync } from 'node:sqlite'
import type { DraftValue, Package } from '@start-equity/engine'
import {
  approvalCovers,
  describeGrants,
  grantTerms,
  type GrantTerms,
} from '@start-equity/engine/board-consent'
import {
  SigningError,
  type SigningService,
  type TemplateDetails,
} from './service.ts'
import { templateIdIn, type SigningLink } from './store.ts'
import type { Ledger, SigningContext, SigningJob } from './sync.ts'

export interface Signer {
  name: string
  email: string
  /** Present only when the reviewed template had no email for this signer. */
  enteredEmail?: true
}

export type SignerLink = Pick<Signer, 'name' | 'email'> & { url: string }

interface ConsentTemplate {
  /** The template may leave a signer's email address to whoever sends it. */
  signers: { id: string; name: string; email: string | null }[]
  /** StartEquity's value for each template field it fills, by the template field's ID. */
  fields: Record<string, 'company_name' | 'grants'>
  /** The text fields left to a signer. */
  left: { id: string; signer: string; fields: string[] }[]
}

const FIELD_NAMES = new Map<string, ConsentTemplate['fields'][string]>([
  ['company name', 'company_name'],
  ['grants', 'grants'],
])

/** Reads a template as a board consent, or says what to change in the service. */
export function readConsentTemplate({
  fields,
  signers,
}: TemplateDetails): ConsentTemplate | { problem: string } {
  const found: ConsentTemplate['signers'] = []
  for (const { id, name, email: address, requiresSignature } of signers) {
    const email = address?.trim() || null
    if (requiresSignature === false)
      return { problem: `Require a signature from ${name} in the template` }
    if (
      email &&
      found.some(d => d.email?.toLowerCase() === email.toLowerCase())
    )
      return { problem: `Two signers in the template use ${email}` }
    if (!email && found.some(d => !d.email && d.name === name))
      return {
        problem: `Two signers without an email address are named ${name} in the template. Give them different names.`,
      }
    found.push({ id, name, email })
  }
  if (!found.length)
    return {
      problem: 'Add a signer for everyone who must approve to the template',
    }
  const used: ConsentTemplate['fields'] = Object.create(null)
  const left = new Map(
    found.map(({ id, name }) => [
      id,
      { id, signer: name, fields: [] as string[] },
    ]),
  )
  for (const { id, name, crops, signerId } of fields) {
    const value = FIELD_NAMES.get(
      name
        .trim()
        .toLowerCase()
        .replace(/[\s_-]+/g, ' '),
    )
    if (!value) {
      left.get(signerId)?.fields.push(name)
      continue
    }
    // A list of grants is always wrapped, whatever its field says.
    if (crops && value !== 'grants')
      return {
        problem: `${name} would cut off a long value. In Documenso, open the field’s advanced settings and set its overflow to Auto.`,
      }
    used[id] = value
  }
  if (!Object.values(used).includes('grants'))
    return { problem: 'Add a text field named “Grants” to the template' }
  return {
    signers: found,
    fields: used,
    left: [...left.values()].filter(({ fields }) => fields.length),
  }
}

const PAGE_LINES = 44
const LINE_LENGTH = 70

/** The Grants value, bounded for a full-page Documenso field at normal text size. */
export function consentGrants(
  pkg: Package,
  drafts: readonly { id: string; fields: DraftValue }[],
): { grants: string } | { problem: string } {
  const grants = describeGrants(pkg, drafts)
  const lines = grants
    .split('\n')
    .reduce((total, text) => total + Math.ceil(text.length / LINE_LENGTH), 0)
  return lines <= PAGE_LINES
    ? { grants }
    : {
        problem:
          'These grants are too long to list on one page. Send fewer at once.',
      }
}

/** Resolves confirmed recipients only while the template's signer names and addresses match. */
export function confirmedSigners(
  signers: ConsentTemplate['signers'],
  confirmed: readonly Signer[],
): ({ id: string } & Signer)[] | undefined {
  if (confirmed.length !== signers.length) return undefined
  const key = (name: string, templateEmail: string | null) =>
    JSON.stringify([name, templateEmail?.trim().toLowerCase() ?? null])
  const bySigner = new Map(
    confirmed.map(s => [key(s.name, s.enteredEmail ? null : s.email), s]),
  )
  const resolved: ({ id: string } & Signer)[] = []
  for (const { id, name, email } of signers) {
    const reviewed = bySigner.get(key(name, email))
    if (!reviewed) return undefined
    resolved.push({
      id,
      name,
      email: email ?? reviewed.email.trim(),
      ...(reviewed.enteredEmail && { enteredEmail: true as const }),
    })
  }
  return resolved
}

export interface Consent {
  id: number
  lineage: number
  state:
    'sending' | 'pending' | 'cancelling' | 'approved' | 'declined' | 'cancelled'
  template: string | null
  signers: Signer[]
  documentId: string | null
  links: SigningLink[] | null
  /** How many signers have signed so far. */
  signed: number
  approvedOn: string | null
  problem: string | null
  /** How emailing the signers went; null when nobody was emailed. */
  notice: string | null
  createdAt: string
}

/** A draft in a consent. */
interface ConsentDraft {
  id: string
  fields: DraftValue
  terms: GrantTerms
}

/** A draft's place with the board: what it approved, or is asked to. */
export interface DraftApproval {
  consentId: number
  state: Consent['state']
  approvedOn: string | null
  terms: GrantTerms
}

const CONSENT = `SELECT id, lineage, state, template, signers, document_id AS documentId, links,
  signed, approved_on AS approvedOn, problem, notice, created_at AS createdAt FROM board_consent`
const UNFINISHED = "state IN ('sending', 'pending', 'cancelling')"
/** Sent, and neither signed by everyone nor refused. */
export const isOut = ({ state }: Pick<Consent, 'state'>) =>
  state === 'sending' || state === 'pending'

export function consentStore(db: DatabaseSync) {
  const consents = (where: string, ...bindings: (string | number)[]) =>
    db
      .prepare(`${CONSENT} ${where}`)
      .all(...bindings)
      .map(
        row =>
          ({
            ...row,
            signers: JSON.parse(String(row['signers'])),
            links: row['links'] && JSON.parse(String(row['links'])),
          }) as unknown as Consent,
      )

  const add = (
    lineage: number,
    state: 'sending' | 'approved',
    template: string | null,
    signers: readonly Signer[],
    approvedOn: string | null,
    drafts: readonly { id: string; terms: GrantTerms }[],
  ) => {
    const id = Number(
      db
        .prepare(
          'INSERT INTO board_consent (lineage, state, template, signers, approved_on) VALUES (?, ?, ?, ?, ?)',
        )
        .run(lineage, state, template, JSON.stringify(signers), approvedOn)
        .lastInsertRowid,
    )
    const link = db.prepare(
      'UPDATE draft SET consent_id = ?, consent_terms = ? WHERE id = ?',
    )
    for (const draft of drafts)
      link.run(id, JSON.stringify(draft.terms), draft.id)
    return id
  }

  return {
    find: (id: number) => consents('WHERE id = ?', id)[0],
    unfinished: () => consents(`WHERE ${UNFINISHED} ORDER BY id`),
    /** Those still waiting on someone, and those refused whose drafts nobody has dealt with. */
    open: (lineage: number) =>
      consents(
        `WHERE lineage = ? AND (state IN ('sending', 'pending') OR (
           state = 'declined' AND id IN (SELECT consent_id FROM draft))) ORDER BY id`,
        lineage,
      ),
    drafts: (id: number): ConsentDraft[] =>
      db
        .prepare(
          `SELECT id, fields, consent_terms AS terms FROM draft
           WHERE consent_id = ? ORDER BY updated_at, id`,
        )
        .all(id)
        .map(row => ({
          id: String(row['id']),
          fields: JSON.parse(String(row['fields'])),
          terms: JSON.parse(String(row['terms'])),
        })),
    approval(draftId: string): DraftApproval | undefined {
      const row = db
        .prepare(
          `SELECT c.id AS consentId, c.state, c.approved_on AS approvedOn, d.consent_terms AS terms
           FROM draft d JOIN board_consent c ON c.id = d.consent_id WHERE d.id = ?`,
        )
        .get(draftId)
      return (
        row &&
        ({
          ...row,
          terms: JSON.parse(String(row['terms'])),
        } as unknown as DraftApproval)
      )
    },
    request: (
      lineage: number,
      template: string,
      signers: readonly Signer[],
      drafts: readonly { id: string; terms: GrantTerms }[],
    ) => add(lineage, 'sending', template, signers, null, drafts),
    record: (
      lineage: number,
      approvedOn: string,
      drafts: readonly { id: string; terms: GrantTerms }[],
    ) => add(lineage, 'approved', null, [], approvedOn, drafts),
    /** Takes one draft out of an approval. */
    unlink(draftId: string) {
      db.prepare(
        'UPDATE draft SET consent_id = NULL, consent_terms = NULL WHERE id = ?',
      ).run(draftId)
    },
    /** Ends a consent for every draft in it; the next sync tells the service. */
    withdraw(id: number) {
      db.prepare(
        `UPDATE board_consent SET problem = NULL,
           state = CASE WHEN state = 'pending' THEN 'cancelling' ELSE 'cancelled' END
         WHERE id = ? AND state IN ('sending', 'pending', 'declined')`,
      ).run(id)
      db.prepare(
        'UPDATE draft SET consent_id = NULL, consent_terms = NULL WHERE consent_id = ?',
      ).run(id)
    },
    /** Stops following every open consent of a service that is no longer connected. */
    abandon() {
      db.exec(
        `UPDATE draft SET consent_id = NULL, consent_terms = NULL
         WHERE consent_id IN (SELECT id FROM board_consent WHERE ${UNFINISHED});
         UPDATE board_consent SET state = 'cancelled', problem = NULL WHERE ${UNFINISHED}`,
      )
    },
    /** Records a document the service made, unless it was withdrawn meanwhile. */
    sent(id: number, documentId: string, links: readonly SigningLink[]) {
      db.prepare(
        `UPDATE board_consent SET document_id = ?, links = ?, problem = NULL,
           state = CASE WHEN state = 'sending' THEN 'pending' ELSE 'cancelling' END
         WHERE id = ?`,
      ).run(documentId, JSON.stringify(links), id)
    },
    hasState: ({ id, state }: Pick<Consent, 'id' | 'state'>) =>
      !!db
        .prepare('SELECT 1 FROM board_consent WHERE id = ? AND state = ?')
        .get(id, state),
    setSigned({ id }: Consent, signed: number) {
      db.prepare(
        'UPDATE board_consent SET signed = ? WHERE id = ? AND signed <> ?',
      ).run(signed, id, signed)
    },
    setNotice(id: number, notice: string) {
      db.prepare('UPDATE board_consent SET notice = ? WHERE id = ?').run(
        notice,
        id,
      )
    },
    /** Ignores replies to work the app has stopped following. */
    finish(
      { id, state: previous }: Consent,
      state: 'approved' | 'declined' | 'cancelled',
      approvedOn: string | null = null,
    ) {
      db.prepare(
        `UPDATE board_consent SET state = ?, approved_on = ?, links = NULL, problem = NULL
         WHERE id = ? AND state = ?`,
      ).run(state, approvedOn, id, previous)
    },
    setProblem({ id, state }: Consent, problem: string | null) {
      db.prepare(
        'UPDATE board_consent SET problem = ? WHERE id = ? AND state = ?',
      ).run(problem, id, state)
    },
  }
}

export type ConsentStore = ReturnType<typeof consentStore>

export interface ConsentOptions {
  store: ConsentStore
  latest: () => Ledger | undefined
  transact: (change: () => void) => void
  today: () => string
  /** Keeps the signed files. Approves the consent's drafts too, unless it was stopped first. */
  approve: (
    consent: Consent,
    pkg: Package,
    files: { name: string; bytes: Buffer }[],
    signedOn: string,
  ) => string | undefined
  /** Emails each signer only the link issued for their signer ID. */
  notify: (consentId: number, issuer: string, links: SignerLink[]) => void
}

/** What the signing service still has to be asked about each board consent (R-BOARD-4). */
export function consentJobs({
  store,
  latest,
  transact,
  today,
  approve,
  notify,
}: ConsentOptions): () => SigningJob[] {
  /** The consent's ledger and drafts while it still lists what they say; otherwise it is withdrawn. */
  const current = (consent: Consent) => {
    if (!store.hasState(consent)) return undefined
    const ledger = latest()
    const drafts = store.drafts(consent.id)
    if (
      ledger?.lineage === consent.lineage &&
      drafts.length &&
      drafts.every(({ fields, terms }) =>
        approvalCovers(terms, grantTerms(ledger.package, fields), null),
      )
    )
      return { pkg: ledger.package, drafts }
    transact(() => store.withdraw(consent.id))
    return undefined
  }

  const request = async (
    consent: Consent,
    { signing, connection, send }: SigningContext,
  ) => {
    if (!current(consent)) return
    const templateId = templateIdIn(connection, consent.template!)
    if (templateId === undefined)
      throw new SigningError(
        'The template is from a service no longer connected',
      )
    const template = await signing.template(templateId)
    const now = current(consent)
    if (!now) return
    const reading = readConsentTemplate(template)
    if ('problem' in reading) throw new SigningError(reading.problem)
    const signers = confirmedSigners(reading.signers, consent.signers)
    if (!signers)
      throw new SigningError(
        'The template’s signers changed since you confirmed them. Stop this consent and send it again.',
      )
    const document = consentGrants(now.pkg, now.drafts)
    if ('problem' in document) throw new SigningError(document.problem)
    const issuer = now.pkg.issuer.legal_name
    const values = { company_name: issuer, grants: document.grants }
    const fields = Object.entries(reading.fields)
    await send(
      {
        template,
        reference: `Board consent ${consent.id}`,
        signers: signers.map(({ id, name, email }) => ({ id, name, email })),
        values: Object.fromEntries(
          fields.map(([id, name]) => [id, values[name]]),
        ),
        wrapFields: fields.flatMap(([id, name]) =>
          name === 'grants' ? [id] : [],
        ),
      },
      ({ id, links: urls }) => {
        const links = signers.map(({ id, name, email }) => ({
          name,
          email,
          url: urls[id]!,
        }))
        store.sent(
          consent.id,
          id,
          links.map(({ name, url }) => ({ name, url, holder: false })),
        )
        if (store.hasState({ id: consent.id, state: 'pending' }))
          notify(consent.id, issuer, links)
      },
    )
  }

  const keep = async (
    signing: SigningService,
    consent: Consent,
    signedOn: string,
  ) => {
    const files = await signing.signed(consent.documentId!)
    if (
      consent.state === 'pending' ? !current(consent) : !store.hasState(consent)
    )
      return
    const ledger = latest()
    if (!ledger || ledger.lineage !== consent.lineage) {
      store.finish(consent, 'cancelled')
      return
    }
    const problem = approve(consent, ledger.package, files, signedOn || today())
    if (problem) throw new SigningError(problem)
  }

  const cancel = async (signing: SigningService, consent: Consent) => {
    const status = await signing.cancel(consent.documentId!)
    if (status.state === 'signed') await keep(signing, consent, status.on)
    else store.finish(consent, 'cancelled')
  }

  const check = async (signing: SigningService, consent: Consent) => {
    if (!current(consent)) return
    const status = await signing.status(consent.documentId!)
    if (status.state === 'signed') await keep(signing, consent, status.on)
    else if (status.state === 'declined') store.finish(consent, 'declined')
    else {
      store.setSigned(consent, status.signed)
      if (consent.problem) store.setProblem(consent, null)
    }
  }

  return () =>
    store.unfinished().map(consent => ({
      key: `consent-${consent.id}`,
      state: consent.state,
      problem: consent.problem,
      run: context =>
        consent.state === 'sending'
          ? request(consent, context)
          : consent.state === 'cancelling'
            ? cancel(context.signing, consent)
            : check(context.signing, consent),
      fail: problem => store.setProblem(consent, problem),
    }))
}
