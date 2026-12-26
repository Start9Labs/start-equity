import { isIsoDate } from './dates.ts'
import {
  dec,
  type Decimal,
  isUnsignedDecimal,
  NUMERIC_DECIMAL_PLACES,
  scaleByRatio,
} from './decimal.ts'
import { documentsFor, referenceOf } from './documents.ts'
import { acceptance, customIdTaken, isAcceptance } from './issue.ts'
import { transactionTypeLabel } from './labels.ts'
import {
  accelerable,
  poolReturnFor,
  ratioConversionRight,
  requireOwnVesting,
  returnsFromRemoval,
  snapshot,
  validateAppendedVesting,
  vestedBalanceId,
  type Security,
  type SecurityKind,
  type Snapshot,
} from './ledger.ts'
import {
  effectiveVestingTermsId,
  isSecurityTransaction,
  relatedSecurityIds,
  type ConvertibleConversion,
  type ConvertibleIssuance,
  type IsoDate,
  type Monetary,
  type Ratio,
  type StockConversion,
  type StockIssuance,
  type Transaction,
} from './ocf/index.ts'
import {
  EngineError,
  engineProblem,
  issuanceOf,
  withTransactions,
  type Package,
} from './package.ts'
import {
  vestedRepurchaseBalance,
  type VestedRepurchaseBalance,
} from './stock-balance.ts'
import { recordedVestingDate, securityVestingTransactions } from './vesting.ts'

/** Mints the ID of each object a builder adds. */
export type NewId = () => string

export const dateOf = (date: string): IsoDate => {
  if (!isIsoDate(date)) throw new EngineError('Enter a date')
  return date
}

export const positive = (value: string, label: string): Decimal => {
  if (!isUnsignedDecimal(value) || dec(value).isZero()) {
    throw new EngineError(`${label} must be a positive number`)
  }
  return dec(value)
}

export const wholeShares = (value: string, label: string) => {
  const shares = positive(value, label)
  if (!shares.isInteger())
    throw new EngineError(`${label} must be a whole number`)
  return shares
}

const QUANTITY_LABELS = { quantity: 'Shares', amount: 'Amount' } as const

type QuantityField = keyof typeof QUANTITY_LABELS

/** The field and label for a quantity in the security's units. */
export function recordQuantity(kind: SecurityKind) {
  const field: QuantityField = kind === 'convertible' ? 'amount' : 'quantity'
  return { field, label: QUANTITY_LABELS[field] }
}

const quantityOf = (value: string, field: QuantityField = 'quantity') =>
  positive(value, QUANTITY_LABELS[field])

/** Options to exercise, before checking what is exercisable. */
export function optionCount(value: string, label: string): Decimal {
  const quantity = positive(value.trim(), label)
  if (quantity.decimalPlaces() > NUMERIC_DECIMAL_PLACES) {
    throw new EngineError(
      `${label} must have at most ${NUMERIC_DECIMAL_PLACES} decimal places`,
    )
  }
  return quantity
}

const required = (value: string, label: string): string => {
  const text = value.trim()
  if (!text) throw new EngineError(`${label} is required`)
  return text
}

