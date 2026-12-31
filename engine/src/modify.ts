import { addDays, addMonths, earliest, isIsoDate } from './dates.ts'
import { dec } from './decimal.ts'
import {
  changedFields,
  checkField,
  monetary,
  setMonetaryAmount,
  setText,
  text,
  type FieldChange,
  type Loose,
} from './edit-fields.ts'
import { checkExerciseDeadline, pastExpiration } from './exercise.ts'
import { customIdTaken, isAcceptance, isRetraction } from './issue.ts'
import {
  issuanceKind,
  snapshot,
  validateGrantRestrictions,
  validateLedger,
  validateSecurityVesting,
  validateShareChange,
  validateVestedRepurchases,
  type SecurityKind,
} from './ledger.ts'
import { isoDisqualification, setIsoDisqualification } from './iso.ts'
import {
  isoGrantFailures,
  isoGrantField,
  isoGrantFieldProblem,
  isoGrantReason,
  securityIsoTerms,
} from './iso-grant.ts'
import {
  exercisePriceKey,
  isEquityCompensationExercise,
  isIsoOption,
  isIssuance,
  isOption,
  isOptionType,
  terminationReason,
  type ConvertibleIssuance,
  type EquityCompensationIssuance,
  type IsoDate,
  type Monetary,
  type SecurityIssuance,
  type TerminationWindow,
} from './ocf/index.ts'
import {
  DAY_COUNTS,
  hasPlainInterest,
  isDayCount,
  isNoteIssuance,
  maturityDate,
  maturityDateProblem,
  noteMechanism,
  setMaturityDate,
  singleConversionMechanism,
  type DayCount,
} from './note.ts'
import {
  EngineError,
  engineProblem,
  issuanceOf,
  type Package,
} from './package.ts'
import { inTheMoney } from './valuation.ts'
import {
  describeWindows,
  extendedWindows,
  holderTerminations,
  isTerminationType,
  lastDayToExercise,
  windowPeriodProblem,
  windowsProblem,
  windowsValue,
} from './windows.ts'

export const MODIFICATION_REASONS = {
  clerical: 'Clerical error',
  amendment: 'Amendment',
} as const

export type ModificationReason = keyof typeof MODIFICATION_REASONS

/** Whether this value names a reason for modifying an issuance. */
export const isModificationReason = (
  value: unknown,
): value is ModificationReason =>
  typeof value === 'string' && Object.hasOwn(MODIFICATION_REASONS, value)

/** Why a modification is recorded, the UTC day it is saved, and when an amendment takes effect. */
export interface ModificationContext {
  /** Only an amendment changes terms (R-APPEND-17, R-APPEND-18); null before one is chosen. */
  reason: ModificationReason | null
  today: IsoDate
  /** Read only for an amendment; a clerical correction stands from the issue date (R-APPEND-15). */
  effective: string
}

/** Why an amendment's effective date is refused (R-APPEND-15). */
function effectiveDateProblem(
  { date: issued }: SecurityIssuance,
  { reason, today, effective }: ModificationContext,
  proposed?: string,
): string | undefined {
  if (reason !== 'amendment') return undefined
  if (!effective) return 'Effective date is required'
  if (!isIsoDate(effective)) return 'Effective date must be a date'
  if (effective > today)
    return `Effective date must be on or before today, ${today}`
  const issueDate = isIsoDate(proposed) && proposed > issued ? proposed : issued
  if (effective <= issueDate)
    return `Effective date must be after the issue date, ${issueDate}`
  return undefined
}

/** What an issuance's field holds, which decides how a form edits it. */
export type FieldType =
  | 'text'
  | 'date'
  | 'decimal'
  | 'whole'
  | 'percent'
  | 'stakeholder'
  | 'stockClass'
  | 'stockPlan'
  | 'vestingTerms'
  | 'issuanceType'
  | 'compensationType'
  | 'yesNo'
  | 'dayCount'
  | 'windows'

/** One editable field of an issued security. Values are text; empty means none. */
export interface IssuanceField {
  key: string
  label: string
  type: FieldType
  optional: boolean
}

