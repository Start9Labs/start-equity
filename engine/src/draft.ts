import { isIsoDate, isPeriodType } from './dates.ts'
import { dec, isUnsignedDecimal } from './decimal.ts'
import {
  customIdTaken,
  draftDayWindows,
  nextCustomId,
  safeConversionTriggers,
  warrantExerciseTriggers,
} from './issue.ts'
import { issuanceKind, type SecurityKind } from './ledger.ts'
import {
  exercisePriceKey,
  isIssuance,
  isOptionType,
  isSar,
  type CompensationType,
  type SecurityIssuance,
  type StockIssuanceType,
  type TerminationWindow,
} from './ocf/index.ts'
import { EngineError, type Package } from './package.ts'
import { isTerminationType, windowsProblem } from './termination.ts'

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
}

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
})

export const isDraftKind = (kind: unknown): kind is SecurityKind =>
  typeof kind === 'string' && Object.hasOwn(PREFIXES, kind)

/** Whether the fields can be reopened as a draft, regardless of readiness. */
export function isDraftValue(value: unknown): value is DraftValue {
  if (!value || typeof value !== 'object') return false
  const fields = value as Record<string, unknown>
  const { kind, issuance_type, compensation_type, timing } = fields
  return (
    isDraftKind(kind) &&
    (issuance_type === '' ||
      issuance_type === 'RSA' ||
      issuance_type === 'FOUNDERS_STOCK') &&
    (isOptionType(compensation_type) ||
      compensation_type === 'RSU' ||
      isSar(compensation_type)) &&
    (timing === 'PRE_MONEY' || timing === 'POST_MONEY') &&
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
        (key === 'early_exercisable' && fields[key] === undefined),
    )
  )
}

const whole = (value: string) =>
  /^\d+$/.test(value) && Number.isSafeInteger(Number(value))

/** NaN for incomplete or non-whole input. */
export const draftPeriod = (value: string): number =>
  whole(value) ? Number(value) : NaN

/** The windows with their periods as numbers. */
export const draftWindows = (windows: readonly DraftWindow[]) =>
  windows.map(w => ({ ...w, period: draftPeriod(w.period) }))

/** The first incomplete or invalid editable field, before any ledger checks. */
export function draftInputProblem(v: DraftValue): string | undefined {
  if (!v.stakeholder_id) return 'Choose a holder'
  if (!isIsoDate(v.date)) return 'Enter an issue date'
  if (!/^[A-Z]{3}$/.test(v.currency))
    return 'Enter a three-letter currency code'
  if (v.kind !== 'convertible' && !isUnsignedDecimal(v.quantity))
    return 'Enter a decimal quantity'
  const needsPrice =
    v.kind === 'stock' ||
    v.kind === 'convertible' ||
    (v.kind === 'equity_compensation' && v.compensation_type !== 'RSU')
  if ((needsPrice || v.price) && !isUnsignedDecimal(v.price))
    return 'Enter a decimal price or investment amount'
  if ((v.kind === 'stock' || v.kind === 'warrant') && !v.stock_class_id)
    return 'Choose a stock class'
  if (v.kind === 'equity_compensation') {
    if (!isIsoDate(v.expiration_date)) return 'Enter an expiration date'
    const problem = windowsProblem(draftWindows(v.windows))
    if (problem !== undefined) return problem
  }
  if (v.kind === 'convertible') {
    if (!whole(v.seniority)) return 'Enter whole-number seniority'
    if (v.cap && !isUnsignedDecimal(v.cap))
      return 'Enter a decimal valuation cap'
    if (v.discount && !isUnsignedDecimal(v.discount))
      return 'Enter a decimal discount percentage'
  }
  if (v.kind === 'warrant') {
    if (!isUnsignedDecimal(v.purchase_price))
      return 'Enter a decimal purchase price'
    if (v.expiration_date && !isIsoDate(v.expiration_date))
      return 'Enter a valid expiration date'
  }
  return undefined
}

/** The current ID suggestion for a draft with no explicit custom ID. */
export function suggestedCustomId(
  pkg: Package,
  kind: SecurityKind,
  stockClassId: string,
): string {
  const stockClass =
    kind === 'stock' && pkg.stockClasses.find(c => c.id === stockClassId)
  if (stockClass) return nextCustomId(pkg, stockClass.default_id_prefix)
  const latest = pkg.transactions.findLast(
    tx => isIssuance(tx) && issuanceKind(tx) === kind,
  )
  const prefix =
    latest && 'custom_id' in latest ? latest.custom_id.replace(/\d+$/, '') : ''
  return nextCustomId(pkg, prefix || PREFIXES[kind])
}

/** The candidate issuance for editable fields. The caller validates OCF and folds the appended ledger. */
export function draftIssuance(
  pkg: Package,
  securityId: string,
  v: DraftValue,
): SecurityIssuance {
  const problem = draftInputProblem(v)
  if (problem !== undefined) throw new EngineError(problem)
  const custom_id =
    v.custom_id || suggestedCustomId(pkg, v.kind, v.stock_class_id)
  if (customIdTaken(pkg, custom_id)) {
    throw new EngineError(`${custom_id} is already in use`)
  }
  const money = (amount: string) => ({ amount, currency: v.currency })
  const base = {
    id: `tx-${securityId}`,
    security_id: securityId,
    custom_id,
    date: v.date,
    stakeholder_id: v.stakeholder_id,
    security_law_exemptions: [],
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
    case 'convertible':
      return {
        ...base,
        object_type: 'TX_CONVERTIBLE_ISSUANCE',
        convertible_type: 'SAFE',
        investment_amount: money(v.price),
        seniority: Number(v.seniority),
        conversion_triggers: safeConversionTriggers(securityId, {
          timing: v.timing,
          mfn: v.mfn,
          ...(v.cap && { cap: money(v.cap) }),
          ...(v.discount && { discount: dec(v.discount).div(100).toFixed() }),
        }),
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