/** The security as of the date, which must have something outstanding then. */
function outstandingOn(
  pkg: Package,
  securityId: string,
  date: IsoDate,
  state?: Snapshot,
) {
  const issuance = issuanceOf(pkg, securityId)
  if (!issuance) throw new EngineError(`No security ${securityId}`)
  if (date < issuance.date) {
    throw new EngineError(`The security was issued on ${issuance.date}`)
  }
  const security = (state ?? snapshot(pkg, date)).securities.get(securityId)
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

/** A removal without a balance takes all unvested shares first. */
function removalQuantity(security: Security, value: string): string {
  const quantity = quantityOf(value, recordQuantity(security.kind).field)
  within(quantity, security.outstanding, 'is outstanding')
  if (security.kind !== 'convertible' && quantity.lt(security.unvested)) {
    const stranded = security.unvested.minus(quantity)
    throw new EngineError(
      `This leaves ${stranded.toFixed()} unvested, which would never vest; include them`,
    )
  }
  return quantity.toFixed()
}

function sharePrice(value: string, currency: string) {
  const amount = value.trim()
  if (!isUnsignedDecimal(amount)) {
    throw new EngineError('Price per share must be a number')
  }
  return { amount, currency }
}

/**
 * A typed field of a recorded transaction: `quantity` in shares, `amount` of a convertible,
 * `options` to exercise, or a conversion's whole `shares`.
 */
export type RecordField =
  QuantityField | 'options' | 'shares' | 'price' | 'custom_id'

const FIELD_CHECKS: Record<
  RecordField,
  (pkg: Package, value: string) => unknown
> = {
  quantity: (_pkg, value) => quantityOf(value),
  amount: (_pkg, value) => quantityOf(value, 'amount'),
  options: (_pkg, value) => optionCount(value, 'Shares'),
  shares: (_pkg, value) => wholeShares(value, 'Shares'),
  price: (_pkg, value) => sharePrice(value, ''),
  custom_id: (pkg, value) => newCertificateId(pkg, value),
}

/** Why one typed value would be refused, before any check against the ledger. */
export function recordFieldProblem(
  pkg: Package,
  field: RecordField,
  value: string,
): string | undefined {
  return engineProblem(() => FIELD_CHECKS[field](pkg, value))
}

export const newCertificateId = (
  pkg: Package,
  value: string,
  reserved?: ReadonlySet<string>,
) => {
  const customId = required(value, 'New certificate ID')
  if (reserved?.has(customId) || customIdTaken(pkg, customId)) {
    throw new EngineError(
      `New certificate ID must be unique. ${customId} is already in use.`,
    )
  }
  return customId
}

const withPoolReturn = (
  removal: ShareRemoval,
  planId: string | undefined,
): Transaction[] =>
  planId ? [removal, poolReturnFor(removal, planId)] : [removal]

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
  const quantity = quantityOf(input.quantity)
  within(quantity, security.vested, 'vested shares can be transferred')
  const price = sharePrice(input.price, source.share_price.currency)
  const customId = newCertificateId(pkg, input.customId)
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
  /** Price per share in the transaction date's share units. */
  price: Monetary
  consideration: string
  /** Plan securities only. */
  returnToPool: boolean
  /** Vested shares only, the rest kept on a balance certificate with this ID. */
  vestedOnly?: { balanceCustomId: string }
}

/**
 * The company buys back shares, ending the security's vesting. A repurchase takes
 * unvested shares first; one of vested shares alone keeps the rest on a balance.
 */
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
  const price = sharePrice(input.price.amount, input.price.currency)
  const consideration = input.consideration.trim()
  const removal = {
    id: newId(),
    object_type: 'TX_STOCK_REPURCHASE' as const,
    security_id: security.id,
    date,
    price,
    ...(consideration && { consideration_text: consideration }),
  }
  const planId = input.returnToPool ? security.stockPlanId : undefined
  if (!input.vestedOnly || security.unvested.isZero()) {
    return withPoolReturn(
      { ...removal, quantity: removalQuantity(security, input.quantity) },
      planId,
    )
  }
  const quantity = quantityOf(input.quantity)
  const balance = vestedRepurchaseBalance(
    pkg,
    security,
    source.share_price,
    quantity,
    date,
  )
  if ('problem' in balance) throw new EngineError(balance.problem)
  const certificate = balanceCertificate(
    security,
    source,
    date,
    newCertificateId(pkg, input.vestedOnly.balanceCustomId),
    balance,
    vestedBalanceId(removal.id),
    newId,
  )
  const transactions = [
    certificate,
    ...(security.accepted
      ? [
          acceptance(
            { id: certificate.security_id, kind: 'stock' },
            newId(),
            date,
          ),
        ]
      : []),
    ...withPoolReturn(
      {
        ...removal,
        quantity: quantity.toFixed(),
        balance_security_id: certificate.security_id,
      },
      planId,
    ),
  ]
  validateAppendedVesting(
    pkg,
    withTransactions(pkg, transactions),
    transactions,
  )
  return transactions
}

