import {
  REPURCHASE_PRICE_LABELS,
  type OpenRepurchaseRight,
} from '@start-equity/engine/repurchase'
import { formatMoney, formatQuantity } from '../pipes/format'

/** One open right in a sentence, without its certificate. */
export function rightText(right: OpenRepurchaseRight): string {
  const shares = `${formatQuantity(right.quantity)} ${right.shares} shares`
  if (right.price === 'FORFEIT') {
    return `The company can take back ${shares} without payment through ${right.deadline}.`
  }
  const basis = REPURCHASE_PRICE_LABELS[right.price]
  const price = right.pricePerShare
    ? `at ${formatMoney(right.pricePerShare)} a share (${basis})`
    : basis
  const text = `The company can repurchase ${shares} ${price} through ${right.deadline}.`
  return right.problem ? `${text} No price: ${right.problem}.` : text
}
