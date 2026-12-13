import {
  dec,
  numeric,
  NUMERIC_DECIMAL_PLACES,
  type Decimal,
} from './decimal.ts'
import {
  planStockClassIds,
  snapshot,
  validateAppendedVesting,
  type Security,
  type Snapshot,
} from './ledger.ts'
import type {
  EquityCompensationIssuance,
  IsoDate,
  Monetary,
  Ratio,
  SecurityIssuance,
  StockPlan,
  Transaction,
} from './ocf/index.ts'
import {
  EngineError,
  issuanceOf,
  withTransactions,
  type Package,
} from './package.ts'
import { dateOf, newCertificateId, positive, type NewId } from './record.ts'

const optionTypes = ['OPTION_ISO', 'OPTION_NSO', 'OPTION'] as const
const options = new Set<string>(optionTypes)

const isOption = (
  issuance: SecurityIssuance | undefined,
): issuance is EquityCompensationIssuance & {
  compensation_type: (typeof optionTypes)[number]
} =>
  (issuance?.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE' ||
    issuance?.object_type === 'TX_PLAN_SECURITY_ISSUANCE') &&
  options.has(issuance.compensation_type)

/** The stock, share units, and strike price at which an option can be exercised. */
export interface ExerciseTerms {
  stockClassId: string
  stockPlanId?: string
  price: Monetary
  /** Shares on the exercise date for each share at issuance. */
  units: Ratio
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

/** The terms the holder saw; changes to vesting alone do not change the terms. */
export const exerciseTermsKey = ({
  stockClassId,
  stockPlanId,
  price,
  units,
}: ExerciseTerms) =>
  JSON.stringify([
    stockClassId,
    stockPlanId,
    price.amount,
    price.currency,
    units.numerator,
    units.denominator,
  ])

/** What of an option can be exercised on a date, or why none of it can. */
export type Exercisable =
  { quantity: Decimal; terms: ExerciseTerms } | { reason: string }

/** An option's vested, unexercised shares, in the snapshot's share units. */
export function exercisableAt(
  stockPlans: readonly StockPlan[],
  state: Pick<Snapshot, 'asOf' | 'stockClasses'>,
  security: Security,
): Exercisable {
  const { issuance, stockPlanId } = security
  if (!isOption(issuance)) return { reason: 'Only an option can be exercised' }
  const date = state.asOf
  if (issuance.expiration_date && date > issuance.expiration_date) {
    return { reason: `It expired on ${issuance.expiration_date}` }
  }
  if (security.outstanding.isZero()) {
    return { reason: `Nothing of it is outstanding on ${date}` }
  }
  if (security.vested.isZero()) {
    return { reason: `None of it is vested on ${date}` }
  }
  const plan = stockPlans.find(p => p.id === stockPlanId)
  const planClasses = plan ? planStockClassIds(plan) : []
  const stockClassId =
    security.stockClassId ??
    (planClasses.length === 1 ? planClasses[0] : undefined)
  if (!stockClassId) return { reason: 'It names no stock class to issue' }
  if (!state.stockClasses.has(stockClassId)) {
    return { reason: `Its stock class cannot issue shares on ${date}` }
  }
  const price = issuance.exercise_price
  if (!price) return { reason: 'It has no exercise price' }
  const strike = dec(price.amount)
  if (strike.lt(0)) return { reason: 'Its exercise price is negative' }
  const units = security.splits.reduce(
    (units, { ratio }) => ({
      numerator: units.numerator.mul(ratio.numerator),
      denominator: units.denominator.mul(ratio.denominator),
    }),
    { numerator: dec(1), denominator: dec(1) },
  )
  const originalCost = strike.mul(units.denominator)
  const amount = numeric(originalCost.div(units.numerator))
  if (!dec(amount).mul(units.numerator).eq(originalCost)) {
    return {
      reason: 'The split-adjusted exercise price is not an exact OCF amount',
    }
  }
  return {
    quantity: security.vested,
    terms: {
      stockClassId,
      ...(stockPlanId && { stockPlanId }),
      price: { amount, currency: price.currency },
      units: {
        numerator: units.numerator.toFixed(),
        denominator: units.denominator.toFixed(),
      },
    },
  }
}

/** The vested, unexercised shares of an option up to and including expiration. */
export function exercisable(
  pkg: Package,
  securityId: string,
  date: IsoDate,
): Exercisable {
  const issuance = issuanceOf(pkg, securityId)
  if (!isOption(issuance)) return { reason: 'Only an option can be exercised' }
  if (date < issuance.date) {
    return { reason: `It was granted on ${issuance.date}` }
  }
  const state = snapshot(pkg, date)
  return exercisableAt(pkg.stockPlans, state, state.securities.get(securityId)!)
}

/** The requested amount, as an OCF quantity within the vested balance. */
export function exerciseQuantity(
  available: Decimal,
  value: string,
  date: IsoDate,
): string {
  const quantity = positive(value.trim(), 'Options')
  if (quantity.decimalPlaces() > NUMERIC_DECIMAL_PLACES) {
    throw new EngineError(
      `Options must have at most ${NUMERIC_DECIMAL_PLACES} decimal places`,
    )
  }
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

/** The ledger entries and terms of a vested option exercise on its transaction date. */
export function exercise(
  pkg: Package,
  securityId: string,
  input: ExerciseInput,
  newId: NewId,
) {
  const date = dateOf(input.date)
  const available = exercisable(pkg, securityId, date)
  if ('reason' in available) throw new EngineError(available.reason)
  const { terms } = available
  const quantity = exerciseQuantity(available.quantity, input.quantity, date)
  const { stakeholder_id, custom_id } = issuanceOf(pkg, securityId)!
  const consideration = input.consideration.trim()
  const resulting = newId()
  const transactions: Transaction[] = [
    {
      id: newId(),
      object_type: 'TX_STOCK_ISSUANCE',
      security_id: resulting,
      custom_id: newCertificateId(pkg, input.customId),
      date,
      stakeholder_id,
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
    stakeholderId: stakeholder_id,
    label: custom_id,
  }
}
