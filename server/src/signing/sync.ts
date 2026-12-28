import {
  awaitingAcceptanceIds,
  issuanceKind,
  issuanceOf,
  snapshot,
  unaccepted,
  type Package,
  type Security,
  type SecurityIssuance,
  type SecurityKind,
} from '@start-equity/engine'
import {
  agreementChanges,
  agreementFieldLabel,
  agreementFieldNamed,
  agreementValues,
  AMENDMENT_CHANGES,
  AMENDMENT_FIELDS,
  amendmentValues,
  type AgreementChange,
} from '@start-equity/engine/agreement-fields'
import { emailAddress } from '../auth.ts'
import {
  SigningError,
  type SendRequest,
  type SentDocument,
  type SigningService,
  type TemplateDetails,
} from './service.ts'
import {
  templateIdIn,
  type Connection,
  type Sent,
  type SigningDocument,
  type SigningLink,
  type SigningStore,
} from './store.ts'

/** How StartEquity uses a template, from what its fields and signers are called. */
export interface TemplateReading {
  holderSigner: string
  /** The template's other signers. */
  others: { id: string; name: string; email: string }[]
  /** StartEquity's field for each template field it fills, by the template field's ID. */
  fields: Record<string, string>
  /** The text fields nothing fills, by the name of the signer who does. */
  left: { id: string; signer: string; fields: string[] }[]
}

/** Reads a template for one kind of security, or says what to change in the service. */
export function readTemplate(
  { fields, signers }: TemplateDetails,
  kind: SecurityKind,
  amendment = false,
): TemplateReading | { problem: string } {
  const holder =
    signers.find(({ name }) => /^holder$/i.test(name.trim())) ??
    (signers.length === 1 ? signers[0] : undefined)
  if (!holder)
    return {
      problem: 'Name the signer who is the holder “Holder” in the template',
    }
  const others: TemplateReading['others'] = []
  for (const { id, name, email } of signers) {
    if (id === holder.id) continue
    if (!email)
      return { problem: `Give ${name} an email address in the template` }
    others.push({ id, name, email })
  }
  const used: Record<string, string> = Object.create(null)
  const left = new Map(
    signers.map(({ id, name }) => [
      id,
      { id, signer: name, fields: [] as string[] },
    ]),
  )
  for (const { id, name, crops, signerId } of fields) {
    const ours = agreementFieldNamed(kind, name, amendment)
    if (!ours) {
      left.get(signerId)?.fields.push(name)
      continue
    }
    if (crops)
      return {
        problem: `${name} would cut off a long value. In Documenso, open the field’s advanced settings and set its overflow to Auto.`,
      }
    used[id] = ours
  }
  if (amendment && !Object.values(used).includes(AMENDMENT_CHANGES))
    return { problem: 'Add a text field named “Changes” to the template.' }
  if (!Object.keys(used).length)
    return {
      problem:
        'None of the template’s text fields is named after a value, such as “Quantity”',
    }
  return {
    holderSigner: holder.id,
    others,
    fields: used,
    left: [...left.values()].filter(({ fields }) => fields.length),
  }
}

/** What a security's signed agreement says, and what has changed since. */
export interface Amendment {
  agreed: Record<string, string>
  changes: AgreementChange[]
  /** Whether anyone besides the holder signed it. */
  countersigned: boolean
}

/** What an agreement showing these fields says now, or why one can't be made. */
export function agreementContents(
  pkg: Package,
  issuance: SecurityIssuance,
  names: readonly string[],
  amendment?: Amendment,
): Sent | { problem: string } {
  const undated = amendment?.changes.filter(change => !change.effective)
  if (undated?.length)
    return {
      problem: `No effective date is recorded for: ${undated.map(({ name }) => agreementFieldLabel(name)).join(', ')}.`,
    }
  const now = agreementValues(pkg, issuance)
  const all = amendment ? amendmentValues(now, amendment.changes) : now
  const missing = names.filter(name => !all.has(name))
  if (missing.length)
    return {
      problem: `The agreement needs a value for: ${missing.map(agreementFieldLabel).join(', ')}`,
    }
  const name = all.get('holder_name') ?? ''
  const email = emailAddress(all.get('holder_email'))
  if (!email)
    return { problem: `Add an email address for ${name} to send the agreement` }
  return {
    stakeholderId: issuance.stakeholder_id,
    holder: { name, email },
    values: Object.fromEntries(names.map(name => [name, all.get(name)!])),
    ...(amendment && {
      agreed: Object.fromEntries(
        [...Object.keys(amendment.agreed), ...names]
          .filter(name => !AMENDMENT_FIELDS.includes(name))
          .map(name => [name, now.get(name) ?? '']),
      ),
    }),
  }
}

