import { Decimal } from 'decimal.js'
import type { Numeric } from './ocf/index.ts'

export { Decimal }

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP })

export const dec = (value: Numeric | number | Decimal): Decimal =>
  new Decimal(value)

export const ZERO = new Decimal(0)

export const isUnsignedDecimal = (value: string) => /^\d+(\.\d+)?$/.test(value)

export const sum = (values: Iterable<Decimal>): Decimal => {
  let total = ZERO
  for (const value of values) total = total.plus(value)
  return total
}

/** OCF `Numeric`: a decimal string with at most ten fractional digits. */
export const numeric = (value: Decimal): Numeric =>
  value.toFixed(10).replace(/\.?0+$/, '')
