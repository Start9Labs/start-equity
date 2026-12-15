import { addPeriod } from './dates.ts'
import {
  dec,
  NUMERIC_DECIMAL_PLACES,
  productOfRatios,
  splitAdjustedPrice,
} from './decimal.ts'
import type { Security, Snapshot } from './ledger.ts'
import {
  terminationReason,
  type IsoDate,
  type Monetary,
  type Ratio,
  type StockIssuance,
  type TerminationWindow,
} from './ocf/index.ts'
import type { Package } from './package.ts'
import { vestedRepurchaseBalance } from './stock-balance.ts'
import { splitsSinceValuation, valuationAt } from './valuation.ts'

export type PeriodType = TerminationWindow['period_type']

/** How the company pays for the shares it takes back: nothing when forfeited. */
export type RepurchasePrice =
  'COST' | 'LOWER_OF_COST_AND_FMV' | 'FMV' | 'FORFEIT'

export const REPURCHASE_PRICES: Record<
  'unvested' | 'vested',
  readonly RepurchasePrice[]
> = {
  unvested: ['COST', 'LOWER_OF_COST_AND_FMV', 'FORFEIT'],
  vested: ['FMV'],
}

/** A right the company holds from a holder's termination, for a period after it. */
export interface RepurchaseRight {
  price: RepurchasePrice
  period: number
  period_type: PeriodType
}

/** The company's rights over shares a departing holder keeps; null where it has none. */
export interface RepurchaseTerms {
  unvested: RepurchaseRight | null
  vested: RepurchaseRight | null
}

/** Terms by plan, and the certificates that set their own. */
export interface RepurchaseTermsBook {
  plans: Record<string, RepurchaseTerms>
  securities: Record<string, RepurchaseTerms>
}

export const EMPTY_TERMS_BOOK: RepurchaseTermsBook = {
  plans: {},
  securities: {},
}

export type RepurchaseTermsSubject = 'plan' | 'security'

/** The terms recorded directly against this ID, without inheritance. */
export function recordedRepurchaseTerms(
  book: RepurchaseTermsBook,
  subject: RepurchaseTermsSubject,
  id: string,
): RepurchaseTerms | undefined {
  const entries = subject === 'plan' ? book.plans : book.securities
  return Object.hasOwn(entries, id) ? entries[id] : undefined
}

const MAX_PERIOD: Record<PeriodType, number> = {
  DAYS: 36525,
  MONTHS: 1200,
  YEARS: 100,
}
const PERIOD_TYPES = Object.keys(MAX_PERIOD) as PeriodType[]

function rightProblem(
  value: unknown,
  shares: 'unvested' | 'vested',
): string | undefined {
  if (value === null) return undefined
  if (!value || typeof value !== 'object') return `Invalid ${shares} right`
  const { price, period, period_type } = value as Record<string, unknown>
  if (!REPURCHASE_PRICES[shares].includes(price as RepurchasePrice)) {
    return `Invalid price for ${shares} shares`
  }
  if (!PERIOD_TYPES.includes(period_type as PeriodType)) {
    return `Invalid period for ${shares} shares`
  }
  if (
    !Number.isSafeInteger(period) ||
    (period as number) < 0 ||
    (period as number) > MAX_PERIOD[period_type as PeriodType]
  ) {
    return `The ${shares} right needs a whole number of periods, at most 100 years`
  }
  return Object.keys(value).length === 3
    ? undefined
    : `Unexpected fields in the ${shares} right`
}

/** Why the value isn't repurchase terms, or undefined when it is. */
export function repurchaseTermsProblem(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return 'Expected repurchase terms'
  const { unvested, vested, ...rest } = value as Record<string, unknown>
  if (Object.keys(rest).length) return 'Unexpected fields in repurchase terms'
  if (unvested === undefined || vested === undefined) {
    return 'Repurchase terms name both unvested and vested shares'
  }
  return rightProblem(unvested, 'unvested') ?? rightProblem(vested, 'vested')
}

export const REPURCHASE_PRICE_LABELS: Record<RepurchasePrice, string> = {
  COST: 'at cost',
  LOWER_OF_COST_AND_FMV: 'at the lower of cost and fair market value',
  FMV: 'at fair market value',
  FORFEIT: 'forfeited',
}

const PERIOD_LABELS: Record<PeriodType, [string, string]> = {
  DAYS: ['day', 'days'],
  MONTHS: ['month', 'months'],
  YEARS: ['year', 'years'],
}

