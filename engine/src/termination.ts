import { commentField } from './comment-field.ts'
import { addDays } from './dates.ts'
import { documentsFor, referenceOf } from './documents.ts'
import { checkExerciseDeadline, pastExpiration } from './exercise.ts'
import {
  returnsToPoolByDefault,
  snapshot,
  validateAppendedVesting,
  validateLedger,
  validateShareChange,
  type Security,
} from './ledger.ts'
import type { FieldChange } from './modify.ts'
import { saveObject } from './objects.ts'
import {
  isAwardCancellation,
  isIssuance,
  isOption,
  type IsoDate,
  type StakeholderRelationshipType,
  type StakeholderStatusChangeEvent,
  type TerminationWindow,
  type Transaction,
} from './ocf/index.ts'
import {
  EngineError,
  issuanceOf,
  withTransactions,
  type Package,
} from './package.ts'
import {
  cancellation,
  dateOf,
  isReversible,
  reverseRemoval,
  type NewId,
} from './record.ts'
import {
  holderTerminations,
  knownLastDay,
  lastDayToExercise,
  recordedTerminations,
  TERMINATION_TYPES,
  terminationWindowEnd,
  type HolderTermination,
} from './windows.ts'

type TerminationWindowType = TerminationWindow['reason']

const FORMER: Partial<
  Record<StakeholderRelationshipType, StakeholderRelationshipType>
> = {
  EMPLOYEE: 'EX_EMPLOYEE',
  NON_US_EMPLOYEE: 'EX_EMPLOYEE',
  EXECUTIVE: 'EX_EMPLOYEE',
  OFFICER: 'EX_EMPLOYEE',
  FOUNDER: 'EX_EMPLOYEE',
  ADVISOR: 'EX_ADVISOR',
  BOARD_MEMBER: 'EX_ADVISOR',
  CONSULTANT: 'EX_CONSULTANT',
}

/** The default relationship for a departing stakeholder. */
export const formerRelationship = (
  relationship: StakeholderRelationshipType | undefined,
): StakeholderRelationshipType | undefined =>
  relationship && (FORMER[relationship] ?? relationship)

export interface TerminationInput {
  date: string
  type: TerminationWindowType
  /** Empty keeps the current relationship. */
  relationship: string
}

/** What a termination does to one security. */
export type TerminationEffect = { securityId: string; customId: string } & (
  | { kind: 'cancel' | 'repurchase'; quantity: string }
  | { kind: 'window'; before: IsoDate | null; lastDay: IsoDate }
  | { kind: 'no-window' }
)

export interface Termination {
  package: Package
  transactions: [StakeholderStatusChangeEvent, ...Transaction[]]
  effects: TerminationEffect[]
  relationship?: FieldChange
}

const terminationLink = commentField(
  'StartEquity termination ID',
  id => id || undefined,
)

export const isTerminationLink = terminationLink.is

/** Records cancellation ownership on the status and awards from one termination append. */
export function linkTerminationBatch([
  status,
  ...effects
]: Termination['transactions']): Termination['transactions'] {
  const link = <T extends Transaction>(tx: T): T => {
    if (terminationLink.get(tx) === status.id) return tx
    const linked = { ...tx }
    terminationLink.set(linked as unknown as Record<string, unknown>, status.id)
    return linked
  }
  return [
    link(status),
    ...effects.map(tx => (isAwardCancellation(tx) ? link(tx) : tx)),
  ]
}

const returnsOnCancellation = (pkg: Package, { stockPlanId }: Security) =>
  pkg.stockPlans.some(p => p.id === stockPlanId && returnsToPoolByDefault(p))

function windowEffect(
  pkg: Package,
  sec: Security,
  termination: HolderTermination,
): TerminationEffect | undefined {
  const { issuance, vested, customId, id: securityId } = sec
  if (vested.isZero() || !isOption(issuance)) return undefined
  if (!terminationWindowEnd(issuance, termination)) {
    return { kind: 'no-window', customId, securityId }
  }
  const earlier = holderTerminations(
    pkg.transactions,
    sec.stakeholderId,
    sec.date,
  )
  const before = lastDayToExercise(issuance, earlier)
  const lastDay = lastDayToExercise(issuance, [...earlier, termination])!
  if (lastDay === before) return undefined
  checkExerciseDeadline(pkg, issuance, before, lastDay)
  return { kind: 'window', customId, securityId, before, lastDay }
}

