import { earliest } from './dates.ts'
import { dec, Decimal, numeric, sum, ZERO } from './decimal.ts'
import type {
  IsoDate,
  Numeric,
  SecurityIssuance,
  SecurityTransaction,
  StockClass,
  StockPlan,
  StockPlanCancellationBehaviorType,
  Transaction,
  VestingTransaction,
} from './ocf/index.ts'
import { isIssuance, isVestingTransaction } from './ocf/index.ts'
import { EngineError, type Package } from './package.ts'
import { vestedAsOf, vestingSchedule, type Tranche } from './vesting.ts'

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
  stockClassId?: string
  stockPlanId?: string
  /** Shares as issued; for a convertible, the amount invested. */
  quantity: Decimal
  outstanding: Decimal
  status: SecurityStatus
  transferred: Decimal
  cancelled: Decimal
  repurchased: Decimal
  exercised: Decimal
  /** Splits applied since issuance; amounts recorded before one are scaled by it. */
  splits: { date: IsoDate; ratio: Decimal }[]
  /** The whole schedule; `vested` is what counts as of the snapshot date. */
  schedule: Tranche[]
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
  convertibles: Decimal
  fullyDiluted: Decimal
  ownership: Decimal
}

export interface ClassState {
  authorized: Decimal | 'UNLIMITED' | 'NOT APPLICABLE'
  conversionRatio: Decimal
  outstanding: Decimal
  asConverted: Decimal
}

export interface PlanState {
  reserved: Decimal
  /** Unexercised awards. */
  awards: Decimal
  /** Plan shares that are now outstanding stock: RSAs and exercised options. */
  issued: Decimal
  /** Cancelled or repurchased shares the plan's behaviour keeps out of the pool. */
  retired: Decimal
  available: Decimal
}

export interface Snapshot {
  asOf: IsoDate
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
    convertibles: Decimal
  }
}

const ratioOf = (ratio: { numerator: Numeric; denominator: Numeric }) =>
  dec(ratio.numerator).div(ratio.denominator)

const classRatio = (cls: StockClass): Decimal => {
  const right = cls.conversion_rights?.[0]
  return right?.conversion_mechanism.type === 'RATIO_CONVERSION'
    ? ratioOf(right.conversion_mechanism.ratio)
    : dec(1)
}

const authorizedOf = (
  value: Numeric | 'UNLIMITED' | 'NOT APPLICABLE',
): ClassState['authorized'] =>
  value === 'UNLIMITED' || value === 'NOT APPLICABLE' ? value : dec(value)

const kindOf = (tx: SecurityIssuance): SecurityKind => {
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
  switch (tx.object_type) {
    case 'TX_CONVERTIBLE_ISSUANCE':
      return dec(tx.investment_amount.amount)
    case 'TX_WARRANT_ISSUANCE':
      return dec(tx.quantity ?? 0)
    default:
      return dec(tx.quantity)
  }
}

/** Issuances first within a day so same-day transfers and balances resolve. */
const inLedgerOrder = (transactions: Transaction[]): Transaction[] =>
  transactions
    .map((tx, index) => ({ tx, index }))
    .sort(
      (a, b) =>
        a.tx.date.localeCompare(b.tx.date) ||
        Number(isIssuance(b.tx)) - Number(isIssuance(a.tx)) ||
        a.index - b.index,
    )
    .map(({ tx }) => tx)

