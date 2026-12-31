import { randomBytes, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  acceptance,
  awaitingAcceptanceIds,
  dec,
  describeWindows,
  documentCollectionProblem,
  documentName,
  documentsForHolder,
  draftTransactions,
  EngineError,
  exercisable,
  exercise,
  exerciseQuantity,
  exerciseRequestTerms,
  exerciseTermsKey,
  holderEquity,
  isAcceptance,
  isDraftKind,
  isDraftValue,
  isIsoDate,
  issuanceKind,
  isIssuance,
  isModificationReason,
  isNoteDraft,
  isObjectKind,
  isoLimit,
  isoView,
  isRetraction,
  isReversible,
  isTerminationType,
  issuanceOf,
  matchesExerciseRequest,
  MAX_DOCUMENT_BYTES,
  MODIFICATION_REASONS,
  modifyIssuance,
  NO_COMPANY,
  OCF_COLLECTIONS,
  objectName,
  reverseRemoval,
  reverseTermination,
  removeVestingSchedule,
  saveObject,
  snapshot,
  terminate,
  TERMINATION_TYPES,
  unaccepted,
  type Document,
  type DraftValue,
  type IsoTermination,
  type FieldChange,
  type Package,
  type SecurityIssuance,
  type Transaction,
} from '@start-equity/engine'
import {
  describeRepurchaseTerms,
  EMPTY_TERMS_BOOK,
  recordedRepurchaseTerms,
  repurchaseTermsProblem,
} from '@start-equity/engine/repurchase'
import {
  applyPlanWindows,
  describeOptionTerms,
  EMPTY_OPTION_TERMS,
  optionTermsProblem,
  optionWindowsKey,
  recordedOptionTerms,
} from '@start-equity/engine/option-terms'
import { isRoundModel } from '@start-equity/engine/round'
import {
  isClosingInput,
  isLaterClosingInput,
  closeRound,
  closingDraft,
  addClosing,
  type Closing,
} from '@start-equity/engine/closing'
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express'
import compression from 'compression'
import helmet from 'helmet'
import {
  acceptInvitation,
  changePassword,
  discardInvitation,
  EMAIL_PREFERENCES,
  emailAddress,
  emailPreferences,
  emailTaken,
  endSessions,
  hasPassword,
  hasPendingInvitation,
  INVITED,
  invite,
  invitedUser,
  PasswordError,
  pendingEmail,
  requestEmailChange,
  RESET_DAYS,
  SESSION_MAX_AGE_MS,
  setEmail,
  setEmailPreferences,
  signIn,
  signInName,
  signOut,
  signOutOthers,
  SSO_SESSION_MS,
  takeEmailChange,
  tokenHash,
  UNEXPIRED_SESSION,
  USER_COLUMNS,
  userForToken,
  type EmailPreference,
  type User,
  LOCAL_ACTIVE,
  localUser,
  createSignInLink,
  signInLinkUser,
  takeSignInLink,
  SIGN_IN_LINK_MINUTES,
} from './auth.ts'
import { auditLog, userSubject, type AuditRecord } from './audit.ts'
import { amendedIsoGrantTerms, shortenedExpirations, transact } from './db.ts'
import { draftStore, isDraftRevision } from './drafts.ts'
import { optionTermsStore } from './option-terms.ts'
import { repurchaseTermsStore } from './repurchase-terms.ts'
import { exerciseStore } from './exercises.ts'
import { roundStore } from './rounds.ts'
import { fileStore } from './files.ts'
import {
  agreementChanges,
  agreementValues,
} from '@start-equity/engine/agreement-fields'
import {
  approvalCovers,
  grantTerms,
  type GrantTerms,
} from '@start-equity/engine/board-consent'
import {
  confirmedSigners,
  consentGrants,
  consentJobs,
  consentStore,
  isOut,
  readConsentTemplate,
  type Consent,
  type Signer,
  type SignerLink,
  type DraftApproval,
} from './signing/consents.ts'
import { SigningError } from './signing/service.ts'
import {
  connect as connectService,
  hostedConnection,
  isServiceKind,
  signingAddress,
  signingStore,
  templateIdIn,
  templateRef,
  type Connect,
  type Connection,
  type HostedSigning,
  type SigningDocument,
} from './signing/store.ts'
import {
  agreementContents,
  canAmend,
  holderSigningUrl,
  readTemplate,
  signingSync,
  signingView,
  type Amendment,
  type Ledger,
} from './signing/sync.ts'
import type { Mailer } from './mail.ts'
import type { Sso, SsoPending, SsoSettings } from './sso.ts'
import {
  SSO_PENDING_MS,
  ssoAccounts,
  type PendingSignIn,
} from './sso-accounts.ts'
import {
  ledgerChangeProblem,
  packageProblem,
  prepareAppend,
  prepareDocuments,
} from './ocf.ts'

/** A build output whose name changes with its content. */
const HASHED_FILE = /[\\/](?:main|chunk|styles)-[\w-]+\.(?:js|css)$/

// Services sharing a hostname share cookies across ports, so the name is the app's own.
const COOKIE = 'start_equity_session'
const ATTEMPTS = 10
const WINDOW_MS = 15 * 60_000

type Authed = Request & {
  user: User
  token: string
  viewing?: true
}

const cookieToken = (req: Request, name = COOKIE) =>
  req.headers.cookie
    ?.split(';')
    .map(c => c.trim())
    .find(c => c.startsWith(`${name}=`))
    ?.slice(name.length + 1)

const SSO_COOKIE = 'start_equity_sso'

/** A path on this origin to return to after signing in, as a browser would resolve it. */
const localReturnPath = (value: unknown) => {
  if (typeof value !== 'string' || !value.startsWith('/')) return '/'
  const origin = 'https://start-equity.invalid'
  const next = URL.parse(value, origin)
  if (next?.origin !== origin || next.pathname.startsWith('//')) return '/'
  return `${next.pathname}${next.search}${next.hash}`
}

const providerManages = (res: Response, what: string) =>
  res
    .status(409)
    .json({ error: `The identity provider manages this account’s ${what}` })

const isPackage = (value: unknown): value is Package => {
  if (!value || typeof value !== 'object') return false
  const pkg = value as Record<string, unknown>
  return (
    typeof pkg['issuer'] === 'object' &&
    OCF_COLLECTIONS.every(([collection]) => Array.isArray(pkg[collection]))
  )
}

const EXERCISE_ALREADY_DECIDED = Symbol('exercise already decided')

const utcToday = () => new Date().toISOString().slice(0, 10)

interface SavedAppend {
  seq: number
  package: Package
  transactions: readonly Transaction[]
}

const auditActions: Partial<Record<Transaction['object_type'], string>> = {
  TX_EQUITY_COMPENSATION_EXERCISE: 'security.exercised',
  TX_PLAN_SECURITY_EXERCISE: 'security.exercised',
  TX_STOCK_REPURCHASE: 'security.repurchased',
  TX_STOCK_PLAN_RETURN_TO_POOL: 'security.returned_to_pool',
  TX_STOCK_CONVERSION: 'security.converted',
  TX_CONVERTIBLE_CONVERSION: 'security.converted',
  TX_STOCK_CLASS_SPLIT: 'stock_class.split',
  TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT: 'stock_class.authorized',
  TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT: 'issuer.authorized',
  TX_STOCK_CLASS_CONVERSION_RATIO_ADJUSTMENT: 'stock_class.ratio',
  TX_STOCK_PLAN_POOL_ADJUSTMENT: 'stock_plan.reserved',
}

const auditAction = (tx: Transaction) => {
  if (isIssuance(tx)) return 'security.issued'
  if (isAcceptance(tx)) return 'security.accepted'
  if (isRetraction(tx)) return 'security.retracted'
  const action = auditActions[tx.object_type]
  if (action) return action
  if (isReversible(tx)) return 'security.cancelled'
  if (tx.object_type.endsWith('_TRANSFER')) return 'security.transferred'
  if (tx.object_type.startsWith('TX_VESTING_')) return 'security.vesting'
  return 'ledger.appended'
}

function auditSubject(pkg: Package, tx: Transaction) {
  if ('security_id' in tx) {
    const issued = issuanceOf(pkg, tx.security_id)
    return { subject: tx.security_id, label: issued?.custom_id }
  }
  if ('stock_class_id' in tx) {
    const cls = pkg.stockClasses.find(c => c.id === tx.stock_class_id)
    return { subject: tx.stock_class_id, label: cls?.name }
  }
  if ('stock_plan_id' in tx) {
    const plan = pkg.stockPlans.find(p => p.id === tx.stock_plan_id)
    return { subject: tx.stock_plan_id, label: plan?.plan_name }
  }
  if ('issuer_id' in tx) {
    return { subject: tx.issuer_id, label: pkg.issuer.legal_name }
  }
  return {}
}

const KIND_NAMES = {
  issuer: 'the company',
  stakeholder: 'stakeholder',
  stockClass: 'stock class',
  stockPlan: 'plan',
  vestingTerms: 'vesting schedule',
  valuation: 'valuation',
} as const

const capTableConflict = (res: Response) =>
  res
    .status(409)
    .json({ error: 'The cap table has changed. Reload and try again.' })

const nothingToAccept = (res: Response) =>
  res.status(409).json({ error: 'This security has nothing to accept' })

const draftConflict = (res: Response) =>
  res
    .status(409)
    .json({ error: 'The draft has changed. Reload and try again.' })

const signingConflict = (res: Response) =>
  res.status(409).json({
    error: 'The signing service changed. Reload and try again.',
  })

const signingLabel = ({ hosted, kind, address }: Connection) =>
  hosted ? kind : address

const draftEdit = (req: Request, res: Response) => {
  const { fields, revision }: { fields?: unknown; revision?: unknown } =
    req.body ?? {}
  if (
    !isDraftValue(fields) ||
    (revision !== null && !isDraftRevision(revision))
  ) {
    res.status(400).json({ error: 'Expected draft fields and their revision' })
    return undefined
  }
  if (
    fields.vesting_start === undefined ||
    (fields.kind === 'convertible' && fields.convertible_type === undefined) ||
    (isNoteDraft(fields) &&
      [fields.interest_rate, fields.day_count, fields.maturity_date].includes(
        undefined,
      ))
  ) {
    res
      .status(409)
      .json({ error: 'Reload this draft before saving or issuing it.' })
    return undefined
  }
  return {
    id: String(req.params['id']),
    fields,
    revision,
  }
}

const consentChanged = (res: Response, error: string) =>
  res.status(409).json({ error: `${error} Reload and try again.` })

const isSigner = (value: unknown): value is Signer =>
  !!value &&
  typeof value === 'object' &&
  'name' in value &&
  typeof value.name === 'string' &&
  'email' in value &&
  typeof value.email === 'string' &&
  (!('enteredEmail' in value) || value.enteredEmail === true)

interface ObservedDraft {
  id: string
  revision: number
  approvedConsent: number | null
}

type BoardApprovalRequest = { basedOn: unknown; drafts: ObservedDraft[] } & (
  | { kind: 'send'; template: string; signers: Signer[] }
  | { kind: 'record'; approvedOn: string; document: unknown }
)

const isObservedDraft = (value: unknown): value is ObservedDraft =>
  !!value &&
  typeof value === 'object' &&
  'id' in value &&
  typeof value.id === 'string' &&
  'revision' in value &&
  isDraftRevision(value.revision) &&
  'approvedConsent' in value &&
  (value.approvedConsent === null ||
    (typeof value.approvedConsent === 'number' &&
      Number.isSafeInteger(value.approvedConsent) &&
      value.approvedConsent > 0))

function boardApprovalRequest(req: Request): BoardApprovalRequest | undefined {
  const { basedOn, drafts, template, signers, approvedOn, document } =
    req.body ?? {}
  if (
    !Array.isArray(drafts) ||
    !drafts.length ||
    !drafts.every(isObservedDraft) ||
    new Set(drafts.map(({ id }) => id)).size !== drafts.length
  )
    return undefined
  if (template === undefined)
    return isIsoDate(approvedOn)
      ? { kind: 'record', basedOn, drafts, approvedOn, document }
      : undefined
  if (
    typeof template === 'string' &&
    Array.isArray(signers) &&
    signers.length &&
    signers.every(isSigner)
  )
    return { kind: 'send', basedOn, drafts, template, signers }
  return undefined
}

/** Rolls back a closing whose pro forma changed under it. */
class RoundConflict extends Error {}

/** A board consent as a company document, out of holders' sight. */
const consentDocument = (
  { issuer }: Package,
  on: string,
  name: string,
  md5: string,
): Document => ({
  id: randomUUID(),
  object_type: 'DOCUMENT',
  path: `Board consents/${on} ${name.replace(/[\\/:\p{Cc}]/gu, '-')}`,
  md5,
  related_objects: [{ object_type: 'ISSUER', object_id: issuer.id }],
})

function recordDocumentAdds(
  record: AuditRecord,
  user: User | null,
  packageSeq: number,
  documents: readonly Document[],
) {
  for (const doc of documents)
    record(user, {
      action: 'document.added',
      subject: String(doc.id),
      label: documentName(doc),
      packageSeq,
    })
}

/** Runs a request to the signing service, or answers 422 with why it failed. */
const askService = async <T>(
  res: Response,
  work: () => Promise<T>,
): Promise<{ done: T } | undefined> => {
  try {
    return { done: await work() }
  } catch (error) {
    if (!(error instanceof SigningError)) throw error
    res.status(422).json({ error: error.message })
    return undefined
  }
}

const roundConflict = (res: Response) =>
  res
    .status(409)
    .json({ error: 'The pro forma has changed. Reload and try again.' })

const roundEdit = (req: Request, res: Response) => {
  const { name, model }: { name?: unknown; model?: unknown } = req.body ?? {}
  if (typeof name !== 'string' || !name.trim() || !isRoundModel(model)) {
    res.status(400).json({ error: 'Expected a named pro forma' })
    return undefined
  }
  return { name: name.trim(), model }
}

const requestOrigin = (req: Request) => `${req.protocol}://${req.get('host')}`

function configuredOrigin(value: string | undefined) {
  if (!value) return undefined
  const url = URL.parse(value)
  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error('PUBLIC_ORIGIN must be an HTTP or HTTPS origin')
  }
  return url.origin
}

const copyableLink = (
  origin: string,
  { token, expiresAt }: ReturnType<typeof invite>,
) => ({
  inviteUrl: `${origin}/invite/${token}`,
  expiresAt,
  emailed: false,
  emailError: null,
})

async function deliverLink(
  send: Mailer,
  link: ReturnType<typeof copyableLink>,
  to: string,
  subject: string,
  text: string,
) {
  try {
    await send(to, subject, text)
    return { ...link, emailed: true }
  } catch (error) {
    return { ...link, emailError: (error as Error).message }
  }
}

/** Acceptance mail identifies the issuer, never the security. */
const sendAcceptanceNotice = (
  send: Mailer,
  email: string,
  issuer: string,
  origin: string,
  subject: string,
) =>
  send(
    email,
    subject,
    `${issuer} has a security awaiting your acceptance on StartEquity. Sign in to review and accept it:\n\n${origin}/\n`,
  )