/** Whether a document still shows what its security says. */
function isAccurate(
  pkg: Package,
  issuance: SecurityIssuance,
  sent: Sent | null,
  amendment?: Amendment,
): boolean {
  if (!sent) return false
  const now = agreementContents(
    pkg,
    issuance,
    Object.keys(sent.values),
    amendment,
  )
  return (
    !('problem' in now) &&
    !agreementChanges(sent.agreed ?? {}, agreementValues(pkg, issuance))
      .length &&
    now.stakeholderId === sent.stakeholderId &&
    now.holder.name === sent.holder.name &&
    now.holder.email === sent.holder.email &&
    Object.entries(now.values).every(
      ([name, value]) => sent.values[name] === value,
    )
  )
}

export interface Ledger {
  package: Package
  lineage: number
  seq: number
}

/** What a security's agreement said when signed against its terms now; undefined when none was signed. */
export type AmendmentOf = (
  ledger: Ledger,
  issuance: SecurityIssuance,
) => Amendment | undefined

const signingTargets = (
  ledger: Ledger | undefined,
  today: string,
  amendmentOf: AmendmentOf,
) => {
  let outstanding: ReadonlySet<string> | undefined
  const amending = (ledger: Ledger, document: SigningDocument) => {
    const pkg = ledger.package
    const issuance = issuanceOf(pkg, document.securityId)
    const amendment = issuance && amendmentOf(ledger, issuance)
    if (!amendment?.changes.length) return undefined
    outstanding ??= outstandingIds(pkg, today)
    if (!outstanding.has(document.securityId))
      return { state: 'suspended' as const }
    return {
      state: 'eligible' as const,
      pkg,
      issuance: issuance!,
      amendment,
      accurate: isAccurate(pkg, issuance!, document.sent, amendment),
    }
  }
  let unresolved: Map<string, SecurityIssuance> | undefined
  const waitingByDay = new Map<string, ReadonlySet<string>>()
  return (document: SigningDocument) => {
    if (!ledger || ledger.lineage !== document.lineage) return undefined
    if (document.amendment) return amending(ledger, document)
    const pkg = ledger.package
    unresolved ??= new Map(
      unaccepted(pkg).map(
        issuance => [issuance.security_id, issuance] as const,
      ),
    )
    const issuance = unresolved.get(document.securityId)
    if (!issuance) return undefined
    const asOf = issuance.date > today ? issuance.date : today
    let waiting = waitingByDay.get(asOf)
    if (!waiting) {
      waiting = awaitingAcceptanceIds(pkg, snapshot(pkg, asOf).securities)
      waitingByDay.set(asOf, waiting)
    }
    if (!waiting.has(document.securityId))
      return { state: 'suspended' as const }
    return {
      state: 'eligible' as const,
      pkg,
      issuance,
      amendment: undefined,
      accurate: isAccurate(pkg, issuance, document.sent),
    }
  }
}

export const canAmend = (security: Security | undefined): boolean =>
  security?.status === 'outstanding' && !!security.accepted

const outstandingIds = (pkg: Package, today: string): ReadonlySet<string> =>
  new Set(
    [...snapshot(pkg, today).securities.values()]
      .filter(canAmend)
      .map(({ id }) => id),
  )

/** A suspended request keeps its agreement without offering a signing link. */
export const signingView = (
  ledger: Ledger | undefined,
  today: string,
  amendmentOf: AmendmentOf,
) => {
  const target = signingTargets(ledger, today, amendmentOf)
  return (document: SigningDocument) => {
    const { state } = document
    if (state !== 'sending' && state !== 'pending' && state !== 'declined')
      return { state, links: null }
    const want = target(document)
    if (want?.state === 'suspended') return { state: want.state, links: null }
    return {
      state,
      links: state === 'pending' && want?.accurate ? document.links : null,
    }
  }
}