export type { FieldChange } from './edit-fields.ts'

interface Lens extends IssuanceField {
  kinds: SecurityKind[]
  supports?(tx: Loose): boolean
  get(tx: Loose): string
  getMoney?(tx: Loose): Monetary | undefined
  describe?(tx: Loose): string
  set(tx: Loose, value: string): void
  /** Why a well-formed value is refused. */
  problem?(value: string, pkg: Package): string | undefined
  /** Why each part of the value is refused, by the key of the input that holds it. */
  problems?(value: string): Record<string, string>
}

const ALL: SecurityKind[] = [
  'stock',
  'equity_compensation',
  'convertible',
  'warrant',
]

const currencyOf = (tx: Loose) =>
  [
    'share_price',
    'exercise_price',
    'base_price',
    'investment_amount',
    'purchase_price',
  ]
    .map(key => monetary(tx, key)?.currency)
    .find(Boolean) ?? 'USD'

const setAmount = (tx: Loose, key: string, value: string, issuance = tx) =>
  setMonetaryAmount(tx, key, value, () => currencyOf(issuance))

const field = (
  key: string,
  label: string,
  type: FieldType,
  kinds: SecurityKind[],
  optional = false,
): Lens => ({
  key,
  label,
  type,
  kinds,
  optional,
  get: tx => text(tx[key]),
  set: (tx, value) => setText(tx, key, value),
})

const money = (
  key: string,
  label: string,
  kinds: SecurityKind[],
  optional = false,
  getMoney = (tx: Loose) => monetary(tx, key),
): Lens => ({
  key,
  label,
  type: 'decimal',
  kinds,
  optional,
  get: tx => getMoney(tx)?.amount ?? '',
  getMoney,
  set: (tx, value) => setAmount(tx, key, value),
})

const termsMechanism = (tx: Loose) =>
  tx['object_type'] === 'TX_CONVERTIBLE_ISSUANCE'
    ? singleConversionMechanism(tx as unknown as ConvertibleIssuance)
    : undefined

const hasConversionTerms = (tx: Loose) => !!termsMechanism(tx)

const plainNote = (tx: Loose) => {
  const mechanism = isNoteIssuance(tx) ? noteMechanism(tx) : undefined
  return mechanism && hasPlainInterest(mechanism) ? mechanism : undefined
}

const WINDOWS = 'termination_exercise_windows'

const windowsOf = (tx: Loose) =>
  (tx[WINDOWS] as TerminationWindow[] | undefined) ?? []

function windowProblems(value: string): Record<string, string> {
  let windows: unknown
  try {
    windows = JSON.parse(value)
  } catch {
    return { [WINDOWS]: 'Exercise windows must be a list' }
  }
  if (!Array.isArray(windows))
    return { [WINDOWS]: 'Exercise windows must be a list' }
  return Object.fromEntries(
    windows.flatMap((window: TerminationWindow) => {
      if (!isTerminationType(window?.reason))
        return [[WINDOWS, 'Exercise windows must name termination types']]
      const problem = windowPeriodProblem(window)
      return problem ? [[window.reason, problem]] : []
    }),
  )
}

function parseWindows(value: string): TerminationWindow[] {
  let windows: unknown
  try {
    windows = JSON.parse(value)
  } catch {
    throw new EngineError('Expected exercise windows')
  }
  const problem = windowsProblem(windows)
  if (problem !== undefined) throw new EngineError(problem)
  return JSON.parse(windowsValue(windows as TerminationWindow[]))
}

