import { addDays, isIsoDate } from './dates.ts'
import { dec, isUnsignedDecimal } from './decimal.ts'
import { customIdTaken, isAcceptance, isRetraction } from './issue.ts'
import {
  issuanceKind,
  validateLedger,
  validateSecurityVesting,
  validateShareChange,
  type SecurityKind,
} from './ledger.ts'
import {
  exercisePriceKey,
  isIssuance,
  type IsoDate,
  type Monetary,
  type SecurityIssuance,
} from './ocf/index.ts'
import { EngineError, type Package } from './package.ts'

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

/** What an issuance's field holds, which decides how a form edits it. */
export type FieldType =
  | 'text'
  | 'date'
  | 'decimal'
  | 'percent'
  | 'stakeholder'
  | 'stockClass'
  | 'stockPlan'
  | 'vestingTerms'
  | 'issuanceType'
  | 'compensationType'

/** One editable field of an issued security. Values are text; empty means none. */
export interface IssuanceField {
  key: string
  label: string
  type: FieldType
  optional: boolean
}

export interface FieldChange {
  key: string
  label: string
  before: string
  after: string
}

type Loose = Record<string, unknown>

interface Lens extends IssuanceField {
  kinds: SecurityKind[]
  supports?(tx: Loose): boolean
  get(tx: Loose): string
  set(tx: Loose, value: string): void
}

const ALL: SecurityKind[] = [
  'stock',
  'equity_compensation',
  'convertible',
  'warrant',
]

const text = (value: unknown) => (typeof value === 'string' ? value : '')

const currencyOf = (tx: Loose) =>
  [
    'share_price',
    'exercise_price',
    'base_price',
    'investment_amount',
    'purchase_price',
  ]
    .map(key => (tx[key] as Monetary | undefined)?.currency)
    .find(Boolean) ?? 'USD'

const monetary = (tx: Loose, key: string) => tx[key] as Monetary | undefined

const setAmount = (tx: Loose, key: string, value: string, issuance = tx) => {
  if (value) {
    tx[key] = {
      amount: value,
      currency: monetary(tx, key)?.currency ?? currencyOf(issuance),
    }
  } else delete tx[key]
}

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
  set: (tx, value) => {
    if (value) tx[key] = value
    else delete tx[key]
  },
})

const money = (
  key: string,
  label: string,
  kinds: SecurityKind[],
  optional = false,
): Lens => ({
  key,
  label,
  type: 'decimal',
  kinds,
  optional,
  get: tx => monetary(tx, key)?.amount ?? '',
  set: (tx, value) => setAmount(tx, key, value),
})

const safeMechanism = (tx: Loose) => {
  const mechanisms = (
    tx['conversion_triggers'] as
      { conversion_right?: { conversion_mechanism?: Loose } }[] | undefined
  )
    ?.map(t => t.conversion_right?.conversion_mechanism)
    .filter(m => m?.['type'] === 'SAFE_CONVERSION')
  return mechanisms?.length === 1 ? mechanisms[0] : undefined
}

const hasSafeTerms = (tx: Loose) => !!safeMechanism(tx)

const LENSES: Lens[] = [
  field('custom_id', 'ID', 'text', ALL),
  field('date', 'Issue date', 'date', ALL),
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
    ),
    get: tx =>
      monetary(tx, exercisePriceKey(tx['compensation_type']))?.amount ?? '',
    set: (tx, value) =>
      setAmount(tx, exercisePriceKey(tx['compensation_type']), value),
  },
  money('investment_amount', 'Investment', ['convertible']),
  money('purchase_price', 'Purchase price', ['warrant']),
  {
    key: 'cap',
    label: 'Valuation cap',
    type: 'decimal',
    kinds: ['convertible'],
    optional: true,
    supports: hasSafeTerms,
    get: tx =>
      monetary(safeMechanism(tx)!, 'conversion_valuation_cap')?.amount ?? '',
    set: (tx, value) =>
      setAmount(safeMechanism(tx)!, 'conversion_valuation_cap', value, tx),
  },
  {
    key: 'discount',
    label: 'Discount (%)',
    type: 'percent',
    kinds: ['convertible'],
    optional: true,
    supports: hasSafeTerms,
    get: tx => {
      const discount = text(safeMechanism(tx)!['conversion_discount'])
      return discount ? dec(discount).mul(100).toFixed() : ''
    },
    set: (tx, value) => {
      const mechanism = safeMechanism(tx)!
      if (value)
        mechanism['conversion_discount'] = dec(value).div(100).toFixed()
      else delete mechanism['conversion_discount']
    },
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

/** The fields of an issued security that can be modified, with its current values. */
export function issuanceFields(
  issuance: SecurityIssuance,
): (IssuanceField & { value: string })[] {
  return lensesFor(issuance).map(({ key, label, type, optional, get }) => ({
    key,
    label,
    type,
    optional,
    value: get(issuance as unknown as Loose),
  }))
}

/**
 * The package with one issued security modified in place, and what changed. Amount edits keep
 * their currency. An acceptance cannot move to a different stakeholder. A retracted grant's
 * vesting is checked on its last visible day. The caller validates OCF and folds the result.
 */
export function modifyIssuance(
  pkg: Package,
  securityId: string,
  changes: Record<string, string>,
): {
  package: Package
  before: SecurityIssuance
  after: SecurityIssuance
  changes: FieldChange[]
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
  const after = JSON.parse(JSON.stringify(before)) as Loose
  const original = before as unknown as Loose
  for (const lens of lenses) {
    if (!Object.hasOwn(changes, lens.key)) continue
    const value = changes[lens.key]!.trim()
    if (value === lens.get(original)) continue
    if (!value && !lens.optional)
      throw new EngineError(`${lens.label} is required`)
    if (value && lens.type === 'date' && !isIsoDate(value)) {
      throw new EngineError(`${lens.label} must be a date`)
    }
    if (
      value &&
      (lens.type === 'decimal' || lens.type === 'percent') &&
      !isUnsignedDecimal(value)
    ) {
      throw new EngineError(`${lens.label} must be a number`)
    }
    lens.set(after, value)
  }
  const changed = lenses.flatMap(({ key, label, get }) => {
    const old = get(original)
    const value = get(after)
    return old === value ? [] : [{ key, label, before: old, after: value }]
  })
  if (!changed.length) throw new EngineError('Nothing changed')
  const modified = after as unknown as SecurityIssuance
  if (
    modified.custom_id !== before.custom_id &&
    customIdTaken(pkg, modified.custom_id)
  ) {
    throw new EngineError(`${modified.custom_id} is already in use`)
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
  const next = {
    ...pkg,
    transactions: pkg.transactions.map((tx, i) =>
      i === index ? modified : tx,
    ),
  }
  const retraction = pkg.transactions.find(
    tx =>
      isRetraction(tx) && 'security_id' in tx && tx.security_id === securityId,
  )
  if (retraction && modified.date < retraction.date) {
    validateSecurityVesting(next, securityId, addDays(retraction.date, -1))
  }
  return { package: next, before, after: modified, changes: changed }
}

/** Why the modification can't be saved, or undefined when the ledger still folds with it. */
export function modificationProblem(
  pkg: Package,
  securityId: string,
  changes: Record<string, string>,
  today: IsoDate,
): string | undefined {
  try {
    const next = modifyIssuance(pkg, securityId, changes).package
    validateLedger(next, today)
    validateShareChange(pkg, next)
    return undefined
  } catch (error) {
    if (error instanceof EngineError) return error.message
    throw error
  }
}
