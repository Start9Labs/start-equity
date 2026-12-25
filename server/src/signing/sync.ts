import {
  awaitingAcceptanceIds,
  issuanceKind,
  snapshot,
  unaccepted,
  type Package,
  type SecurityIssuance,
  type SecurityKind,
} from '@start-equity/engine'
import {
  agreementFieldLabel,
  agreementFieldNamed,
  agreementValues,
} from '@start-equity/engine/agreement-fields'
import { emailAddress } from '../auth.ts'
import {
  SigningError,
  type SigningService,
  type TemplateDetails,
} from './service.ts'
import {
  templateIdIn,
  type Connection,
  type Sent,
  type SigningDocument,
  type SigningStore,
} from './store.ts'

/** How StartEquity uses a template, from what its fields and signers are called. */
export interface TemplateReading {
  holderSigner: string
  /** The template's other signers. */
  others: { id: string; name: string; email: string }[]
  /** StartEquity's field for each template field it fills, by the template field's ID. */
  fields: Record<string, string>
  /** The text fields nothing fills, which the signers do. */
  left: string[]
}

/** Reads a template for one kind of security, or says what to change in the service. */
export function readTemplate(
  { fields, signers }: TemplateDetails,
  kind: SecurityKind,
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
  const left: string[] = []
  for (const { id, name, crops } of fields) {
    const ours = agreementFieldNamed(kind, name)
    if (!ours) {
      left.push(name)
      continue
    }
    if (crops)
      return {
        problem: `${name} would cut off a long value. In Documenso, open the field’s advanced settings and set its overflow to Auto.`,
      }
    used[id] = ours
  }
  if (!Object.keys(used).length)
    return {
      problem:
        'None of the template’s text fields is named after a value, such as “Quantity”',
    }
  return { holderSigner: holder.id, others, fields: used, left }
}

/** What an agreement showing these fields says now, or why one can't be made. */
export function agreementContents(
  pkg: Package,
  issuance: SecurityIssuance,
  names: readonly string[],
): Sent | { problem: string } {
  const all = agreementValues(pkg, issuance)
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
  }
}

/** Whether a document still shows what its security says. */
function isAccurate(
  pkg: Package,
  issuance: SecurityIssuance,
  sent: Sent | null,
): boolean {
  if (!sent) return false
  const now = agreementContents(pkg, issuance, Object.keys(sent.values))
  return (
    !('problem' in now) &&
    now.stakeholderId === sent.stakeholderId &&
    now.holder.name === sent.holder.name &&
    now.holder.email === sent.holder.email &&
    Object.entries(now.values).every(
      ([name, value]) => sent.values[name] === value,
    )
  )
}

interface Ledger {
  package: Package
  lineage: number
}

const signingTargets = (ledger: Ledger | undefined, today: string) => {
  let unresolved: Map<string, SecurityIssuance> | undefined
  const waitingByDay = new Map<string, ReadonlySet<string>>()
  return (document: SigningDocument) => {
    if (!ledger || ledger.lineage !== document.lineage) return undefined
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
      accurate: isAccurate(pkg, issuance, document.sent),
    }
  }
}

