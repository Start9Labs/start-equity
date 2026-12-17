import {
  dec,
  NUMERIC_DECIMAL_PLACES,
  productOfRatios,
  splitAdjustedPrice,
  type Decimal,
} from './decimal.ts'
import {
  optionStockClass,
  snapshot,
  validateAppendedVesting,
  type Security,
  type Snapshot,
} from './ledger.ts'
import {
  isEquityCompensationExercise,
  isOption,
  type EquityCompensationIssuance,
  type IsoDate,
  type Monetary,
  type Ratio,
  type StockPlan,
  type Transaction,
} from './ocf/index.ts'
import {
  EngineError,
  issuanceOf,
  withTransactions,
  type Package,
} from './package.ts'
import { dateOf, newCertificateId, optionCount, type NewId } from './record.ts'
import { lastDayToExercise } from './windows.ts'

/** The last day to exercise, if it is strictly before the given date. */
export const pastExpiration = (
  expiration: IsoDate | null,
  date: IsoDate,
): IsoDate | undefined =>
  expiration !== null && expiration < date ? expiration : undefined

/** Refuses a deadline that newly puts a recorded exercise outside the exercise period. */
export function checkExerciseDeadline(
  pkg: Package,
  {
    security_id,
    custom_id,
  }: Pick<EquityCompensationIssuance, 'security_id' | 'custom_id'>,
  before: IsoDate | null,
  after: IsoDate | null,
): void {
  const exercise = pkg.transactions.find(
    tx =>
      isEquityCompensationExercise(tx) &&
      tx.security_id === security_id &&
      pastExpiration(after, tx.date) &&
      !pastExpiration(before, tx.date),
  )
  if (exercise) {
    throw new EngineError(
      `${custom_id} was exercised on ${exercise.date}, after the proposed deadline ${after}`,
    )
  }
}

/** The stock, share units, and strike price at which an option can be exercised. */
export interface ExerciseTerms {
  stockClassId: string
  stockPlanId?: string
  price: Monetary
  /** Shares on the exercise date for each share at issuance. */
  units: Ratio
  /** Shares exercised before vesting; absent for a vested exercise or a quote. */
  unvested?: string
}

/** A holder's intent in the terms they observed, and the company's subsequent decision. */
export interface ExerciseRequest {
  id: number
  securityId: string
  stakeholderId: string
  quantity: string
  terms: ExerciseTerms
  payment: string
  requestedBy: string | null
  requestedAt: string
  status: 'pending' | 'approved' | 'rejected'
  decidedBy: string | null
  decidedAt: string | null
  reason: string | null
  /** The ledger version created by approval. */
  packageSeq: number | null
}

/** The exact cost of exercising the quoted quantity at its strike price. */
export const exerciseCost = (quantity: string, price: Monetary): Decimal =>
  dec(quantity).mul(price.amount)

/** The terms the holder saw, including any shares exercised before vesting. */
export const exerciseTermsKey = ({
  stockClassId,
  stockPlanId,
  price,
  units,
  unvested,
}: ExerciseTerms) =>
  JSON.stringify([
    stockClassId,
    stockPlanId,
    price.amount,
    price.currency,
    units.numerator,
    units.denominator,
    ...(unvested === undefined ? [] : [unvested]),
  ])

/** The quoted terms for a specific exercise quantity. */
export function exerciseRequestTerms(
  terms: ExerciseTerms,
  quantity: Decimal,
  vested: Decimal,
): ExerciseTerms {
  const unvested = quantity.minus(vested)
  return unvested.gt(0) ? { ...terms, unvested: unvested.toFixed() } : terms
}

/** Approval cannot exercise more unvested shares than the holder requested. */
export function matchesExerciseRequest(
  { unvested, ...terms }: ExerciseTerms,
  { unvested: requested, ...original }: ExerciseTerms,
): boolean {
  return (
    exerciseTermsKey(terms) === exerciseTermsKey(original) &&
    dec(unvested ?? '0').lte(requested ?? '0')
  )
}

type AvailableExercise = {
  quantity: Decimal
  vested: Decimal
  terms: ExerciseTerms
}

/**
 * What of an option can be exercised on a date, or why none of it can. An early
 * exercisable option also offers unvested shares with a dated vesting tranche.
 */
export type Exercisable = AvailableExercise | { reason: string }

