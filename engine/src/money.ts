import { NUMERIC_DECIMAL_PLACES } from './decimal.ts'
import type { Monetary } from './ocf/index.ts'

// TypeScript's signature omits ECMA-402's exact decimal-string overload.
export const formatExact = (
  formatter: Intl.NumberFormat,
  value: string,
): string => (formatter.format as unknown as (exact: string) => string)(value)

/** An amount in its currency's symbol and grouping, up to ten decimals, e.g. "$0.385". */
export const formatMoney = (
  value: Monetary | undefined,
  maximumFractionDigits = NUMERIC_DECIMAL_PLACES,
): string =>
  value
    ? formatExact(
        new Intl.NumberFormat('en-US', {
          style: 'currency',
          currency: value.currency,
          maximumFractionDigits,
        }),
        value.amount,
      )
    : ''
