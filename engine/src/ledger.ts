import { earliest } from './dates.ts'
import { dec, Decimal, numeric, scaleByRatio, sum, ZERO } from './decimal.ts'
import type {
  IsoDate,
  IssuerAuthorizedSharesAdjustment,
  Numeric,
  Ratio,
  SecurityIssuance,
  SecurityTransaction,
  StakeholderStatusChangeEvent,
  StockClass,
  StockClassAuthorizedSharesAdjustment,
  StockConversion,
  StockPlan,
  StockPlanPoolAdjustment,
  StockPlanReturnToPool,
  StockReissuance,
  StockRepurchase,
  Transaction,
  VestingTerms,
  VestingTransaction,
} from './ocf/index.ts'
import {
  effectiveVestingTermsId,
  explicitVestings,
  isEquityCompensationExercise,
  isIssuance,
  isOption,
  isSecurityTransaction,
  isVestingTransaction,
  relatedSecurityIds,
  terminationReason,
} from './ocf/index.ts'
import { EngineError, issuanceOf, type Package } from './package.ts'
import {
  calculateVestedBalance,
  type VestedRepurchaseBalance,
} from './stock-balance.ts'
import {
  issuanceVesting,
  vestedAsOf,
  vestingSchedule,
  type Tranche,
} from './vesting.ts'
import type { HolderTermination } from './windows.ts'

export type SecurityKind =
  'stock' | 'equity_compensation' | 'convertible' | 'warrant'

export type SecurityStatus =
  | 'outstanding'
  | 'transferred'
  | 'cancelled'
  | 'repurchased'
  | 'exercised'
  | 'converted'
  | 'released'
  | 'reissued'
  | 'retracted'

export interface Security {
  id: string
  kind: SecurityKind
  stakeholderId: string
  customId: string
  date: IsoDate
  issuance: SecurityIssuance
  /** First transaction naming this issuance as an output. */
  outputOf?: {
    transactionId: string
    continuation?: { securityId: string; exerciseDate?: IsoDate }
  }
  stockClassId?: string
  stockPlanId?: string
  /** Investment currency for a convertible. */
  currency?: string
  /** Issued shares in snapshot units; investment amount for a convertible. */
  quantity: Decimal
  outstanding: Decimal
  status: SecurityStatus
  /** Whether a transaction has taken any of the issued shares or amount. */
  consumed: boolean
  transferred: Decimal
  cancelled: Decimal
  repurchased: Decimal
  exercised: Decimal
  /** Stock shares converted out of the vested balance. */
  converted: Decimal
  /** Plan shares cancelled or repurchased from this security, pending an explicit pool return. */
  returnable: Decimal
  /** When the holder accepted it, as recorded by an OCF acceptance. */
  accepted?: IsoDate
  /** Splits applied since issuance; amounts recorded before one are scaled by it. */
  splits: { date: IsoDate; order: number; ratio: Ratio }[]
  /** The whole schedule; `vested` is what counts as of the snapshot date. */
  schedule: Tranche[]
  /** Last date on which the security can vest. */
  vestingStopped?: IsoDate
  /** Its holder's terminations from its issue date through the snapshot. */
  terminations: HolderTermination[]
  /** Early-exercised stock: the grant whose schedule vests it. */
  vestsWith?: string
  vested: Decimal
  unvested: Decimal
  transactions: SecurityTransaction[]
}

export interface Holding {
  stakeholderId: string
  /** Outstanding shares by stock class id. */
  stock: Map<string, Decimal>
  asConverted: Decimal
  equityCompensation: Decimal
  equityCompensationVested: Decimal
  warrants: Decimal
  /** Outstanding investment amounts by currency. */
  convertibles: Map<string, Decimal>
  fullyDiluted: Decimal
  /** Share of the fully diluted total. */
  ownership: Decimal
  /** Outstanding shares times each class's votes per share. */
  votes: Decimal
  /** Share of all votes. */
  voting: Decimal
}

export interface ClassState {
  authorized: Decimal | 'UNLIMITED' | 'NOT APPLICABLE'
  conversionRatio: Ratio
  votesPerShare: Decimal
  outstanding: Decimal
  asConverted: Decimal
}

export interface PlanState {
  reserved: Decimal
  /** Unexercised awards. */
  awards: Decimal
  /** Plan shares that are now outstanding stock: RSAs and exercised options. */
  issued: Decimal
  /** Sum of the plan securities' cancellations and repurchases not yet returned. */
  retired: Decimal
  available: Decimal
}

export interface Snapshot {
  asOf: IsoDate
  /** Issuer-level authorized shares, when supplied by OCF. */
  issuerAuthorized?: ClassState['authorized']
  securities: Map<string, Security>
  holdings: Map<string, Holding>
  stockClasses: Map<string, ClassState>
  stockPlans: Map<string, PlanState>
  totals: {
    outstanding: Decimal
    asConverted: Decimal
    equityCompensation: Decimal
    warrants: Decimal
    poolAvailable: Decimal
    /** As-converted stock + unexercised awards + warrants + unallocated pool; convertibles excluded. */
    fullyDiluted: Decimal
    /** Outstanding investment amounts by currency. */
    convertibles: Map<string, Decimal>
    votes: Decimal
  }
}

const positive = (value: Decimal, context: string): Decimal => {
  if (!value.isFinite() || !value.gt(0)) {
    throw new EngineError(`${context} must be positive`)
  }
  return value
}

const nonNegative = (value: Decimal, context: string): Decimal => {
  if (!value.isFinite() || value.isNegative()) {
    throw new EngineError(`${context} must not be negative`)
  }
  return value
}

const unitRatio: Ratio = { numerator: '1', denominator: '1' }

const checkedRatio = (ratio: Ratio, context: string): Ratio => {
  positive(dec(ratio.numerator), `${context} numerator`)
  positive(dec(ratio.denominator), `${context} denominator`)
  return ratio
}

/** The class's ratio right, if it has exactly one conversion right and it uses a ratio. */
export function ratioConversionRight(cls: StockClass) {
  const [right] = cls.conversion_rights ?? []
  if (
    cls.conversion_rights?.length === 1 &&
    right?.conversion_mechanism.type === 'RATIO_CONVERSION'
  ) {
    return right
  }
  return undefined
}

/** The recorded cap multiple; absence and legacy zero both mean non-participating. */
export function participationCap(
  cap?: Numeric,
): { value: Numeric; valid: boolean } | undefined {
  if (cap === undefined) return undefined
  const multiple = dec(cap)
  return multiple.isZero()
    ? undefined
    : { value: cap, valid: multiple.isPositive() }
}

const classRatio = (cls: StockClass): Ratio => {
  if ((cls.conversion_rights?.length ?? 0) > 1) {
    throw new EngineError(`${cls.id}: multiple conversion rights are ambiguous`)
  }
  const right = ratioConversionRight(cls)
  return right
    ? checkedRatio(
        right.conversion_mechanism.ratio,
        `${cls.id}: conversion ratio`,
      )
    : { ...unitRatio }
}

const approvedBy = (
  subject: { board_approval_date?: IsoDate },
  date: IsoDate,
) => !subject.board_approval_date || subject.board_approval_date <= date

/** The plan's stock classes, including the deprecated single-class form. */
export const planStockClassIds = (plan: StockPlan): readonly string[] =>
  plan.stock_class_ids ?? (plan.stock_class_id ? [plan.stock_class_id] : [])

/** The option's explicit class, or the sole class named by its plan. */
export function optionStockClass(
  stockPlans: readonly StockPlan[],
  { stockClassId, stockPlanId }: Pick<Security, 'stockClassId' | 'stockPlanId'>,
): string | undefined {
  if (stockClassId) return stockClassId
  const plan = stockPlans.find(p => p.id === stockPlanId)
  const classes = plan ? planStockClassIds(plan) : []
  return classes.length === 1 ? classes[0] : undefined
}

/** Whether a split on this date applies to the plan's reserve. */
export const planIncludesClassOn = (
  plan: StockPlan,
  stockClassId: string,
  date: IsoDate,
): boolean =>
  approvedBy(plan, date) && planStockClassIds(plan).includes(stockClassId)

export function splitPlanIds(
  plans: Iterable<StockPlan>,
  stockClassId: string,
  date: IsoDate,
) {
  return new Set(
    [...plans]
      .filter(plan => planIncludesClassOn(plan, stockClassId, date))
      .map(plan => plan.id),
  )
}

type FractionalBalances = Map<string, { label: string; shares: Decimal }>

const splitBalances = [
  'quantity',
  'outstanding',
  'transferred',
  'cancelled',
  'repurchased',
  'exercised',
  'converted',
  'returnable',
] as const

const authorizedOf = (
  value: Numeric | 'UNLIMITED' | 'NOT APPLICABLE',
  context: string,
): ClassState['authorized'] =>
  value === 'UNLIMITED' || value === 'NOT APPLICABLE'
    ? value
    : nonNegative(dec(value), context)

/** The kind of security an issuance creates. */
export const issuanceKind = (tx: SecurityIssuance): SecurityKind => {
  switch (tx.object_type) {
    case 'TX_STOCK_ISSUANCE':
      return 'stock'
    case 'TX_CONVERTIBLE_ISSUANCE':
      return 'convertible'
    case 'TX_WARRANT_ISSUANCE':
      return 'warrant'
    default:
      return 'equity_compensation'
  }
}

const issuedQuantity = (tx: SecurityIssuance): Decimal => {
  let quantity: Decimal
  switch (tx.object_type) {
    case 'TX_CONVERTIBLE_ISSUANCE':
      quantity = dec(tx.investment_amount.amount)
      break
    case 'TX_WARRANT_ISSUANCE':
      if (tx.quantity === undefined) {
        throw new EngineError(`${tx.id}: warrant quantity is required`)
      }
      quantity = dec(tx.quantity)
      break
    default:
      quantity = dec(tx.quantity)
  }
  return positive(quantity, `${tx.id}: quantity`)
}