/** The cap table as of a date: a fold over every transaction dated on or before it. */
export function snapshot(pkg: Package, asOf: IsoDate): Snapshot {
  const stakeholderIds = new Set(pkg.stakeholders.map(s => s.id))
  const classes = new Map(pkg.stockClasses.map(c => [c.id, c]))
  const plans = new Map(pkg.stockPlans.map(p => [p.id, p]))
  const terms = new Map(pkg.vestingTerms.map(t => [t.id, t]))
  const securities = new Map<string, Security>()
  const vestingStops = new Map<string, IsoDate>()
  const planOfResulting = new Map<string, string>()

  const stockClasses = new Map<string, ClassState>(
    pkg.stockClasses.map(c => [
      c.id,
      {
        authorized: authorizedOf(c.initial_shares_authorized),
        conversionRatio: classRatio(c),
        outstanding: ZERO,
        asConverted: ZERO,
      },
    ]),
  )
  const stockPlans = new Map<string, PlanState>(
    pkg.stockPlans
      .filter(p => !p.board_approval_date || p.board_approval_date <= asOf)
      .map(p => [
        p.id,
        {
          reserved: dec(p.initial_shares_reserved),
          awards: ZERO,
          issued: ZERO,
          retired: ZERO,
          available: ZERO,
        },
      ]),
  )

  const security = (tx: { id: string; security_id: string }): Security => {
    const found = securities.get(tx.security_id)
    if (!found) {
      throw new EngineError(`${tx.id}: no security ${tx.security_id}`)
    }
    if (found.status === 'retracted') {
      throw new EngineError(
        `${tx.id}: security ${tx.security_id} was retracted`,
      )
    }
    return found
  }

  const stockClass = (id: string, txId: string): ClassState => {
    const found = stockClasses.get(id)
    if (!found) throw new EngineError(`${txId}: no stock class ${id}`)
    return found
  }

  const stockPlan = (id: string, txId: string): PlanState => {
    const found = stockPlans.get(id)
    if (!found) throw new EngineError(`${txId}: no stock plan ${id}`)
    return found
  }

  const planBehaviour = (
    sec: Security,
  ): StockPlanCancellationBehaviorType | undefined =>
    sec.stockPlanId
      ? (plans.get(sec.stockPlanId)?.default_cancellation_behavior ??
        'RETURN_TO_POOL')
      : undefined

  const retire = (sec: Security, quantity: Decimal) => {
    const behaviour = planBehaviour(sec)
    if (behaviour && behaviour !== 'RETURN_TO_POOL' && sec.stockPlanId) {
      const plan = stockPlans.get(sec.stockPlanId)!
      plan.retired = plan.retired.plus(quantity)
    }
  }

  /** Take `quantity` off a security; with a balance security the rest lives on there. */
  const consume = (
    sec: Security,
    tx: { id: string },
    quantity: Decimal,
    status: SecurityStatus,
    counter: 'transferred' | 'cancelled' | 'repurchased' | 'exercised' | null,
    balanceId: string | undefined,
  ) => {
    if (quantity.gt(sec.outstanding)) {
      throw new EngineError(
        `${tx.id}: ${quantity} exceeds the ${sec.outstanding} outstanding on ${sec.id}`,
      )
    }
    if (counter) sec[counter] = sec[counter].plus(quantity)
    sec.outstanding = balanceId ? ZERO : sec.outstanding.minus(quantity)
    if (sec.outstanding.isZero()) sec.status = status
  }

  const stopVesting = (sec: Security, date: IsoDate) => {
    if (!vestingStops.has(sec.id)) vestingStops.set(sec.id, date)
  }

  const issue = (tx: SecurityIssuance) => {
    if (securities.has(tx.security_id)) {
      throw new EngineError(
        `${tx.id}: security ${tx.security_id} already issued`,
      )
    }
    if (!stakeholderIds.has(tx.stakeholder_id)) {
      throw new EngineError(`${tx.id}: no stakeholder ${tx.stakeholder_id}`)
    }
    const kind = kindOf(tx)
    const stockClassId =
      'stock_class_id' in tx && tx.stock_class_id
        ? tx.stock_class_id
        : undefined
    const stockPlanId =
      ('stock_plan_id' in tx && tx.stock_plan_id) ||
      planOfResulting.get(tx.security_id)
    if (stockClassId) stockClass(stockClassId, tx.id)
    if (stockPlanId) stockPlan(stockPlanId, tx.id)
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
      quantity,
      outstanding: quantity,
      status: 'outstanding',
      transferred: ZERO,
      cancelled: ZERO,
      repurchased: ZERO,
      exercised: ZERO,
      splits: [],
      schedule: [],
      vested: ZERO,
      unvested: ZERO,
      transactions: [tx],
    })
  }

  const apply = (tx: Transaction) => {
    if (isIssuance(tx)) return issue(tx)
    switch (tx.object_type) {
      case 'TX_VESTING_START':
      case 'TX_VESTING_EVENT':
      case 'TX_VESTING_ACCELERATION':
      case 'TX_STOCK_ACCEPTANCE':
      case 'TX_EQUITY_COMPENSATION_ACCEPTANCE':
      case 'TX_PLAN_SECURITY_ACCEPTANCE':
      case 'TX_CONVERTIBLE_ACCEPTANCE':
      case 'TX_WARRANT_ACCEPTANCE':
        return
      case 'TX_STOCK_TRANSFER':
      case 'TX_EQUITY_COMPENSATION_TRANSFER':
      case 'TX_PLAN_SECURITY_TRANSFER':
      case 'TX_WARRANT_TRANSFER':
        return consume(
          security(tx),
          tx,
          dec(tx.quantity),
          'transferred',
          'transferred',
          tx.balance_security_id,
        )
      case 'TX_CONVERTIBLE_TRANSFER':
        return consume(
          security(tx),
          tx,
          dec(tx.amount.amount),
          'transferred',
          'transferred',
          tx.balance_security_id,
        )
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
        return retire(sec, quantity)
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
        return retire(sec, quantity)
      }
      case 'TX_EQUITY_COMPENSATION_EXERCISE':
      case 'TX_PLAN_SECURITY_EXERCISE': {
        const sec = security(tx)
        for (const id of tx.resulting_security_ids) {
          if (sec.stockPlanId) planOfResulting.set(id, sec.stockPlanId)
        }
        return consume(
          sec,
          tx,
          dec(tx.quantity),
          'exercised',
          'exercised',
          undefined,
        )
      }
      case 'TX_EQUITY_COMPENSATION_RELEASE':
      case 'TX_PLAN_SECURITY_RELEASE': {
        const sec = security(tx)
        for (const id of tx.resulting_security_ids) {
          if (sec.stockPlanId) planOfResulting.set(id, sec.stockPlanId)
        }
        return consume(
          sec,
          tx,
          dec(tx.quantity),
          'released',
          'exercised',
          undefined,
        )
      }
      case 'TX_WARRANT_EXERCISE': {
        const sec = security(tx)
        return consume(
          sec,
          tx,
          sec.outstanding,
          'exercised',
          'exercised',
          undefined,
        )
      }
      case 'TX_STOCK_CONVERSION':
        return consume(
          security(tx),
          tx,
          dec(tx.quantity_converted),
          'converted',
          null,
          tx.balance_security_id,
        )
      case 'TX_CONVERTIBLE_CONVERSION': {
        const sec = security(tx)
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
        return consume(sec, tx, sec.outstanding, 'reissued', null, undefined)
      }
      case 'TX_STOCK_RETRACTION':
      case 'TX_EQUITY_COMPENSATION_RETRACTION':
      case 'TX_PLAN_SECURITY_RETRACTION':
      case 'TX_CONVERTIBLE_RETRACTION':
      case 'TX_WARRANT_RETRACTION': {
        const sec = security(tx)
        sec.outstanding = ZERO
        sec.status = 'retracted'
        return
      }
      case 'TX_STOCK_PLAN_RETURN_TO_POOL': {
        const plan = stockPlan(tx.stock_plan_id, tx.id)
        plan.retired = plan.retired.minus(tx.quantity)
        return
      }
      case 'TX_STOCK_PLAN_POOL_ADJUSTMENT':
        stockPlan(tx.stock_plan_id, tx.id).reserved = dec(tx.shares_reserved)
        return
      case 'TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT':
        stockClass(tx.stock_class_id, tx.id).authorized = dec(
          tx.new_shares_authorized,
        )
        return
      case 'TX_STOCK_CLASS_CONVERSION_RATIO_ADJUSTMENT':
        stockClass(tx.stock_class_id, tx.id).conversionRatio = ratioOf(
          tx.new_ratio_conversion_mechanism.ratio,
        )
        return
      case 'TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT':
        return
      case 'TX_STOCK_CLASS_SPLIT': {
        const cls = stockClass(tx.stock_class_id, tx.id)
        const ratio = ratioOf(tx.split_ratio)
        if (cls.authorized instanceof Decimal) {
          cls.authorized = cls.authorized.mul(ratio)
        }
        for (const sec of securities.values()) {
          const affected =
            sec.stockClassId === tx.stock_class_id ||
            (sec.kind === 'equity_compensation' &&
              !sec.stockClassId &&
              plans
                .get(sec.stockPlanId ?? '')
                ?.stock_class_ids?.includes(tx.stock_class_id))
          if (!affected || sec.kind === 'convertible') continue
          for (const key of [
            'quantity',
            'outstanding',
            'transferred',
            'cancelled',
            'repurchased',
            'exercised',
          ] as const) {
            sec[key] = sec[key].mul(ratio)
          }
          sec.splits.push({ date: tx.date, ratio })
        }
        for (const [id, plan] of plans) {
          if (plan.stock_class_ids?.includes(tx.stock_class_id)) {
            const state = stockPlans.get(id)!
            state.reserved = state.reserved.mul(ratio)
            state.retired = state.retired.mul(ratio)
          }
        }
        return
      }
      default:
        throw new EngineError(
          `${(tx as { id: string }).id}: unsupported transaction ${(tx as { object_type: string }).object_type}`,
        )
    }
  }

  const transactions = inLedgerOrder(
    pkg.transactions.filter(tx => tx.date <= asOf),
  )
  for (const tx of transactions) {
    apply(tx)
    if ('security_id' in tx && !isIssuance(tx) && !isVestingTransaction(tx)) {
      securities.get(tx.security_id)?.transactions.push(tx)
    }
  }
  // A balance security's vesting start is dated at the original grant's, before its own issuance.
  for (const tx of transactions) {
    if (isVestingTransaction(tx))
      securities.get(tx.security_id)?.transactions.push(tx)
  }

  for (const sec of securities.values()) {
    if (sec.kind === 'convertible' || sec.status === 'retracted') continue
    const { issuance } = sec
    const termsId =
      'vesting_terms_id' in issuance ? issuance.vesting_terms_id : undefined
    if (termsId && !terms.has(termsId)) {
      throw new EngineError(`${issuance.id}: no vesting terms ${termsId}`)
    }
    const scaleAfter = (date: IsoDate) =>
      sec.splits
        .filter(split => split.date > date)
        .reduce((factor, split) => factor.mul(split.ratio), dec(1))
    sec.schedule = vestingSchedule({
      quantity: sec.quantity,
      issuanceDate: sec.date,
      terms: termsId ? terms.get(termsId) : undefined,
      vestings:
        'vestings' in issuance
          ? issuance.vestings?.map(v => ({
              ...v,
              amount: numeric(dec(v.amount).mul(scaleAfter(sec.date))),
            }))
          : undefined,
      transactions: sec.transactions
        .filter((tx): tx is VestingTransaction => isVestingTransaction(tx))
        .map(tx =>
          tx.object_type === 'TX_VESTING_ACCELERATION'
            ? {
                ...tx,
                quantity: numeric(dec(tx.quantity).mul(scaleAfter(tx.date))),
              }
            : tx,
        ),
    })
    const vestedRaw = vestedAsOf(
      sec.schedule,
      earliest(asOf, vestingStops.get(sec.id) ?? asOf),
    )
    const spent =
      sec.kind === 'stock'
        ? sec.transferred
        : sec.transferred.plus(sec.exercised)
    sec.vested = Decimal.max(
      ZERO,
      Decimal.min(vestedRaw.minus(spent), sec.outstanding),
    )
    sec.unvested = sec.outstanding.minus(sec.vested)
  }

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
        convertibles: ZERO,
        fullyDiluted: ZERO,
        ownership: ZERO,
      },
    ]),
  )

  for (const sec of securities.values()) {
    if (sec.outstanding.isZero()) continue
    const holding = holdings.get(sec.stakeholderId)!
    switch (sec.kind) {
      case 'stock': {
        const cls = stockClasses.get(sec.stockClassId!)!
        cls.outstanding = cls.outstanding.plus(sec.outstanding)
        holding.stock.set(
          sec.stockClassId!,
          (holding.stock.get(sec.stockClassId!) ?? ZERO).plus(sec.outstanding),
        )
        holding.asConverted = holding.asConverted.plus(
          sec.outstanding.mul(cls.conversionRatio),
        )
        if (sec.stockPlanId) {
          const plan = stockPlans.get(sec.stockPlanId)!
          plan.issued = plan.issued.plus(sec.outstanding)
        }
        break
      }
      case 'equity_compensation':
        holding.equityCompensation = holding.equityCompensation.plus(
          sec.outstanding,
        )
        holding.equityCompensationVested =
          holding.equityCompensationVested.plus(sec.vested)
        if (sec.stockPlanId) {
          const plan = stockPlans.get(sec.stockPlanId)!
          plan.awards = plan.awards.plus(sec.outstanding)
        }
        break
      case 'warrant':
        holding.warrants = holding.warrants.plus(sec.outstanding)
        break
      case 'convertible':
        holding.convertibles = holding.convertibles.plus(sec.outstanding)
        break
    }
  }

  for (const cls of stockClasses.values()) {
    cls.asConverted = cls.outstanding.mul(cls.conversionRatio)
  }
  for (const plan of stockPlans.values()) {
    plan.available = plan.reserved
      .minus(plan.awards)
      .minus(plan.issued)
      .minus(plan.retired)
  }

  const all = [...securities.values()].filter(s => !s.outstanding.isZero())
  const byKind = (kind: SecurityKind) =>
    sum(all.filter(s => s.kind === kind).map(s => s.outstanding))
  const asConverted = sum([...stockClasses.values()].map(c => c.asConverted))
  const equityCompensation = byKind('equity_compensation')
  const warrants = byKind('warrant')
  const poolAvailable = sum([...stockPlans.values()].map(p => p.available))
  const fullyDiluted = asConverted
    .plus(equityCompensation)
    .plus(warrants)
    .plus(poolAvailable)

  for (const holding of holdings.values()) {
    holding.fullyDiluted = holding.asConverted
      .plus(holding.equityCompensation)
      .plus(holding.warrants)
    holding.ownership = fullyDiluted.isZero()
      ? ZERO
      : holding.fullyDiluted.div(fullyDiluted)
  }

  return {
    asOf,
    securities,
    holdings,
    stockClasses,
    stockPlans,
    totals: {
      outstanding: byKind('stock'),
      asConverted,
      equityCompensation,
      warrants,
      poolAvailable,
      fullyDiluted,
      convertibles: byKind('convertible'),
    },
  }
}
