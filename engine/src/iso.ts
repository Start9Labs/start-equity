import { addDays, addMonths, isIsoDate } from './dates.ts'
import {
  dec,
  productOfRatios,
  scaleByRatio,
  splitAdjustedPrice,
  sum,
  ZERO,
  type Decimal,
} from './decimal.ts'
import { optionStockClass, snapshot, type Security } from './ledger.ts'
import {
  isEquityCompensationExercise,
  isIsoOption,
  isSecurityTransaction,
  isVestingTransaction,
  relatedSecurityIds,
  type EquityCompensationIssuance,
  type IsoDate,
  type Monetary,
  type Ratio,
  type VestingTerms,
} from './ocf/index.ts'
import { EngineError, type Package } from './package.ts'
import { splitsSinceValuation, valuationAt } from './valuation.ts'
import { issuanceVesting, vestingSchedule } from './vesting.ts'
import {
  holderTerminations,
  knownLastDay,
  type HolderTermination,
} from './windows.ts'

/** The annual grant-date value limit for ISO shares first exercisable by one person. */
export const ISO_ANNUAL_LIMIT = dec(100_000)

export interface IsoYear {
  year: number
  /** Shares counted toward that year's limit, in the original grant's units. */
  shares: Decimal
  /** Their fair market value at grant, in USD. */
  value: Decimal
  iso: Decimal
  nso: Decimal
}

interface IsoGrantIdentity {
  securityId: string
  customId: string
  date: IsoDate
  /** The employment deadline for an otherwise qualifying exercise, not option expiration. */
  isoUntil?: IsoDate
  /** The last day the grant is an ISO (R-ISO-8). */
  disqualified?: IsoDate
  expires?: IsoDate
}

export interface IsoGrant extends IsoGrantIdentity {
  /** Fair market value per share at grant, in the grant's share units. */
  fmv: Monetary
  iso: Decimal
  nso: Decimal
  /** NSO shares first exercisable after the year its ISO status ended, outside the limit. */
  outsideLimit: Decimal
  years: IsoYear[]
}

export type IsoTermination = HolderTermination

export interface IsoHistory {
  terminations?: readonly IsoTermination[]
  /** Shortened expirations for legacy ISO allocation, newest first. */
  shortenedExpirations?: readonly {
    securityId: string
    date: IsoDate
    granted: IsoDate | null
  }[]
}

const DISQUALIFIED = /^ISO disqualification date: (\d{4}-\d{2}-\d{2})$/

const commentsOf = (issuance: object): unknown[] => {
  const { comments } = issuance as { comments?: unknown }
  return Array.isArray(comments) ? comments : []
}

const disqualifiedOn = (comment: unknown): IsoDate | undefined => {
  const date =
    typeof comment === 'string' ? DISQUALIFIED.exec(comment)?.[1] : undefined
  return isIsoDate(date) ? date : undefined
}

/** Whether a comment is the one that keeps an ISO's disqualification date (R-ISO-8). */
export const isIsoDisqualificationComment = (comment: unknown): boolean =>
  disqualifiedOn(comment) !== undefined

/** The last day the grant is an ISO, kept in an issuance comment since OCF has no field for it (R-ISO-8). */
export const isoDisqualification = (issuance: object): IsoDate | undefined =>
  commentsOf(issuance).map(disqualifiedOn).find(Boolean)

export function setIsoDisqualification(
  issuance: Record<string, unknown>,
  date: IsoDate | '',
): void {
  const comments = [
    ...commentsOf(issuance).filter(c => !isIsoDisqualificationComment(c)),
    ...(date ? [`ISO disqualification date: ${date}`] : []),
  ]
  if (comments.length) issuance['comments'] = comments
  else delete issuance['comments']
}

export interface IsoReport {
  grants: IsoGrant[]
  /** Grants without a computable split, and why. */
  skipped: (IsoGrantIdentity & { reason: string })[]
}

type Option = Security & { issuance: EquityCompensationIssuance }

const yearOf = (date: IsoDate) => Number(date.slice(0, 4))

const inPriorUnits = (shares: Decimal, { numerator, denominator }: Ratio) =>
  scaleByRatio(shares, { numerator: denominator, denominator: numerator })