const expectedKind = (objectType: string): SecurityKind | undefined => {
  if (
    objectType.startsWith('TX_STOCK_') &&
    !objectType.startsWith('TX_STOCK_PLAN_')
  ) {
    return 'stock'
  }
  if (
    objectType.startsWith('TX_EQUITY_COMPENSATION_') ||
    objectType.startsWith('TX_PLAN_SECURITY_')
  ) {
    return 'equity_compensation'
  }
  if (objectType.startsWith('TX_CONVERTIBLE_')) return 'convertible'
  if (objectType.startsWith('TX_WARRANT_')) return 'warrant'
  return undefined
}

/** Transactions through the date, with issuances first within each day. */
export const transactionsThrough = (
  transactions: readonly Transaction[],
  asOf: IsoDate,
): Transaction[] =>
  transactions
    .filter(tx => tx.date <= asOf)
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        Number(isIssuance(b)) - Number(isIssuance(a)),
    )

type PlanRemoval = Pick<
  StockPlanReturnToPool,
  'id' | 'date' | 'security_id' | 'quantity'
>

type PoolMovement =
  | { kind: 'removed'; tx: PlanRemoval; plan: string }
  | { kind: 'returned'; tx: StockPlanReturnToPool; cleared: boolean }

/** The last transaction date, or the requested date when it is later. */
export function ledgerEnd(pkg: Package, asOf: IsoDate): IsoDate {
  return pkg.transactions.reduce(
    (end, tx) => (tx.date > end ? tx.date : end),
    asOf,
  )
}

function retractionBlocker(sec: Security): string | undefined {
  if (sec.accepted) {
    return `${sec.id} was accepted on ${sec.accepted}, so it can only be cancelled`
  }
  if (sec.consumed) {
    return `${sec.id} has already given up some of its ${sec.kind === 'convertible' ? 'amount' : 'shares'}, so it can only be cancelled`
  }
}

function requireSupportedOcf(pkg: Package): void {
  const refuseFields = (
    object: { id: string },
    feature: string,
    fields: readonly string[],
  ) => {
    const field = fields.find(key => key in object)
    if (field) {
      throw new EngineError(
        `${object.id}: ${feature} (${field}) is not supported`,
      )
    }
  }

  // Stakeholder edits maintain only the singular relationship.
  const stakeholderFields = ['current_relationships', 'current_status']
  for (const stakeholder of pkg.stakeholders) {
    refuseFields(stakeholder, 'OCF 1.2.1 stakeholder state', stakeholderFields)
  }

  const vestingV2 = "OCF's experimental v2 vesting"
  for (const terms of pkg.vestingTerms) {
    refuseFields(terms, vestingV2, ['statements'])
  }
  const vestingFields = [
    'event_id',
    'vesting_template_id',
    'vesting_start_date',
  ]
  for (const tx of pkg.transactions) {
    refuseFields(tx, vestingV2, vestingFields)
  }
}