/**
 * The effects of a termination in one package. The current relationship changes immediately;
 * future terminations are not schedulable. An automatic window cannot newly contradict a
 * recorded exercise. Every vesting stops; unvested awards are cancelled and unvested stock remains for repurchase.
 */
export function terminate(
  pkg: Package,
  stakeholderId: string,
  input: TerminationInput,
  today: IsoDate,
  newId: NewId,
): Termination {
  const date = dateOf(input.date)
  if (date > today) {
    throw new EngineError('The termination date cannot be in the future')
  }
  const stakeholder = pkg.stakeholders.find(s => s.id === stakeholderId)
  if (!stakeholder) throw new EngineError(`No stakeholder ${stakeholderId}`)
  if (
    recordedTerminations(pkg.transactions, stakeholderId).some(
      termination => termination.date === date,
    )
  ) {
    throw new EngineError(
      `${stakeholder.name.legal_name} was terminated on ${date}`,
    )
  }
  const effects: TerminationEffect[] = []
  const batch: Termination['transactions'] = [
    {
      id: newId(),
      object_type: 'CE_STAKEHOLDER_STATUS',
      date,
      stakeholder_id: stakeholderId,
      new_status: `TERMINATION_${input.type}`,
    },
  ]
  let next = pkg
  for (const sec of snapshot(pkg, date).securities.values()) {
    if (sec.stakeholderId !== stakeholderId || sec.outstanding.isZero())
      continue
    const { id: securityId, customId } = sec
    if (sec.kind === 'stock' && !sec.unvested.isZero()) {
      effects.push({
        kind: 'repurchase',
        securityId,
        customId,
        quantity: sec.unvested.toFixed(),
      })
    }
    if (sec.kind !== 'equity_compensation') continue
    if (!sec.unvested.isZero()) {
      const quantity = sec.unvested.toFixed()
      batch.push(
        ...cancellation(
          pkg,
          securityId,
          {
            date,
            quantity,
            reason: `Unvested at termination (${TERMINATION_TYPES[input.type].toLowerCase()})`,
            returnToPool: returnsOnCancellation(pkg, sec),
          },
          newId,
        ),
      )
      effects.push({ kind: 'cancel', securityId, customId, quantity })
    }
    const window = windowEffect(pkg, sec, { date, type: input.type })
    if (window) effects.push(window)
  }
  let relationship: FieldChange | undefined
  const target = input.relationship.trim()
  if (target && target !== (stakeholder.current_relationship ?? '')) {
    const saved = saveObject(next, 'stakeholder', stakeholderId, {
      current_relationship: target,
    })
    next = saved.package
    relationship = saved.changes[0]
  }
  const transactions = linkTerminationBatch(batch)
  const candidate = withTransactions(next, transactions)
  validateAppendedVesting(pkg, candidate, transactions)
  return { package: candidate, transactions, effects, relationship }
}

/**
 * Takes a termination off the ledger with the cancellations and pool returns it recorded. The
 * relationship goes back if it is still the one the termination set. The caller supplies the
 * relationship change only if no independent edit superseded it.
 */
export function reverseTermination(
  pkg: Package,
  stakeholderId: string,
  transactionId: string,
  relationship?: Pick<FieldChange, 'before' | 'after'>,
) {
  const stakeholder = pkg.stakeholders.find(s => s.id === stakeholderId)
  const recorded = recordedTerminations(pkg.transactions, stakeholderId)
  const termination = recorded.find(t => t.id === transactionId)
  if (!stakeholder || !termination) {
    throw new EngineError('No such termination of this stakeholder')
  }
  const last = recorded.at(-1)!
  if (last !== termination) {
    throw new EngineError(
      `Reverse the termination of ${last.date} first; it was recorded after this one`,
    )
  }
  const at = pkg.transactions.findIndex(tx => tx.id === transactionId)
  const status = pkg.transactions[at]!
  if (documentsFor(pkg, referenceOf(status)).length) {
    throw new EngineError('The termination has documents attached')
  }
  const removed = new Set<Transaction>([status])
  for (const id of cancellationsForReversal(pkg, status, at, stakeholderId)) {
    for (const tx of reverseRemoval(pkg, id).removed) removed.add(tx)
  }
  let next: Package = {
    ...pkg,
    transactions: pkg.transactions.filter(tx => !removed.has(tx)),
  }
  let restored: FieldChange | undefined
  if (
    relationship &&
    (stakeholder.current_relationship ?? '') === relationship.after
  ) {
    const saved = saveObject(next, 'stakeholder', stakeholderId, {
      current_relationship: relationship.before,
    })
    next = saved.package
    restored = saved.changes[0]
  }
  return {
    package: next,
    termination,
    removed: [...removed],
    relationship: restored,
  }
}

