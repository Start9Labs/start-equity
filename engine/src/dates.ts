import type {
  IsoDate,
  TerminationWindow,
  VestingDayOfMonth,
} from './ocf/index.ts'

export type PeriodType = TerminationWindow['period_type']

const MAX_PERIOD: Record<PeriodType, number> = {
  DAYS: 36525,
  MONTHS: 1200,
  YEARS: 100,
}

export const isPeriodType = (value: unknown): value is PeriodType =>
  typeof value === 'string' && Object.hasOwn(MAX_PERIOD, value)

export const isWholePeriod = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

/** A whole, non-negative number of days, months or years, at most 100 years. */
export const isBoundedPeriod = (
  period: unknown,
  type: unknown,
): period is number =>
  isPeriodType(type) && isWholePeriod(period) && period <= MAX_PERIOD[type]

/** Whether whole days and months fit one combined 100-year budget. */
export const isBoundedDayMonthSpan = (days: number, months: number) =>
  days * MAX_PERIOD.MONTHS + months * MAX_PERIOD.DAYS <=
  MAX_PERIOD.DAYS * MAX_PERIOD.MONTHS

const PERIOD_LABELS: Record<PeriodType, [string, string]> = {
  DAYS: ['day', 'days'],
  MONTHS: ['month', 'months'],
  YEARS: ['year', 'years'],
}

export const describePeriod = (period: number, type: PeriodType) =>
  `${period} ${PERIOD_LABELS[type][period === 1 ? 0 : 1]}`

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/

export const parseDate = (date: IsoDate): [number, number, number] => {
  const match = ISO.exec(date)
  if (!match) throw new Error(`not an ISO date: ${date}`)
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])]
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) {
    throw new Error(`not a calendar date: ${date}`)
  }
  return [y, m, d]
}

/** Whether a value names a calendar date in YYYY-MM-DD form. */
export const isIsoDate = (value: unknown): value is IsoDate => {
  if (typeof value !== 'string') return false
  try {
    parseDate(value)
    return true
  } catch {
    return false
  }
}

/** Years below 100 are literal, not relative to 1900. */
const utcDate = (year: number, monthIndex: number, day: number): Date => {
  const date = new Date(0)
  date.setUTCFullYear(year, monthIndex, day)
  return date
}

export const daysInMonth = (year: number, month: number): number =>
  utcDate(year, month, 0).getUTCDate()

const iso = (year: number, month: number, day: number): IsoDate =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`

export const addDays = (date: IsoDate, days: number): IsoDate => {
  const [y, m, d] = parseDate(date)
  const shifted = utcDate(y, m - 1, d + days)
  return iso(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
  )
}

export const SAME_VESTING_DAY = 'VESTING_START_DAY_OR_LAST_DAY_OF_MONTH'

/** The fixed day number, absent when the day comes from the start. */
export const fixedVestingDay = (day: VestingDayOfMonth) =>
  day === SAME_VESTING_DAY ? undefined : Number(day.slice(0, 2))

/** Day rule for the shifted month; the start's own day is the default. */
export const addMonths = (
  date: IsoDate,
  months: number,
  dayOfMonth: VestingDayOfMonth = SAME_VESTING_DAY,
): IsoDate => {
  const [y, m, d] = parseDate(date)
  const index = y * 12 + (m - 1) + months
  const year = Math.floor(index / 12)
  const month = (index % 12) + 1
  const wanted = fixedVestingDay(dayOfMonth) ?? d
  return iso(year, month, Math.min(wanted, daysInMonth(year, month)))
}

export const addPeriod = (
  date: IsoDate,
  period: number,
  type: PeriodType,
): IsoDate =>
  type === 'DAYS'
    ? addDays(date, period)
    : addMonths(date, type === 'YEARS' ? period * 12 : period)

export const earliest = (a: IsoDate, b: IsoDate): IsoDate => (a < b ? a : b)

const spans = new Map<number, { min: number; max: number }>()

/** The fewest and most days a span of whole months covers from any start date. */
export function monthSpanDays(months: number): { min: number; max: number } {
  const known = spans.get(months)
  if (known) return known
  const day = (index: number) =>
    Date.UTC(Math.floor(index / 12), index % 12, 1) / 86_400_000
  const month = (index: number) =>
    daysInMonth(Math.floor(index / 12), (index % 12) + 1)
  let min = Infinity
  let max = 0
  // The Gregorian calendar repeats every 400 years.
  for (let index = 2000 * 12; index < 2400 * 12; index++) {
    const span = day(index + months) - day(index)
    max = Math.max(max, span)
    min = Math.min(
      min,
      span - Math.max(0, month(index) - month(index + months)),
    )
  }
  const result = { min, max }
  spans.set(months, result)
  return result
}
