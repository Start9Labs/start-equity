import { isIsoDate, isPeriodType } from './dates.ts'
import { dec, isUnsignedDecimal } from './decimal.ts'
import {
  customIdTaken,
  draftDayWindows,
  nextCustomId,
  safeConversionTriggers,
  warrantExerciseTriggers,
} from './issue.ts'
import {
  isoGrantFailures,
  isoGrantField,
  isoGrantFieldProblem,
} from './iso-grant.ts'
import { issuanceKind, optionStockClass, type SecurityKind } from './ledger.ts'
import {
  exercisePriceKey,
  isIssuance,
  isOptionType,
  isSar,
  type CompensationType,
  type ConvertibleIssuance,
  type IsoDate,
  type SecurityIssuance,
  type StockIssuanceType,
  type TerminationWindow,
  type VestingStart,
} from './ocf/index.ts'
import {
  isDayCount,
  noteConversionTriggers,
  setMaturityDate,
  type DayCount,
} from './note.ts'
import { EngineError, type Package } from './package.ts'
import { vestingStartConditions } from './vesting.ts'
import {
  isTerminationType,
  windowPeriodProblem,
  windowProblemText,
  windowsProblem,
} from './windows.ts'

const PREFIXES: Record<SecurityKind, string> = {
  stock: 'CS-',
  equity_compensation: 'OPT-',
  convertible: 'SAFE-',
  warrant: 'W-',
}

/** An exercise window with its period as typed. */
export type DraftWindow = Omit<TerminationWindow, 'period'> & { period: string }

/** The windows for a new draft without plan terms. */
export const defaultDraftWindows = () => draftDayWindows('90')

/** Editable fields, including empty or unfinished values. Not an OCF transaction. */
export interface DraftValue {
  kind: SecurityKind
  stakeholder_id: string
  custom_id: string
  date: string
  currency: string
  quantity: string
  price: string
  stock_class_id: string
  stock_plan_id: string
  vesting_terms_id: string
  issuance_type: StockIssuanceType | ''
  compensation_type: CompensationType
  expiration_date: string
  windows: DraftWindow[]
  /** Options only: exercisable before vesting. Absent on older drafts. */
  early_exercisable?: boolean
  purchase_price: string
  cap: string
  discount: string
  timing: 'POST_MONEY' | 'PRE_MONEY'
  mfn: boolean
  seniority: string
  /** Convertibles only. Absent on older drafts, which are SAFEs. */
  convertible_type?: 'SAFE' | 'NOTE'
  /** Notes only: the yearly rate in percent, or empty for no interest. */
  interest_rate?: string
  day_count?: DayCount
  maturity_date?: string
  /** The signing service's template to send once issued, or empty for none. Absent on older drafts. */
  agreement_template?: string
  /** When vesting starts, or empty for the issue date. Absent on older drafts. */
  vesting_start?: string
}

const ADDED_FIELDS: ReadonlySet<string> = new Set([
  'early_exercisable',
  'convertible_type',
  'interest_rate',
  'day_count',
  'maturity_date',
  'agreement_template',
  'vesting_start',
] satisfies (keyof DraftValue)[])

export const emptyDraft = (
  kind: SecurityKind,
  currency: string,
): DraftValue => ({
  kind,
  stakeholder_id: '',
  custom_id: '',
  date: '',
  currency,
  quantity: '',
  price: '',
  stock_class_id: '',
  stock_plan_id: '',
  vesting_terms_id: '',
  issuance_type: '',
  compensation_type: 'OPTION_NSO',
  expiration_date: '',
  windows: defaultDraftWindows(),
  early_exercisable: false,
  purchase_price: '0',
  cap: '',
  discount: '',
  timing: 'POST_MONEY',
  mfn: false,
  seniority: '1',
  convertible_type: 'SAFE',
  interest_rate: '',
  day_count: 'ACTUAL_365',
  maturity_date: '',
  agreement_template: '',
  vesting_start: '',
})

export const isDraftKind = (kind: unknown): kind is SecurityKind =>
  typeof kind === 'string' && Object.hasOwn(PREFIXES, kind)

