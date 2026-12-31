import { Decimal } from 'decimal.js'
import type { Numeric, Ratio } from './ocf/index.ts'

export { Decimal }

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP })

export const dec = (value: Numeric | number | Decimal): Decimal =>
  new Decimal(value)

export const ZERO = new Decimal(0)

export const isUnsignedDecimal = (value: string) => /^\d+(\.\d+)?$/.test(value)

// Dividing first can round an otherwise whole result.
export const scaleByRatio = (
  value: Decimal,
  { numerator, denominator }: Ratio,
) => value.mul(numerator).div(denominator)

/** The per-share price in split units, absent if the quotient is inexact. */
export function splitAdjustedPrice(
  price: Numeric,
  { numerator, denominator }: Ratio,
): Decimal | undefined {
  const original = dec(price).mul(denominator)
  const adjusted = original.div(numerator)
  return adjusted.mul(numerator).eq(original) ? adjusted : undefined
}

export function productOfRatios(ratios: Iterable<Ratio>): Ratio {
  let numerator = dec(1)
  let denominator = dec(1)
  for (const ratio of ratios) {
    numerator = numerator.mul(ratio.numerator)
    denominator = denominator.mul(ratio.denominator)
  }
  return { numerator: numerator.toFixed(), denominator: denominator.toFixed() }
}

export const sum = (values: Iterable<Decimal>): Decimal => {
  let total = ZERO
  for (const value of values) total = total.plus(value)
  return total
}

export const NUMERIC_DECIMAL_PLACES = 10

/** Why a value in percent cannot be stored as an OCF Percentage. */
export function percentageProblem(label: string, value: string) {
  if (!isUnsignedDecimal(value)) return `${label} must be a number`
  const percent = dec(value)
  if (percent.gt(100)) return `${label} must be at most 100%`
  const places = NUMERIC_DECIMAL_PLACES - 2
  if (percent.decimalPlaces() > places)
    return `${label} must have at most ${places} decimal places`
}

/** OCF `Numeric`: a decimal string with at most ten fractional digits. */
export const numeric = (value: Decimal): Numeric =>
  value.toFixed(NUMERIC_DECIMAL_PLACES).replace(/\.?0+$/, '')
