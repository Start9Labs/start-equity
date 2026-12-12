import { isIsoDate } from './dates.ts'
import { dec } from './decimal.ts'
import {
  issuanceKind,
  ledgerEnd,
  snapshot,
  type SecurityKind,
} from './ledger.ts'
import {
  isIssuance,
  isSar,
  type IsoDate,
  type Monetary,
  type SecurityIssuance,
} from './ocf/index.ts'
import { EngineError, type Package } from './package.ts'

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

/** The currency of the issuance's first amount. */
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

const field = (
  key: string,
  label: string,
  type: FieldType,
  kinds: SecurityKind[],
  optional = false,
  path = key,
): Lens => ({
  key,
  label,
  type,
  kinds,
  optional,
  get: tx => text(tx[path]),
  set: (tx, value) => {
    if (value) tx[path] = value
    else delete tx[path]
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
  get: tx => (tx[key] as Monetary | undefined)?.amount ?? '',
  set: (tx, value) => {
    if (value) tx[key] = { amount: value, currency: currencyOf(tx) }
    else delete tx[key]
  },
})

/** The first SAFE conversion mechanism in the issuance, if it has one. */
const safeMechanism = (tx: Loose) =>
  (
    tx['conversion_triggers'] as
      { conversion_right?: { conversion_mechanism?: Loose } }[] | undefined
  )
    ?.map(t => t.conversion_right?.conversion_mechanism)
    .find(m => m?.['type'] === 'SAFE_CONVERSION')

const LENSES: Lens[] = [
  field('custom_id', 'ID', 'text', ALL),
  field('date', 'Issue date', 'date', ALL),
  field('stakeholder_id', 'Holder', 'stakeholder', ALL),
  field('stock_class_id', 'Stock class', 'stockClass', ['stock']),
  field('issuance_type', 'Type', 'issuanceType', ['stock'], true),
  field('compensation_type', 'Type', 'compensationType', [
    'equity_compensation',
  ]),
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
      for (const trigger of (tx['exercise_triggers'] as
        | { conversion_right?: { conversion_mechanism?: Loose } }[]
        | undefined) ?? []) {
        const mechanism = trigger.conversion_right?.conversion_mechanism
        if (
          mechanism?.['type'] === 'FIXED_AMOUNT_CONVERSION' &&
          mechanism['converts_to_quantity'] === tx['quantity']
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
      ((tx['exercise_price'] ?? tx['base_price']) as Monetary | undefined)
        ?.amount ?? '',
    set: (tx, value) => {
      const key = isSar(tx['compensation_type'])
        ? 'base_price'
        : 'exercise_price'
      delete tx['exercise_price']
      delete tx['base_price']
      if (value) tx[key] = { amount: value, currency: currencyOf(tx) }
    },
  },
  money('investment_amount', 'Investment', ['convertible']),
  money('purchase_price', 'Purchase price', ['warrant']),
  {
    key: 'cap',
    label: 'Valuation cap',
    type: 'decimal',
    kinds: ['convertible'],
    optional: true,
    get: tx =>
      (safeMechanism(tx)?.['conversion_valuation_cap'] as Monetary | undefined)
        ?.amount ?? '',
    set: (tx, value) => {
      const mechanism = safeMechanism(tx)
      if (!mechanism)
        throw new EngineError('This convertible has no SAFE terms')
      if (value) {
        mechanism['conversion_valuation_cap'] = {
          amount: value,
          currency: currencyOf(tx),
        }
      } else delete mechanism['conversion_valuation_cap']
    },
  },
  {
    key: 'discount',
    label: 'Discount (%)',
    type: 'percent',
    kinds: ['convertible'],
    optional: true,
    get: tx => {
      const discount = text(safeMechanism(tx)?.['conversion_discount'])
      return discount ? dec(discount).mul(100).toFixed() : ''
    },
    set: (tx, value) => {
      const mechanism = safeMechanism(tx)
      if (!mechanism)
        throw new EngineError('This convertible has no SAFE terms')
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
  return LENSES.filter(lens => lens.kinds.includes(kind))
}

const DECIMAL = /^\d+(\.\d+)?$/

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
 * The package with one issued security modified in place, and what changed. Every OCF field the
 * changes don't name stays as it was; the caller validates OCF and folds the result.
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
  const lenses = new Map(lensesFor(before).map(lens => [lens.key, lens]))
  const after = JSON.parse(JSON.stringify(before)) as Loose
  const changed: FieldChange[] = []
  for (const [key, raw] of Object.entries(changes)) {
    const lens = lenses.get(key)
    if (!lens)
      throw new EngineError(`${key} can't be modified on this security`)
    const value = raw.trim()
    const old = lens.get(before as unknown as Loose)
    if (value === old) continue
    if (!value && !lens.optional)
      throw new EngineError(`${lens.label} is required`)
    if (value && lens.type === 'date' && !isIsoDate(value)) {
      throw new EngineError(`${lens.label} must be a date`)
    }
    if (
      value &&
      (lens.type === 'decimal' || lens.type === 'percent') &&
      !DECIMAL.test(value)
    ) {
      throw new EngineError(`${lens.label} must be a number`)
    }
    lens.set(after, value)
    changed.push({ key, label: lens.label, before: old, after: value })
  }
  if (!changed.length) throw new EngineError('Nothing changed')
  const customId = after['custom_id']
  if (
    pkg.transactions.some(
      (tx, i) => i !== index && 'custom_id' in tx && tx.custom_id === customId,
    )
  ) {
    throw new EngineError(`${String(customId)} is already in use`)
  }
  const modified = after as unknown as SecurityIssuance
  return {
    package: {
      ...pkg,
      transactions: pkg.transactions.map((tx, i) =>
        i === index ? modified : tx,
      ),
    },
    before,
    after: modified,
    changes: changed,
  }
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
    snapshot(next, today)
    snapshot(next, ledgerEnd(next, today))
    return undefined
  } catch (error) {
    if (error instanceof EngineError) return error.message
    throw error
  }
}