function* replayDays(
  pkg: Package,
  asOf: IsoDate,
  checkpoints: readonly IsoDate[] = [],
) {
  requireSupportedOcf(pkg)
  const uniqueMap = <T extends { id: string }>(
    values: T[],
    label: string,
  ): Map<string, T> => {
    const result = new Map<string, T>()
    for (const value of values) {
      if (result.has(value.id)) {
        throw new EngineError(`duplicate ${label} ${value.id}`)
      }
      result.set(value.id, value)
    }
    return result
  }

  const stakeholders = uniqueMap(pkg.stakeholders, 'stakeholder')
  const classes = uniqueMap(pkg.stockClasses, 'stock class')
  const plans = uniqueMap(pkg.stockPlans, 'stock plan')
  const terms = uniqueMap(pkg.vestingTerms, 'vesting terms')
  for (const plan of plans.values()) {
    for (const id of planStockClassIds(plan)) {
      if (!classes.has(id)) {
        throw new EngineError(`${plan.id}: no stock class ${id}`)
      }
    }
  }
  for (const cls of classes.values()) {
    for (const right of cls.conversion_rights ?? []) {
      const id = right.converts_to_stock_class_id
      if (id && !classes.has(id)) {
        throw new EngineError(`${cls.id}: no stock class ${id}`)
      }
      if (id && classes.get(id)?.conversion_rights?.length) {
        throw new EngineError(
          `${cls.id}: chained conversion rights are ambiguous`,
        )
      }
    }
  }
  uniqueMap(pkg.transactions, 'transaction')
  const orderById = new Map(pkg.transactions.map((tx, order) => [tx.id, order]))
  const issuances = new Map<string, SecurityIssuance>()
  for (const tx of pkg.transactions) {
    if (!isIssuance(tx)) continue
    if (issuances.has(tx.security_id)) {
      throw new EngineError(`duplicate security ${tx.security_id}`)
    }
    issuances.set(tx.security_id, tx)
  }
  // A linked certificate exists at its first same-day ledger use.
  const splitDates = new Set(
    pkg.transactions.flatMap(tx =>
      tx.object_type === 'TX_STOCK_CLASS_SPLIT' ? [tx.date] : [],
    ),
  )
  for (const tx of pkg.transactions) {
    if (
      !splitDates.has(tx.date) ||
      !isSecurityTransaction(tx) ||
      isIssuance(tx)
    )
      continue
    const ids = relatedSecurityIds(tx)
    if (
      !isVestingTransaction(tx) ||
      tx.object_type === 'TX_VESTING_ACCELERATION'
    ) {
      ids.push(tx.security_id)
    }
    for (const id of ids) {
      const issuance = issuances.get(id)
      if (issuance?.date !== tx.date) continue
      orderById.set(
        issuance.id,
        Math.min(orderById.get(issuance.id)!, orderById.get(tx.id)!),
      )
    }
  }
  const securities = new Map<string, Security>()
  const poolMovements = new Map<string, PoolMovement>()
  const capacities = new Map<string, EffectiveCapacity>()
  const splitFractions = new Map<string, FractionalBalances>()

  function scaleCapacity(key: string, amount: Decimal, ratio: Ratio) {
    const capacity = capacities.get(key)
    if (capacity) {
      const { units } = capacity
      capacity.units = {
        numerator: dec(units.numerator).mul(ratio.numerator).toFixed(),
        denominator: dec(units.denominator).mul(ratio.denominator).toFixed(),
      }
    }
    return scaleByRatio(amount, ratio)
  }

  let issuerAuthorized =
    pkg.issuer.initial_shares_authorized === undefined
      ? undefined
      : authorizedOf(
          pkg.issuer.initial_shares_authorized,
          `${pkg.issuer.id}: authorized shares`,
        )
  const stockClasses = new Map<string, ClassState>(
    pkg.stockClasses
      .filter(c => approvedBy(c, asOf))
      .map(c => [
        c.id,
        {
          authorized: authorizedOf(
            c.initial_shares_authorized,
            `${c.id}: authorized shares`,
          ),
          conversionRatio: classRatio(c),
          votesPerShare: nonNegative(
            dec(c.votes_per_share),
            `${c.id}: votes per share`,
          ),
          outstanding: ZERO,
          asConverted: ZERO,
        },
      ]),
  )
  const stockPlans = new Map<string, PlanState>(
    pkg.stockPlans
      .filter(p => approvedBy(p, asOf))
      .map(p => [
        p.id,
        {
          reserved: nonNegative(
            dec(p.initial_shares_reserved),
            `${p.id}: reserved shares`,
          ),
          awards: ZERO,
          issued: ZERO,
          retired: ZERO,
          available: ZERO,
        },
      ]),
  )

  const securityById = (id: string, txId: string): Security => {
    const found = securities.get(id)
    if (!found) throw new EngineError(`${txId}: no security ${id}`)
    if (found.status === 'retracted') {
      throw new EngineError(`${txId}: security ${id} was retracted`)
    }
    return found
  }

  const security = (tx: { id: string; security_id: string }): Security =>
    securityById(tx.security_id, tx.id)

  const recordOutput = (id: string, tx: SecurityTransaction) => {
    const result = securityById(id, tx.id)
    const exerciseDate = isEquityCompensationExercise(tx) ? tx.date : undefined
    const continues =
      exerciseDate !== undefined ||
      ('balance_security_id' in tx && tx.balance_security_id === id)
    const prior = result.outputOf
    if (
      prior &&
      (continues ||
        prior.continuation ||
        result.stockPlanId ||
        security(tx).stockPlanId)
    ) {
      throw new EngineError(
        `${tx.id}: ${id} already resulted from ${prior.transactionId}`,
      )
    }
    result.outputOf ??= {
      transactionId: tx.id,
      ...(continues && {
        continuation: { securityId: tx.security_id, exerciseDate },
      }),
    }
  }

  type Dated = Pick<Transaction, 'id' | 'date'>

  const requireStockApproval = (
    definitions: ReadonlyMap<string, StockClass | StockPlan>,
    kind: 'class' | 'plan',
    id: string,
    tx: Dated,
  ) => {
    const subject = definitions.get(id)
    if (!subject) throw new EngineError(`${tx.id}: no stock ${kind} ${id}`)
    if (!approvedBy(subject, tx.date)) {
      throw new EngineError(`${tx.id}: ${kind} not approved on ${tx.date}`)
    }
  }

  // Replayed transactions never follow the snapshot date.
  const stockClass = (id: string, tx: Dated): ClassState => {
    requireStockApproval(classes, 'class', id, tx)
    return stockClasses.get(id)!
  }

  const stockPlan = (id: string, tx: Dated): PlanState => {
    requireStockApproval(plans, 'plan', id, tx)
    return stockPlans.get(id)!
  }

  const retire = (sec: Security, tx: PlanRemoval, quantity: Decimal) => {
    if (!sec.stockPlanId) return
    sec.returnable = sec.returnable.plus(quantity)
    poolMovements.set(tx.id, { kind: 'removed', tx, plan: sec.stockPlanId })
  }

  const inheritSecurity = (
    source: Security,
    resulting: Security,
    txId: string,
  ) => {
    if (resulting.kind !== source.kind) {
      throw new EngineError(
        `${txId}: ${resulting.id} is ${resulting.kind}, expected ${source.kind}`,
      )
    }
    inheritPlan(source, resulting, txId)
    for (const key of ['stockClassId', 'currency'] as const) {
      if (source[key] && resulting[key] && source[key] !== resulting[key]) {
        throw new EngineError(
          `${txId}: ${resulting.id} does not preserve ${source[key]}`,
        )
      }
      resulting[key] ??= source[key]
    }
  }

  const inheritPlan = (source: Security, resulting: Security, txId: string) => {
    if (
      source.stockPlanId &&
      resulting.stockPlanId &&
      source.stockPlanId !== resulting.stockPlanId
    ) {
      throw new EngineError(
        `${txId}: ${resulting.id} does not preserve ${source.stockPlanId}`,
      )
    }
    resulting.stockPlanId ??= source.stockPlanId
  }

  const inheritOutputPlans = (
    source: Security,
    results: readonly Security[],
    txId: string,
  ) => {
    for (const result of results) inheritPlan(source, result, txId)
  }

  const resultingOfKind = (
    tx: { id: string; resulting_security_ids: string[] },
    kind: SecurityKind,
  ): Security[] =>
    tx.resulting_security_ids.map(id => {
      const resulting = securityById(id, tx.id)
      if (resulting.kind !== kind) {
        throw new EngineError(
          `${tx.id}: ${id} is ${resulting.kind}, expected ${kind}`,
        )
      }
      return resulting
    })

  const carryPlanStock = (
    source: Security,
    tx: StockConversion | StockReissuance,
    quantity: Decimal,
  ) => {
    const results = resultingOfKind(tx, 'stock')
    if (!source.stockPlanId) return
    const plan = plans.get(source.stockPlanId)!
    const classes = planStockClassIds(plan)
    for (const result of results) {
      if (!classes.includes(result.stockClassId ?? '')) {
        throw new EngineError(
          `${tx.id}: shares of ${plan.id} cannot leave the plan's classes`,
        )
      }
      if (
        result.id === source.id ||
        result.date !== tx.date ||
        !result.outstanding.eq(result.quantity)
      ) {
        throw new EngineError(
          `${tx.id}: ${result.id} must be a new certificate with its full balance`,
        )
      }
    }
    if (!sum(results.map(result => result.outstanding)).eq(quantity)) {
      throw new EngineError(
        `${tx.id}: shares of ${plan.id} must carry over one for one`,
      )
    }
    inheritOutputPlans(source, results, tx.id)
  }

  const validateTransfer = (
    sec: Security,
    tx: { id: string; resulting_security_ids: string[] },
    quantity: Decimal,
  ) => {
    const resulting = tx.resulting_security_ids.map(id =>
      securityById(id, tx.id),
    )
    for (const output of resulting) inheritSecurity(sec, output, tx.id)
    const total = sum(resulting.map(output => output.outstanding))
    if (!total.eq(quantity)) {
      throw new EngineError(
        `${tx.id}: resulting securities have ${total}, expected ${quantity}`,
      )
    }
  }

  /** Take `quantity` off a security; with a balance security the rest lives on there. */
  const consume = (
    sec: Security,
    tx: { id: string },
    quantity: Decimal,
    status: SecurityStatus,
    counter:
      | 'transferred'
      | 'cancelled'
      | 'repurchased'
      | 'exercised'
      | 'converted'
      | null,
    balanceId: string | undefined,
  ) => {
    positive(quantity, `${tx.id}: quantity`)
    if (quantity.gt(sec.outstanding)) {
      throw new EngineError(
        `${tx.id}: ${quantity} exceeds the ${sec.outstanding} outstanding on ${sec.id}`,
      )
    }
    if (balanceId) {
      const balance = securityById(balanceId, tx.id)
      inheritSecurity(sec, balance, tx.id)
      if (sec.vestingStopped) {
        stopVesting(
          balance,
          sec.vestingStopped > balance.date ? sec.vestingStopped : balance.date,
        )
      }
      if (balance.stakeholderId !== sec.stakeholderId) {
        throw new EngineError(
          `${tx.id}: balance security ${balance.id} changed stakeholder`,
        )
      }
      const expected = sec.outstanding.minus(quantity)
      if (expected.isZero()) {
        throw new EngineError(`${tx.id}: a full removal has no balance`)
      }
      if (!balance.outstanding.eq(expected)) {
        throw new EngineError(
          `${tx.id}: balance security ${balance.id} has ${balance.outstanding}, expected ${expected}`,
        )
      }
    }
    if (counter) sec[counter] = sec[counter].plus(quantity)
    sec.consumed = true
    sec.outstanding = balanceId ? ZERO : sec.outstanding.minus(quantity)
    if (sec.outstanding.isZero()) sec.status = status
  }

  const stopVesting = (sec: Security, date: IsoDate) => {
    sec.vestingStopped ??= date
  }

  const applyStatus = (tx: StakeholderStatusChangeEvent) => {
    if (!stakeholders.has(tx.stakeholder_id)) {
      throw new EngineError(`${tx.id}: no stakeholder ${tx.stakeholder_id}`)
    }
    if (tx.new_status === 'LEAVE_OF_ABSENCE') {
      throw new EngineError(`${tx.id}: a leave of absence is not supported`)
    }
    const type = terminationReason(tx.new_status)
    if (!type) return
    for (const sec of securities.values()) {
      if (sec.stakeholderId !== tx.stakeholder_id) continue
      stopVesting(sec, tx.date)
      sec.terminations.push({ date: tx.date, type })
    }
  }

  const linkExerciseStock = (
    tx: { id: string; date: IsoDate },
    grant: Security,
    results: Security[],
    quantity: Decimal,
  ) => {
    if (!sum(results.map(stock => stock.quantity)).eq(quantity)) {
      throw new EngineError(
        `${tx.id}: exercise stock must match the option quantity`,
      )
    }
    const stockClassId = optionStockClass(pkg.stockPlans, grant)
    for (const stock of results) {
      if (
        stock.date !== tx.date ||
        stock.stakeholderId !== grant.stakeholderId ||
        stock.stockClassId !== stockClassId
      ) {
        throw new EngineError(
          `${tx.id}: exercise stock must match the option holder, class and exercise date`,
        )
      }
      stock.vestsWith = grant.id
    }
  }

  const issue = (tx: SecurityIssuance) => {
    if (securities.has(tx.security_id)) {
      throw new EngineError(
        `${tx.id}: security ${tx.security_id} already issued`,
      )
    }
    if (!stakeholders.has(tx.stakeholder_id)) {
      throw new EngineError(`${tx.id}: no stakeholder ${tx.stakeholder_id}`)
    }
    const kind = issuanceKind(tx)
    const stockClassId =
      tx.object_type === 'TX_STOCK_ISSUANCE'
        ? tx.stock_class_id
        : ('stock_class_id' in tx && tx.stock_class_id) || undefined
    const stockPlanId =
      'stock_plan_id' in tx && tx.stock_plan_id ? tx.stock_plan_id : undefined
    if (stockClassId !== undefined) stockClass(stockClassId, tx)
    if (stockPlanId) stockPlan(stockPlanId, tx)
    const quantity = issuedQuantity(tx)
    securities.set(tx.security_id, {
      id: tx.security_id,
      kind,
      stakeholderId: tx.stakeholder_id,
      customId: tx.custom_id,
      date: tx.date,
      issuance: tx,
      stockClassId,
      stockPlanId,
      currency:
        tx.object_type === 'TX_CONVERTIBLE_ISSUANCE'
          ? tx.investment_amount.currency
          : undefined,
      quantity,
      outstanding: quantity,
      status: 'outstanding',
      consumed: false,
      transferred: ZERO,
      cancelled: ZERO,
      repurchased: ZERO,
      exercised: ZERO,
      converted: ZERO,
      returnable: ZERO,
      splits: [],
      schedule: [],
      terminations: [],
      vested: ZERO,
      unvested: ZERO,
      transactions: [tx],
    })
  }

  const apply = (tx: Transaction, order: number) => {
    if (isIssuance(tx)) return issue(tx)
    if ('security_id' in tx) {
      const sec = securities.get(tx.security_id)
      if (!sec && isVestingTransaction(tx)) {
        if (!issuances.has(tx.security_id)) {
          throw new EngineError(`${tx.id}: no security ${tx.security_id}`)
        }
      } else {
        const found = security(tx)
        const kind = expectedKind(tx.object_type)
        if (kind && found.kind !== kind) {
          throw new EngineError(
            `${tx.id}: ${found.id} is ${found.kind}, expected ${kind}`,
          )
        }
      }
    }
    if ('balance_security_id' in tx && tx.balance_security_id) {
      recordOutput(tx.balance_security_id, tx)
    }
    if ('resulting_security_ids' in tx) {
      const ids = new Set<string>()
      for (const id of tx.resulting_security_ids) {
        if (ids.has(id)) {
          throw new EngineError(`${tx.id}: duplicate resulting security ${id}`)
        }
        if ('balance_security_id' in tx && tx.balance_security_id === id) {
          throw new EngineError(`${tx.id}: ${id} is both resulting and balance`)
        }
        recordOutput(id, tx)
        ids.add(id)
      }
    }
    switch (tx.object_type) {
      case 'TX_VESTING_START':
      case 'TX_VESTING_EVENT':
      case 'TX_VESTING_ACCELERATION':
        return
      case 'CE_STAKEHOLDER_STATUS':
        return applyStatus(tx)
      case 'TX_STOCK_ACCEPTANCE':
      case 'TX_EQUITY_COMPENSATION_ACCEPTANCE':
      case 'TX_PLAN_SECURITY_ACCEPTANCE':
      case 'TX_CONVERTIBLE_ACCEPTANCE':
      case 'TX_WARRANT_ACCEPTANCE': {
        const sec = security(tx)
        if (sec.accepted) {
          throw new EngineError(
            `${tx.id}: ${sec.id} was already accepted on ${sec.accepted}`,
          )
        }
        sec.accepted = tx.date
        return
      }
      case 'TX_STOCK_TRANSFER':
      case 'TX_EQUITY_COMPENSATION_TRANSFER':
      case 'TX_PLAN_SECURITY_TRANSFER':
      case 'TX_WARRANT_TRANSFER': {
        const sec = security(tx)
        const quantity = dec(tx.quantity)
        validateTransfer(sec, tx, quantity)
        return consume(
          sec,
          tx,
          quantity,
          'transferred',
          'transferred',
          tx.balance_security_id,
        )
      }
      case 'TX_CONVERTIBLE_TRANSFER': {
        const sec = security(tx)
        const quantity = dec(tx.amount.amount)
        validateTransfer(sec, tx, quantity)
        return consume(
          sec,
          tx,
          quantity,
          'transferred',
          'transferred',
          tx.balance_security_id,
        )
      }
      case 'TX_STOCK_CANCELLATION':
      case 'TX_EQUITY_COMPENSATION_CANCELLATION':
      case 'TX_PLAN_SECURITY_CANCELLATION':
      case 'TX_WARRANT_CANCELLATION': {
        const sec = security(tx)
        const quantity = dec(tx.quantity)
        consume(
          sec,
          tx,
          quantity,
          'cancelled',
          'cancelled',
          tx.balance_security_id,
        )
        stopVesting(sec, tx.date)
        return retire(sec, tx, quantity)
      }
      case 'TX_CONVERTIBLE_CANCELLATION':
        return consume(
          security(tx),
          tx,
          dec(tx.amount.amount),
          'cancelled',
          'cancelled',
          tx.balance_security_id,
        )
      case 'TX_STOCK_REPURCHASE': {
        const sec = security(tx)
        const quantity = dec(tx.quantity)
        consume(
          sec,
          tx,
          quantity,
          'repurchased',
          'repurchased',
          tx.balance_security_id,
        )
        stopVesting(sec, tx.date)
        return retire(sec, tx, quantity)
      }
      case 'TX_EQUITY_COMPENSATION_EXERCISE':
      case 'TX_PLAN_SECURITY_EXERCISE':
      case 'TX_EQUITY_COMPENSATION_RELEASE':
      case 'TX_PLAN_SECURITY_RELEASE': {
        const sec = security(tx)
        const results = resultingOfKind(tx, 'stock')
        const quantity = dec(tx.quantity)
        if (
          isEquityCompensationExercise(tx) &&
          isEarlyExercisable(sec.issuance)
        ) {
          linkExerciseStock(tx, sec, results, quantity)
        }
        inheritOutputPlans(sec, results, tx.id)
        const release =
          tx.object_type === 'TX_EQUITY_COMPENSATION_RELEASE' ||
          tx.object_type === 'TX_PLAN_SECURITY_RELEASE'
        return consume(
          sec,
          tx,
          quantity,
          release ? 'released' : 'exercised',
          'exercised',
          undefined,
        )
      }
      case 'TX_WARRANT_EXERCISE': {
        const sec = security(tx)
        resultingOfKind(tx, 'stock')
        return consume(
          sec,
          tx,
          sec.outstanding,
          'exercised',
          'exercised',
          undefined,
        )
      }
      case 'TX_STOCK_CONVERSION': {
        const sec = security(tx)
        const quantity = dec(tx.quantity_converted)
        carryPlanStock(sec, tx, quantity)
        return consume(
          sec,
          tx,
          quantity,
          'converted',
          'converted',
          tx.balance_security_id,
        )
      }
      case 'TX_CONVERTIBLE_CONVERSION': {
        const sec = security(tx)
        resultingOfKind(tx, 'stock')
        return consume(
          sec,
          tx,
          tx.quantity_converted ? dec(tx.quantity_converted) : sec.outstanding,
          'converted',
          null,
          tx.balance_security_id,
        )
      }
      case 'TX_STOCK_REISSUANCE': {
        const sec = security(tx)
        carryPlanStock(sec, tx, sec.outstanding)
        return consume(sec, tx, sec.outstanding, 'reissued', null, undefined)
      }
      case 'TX_STOCK_RETRACTION':
      case 'TX_EQUITY_COMPENSATION_RETRACTION':
      case 'TX_PLAN_SECURITY_RETRACTION':
      case 'TX_CONVERTIBLE_RETRACTION':
      case 'TX_WARRANT_RETRACTION': {
        const sec = security(tx)
        const blocker = retractionBlocker(sec)
        if (blocker) throw new EngineError(`${tx.id}: ${blocker}`)
        sec.outstanding = ZERO
        sec.status = 'retracted'
        return
      }
      case 'TX_STOCK_PLAN_RETURN_TO_POOL': {
        stockPlan(tx.stock_plan_id, tx)
        const sec = security(tx)
        if (sec.stockPlanId !== tx.stock_plan_id) {
          throw new EngineError(
            `${tx.id}: ${sec.id} was not issued from ${tx.stock_plan_id}`,
          )
        }
        const quantity = positive(dec(tx.quantity), `${tx.id}: quantity`)
        if (quantity.gt(sec.returnable)) {
          throw new EngineError(
            `${tx.id}: ${quantity} exceeds the ${sec.returnable} cancelled or repurchased from ${sec.id} and not yet returned`,
          )
        }
        sec.returnable = sec.returnable.minus(quantity)
        poolMovements.set(tx.id, {
          kind: 'returned',
          tx,
          cleared: sec.returnable.isZero(),
        })
        return
      }
      case 'TX_STOCK_PLAN_POOL_ADJUSTMENT':
        stockPlan(tx.stock_plan_id, tx).reserved = nonNegative(
          dec(tx.shares_reserved),
          `${tx.id}: reserved shares`,
        )
        capacities.set(capacitySubject(tx), {
          adjustment: tx,
          units: unitRatio,
        })
        return
      case 'TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT':
        stockClass(tx.stock_class_id, tx).authorized = nonNegative(
          dec(tx.new_shares_authorized),
          `${tx.id}: authorized shares`,
        )
        capacities.set(capacitySubject(tx), {
          adjustment: tx,
          units: unitRatio,
        })
        return
      case 'TX_STOCK_CLASS_CONVERSION_RATIO_ADJUSTMENT':
        stockClass(tx.stock_class_id, tx).conversionRatio = checkedRatio(
          tx.new_ratio_conversion_mechanism.ratio,
          `${tx.id}: conversion ratio`,
        )
        return
      case 'TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT':
        if (tx.issuer_id !== pkg.issuer.id) {
          throw new EngineError(
            `${tx.id}: no issuer ${tx.issuer_id || '(empty ID)'}`,
          )
        }
        issuerAuthorized = nonNegative(
          dec(tx.new_shares_authorized),
          `${tx.id}: authorized shares`,
        )
        return
      case 'TX_STOCK_CLASS_SPLIT': {
        const cls = stockClass(tx.stock_class_id, tx)
        const ratio = checkedRatio(tx.split_ratio, `${tx.id}: split ratio`)
        const fractions: FractionalBalances = new Map()
        const balance = (key: string, label: string, shares: Decimal) => {
          if (!shares.isInteger()) fractions.set(key, { label, shares })
          return shares
        }
        const affectedPlans = splitPlanIds(
          plans.values(),
          tx.stock_class_id,
          tx.date,
        )
        if (cls.authorized instanceof Decimal) {
          const key = capacityKey('class', tx.stock_class_id)
          cls.authorized = balance(
            key,
            `${classes.get(tx.stock_class_id)!.name} authorization`,
            scaleCapacity(key, cls.authorized, ratio),
          )
        }
        for (const sec of securities.values()) {
          const affected =
            sec.stockClassId === tx.stock_class_id ||
            (sec.kind === 'equity_compensation' &&
              !sec.stockClassId &&
              affectedPlans.has(sec.stockPlanId ?? ''))
          if (!affected || sec.kind === 'convertible') continue
          if (sec.date === tx.date && orderById.get(sec.issuance.id)! > order) {
            continue
          }
          for (const key of splitBalances) {
            sec[key] = balance(
              `security:${sec.id}:${key}`,
              sec.customId,
              scaleByRatio(sec[key], ratio),
            )
          }
          sec.splits.push({ date: tx.date, order, ratio })
        }
        for (const id of affectedPlans) {
          const state = stockPlans.get(id)!
          const key = capacityKey('plan', id)
          state.reserved = balance(
            key,
            plans.get(id)!.plan_name,
            scaleCapacity(key, state.reserved, ratio),
          )
        }
        if (fractions.size) splitFractions.set(tx.id, fractions)
        return
      }
      default:
        throw new EngineError(
          `${(tx as { id: string }).id}: unsupported transaction ${(tx as { object_type: string }).object_type}`,
        )
    }
  }

  const transactions = transactionsThrough(pkg.transactions, asOf)
  const balances = {
    securities,
    stockClasses,
    stockPlans,
    capacities,
    splitFractions,
  }
  const dates = new Set([...checkpoints, ...transactions.map(tx => tx.date)])
  let cursor = 0
  for (const date of [...dates].sort()) {
    const start = cursor
    while (transactions[cursor]?.date === date) {
      const tx = transactions[cursor++]!
      apply(tx, orderById.get(tx.id)!)
      if (
        isSecurityTransaction(tx) &&
        !isIssuance(tx) &&
        !isVestingTransaction(tx)
      ) {
        securities.get(tx.security_id)?.transactions.push(tx)
      }
    }
    yield { ...balances, date, transactions: transactions.slice(start, cursor) }
  }
  // Vesting starts can predate their issuances.
  for (const tx of transactions) {
    if (!isVestingTransaction(tx)) continue
    const sec = securities.get(tx.security_id)
    if (!sec) continue
    requireOwnVesting(sec, securities)
    sec.transactions.push(tx)
  }
  return { ...balances, issuerAuthorized, terms, poolMovements, orderById }
}

