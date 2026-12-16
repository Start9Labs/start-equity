import {
  describePeriod,
  fixedVestingDay,
  isBoundedDayMonthSpan,
  isWholePeriod,
  SAME_VESTING_DAY,
} from './dates.ts'
import { dec } from './decimal.ts'
import {
  vestingCliffInstallment,
  type Ratio,
  type VestingCondition,
  type VestingTerms,
} from './ocf/index.ts'
import { EngineError } from './package.ts'

export type ScheduleUnit = 'DAYS' | 'MONTHS'

/**
 * One part of a vesting schedule: its portion of the grant vests in equal installments over
 * its length, counted from the end of the part before it, or from the vesting start.
 */
export interface SchedulePart {
  /** A fraction ("1/4") or percentage ("25%") of the grant; "rest" on the last part only. */
  portion: string
  /** Zero, on the first part only, vests at the vesting start. */
  length: number
  unit: ScheduleUnit
  /** The last falls at the end of the length. */
  installments: number
}

/**
 * `upfront` vests on the vesting start, `cliff.portion` at the cliff, and the
 * rest in `months` equal monthly installments after the cliff (or the start).
 */
export interface MonthlySchedule {
  months: number
  upfront?: Ratio
  cliff?: { months: number; portion: Ratio }
}

type Fraction = [bigint, bigint]
type ResolvedPart = Omit<SchedulePart, 'portion'> & { portion: Fraction }
type ScheduleConditions = Pick<
  VestingTerms,
  'vesting_conditions' | 'allocation_type'
>

const ALLOCATION_TYPE = 'CUMULATIVE_ROUND_DOWN'
const FRACTION = /^\s*(\d+)\s*\/\s*([1-9]\d*)\s*$/

function reduced([n, d]: Fraction): Fraction {
  let a = n < 0n ? -n : n
  let b = d
  while (b !== 0n) [a, b] = [b, a % b]
  return [n / a, d / a]
}

const ratio = (fraction: Fraction): Ratio => {
  const [n, d] = reduced(fraction)
  return { numerator: String(n), denominator: String(d) }
}

const ratioText = ({ numerator, denominator }: Ratio) =>
  `${numerator}/${denominator}`

const parseFraction = (text: string): Fraction | undefined => {
  const fraction = FRACTION.exec(text)
  return fraction ? [BigInt(fraction[1]!), BigInt(fraction[2]!)] : undefined
}

function parsePortion(text: string): Fraction | undefined {
  const fraction = parseFraction(text)
  if (fraction) return fraction
  const percent = /^\s*(\d+)(?:\.(\d+))?\s*%\s*$/.exec(text)
  if (!percent) return undefined
  const decimals = percent[2] ?? ''
  return [BigInt(percent[1]! + decimals), 100n * 10n ** BigInt(decimals.length)]
}

const subtract = ([an, ad]: Fraction, [bn, bd]: Fraction) =>
  reduced([an * bd - bn * ad, ad * bd])

function durationProblem(
  { length, unit, installments }: SchedulePart,
  i: number,
) {
  if (unit !== 'DAYS' && unit !== 'MONTHS')
    return 'lengths are in days or months'
  if (!isWholePeriod(length)) return 'the length is a whole number'
  if (!isWholePeriod(installments) || installments === 0) {
    return 'it needs at least one installment'
  }
  if (length === 0 && (i > 0 || installments !== 1)) {
    return 'only the first part can vest at once, in one installment'
  }
  if (length % installments) {
    return `${installments} installments don't divide ${describePeriod(length, unit)} evenly`
  }
  return undefined
}

function resolveParts(parts: readonly SchedulePart[]): ResolvedPart[] | string {
  if (!parts.length) return 'A schedule needs at least one part'
  let remaining: Fraction = [1n, 1n]
  const lengths: Record<ScheduleUnit, number> = { DAYS: 0, MONTHS: 0 }
  const resolved: ResolvedPart[] = []
  for (const [i, part] of parts.entries()) {
    const problem = durationProblem(part, i)
    if (problem) return `Part ${i + 1}: ${problem}`
    lengths[part.unit] += part.length
    if (!isBoundedDayMonthSpan(lengths.DAYS, lengths.MONTHS)) {
      return 'A schedule lasts at most 100 years'
    }
    const rest = part.portion.trim() === 'rest'
    if (rest && i !== parts.length - 1) {
      return `Part ${i + 1}: only the last part can vest the rest`
    }
    const portion = rest ? remaining : parsePortion(part.portion)
    if (!portion) {
      return `Part ${i + 1}: enter a fraction such as 1/4 or a percentage such as 25%`
    }
    remaining = subtract(remaining, portion)
    if (remaining[0] < 0n)
      return 'The parts add up to more than the whole grant'
    resolved.push({ ...part, portion })
  }
  return remaining[0] === 0n
    ? resolved
    : 'The parts must add up to the whole grant'
}

