import { commentField } from './comment-field.ts'
import { addDays, addMonths, isIsoDate } from './dates.ts'
import { dec, productOfRatios, ZERO, type Decimal } from './decimal.ts'
import { optionStockClass, snapshot, type Security } from './ledger.ts'
import type {
  EquityCompensationIssuance,
  IsoDate,
  Monetary,
  Ratio,
} from './ocf/index.ts'
import { formatMoney } from './money.ts'
import { EngineError, type Package } from './package.ts'
import { priceAgainstValue } from './valuation.ts'

const attribution = commentField(
  'Owns more than 10% of voting power through family or entities (§424(d)) since',
  date => (isIsoDate(date) ? date : undefined),
)

/** The date from which the stakeholder is recorded as a 10% owner through family or entities (R-ISO-10). */
export const attributedTenPercentOwnerSince = attribution.get

export const setAttributedTenPercentOwnerSince = attribution.set

/**
 * Whether the holder owns more than 10% of the voting power immediately before a grant on the
 * date, or undefined when the order of that day's transactions could decide it (R-ISO-10).
 */
export function tenPercentOwner(
  pkg: Package,
  stakeholderId: string,
  date: IsoDate,
): boolean | undefined {
  const stakeholder = pkg.stakeholders.find(s => s.id === stakeholderId)
  const since = stakeholder && attributedTenPercentOwnerSince(stakeholder)
  if (since && since <= date) return true
  const start = snapshot(pkg, addDays(date, -1))
  const end = snapshot(pkg, date)
  const voting = new Set(
    [...end.stockClasses].flatMap(([id, cls]) =>
      cls.votesPerShare.gt(0) ? [id] : [],
    ),
  )
  if (
    pkg.transactions.some(
      tx =>
        tx.object_type === 'TX_STOCK_CLASS_SPLIT' &&
        tx.date === date &&
        voting.has(tx.stock_class_id),
    )
  ) {
    return undefined
  }
  // Ten times the holder's votes less all votes is positive exactly when they hold more than 10%.
  let least = ZERO
  let most = ZERO
  for (const sec of end.securities.values()) {
    if (sec.kind !== 'stock' || !voting.has(sec.stockClassId!)) continue
    const opening = start.securities.get(sec.id)?.outstanding
    const [low, high] =
      opening === undefined ? [ZERO, sec.quantity] : [sec.outstanding, opening]
    const weight = end.stockClasses
      .get(sec.stockClassId!)!
      .votesPerShare.mul(sec.stakeholderId === stakeholderId ? 9 : -1)
    least = least.plus(weight.mul(weight.gt(0) ? low : high))
    most = most.plus(weight.mul(weight.gt(0) ? high : low))
  }
  return least.gt(0) ? true : most.lte(0) ? false : undefined
}

/** An option's terms as tested on a grant date. */
export interface IsoGrantTerms {
  stakeholderId: string
  date: IsoDate
  stockClassId: string | undefined
  price: Monetary | undefined
  /** Splits applied to the price since it was recorded, through the date. */
  priceSplits: Ratio
  expiration: IsoDate | null | undefined
}

/** An issued option's current terms, tested as granted on the date; the security must come from a snapshot on or after it. */
export const securityIsoTerms = (
  pkg: Package,
  sec: Security & { issuance: EquityCompensationIssuance },
  date: IsoDate,
): IsoGrantTerms => ({
  stakeholderId: sec.stakeholderId,
  date,
  stockClassId: optionStockClass(pkg.stockPlans, sec),
  price: sec.issuance.exercise_price,
  priceSplits: productOfRatios(
    sec.splits.filter(split => split.date <= date).map(split => split.ratio),
  ),
  expiration: sec.issuance.expiration_date,
})

const VALUE_RULE = 'IRC § 422(b)(4)'
const OWNER_RULE = 'IRC § 422(b)(6), (c)(5)'

type PriceRule = 'value' | 'premium'

/**
 * A grant condition an ISO fails (R-ISO-9), or why that condition can't be tested. A minimum or
 * limit with a problem is one the grant must meet because its holder may be a 10% owner.
 */
export type IsoGrantFailure = { date: IsoDate } & (
  | { rule: PriceRule | 'term'; problem: string }
  | { rule: PriceRule; minimum: Monetary; problem?: string }
  | { rule: 'term'; limit: IsoDate; problem?: string }
)

