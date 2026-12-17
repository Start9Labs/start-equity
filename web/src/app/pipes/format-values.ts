import {
  dec,
  exerciseCost,
  formatExact,
  formatMoney,
  NUMERIC_DECIMAL_PLACES,
  type Decimal,
  type Monetary,
  type Numeric,
} from '@start-equity/engine'

const grouped = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: NUMERIC_DECIMAL_PLACES,
})

/** A share count or amount with thousands separators, up to ten decimals. */
export const formatQuantity = (
  value: Decimal | Numeric | undefined,
  zero = '0',
): string => {
  if (value === undefined) return ''
  const exact = dec(value)
  return exact.isZero()
    ? zero
    : formatExact(grouped, exact.toFixed(NUMERIC_DECIMAL_PLACES))
}

export const sentence = (text: string): string =>
  text.replace(/^./, c => c.toUpperCase())

/** A class's or the company's authorized shares, or its OCF status word. */
export const formatAuthorized = (
  value: Decimal | Numeric | 'UNLIMITED' | 'NOT APPLICABLE',
): string =>
  value === 'UNLIMITED' || value === 'NOT APPLICABLE'
    ? sentence(value.toLowerCase())
    : formatQuantity(value)

/** A fraction as a percentage with two decimals. */
export const formatOwnership = (value: Decimal | undefined): string =>
  value ? `${value.mul(100).toFixed(2)}%` : ''

/** The product can have twice the precision of either OCF field. */
export const formatExerciseCost = (
  quantity: Numeric,
  price: Monetary,
): string =>
  formatMoney(
    {
      amount: exerciseCost(quantity, price).toFixed(),
      currency: price.currency,
    },
    NUMERIC_DECIMAL_PLACES * 2,
  )