/** A suspended request keeps its agreement without offering a signing link. */
export const signingView = (ledger: Ledger | undefined, today: string) => {
  const target = signingTargets(ledger, today)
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

export interface SyncOptions {
  store: SigningStore
  connect: (connection: Connection) => SigningService
  latest: () => Ledger | undefined
  today: () => string
  /** Runs the changes in one transaction. */
  transact: (change: () => void) => void
  /** Attaches the signed files and records the holder's acceptance, or says why it can't. */
  accept: (
    document: SigningDocument,
    pkg: Package,
    issuance: SecurityIssuance,
    files: { name: string; bytes: Buffer }[],
    signedOn: string,
  ) => string | undefined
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
  accept,
}: SyncOptions) {
  const targetNow = (document: SigningDocument) =>
    signingTargets(latest(), today())(document)

  const isCurrent = ({ id, lineage, securityId, state }: SigningDocument) => {
    const current = store.current(lineage, securityId)
    return current?.id === id && current.state === state
  }

  let sending = false
  const send = async (
    signing: SigningService,
    connection: Connection,
    document: SigningDocument,
  ) => {
    /** The security to send for, unless nobody should sign or signing is paused. */
    const target = () => {
      if (!isCurrent(document)) return undefined
      const want = targetNow(document)
      if (!want) store.finish(document.id, 'cancelled')
      return want?.state === 'eligible' ? want : undefined
    }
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
    const { pkg, issuance } = want
    const reading = readTemplate(template, issuanceKind(issuance))
    if ('problem' in reading) throw new SigningError(reading.problem)
    const { holderSigner, others, fields } = reading
    const contents = agreementContents(pkg, issuance, [
      ...new Set(Object.values(fields)),
    ])
    if ('problem' in contents) throw new SigningError(contents.problem)
    sending = true
    const { id, links } = await signing
      .send({
        template,
        reference: issuance.custom_id,
        signers: [{ id: holderSigner, ...contents.holder }, ...others],
        values: Object.fromEntries(
          Object.entries(fields).map(([id, name]) => [
            id,
            contents.values[name]!,
          ]),
        ),
      })
      .finally(() => (sending = false))
    store.sent(document.id, id, contents, [
      { name: 'Holder', url: links[holderSigner]!, holder: true },
      ...others.map(({ id, name }) => ({
        name,
        url: links[id]!,
        holder: false,
      })),
    ])
  }

  const cancel = async (signing: SigningService, document: SigningDocument) => {
    const { state } = await signing.cancel(document.documentId!)
    store.finish(
      document.id,
      'cancelled',
      state === 'signed'
        ? 'An earlier agreement was signed before it could be stopped. It wasn’t recorded.'
        : null,
    )
  }

  const reconcile = (document: SigningDocument) => {
    if (!isCurrent(document)) return undefined
    const { lineage, securityId, template } = document
    const want = targetNow(document)
    if (want?.state === 'eligible' && want.accurate) return want
    transact(() => {
      store.withdraw(lineage, securityId)
      if (want) store.request(lineage, securityId, template)
    })
    return undefined
  }

  const check = async (signing: SigningService, document: SigningDocument) => {
    if (!reconcile(document)) return
    const status = await signing.status(document.documentId!)
    if (!reconcile(document)) return
    if (status.state === 'declined') {
      store.finish(document.id, 'declined')
    } else if (status.state === 'signed') {
      const files = await signing.signed(document.documentId!)
      const want = reconcile(document)
      if (!want) return
      const problem = accept(
        document,
        want.pkg,
        want.issuance,
        files,
        status.on || today(),
      )
      if (problem) throw new SigningError(problem)
    } else if (document.problem) {
      store.setProblem(document, null)
    }
  }

  const once = async () => {
    const connection = store.connection()
    if (!connection) return
    const signing = connect(connection)
    // What a run withdraws or replaces is new work for the same run.
    const tried = new Set<string>()
    const key = ({ id, state }: SigningDocument) => `${id}:${state}`
    const remaining = () =>
      store.unfinished().filter(document => !tried.has(key(document)))
    for (let batch = remaining(); batch.length; batch = remaining()) {
      for (const document of batch) {
        tried.add(key(document))
        try {
          if (document.state === 'sending')
            await send(signing, connection, document)
          else if (document.state === 'cancelling')
            await cancel(signing, document)
          else await check(signing, document)
        } catch (error) {
          store.setProblem(
            document,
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
  /** How many documents the service has, or is about to have, to sign or stop. */
  const openCount = () => {
    const target = signingTargets(latest(), today())
    return store
      .unfinished()
      .filter(
        document =>
          document.state !== 'sending' ||
          target(document)?.state === 'eligible',
      ).length
  }
  return { run, openCount, isSending: () => sending }
}
