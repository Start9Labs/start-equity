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

function decimalFraction(text: string): Fraction {
  const [whole, decimals = ''] = text.split('.')
  return [BigInt(whole! + decimals), 10n ** BigInt(decimals.length)]
}

function parsePortion(text: string): Fraction | undefined {
  const fraction = parseFraction(text)
  if (fraction) return fraction
  const percent = /^\s*(\d+(?:\.\d+)?)\s*%\s*$/.exec(text)
  if (!percent) return undefined
  const [n, d] = decimalFraction(percent[1]!)
  return [n, 100n * d]
}

const subtract = ([an, ad]: Fraction, [bn, bd]: Fraction) =>
  reduced([an * bd - bn * ad, ad * bd])

export type SchedulePartField = 'portion' | 'length' | 'unit' | 'installments'

/** What is wrong with a schedule; a problem with one field names its part (from 0) and field. */
export type ScheduleProblem =
  | { part: number; field: SchedulePartField; message: string }
  | { part?: never; field?: never; message: string }

/** The problem as one sentence that names its part. */
export const scheduleProblemText = ({ part, message }: ScheduleProblem) =>
  part === undefined
    ? message
    : `Part ${part + 1}: ${message[0]!.toLowerCase()}${message.slice(1)}`

function checkTiming(
  { length, unit, installments }: SchedulePart,
  part: number,
) {
  const problems: ScheduleProblem[] = []
  const unitOk = unit === 'DAYS' || unit === 'MONTHS'
  const lengthOk = isWholePeriod(length)
  const installmentsOk = isWholePeriod(installments) && installments > 0
  const span = unitOk && lengthOk ? { unit, length } : undefined
  if (!unitOk)
    problems.push({
      part,
      field: 'unit',
      message: 'Lengths are in days or months',
    })
  if (!lengthOk)
    problems.push({
      part,
      field: 'length',
      message: 'The length is a whole number',
    })
  if (!installmentsOk) {
    problems.push({
      part,
      field: 'installments',
      message: 'It needs at least one installment',
    })
  }
  if (
    lengthOk &&
    length === 0 &&
    (part > 0 || (installmentsOk && installments !== 1))
  ) {
    problems.push({
      part,
      field: part > 0 ? 'length' : 'installments',
      message: 'Only the first part can vest at once, in one installment',
    })
  } else if (span && installmentsOk && length % installments) {
    problems.push({
      part,
      field: 'installments',
      message: `${installments} installments don't divide ${describePeriod(length, unit)} evenly`,
    })
  }
  return { span, problems }
}

function checkPortion(
  text: string,
  last: boolean,
  requirePositive: boolean,
): { portion: Fraction | 'rest' } | { message: string } {
  if (text.trim() === 'rest') {
    return last
      ? { portion: 'rest' }
      : { message: 'Only the last part can vest the rest' }
  }
  const portion = parsePortion(text)
  if (!portion)
    return {
      message: 'Enter a fraction such as 1/4 or a percentage such as 25%',
    }
  if (requirePositive && portion[0] === 0n)
    return { message: 'The portion must be positive' }
  return { portion }
}

function balanceProblem(
  left: Fraction,
  takesRest: boolean,
  requirePositive: boolean,
): ScheduleProblem | undefined {
  if (left[0] < 0n)
    return { message: 'The parts add up to more than the whole grant' }
  if (!takesRest && left[0] !== 0n)
    return { message: 'The parts must add up to the whole grant' }
  if (takesRest && requirePositive && left[0] === 0n)
    return { message: 'Nothing is left for the rest' }
  return undefined
}