export const describePeriod = (period: number, type: PeriodType) =>
  `${period} ${PERIOD_LABELS[type][period === 1 ? 0 : 1]}`

/** The terms in one sentence, for the change log and summaries. */
export function describeRepurchaseTerms({
  unvested,
  vested,
}: RepurchaseTerms): string {
  const part = (shares: string, right: RepurchaseRight | null) =>
    !right
      ? `${shares}: no right`
      : `${shares} ${REPURCHASE_PRICE_LABELS[right.price]}, within ${describePeriod(right.period, right.period_type)}`
  return `${part('Unvested', unvested)}; ${part('vested', vested)}`
}

interface BoundTerms {
  terms: RepurchaseTerms
  source: RepurchaseTermsSubject
  id: string
}

function certificateOrigin({ securities }: Snapshot, sec: Security) {
  const sources: string[] = []
  let exerciseDate: IsoDate | undefined
  let original = sec
  while (original.outputOf?.continuation) {
    const parent = original.outputOf.continuation
    exerciseDate ??= parent.exerciseDate
    original = securities.get(parent.securityId)!
    sources.push(original.id)
  }
  return { sources, issued: original.date, exerciseDate }
}

function inheritedTerms(
  book: RepurchaseTermsBook,
  { stockPlanId }: Security,
  sources: readonly string[],
): BoundTerms | undefined {
  for (const id of sources) {
    const terms = recordedRepurchaseTerms(book, 'security', id)
    if (terms) return { terms, source: 'security', id }
  }
  if (!stockPlanId) return undefined
  const terms = recordedRepurchaseTerms(book, 'plan', stockPlanId)
  return terms && { terms, source: 'plan', id: stockPlanId }
}

/** The certificate's own terms and what it inherits from its source or plan. */
export function certificateRepurchaseTerms(
  book: RepurchaseTermsBook,
  state: Snapshot,
  sec: Security,
) {
  const origin = certificateOrigin(state, sec)
  const terms = recordedRepurchaseTerms(book, 'security', sec.id)
  const own: BoundTerms | undefined = terms && {
    terms,
    source: 'security',
    id: sec.id,
  }
  const inherited = inheritedTerms(book, sec, origin.sources)
  return { effective: own ?? inherited, own, inherited, ...origin }
}

/** One open right over one certificate's shares. */
export type OpenRepurchaseRight = RightQuote & {
  securityId: string
  customId: string
  stakeholderId: string
  /** The date in whose share units this right is quoted. */
  asOf: IsoDate
  terminated: IsoDate
  shares: 'unvested' | 'vested'
  quantity: string
  /** Why this tranche cannot be recorded at the quoted date, apart from price. */
  recordProblem?: string
  /** The last day the company can act. */
  deadline: IsoDate
  source: RepurchaseTermsSubject
}

type PaidPrice = Exclude<RepurchasePrice, 'FORFEIT'>
type RightQuote =
  | { price: 'FORFEIT'; pricePerShare?: never; problem?: never }
  | { price: PaidPrice; pricePerShare: Monetary; problem?: never }
  | { price: PaidPrice; problem: string; pricePerShare?: never }

type Rate = { price: Monetary; units: Ratio }
type RateResult = Rate | { problem: string }

function costPerShare(
  issuance: StockIssuance,
  splits: Security['splits'],
): RateResult {
  if (dec(issuance.share_price.amount).lt(0)) {
    return { problem: 'The purchase price is negative' }
  }
  return {
    price: issuance.share_price,
    units: productOfRatios(splits.map(split => split.ratio)),
  }
}

function fairMarketValue(
  pkg: Package,
  stockClassId: string,
  terminated: IsoDate,
  asOf: IsoDate,
): RateResult {
  const found = valuationAt(pkg, stockClassId, terminated)
  if ('problem' in found) {
    const reason =
      found.problem === 'missing' ? 'No valuation' : 'Conflicting valuations'
    return { problem: `${reason} of the class on ${terminated}` }
  }
  const { valuation } = found
  const splits = splitsSinceValuation(pkg, valuation, asOf)
  if (!splits) {
    return {
      problem: 'The valuation and a split share a date without recorded units',
    }
  }
  if (dec(valuation.price_per_share.amount).lt(0)) {
    return { problem: 'The valuation is negative' }
  }
  return {
    price: valuation.price_per_share,
    units: productOfRatios(splits.map(split => split.split_ratio)),
  }
}