function firstExercisableShares(
  sec: Option,
  expires: IsoDate | null,
  terms: ReadonlyMap<string, VestingTerms>,
  order: ReadonlyMap<string, number>,
): { counted: Map<number, Decimal>; outside: Decimal } {
  const { issuance, vestingStopped: stopped } = sec
  const quantity = dec(issuance.quantity)
  const disqualified = isoDisqualification(issuance)
  const ended = disqualified ? addDays(disqualified, 1) : undefined
  const outsideFrom =
    ended === undefined
      ? undefined
      : ended <= sec.date
        ? -Infinity
        : yearOf(ended)
  const counted = new Map<number, Decimal>()
  let outside = ZERO
  const add = (year: number, shares: Decimal) => {
    if (outsideFrom !== undefined && year > outsideFrom)
      outside = outside.plus(shares)
    else counted.set(year, (counted.get(year) ?? ZERO).plus(shares))
  }
  if (expires && expires < sec.date) return { counted, outside }
  if (issuance.early_exercisable) {
    add(yearOf(sec.date), quantity)
    return { counted, outside }
  }
  const schedule = vestingSchedule({
    ...issuanceVesting(issuance, terms),
    quantity,
    transactions: sec.transactions.filter(isVestingTransaction).map(tx => {
      if (tx.object_type !== 'TX_VESTING_ACCELERATION') return tx
      const prior = sec.splits.filter(
        split =>
          split.date < tx.date ||
          (split.date === tx.date && split.order < order.get(tx.id)!),
      )
      const units = productOfRatios(prior.map(s => s.ratio))
      const recorded = dec(tx.quantity)
      const original = inPriorUnits(recorded, units)
      if (!original.mul(units.numerator).eq(recorded.mul(units.denominator))) {
        throw new EngineError(
          `${sec.customId}: acceleration has no exact grant-unit quantity`,
        )
      }
      return { ...tx, quantity: original.toFixed() }
    }),
  })
  for (const tranche of schedule) {
    const date = tranche.date < sec.date ? sec.date : tranche.date
    const year = yearOf(date)
    // Cancellation in the first-exercisable year still counts (26 CFR § 1.422-4(b)(5)).
    if (stopped && year > yearOf(stopped)) break
    if (expires && date > expires) break
    if (!tranche.quantity.isZero()) add(year, tranche.quantity)
  }
  return { counted, outside }
}

function fairMarketValue(
  pkg: Package,
  sec: Option,
  order: ReadonlyMap<string, number>,
): Monetary | { reason: string } {
  const stockClass = optionStockClass(pkg.stockPlans, sec)
  const found = valuationAt(pkg, stockClass, sec.date)
  if ('problem' in found) {
    return {
      reason:
        found.problem === 'missing'
          ? 'No fair market valuation at grant'
          : 'Conflicting valuations at grant',
    }
  }
  const { valuation } = found
  const { price_per_share: price } = valuation
  if (price.currency !== 'USD') {
    return { reason: 'The grant-date valuation is not in USD' }
  }
  const splits = splitsSinceValuation(pkg, valuation, sec.date)
  if (!splits) {
    return {
      reason: 'The valuation and split share a date without recorded units',
    }
  }
  const afterGrant = new Set(sec.splits.map(split => split.order))
  const units = productOfRatios(
    splits
      .filter(split => !afterGrant.has(order.get(split.id)!))
      .map(split => split.split_ratio),
  )
  if (!dec(price.amount).gt(0)) {
    return { reason: 'The valuation must be positive' }
  }
  const value = splitAdjustedPrice(price.amount, units)
  return value
    ? { amount: value.toFixed(), currency: price.currency }
    : { reason: 'The valuation is not an exact decimal in grant units' }
}

function exercisesBeforeAcceleration(grants: readonly Option[]) {
  const firstExercise = new Map<number, IsoDate>()
  for (const { transactions } of grants) {
    for (const tx of transactions.filter(isEquityCompensationExercise)) {
      const year = yearOf(tx.date)
      const first = firstExercise.get(year)
      if (!first || tx.date < first) firstExercise.set(year, tx.date)
    }
  }
  const affected = new Set<number>()
  for (const { issuance, transactions } of grants) {
    if (issuance.early_exercisable) continue
    for (const tx of transactions) {
      if (
        tx.object_type !== 'TX_VESTING_ACCELERATION' &&
        tx.object_type !== 'TX_VESTING_EVENT'
      ) {
        continue
      }
      const year = yearOf(tx.date)
      const exercised = firstExercise.get(year)
      if (exercised && exercised <= tx.date) affected.add(year)
    }
  }
  return affected
}

function allocateYear(
  year: number,
  shares: Decimal,
  fmv: Decimal,
  remaining: Decimal,
) {
  const value = shares.mul(fmv)
  const iso = value.lte(remaining) ? shares : remaining.divToInt(fmv)
  return {
    remaining: remaining.minus(iso.mul(fmv)),
    row: { year, shares, value, iso, nso: shares.minus(iso) },
  }
}

/**
 * The §422(d) split of ISO-designated grants in this cap table, projected from the as-of date.
 * Unknown value in an earlier grant precludes a later split in their shared exercisability year.
 * A grant's employment deadline belongs to the first recorded termination on or after its grant.
 */