/** The API under `/_api`, and `web` (the built frontend) everywhere else when given. */
export function createApp(
  db: DatabaseSync,
  {
    web,
    mailer,
    publicOrigin,
    files: documentsDir,
    sso,
    connect = connectService,
    hostedSigning,
    signingInterval = 60_000,
  }: {
    web?: string
    mailer?: Mailer
    publicOrigin?: string
    files?: string
    sso?: { settings: SsoSettings; client: Sso }
    connect?: Connect
    hostedSigning?: HostedSigning | undefined
    /** How often to ask the signing service about unsigned documents, in milliseconds. */
    signingInterval?: number
  } = {},
) {
  const files = documentsDir === undefined ? undefined : fileStore(documentsDir)
  const attempts = new Map<string, { names: string[]; reset: number }>()
  const drafts = draftStore(db)
  const signing = signingStore(db)
  const consents = consentStore(db)
  const repurchaseTerms = repurchaseTermsStore(db)
  const optionTerms = optionTermsStore(db)
  const rounds = roundStore(db)
  const exercises = exerciseStore(db)
  const audit = auditLog(db)
  const canonicalOrigin = configuredOrigin(publicOrigin)

  const nextAttempt = (key: string, name = '') => {
    const now = performance.now()
    // Windows expire in insertion order.
    for (const [attemptKey, { reset }] of attempts) {
      if (reset > now) break
      attempts.delete(attemptKey)
    }
    const { names, reset } = attempts.get(key) ?? {
      names: [],
      reset: now + WINDOW_MS,
    }
    if (names.length < ATTEMPTS) return { names: [...names, name], reset }
  }

  /** Success forgives the key's failures against `name` alone. */
  const attemptPassword = <T>(
    key: string,
    res: Response,
    rejected: { status: 401 | 403; error: string },
    verify: () => T | undefined,
    name = '',
  ): T | undefined => {
    const attempt = nextAttempt(key, name)
    if (!attempt) {
      res.status(429).json({ error: 'Too many attempts; try again later' })
      return
    }
    const result = verify()
    if (result === undefined) {
      attempts.set(key, attempt)
      res.status(rejected.status).json({ error: rejected.error })
      return
    }
    const names = attempt.names.filter(failed => failed !== name)
    if (names.length) attempts.set(key, { ...attempt, names })
    else attempts.delete(key)
    return result
  }

  const currentPasswordMatches = (
    userId: number,
    password: string,
    res: Response,
  ) =>
    attemptPassword(
      `account:${userId}`,
      res,
      {
        status: 403,
        error: localUser(db, userId)?.passwordless
          ? 'Set a password first'
          : 'Your current password is wrong',
      },
      () => hasPassword(db, userId, password) || undefined,
    )

  const withCurrentPassword = <T>(
    userId: number,
    password: string,
    res: Response,
    write: (record: AuditRecord) => T,
  ): T | undefined =>
    audit.write(record => {
      if (currentPasswordMatches(userId, password, res)) return write(record)
    })

  const latest = () => {
    const row = db
      .prepare(
        'SELECT seq, package, created_at FROM package_version ORDER BY seq DESC LIMIT 1',
      )
      .get() as { seq: number; package: string; created_at: string } | undefined
    return (
      row && {
        ...row,
        package: JSON.parse(row.package) as Package,
        lineage: lineageStart(),
      }
    )
  }

  /** The first version of the current cap table. Imported IDs belong to that lineage. */
  const lineageStart = () =>
    (
      db
        .prepare(
          'SELECT COALESCE(MAX(seq), 0) AS seq FROM package_version WHERE replaces = 1',
        )
        .get() as { seq: number }
    ).seq

  const inCurrentLineage = (
    row: NonNullable<ReturnType<typeof latest>>,
    seq: unknown,
  ) =>
    typeof seq === 'number' &&
    Number.isSafeInteger(seq) &&
    seq >= row.lineage &&
    seq <= row.seq

  const ownStakeholder = (user: User, lineage = lineageStart()) =>
    user.stakeholderLineage === lineage ? user.stakeholderId : null

  const accounts = ssoAccounts(db, sso?.settings, ownStakeholder)

  /** Holders retain their original route even after their link expires. */
  const sessionUser = (user: User) => {
    const stakeholderId =
      user.role === 'holder' ? user.stakeholderId : ownStakeholder(user)
    return {
      username: user.username,
      role: user.role,
      stakeholderId,
      stakeholderLineage:
        stakeholderId === null ? null : user.stakeholderLineage,
      sso: user.ssoSub !== null,
    }
  }

  const observedStakeholder = (
    id: string,
    packageSeq: unknown,
    res: Response,
  ) => {
    const row = latest()
    if (!row || !inCurrentLineage(row, packageSeq)) {
      capTableConflict(res)
      return undefined
    }
    const stakeholder = row.package.stakeholders.find(s => s.id === id)
    if (!stakeholder) {
      res.status(400).json({ error: 'No such stakeholder' })
      return undefined
    }
    return { stakeholder, lineage: row.lineage }
  }

  const linkedAccount = (lineage: number, stakeholderId: string) =>
    db
      .prepare(
        'SELECT id, username FROM user WHERE stakeholder_lineage = ? AND stakeholder_id = ?',
      )
      .get(lineage, stakeholderId) as
      { id: number; username: string } | undefined

  const linkedAccountId = (lineage: number, stakeholderId: string) =>
    linkedAccount(lineage, stakeholderId)?.id

  const noticeIssued = async (
    send: Mailer,
    saved: SavedAppend,
    lineage: number,
    actorId: number,
    origin: string,
  ) => {
    const issued = saved.transactions.filter(isIssuance)
    if (!issued.length) return
    const { securities } = snapshot(saved.package, utcToday())
    const waiting = awaitingAcceptanceIds(saved.package, securities)
    const holders = new Set(
      issued
        .filter(tx => waiting.has(tx.security_id))
        .map(tx => tx.stakeholder_id),
    )
    const recipients = [...holders].flatMap(id => {
      const account = linkedAccount(lineage, id)
      if (!account || account.id === actorId) return []
      const email = emailAddress(account.username)
      return email ? [email] : []
    })
    const issuer = saved.package.issuer.legal_name
    for (const email of recipients) {
      try {
        await sendAcceptanceNotice(
          send,
          email,
          issuer,
          origin,
          `A new security from ${issuer} to accept`,
        )
      } catch {}
    }
  }

  /** Only a committed ledger append can trigger issuance mail. */
  const commitAppend = <T extends SavedAppend | undefined>(
    req: Request,
    lineage: number,
    save: (record: AuditRecord) => T,
  ): T => {
    const saved = audit.write(save)
    if (saved && mailer) {
      const { user } = req as Authed
      void noticeIssued(
        mailer,
        saved,
        lineage,
        user.id,
        canonicalOrigin ?? requestOrigin(req),
      ).catch(() => {})
    }
    return saved
  }

  /** Callers must authorize access to the ledger before checking its version. */
  const requireVersion = (
    basedOn: unknown,
    current: number | null | undefined,
    res: Response,
  ) => {
    if (current !== undefined && basedOn === current) return true
    capTableConflict(res)
    return false
  }

  const observedVersion = (basedOn: unknown, res: Response, row = latest()) =>
    requireVersion(basedOn, row?.seq, res) ? row : undefined

  const observedQueryVersion = (
    req: Request,
    res: Response,
    row?: ReturnType<typeof latest>,
  ) => {
    const basedOn = req.query['basedOn']
    return observedVersion(
      typeof basedOn === 'string' ? Number(basedOn) : undefined,
      res,
      row,
    )
  }

  const users = () =>
    db
      .prepare(
        `SELECT user.id, user.username, user.role, user.stakeholder_id AS stakeholderId,
           COALESCE(user.stakeholder_lineage = ?, 1) AS current,
           user.created_at AS createdAt,
           ${INVITED} AS invited,
           user.sso_sub IS NOT NULL AS sso,
           invitation.expires_at AS invitationExpiresAt
         FROM user LEFT JOIN invitation ON invitation.user_id = user.id
         ORDER BY user.username`,
      )
      .all(lineageStart())
      .map(({ invited, current, sso, ...user }) => ({
        ...user,
        invited: !!invited,
        current: !!current,
        sso: !!sso,
      }))

  /** An undeliverable notification does not undo a recorded request. */
  const notifyAdmins = async (
    preference: EmailPreference,
    subject: string,
    text: string,
  ) => {
    if (!mailer) return
    const admins = db
      .prepare("SELECT id FROM user WHERE role = 'admin'")
      .all() as { id: number }[]
    // A saved SSO role grants no mail access without a live session.
    const recipient = db.prepare(
      `SELECT username FROM user WHERE id = ? AND role = 'admin' AND (
         ${LOCAL_ACTIVE} OR (sso_sub IS NOT NULL AND EXISTS (
           SELECT 1 FROM session WHERE user_id = user.id AND ${UNEXPIRED_SESSION}
         ))
       )`,
    )
    for (const { id } of admins) {
      const email = emailAddress(
        recipient.get(id, new Date().toISOString())?.['username'],
      )
      if (!email || !emailPreferences(db, id)[preference]) continue
      try {
        await mailer(email, subject, text)
      } catch {}
    }
  }

  /** Delivery failure does not invalidate the invitation. */
  const sendInvitation = async (
    req: Request,
    username: string,
    role: User['role'],
    invitation: ReturnType<typeof invite>,
  ) => {
    const link = copyableLink(requestOrigin(req), invitation)
    const email = emailAddress(username)
    if (!mailer || !email) return link
    const company = latest()?.package.issuer.legal_name
    const capTable = company ? `${company}'s cap table` : 'the cap table'
    return deliverLink(
      mailer,
      link,
      email,
      `Your invitation to ${company ?? 'StartEquity'}`,
      `${(req as Authed).user.username} invited you to ${
        {
          holder: company ? `see your equity in ${company}` : 'see your equity',
          viewer: `view ${capTable}`,
          admin: `manage ${capTable}`,
        }[role]
      } on StartEquity.\n\nAccept here before ${link.expiresAt.slice(0, 10)}:\n\n${link.inviteUrl}\n`,
    )
  }

  const sendResetLink =
    mailer && canonicalOrigin
      ? (
          email: string,
          invitation: ReturnType<typeof invite>,
          passwordless: boolean,
        ) => {
          const link = copyableLink(canonicalOrigin, invitation)
          const expires = link.expiresAt.slice(0, 16).replace('T', ' ')
          return deliverLink(
            mailer,
            link,
            email,
            passwordless
              ? 'Set a StartEquity password'
              : 'Reset your StartEquity password',
            `Choose a ${passwordless ? '' : 'new '}StartEquity password for ${email} here before ${expires} UTC:\n\n${link.inviteUrl}\n\nThe link works once. If you didn't ask for this, ignore this email; ${passwordless ? 'nothing changes' : 'your password stays as it is'}.\n`,
          )
        }
      : undefined

  const sendSignInLink =
    mailer && canonicalOrigin
      ? (email: string, token: string) =>
          mailer(
            email,
            'Sign in to StartEquity',
            `Sign in to StartEquity as ${email} here within ${SIGN_IN_LINK_MINUTES} minutes:\n\n${canonicalOrigin}/sign-in/${token}\n\nThe link works once. If you didn't ask for this, ignore this email.\n`,
          )
      : undefined
  const emailLinks = !!sendSignInLink

  const authenticate = (req: Request, res: Response, next: NextFunction) => {
    const token = cookieToken(req)
    const user = token ? userForToken(db, token) : undefined
    if (!token || !user) {
      res.status(401).json({ error: 'Sign in' })
      return
    }
    const viewAs = user.role === 'admin' ? req.query['viewAs'] : undefined
    if (viewAs === undefined) {
      Object.assign(req, { user, token })
      next()
      return
    }
    if (req.method !== 'GET') {
      res.status(403).json({
        error: 'You are viewing as a holder. Stop viewing to change anything.',
      })
      return
    }
    const scope = typeof viewAs === 'string' ? viewAs : ''
    const separator = scope.indexOf(':')
    const lineage = Number(scope.slice(0, separator))
    const stakeholderId = scope.slice(separator + 1)
    if (
      separator < 1 ||
      !Number.isSafeInteger(lineage) ||
      lineage < 1 ||
      !stakeholderId
    ) {
      res
        .status(400)
        .json({ error: 'Expected a stakeholder and lineage to view' })
      return
    }
    Object.assign(req, {
      user: {
        ...user,
        role: 'holder',
        stakeholderId,
        stakeholderLineage: lineage,
      },
      token,
      viewing: true,
    })
    next()
  }

  const saveVersion = (
    pkg: Package,
    note: string,
    user: number | null,
    replaces: boolean,
  ) =>
    Number(
      db
        .prepare(
          'INSERT INTO package_version (package, note, created_by, replaces) VALUES (?, ?, ?, ?)',
        )
        .run(JSON.stringify(pkg), note, user, Number(replaces)).lastInsertRowid,
    )

  /** Writes a validated ledger version and its transaction entries inside the caller's audit transaction. */
  const saveAppend = (
    next: Package,
    transactions: readonly Transaction[],
    note: string,
    user: User | null,
    record: AuditRecord,
  ): SavedAppend => {
    const seq = saveVersion(next, note, user?.id ?? null, false)
    for (const tx of transactions) {
      record(user, {
        action: auditAction(tx),
        ...auditSubject(next, tx),
        ...(isIssuance(tx) && { after: tx }),
        note:
          'reason_text' in tx && typeof tx.reason_text === 'string'
            ? tx.reason_text
            : note,
        packageSeq: seq,
      })
    }
    return { seq, package: next, transactions }
  }

  const compareSignedTerms = (
    { package: pkg, lineage }: Pick<Ledger, 'package' | 'lineage'>,
    issuance: SecurityIssuance,
  ): Amendment | undefined => {
    const signed = signing.lastSigned(lineage, issuance.security_id)
    if (!signed?.sent) return undefined
    const { sent, links } = signed
    const agreed = sent.agreed ?? sent.values
    return {
      agreed,
      changes: agreementChanges(agreed, agreementValues(pkg, issuance)),
      countersigned: !!links?.some(link => !link.holder),
    }
  }

  /** Each change with the day the edit that made it took effect, or was saved when it names none. */
  const amendmentOf = (ledger: Ledger, issuance: SecurityIssuance) => {
    const comparison = compareSignedTerms(ledger, issuance)
    if (!comparison?.changes.length) return comparison
    const id = issuance.security_id
    const dates = audit.modificationDates(id, ledger.lineage)
    const undated = new Set(comparison.changes)
    let seq = ledger.seq
    let savedOn = ''
    const versions = db
      .prepare(
        'SELECT seq, package, created_at FROM package_version WHERE seq >= ? AND seq <= ? ORDER BY seq DESC',
      )
      .iterate(ledger.lineage, seq)
    for (const version of versions) {
      const pkg = JSON.parse(String(version['package'])) as Package
      const before = issuanceOf(pkg, id)
      if (!before) break
      let values: ReadonlyMap<string, string>
      try {
        values = agreementValues(pkg, before)
      } catch (error) {
        if (!(error instanceof EngineError)) throw error
        break
      }
      for (const change of undated) {
        if ((values.get(change.name) ?? '') === change.after) continue
        change.effective = dates.get(seq) ?? savedOn
        undated.delete(change)
      }
      if (!undated.size) break
      seq = Number(version['seq'])
      savedOn = String(version['created_at']).slice(0, 10)
    }
    return comparison
  }

  /** Attaches a signed document, with its holder's acceptance unless it amends, in one version. */
  const acceptSigned = (
    document: SigningDocument,
    pkg: Package,
    issuance: SecurityIssuance,
    signed: { name: string; bytes: Buffer }[],
    signedOn: string,
  ): string | undefined => {
    if (!files) return 'Documents are not stored on this server'
    const today = utcToday()
    const earliest = issuance.date > signedOn ? issuance.date : signedOn
    if (!document.amendment && earliest > today)
      return 'Signed. It is recorded on the issue date.'
    const accepted = document.amendment
      ? []
      : [
          acceptance(
            { id: document.securityId, kind: issuanceKind(issuance) },
            randomUUID(),
            earliest,
          ),
        ]
    const appended = prepareAppend(pkg, accepted, today)
    if ('problem' in appended) return appended.problem
    const attached = prepareDocuments(
      appended.pkg,
      signed.map(({ name, bytes }): Document => ({
        id: randomUUID(),
        object_type: 'DOCUMENT',
        path: `${issuance.custom_id.replace(/[\\/:\p{Cc}]/gu, '-')}/${name.replace(/\.pdf$/i, '').replace(/[\\/:\p{Cc}]/gu, '-')}.pdf`,
        md5: files.put(bytes).md5,
        related_objects: [
          { object_type: issuance.object_type, object_id: issuance.id },
        ],
      })),
    )
    if (attached.problem !== undefined) return attached.problem
    audit.write(record => {
      const { seq } = saveAppend(
        attached.pkg,
        accepted,
        document.amendment
          ? `Amendment of ${issuance.custom_id} signed`
          : `${issuance.custom_id} accepted by signing its agreement`,
        null,
        record,
      )
      if (document.amendment)
        record(null, {
          action: 'amendment.signed',
          subject: document.securityId,
          label: issuance.custom_id,
          packageSeq: seq,
        })
      recordDocumentAdds(record, null, seq, attached.added)
      signing.finish(document, 'signed')
    })
    return undefined
  }

  /** Keeps a signed consent as a company document, with its approval unless it was stopped first (R-BOARD-5). */
  const approveConsent = (
    consent: Consent,
    pkg: Package,
    signed: { name: string; bytes: Buffer }[],
    signedOn: string,
  ): string | undefined => {
    if (!files) return 'Documents are not stored on this server'
    const attached = prepareDocuments(
      pkg,
      signed.map(({ name, bytes }) =>
        consentDocument(
          pkg,
          signedOn,
          `${name.replace(/\.pdf$/i, '')}.pdf`,
          files.put(bytes).md5,
        ),
      ),
    )
    if (attached.problem !== undefined) return attached.problem
    const approved = consent.state === 'pending'
    const note = approved
      ? 'Board consent signed'
      : 'A stopped board consent was signed first'
    audit.write(record => {
      const seq = saveVersion(attached.pkg, note, null, false)
      record(null, {
        action: approved ? 'board_consent.approved' : 'board_consent.late',
        label: signedOn,
        packageSeq: seq,
      })
      recordDocumentAdds(record, null, seq, attached.added)
      consents.finish(
        consent,
        approved ? 'approved' : 'cancelled',
        approved ? signedOn : null,
      )
    })
    return undefined
  }

  /** A failed email leaves the links for an admin to pass on. */
  const notifySigners = async (
    send: Mailer,
    consentId: number,
    issuer: string,
    links: readonly SignerLink[],
  ) => {
    const failed: string[] = []
    for (const { name, email, url } of links) {
      try {
        await send(
          email,
          `A consent from ${issuer} to sign`,
          `${issuer} asks you to approve grants by written consent. Review and sign it here:\n\n${url}\n\nThis link is yours alone. Don’t forward it.\n`,
        )
      } catch {
        failed.push(name)
      }
    }
    consents.setNotice(
      consentId,
      failed.length
        ? `Couldn’t email ${failed.join(', ')}. Pass on their links yourself.`
        : 'Each signer was emailed their link.',
    )
  }

  /** Why a security's holder can't be sent the template, as far as StartEquity can tell alone. */
  const templateProblem = (
    pkg: Package,
    issuance: SecurityIssuance,
    template: unknown,
  ): string | undefined => {
    if (
      typeof template !== 'string' ||
      templateIdIn(signing.connection(), template) === undefined
    )
      return 'The agreement’s template is no longer available. Choose another.'
    const contents = agreementContents(pkg, issuance, [])
    return 'problem' in contents ? contents.problem : undefined
  }

  /** Why the amendment can't be sent to a security's holder, as far as StartEquity can tell alone. */
  const amendmentProblem = (
    ledger: Pick<Ledger, 'package' | 'lineage'>,
    issuance: SecurityIssuance,
    template: unknown,
  ): string | undefined => {
    if (!compareSignedTerms(ledger, issuance)?.changes.length)
      return 'The security’s terms match its signed agreement'
    const security = snapshot(ledger.package, utcToday()).securities.get(
      issuance.security_id,
    )
    if (!canAmend(security)) return 'The security isn’t outstanding'
    return templateProblem(ledger.package, issuance, template)
  }

  const approvalOf = (id: string, terms: GrantTerms) => {
    const approval = consents.approval(id)
    return (
      approval && {
        ...approval,
        covered: approvalCovers(approval.terms, terms, approval.approvedOn),
      }
    )
  }

  const approvedDate = (approval: ReturnType<typeof approvalOf>) =>
    approval?.state === 'approved' && approval.covered
      ? approval.approvedOn
      : null

  /** Ends an open consent for every draft in it, or an approval for this draft alone (R-BOARD-4). */
  const endApproval = (
    draftId: string,
    approval: DraftApproval,
    user: User,
    record: AuditRecord,
  ) => {
    if (isOut(approval)) {
      consents.withdraw(approval.consentId)
      record(user, {
        action: 'board_consent.stopped',
        note: 'A draft in it changed',
      })
    } else consents.unlink(draftId)
  }

  /** Whether saving these fields ends an approval or a consent the admin hasn't agreed to end. */
  const endsConsent = (
    approval: DraftApproval | undefined,
    covered: boolean,
    agreed: unknown,
  ) =>
    !!approval &&
    !covered &&
    (approval.state === 'approved' || isOut(approval)) &&
    approval.consentId !== agreed

  const prepareDraft = (
    pkg: Package,
    id: string,
    fields: DraftValue,
    today: string,
    approvedOn: string | null,
  ):
    | { problem: string }
    | {
        transactions: ReturnType<typeof draftTransactions>
        pkg: Package
      } => {
    try {
      const transactions = draftTransactions(pkg, id, fields, approvedOn)
      const appended = prepareAppend(pkg, transactions, today)
      if ('problem' in appended) return appended
      const problem =
        fields.agreement_template &&
        templateProblem(
          appended.pkg,
          transactions[0],
          fields.agreement_template,
        )
      return problem ? { problem } : { ...appended, transactions }
    } catch (error) {
      if (error instanceof EngineError) return { problem: error.message }
      throw error
    }
  }

  const reviewedConsentDrafts = (
    { basedOn, drafts: chosen }: BoardApprovalRequest,
    res: Response,
  ) => {
    const row = observedVersion(basedOn, res)
    if (!row) return undefined
    const saved = new Map(drafts.list().map(draft => [draft.id, draft]))
    const grants: { id: string; fields: DraftValue; terms: GrantTerms }[] = []
    const today = utcToday()
    for (const { id, revision, approvedConsent } of chosen) {
      const draft = saved.get(id)
      if (
        !draft ||
        draft.revision !== revision ||
        draft.lineage !== row.lineage
      ) {
        draftConflict(res)
        return undefined
      }
      const { fields } = draft
      const terms = grantTerms(row.package, fields)
      const approval = approvalOf(id, terms)
      if (approval && isOut(approval)) {
        draftConflict(res)
        return undefined
      }
      const existing =
        approval && approvedDate(approval) ? approval.consentId : null
      if (existing !== approvedConsent) {
        consentChanged(res, 'This draft’s board approval has changed.')
        return undefined
      }
      const prepared = prepareDraft(row.package, id, fields, today, null)
      if ('problem' in prepared) {
        const holder = row.package.stakeholders.find(
          s => s.id === fields.stakeholder_id,
        )?.name.legal_name
        res.status(422).json({
          error: `${fields.custom_id || holder || 'A draft'} isn’t ready: ${prepared.problem}`,
        })
        return undefined
      }
      grants.push({ id, fields, terms })
    }
    const label = `${grants.length} draft${grants.length === 1 ? '' : 's'}`
    return { row, grants, label }
  }

  const sendBoardConsent = async (
    request: Extract<BoardApprovalRequest, { kind: 'send' }>,
    res: Response,
    user: User,
  ) => {
    const { template, signers } = request
    const connection = signing.connection()
    const id = templateIdIn(connection, template)
    if (!connection || id === undefined) {
      res.status(422).json({
        error: 'The template is no longer available. Choose another.',
      })
      return
    }
    const found = await askService(res, async () =>
      reach(connection).template(id),
    )
    if (!found) return
    const reading = readConsentTemplate(found.done)
    if ('problem' in reading) {
      res.status(422).json({ error: reading.problem })
      return
    }
    const approvers = confirmedSigners(reading.signers, signers)
    if (!approvers) {
      consentChanged(res, 'The template’s signers changed.')
      return
    }
    const unreachable = approvers.find(({ email }) => !emailAddress(email))
    if (unreachable) {
      res.status(422).json({
        error: `Enter an email address for ${unreachable.name}`,
      })
      return
    }
    if (
      new Set(approvers.map(({ email }) => email.toLowerCase())).size !==
      approvers.length
    ) {
      res
        .status(422)
        .json({ error: 'Each signer needs an email address of their own' })
      return
    }
    if (signing.connection()?.id !== connection.id) {
      signingConflict(res)
      return
    }
    const selection = reviewedConsentDrafts(request, res)
    if (!selection) return
    const { row, grants, label } = selection
    const document = consentGrants(row.package, grants)
    if ('problem' in document) {
      res.status(422).json({ error: document.problem })
      return
    }
    audit.write(record => {
      consents.request(
        row.lineage,
        template,
        approvers.map(({ name, email, enteredEmail }) => ({
          name,
          email,
          enteredEmail,
        })),
        grants,
      )
      record(user, {
        action: 'board_consent.sent',
        label,
        note: `“${found.done.name}”, to ${approvers.map(({ name, email }) => `${name} (${email})`).join(', ')}`,
      })
    })
    res.sendStatus(204)
  }

  const recordBoardApproval = (
    request: Extract<BoardApprovalRequest, { kind: 'record' }>,
    res: Response,
    user: User,
  ) => {
    const { approvedOn, document } = request
    if (approvedOn > utcToday()) {
      res
        .status(422)
        .json({ error: 'The approval date can’t be in the future' })
      return
    }
    const selection = reviewedConsentDrafts(request, res)
    if (!selection) return
    const { row, grants, label } = selection
    let attached: ReturnType<typeof prepareDocuments> | undefined
    if (document !== undefined) {
      if (
        !document ||
        typeof document !== 'object' ||
        !('name' in document) ||
        typeof document.name !== 'string' ||
        !('md5' in document) ||
        typeof document.md5 !== 'string' ||
        !files?.find(document.md5)
      ) {
        res.status(400).json({ error: 'Expected an uploaded document' })
        return
      }
      attached = prepareDocuments(row.package, [
        consentDocument(row.package, approvedOn, document.name, document.md5),
      ])
      if (attached.problem !== undefined) {
        res.status(422).json({ error: attached.problem })
        return
      }
    }
    const version = audit.write(record => {
      consents.record(row.lineage, approvedOn, grants)
      const version = attached?.pkg && {
        seq: saveVersion(
          attached.pkg,
          'Board approval recorded',
          user.id,
          false,
        ),
        package: attached.pkg,
      }
      record(user, {
        action: 'board_consent.recorded',
        label,
        note: `Approved on ${approvedOn}`,
        packageSeq: version?.seq,
      })
      if (version && attached?.added)
        recordDocumentAdds(record, user, version.seq, attached.added)
      return version
    })
    if (version) res.json(version)
    else res.sendStatus(204)
  }

  const {
    run: syncSigning,
    openDocuments,
    hasUnfinished,
    isSending,
  } = signingSync({
    store: signing,
    connect,
    latest,
    today: utcToday,
    transact: change => transact(db, change),
    amendmentOf,
    accept: acceptSigned,
    others: consentJobs({
      store: consents,
      latest,
      today: utcToday,
      transact: change => transact(db, change),
      approve: approveConsent,
      notify: (consentId, issuer, links) => {
        if (mailer) void notifySigners(mailer, consentId, issuer, links)
      },
    }),
  })
  /** Forgets the connected service and whatever is open there. */
  const disconnectSigning = () => {
    signing.disconnect()
    consents.abandon()
  }
  const followHost = () => {
    if (!hostedSigning) return
    const current = signing.connection()
    const target = hostedConnection(hostedSigning, current)
    if (target.settings) signing.followHost(target.settings)
    if (!target.superseded || isSending() || openDocuments().length) return
    const { settings } = hostedSigning
    audit.write(record => {
      if (current) {
        disconnectSigning()
        record(null, {
          action: 'signing_service.disconnected',
          label: signingLabel(current),
        })
      }
      if (!settings) return
      signing.connect(settings, true)
      record(null, {
        action: 'signing_service.connected',
        label: settings.kind,
      })
    })
  }
  const isAway = (current = signing.connection()) =>
    hostedConnection(hostedSigning, current).settings === null
  const reach = (connection: Connection) => {
    if (isAway(connection))
      throw new SigningError('The signing service isn’t available right now')
    return connect(connection)
  }
  const tendSigning = async () => {
    if (hasUnfinished() && !isAway()) await syncSigning()
    followHost()
  }
  followHost()
  setInterval(() => void tendSigning(), signingInterval).unref()

  /** A closing's package once it folds and validates, or a 422 naming why not. */
  const prepareClosing = (
    res: Response,
    previous: Package,
    build: () => Closing,
  ): Closing | undefined => {
    let done: Closing
    try {
      done = build()
    } catch (error) {
      if (!(error instanceof EngineError)) throw error
      res.status(422).json({ error: error.message })
      return undefined
    }
    const problem = ledgerChangeProblem(previous, done.package, utcToday())
    if (problem !== undefined) {
      res.status(422).json({ error: problem })
      return undefined
    }
    return done
  }

  /** Saves a closing's version, logging its new classes and stakeholders beside its transactions. */
  const saveClosing = (
    done: Closing,
    note: string,
    user: User,
    record: AuditRecord,
  ) => {
    const saved = saveAppend(
      done.package,
      done.transactions,
      note,
      user,
      record,
    )
    const added = [
      ...done.stockClasses.map(c => ({
        kind: 'stockClass',
        object: c,
        label: c.name,
      })),
      ...done.stakeholders.map(s => ({
        kind: 'stakeholder',
        object: s,
        label: s.name.legal_name,
      })),
    ]
    for (const { kind, object, label } of added) {
      record(user, {
        action: 'object.added',
        subject: `${kind}:${object.id}`,
        label,
        after: object,
        packageSeq: saved.seq,
      })
    }
    return saved
  }

  const append = (
    req: Request,
    res: Response,
    row: NonNullable<ReturnType<typeof latest>>,
    transactions: Transaction[],
    note: string,
  ) => {
    const prepared = prepareAppend(row.package, transactions, utcToday())
    if ('problem' in prepared) {
      res.status(422).json({ error: prepared.problem })
      return undefined
    }
    const { user } = req as Authed
    return commitAppend(req, row.lineage, record =>
      saveAppend(prepared.pkg, transactions, note, user, record),
    ).seq
  }

  const setSession = (
    req: Request,
    res: Response,
    token: string,
    maxAge = SESSION_MAX_AGE_MS,
  ) =>
    res.cookie(COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: req.secure,
      maxAge,
      path: '/',
    })

  const ssoOriginToMoveTo = (req: Request) =>
    URL.parse(requestOrigin(req))?.origin === canonicalOrigin
      ? undefined
      : canonicalOrigin

  const startSso = async (
    req: Request,
    res: Response,
    client: Sso,
    next: string,
    sessionHash: string | null,
  ): Promise<{ url: string } | 'expired' | 'unreachable'> => {
    let started: Awaited<ReturnType<Sso['start']>>
    try {
      started = await client.start(
        `${canonicalOrigin ?? requestOrigin(req)}/_api/auth/sso/callback`,
      )
    } catch {
      return 'unreachable'
    }
    const browser = randomBytes(32).toString('base64url')
    const now = Date.now()
    db.prepare('DELETE FROM sso_pending WHERE expires_at < ?').run(
      new Date(now).toISOString(),
    )
    const { changes } = db
      .prepare(
        `INSERT INTO sso_pending (state, verifier, nonce, browser_hash, next, logout_cursor, expires_at, session_hash)
         SELECT ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(id), 0) FROM sso_logout), ?, $sessionHash
         WHERE $sessionHash IS NULL OR EXISTS (
           SELECT 1 FROM session WHERE token_hash = $sessionHash AND ${UNEXPIRED_SESSION}
         )`,
      )
      .run(
        { $sessionHash: sessionHash },
        started.state,
        started.verifier,
        started.nonce,
        tokenHash(browser),
        next,
        new Date(now + SSO_PENDING_MS).toISOString(),
        new Date().toISOString(),
      )
    if (!changes) return 'expired'
    // The provider returns on a cross-site navigation.
    res.cookie(SSO_COOKIE, browser, {
      httpOnly: true,
      sameSite: 'lax',
      secure: req.secure,
      maxAge: SSO_PENDING_MS,
      path: '/_api/auth/sso',
    })
    return { url: started.url }
  }

  const admin = (req: Request, res: Response, next: NextFunction) => {
    if ((req as Authed).user.role !== 'admin') {
      res.status(403).json({ error: 'Only an admin can do that' })
      return
    }
    next()
  }

  const jsonType = 'application/json'
  const publicJson = express.json({ type: jsonType })
  const adminJson = express.json({ type: jsonType, limit: '10mb' })

  const app = express()
    .set('trust proxy', 'loopback, linklocal, uniquelocal')
    // The app, or another service on a port of the same hostname, may be served over plain HTTP.
    .use(
      helmet({
        contentSecurityPolicy: {
          directives: { upgradeInsecureRequests: null },
        },
        strictTransportSecurity: false,
      }),
      compression({
        // Content-Range addresses the uncompressed file.
        filter: (req, res) =>
          res.statusCode !== 206 && compression.filter(req, res),
      }),
    )
    .use('/_api', (_req, res, next) => {
      res.set('Cache-Control', 'no-store')
      next()
    })
    // A browser names the page that sent a write; one from another site is refused.
    .use('/_api', (req, res, next) => {
      const origin = req.headers.origin
      if (
        req.method !== 'GET' &&
        origin &&
        (!req.headers.host || URL.parse(origin)?.host !== req.headers.host)
      ) {
        res.status(403).json({ error: 'Cross-origin request' })
        return
      }
      next()
    })
    .put(
      '/_api/files',
      authenticate,
      admin,
      express.raw({ type: () => true, limit: MAX_DOCUMENT_BYTES }),
      (req, res) => {
        if (!files) {
          res
            .status(503)
            .json({ error: 'Documents are not stored on this server' })
          return
        }
        if (!Buffer.isBuffer(req.body)) {
          res.status(400).json({ error: 'Expected the file’s bytes' })
          return
        }
        if (
          req.query['basedOn'] !== undefined &&
          !observedQueryVersion(req, res)
        )
          return
        res.json(files.put(req.body))
      },
    )
    .use('/_api', (req, res, next) => {
      const token = req.is(jsonType) && cookieToken(req)
      const parse =
        token && userForToken(db, token)?.role === 'admin'
          ? adminJson
          : publicJson
      parse(req, res, next)
    })
    .use('/_api', (req, res, next) => {
      // Any change may outdate a document, or end the need for one.
      if (req.method !== 'GET')
        res.on('finish', () => {
          void tendSigning()
        })
      next()
    })
    .get('/_api/health', (_req, res) => {
      res.json({ ok: true })
    })
    .post('/_api/session', (req, res) => {
      const { username, password } = req.body ?? {}
      const result = attemptPassword(
        `sign-in:${req.ip ?? ''}`,
        res,
        { status: 401, error: 'Wrong username or password' },
        () =>
          typeof username === 'string' && typeof password === 'string'
            ? signIn(db, username, password)
            : undefined,
        // A hash bounds what a name of any length costs to keep.
        typeof username === 'string' ? tokenHash(signInName(username)) : '',
      )
      if (!result) return
      setSession(req, res, result.token)
      res.json(sessionUser(result.user))
    })
    .get('/_api/sign-in-options', (_req, res) => {
      res.json({
        emailLinks,
        sso: sso ? { name: sso.settings.name } : null,
      })
    })
    .get('/_api/auth/sso/start', async (req, res) => {
      if (!sso) {
        res.redirect('/sign-in?sso=unavailable')
        return
      }
      const next = localReturnPath(req.query['next'])
      // The browser binding must be set on the callback origin.
      const origin = ssoOriginToMoveTo(req)
      if (origin) {
        res.redirect(`${origin}${req.path}?${new URLSearchParams({ next })}`)
        return
      }
      const started = await startSso(req, res, sso.client, next, null)
      res.redirect(
        typeof started === 'string' ? `/sign-in?sso=${started}` : started.url,
      )
    })
    .get('/_api/auth/sso/callback', async (req, res) => {
      const refuse = (reason: string) => res.redirect(`/sign-in?sso=${reason}`)
      if (!sso) {
        refuse('unavailable')
        return
      }
      const browser = cookieToken(req, SSO_COOKIE)
      const state = req.query['state']
      const pending =
        typeof state === 'string' && browser
          ? (db
              .prepare(
                `DELETE FROM sso_pending WHERE state = ? AND browser_hash = ? AND expires_at > ?
                 RETURNING state, verifier, nonce, next, logout_cursor AS logoutCursor,
                   expires_at AS expiresAt, session_hash AS sessionHash`,
              )
              .get(state, tokenHash(browser), new Date().toISOString()) as
              (SsoPending & PendingSignIn & { next: string }) | undefined)
          : undefined
      if (!pending) {
        refuse('expired')
        return
      }
      let identity: Awaited<ReturnType<Sso['complete']>>
      try {
        identity = await sso.client.complete(
          new URL(req.originalUrl, requestOrigin(req)),
          pending,
        )
      } catch {
        refuse('refused')
        return
      }
      const signedIn = accounts.signIn(identity, pending)
      if (typeof signedIn === 'string') {
        refuse(signedIn)
        return
      }
      setSession(req, res, signedIn.token, SSO_SESSION_MS)
      res.redirect(pending.next)
    })
    .post(
      '/_api/auth/sso/backchannel',
      express.urlencoded({ extended: false }),
      async (req, res) => {
        const token = req.body?.logout_token
        if (!sso || typeof token !== 'string') {
          res.sendStatus(400)
          return
        }
        let logout: Awaited<ReturnType<Sso['loggedOut']>>
        try {
          logout = await sso.client.loggedOut(token)
        } catch {
          res.sendStatus(503)
          return
        }
        if (!logout) {
          res.sendStatus(400)
          return
        }
        accounts.loggedOut(logout)
        res.sendStatus(200)
      },
    )
    .post('/_api/sign-in-links', async (req, res) => {
      const email = emailAddress(req.body?.email)
      if (!email) {
        res.status(400).json({ error: 'Enter an email address' })
        return
      }
      if (!sendSignInLink) {
        res.status(409).json({
          error: 'Sign-in email is not configured. Use your password.',
        })
        return
      }
      res.sendStatus(204)
      const target = localUser(db, email)
      if (!target) return
      const key = `sign-in-link:${target.id}`
      const attempt = nextAttempt(key)
      if (!attempt) return
      attempts.set(key, attempt)
      const token = createSignInLink(
        db,
        target.id,
        localReturnPath(req.body?.next),
      )
      await sendSignInLink(email, token).catch(() => {})
    })
    .get('/_api/sign-in-links/:token', (req, res) => {
      const user = signInLinkUser(db, req.params['token'] ?? '')
      if (!user) {
        res
          .status(404)
          .json({ error: 'This link has expired or was already used' })
        return
      }
      res.json({ username: user.username })
    })
    .post('/_api/sign-in-links/:token', (req, res) => {
      const result = takeSignInLink(db, req.params['token'] ?? '')
      if (!result) {
        res
          .status(404)
          .json({ error: 'This link has expired or was already used' })
        return
      }
      setSession(req, res, result.token)
      res.json({ next: result.next })
    })
    .post('/_api/password-resets', async (req, res) => {
      const email = emailAddress(req.body?.email)
      if (!email) {
        res.status(400).json({ error: 'Enter an email address' })
        return
      }
      if (!sendResetLink) {
        res.status(409).json({
          error:
            'Reset email is not configured. Ask an admin to reset your password.',
        })
        return
      }
      res.sendStatus(204)
      const link = audit.write(record => {
        const target = localUser(db, email)
        if (!target || hasPendingInvitation(db, target.id)) return
        const key = `reset:${target.id}`
        const attempt = nextAttempt(key)
        if (!attempt) return
        attempts.set(key, attempt)
        const link = invite(db, target.id, null, RESET_DAYS)
        record(null, {
          action: 'user.password_reset_requested',
          subject: userSubject(target.id),
          label: target.username,
        })
        return { ...link, passwordless: target.passwordless }
      })
      if (!link) return
      const { emailed } = await sendResetLink(email, link, link.passwordless)
      if (!emailed) discardInvitation(db, link.token)
    })
    .get('/_api/session', authenticate, (req, res) => {
      res.json({
        ...sessionUser((req as Authed).user),
        ...((req as Authed).viewing && { viewing: true }),
      })
    })
    .delete('/_api/session', authenticate, (req, res) => {
      signOut(db, (req as Authed).token)
      res.clearCookie(COOKIE, { path: '/' })
      res.sendStatus(204)
    })
    .get('/_api/account', authenticate, (req, res) => {
      const { user, viewing } = req as Authed
      if (viewing) {
        res.status(403).json({ error: 'Stop viewing to see your account' })
        return
      }
      res.json({
        ...sessionUser(user),
        pendingEmail: pendingEmail(db, user.id),
        emailPreferences: emailPreferences(db, user.id),
        canEmail: !!mailer,
        passwordless: !!localUser(db, user.id)?.passwordless,
        provider: sso?.settings.name ?? null,
      })
    })
    .post('/_api/account/sso', authenticate, async (req, res) => {
      const { user, token } = req as Authed
      if (!sso) {
        res.status(409).json({ error: 'Single sign-on is not set up' })
        return
      }
      if (user.ssoSub !== null) {
        res.status(409).json({ error: 'You already sign in that way' })
        return
      }
      const origin = ssoOriginToMoveTo(req)
      if (origin) {
        res.status(409).json({
          error: `Open StartEquity at ${origin} to connect`,
        })
        return
      }
      const password = req.body?.password
      if (typeof password !== 'string') {
        res.status(400).json({ error: 'Expected your current password' })
        return
      }
      if (!currentPasswordMatches(user.id, password, res)) return
      const started = await startSso(
        req,
        res,
        sso.client,
        '/account',
        tokenHash(token),
      )
      if (started === 'expired') {
        res.status(401).json({ error: 'Sign in again to connect' })
        return
      }
      if (started === 'unreachable') {
        res.status(502).json({
          error: `StartEquity couldn’t reach ${sso.settings.name}. Try again shortly.`,
        })
        return
      }
      res.json(started)
    })
    .post('/_api/account/password', authenticate, (req, res) => {
      if ((req as Authed).user.ssoSub !== null) {
        providerManages(res, 'password')
        return
      }
      const { current, password } = req.body ?? {}
      if (typeof current !== 'string' || typeof password !== 'string') {
        res
          .status(400)
          .json({ error: 'Expected your current and new password' })
        return
      }
      const { user, token } = req as Authed
      try {
        const changed = withCurrentPassword(user.id, current, res, record => {
          changePassword(db, user.id, password, token)
          record(user, {
            action: 'user.password_changed',
            subject: userSubject(user.id),
            label: user.username,
          })
          return true
        })
        if (!changed) return
      } catch (error) {
        if (!(error instanceof PasswordError)) throw error
        res.status(422).json({ error: error.message })
        return
      }
      res.sendStatus(204)
    })
    .post('/_api/account/email', authenticate, async (req, res) => {
      if ((req as Authed).user.ssoSub !== null) {
        providerManages(res, 'email')
        return
      }
      const { password, email: requested } = req.body ?? {}
      const email = emailAddress(requested)
      const { user, token: session } = req as Authed
      if (typeof password !== 'string' || !email) {
        res.status(400).json({ error: 'Enter an email address' })
        return
      }
      const change = withCurrentPassword(user.id, password, res, record => {
        if (email === user.username) return 'unchanged'
        if (emailTaken(db, email, user.id)) return 'taken'
        if (mailer) {
          return { deliver: mailer, ...requestEmailChange(db, user.id, email) }
        }
        setEmail(db, user, email, record)
        return 'changed'
      })
      if (change === undefined) return
      if (change === 'unchanged') {
        res.status(400).json({ error: 'That is already your email' })
        return
      }
      if (change === 'taken') {
        res.status(409).json({ error: 'That email belongs to another account' })
        return
      }
      if (change === 'changed') {
        res.json({ username: email, pendingEmail: null })
        return
      }
      const { deliver, token, expiresAt } = change
      const url = `${requestOrigin(req)}/account/email/${token}`
      try {
        await deliver(
          email,
          'Confirm your new StartEquity email',
          `Follow this link before ${expiresAt.slice(0, 10)} to sign in to StartEquity as ${email} instead of ${user.username}:\n\n${url}\n\nIf you did not ask for this, ignore this email.\n`,
        )
      } catch (error) {
        takeEmailChange(db, token)
        res.status(502).json({
          error: `The confirmation email could not be sent: ${(error as Error).message}`,
        })
        return
      }
      if (user.username.includes('@')) {
        deliver(
          user.username,
          'Your StartEquity email is changing',
          `Someone signed in as you asked to change your StartEquity email to ${email}. If this wasn't you, change your password. That cancels any pending email change.\n`,
        ).catch(() => {})
      }
      const owner = userForToken(db, session)
      if (!owner) {
        res.status(401).json({ error: 'Sign in' })
        return
      }
      res.json({
        username: owner.username,
        pendingEmail: pendingEmail(db, owner.id),
      })
    })
    .post('/_api/email-changes/:token', (req, res) => {
      const result = audit.write(record => {
        const change = takeEmailChange(db, String(req.params['token']))
        if (!change) return 'expired'
        if (emailTaken(db, change.email, change.userId)) return 'taken'
        const { username } = db
          .prepare('SELECT username FROM user WHERE id = ?')
          .get(change.userId) as { username: string }
        setEmail(db, { id: change.userId, username }, change.email, record)
        return { username: change.email }
      })
      if (result === 'expired') {
        res
          .status(410)
          .json({ error: 'This link has expired or was already used' })
      } else if (result === 'taken') {
        res
          .status(409)
          .json({ error: 'That email now belongs to another account' })
      } else {
        res.json(result)
      }
    })
    .delete('/_api/account/sessions', authenticate, (req, res) => {
      const { user, token } = req as Authed
      res.json({ signedOut: signOutOthers(db, user.id, token) })
    })
    .put('/_api/account/preferences', authenticate, admin, (req, res) => {
      const body = req.body ?? {}
      if (
        !EMAIL_PREFERENCES.every(key => typeof body[key] === 'boolean') ||
        Object.keys(body).some(
          key => !(EMAIL_PREFERENCES as readonly string[]).includes(key),
        )
      ) {
        res.status(400).json({ error: 'Expected your email preferences' })
        return
      }
      const { user } = req as Authed
      setEmailPreferences(db, user.id, body)
      res.json(emailPreferences(db, user.id))
    })
    .get('/_api/package', authenticate, (req, res) => {
      if ((req as Authed).user.role === 'holder') {
        res
          .status(403)
          .json({ error: 'Holders can only read their own equity' })
        return
      }
      const row = latest()
      res.json({
        seq: row?.seq ?? null,
        lineage: row?.lineage ?? null,
        savedAt: row?.created_at ?? null,
        package: row?.package ?? null,
        repurchaseTerms: row
          ? repurchaseTerms.book(row.lineage)
          : EMPTY_TERMS_BOOK,
        optionTerms: row ? optionTerms.book(row.lineage) : EMPTY_OPTION_TERMS,
      })
    })
    .get('/_api/my-equity', authenticate, (req, res) => {
      const { user } = req as Authed
      if (user.stakeholderId === null) {
        res.status(403).json({
          error: 'Only an account linked to a stakeholder has this view',
        })
        return
      }
      const { asOf } = req.query
      if (!isIsoDate(asOf)) {
        res.status(400).json({ error: 'Expected an as-of date (YYYY-MM-DD)' })
        return
      }
      try {
        const row = latest()
        const own = row && ownStakeholder(user, row.lineage)
        const view =
          row && own != null ? holderEquity(row.package, own, asOf) : null
        res.json(row && view ? { ...view, seq: row.seq } : null)
      } catch {
        res
          .status(422)
          .json({ error: 'Equity could not be computed for this date' })
      }
    })
    .put('/_api/package', authenticate, admin, (req, res) => {
      const {
        package: pkg,
        note: rawNote,
        basedOn = null,
        ...extra
      } = req.body ?? {}
      const note = typeof rawNote === 'string' ? rawNote.trim() : ''
      // Ignoring unknown preconditions can replace the wrong cap table.
      if (Object.keys(extra).length || !isPackage(pkg) || !note) {
        res.status(400).json({
          error: 'Expected an OCF package, a note and optional basedOn version',
        })
        return
      }
      if (!requireVersion(basedOn, latest()?.seq ?? null, res)) return
      const problem =
        packageProblem(pkg, utcToday()) ??
        documentCollectionProblem(pkg.documents)
      if (problem !== undefined) {
        res.status(422).json({ error: problem })
        return
      }
      const { user } = req as Authed
      const seq = audit.write(record => {
        const seq = saveVersion(pkg, note, user.id, true)
        record(user, {
          action: 'cap_table.replaced',
          note,
          packageSeq: seq,
        })
        return seq
      })
      res.json({ seq })
    })
    .post('/_api/transactions', authenticate, admin, (req, res) => {
      const { basedOn, transactions, note } = req.body ?? {}
      if (
        typeof basedOn !== 'number' ||
        !Array.isArray(transactions) ||
        !transactions.length ||
        typeof note !== 'string' ||
        !note.trim()
      ) {
        res.status(400).json({
          error: 'Expected transactions, a note and the version they follow',
        })
        return
      }
      const row = observedVersion(basedOn, res)
      if (!row) return
      const seq = append(req, res, row, transactions, note.trim())
      if (seq !== undefined) res.json({ seq })
    })
    .post('/_api/my-equity/acceptances', authenticate, (req, res) => {
      const { user } = req as Authed
      const { securityId, basedOn } = req.body ?? {}
      const row = latest()
      const own = row && ownStakeholder(user, row.lineage)
      if (!row || own == null) {
        res
          .status(403)
          .json({ error: 'Only the security’s stakeholder can accept it' })
        return
      }
      if (basedOn !== row.seq) {
        capTableConflict(res)
        return
      }
      const today = utcToday()
      const { securities } = snapshot(row.package, today)
      const security =
        typeof securityId === 'string' ? securities.get(securityId) : undefined
      if (
        !security ||
        security.stakeholderId !== own ||
        security.status !== 'outstanding'
      ) {
        res.status(404).json({ error: 'No such security of yours' })
        return
      }
      if (!awaitingAcceptanceIds(row.package, securities).has(security.id)) {
        nothingToAccept(res)
        return
      }
      if (signing.current(row.lineage, security.id)) {
        res
          .status(409)
          .json({ error: 'Sign the security’s agreement to accept it' })
        return
      }
      const transactions = [acceptance(security, randomUUID(), today)]
      const seq = append(
        req,
        res,
        row,
        transactions,
        `${security.customId} accepted by ${user.username}`,
      )
      if (seq !== undefined) res.json({ seq, transactions })
    })
    .get('/_api/my-equity/amendments', authenticate, (req, res) => {
      const { user } = req as Authed
      const row = latest()
      const own = row && ownStakeholder(user, row.lineage)
      if (!row || own == null) {
        res.json([])
        return
      }
      if (!observedQueryVersion(req, res, row)) return
      const viewFor = signingView(row, utcToday(), amendmentOf)
      res.json(
        signing
          .documents(row.lineage)
          .filter(
            document =>
              document.amendment &&
              issuanceOf(row.package, document.securityId)?.stakeholder_id ===
                own &&
              holderSigningUrl(viewFor(document).links),
          )
          .map(({ securityId }) => securityId),
      )
    })
    .get('/_api/my-equity/exercises', authenticate, (req, res) => {
      const { user } = req as Authed
      const row = latest()
      const own = row && ownStakeholder(user, row.lineage)
      res.json(row && own != null ? exercises.list(row.lineage, own) : [])
    })
    .post('/_api/my-equity/exercises', authenticate, (req, res) => {
      const { user } = req as Authed
      const { securityId, quantity, payment, termsKey, basedOn } =
        req.body ?? {}
      const row = latest()
      const own = row && ownStakeholder(user, row.lineage)
      if (!row || own == null) {
        res.status(403).json({
          error: 'Only the option’s stakeholder can request an exercise',
        })
        return
      }
      if (!inCurrentLineage(row, basedOn)) {
        capTableConflict(res)
        return
      }
      const paymentMethod = typeof payment === 'string' ? payment.trim() : ''
      if (
        typeof securityId !== 'string' ||
        typeof quantity !== 'string' ||
        typeof termsKey !== 'string' ||
        !paymentMethod
      ) {
        res.status(400).json({
          error:
            'Expected a security, exercise terms, how many options and how you will pay',
        })
        return
      }
      const today = utcToday()
      const issuance = issuanceOf(row.package, securityId)
      if (
        !issuance ||
        issuance.stakeholder_id !== own ||
        issuance.date > today
      ) {
        res.status(404).json({ error: 'No such security of yours' })
        return
      }
      const available = exercisable(row.package, securityId, today)
      if ('reason' in available) {
        res.status(422).json({ error: available.reason })
        return
      }
      let shares: string
      try {
        shares = exerciseQuantity(available.quantity, quantity, today)
      } catch (error) {
        if (!(error instanceof EngineError)) throw error
        res.status(422).json({ error: error.message })
        return
      }
      const terms = exerciseRequestTerms(
        available.terms,
        dec(shares),
        available.vested,
      )
      if (termsKey !== exerciseTermsKey(terms)) {
        res.status(409).json({
          error: 'The exercise terms have changed. Reload and try again.',
        })
        return
      }
      const id = audit.write(record => {
        const id = exercises.create({
          securityId,
          stakeholderId: issuance.stakeholder_id,
          lineage: row.lineage,
          quantity: shares,
          terms,
          payment: paymentMethod,
          userId: user.id,
        })
        if (id !== undefined) {
          record(user, {
            action: 'exercise.requested',
            subject: securityId,
            label: issuance.custom_id,
            note: `${shares} options; ${paymentMethod}`,
          })
        }
        return id
      })
      if (id === undefined) {
        res
          .status(409)
          .json({ error: 'This security already has a request waiting' })
        return
      }
      res.json({ id })
      void notifyAdmins(
        'exerciseRequests',
        `Exercise request for ${issuance.custom_id}`,
        `${user.username} asks to exercise ${shares} options of ${issuance.custom_id}.\n\nOpen StartEquity and go to Exercises to review the request.\n`,
      )
    })
    .get('/_api/exercises', authenticate, (req, res) => {
      const { user } = req as Authed
      const row = latest()
      if (user.role === 'holder') {
        res.status(403).json({ error: 'Only an admin or viewer can see these' })
        return
      }
      res.json(row ? exercises.list(row.lineage) : [])
    })
    .post('/_api/exercises/:id/approve', authenticate, admin, (req, res) => {
      const { basedOn, date, customId, consideration = '' } = req.body ?? {}
      if (
        typeof date !== 'string' ||
        typeof customId !== 'string' ||
        typeof consideration !== 'string'
      ) {
        res.status(400).json({
          error: 'Expected a date, a certificate ID and the consideration',
        })
        return
      }
      const row = observedVersion(basedOn, res)
      if (!row) return
      const request = exercises.get(Number(req.params['id']), row.lineage)
      if (!request) {
        res.status(404).json({ error: 'No such request' })
        return
      }
      if (request.status !== 'pending') {
        res.status(409).json({ error: `It was already ${request.status}` })
        return
      }
      let result: ReturnType<typeof exercise>
      try {
        result = exercise(
          row.package,
          request.securityId,
          { date, quantity: request.quantity, customId, consideration },
          randomUUID,
        )
      } catch (error) {
        if (!(error instanceof EngineError)) throw error
        res.status(422).json({ error: error.message })
        return
      }
      const { transactions, terms, stakeholderId, label } = result
      if (
        stakeholderId !== request.stakeholderId ||
        !matchesExerciseRequest(terms, request.terms)
      ) {
        res.status(409).json({
          error:
            'The holder or exercise terms do not match the request. Reject it and ask the holder to send a new request.',
        })
        return
      }
      const prepared = prepareAppend(row.package, transactions, utcToday())
      if ('problem' in prepared) {
        res.status(422).json({ error: prepared.problem })
        return
      }
      const { user } = req as Authed
      const note = `Exercised ${request.quantity} options of ${label} at ${request.requestedBy ?? 'the holder'}'s request`
      try {
        const { seq } = commitAppend(req, row.lineage, record => {
          const saved = saveAppend(
            prepared.pkg,
            transactions,
            note,
            user,
            record,
          )
          if (
            !exercises.decide(request.id, {
              status: 'approved',
              userId: user.id,
              packageSeq: saved.seq,
            })
          )
            throw EXERCISE_ALREADY_DECIDED
          record(user, {
            action: 'exercise.approved',
            subject: request.securityId,
            label,
            note: `${request.quantity} options`,
            packageSeq: saved.seq,
          })
          return saved
        })
        res.json({ seq, transactions })
      } catch (error) {
        if (error !== EXERCISE_ALREADY_DECIDED) throw error
        res
          .status(409)
          .json({ error: 'This request has already been decided.' })
      }
    })
    .post('/_api/exercises/:id/reject', authenticate, admin, (req, res) => {
      const { reason } = req.body ?? {}
      const row = latest()
      if (typeof reason !== 'string' || !reason.trim() || !row) {
        res.status(400).json({ error: 'Expected a reason' })
        return
      }
      const request = exercises.get(Number(req.params['id']), row.lineage)
      if (!request) {
        res.status(404).json({ error: 'No such request' })
        return
      }
      const { user } = req as Authed
      const decided = audit.write(record => {
        if (
          !exercises.decide(request.id, {
            status: 'rejected',
            userId: user.id,
            reason: reason.trim(),
          })
        )
          return false
        record(user, {
          action: 'exercise.rejected',
          subject: request.securityId,
          label: issuanceOf(row.package, request.securityId)?.custom_id,
          note: reason.trim(),
        })
        return true
      })
      if (!decided) {
        res.status(409).json({ error: `It was already ${request.status}` })
        return
      }
      res.status(204).end()
    })
    .put('/_api/securities/:id', authenticate, admin, (req, res) => {
      const today = utcToday()
      const {
        basedOn,
        changes,
        reason,
        effectiveDate = today,
        note: inputNote = '',
        amendment,
      } = req.body ?? {}
      if (
        !changes ||
        typeof changes !== 'object' ||
        Array.isArray(changes) ||
        Object.values(changes).some(v => typeof v !== 'string') ||
        !isModificationReason(reason) ||
        typeof effectiveDate !== 'string' ||
        typeof inputNote !== 'string'
      ) {
        res.status(400).json({
          error:
            'Expected the changed fields, a reason, an optional effective date and an optional note',
        })
        return
      }
      const row = observedVersion(basedOn, res)
      if (!row) return
      const id = String(req.params['id'])
      let modified: ReturnType<typeof modifyIssuance>
      try {
        modified = modifyIssuance(row.package, id, changes, {
          reason,
          today,
          effective: effectiveDate,
        })
      } catch (error) {
        if (!(error instanceof EngineError)) throw error
        res.status(422).json({ error: error.message })
        return
      }
      const problem = ledgerChangeProblem(row.package, modified.package, today)
      if (problem !== undefined) {
        res.status(422).json({ error: problem })
        return
      }
      const unsendable =
        amendment &&
        amendmentProblem(
          { package: modified.package, lineage: row.lineage },
          modified.after,
          amendment.template,
        )
      if (unsendable) {
        res.status(422).json({ error: unsendable })
        return
      }
      const { user } = req as Authed
      const label = modified.after.custom_id
      const note = inputNote.trim()
      const summary = `Modified ${label} (${MODIFICATION_REASONS[reason]})`
      const seq = audit.write(record => {
        const seq = saveVersion(
          modified.package,
          note ? `${summary}: ${note}` : summary,
          user.id,
          false,
        )
        record(user, {
          action: 'security.modified',
          subject: id,
          label,
          reason,
          effectiveDate:
            reason === 'amendment' ? effectiveDate : modified.after.date,
          note: note || undefined,
          changes: modified.changes,
          before: modified.before,
          after: modified.after,
          packageSeq: seq,
        })
        if (amendment) {
          signing.withdraw(row.lineage, id)
          signing.request(row.lineage, id, amendment.template, true)
          record(user, {
            action: 'amendment.sent',
            subject: id,
            label,
            note: String(amendment.name ?? '').slice(0, 200),
          })
        }
        return seq
      })
      res.json({ seq, package: modified.package })
    })
    .post(
      '/_api/securities/:id/acceptance-reminder',
      authenticate,
      admin,
      async (req, res) => {
        const id = String(req.params['id'])
        const row = observedVersion(req.body?.basedOn, res)
        if (!row) return
        const { securities } = snapshot(row.package, utcToday())
        const security = securities.get(id)
        if (!security) {
          res.status(404).json({ error: 'No such security' })
          return
        }
        if (!awaitingAcceptanceIds(row.package, securities).has(id)) {
          nothingToAccept(res)
          return
        }
        const account = linkedAccount(row.lineage, security.stakeholderId)
        if (!account) {
          res.status(409).json({
            error: 'Its stakeholder has no account. Invite them to accept.',
          })
          return
        }
        const email = emailAddress(account.username)
        if (!mailer || !email) {
          res.status(409).json({
            error: mailer
              ? 'Its stakeholder’s account has no email address'
              : 'Email is not set up on this server',
          })
          return
        }
        const issuer = row.package.issuer.legal_name
        try {
          await sendAcceptanceNotice(
            mailer,
            email,
            issuer,
            canonicalOrigin ?? requestOrigin(req),
            `Reminder: a security from ${issuer} waits for your acceptance`,
          )
        } catch (error) {
          res.status(502).json({ error: (error as Error).message })
          return
        }
        const { user } = req as Authed
        audit.write(record =>
          record(user, {
            action: 'security.acceptance_reminded',
            subject: id,
            label: security.customId,
            note: account.username,
            packageSeq: row.seq,
          }),
        )
        res.sendStatus(204)
      },
    )
    .post('/_api/reversals', authenticate, admin, (req, res) => {
      const { basedOn, transactionId, reason } = req.body ?? {}
      if (
        typeof transactionId !== 'string' ||
        typeof reason !== 'string' ||
        !reason.trim()
      ) {
        res.status(400).json({
          error: 'Expected the transaction to reverse and a reason',
        })
        return
      }
      const row = observedVersion(basedOn, res)
      if (!row) return
      let reversed: ReturnType<typeof reverseRemoval>
      try {
        reversed = reverseRemoval(row.package, transactionId)
      } catch (error) {
        if (!(error instanceof EngineError)) throw error
        res.status(422).json({ error: error.message })
        return
      }
      const problem = ledgerChangeProblem(
        row.package,
        reversed.package,
        utcToday(),
      )
      if (problem !== undefined) {
        res.status(422).json({ error: problem })
        return
      }
      const { removal } = reversed
      const subject = removal.security_id
      const label = issuanceOf(row.package, subject)?.custom_id
      const kind =
        removal.object_type === 'TX_STOCK_REPURCHASE'
          ? 'repurchase'
          : 'cancellation'
      const note = `Reversed the ${kind} of ${label ?? subject} on ${removal.date}: ${reason.trim()}`
      const { user } = req as Authed
      const seq = audit.write(record => {
        const seq = saveVersion(reversed.package, note, user.id, false)
        record(user, {
          action: 'security.reversed',
          subject,
          label,
          note,
          before: reversed.removed,
          packageSeq: seq,
        })
        return seq
      })
      res.json({ seq })
    })
    .put('/_api/objects/:kind/:id', authenticate, admin, (req, res) => {
      const { basedOn, values } = req.body ?? {}
      const kind = req.params['kind']
      if (
        !isObjectKind(kind) ||
        !values ||
        typeof values !== 'object' ||
        Array.isArray(values) ||
        Object.values(values).some(v => typeof v !== 'string')
      ) {
        res
          .status(400)
          .json({ error: 'Expected an object kind and its values' })
        return
      }
      const row = latest()
      const version = row?.seq ?? (kind === 'issuer' ? null : undefined)
      if (!requireVersion(basedOn, version, res)) return
      const id = String(req.params['id'])
      let saved: ReturnType<typeof saveObject>
      try {
        saved = saveObject(row?.package ?? NO_COMPANY, kind, id, values)
      } catch (error) {
        if (!(error instanceof EngineError)) throw error
        res.status(422).json({ error: error.message })
        return
      }
      const problem = packageProblem(saved.package, utcToday())
      if (problem !== undefined) {
        res.status(422).json({ error: problem })
        return
      }
      const { user } = req as Authed
      const label = objectName(kind, saved.after)
      const action = saved.before ? 'object.edited' : 'object.added'
      const note = `${saved.before ? 'Edited' : 'Added'} ${KIND_NAMES[kind]}${kind === 'issuer' ? '' : ` ${label}`}`
      const seq = audit.write(record => {
        const seq = saveVersion(saved.package, note, user.id, !row)
        record(user, {
          action,
          subject: `${kind}:${id}`,
          label,
          changes: saved.changes,
          before: saved.before,
          after: saved.after,
          packageSeq: seq,
        })
        return seq
      })
      res.json({ seq })
    })
    .post(
      '/_api/stakeholders/:id/termination',
      authenticate,
      admin,
      (req, res) => {
        const { basedOn, date, type, relationship = '' } = req.body ?? {}
        if (
          typeof date !== 'string' ||
          !isTerminationType(type) ||
          typeof relationship !== 'string'
        ) {
          res.status(400).json({
            error: 'Expected a date, a termination type and the relationship',
          })
          return
        }
        const row = observedVersion(basedOn, res)
        if (!row) return
        const id = String(req.params['id'])
        const today = utcToday()
        let done: ReturnType<typeof terminate>
        try {
          done = terminate(
            row.package,
            id,
            { date, type, relationship },
            today,
            randomUUID,
          )
        } catch (error) {
          if (!(error instanceof EngineError)) throw error
          res.status(422).json({ error: error.message })
          return
        }
        const problem = ledgerChangeProblem(row.package, done.package, today)
        if (problem !== undefined) {
          res.status(422).json({ error: problem })
          return
        }
        const { user } = req as Authed
        const name =
          row.package.stakeholders.find(s => s.id === id)?.name.legal_name ?? id
        const summary = `Terminated ${name} on ${date} (${TERMINATION_TYPES[type].toLowerCase()})`
        const [status, ...removals] = done.transactions
        const { seq } = commitAppend(req, row.lineage, record => {
          const saved = saveAppend(
            done.package,
            removals,
            summary,
            user,
            record,
          )
          db.prepare(
            `INSERT INTO termination (stakeholder_id, lineage, date, type, package_seq, recorded_by, event_id)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          ).run(id, row.lineage, date, type, saved.seq, user.id, status.id)
          record(user, {
            action: 'stakeholder.terminated',
            subject: `stakeholder:${id}`,
            label: name,
            note: summary,
            ...(done.relationship && { changes: [done.relationship] }),
            packageSeq: saved.seq,
          })
          return saved
        })
        res.json({ seq, package: done.package })
      },
    )
    .post(
      '/_api/stakeholders/:id/termination/reversal',
      authenticate,
      admin,
      (req, res) => {
        const { basedOn, transactionId, reason } = req.body ?? {}
        if (
          typeof transactionId !== 'string' ||
          typeof reason !== 'string' ||
          !reason.trim()
        ) {
          res.status(400).json({
            error: 'Expected the termination to reverse and a reason',
          })
          return
        }
        const row = observedVersion(basedOn, res)
        if (!row) return
        const id = String(req.params['id'])
        const stored = db
          .prepare(
            `SELECT t.id, CASE WHEN NOT EXISTS (
               SELECT 1 FROM audit_log e, json_each(e.changes) field
               WHERE e.subject = a.subject AND e.action = 'object.edited'
                 AND e.package_seq > t.package_seq
                 AND json_extract(field.value, '$.key') = 'current_relationship'
             ) THEN a.changes END AS changes
             FROM termination t LEFT JOIN audit_log a
               ON a.package_seq = t.package_seq AND a.action = 'stakeholder.terminated'
               AND a.subject = 'stakeholder:' || t.stakeholder_id
             WHERE t.lineage = ? AND t.stakeholder_id = ? AND t.event_id = ?`,
          )
          .get(row.lineage, id, transactionId) as
          { id: number; changes: string | null } | undefined
        const changes = JSON.parse(stored?.changes ?? '[]') as FieldChange[]
        const relationship = changes.find(
          change => change.key === 'current_relationship',
        )
        let reversed: ReturnType<typeof reverseTermination>
        try {
          reversed = reverseTermination(
            row.package,
            id,
            transactionId,
            relationship,
          )
        } catch (error) {
          if (!(error instanceof EngineError)) throw error
          res.status(422).json({ error: error.message })
          return
        }
        const problem = ledgerChangeProblem(
          row.package,
          reversed.package,
          utcToday(),
        )
        if (problem !== undefined) {
          res.status(422).json({ error: problem })
          return
        }
        const { user } = req as Authed
        const name =
          row.package.stakeholders.find(s => s.id === id)?.name.legal_name ?? id
        const note = `Reversed the termination of ${name} on ${reversed.termination.date}: ${reason.trim()}`
        const seq = audit.write(record => {
          const seq = saveVersion(reversed.package, note, user.id, false)
          if (stored) {
            db.prepare('DELETE FROM termination WHERE id = ?').run(stored.id)
          }
          record(user, {
            action: 'stakeholder.termination_reversed',
            subject: `stakeholder:${id}`,
            label: name,
            note,
            before: reversed.removed,
            ...(reversed.relationship && { changes: [reversed.relationship] }),
            packageSeq: seq,
          })
          return seq
        })
        res.json({ seq, package: reversed.package })
      },
    )
    .get('/_api/stakeholders/:id/iso', authenticate, (req, res) => {
      const { user } = req as Authed
      const id = String(req.params['id'])
      const { asOf = utcToday(), basedOn } = req.query
      if (!isIsoDate(asOf)) {
        res.status(400).json({ error: 'Expected an asOf date (YYYY-MM-DD)' })
        return
      }
      const row = latest()
      if (
        !row ||
        (user.role === 'holder' && ownStakeholder(user, row.lineage) !== id)
      ) {
        res.status(404).json({ error: 'No such stakeholder of yours' })
        return
      }
      if (
        user.role !== 'holder' &&
        basedOn !== undefined &&
        (typeof basedOn !== 'string' || Number(basedOn) !== row.seq)
      ) {
        capTableConflict(res)
        return
      }
      const terminations = db
        .prepare(
          `SELECT date, type FROM termination WHERE lineage = ? AND stakeholder_id = ?
           ORDER BY id DESC`,
        )
        .all(row.lineage, id) as unknown as IsoTermination[]
      try {
        const report = isoLimit(row.package, id, asOf, {
          terminations,
          shortenedExpirations: shortenedExpirations(db, row.lineage, id),
          amendedGrantTerms: amendedIsoGrantTerms(db, row.lineage),
        })
        res.json(isoView(report))
      } catch (error) {
        if (!(error instanceof EngineError)) throw error
        res
          .status(422)
          .json({ error: 'The ISO split cannot be computed for this history' })
      }
    })
    .get('/_api/securities/:id/changes', authenticate, (req, res) => {
      const { user } = req as Authed
      const id = String(req.params['id'])
      const row = latest()
      const basedOn = req.query['basedOn']
      if (
        user.role !== 'holder' &&
        basedOn !== undefined &&
        (!row ||
          typeof basedOn !== 'string' ||
          !inCurrentLineage(row, Number(basedOn)))
      ) {
        capTableConflict(res)
        return
      }
      const holder = user.role === 'holder' ? user.stakeholderId : undefined
      if (
        user.role === 'holder' &&
        (!row ||
          ownStakeholder(user, row.lineage) === null ||
          !row.package.transactions.some(
            tx =>
              isIssuance(tx) &&
              tx.security_id === id &&
              tx.stakeholder_id === holder,
          ))
      ) {
        res.status(404).json({ error: 'No such security of yours' })
        return
      }
      res.json(audit.securityChanges(id, row?.lineage ?? 0, holder))
    })
    .get('/_api/activity', authenticate, admin, (_req, res) => {
      res.json({ lineage: lineageStart(), entries: audit.activity() })
    })
    .post('/_api/documents', authenticate, admin, (req, res) => {
      const { basedOn, documents } = req.body ?? {}
      if (!files || !Array.isArray(documents) || !documents.length) {
        res
          .status(400)
          .json({ error: 'Expected documents and the version they follow' })
        return
      }
      const row = observedVersion(basedOn, res)
      if (!row) return
      const prepared = prepareDocuments(row.package, documents)
      if (prepared.problem !== undefined) {
        res.status(422).json({ error: prepared.problem })
        return
      }
      const { pkg, added } = prepared
      const missing = added.find(doc => !files.find(doc.md5))
      if (missing) {
        res
          .status(422)
          .json({ error: `No file uploaded for ${documentName(missing)}` })
        return
      }
      const { user } = req as Authed
      const seq = audit.write(record => {
        const packageSeq = saveVersion(
          pkg,
          added.length === 1
            ? `Attached ${documentName(added[0]!)}`
            : `Attached ${added.length} documents`,
          user.id,
          false,
        )
        recordDocumentAdds(record, user, packageSeq, added)
        return packageSeq
      })
      res.json({ seq, documents: added })
    })
    .delete('/_api/vesting-terms/:id', authenticate, admin, (req, res) => {
      const row = observedVersion(req.body?.basedOn, res)
      if (!row) return
      const id = String(req.params['id'])
      const usedByDraft = drafts
        .list()
        .some(
          d => d.lineage === row.lineage && d.fields.vesting_terms_id === id,
        )
      if (usedByDraft) {
        res
          .status(422)
          .json({ error: "A draft uses this schedule, so it can't be deleted" })
        return
      }
      let removed: ReturnType<typeof removeVestingSchedule>
      try {
        removed = removeVestingSchedule(row.package, id)
      } catch (error) {
        if (!(error instanceof EngineError)) throw error
        res.status(422).json({ error: error.message })
        return
      }
      const { user } = req as Authed
      const label = removed.before.name
      res.json({
        seq: audit.write(record => {
          const seq = saveVersion(
            removed.package,
            `Deleted vesting schedule ${label}`,
            user.id,
            false,
          )
          record(user, {
            action: 'object.removed',
            subject: `vestingTerms:${id}`,
            label,
            before: removed.before,
            packageSeq: seq,
          })
          return seq
        }),
      })
    })
    .delete('/_api/documents/:id', authenticate, admin, (req, res) => {
      const row = observedVersion(req.body?.basedOn, res)
      if (!row) return
      const id = String(req.params['id'])
      const doc = row.package.documents.find(d => d.id === id)
      if (!doc) {
        res.status(404).json({ error: 'No such document' })
        return
      }
      const pkg = {
        ...row.package,
        documents: row.package.documents.filter(d => d !== doc),
      }
      const { user } = req as Authed
      res.json({
        seq: audit.write(record => {
          const seq = saveVersion(
            pkg,
            `Removed ${documentName(doc)}`,
            user.id,
            false,
          )
          record(user, {
            action: 'document.removed',
            subject: id,
            label: documentName(doc),
            packageSeq: seq,
          })
          return seq
        }),
      })
    })
    .get('/_api/documents/missing', authenticate, (req, res) => {
      if ((req as Authed).user.role === 'holder') {
        res
          .status(403)
          .json({ error: 'Holders can only read their own equity' })
        return
      }
      const row = observedQueryVersion(req, res)
      if (!row) return
      res.json(
        row.package.documents
          .filter(doc => doc.path !== undefined && !files?.find(doc.md5))
          .map(doc => doc.id),
      )
    })
    .get('/_api/documents/:id/file', authenticate, (req, res) => {
      const { user } = req as Authed
      const id = String(req.params['id'])
      const row = latest()
      if (
        user.role !== 'holder' &&
        req.query['basedOn'] !== undefined &&
        !observedQueryVersion(req, res, row)
      )
        return
      const doc =
        user.role === 'holder'
          ? row && ownStakeholder(user, row.lineage) !== null
            ? documentsForHolder(row.package, user.stakeholderId).find(
                ({ doc }) => doc.id === id,
              )?.doc
            : undefined
          : row?.package.documents.find(d => d.id === id)
      const path = doc && files?.find(doc.md5)
      if (!doc || !path) {
        res.status(404).json({ error: 'No such document' })
        return
      }
      res.attachment(documentName(doc) || id).sendFile(path)
    })
    .put(
      '/_api/repurchase-terms/:subject/:id',
      authenticate,
      admin,
      (req, res) => {
        const subject = req.params['subject']
        const id = String(req.params['id'])
        const { basedOn, terms } = req.body ?? {}
        if (subject !== 'plan' && subject !== 'security') {
          res.status(404).json({ error: 'Expected a plan or a security' })
          return
        }
        const problem =
          terms === null ? undefined : repurchaseTermsProblem(terms)
        if (problem !== undefined) {
          res.status(400).json({ error: problem })
          return
        }
        const row = latest()
        if (!row || !inCurrentLineage(row, basedOn)) {
          capTableConflict(res)
          return
        }
        const issuance =
          subject === 'security' ? issuanceOf(row.package, id) : undefined
        const label =
          subject === 'plan'
            ? row.package.stockPlans.find(p => p.id === id)?.plan_name
            : issuance?.object_type === 'TX_STOCK_ISSUANCE'
              ? issuance.custom_id
              : undefined
        if (label === undefined) {
          res.status(404).json({
            error:
              subject === 'plan'
                ? 'No such plan'
                : 'Only stock has repurchase terms',
          })
          return
        }
        const { user } = req as Authed
        const book = repurchaseTerms.book(row.lineage)
        const before = recordedRepurchaseTerms(book, subject, id) ?? null
        audit.write(record => {
          repurchaseTerms.set(row.lineage, subject, id, terms, user.id)
          record(user, {
            action: 'repurchase_terms.changed',
            subject: id,
            label,
            note: terms
              ? describeRepurchaseTerms(terms)
              : subject === 'plan'
                ? 'No repurchase terms'
                : 'Inherits repurchase terms',
            before,
            after: terms,
          })
        })
        res.json(repurchaseTerms.book(row.lineage))
      },
    )
    .put('/_api/option-terms/plan/:id', authenticate, admin, (req, res) => {
      const id = String(req.params['id'])
      const { basedOn, terms } = req.body ?? {}
      const problem = terms === null ? undefined : optionTermsProblem(terms)
      if (problem !== undefined) {
        res.status(400).json({ error: problem })
        return
      }
      const row = latest()
      if (!row || !inCurrentLineage(row, basedOn)) {
        capTableConflict(res)
        return
      }
      const label = row.package.stockPlans.find(p => p.id === id)?.plan_name
      if (label === undefined) {
        res.status(404).json({ error: 'No such plan' })
        return
      }
      const { user } = req as Authed
      const before =
        recordedOptionTerms(optionTerms.book(row.lineage), id) ?? null
      audit.write(record => {
        optionTerms.set(row.lineage, id, terms, user.id)
        record(user, {
          action: 'option_terms.changed',
          subject: id,
          label,
          note: terms ? describeOptionTerms(terms) : 'No option terms',
          before,
          after: terms,
        })
      })
      res.json(optionTerms.book(row.lineage))
    })
    .post(
      '/_api/option-terms/plan/:id/apply',
      authenticate,
      admin,
      (req, res) => {
        const id = String(req.params['id'])
        const row = observedVersion(req.body?.basedOn, res)
        if (!row) return
        const plan = row.package.stockPlans.find(p => p.id === id)
        const terms = recordedOptionTerms(optionTerms.book(row.lineage), id)
        if (!plan || !terms?.windows.length) {
          res.status(404).json({ error: 'The plan has no exercise windows' })
          return
        }
        const today = utcToday()
        if (req.body?.windowsKey !== optionWindowsKey(terms.windows, today)) {
          res.status(409).json({
            error:
              'The exercise windows or date changed. Reload and review them again.',
          })
          return
        }
        const applied = applyPlanWindows(row.package, id, terms.windows, today)
        if (!applied.changed.length) {
          res
            .status(409)
            .json({ error: 'Every outstanding option in the plan has windows' })
          return
        }
        const problem = ledgerChangeProblem(row.package, applied.package, today)
        if (problem !== undefined) {
          res.status(422).json({ error: problem })
          return
        }
        const { user } = req as Authed
        const summary = `Recorded ${plan.plan_name}'s exercise windows on ${applied.changed.length} option${applied.changed.length === 1 ? '' : 's'}`
        const seq = audit.write(record => {
          const seq = saveVersion(applied.package, summary, user.id, false)
          for (const { before, after } of applied.changed) {
            record(user, {
              action: 'security.modified',
              subject: before.security_id,
              label: before.custom_id,
              reason: 'clerical',
              effectiveDate: before.date,
              note: `From ${plan.plan_name}`,
              changes: [
                {
                  key: 'termination_exercise_windows',
                  label: 'Exercise windows',
                  before: describeWindows(before.termination_exercise_windows),
                  after: describeWindows(after.termination_exercise_windows),
                },
              ],
              before,
              after,
              packageSeq: seq,
            })
          }
          return seq
        })
        res.json({ seq, package: applied.package })
      },
    )
    .get('/_api/drafts', authenticate, admin, (_req, res) => {
      const row = latest()
      const today = utcToday()
      res.json(
        drafts.list().map(({ lineage, ...draft }) => {
          const current = row !== undefined && lineage === row.lineage
          const approval = current
            ? approvalOf(draft.id, grantTerms(row.package, draft.fields))
            : undefined
          const approvedOn = approvedDate(approval)
          const prepared = current
            ? prepareDraft(
                row.package,
                draft.id,
                draft.fields,
                today,
                approvedOn,
              )
            : { problem: 'Draft belongs to a previous cap table' }
          return {
            ...draft,
            current,
            problem: 'problem' in prepared ? prepared.problem : null,
            board:
              approval &&
              (isOut(approval) ||
                approval.state === 'declined' ||
                approvedOn !== null)
                ? {
                    consentId: approval.consentId,
                    state: approval.state,
                    approvedOn: approval.approvedOn,
                    terms: approval.terms,
                  }
                : null,
          }
        }),
      )
    })
    .put('/_api/drafts/:id', authenticate, admin, (req, res) => {
      const edit = draftEdit(req, res)
      if (!edit) return
      const row = latest()
      if (!row || !inCurrentLineage(row, req.body.basedOn)) {
        capTableConflict(res)
        return
      }
      if (
        row.package.transactions.some(
          tx => isIssuance(tx) && tx.security_id === edit.id,
        )
      ) {
        res.status(409).json({ error: 'This security has already been issued' })
        return
      }
      const { user } = req as Authed
      const approval = approvalOf(edit.id, grantTerms(row.package, edit.fields))
      if (endsConsent(approval, !!approval?.covered, req.body.endConsent)) {
        consentChanged(res, 'This draft’s board approval has changed.')
        return
      }
      const saved = audit.write(record => {
        if (
          !drafts.save(
            edit.id,
            edit.fields,
            row.lineage,
            edit.revision,
            user.id,
          )
        )
          return false
        if (approval && !approval.covered)
          endApproval(edit.id, approval, user, record)
        return true
      })
      if (!saved) {
        draftConflict(res)
        return
      }
      res.sendStatus(204)
    })
    .delete('/_api/drafts/:id', authenticate, admin, (req, res) => {
      const revision: unknown = req.body?.revision
      if (!isDraftRevision(revision)) {
        res.status(400).json({ error: 'Expected a draft revision' })
        return
      }
      const id = String(req.params['id'])
      const approval = consents.approval(id)
      const out = approval && isOut(approval)
      if (out && approval.consentId !== req.body.endConsent) {
        consentChanged(res, 'This draft’s board approval has changed.')
        return
      }
      const removed = audit.write(record => {
        if (!drafts.discard(id, revision)) return false
        if (out) endApproval(id, approval, (req as Authed).user, record)
        record((req as Authed).user, {
          action: 'draft.deleted',
          subject: id,
        })
        return true
      })
      if (!removed) {
        draftConflict(res)
        return
      }
      res.sendStatus(204)
    })
    .post('/_api/drafts/:id/issue', authenticate, admin, (req, res) => {
      const edit = draftEdit(req, res)
      if (!edit) return
      const row = observedVersion(req.body.basedOn, res)
      if (!row) return
      const approval = approvalOf(edit.id, grantTerms(row.package, edit.fields))
      if (approval && isOut(approval)) {
        res.status(409).json({
          error:
            'It hasn’t been approved yet. Stop its consent first to issue it without.',
        })
        return
      }
      const approvedOn = approvedDate(approval)
      if (approvedOn !== (req.body.approvedOn ?? null)) {
        consentChanged(res, 'This draft’s board approval has changed.')
        return
      }
      const prepared = prepareDraft(
        row.package,
        edit.id,
        edit.fields,
        utcToday(),
        approvedOn,
      )
      if ('problem' in prepared) {
        res.status(422).json({ error: prepared.problem })
        return
      }
      const [issuance] = prepared.transactions
      const saved = commitAppend(req, row.lineage, record => {
        const current = drafts.current(edit.id)
        if (
          (current?.revision ?? null) !== edit.revision ||
          (current && current.lineage !== row.lineage)
        ) {
          return undefined
        }
        if (current && !drafts.discard(edit.id, current.revision))
          return undefined
        const { user } = req as Authed
        const saved = saveAppend(
          prepared.pkg,
          prepared.transactions,
          `Issued ${issuance.custom_id}`,
          user,
          record,
        )
        if (edit.fields.agreement_template)
          signing.request(row.lineage, edit.id, edit.fields.agreement_template)
        return saved
      })
      if (!saved) {
        draftConflict(res)
        return
      }
      res.json({ seq: saved.seq, transactions: saved.transactions })
    })
    .get('/_api/signing', authenticate, admin, (_req, res) => {
      const connection = signing.connection()
      const row = latest()
      const viewFor = signingView(row, utcToday(), amendmentOf)
      const open = openDocuments()
      const target = hostedConnection(hostedSigning, connection)
      res.json({
        service: connection && {
          id: connection.id,
          kind: connection.kind,
          address:
            connection.hosted && hostedSigning
              ? null
              : connection.address || null,
        },
        host: hostedSigning && {
          kind: hostedSigning.kind,
          available: !!hostedSigning.settings,
          superseded: target.superseded,
          away: target.settings === null,
        },
        open: open.map(({ key }) => key),
        stuck: open.some(({ problem }) => problem !== null),
        plans: signing.planDefaults(row?.lineage ?? 0),
        documents: row
          ? signing.documents(row.lineage).map(document => {
              const { id, securityId, documentId, problem, amendment } =
                document
              const { state, links } = viewFor(document)
              return {
                id,
                securityId,
                documentId,
                problem,
                amendment,
                state,
                links,
              }
            })
          : [],
      })
    })
    .put('/_api/signing/service', authenticate, admin, async (req, res) => {
      if (hostedSigning) {
        res.status(409).json({
          error: 'The signing service is set up where StartEquity runs',
        })
        return
      }
      const { kind, address, apiKey } = req.body ?? {}
      const at = signingAddress(address)
      if (
        !isServiceKind(kind) ||
        !at ||
        typeof apiKey !== 'string' ||
        !apiKey.trim()
      ) {
        res.status(400).json({
          error: 'Expected a service, its web address and an API key',
        })
        return
      }
      const settings = { kind, address: at, apiKey: apiKey.trim() }
      const before = signing.connection()
      if (before && (before.kind !== kind || before.address !== at)) {
        res.status(409).json({ error: 'Disconnect the current service first' })
        return
      }
      if (!(await askService(res, () => connect(settings).templates()))) return
      const saved = audit.write(record => {
        if (before) {
          if (!signing.setManualKey(before, settings.apiKey)) return false
        } else if (signing.connection()) {
          return false
        } else {
          signing.connect(settings, false)
        }
        record((req as Authed).user, {
          action: 'signing_service.connected',
          label: at,
        })
        return true
      })
      if (!saved) {
        signingConflict(res)
        return
      }
      res.sendStatus(204)
    })
    .delete('/_api/signing/service', authenticate, admin, (req, res) => {
      const { connectionId, abandon } = req.body ?? {}
      const current = signing.connection()
      if (!current || current.id !== connectionId) {
        signingConflict(res)
        return
      }
      if (isSending()) {
        res.status(409).json({
          error: 'A document is being sent. Try again in a moment.',
        })
        return
      }
      const open = openDocuments()
      const reviewed = new Set(Array.isArray(abandon) ? abandon : [])
      if (open.some(({ key }) => !reviewed.has(key))) {
        res.status(409).json({
          error: Array.isArray(abandon)
            ? 'The open documents changed. Review them and try again.'
            : 'Some documents are waiting to be signed. Stop them first, or wait until they are.',
        })
        return
      }
      audit.write(record => {
        disconnectSigning()
        record((req as Authed).user, {
          action: 'signing_service.disconnected',
          label: signingLabel(current),
          note: open.length
            ? `Stopped following ${open.length} open document${open.length === 1 ? '' : 's'}`
            : undefined,
        })
      })
      followHost()
      res.sendStatus(204)
    })
    .get('/_api/signing/templates', authenticate, admin, async (_req, res) => {
      const connection = signing.connection()
      if (!connection) {
        res.json([])
        return
      }
      const found = await askService(res, async () =>
        reach(connection).templates(),
      )
      if (found)
        res.json(
          found.done.map(({ id, name }) => ({
            id: templateRef(connection.id, id),
            name,
          })),
        )
    })
    .get(
      '/_api/signing/templates/:id/:kind',
      authenticate,
      admin,
      async (req, res) => {
        const connection = signing.connection()
        const id = templateIdIn(connection, String(req.params['id']))
        const kind = req.params['kind']
        const board = kind === 'board_consent'
        if (!connection || id === undefined || !(board || isDraftKind(kind))) {
          res.status(404).json({
            error:
              'The agreement’s template is no longer available. Choose another.',
          })
          return
        }
        const found = await askService(res, async () =>
          reach(connection).template(id),
        )
        if (!found) return
        if (board) {
          const reading = readConsentTemplate(found.done)
          res.json({
            name: found.done.name,
            ...('problem' in reading
              ? { problem: reading.problem }
              : {
                  fills: [...new Set(Object.values(reading.fields))],
                  left: reading.left,
                  others: reading.signers.map(({ name, email }) => ({
                    name,
                    email,
                  })),
                }),
          })
          return
        }
        const reading = readTemplate(
          found.done,
          kind,
          req.query['amendment'] !== undefined,
        )
        res.json({
          name: found.done.name,
          ...('problem' in reading
            ? { problem: reading.problem }
            : {
                fills: [...new Set(Object.values(reading.fields))],
                left: reading.left,
                others: reading.others.map(({ name, email }) => ({
                  name,
                  email,
                })),
              }),
        })
      },
    )
    .get('/_api/board-consents', authenticate, admin, (_req, res) => {
      const row = latest()
      res.json(
        row
          ? consents
              .open(row.lineage)
              .map(
                ({
                  id,
                  state,
                  signers,
                  links,
                  signed,
                  problem,
                  notice,
                  createdAt,
                }) => ({
                  id,
                  state,
                  signers: signers.map(({ name, email }) => ({ name, email })),
                  links,
                  signed,
                  problem,
                  notice,
                  createdAt,
                  drafts: consents.drafts(id).map(draft => draft.id),
                }),
              )
          : [],
      )
    })
    .post('/_api/board-consents', authenticate, admin, async (req, res) => {
      const request = boardApprovalRequest(req)
      if (!request) {
        res.status(400).json({
          error:
            'Expected drafts and either a template and its signers, or the date they were approved',
        })
        return
      }
      const { user } = req as Authed
      if (request.kind === 'send') await sendBoardConsent(request, res, user)
      else recordBoardApproval(request, res, user)
    })
    .delete('/_api/board-consents/:id', authenticate, admin, (req, res) => {
      const consent = consents.find(Number(req.params['id']))
      if (!consent || !(isOut(consent) || consent.state === 'declined')) {
        consentChanged(res, 'This consent is no longer open.')
        return
      }
      audit.write(record => {
        consents.withdraw(consent.id)
        if (isOut(consent))
          record((req as Authed).user, { action: 'board_consent.stopped' })
      })
      res.sendStatus(204)
    })
    .put('/_api/plans/:id/agreement/:kind', authenticate, admin, (req, res) => {
      const planId = String(req.params['id'])
      const kind = req.params['kind']
      const { basedOn, template, name } = req.body ?? {}
      const row = latest()
      if (!row || !inCurrentLineage(row, basedOn)) {
        capTableConflict(res)
        return
      }
      const plan = row.package.stockPlans.find(p => p.id === planId)
      if (!plan || (kind !== 'stock' && kind !== 'equity_compensation')) {
        res.status(404).json({ error: 'No such plan' })
        return
      }
      if (
        template !== null &&
        (typeof template !== 'string' ||
          templateIdIn(signing.connection(), template) === undefined)
      ) {
        res.status(422).json({
          error:
            'The agreement’s template is no longer available. Choose another.',
        })
        return
      }
      audit.write(record => {
        signing.setPlanDefault(row.lineage, planId, kind, template)
        record((req as Authed).user, {
          action: 'plan_agreement.changed',
          subject: planId,
          label: plan.plan_name,
          note: `${kind === 'stock' ? 'Stock' : 'Awards'}: ${template === null ? 'None' : String(name ?? '').slice(0, 200)}`,
        })
      })
      res.sendStatus(204)
    })
    .get('/_api/securities/:id/amendment', authenticate, admin, (req, res) => {
      const row = observedQueryVersion(req, res)
      if (!row) return
      const id = String(req.params['id'])
      const issuance = issuanceOf(row.package, id)
      if (!issuance) {
        res.status(404).json({ error: 'No such security' })
        return
      }
      const amendment = amendmentOf(row, issuance)
      const security =
        amendment && snapshot(row.package, utcToday()).securities.get(id)
      res.json(
        amendment
          ? {
              agreed: amendment.agreed,
              changes: amendment.changes,
              sendable: canAmend(security),
            }
          : null,
      )
    })
    .get('/_api/securities/:id/agreement', authenticate, (req, res) => {
      const row = latest()
      const { user, viewing } = req as Authed
      const id = String(req.params['id'])
      const issuance = row && issuanceOf(row.package, id)
      if (
        !row ||
        !issuance ||
        issuance.stakeholder_id !== ownStakeholder(user, row.lineage)
      ) {
        res.status(404).json({ error: 'No such security of yours' })
        return
      }
      if (!observedQueryVersion(req, res, row)) return
      const document = signing.current(row.lineage, id)
      const view =
        document && signingView(row, utcToday(), amendmentOf)(document)
      const url = holderSigningUrl(view?.links ?? null)
      const mismatch = !!compareSignedTerms(row, issuance)?.changes.length
      res.json(
        document && view
          ? {
              state: view.state,
              amendment: document.amendment,
              signing: url === null ? null : { url: viewing ? null : url },
              ...(mismatch && { mismatch }),
            }
          : mismatch
            ? { state: null, amendment: false, signing: null, mismatch }
            : null,
      )
    })
    .put('/_api/securities/:id/agreement', authenticate, admin, (req, res) => {
      const { basedOn, template, name } = req.body ?? {}
      const row = observedVersion(basedOn, res)
      if (!row) return
      const id = String(req.params['id'])
      const issuance = issuanceOf(row.package, id)
      const open = signing.current(row.lineage, id)
      const amend =
        !!issuance &&
        (template === null
          ? !!open?.amendment
          : !!compareSignedTerms(row, issuance)?.changes.length)
      if (
        !issuance ||
        (!amend && !unaccepted(row.package).includes(issuance))
      ) {
        res.status(409).json({ error: 'The security has nothing to be signed' })
        return
      }
      const problem =
        template !== null &&
        (amend
          ? amendmentProblem(row, issuance, template)
          : templateProblem(row.package, issuance, template))
      if (problem) {
        res.status(422).json({ error: problem })
        return
      }
      audit.write(record => {
        signing.withdraw(row.lineage, id)
        if (template !== null) signing.request(row.lineage, id, template, amend)
        record((req as Authed).user, {
          action: `${amend ? 'amendment' : 'agreement'}.${template === null ? 'stopped' : 'sent'}`,
          subject: id,
          label: issuance.custom_id,
          note:
            template === null ? undefined : String(name ?? '').slice(0, 200),
        })
      })
      res.sendStatus(204)
    })
    .get('/_api/rounds', authenticate, admin, (req, res) => {
      const row = latest()
      const basedOn = req.query['basedOn']
      if (
        !row ||
        typeof basedOn !== 'string' ||
        !inCurrentLineage(row, Number(basedOn))
      ) {
        capTableConflict(res)
        return
      }
      res.json(
        rounds.list().map(({ lineage, ...round }) => ({
          ...round,
          current: lineage === row.lineage,
        })),
      )
    })
    .post('/_api/rounds', authenticate, admin, (req, res) => {
      const edit = roundEdit(req, res)
      if (!edit) return
      const row = latest()
      if (!row || !inCurrentLineage(row, req.body.basedOn)) {
        capTableConflict(res)
        return
      }
      const id = rounds.create(
        edit.name,
        edit.model,
        row.lineage,
        (req as Authed).user.id,
      )
      res.status(201).json({ id, revision: 1 })
    })
    .put('/_api/rounds/:id', authenticate, admin, (req, res) => {
      const edit = roundEdit(req, res)
      if (!edit) return
      const { basedOn, revision } = req.body
      const row = latest()
      if (!row || !inCurrentLineage(row, basedOn)) {
        capTableConflict(res)
        return
      }
      if (
        !isDraftRevision(revision) ||
        !rounds.save(
          Number(req.params['id']),
          edit.name,
          edit.model,
          revision,
          row.lineage,
          (req as Authed).user.id,
        )
      ) {
        roundConflict(res)
        return
      }
      res.json({ revision: revision + 1 })
    })
    .delete('/_api/rounds/:id', authenticate, admin, (req, res) => {
      const revision: unknown = req.body?.revision
      if (!isDraftRevision(revision)) {
        res.status(400).json({ error: 'Expected a revision' })
        return
      }
      const id = Number(req.params['id'])
      const name = rounds.list().find(r => r.id === id)?.name
      const removed = audit.write(record => {
        if (!rounds.discard(id, revision)) return false
        record((req as Authed).user, {
          action: 'round.deleted',
          subject: `round:${id}`,
          label: name,
        })
        return true
      })
      if (!removed) {
        roundConflict(res)
        return
      }
      res.sendStatus(204)
    })
    .post('/_api/rounds/:id/close', authenticate, admin, (req, res) => {
      const { basedOn, revision, closing } = req.body ?? {}
      if (!isDraftRevision(revision) || !isClosingInput(closing)) {
        res.status(400).json({ error: 'Expected a closing and its revision' })
        return
      }
      const row = observedVersion(basedOn, res)
      if (!row) return
      const id = Number(req.params['id'])
      const round = rounds.list().find(r => r.id === id)
      if (
        !round ||
        round.lineage !== row.lineage ||
        round.revision !== revision ||
        round.closedSeq !== null
      ) {
        roundConflict(res)
        return
      }
      const done = prepareClosing(res, row.package, () => {
        const draft = closingDraft(row.package, round.model, round.name)
        return closeRound(row.package, draft, closing, randomUUID)
      })
      if (!done) return
      const { user } = req as Authed
      let seq: number
      try {
        seq = commitAppend(req, row.lineage, record => {
          const saved = saveClosing(
            done,
            `Closed the ${done.financing.name}`,
            user,
            record,
          )
          if (
            !rounds.close(
              id,
              revision,
              row.lineage,
              saved.seq,
              done.financing.id,
              user.id,
            )
          ) {
            throw new RoundConflict()
          }
          record(user, {
            action: 'round.closed',
            subject: `round:${id}`,
            label: round.name,
            note: `Closed the ${done.financing.name}`,
            packageSeq: saved.seq,
          })
          return saved
        }).seq
      } catch (error) {
        if (!(error instanceof RoundConflict)) throw error
        roundConflict(res)
        return
      }
      res.json({ seq, package: done.package })
    })
    .post('/_api/financings/:id/closings', authenticate, admin, (req, res) => {
      const { basedOn, closing } = req.body ?? {}
      if (!isLaterClosingInput(closing)) {
        res.status(400).json({ error: 'Expected a closing' })
        return
      }
      const row = observedVersion(basedOn, res)
      if (!row) return
      const financingId = String(req.params['id'])
      const done = prepareClosing(res, row.package, () =>
        addClosing(row.package, financingId, closing, randomUUID),
      )
      if (!done) return
      const { user } = req as Authed
      const { seq } = commitAppend(req, row.lineage, record =>
        saveClosing(
          done,
          `Added a closing on ${closing.date} to the ${done.financing.name}`,
          user,
          record,
        ),
      )
      res.json({ seq, package: done.package })
    })
    .get('/_api/users', authenticate, admin, (_req, res) => {
      res.json(users())
    })
    .post('/_api/users', authenticate, admin, async (req, res) => {
      const { email, role, stakeholderId, packageSeq } = req.body ?? {}
      const username = emailAddress(email)
      if (!username) {
        res.status(400).json({ error: 'Expected an email address' })
        return
      }
      if (role !== 'admin' && role !== 'viewer' && role !== 'holder') {
        res.status(400).json({ error: 'Expected a role' })
        return
      }
      if (
        stakeholderId === undefined
          ? role === 'holder'
          : typeof stakeholderId !== 'string'
      ) {
        res.status(400).json({ error: 'Expected a stakeholder' })
        return
      }
      const link =
        stakeholderId === undefined
          ? undefined
          : observedStakeholder(stakeholderId, packageSeq, res)
      if (stakeholderId !== undefined && !link) return
      if (db.prepare('SELECT 1 FROM user WHERE username = ?').get(username)) {
        res.status(409).json({ error: 'That email already has an account' })
        return
      }
      if (
        link &&
        linkedAccountId(link.lineage, link.stakeholder.id) !== undefined
      ) {
        res
          .status(409)
          .json({ error: 'That stakeholder already has an account' })
        return
      }
      const { user: actor } = req as Authed
      const { id, invitation } = audit.write(record => {
        const { lastInsertRowid } = db
          .prepare(
            `INSERT INTO user (username, role, stakeholder_id, stakeholder_lineage)
             VALUES (?, ?, ?, ?)`,
          )
          .run(
            username,
            role,
            link?.stakeholder.id ?? null,
            link?.lineage ?? null,
          )
        const id = Number(lastInsertRowid)
        const invitation = invite(db, id, actor.id)
        record(actor, {
          action: 'user.invited',
          subject: userSubject(id),
          label: username,
          note: link ? `${role} for ${link.stakeholder.id}` : role,
        })
        return { id, invitation }
      })
      res.status(201).json({
        id,
        ...(await sendInvitation(req, username, role, invitation)),
      })
    })
    .post(
      '/_api/users/:id/invitation',
      authenticate,
      admin,
      async (req, res) => {
        const { user: actor } = req as Authed
        const id = Number(req.params['id'])
        const issued = audit.write(record => {
          const target = db
            .prepare(
              `SELECT username, role FROM user WHERE id = ? AND ${INVITED}`,
            )
            .get(id) as Pick<User, 'username' | 'role'> | undefined
          if (!target) return undefined
          const invitation = invite(db, id, actor.id)
          record(actor, {
            action: 'user.reinvited',
            subject: userSubject(id),
            label: target.username,
          })
          return { ...target, invitation }
        })
        if (!issued) {
          res
            .status(404)
            .json({ error: 'No user is waiting on an invitation there' })
          return
        }
        res.json(
          await sendInvitation(
            req,
            issued.username,
            issued.role,
            issued.invitation,
          ),
        )
      },
    )
    .post(
      '/_api/users/:id/password-reset',
      authenticate,
      admin,
      async (req, res) => {
        const { user: actor } = req as Authed
        const id = Number(req.params['id'])
        const issued = audit.write(record => {
          const target = localUser(db, id)
          if (!target) return undefined
          if (target.passwordless && id === actor.id) return 'own'
          const link = invite(db, id, actor.id, RESET_DAYS)
          record(actor, {
            action: 'user.password_reset_issued',
            subject: userSubject(id),
            label: target.username,
          })
          return { ...target, link }
        })
        if (issued === 'own') {
          res.status(409).json({
            error:
              'Email yourself a link from your account page or ask another admin',
          })
          return
        }
        if (!issued) {
          res.status(404).json({ error: 'No password to reset for this user' })
          return
        }
        const email = emailAddress(issued.username)
        res.json(
          sendResetLink && email
            ? await sendResetLink(email, issued.link, issued.passwordless)
            : copyableLink(requestOrigin(req), issued.link),
        )
      },
    )
    .patch('/_api/users/:id', authenticate, admin, (req, res) => {
      const id = Number(req.params['id'])
      const { role } = req.body ?? {}
      if (role !== 'admin' && role !== 'viewer' && role !== 'holder') {
        res.status(400).json({ error: 'Expected admin, viewer or holder' })
        return
      }
      const { user: actor } = req as Authed
      if (id === actor.id) {
        res.status(409).json({ error: 'You cannot change your own role' })
        return
      }
      const updated = audit.write(record => {
        const target = db
          .prepare(`SELECT ${USER_COLUMNS} FROM user WHERE id = ?`)
          .get(id) as User | undefined
        if (!target) return 'missing'
        if (target.ssoSub !== null) return 'provider'
        if (role === 'holder' && ownStakeholder(target) === null)
          return 'unlinked'
        db.prepare('UPDATE user SET role = ? WHERE id = ?').run(role, id)
        endSessions(db, id)
        if (target.role !== role) {
          record(actor, {
            action: 'user.role_changed',
            subject: userSubject(id),
            label: target.username,
            changes: [
              { key: 'role', label: 'Role', before: target.role, after: role },
            ],
          })
        }
        return 'updated'
      })
      if (updated === 'missing') {
        res.status(404).json({ error: 'No such user' })
        return
      }
      if (updated === 'provider') {
        providerManages(res, 'role, from its groups')
        return
      }
      if (updated === 'unlinked') {
        res.status(409).json({
          error: 'Link the account to a stakeholder before making it a holder',
        })
        return
      }
      res.json(users())
    })
    .delete('/_api/users/:id/sso', authenticate, admin, async (req, res) => {
      const { user: actor } = req as Authed
      const id = Number(req.params['id'])
      if (id === actor.id) {
        res
          .status(409)
          .json({ error: 'You cannot turn off your own single sign-on' })
        return
      }
      const unlinked = audit.write(record => {
        const target = db
          .prepare('SELECT username FROM user WHERE id = ?')
          .get(id) as { username: string } | undefined
        if (!target || !accounts.unlink(id)) return undefined
        record(actor, {
          action: 'user.sso_unlinked',
          subject: userSubject(id),
          label: target.username,
        })
        return { ...target, invitation: invite(db, id, actor.id) }
      })
      if (!unlinked) {
        res.status(404).json({ error: 'No single-sign-on account there' })
        return
      }
      const link = copyableLink(requestOrigin(req), unlinked.invitation)
      const email = emailAddress(unlinked.username)
      res.json(
        mailer && email
          ? await deliverLink(
              mailer,
              link,
              email,
              'Set up your StartEquity sign-in',
              `${actor.username} turned off single sign-on for your StartEquity account. Set up your sign-in here before ${link.expiresAt.slice(0, 10)}:\n\n${link.inviteUrl}\n`,
            )
          : link,
      )
    })
    .put('/_api/users/:id/stakeholder', authenticate, admin, (req, res) => {
      const id = Number(req.params['id'])
      const { stakeholderId, packageSeq } = req.body ?? {}
      if (typeof stakeholderId !== 'string') {
        res.status(400).json({ error: 'Expected a stakeholder' })
        return
      }
      const link = observedStakeholder(stakeholderId, packageSeq, res)
      if (!link) return
      const { stakeholder, lineage } = link
      const { user: actor } = req as Authed
      const linked = audit.write(record => {
        const target = db
          .prepare(`SELECT ${USER_COLUMNS} FROM user WHERE id = ?`)
          .get(id) as User | undefined
        if (!target) return 'missing'
        if (target.role === 'holder') return 'holder'
        const other = linkedAccountId(lineage, stakeholderId)
        if (other !== undefined && other !== id) return 'taken'
        db.prepare(
          'UPDATE user SET stakeholder_id = ?, stakeholder_lineage = ? WHERE id = ?',
        ).run(stakeholderId, lineage, id)
        record(actor, {
          action: 'user.stakeholder_linked',
          subject: userSubject(id),
          label: target.username,
          note: stakeholder.name.legal_name,
        })
        return 'linked'
      })
      if (linked === 'missing') {
        res.status(404).json({ error: 'No such user' })
        return
      }
      if (linked !== 'linked') {
        res.status(409).json({
          error:
            linked === 'holder'
              ? 'A holder’s stakeholder is set by their invitation'
              : 'That stakeholder already has an account',
        })
        return
      }
      res.json(users())
    })
    .delete('/_api/users/:id/stakeholder', authenticate, admin, (req, res) => {
      const id = Number(req.params['id'])
      const { user: actor } = req as Authed
      const unlinked = audit.write(record => {
        const target = db
          .prepare(
            `SELECT username FROM user
             WHERE id = ? AND role <> 'holder' AND stakeholder_id IS NOT NULL`,
          )
          .get(id) as { username: string } | undefined
        if (!target) return false
        db.prepare(
          'UPDATE user SET stakeholder_id = NULL, stakeholder_lineage = NULL WHERE id = ?',
        ).run(id)
        record(actor, {
          action: 'user.stakeholder_unlinked',
          subject: userSubject(id),
          label: target.username,
        })
        return true
      })
      if (!unlinked) {
        res
          .status(404)
          .json({ error: 'No admin or viewer linked to a stakeholder there' })
        return
      }
      res.json(users())
    })
    .delete('/_api/users/:id', authenticate, admin, (req, res) => {
      const id = Number(req.params['id'])
      const { user: actor } = req as Authed
      if (id === actor.id) {
        res.status(409).json({ error: 'You cannot remove yourself' })
        return
      }
      const removed = audit.write(record => {
        const target = db
          .prepare('SELECT username FROM user WHERE id = ?')
          .get(id) as { username: string } | undefined
        if (!target) return false
        db.prepare('DELETE FROM user WHERE id = ?').run(id)
        record(actor, {
          action: 'user.removed',
          subject: userSubject(id),
          label: target.username,
        })
        return true
      })
      if (!removed) {
        res.sendStatus(404)
        return
      }
      res.json(users())
    })
    .get('/_api/invitations/:token', (req, res) => {
      const user = invitedUser(db, req.params['token'] ?? '', emailLinks)
      if (!user) {
        res.status(404).json({ error: 'This invitation has expired' })
        return
      }
      res.json({
        username: user.username,
        reset: user.reset,
        passwordOptional: user.passwordOptional,
        company: user.reset
          ? null
          : (latest()?.package.issuer.legal_name ?? null),
      })
    })
    .post('/_api/invitations/:token', (req, res) => {
      const { password } = req.body ?? {}
      let result: ReturnType<typeof acceptInvitation>
      try {
        result =
          typeof password === 'string' || password === null
            ? acceptInvitation(
                db,
                req.params['token'] ?? '',
                password,
                emailLinks,
              )
            : undefined
      } catch (error) {
        if (!(error instanceof PasswordError)) throw error
        res.status(400).json({ error: error.message })
        return
      }
      if (!result) {
        res.status(404).json({ error: 'This invitation has expired' })
        return
      }
      setSession(req, res, result.token)
      res.json(sessionUser(result.user))
    })
    .use('/_api', (_req, res) => {
      res.sendStatus(404)
    })

  if (web) {
    app
      .use(
        express.static(web, {
          setHeaders: (res, path) =>
            res.set(
              'Cache-Control',
              HASHED_FILE.test(path)
                ? 'public, max-age=31536000, immutable'
                : 'no-cache',
            ),
        }),
      )
      .get('/{*path}', (req, res) => {
        // A tab from before an update must see that its script is gone.
        if (HASHED_FILE.test(req.path)) res.sendStatus(404)
        else
          res
            .set('Cache-Control', 'no-cache')
            .sendFile('index.html', { root: web })
      })
  }
  return app
}