function lowerRate(a: RateResult, b: RateResult): RateResult {
  if ('problem' in a) return a
  if ('problem' in b) return b
  if (a.price.currency !== b.price.currency) {
    return { problem: 'The purchase price and valuation differ in currency' }
  }
  const crossPrice = (rate: Rate, other: Rate) =>
    dec(rate.price.amount)
      .mul(rate.units.denominator)
      .mul(other.units.numerator)
  return crossPrice(a, b).lte(crossPrice(b, a)) ? a : b
}

function priceFor(
  pkg: Package,
  issuance: StockIssuance,
  splits: Security['splits'],
  price: RepurchasePrice,
  terminated: IsoDate,
  asOf: IsoDate,
): RightQuote {
  if (price === 'FORFEIT') return { price }
  const cost = () => costPerShare(issuance, splits)
  const fmv = () =>
    fairMarketValue(pkg, issuance.stock_class_id, terminated, asOf)
  const rate =
    price === 'COST'
      ? cost()
      : price === 'FMV'
        ? fmv()
        : lowerRate(cost(), fmv())
  if ('problem' in rate) return { price, problem: rate.problem }
  const amount = splitAdjustedPrice(rate.price.amount, rate.units)
  if (!amount || amount.decimalPlaces() > NUMERIC_DECIMAL_PLACES) {
    return {
      price,
      problem: 'The repurchase price per share isn’t exact in these units',
    }
  }
  return {
    price,
    pricePerShare: { amount: amount.toFixed(), currency: rate.price.currency },
  }
}

/**
 * The company's open rights under its current terms, over stock its departed holders kept.
 * Shares are in snapshot units and priced on the termination. A certificate falls under the
 * first termination on or after the original
 * it came from was issued; stock exercised after that termination counts from its exercise.
 */
export function repurchaseRights(
  pkg: Package,
  book: RepurchaseTermsBook,
  state: Snapshot,
  stakeholderId?: string,
): OpenRepurchaseRight[] {
  const { asOf, securities } = state
  const terminations = pkg.transactions
    .flatMap(tx =>
      tx.object_type === 'CE_STAKEHOLDER_STATUS' &&
      terminationReason(tx.new_status) &&
      tx.date <= asOf &&
      (stakeholderId === undefined || tx.stakeholder_id === stakeholderId)
        ? [{ stakeholderId: tx.stakeholder_id, date: tx.date }]
        : [],
    )
    .sort((a, b) => a.date.localeCompare(b.date))
  if (!terminations.length) return []
  const rights: OpenRepurchaseRight[] = []
  for (const sec of securities.values()) {
    const { issuance } = sec
    if (
      issuance.object_type !== 'TX_STOCK_ISSUANCE' ||
      sec.outstanding.isZero()
    ) {
      continue
    }
    const { effective, issued, exerciseDate } = certificateRepurchaseTerms(
      book,
      state,
      sec,
    )
    if (!effective) continue
    const terminated = terminations.find(
      t => t.stakeholderId === sec.stakeholderId && t.date >= issued,
    )?.date
    if (!terminated) continue
    const from =
      exerciseDate && exerciseDate > terminated ? exerciseDate : terminated
    for (const shares of ['unvested', 'vested'] as const) {
      const right = effective.terms[shares]
      const quantity = sec[shares]
      if (!right || quantity.isZero()) continue
      const deadline = addPeriod(from, right.period, right.period_type)
      if (deadline < asOf) continue
      const balance =
        shares === 'vested' && !sec.unvested.isZero()
          ? vestedRepurchaseBalance(
              pkg,
              sec,
              issuance.share_price,
              quantity,
              asOf,
            )
          : undefined
      rights.push({
        securityId: sec.id,
        customId: sec.customId,
        stakeholderId: sec.stakeholderId,
        asOf,
        terminated,
        shares,
        quantity: quantity.toFixed(),
        ...priceFor(pkg, issuance, sec.splits, right.price, terminated, asOf),
        recordProblem:
          balance && 'problem' in balance
            ? balance.problem
            : !balance && quantity.decimalPlaces() > NUMERIC_DECIMAL_PLACES
              ? 'The share quantity is not exact in OCF'
              : undefined,
        deadline,
        source: effective.source,
      })
    }
  }
  return rights
}