const LENSES: Lens[] = [
  {
    ...field('custom_id', 'ID', 'text', ALL),
    problem: (value, pkg) =>
      customIdTaken(pkg, value)
        ? `ID must be unique. ${value} is already in use.`
        : undefined,
  },
  {
    ...field('date', 'Issue date', 'date', ALL),
    set: (tx, value) => {
      const [rate] = plainNote(tx)?.interest_rates ?? []
      if (rate && rate.accrual_start_date === tx['date']) {
        rate.accrual_start_date = value
      }
      tx['date'] = value
    },
  },
  field('stakeholder_id', 'Holder', 'stakeholder', ALL),
  field('stock_class_id', 'Stock class', 'stockClass', ['stock']),
  field('issuance_type', 'Type', 'issuanceType', ['stock'], true),
  {
    // Type selects the price property before an amount is applied.
    ...field('compensation_type', 'Type', 'compensationType', [
      'equity_compensation',
    ]),
    set: (tx, value) => {
      const from = exercisePriceKey(tx['compensation_type'])
      const to = exercisePriceKey(value)
      if (from !== to && tx[from] !== undefined) {
        if (tx[to] !== undefined)
          throw new EngineError('This award has both a base and exercise price')
        tx[to] = tx[from]
        delete tx[from]
      }
      delete tx['option_grant_type']
      tx['compensation_type'] = value
    },
  },
  field(
    'stock_plan_id',
    'Plan',
    'stockPlan',
    ['stock', 'equity_compensation'],
    true,
  ),
  {
    ...field('quantity', 'Quantity', 'decimal', [
      'stock',
      'equity_compensation',
      'warrant',
    ]),
    set: (tx, value) => {
      const previous = text(tx['quantity'])
      for (const trigger of (tx['exercise_triggers'] as
        | { conversion_right?: { conversion_mechanism?: Loose } }[]
        | undefined) ?? []) {
        const mechanism = trigger.conversion_right?.conversion_mechanism
        if (mechanism?.['type'] !== 'FIXED_AMOUNT_CONVERSION') continue
        const quantity = mechanism['converts_to_quantity']
        if (
          previous &&
          typeof quantity === 'string' &&
          dec(quantity).eq(previous)
        ) {
          mechanism['converts_to_quantity'] = value
        }
      }
      tx['quantity'] = value
    },
  },
  money('share_price', 'Price per share', ['stock']),
  {
    ...money(
      'exercise_price',
      'Exercise price',
      ['equity_compensation', 'warrant'],
      true,
      tx => monetary(tx, exercisePriceKey(tx['compensation_type'])),
    ),
    set: (tx, value) =>
      setAmount(tx, exercisePriceKey(tx['compensation_type']), value),
  },
  money('investment_amount', 'Investment', ['convertible']),
  money('purchase_price', 'Purchase price', ['warrant']),
  {
    ...field('seniority', 'Seniority', 'whole', ['convertible']),
    get: tx => String(tx['seniority']),
    problem: value =>
      !Number.isSafeInteger(Number(value))
        ? `Seniority must be at most ${Number.MAX_SAFE_INTEGER}`
        : undefined,
    set: (tx, value) => {
      tx['seniority'] = Number(value)
    },
  },
  {
    ...money(
      'cap',
      'Valuation cap',
      ['convertible'],
      true,
      tx => termsMechanism(tx)?.conversion_valuation_cap,
    ),
    supports: hasConversionTerms,
    set: (tx, value) =>
      setAmount(
        termsMechanism(tx) as unknown as Loose,
        'conversion_valuation_cap',
        value,
        tx,
      ),
  },
  {
    key: 'discount',
    label: 'Discount (%)',
    type: 'percent',
    kinds: ['convertible'],
    optional: true,
    supports: hasConversionTerms,
    get: tx => {
      const discount = termsMechanism(tx)!.conversion_discount
      return discount ? dec(discount).mul(100).toFixed() : ''
    },
    set: (tx, value) => {
      const mechanism = termsMechanism(tx)!
      if (value) mechanism.conversion_discount = dec(value).div(100).toFixed()
      else delete mechanism.conversion_discount
    },
  },
  {
    ...field('mfn', 'Most favored nation', 'yesNo', ['convertible']),
    supports: hasConversionTerms,
    get: tx => (termsMechanism(tx)!.conversion_mfn ? 'yes' : 'no'),
    set: (tx, value) => {
      termsMechanism(tx)!.conversion_mfn = value === 'yes'
    },
  },
  {
    key: 'interest_rate',
    label: 'Interest rate (%)',
    type: 'percent',
    kinds: ['convertible'],
    optional: true,
    supports: tx => !!plainNote(tx),
    get: tx => {
      const rate = plainNote(tx)!.interest_rates[0]?.rate
      return rate ? dec(rate).mul(100).toFixed() : ''
    },
    set: (tx, value) => {
      const mechanism = plainNote(tx)!
      const [current] = mechanism.interest_rates
      mechanism.interest_rates = value
        ? [
            {
              rate: dec(value).div(100).toFixed(),
              accrual_start_date:
                current?.accrual_start_date ?? text(tx['date']),
            },
          ]
        : []
    },
  },
  {
    key: 'day_count',
    label: 'Interest accrues on',
    type: 'dayCount',
    kinds: ['convertible'],
    optional: false,
    supports: tx => !!plainNote(tx),
    get: tx => plainNote(tx)!.day_count_convention,
    describe: tx => DAY_COUNTS[plainNote(tx)!.day_count_convention],
    problem: value =>
      isDayCount(value)
        ? undefined
        : 'Interest accrues on must be one of its options',
    set: (tx, value) => {
      plainNote(tx)!.day_count_convention = value as DayCount
    },
  },
  {
    key: 'maturity_date',
    label: 'Maturity date',
    type: 'date',
    kinds: ['convertible'],
    optional: true,
    supports: isNoteIssuance,
    get: tx => maturityDate(tx) ?? '',
    set: setMaturityDate,
  },
  field(
    'vesting_terms_id',
    'Vesting',
    'vestingTerms',
    ['stock', 'equity_compensation'],
    true,
  ),
  {
    ...field(
      'expiration_date',
      'Expires',
      'date',
      ['equity_compensation'],
      true,
    ),
    set: (tx, value) => {
      tx['expiration_date'] = value || null
    },
  },
  {
    key: 'early_exercisable',
    label: 'Early exercisable',
    type: 'yesNo',
    kinds: ['equity_compensation'],
    optional: false,
    supports: tx => isOptionType(tx['compensation_type']),
    get: tx => (tx['early_exercisable'] ? 'yes' : 'no'),
    set: (tx, value) => {
      if (value === 'yes') tx['early_exercisable'] = true
      else delete tx['early_exercisable']
    },
  },
  {
    key: WINDOWS,
    label: 'Exercise windows',
    type: 'windows',
    kinds: ['equity_compensation'],
    optional: false,
    supports: tx => isOptionType(tx['compensation_type']),
    get: tx => windowsValue(windowsOf(tx)),
    describe: tx => describeWindows(windowsOf(tx)),
    set: (tx, value) => {
      tx[WINDOWS] = parseWindows(value)
    },
    problems: windowProblems,
  },
  {
    key: 'iso_disqualification_date',
    label: 'ISO disqualification date',
    type: 'date',
    kinds: ['equity_compensation'],
    optional: true,
    supports: tx => isIsoOption(tx as unknown as SecurityIssuance),
    get: tx => isoDisqualification(tx) ?? '',
    set: setIsoDisqualification,
  },
  field('warrant_expiration_date', 'Expires', 'date', ['warrant'], true),
  field('board_approval_date', 'Board approval', 'date', ALL, true),
  field('consideration_text', 'Consideration', 'text', ALL, true),
]

