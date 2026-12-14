import type { Decimal } from '@start-equity/engine'
import type {
  ConversionBasis,
  ConvertiblesIn,
} from '@start-equity/engine/round'
import { formatMoney } from '../../pipes/format-values'
import { inCurrency } from './purchasers'

export { CONVERTIBLE_TERM_LABELS as TERMS } from '@start-equity/engine'

export const CONVERTIBLES_IN: Record<ConvertiblesIn, string> = {
  PRE_MONEY: 'Pre-money: they dilute existing holders',
  POST_MONEY: 'Post-money: they dilute new investors too',
}

export const BASIS: Record<ConversionBasis, string> = {
  CAP: 'Cap',
  DISCOUNT: 'Discount',
  ROUND: 'Round price',
}

export const roundMoney = (
  currency: string,
  amount: Decimal,
  digits?: number,
) => formatMoney(inCurrency(currency, amount), digits)

export const STAKEHOLDER_TYPES: Record<'INDIVIDUAL' | 'INSTITUTION', string> = {
  INDIVIDUAL: 'A person',
  INSTITUTION: 'An institution',
}
