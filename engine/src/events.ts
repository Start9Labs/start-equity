import type { Decimal } from './decimal.ts'
import {
  ledgerEnd,
  poolReturnTransaction,
  ratioConversionRight,
  snapshot,
  splitPlanIds,
  validateShareChange,
  type Snapshot,
} from './ledger.ts'
import {
  eventWithSubject,
  type CapTableEvent,
  type EventSubject,
  type IsoDate,
  type IssuerAuthorizedSharesAdjustment,
  type StockClassAuthorizedSharesAdjustment,
  type StockClassSplit,
  type StockPlanPoolAdjustment,
  type Transaction,
} from './ocf/index.ts'
import {
  EngineError,
  engineProblem,
  withTransactions,
  type Package,
} from './package.ts'
import { dateOf, positive, wholeShares, type NewId } from './record.ts'

const approvals = (input: {
  boardApproval: string
  stockholderApproval: string
}) => ({
  ...(input.boardApproval && {
    board_approval_date: dateOf(input.boardApproval),
  }),
  ...(input.stockholderApproval && {
    stockholder_approval_date: dateOf(input.stockholderApproval),
  }),
})

function numericField(label: string, check: typeof positive) {
  const parse = (value: string): Decimal => {
    if (!value) throw new EngineError(`${label} is required`)
    return check(value, label)
  }
  return {
    label,
    parse,
    problem: (value: string) => engineProblem(() => parse(value)),
  } as const
}

const authorization = {
  shares: numericField('Authorized shares', wholeShares),
} as const

/** The labels and value checks for the numeric fields of each event. */
export const EVENT_NUMBERS = {
  split: {
    numerator: numericField('Shares after', positive),
    denominator: numericField('Shares before', positive),
  },
  ratio: {
    numerator: numericField('Converts into', positive),
    denominator: numericField('Shares of the class', positive),
  },
  authorized: authorization,
  issuer: authorization,
  reserved: { shares: numericField('Reserved shares', wholeShares) },
  return: { shares: numericField('Shares', positive) },
} as const

/** A class, issuer or stock plan event that can be recorded. */
export type EventKind = keyof typeof EVENT_NUMBERS

const ratio = (
  fields: (typeof EVENT_NUMBERS)['split' | 'ratio'],
  input: SplitInput,
) => ({
  numerator: fields.numerator.parse(input.numerator).toFixed(),
  denominator: fields.denominator.parse(input.denominator).toFixed(),
})

function classOn(pkg: Package, stockClassId: string, before: Snapshot) {
  const state = before.stockClasses.get(stockClassId)
  if (!state) {
    const cls = pkg.stockClasses.find(c => c.id === stockClassId)
    throw new EngineError(
      cls
        ? `${cls.name} was approved on ${cls.board_approval_date}`
        : `No stock class ${stockClassId}`,
    )
  }
  return state
}

function planOn(pkg: Package, stockPlanId: string, before: Snapshot) {
  const state = before.stockPlans.get(stockPlanId)
  if (!state) {
    const plan = pkg.stockPlans.find(p => p.id === stockPlanId)
    throw new EngineError(
      plan
        ? `${plan.plan_name} was approved on ${plan.board_approval_date}`
        : `No stock plan ${stockPlanId}`,
    )
  }
  return state
}

export interface SplitInput {
  date: string
  /** Shares after the split for every `denominator` before it. */
  numerator: string
  denominator: string
}

/** Records a split only when affected balances stay whole and later quantities keep their units. */
export function classSplit(
  pkg: Package,
  stockClassId: string,
  input: SplitInput,
  newId: NewId,
): Transaction {
  const date = dateOf(input.date)
  const before = snapshot(pkg, date)
  classOn(pkg, stockClassId, before)
  const split_ratio = ratio(EVENT_NUMBERS.split, input)
  if (split_ratio.numerator === split_ratio.denominator) {
    throw new EngineError('A split changes the number of shares')
  }
  const end = ledgerEnd(pkg, date)
  if (end > date) {
    const plans = splitPlanIds(pkg.stockPlans, stockClassId, date)
    const inClass = new Set(
      [...snapshot(pkg, end).securities.values()]
        .filter(
          sec =>
            sec.stockClassId === stockClassId ||
            plans.has(sec.stockPlanId ?? ''),
        )
        .map(sec => sec.id),
    )
    const latest = pkg.transactions
      .filter(
        tx =>
          ('security_id' in tx && inClass.has(tx.security_id)) ||
          ('stock_class_id' in tx && tx.stock_class_id === stockClassId) ||
          ('stock_plan_id' in tx && plans.has(tx.stock_plan_id ?? '')),
      )
      .reduce((last, tx) => (tx.date > last ? tx.date : last), date)
    if (latest > date) {
      throw new EngineError(
        `The class has transactions up to ${latest}; a split comes after them`,
      )
    }
  }
  const tx: StockClassSplit = {
    id: newId(),
    object_type: 'TX_STOCK_CLASS_SPLIT',
    date,
    stock_class_id: stockClassId,
    split_ratio,
  }
  validateShareChange(pkg, withTransactions(pkg, [tx]))
  return tx
}

export interface SharesInput {
  date: string
  shares: string
  boardApproval: string
  stockholderApproval: string
}

