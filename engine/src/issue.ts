import { issuanceKind, type Security } from './ledger.ts'
import { isIssuance } from './ocf/index.ts'
import type {
  ConvertibleIssuance,
  IsoDate,
  Monetary,
  Numeric,
  SecurityIssuance,
  TerminationWindow,
  Transaction,
  WarrantIssuance,
} from './ocf/index.ts'
import type { Package } from './package.ts'

const ACCEPTANCE = {
  stock: 'TX_STOCK_ACCEPTANCE',
  equity_compensation: 'TX_EQUITY_COMPENSATION_ACCEPTANCE',
  convertible: 'TX_CONVERTIBLE_ACCEPTANCE',
  warrant: 'TX_WARRANT_ACCEPTANCE',
} as const

const RETRACTION = {
  stock: 'TX_STOCK_RETRACTION',
  equity_compensation: 'TX_EQUITY_COMPENSATION_RETRACTION',
  convertible: 'TX_CONVERTIBLE_RETRACTION',
  warrant: 'TX_WARRANT_RETRACTION',
} as const

/** The OCF acceptance of a security, of the type its kind takes. */
export const acceptance = (
  security: Pick<Security, 'id' | 'kind'>,
  id: string,
  date: IsoDate,
): Transaction => ({
  id,
  object_type: ACCEPTANCE[security.kind],
  security_id: security.id,
  date,
})

/** The OCF retraction of a security, of the type its kind takes. */
export const retraction = (
  security: Pick<Security, 'id' | 'kind'>,
  id: string,
  date: IsoDate,
  reason_text: string,
): Transaction => ({
  id,
  object_type: RETRACTION[security.kind],
  security_id: security.id,
  date,
  reason_text,
})

/** A SAFE's single trigger: conversion in the next equity financing. */
export const safeConversionTriggers = (
  securityId: string,
  terms: {
    timing: 'PRE_MONEY' | 'POST_MONEY'
    mfn: boolean
    cap?: Monetary
    discount?: Numeric
  },
): ConvertibleIssuance['conversion_triggers'] => [
  {
    type: 'AUTOMATIC_ON_CONDITION',
    trigger_id: `${securityId}-financing`,
    nickname: 'Equity financing',
    trigger_condition: 'An equity financing, as defined in the SAFE.',
    conversion_right: {
      type: 'CONVERTIBLE_CONVERSION_RIGHT',
      conversion_mechanism: {
        type: 'SAFE_CONVERSION',
        conversion_timing: terms.timing,
        conversion_mfn: terms.mfn,
        ...(terms.cap && { conversion_valuation_cap: terms.cap }),
        ...(terms.discount && { conversion_discount: terms.discount }),
      },
      converts_to_future_round: true,
    },
  },
]

/** A warrant exercisable at will for a fixed number of shares of one class. */
export const warrantExerciseTriggers = (
  securityId: string,
  quantity: Numeric,
  stockClassId: string,
): WarrantIssuance['exercise_triggers'] => [
  {
    type: 'ELECTIVE_AT_WILL',
    trigger_id: `${securityId}-exercise`,
    nickname: 'Exercise',
    conversion_right: {
      type: 'WARRANT_CONVERSION_RIGHT',
      conversion_mechanism: {
        type: 'FIXED_AMOUNT_CONVERSION',
        converts_to_quantity: quantity,
      },
      converts_to_stock_class_id: stockClassId,
    },
  },
]

const legacyWindows = <Period extends number | string>(
  days: Period,
  zero: Period,
): (Omit<TerminationWindow, 'period'> & { period: Period })[] => [
  { reason: 'VOLUNTARY_OTHER', period: days, period_type: 'DAYS' },
  { reason: 'INVOLUNTARY_OTHER', period: days, period_type: 'DAYS' },
  { reason: 'INVOLUNTARY_WITH_CAUSE', period: zero, period_type: 'DAYS' },
]

/** The legacy day-count windows. The for-cause one ends on the termination date. */
export const terminationWindows = (days: number): TerminationWindow[] =>
  legacyWindows(days, 0)

/** The legacy windows with the day count as typed. */
export const draftDayWindows = (days: string) => legacyWindows(days, '0')

const customIds = (pkg: Package) =>
  new Set(
    pkg.transactions.flatMap(tx => ('custom_id' in tx ? [tx.custom_id] : [])),
  )

export const customIdTaken = (pkg: Package, id: string) =>
  customIds(pkg).has(id)

/** The next `<prefix><n>` not issued or reserved by the caller. */
export const nextCustomId = (
  pkg: Package,
  prefix: string,
  reserved: Iterable<string> = [],
): string => {
  const used = customIds(pkg)
  for (const id of reserved) used.add(id.trim())
  let n = 1
  while (used.has(`${prefix}${n}`)) n++
  return `${prefix}${n}`
}

const ACCEPTANCES = new Set<string>([
  ...Object.values(ACCEPTANCE),
  'TX_PLAN_SECURITY_ACCEPTANCE',
])

/** Whether a transaction records an acceptance, including legacy plan securities. */
export const isAcceptance = (tx: Transaction) => ACCEPTANCES.has(tx.object_type)

const RETRACTIONS = new Set<string>([
  ...Object.values(RETRACTION),
  'TX_PLAN_SECURITY_RETRACTION',
])

/** Whether a transaction records a retraction, including legacy plan securities. */
export const isRetraction = (tx: Transaction) => RETRACTIONS.has(tx.object_type)

const decidedSecurityIds = (pkg: Package) =>
  new Set(
    pkg.transactions.flatMap(tx =>
      (isAcceptance(tx) || isRetraction(tx)) && 'security_id' in tx
        ? [tx.security_id]
        : [],
    ),
  )

/** The securities with neither an acceptance nor a retraction on record. */
export const unaccepted = (pkg: Package): SecurityIssuance[] => {
  const settled = decidedSecurityIds(pkg)
  return pkg.transactions.filter(
    (tx): tx is SecurityIssuance =>
      isIssuance(tx) && !settled.has(tx.security_id),
  )
}

/** Outstanding IDs with no acceptance or retraction on record at any date. */
export function awaitingAcceptanceIds(
  pkg: Package,
  securities: ReadonlyMap<string, Security>,
): ReadonlySet<string> {
  const settled = decidedSecurityIds(pkg)
  return new Set(
    [...securities.values()]
      .filter(s => s.status === 'outstanding' && !settled.has(s.id))
      .map(s => s.id),
  )
}

/** Records every unaccepted security as accepted on its issue date, for history accepted outside any software. */
export function acceptAtIssuance(pkg: Package): Package {
  const ids = new Set(pkg.transactions.map(tx => tx.id))
  const accepted = unaccepted(pkg).map(issuance => {
    const base = `${issuance.security_id}-acceptance`
    let id = base
    for (let n = 2; ids.has(id); n++) id = `${base}-${n}`
    ids.add(id)
    return {
      ...acceptance(
        { id: issuance.security_id, kind: issuanceKind(issuance) },
        id,
        issuance.date,
      ),
      comments: ['Recorded at import as accepted on its issue date'],
    } as Transaction
  })
  return { ...pkg, transactions: [...pkg.transactions, ...accepted] }
}