const lensesFor = (issuance: SecurityIssuance) => {
  const kind = issuanceKind(issuance)
  const tx = issuance as unknown as Loose
  return LENSES.filter(
    lens => lens.kinds.includes(kind) && (lens.supports?.(tx) ?? true),
  )
}

/** Monetary values carry the currency recorded on that field. */
export function issuanceFields(
  issuance: SecurityIssuance,
): (IssuanceField & { value: string; currency?: string })[] {
  const tx = issuance as unknown as Loose
  return lensesFor(issuance).map(
    ({ key, label, type, optional, get, getMoney }) => {
      const money = getMoney?.(tx)
      return {
        key,
        label,
        type,
        optional,
        value: money?.amount ?? get(tx),
        ...(money && { currency: money.currency }),
      }
    },
  )
}

/** The trimmed value when it changes the field, after checking it alone. */
function checkedChange(
  lens: Lens,
  value: string,
  pkg: Package,
  original: Loose,
): string | undefined {
  const trimmed = value.trim()
  if (trimmed === lens.get(original)) return undefined
  checkField(lens, trimmed)
  const problem = trimmed ? lens.problem?.(trimmed, pkg) : undefined
  if (problem) throw new EngineError(problem)
  return trimmed
}

/** The issuance with each changed value applied, after checking each alone. */
function patched(
  pkg: Package,
  before: SecurityIssuance,
  changes: Record<string, string>,
): Loose {
  const after = JSON.parse(JSON.stringify(before)) as Loose
  for (const lens of lensesFor(before)) {
    if (!Object.hasOwn(changes, lens.key)) continue
    const value = checkedChange(
      lens,
      changes[lens.key]!,
      pkg,
      before as unknown as Loose,
    )
    if (value !== undefined) lens.set(after, value)
  }
  return after
}