function replay(pkg: Package, asOf: IsoDate) {
  const days = replayDays(pkg, asOf)
  let step = days.next()
  while (!step.done) step = days.next()
  return step.value
}

/**
 * Whether a visible security remains eligible for retraction through the ledger's end.
 * False if the remaining ledger cannot be replayed.
 */
export function canOfferRetraction(
  pkg: Package,
  state: Pick<Snapshot, 'asOf' | 'securities'>,
  securityId: string,
): boolean {
  if (!state.securities.has(securityId)) return false
  const end = ledgerEnd(pkg, state.asOf)
  try {
    const latest = end === state.asOf ? state : replay(pkg, end)
    const sec = latest.securities.get(securityId)
    return sec?.status === 'outstanding' && !retractionBlocker(sec)
  } catch (error) {
    if (!(error instanceof EngineError)) throw error
    return false
  }
}

function ledgerDayReader(
  pkg: Package,
  through: IsoDate,
  checkpoints: readonly IsoDate[],
) {
  const days = replayDays(pkg, through, checkpoints)
  let day: ReturnType<typeof days.next> | undefined
  return (date: IsoDate) => {
    day ??= days.next()
    while (!day.done && day.value.date < date) day = days.next()
    return !day.done && day.value.date === date ? day.value : undefined
  }
}

