import { addDays } from './dates.ts'
import {
  Decimal,
  NUMERIC_DECIMAL_PLACES,
  productOfRatios,
  splitAdjustedPrice,
  ZERO,
} from './decimal.ts'
import type { Security } from './ledger.ts'
import {
  isSecurityTransaction,
  type IsoDate,
  type Monetary,
  type StockIssuance,
} from './ocf/index.ts'
import type { Package } from './package.ts'

type Problem = { problem: string }
type Vestings = NonNullable<StockIssuance['vestings']>

export type VestedRepurchaseBalance = Pick<
  StockIssuance,
  'quantity' | 'share_price'
> & { vestings: Vestings }

const exactInOcf = (amount: Decimal) =>
  amount.decimalPlaces() <= NUMERIC_DECIMAL_PLACES

function balanceVestings(
  security: Security,
  removed: Decimal,
  date: IsoDate,
): Vestings | Problem {
  const next = addDays(date, 1)
  const tranches = new Map<IsoDate, Decimal>()
  let left = security.unvested
  for (const tranche of security.schedule.toReversed()) {
    if (left.isZero()) break
    if (tranche.quantity.isZero()) continue
    const taken = Decimal.min(tranche.quantity, left)
    const when = tranche.date > next ? tranche.date : next
    tranches.set(when, (tranches.get(when) ?? ZERO).plus(taken))
    left = left.minus(taken)
  }
  const vested = security.vested.minus(removed)
  const entries = [...tranches].reverse()
  if (vested.gt(0)) entries.unshift([date, vested])
  if (left.gt(0)) {
    return {
      problem: `${security.customId}'s unvested shares aren't on its schedule`,
    }
  }
  if (entries.some(([, shares]) => !exactInOcf(shares))) {
    return { problem: 'The balance vesting amounts are not exact in OCF' }
  }
  const [first, ...rest] = entries.map(([when, shares]) => ({
    date: when,
    amount: shares.toFixed(),
  }))
  return [first!, ...rest]
}

/** Quotes the balance if replacing the source leaves no later entries behind. */
export function vestedRepurchaseBalance(
  pkg: Package,
  security: Security,
  sharePrice: Monetary,
  removed: Decimal,
  date: IsoDate,
): VestedRepurchaseBalance | Problem {
  const later = pkg.transactions.find(
    tx =>
      tx.date > date &&
      isSecurityTransaction(tx) &&
      tx.security_id === security.id &&
      tx.object_type !== 'TX_STOCK_PLAN_RETURN_TO_POOL',
  )
  if (later) {
    return {
      problem: `${security.customId} has a later entry on ${later.date}`,
    }
  }
  return calculateVestedBalance(security, sharePrice, removed, date)
}

/** The balance in the source's units immediately before the repurchase. */
export function calculateVestedBalance(
  security: Security,
  sharePrice: Monetary,
  removed: Decimal,
  date: IsoDate,
): VestedRepurchaseBalance | Problem {
  if (security.vestsWith) {
    return {
      problem: 'Its grant vests it, so repurchase its unvested shares first',
    }
  }
  if (removed.gt(security.vested)) {
    return {
      problem: `Only ${security.vested.toFixed()} vested shares are outstanding`,
    }
  }
  if (!removed.gt(0) || security.unvested.isZero()) {
    return {
      problem:
        'A balance requires a vested removal from partially vested stock',
    }
  }
  const quantity = security.outstanding.minus(removed)
  if (!exactInOcf(removed) || !exactInOcf(quantity)) {
    return { problem: 'The repurchase or balance quantity is not exact in OCF' }
  }
  const units = productOfRatios(security.splits.map(split => split.ratio))
  const amount = splitAdjustedPrice(sharePrice.amount, units)
  if (!amount || !exactInOcf(amount)) {
    return {
      problem: 'The balance purchase price per share is not exact in OCF',
    }
  }
  const vestings = balanceVestings(security, removed, date)
  return 'problem' in vestings
    ? vestings
    : {
        quantity: quantity.toFixed(),
        share_price: { ...sharePrice, amount: amount.toFixed() },
        vestings,
      }
}
