import {
  awaitingAcceptanceIds,
  issuanceOf,
  snapshot,
  type Package,
} from '@start-equity/engine'
import {
  agreementFieldLabel,
  agreementValues,
} from '@start-equity/engine/agreement-fields'
import { SigningError, type SigningService } from './service.ts'
import type { Agreement, Sent, SigningDocument, SigningStore } from './store.ts'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** What an agreement for the security says now, or why one can't be made. */
export function agreementContents(
  pkg: Package,
  securityId: string,
  agreement: Agreement,
): Sent | { problem: string } {
  const issuance = issuanceOf(pkg, securityId)
  if (!issuance) return { problem: 'The security no longer exists' }
  const all = agreementValues(pkg, issuance)
  const names = [...new Set(Object.values(agreement.fields))]
  const missing = names.filter(name => !all.has(name))
  if (missing.length)
    return {
      problem: `The agreement needs a value for: ${missing.map(agreementFieldLabel).join(', ')}`,
    }
  const name = all.get('holder_name') ?? ''
  const email = all.get('holder_email') ?? ''
  if (!EMAIL.test(email))
    return { problem: `Add an email address for ${name} to send the agreement` }
  return {
    holderSigner: agreement.holderSigner,
    holder: { name, email },
    values: Object.fromEntries(names.map(name => [name, all.get(name)!])),
  }
}

const same = (a: Sent, b: Sent) =>
  a.holder.name === b.holder.name &&
  a.holder.email === b.holder.email &&
  Object.keys({ ...a.values, ...b.values }).every(
    name => a.values[name] === b.values[name],
  )

interface Ledger {
  package: Package
  lineage: number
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
    files: { name: string; bytes: Buffer }[],
    signedOn: string,
  ) => string | undefined
}

/**
 * Brings the signing service in line with the ledger: sends what was asked for, replaces what no
 * longer says what the security does, stops what nobody should sign, and records what was signed.
 * Every step can be repeated, so a failure waits for the next run.
 */
export function signingSync({
  store,
  service,
  latest,
  today,
  transact,
  accept,
}: SyncOptions) {
  const awaiting = (ledger: Ledger | undefined, document: SigningDocument) => {
    if (!ledger || ledger.lineage !== document.lineage) return false
    const issuance = issuanceOf(ledger.package, document.securityId)
    if (!issuance) return false
    const asOf = issuance.date > today() ? issuance.date : today()
    const { securities } = snapshot(ledger.package, asOf)
    return awaitingAcceptanceIds(ledger.package, securities).has(
      document.securityId,
    )
  }

  /** What the document should say now, or undefined when nobody should sign it. */
  const wanted = (document: SigningDocument) => {
    const ledger = latest()
    if (!awaiting(ledger, document)) return undefined
    const agreement =
      document.agreementId === null
        ? undefined
        : store.agreement(document.agreementId)
    return {
      agreement,
      contents: agreement
        ? agreementContents(ledger!.package, document.securityId, agreement)
        : { problem: 'The agreement was deleted. Choose another.' },
    }
  }

  const send = async (signing: SigningService, document: SigningDocument) => {
    const want = wanted(document)
    if (!want) {
      store.finish(document.id, 'cancelled')
      return
    }
    const { agreement, contents } = want
    if (!agreement || 'problem' in contents)
      throw new SigningError(
        'problem' in contents ? contents.problem : 'The agreement was deleted',
      )
    const reference =
      issuanceOf(latest()!.package, document.securityId)?.custom_id ?? ''
    const made = await signing.send({
      templateId: agreement.templateId,
      reference,
      signers: [
        { id: agreement.holderSigner, ...contents.holder },
        ...Object.entries(agreement.signers).map(([id, signer]) => ({
          id,
          ...signer,
        })),
      ],
      values: Object.fromEntries(
        Object.entries(agreement.fields).map(([id, name]) => [
          id,
          contents.values[name]!,
        ]),
      ),
    })
    store.sent(document.id, made.id, contents, made.links)
  }

  const cancel = async (signing: SigningService, document: SigningDocument) => {
    const { state } = await signing.cancel(document.documentId!)
    store.finish(
      document.id,
      'cancelled',
      state === 'signed'
        ? 'An earlier version was signed before it could be stopped. It wasn’t recorded, because the security has changed since.'
        : null,
    )
  }

  const check = async (signing: SigningService, document: SigningDocument) => {
    const want = wanted(document)
    if (!want) {
      store.withdraw(document.lineage, document.securityId)
      return
    }
    const outdated =
      // A deleted agreement still says what the security does until its terms change.
      want.agreement !== undefined &&
      ('problem' in want.contents || !same(want.contents, document.sent!))
    if (outdated) {
      transact(() => {
        store.withdraw(document.lineage, document.securityId)
        store.request(
          document.lineage,
          document.securityId,
          document.agreementId!,
        )
      })
      return
    }
    const status = await signing.status(document.documentId!)
    if (status.state === 'declined') {
      store.finish(document.id, 'declined')
    } else if (status.state === 'signed') {
      const files = await signing.signed(document.documentId!)
      // Anything may have changed while they downloaded; the next run looks again.
      const still = wanted(document)
      if (
        !still ||
        (still.agreement &&
          ('problem' in still.contents ||
            !same(still.contents, document.sent!)))
      )
        return
      const problem = accept(document, files, status.on || today())
      if (problem) throw new SigningError(problem)
    } else if (document.problem) {
      store.setProblem(document.id, null)
    }
  }

  const once = async () => {
    const signing = service()
    // What a run withdraws or replaces is new work for the same run.
    const tried = new Set<string>()
    for (;;) {
      const document = store
        .unfinished()
        .find(d => !tried.has(`${d.id}:${d.state}`))
      if (!document) return
      tried.add(`${document.id}:${document.state}`)
      if (!signing) continue
      try {
        if (document.state === 'sending') await send(signing, document)
        else if (document.state === 'cancelling')
          await cancel(signing, document)
        else await check(signing, document)
      } catch (error) {
        store.setProblem(
          document.id,
          error instanceof SigningError
            ? error.message
            : 'Something went wrong. StartEquity will try again.',
        )
        if (!(error instanceof SigningError)) console.error(error)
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
  return { run }
}