/** Whether the fields can be reopened as a draft, regardless of readiness. */
export function isDraftValue(value: unknown): value is DraftValue {
  if (!value || typeof value !== 'object') return false
  const fields = value as Record<string, unknown>
  const {
    kind,
    issuance_type,
    compensation_type,
    timing,
    convertible_type,
    day_count,
  } = fields
  return (
    isDraftKind(kind) &&
    (issuance_type === '' ||
      issuance_type === 'RSA' ||
      issuance_type === 'FOUNDERS_STOCK') &&
    (isOptionType(compensation_type) ||
      compensation_type === 'RSU' ||
      isSar(compensation_type)) &&
    (timing === 'PRE_MONEY' || timing === 'POST_MONEY') &&
    [undefined, 'SAFE', 'NOTE'].includes(convertible_type as undefined) &&
    (day_count === undefined || isDayCount(day_count)) &&
    Array.isArray(fields['windows']) &&
    fields['windows'].every(
      w =>
        isTerminationType(w?.reason) &&
        typeof w.period === 'string' &&
        isPeriodType(w.period_type) &&
        Object.keys(w).length === 3,
    ) &&
    Object.entries(emptyDraft(kind, '')).every(
      ([key, initial]) =>
        typeof fields[key] === typeof initial ||
        (ADDED_FIELDS.has(key) && fields[key] === undefined),
    )
  )
}

const whole = (value: string) =>
  /^\d+$/.test(value) && Number.isSafeInteger(Number(value))

/** Whether the draft is a convertible note rather than a SAFE. */
export const isNoteDraft = ({
  kind,
  convertible_type,
}: Pick<DraftValue, 'kind' | 'convertible_type'>) =>
  kind === 'convertible' && convertible_type === 'NOTE'

/** NaN for incomplete or non-whole input. */
export const draftPeriod = (value: string): number =>
  whole(value) ? Number(value) : NaN

/** The windows with their periods as numbers. */
export const draftWindows = (windows: readonly DraftWindow[]) =>
  windows.map(w => ({ ...w, period: draftPeriod(w.period) }))

/** The label of a draft's price, which its kind and award type name. */
export const draftPriceLabel = ({
  kind,
  compensation_type,
}: Pick<DraftValue, 'kind' | 'compensation_type'>) =>
  kind === 'stock'
    ? 'Price per share'
    : kind === 'convertible'
      ? 'Investment'
      : kind === 'equity_compensation' && isSar(compensation_type)
        ? 'Base price'
        : 'Exercise price'

const dateProblem = (label: string, value: string, required: boolean) =>
  !value
    ? required && `${label} is required`
    : !isIsoDate(value) && `${label} must be a date`

/** An editable field, or the exercise window of a termination type. */
export type DraftField =
  Exclude<keyof DraftValue, 'kind' | 'windows'> | TerminationWindow['reason']

function checkDraftIso(
  pkg: Package,
  v: DraftValue,
  problems: Partial<Record<DraftField, string>>,
): void {
  if (v.compensation_type !== 'OPTION_ISO') return
  if (
    (['stakeholder_id', 'date', 'currency', 'price'] as const).some(
      field => problems[field],
    )
  )
    return
  const failures = isoGrantFailures(pkg, {
    stakeholderId: v.stakeholder_id,
    date: v.date,
    stockClassId: optionStockClass(pkg.stockPlans, {
      stockClassId: v.stock_class_id || undefined,
      stockPlanId: v.stock_plan_id || undefined,
    }),
    price: { amount: v.price, currency: v.currency },
    priceSplits: { numerator: '1', denominator: '1' },
    expiration: v.expiration_date,
  })
  for (const failure of failures) {
    const field =
      isoGrantField(failure) === 'price' ? 'price' : 'expiration_date'
    problems[field] ??= isoGrantFieldProblem(
      failure,
      field === 'price' ? draftPriceLabel(v) : 'Expires',
      'Issue it as an NSO instead.',
    )
  }
}

/** The conditions a draft's vesting start dates, empty when its schedule has none. */
export const draftStartConditions = (
  pkg: Package,
  { kind, vesting_terms_id }: Pick<DraftValue, 'kind' | 'vesting_terms_id'>,
) =>
  kind === 'stock' || kind === 'equity_compensation'
    ? vestingStartConditions(
        pkg.vestingTerms.find(t => t.id === vesting_terms_id),
      )
    : []

function draftVestingStartProblem(pkg: Package, v: DraftValue): string | false {
  const start = v.vesting_start
  if (!start || !draftStartConditions(pkg, v).length) return false
  return (
    dateProblem('Vesting start', start, false) ||
    (isIsoDate(v.date) &&
      start > v.date &&
      'Vesting start must be on or before the issue date')
  )
}