export const holderSigningUrl = (links: readonly SigningLink[] | null) =>
  links?.find(({ holder }) => holder)?.url ?? null

export interface SigningContext {
  signing: SigningService
  connection: Connection
  /** Has the service make a document and records it, holding off a disconnection meanwhile. */
  send: (
    request: SendRequest,
    record: (document: SentDocument) => void,
  ) => Promise<void>
}

/** One document the service still has to be asked about. */
export interface SigningJob {
  key: string
  state: string
  problem: string | null
  run: (context: SigningContext) => Promise<void>
  fail: (problem: string) => void
}

export interface SyncOptions {
  store: SigningStore
  connect: (connection: Connection) => SigningService
  latest: () => Ledger | undefined
  today: () => string
  /** Runs the changes in one transaction. */
  transact: (change: () => void) => void
  amendmentOf: AmendmentOf
  /** Attaches the signed files, and records the holder's acceptance unless they amend, or says why it can't. */
  accept: (
    document: SigningDocument,
    pkg: Package,
    issuance: SecurityIssuance,
    files: { name: string; bytes: Buffer }[],
    signedOn: string,
  ) => string | undefined
  /** Documents of other kinds to follow in the same service. */
  others: () => SigningJob[]
}

/**
 * Brings the signing service in line with the ledger: sends what was asked for, replaces what no
 * longer says what the security does, stops what nobody should sign, and records what was signed.
 * The template is read when a document is made; afterwards only what the document shows matters.
 */
