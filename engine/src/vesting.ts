import { addDays, addMonths } from './dates.ts'
import { dec, Decimal, sum, ZERO } from './decimal.ts'
import {
  effectiveVestingTermsId,
  explicitVestings,
  isVestingTransaction,
  vestingCliffInstallment,
  type AllocationType,
  type IsoDate,
  type SecurityIssuance,
  type Transaction,
  type Vesting,
  type VestingCondition,
  type VestingTerms,
  type VestingTransaction,
} from './ocf/index.ts'
import { EngineError } from './package.ts'

export interface Tranche {
  date: IsoDate
  quantity: Decimal
  conditionId?: string
}

export interface VestingInput {
  quantity: Decimal
  issuanceDate: IsoDate
  terms?: VestingTerms
  /** Explicit dates and amounts on the issuance; wins over `terms`. */
  vestings?: Vesting[]
  transactions?: VestingTransaction[]
}

export function issuanceVesting(
  issuance: SecurityIssuance,
  terms: ReadonlyMap<string, VestingTerms>,
): Pick<VestingInput, 'issuanceDate' | 'terms' | 'vestings'> {
  const termsId = effectiveVestingTermsId(issuance)
  const vestingTerms = termsId ? terms.get(termsId) : undefined
  if (termsId && !vestingTerms) {
    throw new EngineError(`${issuance.id}: no vesting terms ${termsId}`)
  }
  return {
    issuanceDate: issuance.date,
    terms: vestingTerms,
    vestings: explicitVestings(issuance),
  }
}

export const vestingStartConditions = (terms: VestingTerms | undefined) =>
  terms?.vesting_conditions.filter(
    c => c.trigger.type === 'VESTING_START_DATE',
  ) ?? []

export const securityVestingTransactions = (
  transactions: readonly Transaction[],
  securityId: string,
) =>
  transactions.filter(
    (tx): tx is VestingTransaction =>
      isVestingTransaction(tx) && tx.security_id === securityId,
  )

/** The earliest recorded occurrence. Transactions belong to one security. */
export function recordedVestingDate(
  transactions: readonly VestingTransaction[],
  conditionId: string,
  type: 'TX_VESTING_START' | 'TX_VESTING_EVENT',
): IsoDate | undefined {
  let date: IsoDate | undefined
  for (const tx of transactions) {
    if (
      tx.object_type === type &&
      tx.vesting_condition_id === conditionId &&
      (date === undefined || tx.date < date)
    )
      date = tx.date
  }
  return date
}

export const vestingStartDate = (
  transactions: readonly VestingTransaction[],
  conditionId: string,
  issuanceDate: IsoDate,
) =>
  recordedVestingDate(transactions, conditionId, 'TX_VESTING_START') ??
  issuanceDate

/** The security's dated vesting tranches; untriggered conditions have none. */
export function vestingSchedule({
  quantity,
  issuanceDate,
  terms,
  vestings,
  transactions = [],
}: VestingInput): Tranche[] {
  if (!quantity.isFinite() || !quantity.gt(0)) {
    throw new EngineError('vesting quantity must be positive')
  }
  const scheduled = vestings
    ? vestings.map(v => ({ date: v.date, quantity: dec(v.amount) }))
    : terms
      ? fromTerms(quantity, issuanceDate, terms, transactions)
      : [{ date: issuanceDate, quantity }]

  for (const tranche of scheduled) {
    if (!tranche.quantity.isFinite() || tranche.quantity.isNegative()) {
      throw new EngineError('vesting tranche must not be negative')
    }
  }
  const scheduledTotal = sum(scheduled.map(t => t.quantity))
  if (scheduledTotal.gt(quantity)) {
    throw new EngineError(
      `vesting schedule totals ${scheduledTotal}, exceeding ${quantity}`,
    )
  }
  if (vestings && !scheduledTotal.eq(quantity)) {
    throw new EngineError(
      `explicit vesting schedule totals ${scheduledTotal}, expected ${quantity}`,
    )
  }

  const accelerated = transactions
    .filter(tx => tx.object_type === 'TX_VESTING_ACCELERATION')
    .map(tx => ({ date: tx.date, quantity: dec(tx.quantity) }))
  for (const tranche of accelerated) {
    if (!tranche.quantity.isFinite() || !tranche.quantity.gt(0)) {
      throw new EngineError('vesting acceleration must be positive')
    }
  }

  return capAt(quantity, sortByDate([...scheduled, ...accelerated]))
}

export const vestedAsOf = (schedule: Tranche[], asOf: IsoDate): Decimal =>
  sum(schedule.filter(t => t.date <= asOf).map(t => t.quantity))