/** Why an individual changed value is refused, by the key of its input. */
export function issuanceFieldProblems(
  pkg: Package,
  issuance: SecurityIssuance,
  values: Record<string, string>,
): Record<string, string> {
  const original = issuance as unknown as Loose
  return Object.fromEntries(
    lensesFor(issuance).flatMap(lens => {
      if (!Object.hasOwn(values, lens.key)) return []
      const value = values[lens.key]!
      if (lens.problems && value.trim() !== lens.get(original))
        return Object.entries(lens.problems(value.trim()))
      const problem = engineProblem(() =>
        checkedChange(lens, value, pkg, original),
      )
      return problem ? [[lens.key, problem]] : []
    }),
  )
}

class ModificationFieldError extends EngineError {
  readonly key: string

  constructor(key: string, message: string) {
    super(message)
    this.key = key
  }
}

/**
 * The package with one issued security modified in place, what changed, and what the change
 * means. Amount edits keep their currency. An acceptance cannot move to a different stakeholder.
 * A retracted grant's vesting is checked on its last visible day. The caller validates OCF and
 * folds the result.
 */
export function modifyIssuance(
  pkg: Package,
  securityId: string,
  changes: Record<string, string>,
  context: ModificationContext,
): {
  package: Package
  before: SecurityIssuance
  after: SecurityIssuance
  changes: FieldChange[]
  notices: string[]
} {
  const index = pkg.transactions.findIndex(
    tx => isIssuance(tx) && tx.security_id === securityId,
  )
  const before = pkg.transactions[index] as SecurityIssuance | undefined
  if (!before) throw new EngineError(`no security ${securityId}`)
  const lenses = lensesFor(before)
  const allowed = new Set(lenses.map(lens => lens.key))
  for (const key of Object.keys(changes)) {
    if (!allowed.has(key))
      throw new EngineError(`${key} can't be modified on this security`)
  }
  const after = patched(pkg, before, changes)
  const modified = after as unknown as SecurityIssuance
  const effective = effectiveDateProblem(before, context, modified.date)
  if (effective) throw new ModificationFieldError('effectiveDate', effective)
  const next = {
    ...pkg,
    transactions: pkg.transactions.map((tx, i) =>
      i === index ? modified : tx,
    ),
  }
  const matures = maturityDate(modified)
  if (matures !== maturityDate(before) || modified.date !== before.date) {
    const problem = maturityDateProblem(modified.date, matures ?? '')
    if (problem) throw new ModificationFieldError('maturity_date', problem)
  }
  const review =
    isOption(before) && isOption(modified)
      ? reviewTerms(pkg, next, before, modified, context)
      : undefined
  if (isIsoOption(modified) && !(review?.extends && isIsoOption(before))) {
    checkIsoGrant(pkg, next, before, modified, context)
  }
  if (review?.disqualified) setIsoDisqualification(after, review.disqualified)
  const changed = changedFields(lenses, before as unknown as Loose, after)
  if (!changed.length) throw new EngineError('Nothing changed')
  if (
    isOption(before) &&
    before.early_exercisable &&
    !(isOption(modified) && modified.early_exercisable) &&
    pkg.transactions.some(tx => {
      if (!isEquityCompensationExercise(tx) || tx.security_id !== securityId)
        return false
      const { securities } = snapshot(pkg, tx.date)
      return tx.resulting_security_ids.some(id =>
        securities.get(id)?.unvested.gt(0),
      )
    })
  ) {
    throw new EngineError('This grant determines vesting for an early exercise')
  }
  if (
    modified.stakeholder_id !== before.stakeholder_id &&
    pkg.transactions.some(
      tx =>
        isAcceptance(tx) &&
        'security_id' in tx &&
        tx.security_id === securityId,
    )
  ) {
    throw new EngineError('An accepted security cannot change holder')
  }
  validateGrantRestrictions(pkg, next, securityId)
  const retraction = pkg.transactions.find(
    tx =>
      isRetraction(tx) && 'security_id' in tx && tx.security_id === securityId,
  )
  if (retraction && modified.date < retraction.date) {
    validateSecurityVesting(next, securityId, addDays(retraction.date, -1))
  }
  return {
    package: next,
    before,
    after: modified,
    changes: changed,
    notices: review?.notices ?? [],
  }
}