/** Why each editable field would stop the draft issuing, in form order, before any ledger checks. */
export function draftFieldProblems(
  pkg: Package,
  v: DraftValue,
): Partial<Record<DraftField, string>> {
  const problems: Partial<Record<DraftField, string>> = {}
  const check = (field: DraftField, problem: string | false) => {
    if (problem) problems[field] = problem
  }
  check('stakeholder_id', !v.stakeholder_id && 'Holder is required')
  check('date', dateProblem('Issue date', v.date, true))
  check(
    'custom_id',
    !!v.custom_id &&
      customIdTaken(pkg, v.custom_id) &&
      `ID must be unique. ${v.custom_id} is already in use.`,
  )
  check(
    'currency',
    !/^[A-Z]{3}$/.test(v.currency) && 'Currency must be a three-letter code',
  )
  check(
    'quantity',
    v.kind !== 'convertible' &&
      !isUnsignedDecimal(v.quantity) &&
      'Quantity must be a number',
  )
  const needsPrice =
    v.kind === 'stock' ||
    v.kind === 'convertible' ||
    (v.kind === 'equity_compensation' && v.compensation_type !== 'RSU')
  check(
    'price',
    (needsPrice || !!v.price) &&
      !isUnsignedDecimal(v.price) &&
      `${draftPriceLabel(v)} must be a number`,
  )
  check(
    'stock_class_id',
    (v.kind === 'stock' || v.kind === 'warrant') &&
      !v.stock_class_id &&
      `${v.kind === 'warrant' ? 'Exercisable for' : 'Stock class'} is required`,
  )
  check('vesting_start', draftVestingStartProblem(pkg, v))
  if (v.kind === 'equity_compensation') {
    check('expiration_date', dateProblem('Expires', v.expiration_date, true))
    for (const window of draftWindows(v.windows)) {
      check(window.reason, windowPeriodProblem(window) ?? false)
    }
    checkDraftIso(pkg, v, problems)
  }
  if (v.kind === 'convertible') {
    check(
      'seniority',
      !whole(v.seniority) && 'Seniority must be a whole number',
    )
    check(
      'cap',
      !!v.cap && !isUnsignedDecimal(v.cap) && 'Valuation cap must be a number',
    )
    check(
      'discount',
      !!v.discount &&
        !isUnsignedDecimal(v.discount) &&
        'Discount (%) must be a number',
    )
    if (isNoteDraft(v)) {
      check(
        'interest_rate',
        !!v.interest_rate &&
          !isUnsignedDecimal(v.interest_rate) &&
          'Interest rate (%) must be a number',
      )
      const matures = v.maturity_date ?? ''
      check(
        'maturity_date',
        dateProblem('Maturity date', matures, false) ||
          (!!matures &&
            isIsoDate(v.date) &&
            matures <= v.date &&
            'Maturity date must be after the issue date'),
      )
    }
  }
  if (v.kind === 'warrant') {
    check(
      'purchase_price',
      !isUnsignedDecimal(v.purchase_price) && 'Purchase price must be a number',
    )
    check('expiration_date', dateProblem('Expires', v.expiration_date, false))
  }
  return problems
}

/** The current ID suggestion for a draft with no explicit custom ID. */
export function suggestedCustomId(
  pkg: Package,
  kind: SecurityKind,
  stockClassId: string,
  convertibleType: 'SAFE' | 'NOTE' = 'SAFE',
): string {
  const stockClass =
    kind === 'stock' && pkg.stockClasses.find(c => c.id === stockClassId)
  if (stockClass) return nextCustomId(pkg, stockClass.default_id_prefix)
  const latest = pkg.transactions.findLast(
    tx =>
      isIssuance(tx) &&
      issuanceKind(tx) === kind &&
      (tx.object_type !== 'TX_CONVERTIBLE_ISSUANCE' ||
        (tx.convertible_type === 'NOTE') === (convertibleType === 'NOTE')),
  )
  const prefix =
    latest && 'custom_id' in latest ? latest.custom_id.replace(/\d+$/, '') : ''
  return nextCustomId(
    pkg,
    prefix ||
      (kind === 'convertible' && convertibleType === 'NOTE'
        ? 'NOTE-'
        : PREFIXES[kind]),
  )
}