/** A new plan in the candidate package must stay whole through applicable splits. */
export function validateNewPlanSplits(pkg: Package, plan: StockPlan): void {
  const splits = pkg.transactions.filter(
    tx =>
      tx.object_type === 'TX_STOCK_CLASS_SPLIT' &&
      planIncludesClassOn(plan, tx.stock_class_id, tx.date),
  )
  if (!splits.length) return
  const approval = plan.board_approval_date
  if (!approval) {
    throw new EngineError(
      'Enter a board approval date for a plan in a class with splits',
    )
  }
  const end = splits.reduce(
    (last, tx) => (tx.date > last ? tx.date : last),
    approval,
  )
  const { splitFractions } = replay(pkg, end)
  const key = capacityKey('plan', plan.id)
  const fractional = splits.find(tx => splitFractions.get(tx.id)?.has(key))
  if (fractional) {
    throw new EngineError(
      `The split on ${fractional.date} leaves a fraction of a share in this plan`,
    )
  }
}

/** Whether the plan defaults to returning cancelled or repurchased shares. */
export const returnsToPoolByDefault = (plan: StockPlan): boolean =>
  plan.default_cancellation_behavior === 'RETURN_TO_POOL'

const POOL_RETURN_PREFIX = 'start-equity:pool-return:'
const poolReturnId = (removalId: string) => `${POOL_RETURN_PREFIX}${removalId}`

const VESTED_BALANCE_PREFIX = 'start-equity:vested-balance:'

/** The issuance ID of the balance a repurchase of vested shares alone names. */
export const vestedBalanceId = (removalId: string) =>
  `${VESTED_BALANCE_PREFIX}${removalId}`

const sameBalance = (
  issuance: SecurityIssuance,
  expected: VestedRepurchaseBalance,
) =>
  issuance.object_type === 'TX_STOCK_ISSUANCE' &&
  dec(issuance.quantity).eq(expected.quantity) &&
  issuance.share_price.currency === expected.share_price.currency &&
  dec(issuance.share_price.amount).eq(expected.share_price.amount) &&
  issuance.vestings?.length === expected.vestings.length &&
  expected.vestings.every(
    (v, i) =>
      issuance.vestings![i]!.date === v.date &&
      dec(issuance.vestings![i]!.amount).eq(v.amount),
  )

const beforeTransaction = (
  pkg: Package,
  tx: Transaction,
  order: number,
): Package => ({
  ...pkg,
  // Pre-issuance vesting events can reference issuances beyond the replay date.
  transactions: pkg.transactions.filter(
    (other, index) =>
      isIssuance(other) ||
      other.date < tx.date ||
      (other.date === tx.date && index < order),
  ),
})

function* staleVestedRepurchases(pkg: Package): Generator<StockRepurchase> {
  for (const [order, tx] of pkg.transactions.entries()) {
    if (tx.object_type !== 'TX_STOCK_REPURCHASE' || !tx.balance_security_id)
      continue
    const balance = issuanceOf(pkg, tx.balance_security_id)
    if (!balance || balance.id !== vestedBalanceId(tx.id)) continue
    const { securities, terms, orderById } = replay(
      beforeTransaction(pkg, tx, order),
      tx.date,
    )
    const source = securities.get(tx.security_id)
    if (source?.issuance.object_type !== 'TX_STOCK_ISSUANCE') {
      yield tx
      continue
    }
    applySecurityVesting(source, terms, orderById, tx.date)
    const expected = calculateVestedBalance(
      source,
      source.issuance.share_price,
      dec(tx.quantity),
      tx.date,
    )
    if ('problem' in expected || !sameBalance(balance, expected)) yield tx
  }
}

/**
 * An edit cannot change which shares a recorded repurchase of vested shares alone took
 * (R-APPEND-14): its balance must still be the one the ledger gives on that date.
 */
export function validateVestedRepurchases(before: Package, after: Package) {
  if (
    !after.transactions.some(
      tx => isIssuance(tx) && tx.id.startsWith(VESTED_BALANCE_PREFIX),
    )
  )
    return
  let already: Set<string> | undefined
  for (const tx of staleVestedRepurchases(after)) {
    already ??= new Set(Array.from(staleVestedRepurchases(before), tx => tx.id))
    if (already.has(tx.id)) continue
    const label = issuanceOf(after, tx.security_id)?.custom_id ?? tx.security_id
    throw new EngineError(
      `This changes which shares were vested when ${label} had vested shares repurchased on ${tx.date}`,
    )
  }
}

export function poolReturnTransaction(
  { date, quantity, security_id }: Omit<PlanRemoval, 'id'>,
  stock_plan_id: string,
  id: string,
  reason_text = 'Returned to the pool',
): StockPlanReturnToPool {
  return {
    id,
    object_type: 'TX_STOCK_PLAN_RETURN_TO_POOL',
    date,
    quantity,
    security_id,
    stock_plan_id,
    reason_text,
  }
}

export const poolReturnFor = (removal: PlanRemoval, planId: string) =>
  poolReturnTransaction(removal, planId, poolReturnId(removal.id))

/** Attributed pool returns; refuses ambiguous imported returns. */
export function returnsFromRemoval(
  pkg: Package,
  removal: PlanRemoval,
): StockPlanReturnToPool[] {
  const { poolMovements } = replay(pkg, ledgerEnd(pkg, removal.date))
  const movements = [...poolMovements.values()].filter(
    movement => movement.tx.security_id === removal.security_id,
  )
  const linked = new Map<string, StockPlanReturnToPool>()
  for (const movement of movements) {
    if (movement.kind !== 'returned') continue
    const { tx } = movement
    if (!tx.id.startsWith(POOL_RETURN_PREFIX)) continue
    const source = poolMovements.get(tx.id.slice(POOL_RETURN_PREFIX.length))
    if (
      source?.kind === 'removed' &&
      source.tx.security_id === tx.security_id &&
      source.plan === tx.stock_plan_id &&
      source.tx.date === tx.date &&
      dec(source.tx.quantity).eq(tx.quantity)
    ) {
      linked.set(tx.id, tx)
    }
  }
  const own = linked.get(poolReturnId(removal.id))
  if (own) return [own]

  const possible = new Set<string>()
  const returns: StockPlanReturnToPool[] = []
  for (const movement of movements) {
    if (movement.kind === 'removed') {
      if (!linked.has(poolReturnId(movement.tx.id))) {
        possible.add(movement.tx.id)
      }
      continue
    }
    if (!linked.has(movement.tx.id) && possible.has(removal.id)) {
      if (possible.size > 1) {
        throw new EngineError(
          'The ledger does not identify which removal returned these shares',
        )
      }
      returns.push(movement.tx)
    }
    if (movement.cleared) possible.clear()
  }
  return returns
}

