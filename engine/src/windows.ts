import {
  addPeriod,
  describePeriod,
  earliest,
  isIsoDate,
  isPeriodType,
  isWholePeriod,
  monthSpanDays,
} from './dates.ts'
import {
  terminationReason,
  type EquityCompensationIssuance,
  type IsoDate,
  type TerminationWindow,
  type Transaction,
} from './ocf/index.ts'
import { EngineError } from './package.ts'

type TerminationWindowType = TerminationWindow['reason']

export interface HolderTermination {
  date: IsoDate
  type: TerminationWindowType
}

export const TERMINATION_TYPES: Record<TerminationWindowType, string> = {
  VOLUNTARY_OTHER: 'Voluntary',
  VOLUNTARY_GOOD_CAUSE: 'Voluntary, for good reason',
  VOLUNTARY_RETIREMENT: 'Retirement',
  INVOLUNTARY_OTHER: 'Involuntary',
  INVOLUNTARY_DEATH: 'Death',
  INVOLUNTARY_DISABILITY: 'Disability',
  INVOLUNTARY_WITH_CAUSE: 'For cause',
}

const ORDER = Object.keys(TERMINATION_TYPES)

export const isTerminationType = (
  value: unknown,
): value is TerminationWindowType =>
  typeof value === 'string' && Object.hasOwn(TERMINATION_TYPES, value)

const WINDOW_PERIOD = 'Exercise within must be a whole number'

/** A window's problem, naming its termination type. */
export const windowProblemText = (
  reason: TerminationWindowType,
  problem: string,
) => `${TERMINATION_TYPES[reason]}: ${problem}`

/** Why one exercise window's period is refused. */
export const windowPeriodProblem = ({
  period,
  period_type,
}: TerminationWindow): string | undefined =>
  isWholePeriod(period) && isPeriodType(period_type) ? undefined : WINDOW_PERIOD

/** The first invalid exercise window in a draft or plan default, if any. */
export function windowsProblem(windows: unknown): string | undefined {
  if (!Array.isArray(windows)) return 'Expected exercise windows'
  const reasons = new Set<TerminationWindowType>()
  for (const window of windows) {
    const { reason, period, period_type, ...extra } = (window ?? {}) as Record<
      string,
      unknown
    >
    if (!isTerminationType(reason)) return 'Invalid termination type'
    if (reasons.has(reason))
      return `Two windows for ${TERMINATION_TYPES[reason]}`
    reasons.add(reason)
    const problem = Object.keys(extra).length
      ? WINDOW_PERIOD
      : windowPeriodProblem(window as TerminationWindow)
    if (problem !== undefined) return windowProblemText(reason, problem)
  }
  return undefined
}

export function windowEnd(
  customId: string,
  date: IsoDate,
  { period, period_type }: TerminationWindow,
): IsoDate {
  if (!isWholePeriod(period)) {
    throw new EngineError(`${customId} has an invalid exercise window`)
  }
  const end = addPeriod(date, period, period_type)
  if (!isIsoDate(end)) {
    throw new EngineError(
      `${customId} has an exercise window outside the calendar`,
    )
  }
  return end
}

/** A zero-day window includes the termination date. */
export const describeWindow = ({
  period,
  period_type,
}: Pick<TerminationWindow, 'period' | 'period_type'>): string =>
  period === 0
    ? 'through the termination date'
    : `within ${describePeriod(period, period_type)}`

/** The windows in words, in the order termination types are listed. */
export function describeWindows(windows: readonly TerminationWindow[]): string {
  const byType = new Map(windows.map(w => [w.reason, w]))
  const parts = Object.entries(TERMINATION_TYPES).flatMap(([type, label]) => {
    const window = byType.get(type as TerminationWindowType)
    return window ? [`${label}: ${describeWindow(window)}`] : []
  })
  return parts.length ? parts.join('; ') : 'No exercise windows recorded'
}

export const windowsValue = (windows: readonly TerminationWindow[]): string =>
  JSON.stringify(
    windows
      .map(({ reason, period, period_type }) => ({
        reason,
        period,
        period_type,
      }))
      .sort((a, b) => ORDER.indexOf(a.reason) - ORDER.indexOf(b.reason)),
  )

/** A stakeholder's terminations in package order, named by status transaction ID. */
export const recordedTerminations = (
  transactions: readonly Transaction[],
  stakeholderId: string,
): (HolderTermination & { id: string })[] =>
  transactions.flatMap(tx => {
    if (
      tx.object_type !== 'CE_STAKEHOLDER_STATUS' ||
      tx.stakeholder_id !== stakeholderId
    ) {
      return []
    }
    const type = terminationReason(tx.new_status)
    return type ? [{ id: tx.id, date: tx.date, type }] : []
  })

/** A stakeholder's recorded terminations in date order, optionally since a date. */
export const holderTerminations = (
  transactions: readonly Transaction[],
  stakeholderId: string,
  from?: IsoDate,
): HolderTermination[] =>
  recordedTerminations(transactions, stakeholderId)
    .filter(t => from === undefined || t.date >= from)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(({ date, type }) => ({ date, type }))

/** The end of the window the grant gives one termination, if it gives one (R-TERM-4, R-TERM-5). */
export function terminationWindowEnd(
  { custom_id, termination_exercise_windows }: EquityCompensationIssuance,
  { date, type }: HolderTermination,
): IsoDate | undefined {
  const ends = new Set(
    termination_exercise_windows
      .filter(w => w.reason === type)
      .map(w => windowEnd(custom_id, date, w)),
  )
  if (ends.size > 1) {
    throw new EngineError(
      `${custom_id} has conflicting exercise windows for this termination type`,
    )
  }
  return [...ends][0]
}

/** The earliest of the grant's expiration and each termination's window end (R-TERM-4). */
export function lastDayToExercise(
  issuance: EquityCompensationIssuance,
  terminations: readonly HolderTermination[],
): IsoDate | null {
  let last = issuance.expiration_date
  for (const termination of terminations) {
    const end = terminationWindowEnd(issuance, termination)
    if (end) last = last ? earliest(last, end) : end
  }
  return last
}

const inMonths = ({ period, period_type }: TerminationWindow) =>
  period_type === 'YEARS' ? period * 12 : period

/** Whether, from some termination date, the new window ends after the old one. */
function mayEndLater(next: TerminationWindow, old: TerminationWindow): boolean {
  if (next.period_type === 'DAYS' && old.period_type === 'DAYS')
    return next.period > old.period
  if (next.period_type === 'DAYS')
    return next.period > monthSpanDays(inMonths(old)).min
  if (old.period_type === 'DAYS')
    return monthSpanDays(inMonths(next)).max > old.period
  return inMonths(next) > inMonths(old)
}

/** Termination types whose window the change can lengthen; a removed window lengthens it to expiration. */
export const extendedWindows = (
  before: readonly TerminationWindow[],
  after: readonly TerminationWindow[],
): TerminationWindowType[] =>
  (ORDER as TerminationWindowType[]).filter(type => {
    const old = before.find(w => w.reason === type)
    const next = after.find(w => w.reason === type)
    return old !== undefined && (!next || mayEndLater(next, old))
  })

/** The last day to exercise, or undefined when the grant's windows for a termination conflict. */
export function knownLastDay(
  issuance: EquityCompensationIssuance,
  terminations: readonly HolderTermination[],
): IsoDate | null | undefined {
  try {
    return lastDayToExercise(issuance, terminations)
  } catch (error) {
    if (error instanceof EngineError) return undefined
    throw error
  }
}
