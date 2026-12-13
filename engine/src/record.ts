import { isIsoDate } from './dates.ts'
import { dec, type Decimal, isUnsignedDecimal } from './decimal.ts'
import { documentsFor, referenceOf } from './documents.ts'
import { customIdTaken, isAcceptance } from './issue.ts'
import {
  poolReturnFor,
  returnsFromRemoval,
  snapshot,
  validateAppendedVesting,
  type Security,
} from './ledger.ts'
import {
  effectiveVestingTermsId,
  isSecurityTransaction,
  relatedSecurityIds,
  type IsoDate,
  type StockIssuance,
  type Transaction,
} from './ocf/index.ts'
import {
  EngineError,
  issuanceOf,
  withTransactions,
  type Package,
} from './package.ts'

/** Mints the ID of each object a builder adds. */
export type NewId = () => string

const dateOf = (date: string): IsoDate => {
  if (!isIsoDate(date)) throw new EngineError('Enter a date')
  return date
}

const positive = (value: string, label: string): Decimal => {
  if (!isUnsignedDecimal(value) || dec(value).isZero()) {
    throw new EngineError(`${label} must be a positive number`)
  }
  return dec(value)
}

const required = (value: string, label: string): string => {
  const text = value.trim()
  if (!text) throw new EngineError(`${label} is required`)
  return text
}

/** The security as of the date, which must have something outstanding then. */
function outstandingOn(pkg: Package, securityId: string, date: IsoDate) {
  const issuance = issuanceOf(pkg, securityId)
  if (!issuance) throw new EngineError(`No security ${securityId}`)
  if (date < issuance.date) {
    throw new EngineError(`The security was issued on ${issuance.date}`)
  }
  const security = snapshot(pkg, date).securities.get(securityId)
  if (!security || security.outstanding.isZero()) {
    throw new EngineError(`Nothing of it is outstanding on ${date}`)
  }
  return security
}

function vestingOn(pkg: Package, securityId: string, date: IsoDate) {
  const security = outstandingOn(pkg, securityId, date)
  if (security.vestingStopped && date > security.vestingStopped) {
    throw new EngineError(`Vesting stopped on ${security.vestingStopped}`)
  }
  return security
}

const within = (quantity: Decimal, limit: Decimal, what: string) => {
  if (quantity.gt(limit)) {
    throw new EngineError(`Only ${limit.toFixed()} ${what}`)
  }
}

/** A removal without a balance security must take every unvested share. */
function removalQuantity(security: Security, value: string): string {
  const quantity = positive(value, 'Quantity')
  within(quantity, security.outstanding, 'is outstanding')
  if (security.kind !== 'convertible' && quantity.lt(security.unvested)) {
    const stranded = security.unvested.minus(quantity)
    throw new EngineError(
      `This leaves ${stranded.toFixed()} unvested, which would never vest; include them`,
    )
  }
  return quantity.toFixed()
}

function sharePrice(source: StockIssuance, value: string) {
  const amount = value.trim()
  if (!isUnsignedDecimal(amount)) {
    throw new EngineError('Price per share must be a number')
  }
  return { amount, currency: source.share_price.currency }
}

const withPoolReturn = (
  removal: ShareRemoval,
  planId: string | undefined,
): Transaction[] =>
  planId
    ? [removal, poolReturnFor(removal, planId, 'Returned to the pool')]
    : [removal]

export interface TransferInput {
  date: string
  stakeholderId: string
  quantity: string
  /** Per share, in the security's currency. */
  price: string
  customId: string
  consideration: string
}

/** A transfer of vested shares to another stakeholder, who holds them in a new certificate. */
export function transferStock(
  pkg: Package,
  securityId: string,
  input: TransferInput,
  newId: NewId,
): Transaction[] {
  const date = dateOf(input.date)
  const security = outstandingOn(pkg, securityId, date)
  const source = security.issuance
  if (source.object_type !== 'TX_STOCK_ISSUANCE') {
    throw new EngineError('Only stock can be transferred')
  }
  if (!pkg.stakeholders.some(s => s.id === input.stakeholderId)) {
    throw new EngineError('Choose who receives the shares')
  }
  if (input.stakeholderId === security.stakeholderId) {
    throw new EngineError('The shares already belong to that stakeholder')
  }
  const quantity = positive(input.quantity, 'Quantity')
  within(quantity, security.vested, 'vested shares can be transferred')
  const price = sharePrice(source, input.price)
  const customId = required(input.customId, 'Certificate ID')
  if (customIdTaken(pkg, customId)) {
    throw new EngineError(`${customId} is already in use`)
  }
  const consideration = input.consideration.trim()
  const resulting = newId()
  const transactions: Transaction[] = [
    {
      id: newId(),
      object_type: 'TX_STOCK_ISSUANCE',
      security_id: resulting,
      custom_id: customId,
      date,
      stakeholder_id: input.stakeholderId,
      stock_class_id: source.stock_class_id,
      ...(security.stockPlanId && { stock_plan_id: security.stockPlanId }),
      quantity: quantity.toFixed(),
      share_price: price,
      security_law_exemptions: [],
      stock_legend_ids: source.stock_legend_ids,
    },
    {
      id: newId(),
      object_type: 'TX_STOCK_TRANSFER',
      security_id: security.id,
      date,
      quantity: quantity.toFixed(),
      resulting_security_ids: [resulting],
      ...(consideration && { consideration_text: consideration }),
    },
  ]
  validateAppendedVesting(
    pkg,
    withTransactions(pkg, transactions),
    transactions,
  )
  return transactions
}