/** Records missing returns under legacy plan defaults without replacing explicit returns. */
export function returnToPool(pkg: Package, asOf: IsoDate): Package {
  const returning = new Set(
    pkg.stockPlans.filter(returnsToPoolByDefault).map(p => p.id),
  )
  if (!returning.size) return pkg
  const { poolMovements } = replay(pkg, ledgerEnd(pkg, asOf))
  const returned = new Set(
    pkg.transactions.flatMap(tx =>
      tx.object_type === 'TX_STOCK_PLAN_RETURN_TO_POOL' ? [tx.security_id] : [],
    ),
  )
  const ids = new Set(pkg.transactions.map(tx => tx.id))
  const transactions = pkg.transactions.flatMap((tx): Transaction[] => {
    const removal = poolMovements.get(tx.id)
    if (
      removal?.kind !== 'removed' ||
      !returning.has(removal.plan) ||
      returned.has(removal.tx.security_id)
    ) {
      return [tx]
    }
    const fallback = `start-equity:unlinked-pool-return:${tx.id}`
    let id = poolReturnId(tx.id)
    for (let suffix = 1; ids.has(id); suffix++) id = `${fallback}:${suffix}`
    ids.add(id)
    return [
      tx,
      poolReturnTransaction(
        removal.tx,
        removal.plan,
        id,
        'Returned to the pool under the plan',
      ),
    ]
  })
  return { ...pkg, transactions }
}

/** Throws if the ledger cannot be folded through the date or its latest transaction. */
export function validateLedger(pkg: Package, asOf: IsoDate): void {
  const end = ledgerEnd(pkg, asOf)
  snapshot(pkg, asOf)
  if (end !== asOf) snapshot(pkg, end)
}

function scheduleFor(
  sec: Security,
  terms: ReadonlyMap<string, VestingTerms>,
  orderById: ReadonlyMap<string, number>,
) {
  const { issuance } = sec
  if (sec.vestsWith) {
    if (effectiveVestingTermsId(issuance) || explicitVestings(issuance)) {
      throw new EngineError(
        `${sec.customId} cannot have a separate vesting schedule`,
      )
    }
    return []
  }
  const inputs = issuanceVesting(issuance, terms)
  const scaled = (amount: Numeric, tx: { date: IsoDate; id: string }) =>
    numeric(
      sec.splits
        .filter(
          split =>
            split.date > tx.date ||
            (split.date === tx.date && split.order > orderById.get(tx.id)!),
        )
        .reduce(
          (quantity, split) => scaleByRatio(quantity, split.ratio),
          dec(amount),
        ),
    )
  return vestingSchedule({
    ...inputs,
    quantity: sec.quantity,
    vestings: inputs.vestings?.map(v => ({
      ...v,
      amount: scaled(v.amount, issuance),
    })),
    transactions: sec.transactions
      .filter((tx): tx is VestingTransaction => isVestingTransaction(tx))
      .map(tx =>
        tx.object_type === 'TX_VESTING_ACCELERATION'
          ? {
              ...tx,
              quantity: scaled(tx.quantity, tx),
            }
          : tx,
      ),
  })
}

/** Checks the vesting visible for one security on the given date. */
export function validateSecurityVesting(
  pkg: Package,
  securityId: string,
  asOf: IsoDate,
): void {
  const { securities, terms, orderById } = replay(pkg, asOf)
  const sec = securities.get(securityId)
  if (sec && sec.kind !== 'convertible' && sec.status !== 'retracted') {
    scheduleFor(sec, terms, orderById)
  }
}

const vestedThrough = (sec: Security, schedule: Tranche[], asOf: IsoDate) =>
  vestedAsOf(schedule, earliest(asOf, sec.vestingStopped ?? asOf))

const vestedSpent = (sec: Security) =>
  sec.transferred.plus(sec.exercised).plus(sec.converted)

function applySecurityVesting(
  sec: Security,
  terms: ReadonlyMap<string, VestingTerms>,
  orderById: ReadonlyMap<string, number>,
  asOf: IsoDate,
) {
  sec.schedule = scheduleFor(sec, terms, orderById)
  const vested = vestedThrough(sec, sec.schedule, asOf).minus(vestedSpent(sec))
  sec.vested = Decimal.max(ZERO, Decimal.min(vested, sec.outstanding))
  sec.unvested = sec.outstanding.minus(sec.vested)
}

const isEarlyExercisable = (issuance: SecurityIssuance | undefined) =>
  isOption(issuance) && !!issuance.early_exercisable

/**
 * OCF's early exercise: the grant's schedule decides when the company's right to
 * repurchase the exercised stock lapses. Shares exercised ahead of it are unvested,
 * the latest exercised first. A transfer or removal on one certificate cannot
 * change which shares are restricted on another certificate.
 */
function earlyExercisedVesting(
  securities: ReadonlyMap<string, Security>,
  asOf: IsoDate,
) {
  const missing = new Map<string, Decimal>()
  /** Each stock's share of the grant's unvested exercises, before its own removals. */
  const restricted = new Map<string, Decimal>()
  for (const grant of securities.values()) {
    if (!isEarlyExercisable(grant.issuance)) continue
    const stocks = exercisedStock(grant, securities)
    let unallocated = Decimal.max(
      ZERO,
      vestedSpent(grant).minus(vestedThrough(grant, grant.schedule, asOf)),
    )
    for (const stock of stocks.reverse()) {
      const allocated = Decimal.min(stock.quantity, unallocated)
      unallocated = unallocated.minus(allocated)
      restricted.set(stock.id, allocated)
      const remaining = Decimal.max(
        ZERO,
        allocated.minus(stock.cancelled).minus(stock.repurchased),
      )
      stock.unvested = Decimal.min(remaining, stock.outstanding)
      stock.vested = stock.outstanding.minus(stock.unvested)
      if (remaining.gt(stock.outstanding)) {
        missing.set(stock.id, remaining.minus(stock.outstanding))
      }
    }
    if (unallocated.gt(0)) missing.set(grant.id, unallocated)
  }
  return { missing, restricted }
}

/** The stock an option's exercises produced, in exercise order. */
const exercisedStock = (
  grant: Security,
  securities: ReadonlyMap<string, Security>,
) =>
  grant.transactions
    .filter(isEquityCompensationExercise)
    .flatMap(tx => tx.resulting_security_ids)
    .map(id => securities.get(id))
    .filter(stock => stock?.kind === 'stock') as Security[]

/** Throws when vesting belongs to the originating grant. */
export function requireOwnVesting(
  sec: Security,
  securities: ReadonlyMap<string, Security>,
): void {
  if (!sec.vestsWith) return
  const grant = securities.get(sec.vestsWith)!
  throw new EngineError(
    `${sec.customId} vests with ${grant.customId}: accelerate that grant`,
  )
}

/** Shares that can vest early through this security on the snapshot date. */
export function accelerable(
  sec: Security,
  { asOf, securities }: Pick<Snapshot, 'asOf' | 'securities'>,
): Decimal {
  if (sec.vestsWith || (sec.vestingStopped && sec.vestingStopped < asOf))
    return ZERO
  if (!isEarlyExercisable(sec.issuance)) return sec.unvested
  return exercisedStock(sec, securities).reduce(
    (total, stock) => total.plus(stock.unvested),
    sec.unvested,
  )
}

function earlyExerciseState(pkg: Package, date: IsoDate) {
  const { securities, terms, orderById } = replay(pkg, date)
  for (const grant of securities.values()) {
    if (isEarlyExercisable(grant.issuance)) {
      grant.schedule = scheduleFor(grant, terms, orderById)
    }
  }
  return { securities, ...earlyExercisedVesting(securities, date) }
}

type EarlyExerciseState = ReturnType<typeof earlyExerciseState>
type ShareLimit = { shares: Decimal; total: Decimal }

function shareLimit(
  state: EarlyExerciseState,
  shares: ReadonlyMap<string, Decimal>,
  id: string,
): ShareLimit | undefined {
  const security = state.securities.get(id)
  return (
    security && { shares: shares.get(id) ?? ZERO, total: security.quantity }
  )
}

const exceeds = (shares: Decimal, total: Decimal, limit: ShareLimit) =>
  shares.mul(limit.total).gt(limit.shares.mul(total))

/** A split changes the units of a restriction, not the amount consent covers. */
function* increasedRestrictions(
  before: EarlyExerciseState,
  after: EarlyExerciseState,
) {
  for (const [id, shares] of after.restricted) {
    const stock = after.securities.get(id)!
    const prior = shareLimit(before, before.restricted, id)
    if (prior && exceeds(shares, stock.quantity, prior)) {
      yield { stock, shares, prior }
    }
  }
}

const restrictionMessage = (
  stock: Security,
  shares: Decimal,
  limit: ShareLimit,
  date: IsoDate,
) =>
  `${stock.customId} would have ${shares.toFixed()} unvested shares on ${date}, more than the ${limit.shares.mul(stock.quantity).div(limit.total).toFixed()} its holder agreed to`

/** The original restriction reconstructed from the ledger as recorded, when available. */
function recordedRestriction(
  pkg: Package,
  stock: Security,
): ShareLimit | undefined {
  const last = pkg.transactions.findLastIndex(
    tx =>
      (isIssuance(tx) && tx.security_id === stock.id) ||
      (isEquityCompensationExercise(tx) &&
        tx.resulting_security_ids.includes(stock.id)),
  )
  try {
    const then = earlyExerciseState(
      { ...pkg, transactions: pkg.transactions.slice(0, last + 1) },
      stock.date,
    )
    return shareLimit(then, then.restricted, stock.id)
  } catch (error) {
    // Imported transactions need not be in recording order.
    if (!(error instanceof EngineError)) throw error
  }
}