/** The input a failed or untested grant condition belongs to. */
export const isoGrantField = (failure: IsoGrantFailure) =>
  failure.rule === 'term' ? 'expiration' : 'price'

/** The ISO grant conditions the terms fail on their date (R-ISO-9, R-ISO-10). */
export function isoGrantFailures(
  pkg: Package,
  terms: IsoGrantTerms,
): IsoGrantFailure[] {
  const { date } = terms
  const against = terms.price
    ? priceAgainstValue(
        pkg,
        terms.stockClassId,
        date,
        terms.price,
        terms.priceSplits,
      )
    : { problem: 'it has no exercise price' }
  const priceFailure = (
    rule: PriceRule,
    multiple: Decimal,
  ): IsoGrantFailure | undefined =>
    'problem' in against
      ? { date, rule, problem: against.problem }
      : against.atLeast(multiple)
        ? undefined
        : { date, rule, minimum: against.minimum(multiple) }
  const basic = priceFailure('value', dec(1))
  const failures = basic ? [basic] : []
  const limit = addMonths(date, 60)
  const ownerFailures = [
    priceFailure('premium', dec('1.1')),
    !terms.expiration || terms.expiration > limit
      ? { date, rule: 'term' as const, limit }
      : undefined,
  ].filter(failure => failure !== undefined)
  if (!ownerFailures.length) return failures
  try {
    const owner = tenPercentOwner(pkg, terms.stakeholderId, date)
    if (owner === undefined) {
      const problem = `transactions on ${date} could come before or after the grant, so whether its holder owns more than 10% of the voting power is uncertain`
      return [
        ...failures,
        ...ownerFailures.map(f => ('problem' in f ? f : { ...f, problem })),
      ]
    }
    return owner ? [...failures, ...ownerFailures] : failures
  } catch (error) {
    if (!(error instanceof EngineError)) throw error
    const problem = `the holder's voting power can't be computed: ${error.message}`
    return [
      ...failures,
      ...ownerFailures.map(({ rule }) => ({ date, rule, problem })),
    ]
  }
}

const OWNER = 'a holder of more than 10% of the voting power'

/** Why a grant with these failures is not an ISO, as a clause, or nothing when none is certain. */
export function isoGrantReason(
  failures: readonly IsoGrantFailure[],
): string | undefined {
  const base = failures.find(f => f.rule === 'value')
  const value = base && 'minimum' in base ? base : undefined
  const clauses = value
    ? [
        `its exercise price is below the fair market value on ${value.date}, ${formatMoney(value.minimum)} (${VALUE_RULE})`,
      ]
    : []
  const owner = failures.flatMap(f => {
    if ('problem' in f || f.rule === 'value') return []
    if (f.rule === 'term')
      return [`it is exercisable after ${f.limit}, five years from ${f.date}`]
    return value
      ? []
      : [
          `its exercise price is below 110% of the fair market value on ${f.date}, ${formatMoney(f.minimum)}`,
        ]
  })
  if (owner.length) {
    clauses.push(
      `its holder owns more than 10% of the voting power, and ${owner.join(', and ')} (${OWNER_RULE})`,
    )
  }
  return clauses.join('; ') || undefined
}

/** The refusal shown under the failing field, which has this label. */
export function isoGrantFieldProblem(
  failure: IsoGrantFailure,
  label: string,
  instead: string,
): string {
  const owner = failure.problem
    ? `for an ISO, because ${failure.problem}`
    : `for an ISO to ${OWNER}`
  if ('limit' in failure)
    return `${label} must be on or before ${failure.limit}, five years from ${failure.date}, ${owner} (${OWNER_RULE}). ${instead}`
  if (!('minimum' in failure)) {
    const cite = failure.rule === 'value' ? VALUE_RULE : OWNER_RULE
    return `${label} must be checked against the ISO conditions, but ${failure.problem} (${cite}). ${instead}`
  }
  return failure.rule === 'value'
    ? `${label} must be at least ${formatMoney(failure.minimum)}, the fair market value on ${failure.date}, for an ISO (${VALUE_RULE}). ${instead}`
    : `${label} must be at least ${formatMoney(failure.minimum)}, 110% of the fair market value on ${failure.date}, ${owner} (${OWNER_RULE}). ${instead}`
}