export interface CancellationInput {
  date: string
  /** Shares, or for a convertible the amount, in its currency. */
  quantity: string
  reason: string
  /** Plan securities only. */
  returnToPool: boolean
}

const CANCELLATION = {
  stock: 'TX_STOCK_CANCELLATION',
  equity_compensation: 'TX_EQUITY_COMPENSATION_CANCELLATION',
  warrant: 'TX_WARRANT_CANCELLATION',
} as const

/** Cancels all or part of what is outstanding, ending the security's vesting. */
export function cancellation(
  pkg: Package,
  securityId: string,
  input: CancellationInput,
  newId: NewId,
): Transaction[] {
  const date = dateOf(input.date)
  const security = outstandingOn(pkg, securityId, date)
  const quantity = removalQuantity(security, input.quantity)
  const reason_text = required(input.reason, 'Reason')
  const base = { id: newId(), security_id: security.id, date, reason_text }
  if (security.kind === 'convertible') {
    return [
      {
        ...base,
        object_type: 'TX_CONVERTIBLE_CANCELLATION',
        amount: { amount: quantity, currency: security.currency! },
      },
    ]
  }
  return withPoolReturn(
    { ...base, object_type: CANCELLATION[security.kind], quantity },
    input.returnToPool ? security.stockPlanId : undefined,
  )
}

export interface RepurchaseInput {
  date: string
  quantity: string
  /** Per share, in the security's currency. */
  price: string
  consideration: string
  /** Plan securities only. */
  returnToPool: boolean
}

/** The company buys back shares, ending the security's vesting. */
export function repurchase(
  pkg: Package,
  securityId: string,
  input: RepurchaseInput,
  newId: NewId,
): Transaction[] {
  const date = dateOf(input.date)
  const security = outstandingOn(pkg, securityId, date)
  const source = security.issuance
  if (source.object_type !== 'TX_STOCK_ISSUANCE') {
    throw new EngineError('Only stock can be repurchased')
  }
  const quantity = removalQuantity(security, input.quantity)
  const price = sharePrice(source, input.price)
  const consideration = input.consideration.trim()
  return withPoolReturn(
    {
      id: newId(),
      object_type: 'TX_STOCK_REPURCHASE',
      security_id: security.id,
      date,
      quantity,
      price,
      ...(consideration && { consideration_text: consideration }),
    },
    input.returnToPool ? security.stockPlanId : undefined,
  )
}

/** A vesting condition the security's terms leave to a recorded date. */
export interface PendingCondition {
  id: string
  type: 'VESTING_START_DATE' | 'VESTING_EVENT'
  description?: string
  /** When it was recorded, if it has been; an unrecorded start is the issue date. */
  recorded?: IsoDate
}

/** The start and event conditions of the security's vesting terms. */
export function recordedConditions(
  pkg: Package,
  securityId: string,
): PendingCondition[] {
  const issuance = issuanceOf(pkg, securityId)
  const termsId = issuance && effectiveVestingTermsId(issuance)
  const terms = pkg.vestingTerms.find(t => t.id === termsId)
  if (!terms) return []
  const recorded = new Map(
    pkg.transactions.flatMap(tx =>
      (tx.object_type === 'TX_VESTING_START' ||
        tx.object_type === 'TX_VESTING_EVENT') &&
      tx.security_id === securityId
        ? [[tx.vesting_condition_id, tx.date] as const]
        : [],
    ),
  )
  return terms.vesting_conditions.flatMap(condition => {
    const { type } = condition.trigger
    if (type !== 'VESTING_START_DATE' && type !== 'VESTING_EVENT') return []
    const date = recorded.get(condition.id)
    return [
      {
        id: condition.id,
        type,
        ...(condition.description && { description: condition.description }),
        ...(date && { recorded: date }),
      },
    ]
  })
}

