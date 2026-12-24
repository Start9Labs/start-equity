import {
  awaitingAcceptanceIds,
  snapshot,
  unaccepted,
  type Package,
  type SecurityIssuance,
} from '@start-equity/engine'
import {
  agreementFieldLabel,
  agreementValues,
} from '@start-equity/engine/agreement-fields'
import { emailAddress } from '../auth.ts'
import { SigningError, type SigningService } from './service.ts'
import type {
  AgreementTemplate,
  Sent,
  SigningDocument,
  SigningStore,
} from './store.ts'

/** What an agreement for the security says now, or why one can't be made. */
export function agreementContents(
  pkg: Package,
  issuance: SecurityIssuance,
  { fields }: AgreementTemplate,
): Sent | { problem: string } {
  const all = agreementValues(pkg, issuance)
  const names = [...new Set(Object.values(fields))]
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
    values: Object.fromEntries(
      Object.entries(fields).map(([id, field]) => [id, all.get(field)!]),
    ),
  }
}

const matches = (
  current: ReturnType<typeof agreementContents>,
  sent: Sent | null,
) =>
  sent !== null &&
  !('problem' in current) &&
  current.stakeholderId === sent.stakeholderId &&
  current.holder.name === sent.holder.name &&
  current.holder.email === sent.holder.email &&
  Object.entries(current.values).every(
    ([id, value]) => sent.values[id] === value,
  )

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
      contents: agreementContents(pkg, issuance, document.template),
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
      links:
        state === 'pending' && want && matches(want.contents, document.sent)
          ? document.links
          : null,
    }
  }
}

export interface SyncOptions {
  store: SigningStore
  /** The connected service, if any. */
  service: () => SigningService | undefined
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
 * Each attempt keeps its template settings and can record acceptance only while current.
 */
export function signingSync({
  store,
  service,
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

  const send = async (signing: SigningService, document: SigningDocument) => {
    if (!isCurrent(document)) return
    const want = targetNow(document)
    if (!want) {
      store.finish(document.id, 'cancelled')
      return
    }
    if (want.state === 'suspended') return
    const { contents, issuance } = want
    if ('problem' in contents) throw new SigningError(contents.problem)
    const { templateId, holderSigner, signers } = document.template
    const made = await signing.send({
      templateId,
      reference: issuance.custom_id,
      signers: [
        { id: holderSigner, ...contents.holder },
        ...Object.entries(signers).map(([id, signer]) => ({ id, ...signer })),
      ],
      values: contents.values,
    })
    store.sent(document.id, made.id, contents, made.links)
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
    if (want?.state === 'eligible' && matches(want.contents, document.sent))
      return want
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
    const signing = service()
    if (!signing) return
    // What a run withdraws or replaces is new work for the same run.
    const tried = new Set<string>()
    const key = ({ id, state }: SigningDocument) => `${id}:${state}`
    const remaining = () =>
      store.unfinished().filter(document => !tried.has(key(document)))
    for (let batch = remaining(); batch.length; batch = remaining()) {
      for (const document of batch) {
        tried.add(key(document))
        try {
          if (document.state === 'sending') await send(signing, document)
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
  /** Whether the service has, or is about to have, a document to sign or stop. */
  const hasWork = () => {
    if (running) return true
    const view = signingView(latest(), today())
    return store
      .unfinished()
      .some(document => view(document).state !== 'suspended')
  }
  return { run, hasWork }
}