/** A new number of authorized shares for a class, never below what is outstanding. */
export function classAuthorization(
  pkg: Package,
  stockClassId: string,
  input: SharesInput,
  newId: NewId,
): Transaction {
  const date = dateOf(input.date)
  classOn(pkg, stockClassId, snapshot(pkg, date))
  const tx: StockClassAuthorizedSharesAdjustment = {
    id: newId(),
    object_type: 'TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT',
    date,
    stock_class_id: stockClassId,
    new_shares_authorized: authorization.shares.parse(input.shares).toFixed(),
    ...approvals(input),
  }
  validateShareChange(pkg, withTransactions(pkg, [tx]))
  return tx
}

/** A new issuer authorization, at least the outstanding shares on its date. */
export function issuerAuthorization(
  pkg: Package,
  input: SharesInput,
  newId: NewId,
): IssuerAuthorizedSharesAdjustment {
  const tx: IssuerAuthorizedSharesAdjustment = {
    id: newId(),
    object_type: 'TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT',
    date: dateOf(input.date),
    issuer_id: pkg.issuer.id,
    new_shares_authorized: authorization.shares.parse(input.shares).toFixed(),
    ...approvals(input),
  }
  validateShareChange(pkg, withTransactions(pkg, [tx]))
  return tx
}

/** A new ratio for the class's single ratio conversion right. */
export function classConversionRatio(
  pkg: Package,
  stockClassId: string,
  input: SplitInput,
  newId: NewId,
): Transaction {
  const date = dateOf(input.date)
  classOn(pkg, stockClassId, snapshot(pkg, date))
  const cls = pkg.stockClasses.find(c => c.id === stockClassId)!
  const right = ratioConversionRight(cls)
  if (!right) {
    throw new EngineError('The class has no single ratio conversion right')
  }
  return {
    id: newId(),
    object_type: 'TX_STOCK_CLASS_CONVERSION_RATIO_ADJUSTMENT',
    date,
    stock_class_id: stockClassId,
    new_ratio_conversion_mechanism: {
      ...right.conversion_mechanism,
      ratio: ratio(EVENT_NUMBERS.ratio, input),
    },
  }
}

/** A new total reserved for a plan, never below what it has granted, issued or retired. */
export function poolAdjustment(
  pkg: Package,
  stockPlanId: string,
  input: SharesInput,
  newId: NewId,
): Transaction {
  const date = dateOf(input.date)
  planOn(pkg, stockPlanId, snapshot(pkg, date))
  const tx: StockPlanPoolAdjustment = {
    id: newId(),
    object_type: 'TX_STOCK_PLAN_POOL_ADJUSTMENT',
    date,
    stock_plan_id: stockPlanId,
    shares_reserved: EVENT_NUMBERS.reserved.shares
      .parse(input.shares)
      .toFixed(),
    ...approvals(input),
  }
  validateShareChange(pkg, withTransactions(pkg, [tx]))
  return tx
}

/** The plan's securities with retired shares not yet returned to its pool. */
export function retiredShares(state: Snapshot, stockPlanId: string) {
  return [...state.securities.values()]
    .filter(sec => sec.stockPlanId === stockPlanId && sec.returnable.gt(0))
    .map(sec => ({
      securityId: sec.id,
      customId: sec.customId,
      shares: sec.returnable.toFixed(),
    }))
}

/** Returns retired shares of one security to its plan's pool. */
export function poolReturn(
  pkg: Package,
  stockPlanId: string,
  input: { date: string; securityId: string; quantity: string },
  newId: NewId,
): Transaction {
  const date = dateOf(input.date)
  const before = snapshot(pkg, date)
  planOn(pkg, stockPlanId, before)
  const retired = retiredShares(before, stockPlanId).find(
    r => r.securityId === input.securityId,
  )
  if (!retired) throw new EngineError('Choose a security with retired shares')
  const quantity = EVENT_NUMBERS.return.shares.parse(input.quantity)
  if (quantity.gt(retired.shares)) {
    throw new EngineError(
      `Only ${retired.shares} of ${retired.customId} are retired`,
    )
  }
  return poolReturnTransaction(
    { date, security_id: input.securityId, quantity: quantity.toFixed() },
    stockPlanId,
    newId(),
  )
}

export type { CapTableEvent, EventSubject } from './ocf/index.ts'

const sameSubject = (a: EventSubject, b: EventSubject): boolean => {
  switch (a.kind) {
    case 'stockClass':
      return b.kind === 'stockClass' && a.stockClassId === b.stockClassId
    case 'plan':
      return b.kind === 'plan' && a.planId === b.planId
    case 'issuer':
      return b.kind === 'issuer'
  }
}

/** The subject's events dated through `asOf`, oldest first and in ledger order within a day. */
export const eventHistory = (
  pkg: Package,
  subject: EventSubject,
  asOf: IsoDate,
): CapTableEvent[] =>
  pkg.transactions
    .flatMap(tx => {
      if (tx.date > asOf) return []
      const match = eventWithSubject(tx)
      return match && sameSubject(match.subject, subject) ? [match.event] : []
    })
    .sort((a, b) => a.date.localeCompare(b.date))