/** Refuses a last day to exercise that newly contradicts a recorded exercise or expiry (R-APPEND-16). */
function checkLastDay(
  pkg: Package,
  { security_id, custom_id }: EquityCompensationIssuance,
  before: IsoDate | null,
  after: IsoDate | null,
): void {
  checkExerciseDeadline(pkg, { security_id, custom_id }, before, after)
  const cancellation = pkg.transactions.find(
    tx =>
      'security_id' in tx &&
      tx.security_id === security_id &&
      tx.object_type.endsWith('_CANCELLATION') &&
      pastExpiration(before, tx.date) &&
      !pastExpiration(after, tx.date),
  )
  if (cancellation) {
    throw new EngineError(
      `${custom_id} was cancelled on ${cancellation.date}, after its last day to exercise. Reverse the cancellation before moving the last day past it.`,
    )
  }
}

const later = (a: IsoDate | null, b: IsoDate | null) =>
  b !== null && (a === null || a > b)

/** When the holder was last terminated on or before the date, unless a later status followed. */
function terminatedOn(
  pkg: Package,
  { stakeholder_id, date: granted }: EquityCompensationIssuance,
  date: IsoDate,
): IsoDate | undefined {
  const latest = pkg.transactions
    .flatMap(tx =>
      tx.object_type === 'CE_STAKEHOLDER_STATUS' &&
      tx.stakeholder_id === stakeholder_id &&
      tx.date <= date
        ? [tx]
        : [],
    )
    .sort((a, b) => a.date.localeCompare(b.date))
    .at(-1)
  return latest &&
    terminationReason(latest.new_status) &&
    latest.date >= granted
    ? latest.date
    : undefined
}

const NEW_GRANT = '26 CFR § 1.424-1(e)'
const EXTENSION_LIMIT = '26 CFR § 1.409A-1(b)(5)(v)(C)(1)'

const ISO_TERMS = [
  'compensation_type',
  'option_grant_type',
  'exercise_price',
  'date',
  'expiration_date',
  'stakeholder_id',
  'stock_class_id',
  'stock_plan_id',
] as const

/** Whether a change alters the terms used to test ISO grant conditions. */
export function isoGrantTermsChanged(
  before: SecurityIssuance,
  after: SecurityIssuance,
): boolean {
  const original = before as unknown as Loose
  const changed = after as unknown as Loose
  return ISO_TERMS.some(
    key => JSON.stringify(original[key]) !== JSON.stringify(changed[key]),
  )
}