function authoringParts(
  parts: readonly SchedulePart[],
): ResolvedPart[] | string {
  const resolved = resolveParts(parts)
  if (typeof resolved === 'string') return resolved
  const empty = resolved.findIndex(part => part.portion[0] === 0n)
  if (empty < 0) return resolved
  return parts[empty]!.portion.trim() === 'rest'
    ? 'Nothing is left for the rest'
    : `Part ${empty + 1}: the portion must be positive`
}

const conditionId = (i: number) => (i ? `part-${i}` : 'start')

function encodeParts(parts: readonly ResolvedPart[]): ScheduleConditions {
  const upfront = parts[0]?.length === 0 ? parts[0] : undefined
  const timed = upfront ? parts.slice(1) : parts
  const start: VestingCondition = {
    id: conditionId(0),
    trigger: { type: 'VESTING_START_DATE' },
    next_condition_ids: timed.length ? [conditionId(1)] : [],
    ...(upfront ? { portion: ratio(upfront.portion) } : { quantity: '0' }),
  }
  const relative = timed.map((part, i): VestingCondition => {
    const [n, d] = part.portion
    const length = part.length / part.installments
    const occurrences = part.installments
    return {
      id: conditionId(i + 1),
      portion: ratio([n, d * BigInt(occurrences)]),
      trigger: {
        type: 'VESTING_SCHEDULE_RELATIVE',
        period:
          part.unit === 'DAYS'
            ? { length, occurrences, type: 'DAYS' }
            : {
                length,
                occurrences,
                type: 'MONTHS',
                day_of_month: SAME_VESTING_DAY,
              },
        relative_to_condition_id: conditionId(i),
      },
      next_condition_ids: i + 1 < timed.length ? [conditionId(i + 2)] : [],
    }
  })
  return {
    allocation_type: ALLOCATION_TYPE,
    vesting_conditions: [start, ...relative],
  }
}

/** OCF conditions and allocation for editable parts, or why they cannot be built (R-VEST-10). */
export function buildVestingSchedule(
  parts: readonly SchedulePart[],
): ScheduleConditions | { problem: string } {
  const resolved = authoringParts(parts)
  return typeof resolved === 'string'
    ? { problem: resolved }
    : encodeParts(resolved)
}

/**
 * OCF terms for a monthly schedule with an optional upfront portion and cliff.
 * A zero-share cliff delays the first monthly installment.
 */
export function monthlyVestingTerms(
  id: string,
  name: string,
  { months, upfront, cliff }: MonthlySchedule,
): VestingTerms {
  if (cliff?.months === 0) {
    throw new EngineError(
      `${name}: cliff months must be a positive whole number`,
    )
  }
  const resolved = resolveParts([
    ...(upfront
      ? [
          {
            portion: ratioText(upfront),
            length: 0,
            unit: 'MONTHS' as const,
            installments: 1,
          },
        ]
      : []),
    ...(cliff
      ? [
          {
            portion: ratioText(cliff.portion),
            length: cliff.months,
            unit: 'MONTHS' as const,
            installments: 1,
          },
        ]
      : []),
    { portion: 'rest', length: months, unit: 'MONTHS', installments: months },
  ])
  if (typeof resolved === 'string')
    throw new EngineError(`${name}: ${resolved}`)
  const schedule = encodeParts(resolved)
  return {
    id,
    object_type: 'VESTING_TERMS',
    name,
    ...schedule,
    description: describeVestingTerms(schedule),
  }
}

function fixedPortion({ quantity, portion }: VestingCondition) {
  return quantity === undefined && portion && !portion.remainder
    ? parseFraction(ratioText(portion))
    : undefined
}

function conditionParts(
  conditions: readonly VestingCondition[],
): SchedulePart[] | undefined {
  const byId = new Map(conditions.map(c => [c.id, c]))
  const start = conditions.find(c => c.trigger.type === 'VESTING_START_DATE')
  if (!start || byId.size !== conditions.length) return undefined
  const parts: SchedulePart[] = []
  const upfront = fixedPortion(start)
  if (upfront) {
    parts.push({
      portion: ratioText(ratio(upfront)),
      length: 0,
      unit: 'MONTHS',
      installments: 1,
    })
  } else if (
    start.portion ||
    (start.quantity !== undefined && !dec(start.quantity).isZero())
  ) {
    return undefined
  }
  let previous = start
  for (let i = 1; i < conditions.length; i++) {
    if (previous.next_condition_ids.length !== 1) return undefined
    const next = byId.get(previous.next_condition_ids[0]!)
    if (!next) return undefined
    const { trigger } = next
    if (
      trigger.type !== 'VESTING_SCHEDULE_RELATIVE' ||
      trigger.relative_to_condition_id !== previous.id ||
      trigger.period.length === 0 ||
      vestingCliffInstallment(trigger.period.cliff_installment) !== undefined ||
      (trigger.period.type === 'MONTHS' &&
        trigger.period.day_of_month !== SAME_VESTING_DAY)
    ) {
      return undefined
    }
    const p = fixedPortion(next)
    if (!p) return undefined
    const { length, occurrences, type } = trigger.period
    parts.push({
      portion: ratioText(ratio([p[0] * BigInt(occurrences), p[1]])),
      length: length * occurrences,
      unit: type,
      installments: occurrences,
    })
    previous = next
  }
  return previous.next_condition_ids.length === 0 ? parts : undefined
}

