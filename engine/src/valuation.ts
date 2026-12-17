import {
  dec,
  Decimal,
  NUMERIC_DECIMAL_PLACES,
  productOfRatios,
} from './decimal.ts'
import { optionStockClass, snapshot } from './ledger.ts'
import {
  isOption,
  type IsoDate,
  type Monetary,
  type Ratio,
  type StockClassSplit,
  type Valuation,
} from './ocf/index.ts'
import type { Package } from './package.ts'

/** The latest class valuation, or why its price cannot be determined. */
export function valuationAt(
  { valuations }: Pick<Package, 'valuations'>,
  classId: string | undefined,
  date: IsoDate,
): { valuation: Valuation } | { problem: 'missing' | 'conflicting' } {
  const candidates = valuations
    .filter(v => v.stock_class_id === classId && v.effective_date <= date)
    .sort((a, b) => b.effective_date.localeCompare(a.effective_date))
  const [valuation] = candidates
  if (!valuation) return { problem: 'missing' }
  const { amount, currency } = valuation.price_per_share
  if (
    candidates.some(
      v =>
        v.effective_date === valuation.effective_date &&
        (v.price_per_share.currency !== currency ||
          !dec(v.price_per_share.amount).eq(amount)),
    )
  ) {
    return { problem: 'conflicting' }
  }
  return { valuation }
}

/** Undefined if a same-day split makes the valuation's share units ambiguous. */
export function splitsSinceValuation(
  { transactions }: Pick<Package, 'transactions'>,
  { stock_class_id, effective_date }: Valuation,
  through: IsoDate,
) {
  const splits = transactions.filter(
    (tx): tx is StockClassSplit =>
      tx.object_type === 'TX_STOCK_CLASS_SPLIT' &&
      tx.stock_class_id === stock_class_id &&
      tx.date >= effective_date &&
      tx.date <= through,
  )
  return splits.some(tx => tx.date === effective_date) ? undefined : splits
}

/**
 * An exercise price against a multiple of its class's fair market value on the date, from the
 * latest valuation on or before it, both in that date's units, or why they can't be compared.
 * `priceSplits` are the splits applied to the price since it was recorded, through the date.
 */
export function priceAgainstValue(
  pkg: Package,
  stockClassId: string | undefined,
  date: IsoDate,
  price: Monetary,
  priceSplits: Ratio,
):
  | { problem: string }
  | {
      atLeast(multiple: Decimal): boolean
      /** The least price, in its recorded units, that is at least the multiple. */
      minimum(multiple: Decimal): Monetary
    } {
  const found = valuationAt(pkg, stockClassId, date)
  if ('problem' in found) {
    return {
      problem:
        found.problem === 'missing'
          ? `there is no valuation of its stock class on or before ${date}`
          : `the latest valuations of its stock class on or before ${date} conflict`,
    }
  }
  const { amount, currency } = found.valuation.price_per_share
  if (currency !== price.currency) {
    return {
      problem: 'its exercise price and the valuation differ in currency',
    }
  }
  if (dec(amount).isNegative()) return { problem: 'its valuation is negative' }
  const splits = splitsSinceValuation(pkg, found.valuation, date)
  if (!splits) {
    return { problem: 'its valuation shares its date with a split' }
  }
  const value = productOfRatios(splits.map(split => split.split_ratio))
  const offered = dec(price.amount)
    .mul(priceSplits.denominator)
    .mul(value.numerator)
  const required = (multiple: Decimal) =>
    dec(amount).mul(multiple).mul(value.denominator).mul(priceSplits.numerator)
  return {
    atLeast: multiple => offered.gte(required(multiple)),
    minimum: multiple => ({
      amount: required(multiple)
        .div(dec(value.numerator).mul(priceSplits.denominator))
        .toDecimalPlaces(NUMERIC_DECIMAL_PLACES, Decimal.ROUND_UP)
        .toFixed(),
      currency,
    }),
  }
}

/**
 * Whether an option's exercise price is below its class's fair market value on the date, from
 * the latest valuation on or before it, or why that can't be told.
 */
export function inTheMoney(
  pkg: Package,
  securityId: string,
  date: IsoDate,
): boolean | { problem: string } {
  const sec = snapshot(pkg, date).securities.get(securityId)
  if (!sec || !isOption(sec.issuance)) {
    return { problem: `it is not an option outstanding on ${date}` }
  }
  const price = sec.issuance.exercise_price
  if (!price) return { problem: 'it has no exercise price' }
  const against = priceAgainstValue(
    pkg,
    optionStockClass(pkg.stockPlans, sec),
    date,
    price,
    productOfRatios(sec.splits.map(split => split.ratio)),
  )
  return 'problem' in against ? against : !against.atLeast(dec(1))
}