/** What can be exercised, in the snapshot's share units. */
export function exercisableAt(
  stockPlans: readonly StockPlan[],
  state: Pick<Snapshot, 'asOf' | 'stockClasses'>,
  security: Security,
): Exercisable {
  const { issuance, stockPlanId } = security
  if (!isOption(issuance)) return { reason: 'Only an option can be exercised' }
  const date = state.asOf
  let lastDay: IsoDate | null
  try {
    lastDay = lastDayToExercise(issuance, security.terminations)
  } catch (error) {
    if (error instanceof EngineError) return { reason: error.message }
    throw error
  }
  const expiration = pastExpiration(lastDay, date)
  if (expiration) return { reason: `It expired on ${expiration}` }
  if (security.outstanding.isZero()) {
    return { reason: `Nothing of it is outstanding on ${date}` }
  }
  const quantity = issuance.early_exercisable
    ? security.outstanding
    : security.vested
  if (quantity.isZero()) return { reason: `None of it is vested on ${date}` }
  const stockClassId = optionStockClass(stockPlans, security)
  if (!stockClassId) return { reason: 'It names no stock class to issue' }
  if (!state.stockClasses.has(stockClassId)) {
    return { reason: `Its stock class cannot issue shares on ${date}` }
  }
  const price = issuance.exercise_price
  if (!price) return { reason: 'It has no exercise price' }
  const strike = dec(price.amount)
  if (strike.lt(0)) return { reason: 'Its exercise price is negative' }
  const units = productOfRatios(security.splits.map(({ ratio }) => ratio))
  const adjusted = splitAdjustedPrice(price.amount, units)
  if (!adjusted || adjusted.decimalPlaces() > NUMERIC_DECIMAL_PLACES) {
    return {
      reason: 'The split-adjusted exercise price is not an exact OCF amount',
    }
  }
  return {
    quantity,
    vested: security.vested,
    terms: {
      stockClassId,
      ...(stockPlanId && { stockPlanId }),
      price: { amount: adjusted.toFixed(), currency: price.currency },
      units,
    },
  }
}

function exerciseQuote(
  pkg: Package,
  securityId: string,
  date: IsoDate,
): { reason: string } | { available: AvailableExercise; security: Security } {
  const issuance = issuanceOf(pkg, securityId)
  if (!isOption(issuance)) return { reason: 'Only an option can be exercised' }
  if (date < issuance.date) {
    return { reason: `It was granted on ${issuance.date}` }
  }
  const state = snapshot(pkg, date)
  const security = state.securities.get(securityId)!
  const available = exercisableAt(pkg.stockPlans, state, security)
  return 'reason' in available ? available : { available, security }
}

/** The exercisable shares of an option up to and including expiration. */
export function exercisable(
  pkg: Package,
  securityId: string,
  date: IsoDate,
): Exercisable {
  const quote = exerciseQuote(pkg, securityId, date)
  return 'reason' in quote ? quote : quote.available
}

/** The requested amount, as an OCF quantity within what can be exercised. */
export function exerciseQuantity(
  available: Decimal,
  value: string,
  date: IsoDate,
  label = 'Options',
): string {
  const quantity = optionCount(value, label)
  if (quantity.gt(available)) {
    throw new EngineError(
      `Only ${available.toFixed()} can be exercised on ${date}`,
    )
  }
  return quantity.toFixed()
}

export interface ExerciseInput {
  date: string
  quantity: string
  customId: string
  consideration: string
}

/**
 * The ledger entries and terms of an option exercise on its transaction date. On an
 * early exercisable grant the stock carries no schedule of its own: the grant's
 * schedule decides which exercised shares the company may still repurchase.
 */
export function exercise(
  pkg: Package,
  securityId: string,
  input: ExerciseInput,
  newId: NewId,
) {
  const date = dateOf(input.date)
  const quote = exerciseQuote(pkg, securityId, date)
  if ('reason' in quote) throw new EngineError(quote.reason)
  const { available, security } = quote
  const quantity = exerciseQuantity(
    available.quantity,
    input.quantity,
    date,
    'Shares',
  )
  const terms = exerciseRequestTerms(
    available.terms,
    dec(quantity),
    available.vested,
  )
  const { stakeholderId, customId } = security
  const consideration = input.consideration.trim()
  const resulting = newId()
  const transactions: Transaction[] = [
    {
      id: newId(),
      object_type: 'TX_STOCK_ISSUANCE',
      security_id: resulting,
      custom_id: newCertificateId(pkg, input.customId),
      date,
      stakeholder_id: stakeholderId,
      stock_class_id: terms.stockClassId,
      ...(terms.stockPlanId && { stock_plan_id: terms.stockPlanId }),
      quantity,
      share_price: terms.price,
      security_law_exemptions: [],
      stock_legend_ids: [],
    },
    {
      id: newId(),
      object_type: 'TX_EQUITY_COMPENSATION_EXERCISE',
      security_id: securityId,
      date,
      quantity,
      resulting_security_ids: [resulting],
      ...(consideration && { consideration_text: consideration }),
    },
  ]
  validateAppendedVesting(
    pkg,
    withTransactions(pkg, transactions),
    transactions,
  )
  return {
    transactions,
    terms,
    stakeholderId,
    label: customId,
  }
}