function* cancellationsForReversal(
  pkg: Package,
  status: Transaction,
  at: number,
  stakeholderId: string,
) {
  const { id, date } = status
  const linked = terminationLink.get(status) === id
  const issuances = new Map(
    pkg.transactions
      .filter(isIssuance)
      .map(tx => [tx.security_id, tx] as const),
  )
  for (const [i, tx] of pkg.transactions.entries()) {
    if (!isReversible(tx)) continue
    const issuance = issuances.get(tx.security_id)
    const award = isAwardCancellation(tx)
    if (award && terminationLink.get(tx) === id) {
      if (
        !linked ||
        tx.date !== date ||
        issuance?.stakeholder_id !== stakeholderId
      ) {
        throw new EngineError(`Inconsistent termination link on ${tx.id}`)
      }
      yield tx.id
      continue
    }
    if (tx.date < date || issuance?.stakeholder_id !== stakeholderId) continue
    if (!linked && award && tx.date === date) {
      throw new EngineError(
        `The ledger does not identify whether the cancellation of ${issuance.custom_id} on ${date} belongs to this termination`,
      )
    }
    const repurchase = tx.object_type === 'TX_STOCK_REPURCHASE'
    if (
      i > at &&
      (award || repurchase || tx.object_type === 'TX_STOCK_CANCELLATION')
    ) {
      throw new EngineError(
        `Reverse the ${repurchase ? 'repurchase' : 'cancellation'} of ${issuance.custom_id} on ${tx.date} first; it was recorded after the termination`,
      )
    }
  }
}

interface ExpiredOption {
  securityId: string
  customId: string
  expiration: IsoDate
}

/** Options past their last day to exercise that still have shares outstanding. */
export function expiredOptions(pkg: Package, today: IsoDate): ExpiredOption[] {
  return [...snapshot(pkg, today).securities.values()].flatMap(sec => {
    if (!isOption(sec.issuance) || sec.outstanding.isZero()) return []
    const lastDay = knownLastDay(sec.issuance, sec.terminations)
    const expiration = lastDay !== undefined && pastExpiration(lastDay, today)
    return expiration
      ? [{ securityId: sec.id, customId: sec.customId, expiration }]
      : []
  })
}

type OptionExpiry = ExpiredOption &
  ({ transactions: Transaction[] } | { problem: string })

/**
 * Expiries dated the day after each option's last exercise day. A grant that cannot be
 * cancelled on that date without invalidating the ledger yields a problem, not a cancellation.
 */
export function expireOptions(
  pkg: Package,
  today: IsoDate,
  newId: NewId,
): OptionExpiry[] {
  let next = pkg
  return expiredOptions(pkg, today).map(option => {
    const { securityId, expiration } = option
    const date = addDays(expiration, 1)
    try {
      const sec = snapshot(next, date).securities.get(securityId)
      if (!sec || sec.outstanding.isZero()) {
        throw new EngineError(`Nothing was outstanding on ${date}`)
      }
      const transactions = cancellation(
        next,
        securityId,
        {
          date,
          quantity: sec.outstanding.toFixed(),
          reason: 'Expired',
          returnToPool: returnsOnCancellation(next, sec),
        },
        newId,
      )
      const candidate = withTransactions(next, transactions)
      validateLedger(candidate, today)
      validateShareChange(next, candidate)
      next = candidate
      return { ...option, transactions }
    } catch (error) {
      if (!(error instanceof EngineError)) throw error
      return { ...option, problem: error.message }
    }
  })
}