/** The ISO grant conditions an issued option fails, tested as granted on the date. */
function grantFailures(pkg: Package, securityId: string, date: IsoDate) {
  const sec = snapshot(pkg, date).securities.get(securityId)
  if (!sec || !isOption(sec.issuance)) {
    throw new EngineError(`no option ${securityId} on ${date}`)
  }
  return isoGrantFailures(
    pkg,
    securityIsoTerms(pkg, { ...sec, issuance: sec.issuance }, date),
  )
}

/** Refuses a modification that makes an ISO fail a grant condition it met (R-APPEND-19). */
function checkIsoGrant(
  pkg: Package,
  proposed: Package,
  before: SecurityIssuance,
  after: EquityCompensationIssuance,
  { reason, effective }: ModificationContext,
): void {
  if (isIsoOption(before) && !isoGrantTermsChanged(before, after)) return
  if (reason === 'amendment' && !isIsoOption(before)) {
    throw new ModificationFieldError(
      'compensation_type',
      "Type can't become ISO by amendment. Cancel this option and issue a new ISO grant.",
    )
  }
  const price = isOption(before) ? before.exercise_price : undefined
  const newGrant =
    reason === 'amendment' &&
    !!price &&
    !!after.exercise_price &&
    dec(after.exercise_price.amount).lt(price.amount)
  const previousFailures = new Set(
    !newGrant && isIsoOption(before)
      ? grantFailures(pkg, before.security_id, before.date).map(f => f.rule)
      : [],
  )
  const failure = grantFailures(
    proposed,
    after.security_id,
    newGrant ? effective : after.date,
  ).find(f => !previousFailures.has(f.rule))
  if (!failure) return
  const key =
    isoGrantField(failure) === 'price' ? 'exercise_price' : 'expiration_date'
  throw new ModificationFieldError(
    key,
    isoGrantFieldProblem(
      failure,
      key === 'exercise_price' ? 'Exercise price' : 'Expires',
      isIsoOption(before) ? 'Make it an NSO instead.' : 'Keep it an NSO.',
    ),
  )
}

function reviewTerms(
  pkg: Package,
  proposed: Package,
  before: EquityCompensationIssuance,
  after: EquityCompensationIssuance,
  { reason, effective: date }: ModificationContext,
): { notices: string[]; disqualified?: IsoDate; extends?: true } {
  const notices: string[] = []
  const terminations = holderTerminations(
    pkg.transactions,
    after.stakeholder_id,
    after.date,
  )
  const lastBefore = lastDayToExercise(
    before,
    holderTerminations(pkg.transactions, before.stakeholder_id, before.date),
  )
  const lastAfter = lastDayToExercise(after, terminations)
  if (lastAfter !== lastBefore) {
    checkLastDay(pkg, before, lastBefore, lastAfter)
    if (terminations.length) {
      notices.push(
        lastAfter
          ? `The last day to exercise becomes ${lastAfter}${lastBefore ? `, from ${lastBefore}` : ''}.`
          : 'The option no longer has a last day to exercise.',
      )
    }
  }
  if (reason !== 'amendment') return { notices }
  const windows = extendedWindows(
    before.termination_exercise_windows,
    after.termination_exercise_windows,
  )
  const expiration = later(after.expiration_date, before.expiration_date)
  if (!windows.length && !expiration) return { notices }
  const key = expiration
    ? 'expiration_date'
    : (windows.find(type => terminations.some(t => t.type === type)) ??
      windows[0]!)
  const limit = reviewExtensionLimit(pkg, before, date, key, {
    previous: lastBefore,
    proposed: lastAfter,
  })
  if (limit) notices.push(limit)
  if (!isIsoOption(before) || !isIsoOption(after))
    return { notices, extends: true }
  const iso = reviewIsoExtension(proposed, after, date)
  if (iso) notices.push(iso.notice)
  return { notices, disqualified: iso?.disqualified, extends: true }
}