/** A grant's modification cannot leave its early-exercised stock more restricted on any date. */
export function validateGrantRestrictions(
  previous: Package,
  candidate: Package,
  grantId: string,
): void {
  const exercises = previous.transactions.filter(
    tx => isEquityCompensationExercise(tx) && tx.security_id === grantId,
  )
  if (
    !exercises.length ||
    (!isEarlyExercisable(issuanceOf(previous, grantId)) &&
      !isEarlyExercisable(issuanceOf(candidate, grantId)))
  )
    return
  const from = exercises.map(tx => tx.date).sort()[0]!
  const last = [...previous.transactions, ...candidate.transactions]
    .map(tx => tx.date)
    .sort()
    .at(-1)!
  const tranches = (pkg: Package) =>
    earlyExerciseState(pkg, last)
      .securities.get(grantId)
      ?.schedule.map(t => t.date) ?? []
  const dates = new Set([
    ...candidate.transactions.map(tx => tx.date),
    ...tranches(previous),
    ...tranches(candidate),
  ])
  for (const date of [...dates].sort()) {
    if (date < from) continue
    const before = earlyExerciseState(previous, date)
    const after = earlyExerciseState(candidate, date)
    for (const { stock, shares, prior } of increasedRestrictions(
      before,
      after,
    )) {
      throw new EngineError(restrictionMessage(stock, shares, prior, date))
    }
  }
}

function vestedShortfall(pkg: Package, securityId: string, date: IsoDate) {
  const { securities, terms, orderById } = replay(pkg, date)
  const sec = securities.get(securityId)
  if (sec?.kind !== 'stock' && sec?.kind !== 'equity_compensation') return ZERO
  if (sec.vestsWith) return ZERO
  const spent = vestedSpent(sec)
  if (spent.isZero()) return ZERO
  const vested = vestedThrough(sec, scheduleFor(sec, terms, orderById), date)
  return Decimal.max(ZERO, spent.minus(vested))
}

const spendsVestedShares = (tx: Transaction) =>
  tx.object_type === 'TX_STOCK_TRANSFER' ||
  tx.object_type === 'TX_STOCK_CONVERSION' ||
  isEquityCompensationExercise(tx)

const isVestingCheckpoint = (tx: Transaction): tx is SecurityTransaction =>
  'security_id' in tx &&
  (spendsVestedShares(tx) ||
    tx.object_type === 'TX_VESTING_START' ||
    tx.object_type === 'TX_VESTING_EVENT')

const missingRestriction = (securityId: string, date: IsoDate) =>
  new EngineError(
    `Unvested shares must stay with the stock until they vest or are repurchased (${securityId}, ${date})`,
  )

/** Issued stock cannot gain restrictions beyond its holder's consent (DGCL § 202(b)). */
function validateEarlyExerciseAppends(
  previous: Package,
  candidate: Package,
  added: readonly Transaction[],
): void {
  const from = added.map(tx => tx.date).sort()[0]
  if (
    !from ||
    !candidate.transactions.some(tx => isIssuance(tx) && isEarlyExercisable(tx))
  )
    return
  const dates = new Set(candidate.transactions.map(tx => tx.date))
  const agreements = new Map<string, ShareLimit | undefined>()
  for (const date of [...dates].sort()) {
    if (date < from) continue
    const after = earlyExerciseState(candidate, date)
    if (
      !after.missing.size &&
      ![...after.restricted.values()].some(shares => shares.gt(0))
    )
      continue
    const before = earlyExerciseState(previous, date)
    for (const { stock, shares, prior } of increasedRestrictions(
      before,
      after,
    )) {
      if (!agreements.has(stock.id)) {
        agreements.set(stock.id, recordedRestriction(previous, stock))
      }
      const cap = agreements.get(stock.id)
      if (cap && !exceeds(shares, stock.quantity, cap)) continue
      const limit = cap && exceeds(cap.shares, cap.total, prior) ? cap : prior
      const grant = after.securities.get(stock.vestsWith!)!.customId
      throw new EngineError(
        `${restrictionMessage(stock, shares, limit, date)}. To keep those terms, accelerate ${grant} first`,
      )
    }
    for (const [securityId, shares] of after.missing) {
      const prior = shareLimit(before, before.missing, securityId)
      if (
        !prior ||
        exceeds(shares, after.securities.get(securityId)!.quantity, prior)
      ) {
        throw missingRestriction(securityId, date)
      }
    }
  }
}

function vestingAffectedBy(pkg: Package, tx: Transaction): string[] {
  if (
    tx.object_type === 'CE_STAKEHOLDER_STATUS' &&
    terminationReason(tx.new_status)
  ) {
    return pkg.transactions.flatMap(entry =>
      isIssuance(entry) &&
      entry.stakeholder_id === tx.stakeholder_id &&
      entry.date <= tx.date
        ? [entry.security_id]
        : [],
    )
  }
  return isVestingCheckpoint(tx) ? [tx.security_id] : []
}

function* restrictedStockTransferBalances(pkg: Package) {
  for (const [order, tx] of pkg.transactions.entries()) {
    if (tx.object_type !== 'TX_STOCK_TRANSFER' || !tx.balance_security_id)
      continue
    const { securities, terms, orderById } = replay(
      beforeTransaction(pkg, tx, order),
      tx.date,
    )
    const source = securities.get(tx.security_id)
    if (!source || source.vestsWith) continue
    applySecurityVesting(source, terms, orderById, tx.date)
    if (source.unvested.gt(0)) yield { tx, source }
  }
}

function validateStockTransferBalances(previous: Package, candidate: Package) {
  let already: Set<string> | undefined
  for (const { tx, source } of restrictedStockTransferBalances(candidate)) {
    already ??= new Set(
      Array.from(restrictedStockTransferBalances(previous), ({ tx }) => tx.id),
    )
    if (already.has(tx.id)) continue
    throw new EngineError(
      `${source.customId} still has unvested shares on ${tx.date}; transfer without a balance certificate`,
    )
  }
}

/** Appends cannot increase a vested-share shortfall for transfers, conversions, or exercises. */
export function validateAppendedVesting(
  previous: Package,
  candidate: Package,
  added: readonly Transaction[],
): void {
  const fromBySecurity = new Map<string, IsoDate>()
  for (const tx of added) {
    for (const securityId of vestingAffectedBy(candidate, tx)) {
      fromBySecurity.set(
        securityId,
        earliest(fromBySecurity.get(securityId) ?? tx.date, tx.date),
      )
    }
  }
  for (const [securityId, from] of fromBySecurity) {
    if (isEarlyExercisable(issuanceOf(candidate, securityId))) continue
    const events = candidate.transactions.filter(
      tx => isVestingCheckpoint(tx) && tx.security_id === securityId,
    )
    if (!events.some(spendsVestedShares)) continue
    const label = events.some(isEquityCompensationExercise)
      ? 'Option exercises'
      : 'Stock transactions'
    const dates = new Set(events.map(tx => (tx.date < from ? from : tx.date)))
    for (const date of [...dates].sort()) {
      const shortfall = vestedShortfall(candidate, securityId, date)
      if (
        shortfall.gt(0) &&
        shortfall.gt(vestedShortfall(previous, securityId, date))
      ) {
        throw new EngineError(`${label} exceed vested shares on ${date}`)
      }
    }
  }
  validateEarlyExerciseAppends(previous, candidate, added)
  validateStockTransferBalances(previous, candidate)
  validateVestedRepurchases(previous, candidate)
}

type PlanUsage = Pick<PlanState, 'awards' | 'issued' | 'retired'>
const unusedPlan: PlanUsage = { awards: ZERO, issued: ZERO, retired: ZERO }
const usedShares = ({ awards, issued, retired }: PlanUsage) =>
  awards.plus(issued).plus(retired)

function shareUsage(securities: Iterable<Security>) {
  const outstanding = new Map<string, Decimal>()
  const pools = new Map<string, PlanUsage>()
  let totalOutstanding = ZERO
  for (const sec of securities) {
    if (sec.kind === 'stock') {
      const id = sec.stockClassId!
      outstanding.set(id, (outstanding.get(id) ?? ZERO).plus(sec.outstanding))
      totalOutstanding = totalOutstanding.plus(sec.outstanding)
    }
    if (!sec.stockPlanId) continue
    const usage = pools.get(sec.stockPlanId) ?? { ...unusedPlan }
    usage.retired = usage.retired.plus(sec.returnable)
    if (sec.kind === 'stock') usage.issued = usage.issued.plus(sec.outstanding)
    if (sec.kind === 'equity_compensation')
      usage.awards = usage.awards.plus(sec.outstanding)
    pools.set(sec.stockPlanId, usage)
  }
  return { outstanding, pools, totalOutstanding }
}

/** Closing issuances require approved classes with enough authorization through the last ledger date. */
export function validateFinancingShares(
  pkg: Package,
  date: IsoDate,
  added: readonly Transaction[],
): void {
  const issuedClasses = new Set(
    added.flatMap(tx =>
      tx.object_type === 'TX_STOCK_ISSUANCE' ? [tx.stock_class_id] : [],
    ),
  )
  const classes = pkg.stockClasses.filter(cls => issuedClasses.has(cls.id))
  const unapproved = classes.find(cls => !approvedBy(cls, date))
  if (unapproved) {
    throw new EngineError(`${unapproved.name} is not approved on ${date}`)
  }
  for (const day of replayDays(pkg, ledgerEnd(pkg, date))) {
    if (day.date < date) continue
    const { outstanding } = shareUsage(day.securities.values())
    for (const { id, name } of classes) {
      const { authorized } = day.stockClasses.get(id)!
      const used = outstanding.get(id) ?? ZERO
      if (!(authorized instanceof Decimal) || used.lte(authorized)) continue
      throw new EngineError(
        `${name} would have ${used.toFixed()} outstanding on ${day.date}, above its ${authorized.toFixed()} authorized shares`,
      )
    }
  }
}

type CapacityAdjustment =
  StockClassAuthorizedSharesAdjustment | StockPlanPoolAdjustment

type EffectiveCapacity = { adjustment: CapacityAdjustment; units: Ratio }

