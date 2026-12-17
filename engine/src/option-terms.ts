import {
  addDays,
  addPeriod,
  describePeriod,
  isBoundedPeriod,
  isIsoDate,
  type PeriodType,
} from './dates.ts'
import { snapshot } from './ledger.ts'
import {
  isOption,
  type EquityCompensationIssuance,
  type IsoDate,
  type TerminationWindow,
} from './ocf/index.ts'
import type { Package } from './package.ts'
import {
  TERMINATION_TYPES,
  windowPeriodProblem,
  windowProblemText,
  windowsProblem,
} from './termination.ts'

/**
 * A plan's terms for the options it grants, which OCF has no field for: the window to
 * exercise after each kind of termination, and how long a grant lasts.
 */
export interface OptionTerms {
  /** An omitted type does not shorten a grant’s expiration. */
  windows: TerminationWindow[]
  /** A grant expires the day before this period from its grant date. */
  term: { period: number; period_type: PeriodType } | null
}

/** Terms by plan. */
export interface OptionTermsBook {
  plans: Record<string, OptionTerms>
}

export const EMPTY_OPTION_TERMS: OptionTermsBook = { plans: {} }

/** The terms recorded directly against this plan ID. */
export function recordedOptionTerms(
  book: OptionTermsBook | undefined,
  planId: string,
): OptionTerms | undefined {
  return book && Object.hasOwn(book.plans, planId)
    ? book.plans[planId]
    : undefined
}

/** The inputs the admin reviewed besides the ledger version (R-PLAN-10). */
export const optionWindowsKey = (
  windows: readonly TerminationWindow[],
  asOf: IsoDate,
): string =>
  JSON.stringify([asOf, windows.map(w => [w.reason, w.period, w.period_type])])

const windowProblem = (window: TerminationWindow) =>
  windowPeriodProblem(window) ??
  (isBoundedPeriod(window.period, window.period_type)
    ? undefined
    : 'Exercise within must be at most 100 years')

const termProblem = (term: unknown) => {
  const { period, period_type, ...extra } = (term ?? {}) as Record<
    string,
    unknown
  >
  return isBoundedPeriod(period, period_type) &&
    period > 0 &&
    !Object.keys(extra).length
    ? undefined
    : 'Expires after must be a whole number more than 0, at most 100 years'
}

/** Why the value isn't option terms, or undefined when it is. */
export function optionTermsProblem(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return 'Expected option terms'
  const { windows, term, ...rest } = value as Record<string, unknown>
  if (Object.keys(rest).length) return 'Unexpected fields in option terms'
  return (
    windowsProblem(windows) ??
    (windows as TerminationWindow[])
      .map(w => {
        const problem = windowProblem(w)
        return problem && windowProblemText(w.reason, problem)
      })
      .find(Boolean) ??
    (term === null ? undefined : termProblem(term))
  )
}

/** A window's termination type, or the option term. */
export type OptionTermsField = TerminationWindow['reason'] | 'term'

const samePeriod = (
  a: { period: number; period_type: PeriodType } | null | undefined,
  b: { period: number; period_type: PeriodType } | null | undefined,
) => a?.period === b?.period && a?.period_type === b?.period_type

/** Why each window or the term would be refused, leaving out values unchanged from before. */
export function optionTermsFieldProblems(
  { windows, term }: OptionTerms,
  before?: OptionTerms | null,
): Partial<Record<OptionTermsField, string>> {
  const problems: Partial<Record<OptionTermsField, string>> = {}
  for (const window of windows) {
    const recorded = before?.windows.find(w => w.reason === window.reason)
    const problem =
      recorded && samePeriod(recorded, window)
        ? undefined
        : windowProblem(window)
    if (problem) problems[window.reason] = problem
  }
  const problem =
    term && !(before?.term && samePeriod(before.term, term))
      ? termProblem(term)
      : undefined
  if (problem) problems.term = problem
  return problems
}

/** The windows in words, in the order termination types are listed. */
export function describeWindows(windows: readonly TerminationWindow[]): string {
  const byType = new Map(windows.map(w => [w.reason, w]))
  const parts = Object.entries(TERMINATION_TYPES).flatMap(([type, label]) => {
    const window = byType.get(type as TerminationWindow['reason'])
    return window
      ? [`${label}: ${describePeriod(window.period, window.period_type)}`]
      : []
  })
  return parts.length ? parts.join('; ') : 'No exercise windows recorded'
}

/** The terms in one sentence, for the change log. */
export const describeOptionTerms = ({ windows, term }: OptionTerms) =>
  `${describeWindows(windows)}. ${
    term
      ? `Expires after ${describePeriod(term.period, term.period_type)}`
      : 'No option term'
  }`

/** A grant's last day under the plan's term, if the OCF calendar can hold it. */
export function optionExpiration(
  grantDate: IsoDate,
  term: NonNullable<OptionTerms['term']>,
): IsoDate | undefined {
  const end = addPeriod(grantDate, term.period, term.period_type)
  if (end === '10000-01-01') return '9999-12-31'
  return isIsoDate(end) ? addDays(end, -1) : undefined
}

/** Outstanding options with no exercise windows on the date, by plan. */
export function grantsWithoutWindows(pkg: Package, date: IsoDate) {
  const byPlan = new Map<string, EquityCompensationIssuance[]>()
  for (const { issuance, stockPlanId, outstanding } of snapshot(
    pkg,
    date,
  ).securities.values()) {
    if (
      !stockPlanId ||
      outstanding.isZero() ||
      !isOption(issuance) ||
      issuance.termination_exercise_windows.length
    ) {
      continue
    }
    const grants = byPlan.get(stockPlanId)
    if (grants) grants.push(issuance)
    else byPlan.set(stockPlanId, [issuance])
  }
  return byPlan
}

/**
 * The package with the plan's windows written onto those options (R-PLAN-10), and each
 * one before and after.
 */
export function applyPlanWindows(
  pkg: Package,
  planId: string,
  windows: readonly TerminationWindow[],
  date: IsoDate,
) {
  const grants = windows.length
    ? (grantsWithoutWindows(pkg, date).get(planId) ?? [])
    : []
  const changed = new Map(
    grants.map(before => [
      before.id,
      {
        before,
        after: { ...before, termination_exercise_windows: [...windows] },
      },
    ]),
  )
  return {
    package: changed.size
      ? {
          ...pkg,
          transactions: pkg.transactions.map(
            tx => changed.get(tx.id)?.after ?? tx,
          ),
        }
      : pkg,
    changed: [...changed.values()],
  }
}