function reviewExtensionLimit(
  original: Package,
  grant: EquityCompensationIssuance,
  date: IsoDate,
  field: string,
  {
    previous,
    proposed,
  }: { previous: IsoDate | null; proposed: IsoDate | null },
): string | undefined {
  const tenYears = addMonths(grant.date, 120)
  const limit = grant.expiration_date
    ? earliest(grant.expiration_date, tenYears)
    : tenYears
  if (!later(proposed, limit) || !later(proposed, previous)) return undefined
  const money = inTheMoney(original, grant.security_id, date)
  if (money !== false) {
    const label = field === 'expiration_date' ? 'Expires' : 'Exercise within'
    const why =
      money === true
        ? `the option is in the money on ${date}`
        : `${money.problem}, so nothing shows the option is out of the money that day`
    throw new ModificationFieldError(
      field,
      `${label} must keep the last day to exercise on or before ${limit}, the earlier of the expiration before this change and ten years from the grant, because ${why} (${EXTENSION_LIMIT}).`,
    )
  }
  return `Taking the last day to exercise past ${limit} is a modification that counts as a new grant on ${date}, not an extension, because the option is out of the money that day (${EXTENSION_LIMIT}). Counsel should review it.`
}

function reviewIsoExtension(
  proposed: Package,
  grant: EquityCompensationIssuance,
  date: IsoDate,
): { disqualified?: IsoDate; notice: string } | undefined {
  const disqualified = isoDisqualification(grant)
  if (disqualified && disqualified < date) return undefined
  const terminated = terminatedOn(proposed, grant, date)
  const disqualify = (cause: string) => {
    const last = addDays(date, -1)
    return {
      disqualified: last,
      notice: `Extending an ISO's exercise period makes it a new grant on ${date} (${NEW_GRANT}). ${cause}, so exercises after ${last} are NSO exercises.`,
    }
  }
  if (terminated)
    return disqualify(
      `Its holder was terminated on ${terminated} and is not an employee on ${date}`,
    )
  const failures = grantFailures(proposed, grant.security_id, date)
  const cause = isoGrantReason(failures)
  if (cause) return disqualify(cause[0]!.toUpperCase() + cause.slice(1))
  const unknown = failures.find(f => 'problem' in f)
  return {
    notice: unknown
      ? `Extending an ISO's exercise period makes it a new grant on ${date} (${NEW_GRANT}), and ${unknown.problem}, so whether it stays an ISO can't be determined. Counsel should review it.`
      : `Extending an ISO's exercise period makes it a new ISO grant on ${date} (${NEW_GRANT}), and it stays an ISO only if it qualifies that day. Counsel should review it.`,
  }
}

type ModificationPreview =
  | {
      fieldProblems: Record<string, string>
      problem?: never
      notices?: never
      modified?: never
    }
  | {
      problem: string
      fieldProblems?: never
      notices?: never
      modified?: never
    }
  | {
      notices: string[]
      modified: { package: Package; after: SecurityIssuance }
      fieldProblems?: never
      problem?: never
    }

/** The validated modification and its notices, or why it cannot be saved. */
export function previewModification(
  pkg: Package,
  securityId: string,
  changes: Record<string, string>,
  context: ModificationContext,
): ModificationPreview {
  const issuance = issuanceOf(pkg, securityId)
  if (!issuance) return { problem: `no security ${securityId}` }
  const fieldProblems = issuanceFieldProblems(pkg, issuance, changes)
  const effective = effectiveDateProblem(
    issuance,
    context,
    changes['date']?.trim(),
  )
  if (effective) fieldProblems['effectiveDate'] = effective
  if (Object.keys(fieldProblems).length) return { fieldProblems }
  if (!Object.keys(changes).length)
    return { problem: 'Nothing has changed yet' }
  try {
    const {
      package: next,
      after,
      notices,
    } = modifyIssuance(pkg, securityId, changes, context)
    validateLedger(next, context.today)
    validateShareChange(pkg, next)
    validateVestedRepurchases(pkg, next)
    return { notices, modified: { package: next, after } }
  } catch (error) {
    if (error instanceof ModificationFieldError)
      return { fieldProblems: { [error.key]: error.message } }
    if (error instanceof EngineError) return { problem: error.message }
    throw error
  }
}