/** Editable parts that preserve the schedule's timing, portions and allocation. */
export function scheduleParts(terms: VestingTerms): SchedulePart[] | undefined {
  if (terms.allocation_type !== ALLOCATION_TYPE) return undefined
  const parts = conditionParts(terms.vesting_conditions)
  return parts && typeof authoringParts(parts) !== 'string' ? parts : undefined
}

const FREQUENCIES: Partial<Record<`${ScheduleUnit}:${number}`, string>> = {
  'MONTHS:1': 'monthly',
  'MONTHS:3': 'quarterly',
  'MONTHS:12': 'yearly',
  'DAYS:1': 'daily',
  'DAYS:7': 'weekly',
}

function describePart({ portion, length, unit, installments }: SchedulePart) {
  const amount =
    portion === '1/1' ? 'all' : portion === '0/1' ? 'nothing' : portion
  if (length === 0) return `${amount} at the vesting start`
  if (installments === 1)
    return `${amount} after ${describePeriod(length, unit)}`
  const every = length / installments
  const frequency = FREQUENCIES[`${unit}:${every}`]
  return frequency
    ? `${amount} in ${installments} equal ${frequency} installments`
    : `${amount} in ${installments} equal installments, one every ${describePeriod(every, unit)}`
}

function describeCondition(c: VestingCondition): string | undefined {
  const amount = c.portion
    ? `${ratioText(c.portion)}${c.portion.remainder ? ' of what remains' : ''}`
    : c.quantity !== undefined && !dec(c.quantity).isZero()
      ? `${c.quantity} shares`
      : undefined
  const { trigger } = c
  switch (trigger.type) {
    case 'VESTING_START_DATE':
      return amount && `${amount} at the vesting start`
    case 'VESTING_SCHEDULE_ABSOLUTE':
      return `${amount ?? 'nothing'} on ${trigger.date}`
    case 'VESTING_EVENT':
      return `${amount ?? 'nothing'} on event ${c.description || c.id}`
    case 'VESTING_SCHEDULE_RELATIVE': {
      const { period } = trigger
      const { length, type, occurrences, cliff_installment } = period
      const cadence = describePeriod(length, type)
      const after = `after condition "${trigger.relative_to_condition_id}" last occurs`
      const day =
        period.type === 'MONTHS'
          ? fixedVestingDay(period.day_of_month)
          : undefined
      const dayRule =
        day === undefined
          ? ''
          : `, vesting on day ${day} of the month${day > 28 ? ' (or the last day of shorter months)' : ''}`
      const cliff = vestingCliffInstallment(cliff_installment)
      const cliffRule =
        cliff === undefined ? '' : `, with a cliff at installment ${cliff}`
      return occurrences === 1
        ? `${amount ?? 'nothing'} ${cadence} ${after}${dayRule}${cliffRule}`
        : `${amount ?? 'nothing'} in each of ${occurrences} installments, every ${cadence} ${after}${dayRule}${cliffRule}`
    }
  }
}

function describeConditions(conditions: readonly VestingCondition[]): string {
  const anchors = new Set(
    conditions.flatMap(({ trigger }) =>
      trigger.type === 'VESTING_SCHEDULE_RELATIVE'
        ? [trigger.relative_to_condition_id]
        : [],
    ),
  )
  return conditions
    .flatMap(c => {
      const text = describeCondition(c)
      if (anchors.has(c.id)) {
        return [`Condition "${c.id}": ${text ?? 'the vesting start'}`]
      }
      return text ? [text] : []
    })
    .join('; ')
}

/** The schedule in words, from its conditions (R-VEST-11). */
export function describeVestingTerms({
  vesting_conditions,
}: Pick<VestingTerms, 'vesting_conditions'>): string {
  const parts = conditionParts(vesting_conditions)
  const text = parts
    ? parts.map(describePart).join(', then ')
    : describeConditions(vesting_conditions)
  return text ? `${text[0]!.toUpperCase()}${text.slice(1)}.` : 'Nothing vests.'
}