/** The candidate issuance for editable fields, with its board approval (R-BOARD-3). The caller validates OCF and folds the appended ledger. */
export function draftIssuance(
  pkg: Package,
  securityId: string,
  v: DraftValue,
  approvedOn?: IsoDate | null,
): SecurityIssuance {
  const [field, first] = Object.entries(draftFieldProblems(pkg, v))[0] ?? []
  const problem =
    (first && isTerminationType(field)
      ? windowProblemText(field, first)
      : first) ??
    (v.kind === 'equity_compensation'
      ? windowsProblem(draftWindows(v.windows))
      : undefined)
  if (problem !== undefined) throw new EngineError(problem)
  if (approvedOn && v.date < approvedOn)
    throw new EngineError(
      `It was approved on ${approvedOn}. Set the issue date to that day.`,
    )
  const custom_id =
    v.custom_id ||
    suggestedCustomId(pkg, v.kind, v.stock_class_id, v.convertible_type)
  const money = (amount: string) => ({ amount, currency: v.currency })
  const base = {
    id: `tx-${securityId}`,
    security_id: securityId,
    custom_id,
    date: v.date,
    stakeholder_id: v.stakeholder_id,
    security_law_exemptions: [],
    ...(approvedOn && { board_approval_date: approvedOn }),
  }
  const vesting = v.vesting_terms_id
    ? { vesting_terms_id: v.vesting_terms_id }
    : {}
  const plan = v.stock_plan_id ? { stock_plan_id: v.stock_plan_id } : {}
  switch (v.kind) {
    case 'stock':
      return {
        ...base,
        ...plan,
        ...vesting,
        object_type: 'TX_STOCK_ISSUANCE',
        stock_class_id: v.stock_class_id,
        ...(v.issuance_type && { issuance_type: v.issuance_type }),
        quantity: v.quantity,
        share_price: money(v.price),
        stock_legend_ids: [],
      }
    case 'equity_compensation':
      return {
        ...base,
        ...plan,
        ...vesting,
        object_type: 'TX_EQUITY_COMPENSATION_ISSUANCE',
        compensation_type: v.compensation_type,
        ...(v.stock_class_id && { stock_class_id: v.stock_class_id }),
        quantity: v.quantity,
        ...(v.price && {
          [exercisePriceKey(v.compensation_type)]: money(v.price),
        }),
        expiration_date: v.expiration_date,
        termination_exercise_windows: draftWindows(v.windows),
        ...(v.early_exercisable &&
          isOptionType(v.compensation_type) && { early_exercisable: true }),
      }
    case 'convertible': {
      const terms = {
        mfn: v.mfn,
        ...(v.cap && { cap: money(v.cap) }),
        ...(v.discount && { discount: dec(v.discount).div(100).toFixed() }),
      }
      const note = isNoteDraft(v)
      const issuance: ConvertibleIssuance = {
        ...base,
        object_type: 'TX_CONVERTIBLE_ISSUANCE',
        convertible_type: note ? 'NOTE' : 'SAFE',
        investment_amount: money(v.price),
        seniority: Number(v.seniority),
        conversion_triggers: note
          ? noteConversionTriggers(securityId, {
              ...terms,
              from: v.date,
              dayCount: v.day_count ?? 'ACTUAL_365',
              ...(v.interest_rate && {
                rate: dec(v.interest_rate).div(100).toFixed(),
              }),
            })
          : safeConversionTriggers(securityId, { ...terms, timing: v.timing }),
      }
      if (note && v.maturity_date) {
        setMaturityDate(
          issuance as unknown as Record<string, unknown>,
          v.maturity_date,
        )
      }
      return issuance
    }
    case 'warrant':
      if (!pkg.stockClasses.some(c => c.id === v.stock_class_id)) {
        throw new EngineError('Choose a stock class for the warrant')
      }
      return {
        ...base,
        object_type: 'TX_WARRANT_ISSUANCE',
        quantity: v.quantity,
        purchase_price: money(v.purchase_price),
        ...(v.price && { exercise_price: money(v.price) }),
        ...(v.expiration_date && {
          warrant_expiration_date: v.expiration_date,
        }),
        exercise_triggers: warrantExerciseTriggers(
          securityId,
          v.quantity,
          v.stock_class_id,
        ),
      }
  }
}

/** The draft's issuance, then the vesting start it sets apart from the issue date (R-VEST-13). */
export function draftTransactions(
  pkg: Package,
  securityId: string,
  v: DraftValue,
  approvedOn?: IsoDate | null,
): [SecurityIssuance, ...VestingStart[]] {
  const issuance = draftIssuance(pkg, securityId, v, approvedOn)
  const date = v.vesting_start
  if (!date || date === v.date) return [issuance]
  return [
    issuance,
    ...draftStartConditions(pkg, v).map(({ id }): VestingStart => ({
      id: `tx-${securityId}-start-${id}`,
      object_type: 'TX_VESTING_START',
      security_id: securityId,
      date,
      vesting_condition_id: id,
    })),
  ]
}