export function isoLimit(
  pkg: Package,
  stakeholderId: string,
  asOf: IsoDate,
  { terminations = [], shortenedExpirations = [] }: IsoHistory = {},
): IsoReport {
  const state = snapshot(pkg, asOf)
  const grants: Option[] = [...state.securities.values()].flatMap(sec =>
    sec.stakeholderId === stakeholderId &&
    sec.status !== 'retracted' &&
    isIsoOption(sec.issuance)
      ? [{ ...sec, issuance: sec.issuance }]
      : [],
  )
  const grantIds = new Set(grants.map(sec => sec.id))
  for (const tx of pkg.transactions) {
    if (tx.date > asOf || !isSecurityTransaction(tx)) continue
    const linked = relatedSecurityIds(tx)
    if (
      (tx.object_type.endsWith('_TRANSFER') || 'balance_security_id' in tx) &&
      linked.length &&
      (grantIds.has(tx.security_id) || linked.some(id => grantIds.has(id)))
    ) {
      throw new EngineError(
        'The ISO split requires the original terms of transferred or replacement options',
      )
    }
  }
  const order = new Map(pkg.transactions.map((tx, index) => [tx.id, index]))
  const terms = new Map(pkg.vestingTerms.map(t => [t.id, t]))
  const recorded = holderTerminations(pkg.transactions, stakeholderId)
  const recordedDates = new Set(recorded.map(tx => tx.date))
  const history = [
    ...recorded,
    ...terminations.filter(t => !recordedDates.has(t.date)),
  ]
    .filter(t => t.date <= asOf)
    .sort((a, b) => a.date.localeCompare(b.date))
  const inputs = grants.map(sec => {
    const termination = history.find(t => t.date >= sec.date)
    const isoUntil =
      termination && termination.type !== 'INVOLUNTARY_DEATH'
        ? addMonths(
            termination.date,
            termination.type === 'INVOLUNTARY_DISABILITY' ? 12 : 3,
          )
        : undefined
    const disqualified = isoDisqualification(sec.issuance)
    const expires = knownLastDay(sec.issuance, sec.terminations)
    const legacy = shortenedExpirations.findLast(
      window =>
        window.securityId === sec.id &&
        window.date === sec.vestingStopped &&
        !recordedDates.has(window.date),
    )
    return {
      grant: {
        securityId: sec.id,
        customId: sec.customId,
        date: sec.date,
        ...(isoUntil && { isoUntil }),
        ...(disqualified && { disqualified }),
        ...(expires && { expires }),
      },
      shares: firstExercisableShares(
        sec,
        legacy ? legacy.granted : sec.issuance.expiration_date,
        terms,
        order,
      ),
      fmv: fairMarketValue(pkg, sec, order),
    }
  })
  return allocateGrants(inputs, exercisesBeforeAcceleration(grants))
}

interface AnnualInput {
  grant: IsoGrantIdentity
  shares: { counted: ReadonlyMap<number, Decimal>; outside: Decimal }
  fmv: Monetary | { reason: string }
}

function allocateGrants(
  inputs: AnnualInput[],
  priorExercise: ReadonlySet<number>,
) {
  const budget = new Map<number, Decimal | string>()
  for (const year of priorExercise) {
    budget.set(
      year,
      'An exercise before an acceleration needs its original ISO allocation',
    )
  }
  const report: IsoReport = { grants: [], skipped: [] }
  for (const {
    grant,
    shares: { counted: shares, outside },
    fmv,
  } of inputs) {
    if ('reason' in fmv) {
      for (const year of shares.keys()) {
        const remaining = budget.get(year) ?? ISO_ANNUAL_LIMIT
        if (typeof remaining !== 'string' && remaining.gt(0)) {
          budget.set(
            year,
            `Grant ${grant.customId} has no usable fair market value`,
          )
        }
      }
      report.skipped.push({ ...grant, reason: fmv.reason })
      continue
    }
    const price = dec(fmv.amount)
    const years: IsoYear[] = []
    let reason: string | undefined
    for (const [year, total] of shares) {
      const remaining = budget.get(year) ?? ISO_ANNUAL_LIMIT
      if (typeof remaining === 'string') {
        reason ??= `${year}: ${remaining}`
        continue
      }
      const allocation = allocateYear(year, total, price, remaining)
      years.push(allocation.row)
      budget.set(year, allocation.remaining)
    }
    if (reason) {
      report.skipped.push({ ...grant, reason })
      continue
    }
    report.grants.push({
      ...grant,
      fmv,
      iso: sum(years.map(y => y.iso)),
      nso: sum(years.map(y => y.nso)).plus(outside),
      outsideLimit: outside,
      years,
    })
  }
  return report
}

/** The report with its quantities as decimal strings, for the API. */
export const isoView = ({ grants, skipped }: IsoReport) => ({
  grants: grants.map(grant => ({
    ...grant,
    iso: grant.iso.toFixed(),
    nso: grant.nso.toFixed(),
    outsideLimit: grant.outsideLimit.toFixed(),
    years: grant.years.map(y => ({
      year: y.year,
      shares: y.shares.toFixed(),
      value: y.value.toFixed(),
      iso: y.iso.toFixed(),
      nso: y.nso.toFixed(),
    })),
  })),
  skipped,
})

export type IsoView = ReturnType<typeof isoView>
