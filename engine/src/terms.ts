import type { Ratio, VestingCondition, VestingTerms } from './ocf/index.ts'
import { EngineError } from './package.ts'

/**
 * `upfront` vests on the vesting start, `cliff.portion` at the cliff, and the
 * rest in `months` equal monthly installments after the cliff (or the start).
 */
export interface MonthlySchedule {
  months: number
  upfront?: Ratio
  cliff?: { months: number; portion: Ratio }
}

const MAX_MONTHLY_VESTING_MONTHS = 1200

const fraction = (ratio: Ratio, context: string): [bigint, bigint] => {
  if (!/^\d+$/.test(ratio.numerator) || !/^[1-9]\d*$/.test(ratio.denominator)) {
    throw new EngineError(`${context}: portions must be whole-number fractions`)
  }
  return [BigInt(ratio.numerator), BigInt(ratio.denominator)]
}

const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b))

const ratio = (n: bigint, d: bigint): Ratio => {
  const g = gcd(n, d) || 1n
  return { numerator: String(n / g), denominator: String(d / g) }
}

const relative = (
  id: string,
  months: number,
  occurrences: number,
  relative_to_condition_id: string,
  portion: Ratio,
): VestingCondition => ({
  id,
  portion,
  trigger: {
    type: 'VESTING_SCHEDULE_RELATIVE',
    period: {
      length: months,
      type: 'MONTHS',
      occurrences,
      day_of_month: 'VESTING_START_DAY_OR_LAST_DAY_OF_MONTH',
    },
    relative_to_condition_id,
  },
  next_condition_ids: [],
})

/** OCF terms for at most 1,200 months including the cliff. Portions are fractions of the grant. */
export function monthlyVestingTerms(
  id: string,
  name: string,
  schedule: MonthlySchedule,
): VestingTerms {
  const { months, upfront, cliff } = schedule
  if (!Number.isSafeInteger(months) || months < 1) {
    throw new EngineError(`${name}: months must be a positive whole number`)
  }
  if (cliff && (!Number.isSafeInteger(cliff.months) || cliff.months < 1)) {
    throw new EngineError(
      `${name}: cliff months must be a positive whole number`,
    )
  }
  if (months + (cliff?.months ?? 0) > MAX_MONTHLY_VESTING_MONTHS) {
    throw new EngineError(
      `${name}: vesting must complete within ${MAX_MONTHLY_VESTING_MONTHS} months`,
    )
  }
  const [un, ud] = upfront ? fraction(upfront, name) : [0n, 1n]
  const [cn, cd] = cliff ? fraction(cliff.portion, name) : [0n, 1n]
  const restN = ud * cd - un * cd - cn * ud
  if (restN < 0n) throw new EngineError(`${name}: portions exceed the grant`)
  const restD = ud * cd * BigInt(months)
  const start: VestingCondition = {
    id: 'start',
    trigger: { type: 'VESTING_START_DATE' },
    next_condition_ids: [cliff ? 'cliff' : 'monthly'],
    ...(upfront ? { portion: ratio(un, ud) } : { quantity: '0' }),
  }
  const conditions: [VestingCondition, ...VestingCondition[]] = [start]
  if (cliff) {
    conditions.push({
      ...relative('cliff', cliff.months, 1, 'start', ratio(cn, cd)),
      next_condition_ids: ['monthly'],
    })
  }
  conditions.push(
    relative(
      'monthly',
      1,
      months,
      cliff ? 'cliff' : 'start',
      ratio(restN, restD),
    ),
  )
  const parts = [
    upfront &&
      `${upfront.numerator}/${upfront.denominator} at the vesting start`,
    cliff &&
      `${cliff.portion.numerator}/${cliff.portion.denominator} after ${cliff.months} months`,
    `the rest in ${months} equal monthly installments`,
  ].filter(Boolean)
  return {
    id,
    object_type: 'VESTING_TERMS',
    name,
    description: `${parts.join(', then ')}.`,
    allocation_type: 'CUMULATIVE_ROUND_DOWN',
    vesting_conditions: conditions,
  }
}