export function signingSync({
  store,
  connect,
  latest,
  today,
  transact,
  amendmentOf,
  accept,
  others: otherJobs,
}: SyncOptions) {
  const targetNow = (document: SigningDocument) =>
    signingTargets(latest(), today(), amendmentOf)(document)

  let sending = false
  const sendDocument =
    (signing: SigningService): SigningContext['send'] =>
    async (request, record) => {
      sending = true
      try {
        record(await signing.send(request))
      } finally {
        sending = false
      }
    }

  const send = async (
    { signing, connection, send }: SigningContext,
    document: SigningDocument,
  ) => {
    /** The security to send for, unless nobody should sign or signing is paused. */
    const target = () => {
      if (!store.hasState(document)) return undefined
      const want = targetNow(document)
      if (!want) store.finish(document, 'cancelled')
      return want?.state === 'eligible' ? want : undefined
    }
    if (
      document.amendment &&
      store.hasCancellingAmendment(document.lineage, document.securityId)
    )
      return
    if (!target()) return
    const templateId = templateIdIn(connection, document.template)
    if (templateId === undefined)
      throw new SigningError(
        'The template is from a service no longer connected',
      )
    const template = await signing.template(templateId)
    // Anything may have changed while the service answered.
    const want = target()
    if (!want) return
    const { pkg, issuance, amendment } = want
    const reading = readTemplate(
      template,
      issuanceKind(issuance),
      document.amendment,
    )
    if ('problem' in reading) throw new SigningError(reading.problem)
    const { holderSigner, others, fields } = reading
    if (amendment?.countersigned && !others.length)
      throw new SigningError(
        'Someone besides the holder signed the agreement. Add a signer for the company to the template.',
      )
    const contents = agreementContents(
      pkg,
      issuance,
      [...new Set(Object.values(fields))],
      amendment,
    )
    if ('problem' in contents) throw new SigningError(contents.problem)
    await send(
      {
        template,
        reference: issuance.custom_id,
        signers: [{ id: holderSigner, ...contents.holder }, ...others],
        values: Object.fromEntries(
          Object.entries(fields).map(([id, name]) => [
            id,
            contents.values[name]!,
          ]),
        ),
      },
      ({ id, links }) =>
        store.sent(document.id, id, contents, [
          { name: 'Holder', url: links[holderSigner]!, holder: true },
          ...others.map(({ id, name }) => ({
            name,
            url: links[id]!,
            holder: false,
          })),
        ]),
    )
  }

  const reconcile = (document: SigningDocument) => {
    if (!store.hasState(document)) return undefined
    const { lineage, securityId, template, amendment } = document
    const want = targetNow(document)
    if (want?.state === 'eligible' && want.accurate) return want
    transact(() => {
      store.withdraw(lineage, securityId)
      if (want) store.request(lineage, securityId, template, amendment)
    })
    return undefined
  }

  const attachmentTarget = (document: SigningDocument) => {
    if (document.state !== 'cancelling') return reconcile(document)
    if (!store.hasState(document)) return undefined
    const ledger = latest()
    if (!ledger || ledger.lineage !== document.lineage) return undefined
    const issuance = issuanceOf(ledger.package, document.securityId)
    return issuance && { pkg: ledger.package, issuance }
  }

  const recordSigned = async (
    signing: SigningService,
    document: SigningDocument,
    signedOn: string,
  ): Promise<boolean> => {
    if (!attachmentTarget(document)) return false
    const files = await signing.signed(document.documentId!)
    const want = attachmentTarget(document)
    if (!want) return false
    const problem = accept(
      document,
      want.pkg,
      want.issuance,
      files,
      signedOn || today(),
    )
    if (problem) throw new SigningError(problem)
    return true
  }

  const cancel = async (signing: SigningService, document: SigningDocument) => {
    if (!store.hasState(document)) return
    const status = await signing.cancel(document.documentId!)
    if (
      status.state === 'signed' &&
      document.amendment &&
      (await recordSigned(signing, document, status.on))
    )
      return
    store.finish(
      document,
      'cancelled',
      status.state === 'signed'
        ? 'An earlier agreement was signed before it could be stopped. It wasn’t recorded.'
        : null,
    )
  }

  const check = async (signing: SigningService, document: SigningDocument) => {
    if (!reconcile(document)) return
    const status = await signing.status(document.documentId!)
    if (status.state === 'signed') {
      await recordSigned(signing, document, status.on)
    } else if (reconcile(document)) {
      if (status.state === 'declined') store.finish(document, 'declined')
      else if (document.problem) store.setProblem(document, null)
    }
  }

  const agreementJob = (document: SigningDocument): SigningJob => ({
    key: `agreement-${document.id}`,
    state: document.state,
    problem: document.problem,
    run: context =>
      document.state === 'sending'
        ? send(context, document)
        : document.state === 'cancelling'
          ? cancel(context.signing, document)
          : check(context.signing, document),
    fail: problem => store.setProblem(document, problem),
  })

  const once = async () => {
    const connection = store.connection()
    if (!connection) return
    const signing = connect(connection)
    const context = { signing, connection, send: sendDocument(signing) }
    // What a run withdraws or replaces is new work for the same run.
    const tried = new Set<string>()
    const attempt = ({ key, state }: SigningJob) => `${key}:${state}`
    const remaining = () =>
      store.connection()?.id === connection.id
        ? [...store.unfinished().map(agreementJob), ...otherJobs()].filter(
            job => !tried.has(attempt(job)),
          )
        : []
    for (let batch = remaining(); batch.length; batch = remaining()) {
      for (const job of batch) {
        tried.add(attempt(job))
        try {
          await job.run(context)
        } catch (error) {
          job.fail(
            error instanceof SigningError
              ? error.message
              : 'Something went wrong. StartEquity will try again.',
          )
          if (!(error instanceof SigningError)) console.error(error)
        }
      }
    }
  }

  let running: Promise<void> | undefined
  let again = false
  /** Runs now, or once more after the run in progress. */
  const run = (): Promise<void> => {
    if (running) {
      again = true
      return running
    }
    running = (async () => {
      do {
        again = false
        await once()
      } while (again)
    })().finally(() => {
      running = undefined
    })
    return running
  }
  /** Includes eligible documents that have not been sent yet. */
  const openDocuments = () => {
    const target = signingTargets(latest(), today(), amendmentOf)
    return [
      ...store
        .unfinished()
        .filter(
          document =>
            document.state !== 'sending' ||
            target(document)?.state === 'eligible',
        )
        .map(agreementJob),
      ...otherJobs(),
    ]
  }
  return {
    run,
    openDocuments,
    hasUnfinished: () => store.hasUnfinished() || otherJobs().length > 0,
    isSending: () => sending,
  }
}
