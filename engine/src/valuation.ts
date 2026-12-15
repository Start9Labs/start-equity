import { dec } from './decimal.ts'
import type { IsoDate, StockClassSplit, Valuation } from './ocf/index.ts'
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