function balanceCertificate(
  security: Security,
  source: StockIssuance,
  date: IsoDate,
  customId: string,
  balance: VestedRepurchaseBalance,
  id: string,
  newId: NewId,
): StockIssuance {
  const { stock_plan_id, issuance_type } = source
  return {
    id,
    object_type: 'TX_STOCK_ISSUANCE',
    security_id: newId(),
    custom_id: customId,
    date,
    stakeholder_id: security.stakeholderId,
    stock_class_id: source.stock_class_id,
    ...(stock_plan_id && { stock_plan_id }),
    ...(issuance_type && { issuance_type }),
    security_law_exemptions: source.security_law_exemptions,
    stock_legend_ids: source.stock_legend_ids,
    ...balance,
  }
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
  const transactions = securityVestingTransactions(pkg.transactions, securityId)
  return terms.vesting_conditions.flatMap(condition => {
    const { type } = condition.trigger
    if (type !== 'VESTING_START_DATE' && type !== 'VESTING_EVENT') return []
    const date = recordedVestingDate(
      transactions,
      condition.id,
      vestingTriggerType(type),
    )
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

const vestingTriggerType = (type: PendingCondition['type']) =>
  type === 'VESTING_START_DATE' ? 'TX_VESTING_START' : 'TX_VESTING_EVENT'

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
    object_type: vestingTriggerType(condition.type),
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
  const issuance = issuanceOf(pkg, securityId)
  if (!issuance) throw new EngineError(`No security ${securityId}`)
  if (date < issuance.date) {
    throw new EngineError(`The security was issued on ${issuance.date}`)
  }
  const state = snapshot(pkg, date)
  const security = state.securities.get(securityId)!
  if (security.kind === 'convertible') {
    throw new EngineError('A convertible does not vest')
  }
  requireOwnVesting(security, state.securities)
  if (security.vestingStopped && date > security.vestingStopped) {
    throw new EngineError(`Vesting stopped on ${security.vestingStopped}`)
  }
  const limit = accelerable(security, state)
  if (limit.isZero())
    throw new EngineError(`Nothing of it is unvested on ${date}`)
  const quantity = quantityOf(input.quantity)
  within(quantity, limit, 'is unvested')
  const tx: Transaction = {
    id: newId(),
    object_type: 'TX_VESTING_ACCELERATION',
    security_id: securityId,
    date,
    quantity: quantity.toFixed(),
    reason_text: required(input.reason, 'Reason'),
  }
  validateAppendedVesting(pkg, withTransactions(pkg, [tx]), [tx])
  return tx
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
        `${'custom_id' in tx ? tx.custom_id : `The ${transactionTypeLabel(tx.object_type).toLowerCase()}`} has documents attached`,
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

/** The class and effective ratio named by the stock's conversion right. */
export function conversionTarget(
  pkg: Package,
  securityId: string,
  state: Snapshot,
): { stockClassId: string; ratio: Ratio } | undefined {
  const security = state.securities.get(securityId)
  if (security?.kind !== 'stock') return undefined
  const cls = pkg.stockClasses.find(c => c.id === security.stockClassId)!
  const stockClassId = ratioConversionRight(cls)?.converts_to_stock_class_id
  if (!stockClassId) return undefined
  return {
    stockClassId,
    ratio: state.stockClasses.get(cls.id)!.conversionRatio,
  }
}

function conversionIssuance(
  pkg: Package,
  security: Security,
  input: {
    date: IsoDate
    stockClassId: string
    shares: Decimal
    price: string
    currency: string
    customId: string
  },
  newId: NewId,
): StockIssuance {
  const security_id = newId()
  return {
    id: newId(),
    object_type: 'TX_STOCK_ISSUANCE',
    security_id,
    custom_id: newCertificateId(pkg, input.customId),
    date: input.date,
    stakeholder_id: security.stakeholderId,
    stock_class_id: input.stockClassId,
    ...(security.stockPlanId && { stock_plan_id: security.stockPlanId }),
    quantity: input.shares.toFixed(),
    share_price: sharePrice(input.price, input.currency),
    security_law_exemptions: [],
    stock_legend_ids: [],
  }
}

export interface StockConversionInput {
  date: string
  quantity: string
  /** Per share of the new class, in the security's currency. */
  price: string
  customId: string
}

/** Converts vested stock into the class its conversion right names, at the class's ratio on the date. */
export function stockConversion(
  pkg: Package,
  securityId: string,
  input: StockConversionInput,
  newId: NewId,
): [StockIssuance, StockConversion] {
  const date = dateOf(input.date)
  const before = snapshot(pkg, date)
  const security = outstandingOn(pkg, securityId, date, before)
  const target = conversionTarget(pkg, securityId, before)
  const source = security.issuance
  if (!target || source.object_type !== 'TX_STOCK_ISSUANCE') {
    throw new EngineError('Its class does not convert into another class')
  }
  if (!before.stockClasses.has(target.stockClassId)) {
    throw new EngineError(
      `The class it converts into isn't approved on ${date}`,
    )
  }
  const quantity = quantityOf(input.quantity)
  within(quantity, security.vested, 'vested shares can be converted')
  const shares = scaleByRatio(quantity, target.ratio)
  if (!shares.isInteger()) {
    throw new EngineError(
      `${quantity.toFixed()} converts to ${shares.toFixed()}, a fraction of a share`,
    )
  }
  const issued = conversionIssuance(
    pkg,
    security,
    {
      ...input,
      date,
      stockClassId: target.stockClassId,
      shares,
      currency: source.share_price.currency,
    },
    newId,
  )
  const transactions: [StockIssuance, StockConversion] = [
    issued,
    {
      id: newId(),
      object_type: 'TX_STOCK_CONVERSION',
      security_id: security.id,
      date,
      quantity_converted: quantity.toFixed(),
      resulting_security_ids: [issued.security_id],
    },
  ]
  validateAppendedVesting(
    pkg,
    withTransactions(pkg, transactions),
    transactions,
  )
  return transactions
}

export interface ConvertibleConversionInput {
  date: string
  triggerId: string
  stockClassId: string
  shares: string
  /** Per share, in the convertible's currency. */
  price: string
  customId: string
  reason: string
}

/** Classes approved on the selected date that the trigger permits. */
export function convertibleClasses(
  state: Snapshot,
  trigger?: ConvertibleIssuance['conversion_triggers'][number],
): string[] {
  if (!trigger) return []
  const stockClassId = trigger.conversion_right.converts_to_stock_class_id
  if (stockClassId) {
    return state.stockClasses.has(stockClassId) ? [stockClassId] : []
  }
  return [...state.stockClasses.keys()]
}

/** Converts all of a convertible, preserving the trigger's named class and investment currency. */
export function convertibleConversion(
  pkg: Package,
  securityId: string,
  input: ConvertibleConversionInput,
  newId: NewId,
): [StockIssuance, ConvertibleConversion] {
  const date = dateOf(input.date)
  const before = snapshot(pkg, date)
  const security = outstandingOn(pkg, securityId, date, before)
  const { issuance } = security
  if (issuance.object_type !== 'TX_CONVERTIBLE_ISSUANCE') {
    throw new EngineError('Only a convertible converts this way')
  }
  const trigger = issuance.conversion_triggers.find(
    t => t.trigger_id === input.triggerId,
  )
  if (!trigger) throw new EngineError('Choose the trigger it converts under')
  if (!convertibleClasses(before, trigger).includes(input.stockClassId)) {
    throw new EngineError(
      `Choose a class the trigger permits and that was approved by ${date}`,
    )
  }
  const shares = wholeShares(input.shares, 'Shares')
  const issued = conversionIssuance(
    pkg,
    security,
    { ...input, date, shares, currency: issuance.investment_amount.currency },
    newId,
  )
  return [
    issued,
    {
      id: newId(),
      object_type: 'TX_CONVERTIBLE_CONVERSION',
      security_id: security.id,
      date,
      trigger_id: input.triggerId,
      reason_text: required(input.reason, 'Reason'),
      quantity_converted: security.outstanding.toFixed(),
      resulting_security_ids: [issued.security_id],
    },
  ]
}