const isCapacityAdjustment = (tx: Transaction): tx is CapacityAdjustment =>
  tx.object_type === 'TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT' ||
  tx.object_type === 'TX_STOCK_PLAN_POOL_ADJUSTMENT'

const capacityKey = (kind: 'class' | 'plan', id: string) => `${kind}:${id}`
const capacitySubject = (tx: CapacityAdjustment) =>
  tx.object_type === 'TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT'
    ? capacityKey('class', tx.stock_class_id)
    : capacityKey('plan', tx.stock_plan_id)

function capacityOf(
  tx: CapacityAdjustment,
  {
    stockClasses,
    stockPlans,
    capacities,
  }: Pick<Snapshot, 'stockClasses' | 'stockPlans'> & {
    capacities: ReadonlyMap<string, EffectiveCapacity>
  },
  { outstanding, pools }: ReturnType<typeof shareUsage>,
) {
  const units = capacities.get(capacitySubject(tx))?.units ?? unitRatio
  if (tx.object_type === 'TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT') {
    const authorized = stockClasses.get(tx.stock_class_id)?.authorized
    return {
      used: outstanding.get(tx.stock_class_id) ?? ZERO,
      limit: authorized instanceof Decimal ? authorized : undefined,
      description: 'outstanding',
      units,
    }
  }
  return {
    used: usedShares(pools.get(tx.stock_plan_id) ?? unusedPlan),
    limit: stockPlans.get(tx.stock_plan_id)?.reserved,
    description: 'granted, issued or retired',
    units,
  }
}

function firstChangedDate(
  before: Package,
  after: Package,
): IsoDate | undefined {
  const remaining = new Map(before.transactions.map(tx => [tx.id, tx]))
  const dates: IsoDate[] = []
  for (const tx of after.transactions) {
    const old = remaining.get(tx.id)
    remaining.delete(tx.id)
    if (old !== tx) dates.push(old ? earliest(old.date, tx.date) : tx.date)
  }
  for (const tx of remaining.values()) dates.push(tx.date)
  return dates.sort()[0]
}

// Cross-multiply in adjustment units without rounding a division.
const inCommonUnits = (amount: Decimal, units: Ratio, other: Ratio) =>
  amount.mul(units.denominator).mul(other.numerator)

/**
 * Ledger edits cannot introduce fractional split balances or worsen a class or plan adjustment's shortfall.
 * A new issuer authorization covers outstanding shares on its date without constraining issuance.
 */
export function validateShareChange(before: Package, after: Package): void {
  const original = new Set(before.transactions.map(tx => tx.id))
  const isNewIssuerAdjustment = (
    tx: Transaction,
  ): tx is IssuerAuthorizedSharesAdjustment =>
    tx.object_type === 'TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT' &&
    !original.has(tx.id)
  if (
    !after.transactions.some(
      tx =>
        isCapacityAdjustment(tx) ||
        tx.object_type === 'TX_STOCK_CLASS_SPLIT' ||
        isNewIssuerAdjustment(tx),
    )
  )
    return
  const from = firstChangedDate(before, after)
  if (!from) return
  const checkpoints = before.transactions
    .filter(tx => tx.date >= from)
    .map(tx => tx.date)
  const end = ledgerEnd(after, ledgerEnd(before, from))
  const priorDay = ledgerDayReader(
    before,
    end,
    after.transactions.map(tx => tx.date),
  )
  for (const day of replayDays(after, end, checkpoints)) {
    if (day.date < from) continue
    for (const tx of day.transactions) {
      const fractions = day.splitFractions.get(tx.id)
      if (!fractions) continue
      const old = original.has(tx.id)
        ? priorDay(day.date)?.splitFractions.get(tx.id)
        : undefined
      const changed = new Set<string>()
      for (const [key, { label, shares }] of fractions) {
        const prior = old?.get(key)?.shares
        if (!prior || !shares.eq(prior)) changed.add(label)
      }
      if (changed.size) {
        throw new EngineError(
          `The split on ${day.date} leaves a fraction of a share on ${[...changed].join(', ')}`,
        )
      }
    }
    const issuerAdjustments = day.transactions.filter(isNewIssuerAdjustment)
    if (!day.capacities.size && !issuerAdjustments.length) continue
    const usage = shareUsage(day.securities.values())
    for (const { new_shares_authorized } of issuerAdjustments) {
      const limit = dec(new_shares_authorized)
      if (usage.totalOutstanding.gt(limit)) {
        throw new EngineError(
          `The company has ${usage.totalOutstanding.toFixed()} shares outstanding on ${day.date}, above ${limit.toFixed()} authorized shares`,
        )
      }
    }
    let priorUsage: typeof usage | undefined
    for (const { adjustment } of day.capacities.values()) {
      const { used, limit, description, units } = capacityOf(
        adjustment,
        day,
        usage,
      )
      if (!limit || used.lte(limit)) continue
      if (original.has(adjustment.id)) {
        const past = priorDay(day.date)!
        const old = capacityOf(
          adjustment,
          past,
          (priorUsage ??= shareUsage(past.securities.values())),
        )
        if (
          old.limit &&
          inCommonUnits(used.minus(limit), units, old.units).lte(
            inCommonUnits(old.used.minus(old.limit), old.units, units),
          )
        )
          continue
      }
      throw new EngineError(
        `${used.toFixed()} are ${description} on ${day.date}`,
      )
    }
  }
}

/** The cap table as of a date: a fold over every transaction dated on or before it. */
export function snapshot(pkg: Package, asOf: IsoDate): Snapshot {
  const {
    issuerAuthorized,
    securities,
    stockClasses,
    stockPlans,
    terms,
    orderById,
  } = replay(pkg, asOf)

  for (const sec of securities.values()) {
    if (sec.kind === 'convertible' || sec.status === 'retracted') continue
    applySecurityVesting(sec, terms, orderById, asOf)
  }
  const { missing } = earlyExercisedVesting(securities, asOf)
  const lost = missing.keys().next().value
  if (lost !== undefined) throw missingRestriction(lost, asOf)

  const holdings = new Map<string, Holding>(
    pkg.stakeholders.map(s => [
      s.id,
      {
        stakeholderId: s.id,
        stock: new Map(),
        asConverted: ZERO,
        equityCompensation: ZERO,
        equityCompensationVested: ZERO,
        warrants: ZERO,
        convertibles: new Map(),
        fullyDiluted: ZERO,
        ownership: ZERO,
        votes: ZERO,
        voting: ZERO,
      },
    ]),
  )

  for (const sec of securities.values()) {
    if (sec.outstanding.isZero()) continue
    const holding = holdings.get(sec.stakeholderId)!
    switch (sec.kind) {
      case 'stock': {
        const cls = stockClasses.get(sec.stockClassId!)!
        holding.stock.set(
          sec.stockClassId!,
          (holding.stock.get(sec.stockClassId!) ?? ZERO).plus(sec.outstanding),
        )
        holding.asConverted = holding.asConverted.plus(
          scaleByRatio(sec.outstanding, cls.conversionRatio),
        )
        holding.votes = holding.votes.plus(
          sec.outstanding.mul(cls.votesPerShare),
        )
        break
      }
      case 'equity_compensation':
        holding.equityCompensation = holding.equityCompensation.plus(
          sec.outstanding,
        )
        holding.equityCompensationVested =
          holding.equityCompensationVested.plus(sec.vested)
        break
      case 'warrant':
        holding.warrants = holding.warrants.plus(sec.outstanding)
        break
      case 'convertible': {
        const currency = sec.currency!
        holding.convertibles.set(
          currency,
          (holding.convertibles.get(currency) ?? ZERO).plus(sec.outstanding),
        )
        break
      }
    }
  }

  const usage = shareUsage(securities.values())
  for (const [id, cls] of stockClasses) {
    cls.outstanding = usage.outstanding.get(id) ?? ZERO
    cls.asConverted = scaleByRatio(cls.outstanding, cls.conversionRatio)
  }
  for (const [id, plan] of stockPlans) {
    const used = usage.pools.get(id) ?? unusedPlan
    Object.assign(plan, used, {
      available: plan.reserved.minus(usedShares(used)),
    })
  }

  const all = [...securities.values()].filter(s => !s.outstanding.isZero())
  const byKind = (kind: SecurityKind) =>
    sum(all.filter(s => s.kind === kind).map(s => s.outstanding))
  const asConverted = sum([...stockClasses.values()].map(c => c.asConverted))
  const equityCompensation = byKind('equity_compensation')
  const warrants = byKind('warrant')
  const poolAvailable = sum([...stockPlans.values()].map(p => p.available))
  const convertibles = new Map<string, Decimal>()
  for (const sec of all.filter(s => s.kind === 'convertible')) {
    const currency = sec.currency!
    convertibles.set(
      currency,
      (convertibles.get(currency) ?? ZERO).plus(sec.outstanding),
    )
  }
  const fullyDiluted = asConverted
    .plus(equityCompensation)
    .plus(warrants)
    .plus(poolAvailable)

  const votes = sum([...holdings.values()].map(h => h.votes))

  for (const holding of holdings.values()) {
    holding.fullyDiluted = holding.asConverted
      .plus(holding.equityCompensation)
      .plus(holding.warrants)
    holding.ownership = fullyDiluted.isZero()
      ? ZERO
      : holding.fullyDiluted.div(fullyDiluted)
    holding.voting = votes.isZero() ? ZERO : holding.votes.div(votes)
  }

  return {
    asOf,
    issuerAuthorized,
    securities,
    holdings,
    stockClasses,
    stockPlans,
    totals: {
      outstanding: usage.totalOutstanding,
      asConverted,
      equityCompensation,
      warrants,
      poolAvailable,
      fullyDiluted,
      convertibles,
      votes,
    },
  }
}