/** Records the date a start or event condition was met. */
export function vestingTrigger(
  pkg: Package,
  securityId: string,
  input: { conditionId: string; date: string },
  newId: NewId,
): Transaction {
  const date = dateOf(input.date)
  const condition = recordedConditions(pkg, securityId).find(
    c => c.id === input.conditionId,
  )
  if (!condition) throw new EngineError('Choose a vesting condition')
  if (condition.recorded) {
    throw new EngineError(`It was recorded on ${condition.recorded}`)
  }
  // A start may precede the issue date.
  if (condition.type === 'VESTING_EVENT') vestingOn(pkg, securityId, date)
  const tx: Transaction = {
    id: newId(),
    object_type:
      condition.type === 'VESTING_START_DATE'
        ? 'TX_VESTING_START'
        : 'TX_VESTING_EVENT',
    security_id: securityId,
    date,
    vesting_condition_id: condition.id,
  }
  validateAppendedVesting(pkg, withTransactions(pkg, [tx]), [tx])
  return tx
}

/** Vests unvested shares early. */
export function vestingAcceleration(
  pkg: Package,
  securityId: string,
  input: { date: string; quantity: string; reason: string },
  newId: NewId,
): Transaction {
  const date = dateOf(input.date)
  const security = vestingOn(pkg, securityId, date)
  if (security.kind === 'convertible') {
    throw new EngineError('A convertible does not vest')
  }
  const quantity = positive(input.quantity, 'Quantity')
  within(quantity, security.unvested, 'is unvested')
  return {
    id: newId(),
    object_type: 'TX_VESTING_ACCELERATION',
    security_id: securityId,
    date,
    quantity: quantity.toFixed(),
    reason_text: required(input.reason, 'Reason'),
  }
}

const REMOVAL_TYPES = [
  'TX_STOCK_CANCELLATION',
  'TX_EQUITY_COMPENSATION_CANCELLATION',
  'TX_PLAN_SECURITY_CANCELLATION',
  'TX_WARRANT_CANCELLATION',
  'TX_CONVERTIBLE_CANCELLATION',
  'TX_STOCK_REPURCHASE',
] as const

type RemovalType = (typeof REMOVAL_TYPES)[number]
type Removal = Extract<Transaction, { object_type: RemovalType }>
type ShareRemoval = Exclude<
  Removal,
  { object_type: 'TX_CONVERTIBLE_CANCELLATION' }
>
const REVERSIBLE = new Set<string>(REMOVAL_TYPES)

/** Whether this type supports reversal, before checking dependencies. */
export function isReversible(tx: Transaction): tx is Removal
export function isReversible(tx: { object_type: string }): boolean
export function isReversible(tx: { object_type: string }): boolean {
  return REVERSIBLE.has(tx.object_type)
}

function removableBalance(pkg: Package, removal: Removal, balanceId: string) {
  const balance = issuanceOf(pkg, balanceId)
  if (!balance) throw new EngineError(`No security ${balanceId}`)
  const label = balance.custom_id
  const own = pkg.transactions.filter(
    tx =>
      tx !== balance &&
      tx !== removal &&
      isSecurityTransaction(tx) &&
      (tx.security_id === balanceId ||
        relatedSecurityIds(tx).includes(balanceId)),
  )
  if (own.some(isAcceptance)) {
    throw new EngineError(
      `${label}, the certificate for the rest, has been accepted`,
    )
  }
  if (own.length) {
    throw new EngineError(
      `${label}, the certificate for the rest, has transactions of its own`,
    )
  }
  if (pkg.financings.some(f => f.issuance_ids.includes(balance.id))) {
    throw new EngineError(`${label} belongs to a financing`)
  }
  return balance
}

/** Reverses a removal and its dependents without deleting independent entries. */
export function reverseRemoval(pkg: Package, transactionId: string) {
  const removal = pkg.transactions.find(tx => tx.id === transactionId)
  if (!removal || !isReversible(removal)) {
    throw new EngineError('Only a cancellation or repurchase can be reversed')
  }
  const removed = new Set<Transaction>([removal])
  if (removal.object_type !== 'TX_CONVERTIBLE_CANCELLATION') {
    for (const tx of returnsFromRemoval(pkg, removal)) removed.add(tx)
  }
  if (removal.balance_security_id) {
    removed.add(removableBalance(pkg, removal, removal.balance_security_id))
  }
  for (const tx of removed) {
    if (documentsFor(pkg, referenceOf(tx)).length) {
      throw new EngineError(
        `${'custom_id' in tx ? tx.custom_id : tx.id} has documents attached`,
      )
    }
  }
  return {
    removal,
    package: {
      ...pkg,
      transactions: pkg.transactions.filter(tx => !removed.has(tx)),
    },
    removed: pkg.transactions.filter(tx => removed.has(tx)),
  }
}
