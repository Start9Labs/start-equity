import type {
  ConversionBasis,
  ConvertiblesIn,
  ConvertibleTerms,
  Decimal,
} from '@start-equity/engine'
import { formatMoney } from '../../pipes/format-values'
import { inCurrency } from './purchasers'

export const TERMS: Record<ConvertibleTerms, string> = {
  POST_MONEY_SAFE: 'Post-money SAFE',
  PRE_MONEY_SAFE: 'Pre-money SAFE',
  NOTE: 'Convertible note',
}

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
