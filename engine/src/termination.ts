import {
  addDays,
  addPeriod,
  earliest,
  isIsoDate,
  isPeriodType,
  isWholePeriod,
} from './dates.ts'
import { pastExpiration } from './exercise.ts'
import {
  returnsToPoolByDefault,
  snapshot,
  validateAppendedVesting,
  validateLedger,
  validateShareChange,
  type Security,
} from './ledger.ts'
import { modifyIssuance, type FieldChange } from './modify.ts'
import { saveObject } from './objects.ts'
import {
  isEquityCompensationExercise,
  isOption,
  terminationReason,
  type IsoDate,
  type StakeholderRelationshipType,
  type TerminationWindow,
  type Transaction,
} from './ocf/index.ts'
import { EngineError, withTransactions, type Package } from './package.ts'
import { cancellation, dateOf, type NewId } from './record.ts'

type TerminationWindowType = TerminationWindow['reason']

export const TERMINATION_TYPES: Record<TerminationWindowType, string> = {
  VOLUNTARY_OTHER: 'Voluntary',
  VOLUNTARY_GOOD_CAUSE: 'Voluntary, for good reason',
  VOLUNTARY_RETIREMENT: 'Retirement',
  INVOLUNTARY_OTHER: 'Involuntary',
  INVOLUNTARY_DEATH: 'Death',
  INVOLUNTARY_DISABILITY: 'Disability',
  INVOLUNTARY_WITH_CAUSE: 'For cause',
}

export const isTerminationType = (
  value: unknown,
): value is TerminationWindowType =>
  typeof value === 'string' && Object.hasOwn(TERMINATION_TYPES, value)

const WINDOW_PERIOD = 'Exercise within must be a whole number'

/** A window's problem, naming its termination type. */
export const windowProblemText = (
  reason: TerminationWindowType,
  problem: string,
) => `${TERMINATION_TYPES[reason]}: ${problem}`

/** Why one exercise window's period is refused. */
export const windowPeriodProblem = ({
  period,
  period_type,
}: TerminationWindow): string | undefined =>
  isWholePeriod(period) && isPeriodType(period_type) ? undefined : WINDOW_PERIOD

/** The first invalid exercise window in a draft or plan default, if any. */
export function windowsProblem(windows: unknown): string | undefined {
  if (!Array.isArray(windows)) return 'Expected exercise windows'
  const reasons = new Set<TerminationWindowType>()
  for (const window of windows) {
    const { reason, period, period_type, ...extra } = (window ?? {}) as Record<
      string,
      unknown
    >
    if (!isTerminationType(reason)) return 'Invalid termination type'
    if (reasons.has(reason))
      return `Two windows for ${TERMINATION_TYPES[reason]}`
    reasons.add(reason)
    const problem = Object.keys(extra).length
      ? WINDOW_PERIOD
      : windowPeriodProblem(window as TerminationWindow)
    if (problem !== undefined) return windowProblemText(reason, problem)
  }
  return undefined
}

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
  | { kind: 'window'; change: FieldChange }
  | { kind: 'no-window' }
)

export interface Termination {
  package: Package
  transactions: Transaction[]
  effects: TerminationEffect[]
  relationship?: FieldChange
}

const returnsOnCancellation = (pkg: Package, { stockPlanId }: Security) =>
  pkg.stockPlans.some(p => p.id === stockPlanId && returnsToPoolByDefault(p))

function windowEnd(
  customId: string,
  date: IsoDate,
  { period, period_type }: TerminationWindow,
): IsoDate {
  if (!isWholePeriod(period)) {
    throw new EngineError(`${customId} has an invalid exercise window`)
  }
  const end = addPeriod(date, period, period_type)
  if (!isIsoDate(end)) {
    throw new EngineError(
      `${customId} has an exercise window outside the calendar`,
    )
  }
  return end
}

function applyExerciseWindow(
  pkg: Package,
  sec: Security,
  date: IsoDate,
  type: TerminationWindowType,
): { package: Package; effect: TerminationEffect } | undefined {
  const { issuance, vested, customId, id: securityId } = sec
  if (vested.isZero() || !isOption(issuance)) return undefined
  const ends = new Set(
    issuance.termination_exercise_windows
      .filter(w => w.reason === type)
      .map(w => windowEnd(customId, date, w)),
  )
  const [end] = ends
  if (end === undefined) {
    return { package: pkg, effect: { kind: 'no-window', customId, securityId } }
  }
  if (ends.size > 1) {
    throw new EngineError(
      `${customId} has conflicting exercise windows for this termination type`,
    )
  }
  const before = issuance.expiration_date
  const after = before ? earliest(before, end) : end
  if (after === before) return undefined
  const conflictingExercise = pkg.transactions.find(
    tx =>
      isEquityCompensationExercise(tx) &&
      tx.security_id === securityId &&
      pastExpiration(after, tx.date) &&
      !pastExpiration(before, tx.date),
  )
  if (conflictingExercise) {
    throw new EngineError(
      `${customId} was exercised on ${conflictingExercise.date}, after the proposed deadline ${after}`,
    )
  }
  const modified = modifyIssuance(pkg, securityId, { expiration_date: after })
  return {
    package: modified.package,
    effect: {
      kind: 'window',
      customId,
      securityId,
      change: modified.changes[0]!,
    },
  }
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
    pkg.transactions.some(
      tx =>
        tx.object_type === 'CE_STAKEHOLDER_STATUS' &&
        tx.stakeholder_id === stakeholderId &&
        tx.date === date &&
        terminationReason(tx.new_status),
    )
  ) {
    throw new EngineError(
      `${stakeholder.name.legal_name} was terminated on ${date}`,
    )
  }
  const effects: TerminationEffect[] = []
  const transactions: Transaction[] = [
    {
      id: newId(),
      object_type: 'CE_STAKEHOLDER_STATUS',
      date,
      stakeholder_id: stakeholderId,
      new_status: `TERMINATION_${input.type}`,
    },
  ]
  let next = pkg
  const label = TERMINATION_TYPES[input.type]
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
      transactions.push(
        ...cancellation(
          pkg,
          securityId,
          {
            date,
            quantity,
            reason: `Unvested at termination (${label.toLowerCase()})`,
            returnToPool: returnsOnCancellation(pkg, sec),
          },
          newId,
        ),
      )
      effects.push({ kind: 'cancel', securityId, customId, quantity })
    }
    const window = applyExerciseWindow(next, sec, date, input.type)
    if (window) {
      next = window.package
      effects.push(window.effect)
    }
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
  const candidate = withTransactions(next, transactions)
  validateAppendedVesting(pkg, candidate, transactions)
  return { package: candidate, transactions, effects, relationship }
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
    const expiration = pastExpiration(sec.issuance.expiration_date, today)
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