function resolveParts(
  parts: readonly SchedulePart[],
  requirePositive: boolean,
): { resolved: ResolvedPart[] } | { problems: ScheduleProblem[] } {
  if (!parts.length)
    return { problems: [{ message: 'A schedule needs at least one part' }] }
  const problems: ScheduleProblem[] = []
  const lengths: Record<ScheduleUnit, number> = { DAYS: 0, MONTHS: 0 }
  const parsed = parts.map((part, i) => {
    const timing = checkTiming(part, i)
    problems.push(...timing.problems)
    if (timing.span) lengths[timing.span.unit] += timing.span.length
    const result = checkPortion(
      part.portion,
      i === parts.length - 1,
      requirePositive,
    )
    if ('message' in result) {
      problems.push({ part: i, field: 'portion', message: result.message })
      return undefined
    }
    return { ...part, portion: result.portion }
  })
  if (!isBoundedDayMonthSpan(lengths.DAYS, lengths.MONTHS)) {
    problems.push({ message: 'A schedule lasts at most 100 years' })
  }
  if (!parsed.every(part => part !== undefined)) return { problems }
  const left = parsed.reduce<Fraction>(
    (remaining, { portion }) =>
      portion === 'rest' ? remaining : subtract(remaining, portion),
    [1n, 1n],
  )
  const balance = balanceProblem(
    left,
    parsed.at(-1)?.portion === 'rest',
    requirePositive,
  )
  if (balance) problems.push(balance)
  return problems.length
    ? { problems }
    : {
        resolved: parsed.map(part => ({
          ...part,
          portion: part.portion === 'rest' ? left : part.portion,
        })),
      }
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

/** OCF conditions and allocation for editable parts, or every problem with them (R-VEST-10). */
export function buildVestingSchedule(
  parts: readonly SchedulePart[],
): ScheduleConditions | { problems: ScheduleProblem[] } {
  const result = resolveParts(parts, true)
  return 'problems' in result ? result : encodeParts(result.resolved)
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
  const result = resolveParts(
    [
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
    ],
    false,
  )
  if ('problems' in result) {
    throw new EngineError(
      `${name}: ${scheduleProblemText(result.problems[0]!)}`,
    )
  }
  const schedule = encodeParts(result.resolved)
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
  return parts && 'resolved' in resolveParts(parts, true) ? parts : undefined
}

const FREQUENCIES: Partial<Record<`${ScheduleUnit}:${number}`, string>> = {
  'MONTHS:1': 'monthly',
  'MONTHS:3': 'quarterly',
  'MONTHS:12': 'yearly',
  'DAYS:1': 'daily',
  'DAYS:7': 'weekly',
}

function terminatingPlaces(denominator: bigint): number | undefined {
  for (let places = 0; ; places++) {
    if (denominator === 1n) return places
    const [, next] = reduced([10n, denominator])
    if (next === denominator) return undefined
    denominator = next
  }
}

function withPercent(fraction: string): string {
  const [numerator, denominator] = fraction.split('/')
  const [rawN, nScale] = decimalFraction(numerator!)
  const [rawD, dScale] = decimalFraction(denominator!)
  if (rawD === 0n) return fraction
  const direction = rawD < 0n ? -1n : 1n
  const [n, d] = reduced([
    100n * rawN * dScale * direction,
    rawD * nScale * direction,
  ])
  const exactPlaces = terminatingPlaces(d)
  const places = exactPlaces ?? 2
  const scale = 10n ** BigInt(places)
  const units = ((n < 0n ? -n : n) * scale + d / 2n) / d
  const whole = units / scale
  const decimals = String(units % scale)
    .padStart(places, '0')
    .replace(/0+$/, '')
  const sign = n < 0n && units !== 0n ? '-' : ''
  const approx = exactPlaces === undefined ? '~' : ''
  return `${fraction} (${approx}${sign}${whole}${decimals ? `.${decimals}` : ''}%)`
}

function describePart({ portion, length, unit, installments }: SchedulePart) {
  const amount =
    portion === '1/1'
      ? 'all'
      : portion === '0/1'
        ? 'nothing'
        : withPercent(portion)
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
    ? `${withPercent(ratioText(c.portion))}${c.portion.remainder ? ' of what remains' : ''}`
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