function fromTerms(
  quantity: Decimal,
  issuanceDate: IsoDate,
  terms: VestingTerms,
  transactions: VestingTransaction[],
): Tranche[] {
  const conditions = new Map(terms.vesting_conditions.map(c => [c.id, c]))
  const triggered = new Map<string, IsoDate>()
  const occurrences: { date: IsoDate; condition: VestingCondition }[] = []

  const dateOf = (id: string, seen: string[] = []): IsoDate | undefined => {
    if (triggered.has(id)) return triggered.get(id)
    if (seen.includes(id)) {
      throw new EngineError(
        `${terms.id}: vesting conditions form a cycle at ${id}`,
      )
    }
    const condition = conditions.get(id)
    if (!condition) {
      throw new EngineError(`${terms.id}: no vesting condition ${id}`)
    }
    const dates = occurrenceDates(condition, [...seen, id])
    const last = dates.at(-1)
    if (last) triggered.set(id, last)
    for (const date of dates) occurrences.push({ date, condition })
    return last
  }

  const occurrenceDates = (
    condition: VestingCondition,
    seen: string[],
  ): IsoDate[] => {
    const { trigger } = condition
    switch (trigger.type) {
      case 'VESTING_START_DATE':
        return [vestingStartDate(transactions, condition.id, issuanceDate)]
      case 'VESTING_SCHEDULE_ABSOLUTE':
        return [trigger.date]
      case 'VESTING_EVENT': {
        const event = recordedVestingDate(
          transactions,
          condition.id,
          'TX_VESTING_EVENT',
        )
        return event ? [event] : []
      }
      case 'VESTING_SCHEDULE_RELATIVE': {
        const { period } = trigger
        if (vestingCliffInstallment(period.cliff_installment) !== undefined) {
          throw new EngineError(
            `${terms.id}: vesting condition ${condition.id} uses unsupported cliff_installment`,
          )
        }
        const base = dateOf(trigger.relative_to_condition_id, seen)
        if (!base) return []
        return Array.from({ length: period.occurrences }, (_, i) =>
          period.type === 'DAYS'
            ? addDays(base, period.length * (i + 1))
            : addMonths(base, period.length * (i + 1), period.day_of_month),
        )
      }
    }
  }

  for (const condition of terms.vesting_conditions) dateOf(condition.id)

  const ordered = sortByDate(
    occurrences.map(({ date, condition }) => ({ date, condition })),
  ).sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      Number(!!a.condition.portion?.remainder) -
        Number(!!b.condition.portion?.remainder),
  )
  let vested = ZERO
  const exact = ordered.map(({ date, condition }) => {
    const unvested = quantity.minus(vested)
    if (condition.portion?.remainder && unvested.isNegative()) {
      throw new EngineError(`${terms.id}: vesting amounts exceed ${quantity}`)
    }
    const amount = exactAmount(quantity, unvested, condition)
    vested = vested.plus(amount)
    return { date, conditionId: condition.id, quantity: amount }
  })

  return allocate(
    terms.allocation_type,
    exact.filter(t => !t.quantity.isZero()),
  )
}

/** A `remainder` portion is a fraction of what has yet to vest when it triggers. */
function exactAmount(
  quantity: Decimal,
  unvested: Decimal,
  condition: VestingCondition,
): Decimal {
  if (condition.quantity !== undefined) return dec(condition.quantity)
  const portion = condition.portion
  if (!portion) return ZERO
  return (portion.remainder ? unvested : quantity)
    .mul(portion.numerator)
    .div(portion.denominator)
}

function allocate(type: AllocationType, tranches: Tranche[]): Tranche[] {
  if (type === 'FRACTIONAL' || tranches.length === 0) return tranches
  if (type === 'CUMULATIVE_ROUNDING' || type === 'CUMULATIVE_ROUND_DOWN') {
    const round = type === 'CUMULATIVE_ROUNDING' ? 'round' : 'floor'
    let exact = ZERO
    let allocated = ZERO
    return tranches.map(t => {
      exact = exact.plus(t.quantity)
      const cumulative = exact.toDecimalPlaces(10)[round]()
      const quantity = cumulative.minus(allocated)
      allocated = cumulative
      return { ...t, quantity }
    })
  }
  const floors = tranches.map(t => ({ ...t, quantity: t.quantity.floor() }))
  const leftover = sum(tranches.map(t => t.quantity))
    .round()
    .minus(sum(floors.map(t => t.quantity)))
    .toNumber()
  const front = type.startsWith('FRONT')
  const single = type.endsWith('SINGLE_TRANCHE')
  const order = front ? floors : [...floors].reverse()
  if (single) {
    order[0]!.quantity = order[0]!.quantity.plus(leftover)
  } else {
    for (let i = 0; i < leftover; i++) {
      const t = order[i % order.length]!
      t.quantity = t.quantity.plus(1)
    }
  }
  return floors
}

/** Accelerations can push the running total past the grant; later tranches absorb the excess. */
function capAt(quantity: Decimal, tranches: Tranche[]): Tranche[] {
  let remaining = quantity
  return tranches.flatMap(t => {
    if (remaining.isZero()) return []
    const q = Decimal.min(t.quantity, remaining)
    remaining = remaining.minus(q)
    return [{ ...t, quantity: q }]
  })
}

const sortByDate = <T extends { date: IsoDate }>(items: T[]): T[] =>
  [...items].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
