import {
  dec,
  type Decimal,
  type Monetary,
  type Numeric,
} from '@start-equity/engine'

const grouped = new Intl.NumberFormat('en-US', { maximumFractionDigits: 10 })

// TypeScript's signature omits ECMA-402's exact decimal-string overload.
const formatExact = (formatter: Intl.NumberFormat, value: string): string =>
  (formatter.format as unknown as (exact: string) => string)(value)

/** A share count or amount with thousands separators, up to ten decimals. */
export const formatQuantity = (
  value: Decimal | Numeric | undefined,
  zero = '0',
): string => {
  if (value === undefined) return ''
  const exact = dec(value)
  return exact.isZero() ? zero : formatExact(grouped, exact.toFixed(10))
}

/** A fraction as a percentage with two decimals. */
export const formatOwnership = (value: Decimal | undefined): string =>
  value ? `${value.mul(100).toFixed(2)}%` : ''

export const formatMoney = (value: Monetary | undefined): string =>
  value
    ? formatExact(
        new Intl.NumberFormat('en-US', {
          style: 'currency',
          currency: value.currency,
          maximumFractionDigits: 10,
        }),
        value.amount,
      )
    : ''
