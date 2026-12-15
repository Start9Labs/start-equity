import type {
  IsoDate,
  TerminationWindow,
  VestingDayOfMonth,
} from './ocf/index.ts'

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

export const daysInMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate()

const iso = (year: number, month: number, day: number): IsoDate =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`

export const addDays = (date: IsoDate, days: number): IsoDate => {
  const [y, m, d] = parseDate(date)
  const shifted = new Date(Date.UTC(y, m - 1, d + days))
  return iso(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
  )
}

/** Day rule for the shifted month; the start's own day is the default. */
export const addMonths = (
  date: IsoDate,
  months: number,
  dayOfMonth: VestingDayOfMonth = 'VESTING_START_DAY_OR_LAST_DAY_OF_MONTH',
): IsoDate => {
  const [y, m, d] = parseDate(date)
  const index = y * 12 + (m - 1) + months
  const year = Math.floor(index / 12)
  const month = (index % 12) + 1
  const wanted =
    dayOfMonth === 'VESTING_START_DAY_OR_LAST_DAY_OF_MONTH'
      ? d
      : Number(dayOfMonth.slice(0, 2))
  return iso(year, month, Math.min(wanted, daysInMonth(year, month)))
}

export const addPeriod = (
  date: IsoDate,
  period: number,
  type: TerminationWindow['period_type'],
): IsoDate =>
  type === 'DAYS'
    ? addDays(date, period)
    : addMonths(date, type === 'YEARS' ? period * 12 : period)

export const earliest = (a: IsoDate, b: IsoDate): IsoDate => (a < b ? a : b)
