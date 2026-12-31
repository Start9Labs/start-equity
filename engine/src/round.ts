import { addDays, earliest, isIsoDate, parseDate } from './dates.ts'
import {
  dec,
  Decimal,
  isUnsignedDecimal,
  NUMERIC_DECIMAL_PLACES,
  sum,
  ZERO,
} from './decimal.ts'
import { type Security, snapshot, type Snapshot } from './ledger.ts'
import { isNoteIssuance, noteMechanism } from './note.ts'
import type {
  CapitalizationDefinitionRules,
  ConvertibleIssuance,
  IsoDate,
  NoteConversionMechanism,
} from './ocf/index.ts'
import { EngineError, issuanceOf, type Package } from './package.ts'

export type ConvertibleTerms = 'POST_MONEY_SAFE' | 'PRE_MONEY_SAFE' | 'NOTE'

export const CONVERTIBLE_TERMS: readonly ConvertibleTerms[] = [
  'POST_MONEY_SAFE',
  'PRE_MONEY_SAFE',
  'NOTE',
]

/** Whether converting shares count in the pre-money capitalization that sets the round's price. */
export type ConvertiblesIn = 'PRE_MONEY' | 'POST_MONEY'

/**
 * A convertible in the model: one on the ledger, whose non-empty fields override its recorded
 * terms, or one the model adds, identified by its name.
 */
export interface RoundConvertible {
  securityId?: string
  name?: string
  stakeholderId?: string
  include: boolean
  terms?: ConvertibleTerms
  /** What converts, interest included. */
  amount?: string
  cap?: string
  /** Percent. */
  discount?: string
}

export interface RoundInvestor {
  /** An existing holder's ID; a name alone never selects an existing holder. */
  stakeholderId?: string
  name?: string
  amount: string
}

export interface RoundModel {
  /** The closing date: the cap table's date, and the end of note interest. */
  date: string
  currency: string
  preMoneyValuation: string
  newMoney: string
  investors: RoundInvestor[]
  /** A target for the available pool after the round, as a percent of post-money fully diluted. */
  pool: { planId: string; target: string; promised: string } | null
  convertiblesIn: ConvertiblesIn
  convertibles: RoundConvertible[]
}

export type ConversionBasis = 'CAP' | 'DISCOUNT' | 'ROUND'

export interface RoundConversion {
  securityId?: string
  triggerId?: string
  stakeholderId?: string
  name: string
  terms: ConvertibleTerms
  mfn: boolean
  principal: Decimal
  interest: Decimal
  amount: Decimal
  cap?: Decimal
  discount: Decimal
  /** The capitalization its cap divides, using the modeled share allocations. */
  capitalization?: Decimal
  /** Position in the model's convertibles for an instrument added off-ledger. */
  modelIndex?: number
  price: Decimal
  basis: ConversionBasis
  shares: Decimal
}

export interface RoundPurchase {
  stakeholderId?: string
  name: string
  amount: Decimal
  shares: Decimal
  /** Models money not yet assigned to an investor. */
  unallocated?: true
}

export interface RoundRow {
  stakeholderId?: string
  name: string
  pool?: true
  before: Decimal
  added: Decimal
  after: Decimal
  beforeShare: Decimal
  afterShare: Decimal
}

export interface ProForma {
  date: IsoDate
  currency: string
  price: Decimal
  preMoneyValuation: Decimal
  /** The price times the pre-money shares, which rounding the price moves off the input. */
  impliedPreMoney: Decimal
  postMoneyValuation: Decimal
  fullyDilutedBefore: Decimal
  preMoneyShares: Decimal
  postMoneyShares: Decimal
  newMoney: Decimal
  newMoneyShares: Decimal
  conversionShares: Decimal
  /** Available shares in the targeted plan, or all plans when there is no target. */
  poolBefore: Decimal
  poolIncrease: Decimal
  /** Available shares after the top-up, including promised options. */
  poolAfter: Decimal
  promised: Decimal
  /** The modeled pool less promised options, over all post-money shares. */
  poolShare: Decimal
  purchases: RoundPurchase[]
  conversions: RoundConversion[]
  rows: RoundRow[]
}

/** The round's price carries four decimal places, rounded down; conversion prices carry OCF's ten. */
export const PRICE_PLACES = 4

type Rules = Required<CapitalizationDefinitionRules>

/** Defaults to the YC SAFE's Company Capitalization definition for the selected timing. */
const defaultRules = (terms: ConvertibleTerms): Rules => ({
  include_outstanding_shares: true,
  include_outstanding_options: true,
  include_outstanding_unissued_options: true,
  include_this_security: terms === 'POST_MONEY_SAFE',
  include_other_converting_securities: terms === 'POST_MONEY_SAFE',
  include_option_pool_topup_for_promised_options: true,
  include_additional_option_pool_topup: terms !== 'POST_MONEY_SAFE',
  include_new_money: false,
})

interface Converting extends Omit<
  RoundConversion,
  'capitalization' | 'price' | 'basis' | 'shares'
> {
  rules: Rules
}

const amountOf = (value: string, label: string): Decimal => {
  if (!isUnsignedDecimal(value)) {
    throw new EngineError(`${label} must be a number`)
  }
  return dec(value)
}

const positiveAmount = (value: string, label: string): Decimal => {
  const amount = amountOf(value, label)
  if (amount.isZero()) throw new EngineError(`${label} must be positive`)
  return amount
}

const percent = (value: string, label: string): Decimal => {
  const fraction = amountOf(value, label).div(100)
  if (fraction.gte(1)) throw new EngineError(`${label} must be under 100%`)
  return fraction
}

const given = (value: string | undefined): value is string =>
  value !== undefined && value.trim() !== ''

const epochDay = (date: IsoDate) => {
  const [y, m, d] = parseDate(date)
  return Date.UTC(y, m - 1, d) / 86_400_000
}

/** Days from `from` up to but not including `to`. */
function days(
  convention: NoteConversionMechanism['day_count_convention'],
  from: IsoDate,
  to: IsoDate,
): number {
  switch (convention) {
    case 'ACTUAL_365':
    case 'ACTUAL_360':
      return epochDay(to) - epochDay(from)
    case '30_360': {
      const [y1, m1, d1] = parseDate(from)
      const [y2, m2, raw2] = parseDate(to)
      const start = Math.min(d1, 30)
      const end = raw2 === 31 && start === 30 ? 30 : raw2
      return 360 * (y2 - y1) + 30 * (m2 - m1) + (end - start)
    }
  }
}

/** Deferred simple interest accrued daily up to the date; other shapes need a stated amount. */
export function noteInterest(
  mechanism: NoteConversionMechanism,
  principal: Decimal,
  through: IsoDate,
  label: string,
): Decimal {
  if (mechanism.interest_payout === 'CASH') return ZERO
  if (
    mechanism.compounding_type !== 'SIMPLE' ||
    mechanism.interest_accrual_period !== 'DAILY'
  ) {
    throw new EngineError(
      `${label}'s interest is not simple and daily; enter the amount it converts`,
    )
  }
  const basis = mechanism.day_count_convention === 'ACTUAL_365' ? 365 : 360
  const rates = [...mechanism.interest_rates].sort((a, b) =>
    a.accrual_start_date.localeCompare(b.accrual_start_date),
  )
  return sum(
    rates.map((rate, i) => {
      let end = through
      const next = rates[i + 1]?.accrual_start_date
      if (next) end = earliest(end, next)
      if (rate.accrual_end_date) {
        end = earliest(end, addDays(rate.accrual_end_date, 1))
      }
      const span = days(
        mechanism.day_count_convention,
        rate.accrual_start_date,
        end,
      )
      if (span <= 0) return ZERO
      if (!rate.rate) {
        throw new EngineError(
          `${label}'s interest rate is blank; enter the amount it converts`,
        )
      }
      return principal.mul(rate.rate).mul(span).div(basis)
    }),
  )
}

/** Recorded SAFE or note terms for a unique financing trigger; never chooses by ledger order. */
export function roundTerms(issuance: ConvertibleIssuance) {
  const triggers = issuance.conversion_triggers.filter(
    ({ type, conversion_right: right }) =>
      (type === 'AUTOMATIC_ON_CONDITION' || type === 'ELECTIVE_ON_CONDITION') &&
      right.type === 'CONVERTIBLE_CONVERSION_RIGHT' &&
      right.converts_to_future_round === true,
  )
  const [trigger] = triggers
  if (!trigger || triggers.length !== 1) return undefined
  const mechanism = trigger.conversion_right.conversion_mechanism
  if (mechanism.type === 'CONVERTIBLE_NOTE_CONVERSION') {
    return { trigger, mechanism, terms: 'NOTE' as const }
  }
  if (mechanism.type === 'SAFE_CONVERSION') {
    const terms: ConvertibleTerms | undefined = mechanism.conversion_timing
      ? mechanism.conversion_timing === 'PRE_MONEY'
        ? 'PRE_MONEY_SAFE'
        : 'POST_MONEY_SAFE'
      : undefined
    return { trigger, mechanism, terms }
  }
  return undefined
}

/** Terms for disclosures; a lone note mechanism need not qualify for a pro forma. */
export function disclosedConversionTerms(issuance: ConvertibleIssuance) {
  const round = roundTerms(issuance)
  return {
    terms: isNoteIssuance(issuance) ? ('NOTE' as const) : round?.terms,
    mechanism: round?.mechanism ?? noteMechanism(issuance),
  }
}

function recordedDiscount(value: string | undefined, label: string) {
  if (value === undefined) return ZERO
  if (!value || dec(value).gte(1)) {
    throw new EngineError(
      `${label}'s recorded discount must be under 100%; enter its discount`,
    )
  }
  return dec(value)
}

function ledgerConvertible(
  issuance: ConvertibleIssuance,
  outstanding: Decimal,
  override: RoundConvertible | undefined,
  date: IsoDate,
  currency: string,
): Converting {
  const { security_id: securityId, custom_id: label } = issuance
  if (issuance.investment_amount.currency !== currency) {
    throw new EngineError(
      `${label} is in ${issuance.investment_amount.currency}, not ${currency}; leave it out`,
    )
  }
  const recorded = roundTerms(issuance)
  const terms = override?.terms ?? recorded?.terms
  if (!terms) {
    throw new EngineError(
      `${label} has no unambiguous financing terms; choose the terms it converts on`,
    )
  }
  const mechanism = recorded?.mechanism
  const recordedCap = mechanism?.conversion_valuation_cap
  const capOverride = override?.cap
  const cap = given(capOverride)
    ? positiveAmount(capOverride, `${label}'s cap`)
    : recordedCap && dec(recordedCap.amount)
  if (!given(capOverride) && recordedCap && recordedCap.currency !== currency) {
    throw new EngineError(`${label}'s cap is not in ${currency}; enter its cap`)
  }
  if (cap && !cap.gt(0)) {
    throw new EngineError(`${label}'s cap must be positive; enter its cap`)
  }
  const amount = given(override?.amount)
    ? positiveAmount(override.amount, `${label}'s amount`)
    : mechanism?.type === 'CONVERTIBLE_NOTE_CONVERSION'
      ? outstanding.plus(noteInterest(mechanism, outstanding, date, label))
      : outstanding
  return {
    securityId,
    triggerId: recorded?.trigger.trigger_id,
    stakeholderId: issuance.stakeholder_id,
    name: label,
    terms,
    mfn: mechanism?.conversion_mfn ?? false,
    principal: outstanding,
    interest: amount.minus(outstanding),
    amount,
    cap,
    discount: given(override?.discount)
      ? percent(override.discount, `${label}'s discount`)
      : recordedDiscount(mechanism?.conversion_discount, label),
    rules:
      terms === recorded?.terms || recorded?.terms === undefined
        ? (mechanism?.capitalization_definition_rules ?? defaultRules(terms))
        : defaultRules(terms),
  }
}

function knownStakeholder(
  id: string | undefined,
  stakeholders: ReadonlySet<string>,
) {
  if (!id) return undefined
  if (!stakeholders.has(id)) throw new EngineError(`No stakeholder ${id}`)
  return id
}

function addedConvertible(
  row: RoundConvertible,
  modelIndex: number,
  stakeholders: ReadonlySet<string>,
): Converting {
  const name = row.name?.trim()
  if (!name) throw new EngineError('Name each convertible the model adds')
  if (!row.terms) throw new EngineError(`Choose ${name}'s terms`)
  const amount = positiveAmount(row.amount ?? '', `${name}'s amount`)
  return {
    modelIndex,
    stakeholderId: knownStakeholder(row.stakeholderId, stakeholders),
    name,
    terms: row.terms,
    mfn: false,
    principal: amount,
    interest: ZERO,
    amount,
    cap: given(row.cap) ? positiveAmount(row.cap, `${name}'s cap`) : undefined,
    discount: given(row.discount)
      ? percent(row.discount, `${name}'s discount`)
      : ZERO,
    rules: defaultRules(row.terms),
  }
}

/** Solves a square system by elimination with partial pivoting. */
function solveLinear(a: Decimal[][], b: Decimal[]): Decimal[] | undefined {
  const n = b.length
  const m = a.map((row, i) => [...row, b[i]!])
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let r = col + 1; r < n; r++) {
      if (m[r]![col]!.abs().gt(m[pivot]![col]!.abs())) pivot = r
    }
    if (m[pivot]![col]!.isZero()) return undefined
    ;[m[col], m[pivot]] = [m[pivot]!, m[col]!]
    const p = m[col]!
    for (let r = 0; r < n; r++) {
      if (r === col) continue
      const factor = m[r]![col]!.div(p[col]!)
      if (factor.isZero()) continue
      m[r] = m[r]!.map((v, c) => v.minus(factor.mul(p[c]!)))
    }
  }
  return m.map((row, i) => row[n]!.div(row[i]!))
}

interface PoolTarget {
  before: Decimal
  promised: Decimal
  forPromises: Decimal
  target?: Decimal
}

function poolTarget(input: RoundModel['pool'], state: Snapshot): PoolTarget {
  if (!input) {
    return {
      before: state.totals.poolAvailable,
      promised: ZERO,
      forPromises: ZERO,
    }
  }
  const plan = state.stockPlans.get(input.planId)
  if (!plan)
    throw new EngineError('Choose a plan in effect on the closing date')
  const before = plan.available
  const promised = given(input.promised)
    ? amountOf(input.promised, 'Promised options')
    : ZERO
  if (!promised.isInteger())
    throw new EngineError('Promised options must be whole')
  return {
    before,
    promised,
    forPromises: Decimal.max(ZERO, promised.minus(Decimal.max(ZERO, before))),
    target: percent(input.target, 'The pool target'),
  }
}

const poolDeficit = (pool: PoolTarget, sharesBeforeTopUp: Decimal) =>
  pool.target === undefined
    ? ZERO
    : pool.target.mul(sharesBeforeTopUp).plus(pool.promised).minus(pool.before)

const poolGainPerShare = (pool: PoolTarget) => dec(1).minus(pool.target ?? ZERO)

function wholePoolIncrease(pool: PoolTarget, sharesBeforeTopUp: Decimal) {
  const gain = poolGainPerShare(pool)
  const deficit = Decimal.max(
    poolDeficit(pool, sharesBeforeTopUp),
    pool.forPromises.mul(gain),
  )
  const whole = deficit.divToInt(gain)
  return deficit.gt(whole.mul(gain)) ? whole.plus(1) : whole
}

interface Affine {
  constant: Decimal
  coefficients: Decimal[]
}

interface CapBasis extends Affine {
  coefficients: [
    newMoney: Decimal,
    discretionary: Decimal,
    own: Decimal,
    other: Decimal,
  ]
}

interface SettlementConvertible {
  terms: Omit<Converting, 'rules'>
  capBasis: CapBasis
}

function capBasis(
  rules: Rules,
  totals: Snapshot['totals'],
  forPromises: Decimal,
): CapBasis {
  const one = dec(1)
  return {
    constant: sum([
      rules.include_outstanding_shares ? totals.asConverted : ZERO,
      rules.include_outstanding_options
        ? totals.equityCompensation.plus(totals.warrants)
        : ZERO,
      rules.include_outstanding_unissued_options ? totals.poolAvailable : ZERO,
      rules.include_option_pool_topup_for_promised_options ? forPromises : ZERO,
    ]),
    coefficients: [
      rules.include_new_money ? one : ZERO,
      rules.include_additional_option_pool_topup ? one : ZERO,
      rules.include_this_security ? one : ZERO,
      rules.include_other_converting_securities ? one : ZERO,
    ],
  }
}

const at = (rule: Affine, x: Decimal[]) =>
  rule.constant.plus(sum(rule.coefficients.map((term, i) => term.mul(x[i]!))))

const exceeds = (a: Decimal, b: Decimal) =>
  a.toSignificantDigits(32).gt(b.toSignificantDigits(32))

/** The least settlement: a pool already above its target takes no discretionary top-up. */
function solveSettlement(rows: [Affine, Affine?][]): Decimal[] {
  let active = rows.map(([base]) => base)
  let previous: Decimal[] | undefined
  for (let pass = 0; pass < 100; pass++) {
    const coefficients = active.map((rule, i) =>
      rule.coefficients.map((term, j) => (i === j ? dec(1) : ZERO).minus(term)),
    )
    const x = solveLinear(
      coefficients,
      active.map(rule => rule.constant),
    )
    if (
      !x ||
      !x[0]!.gt(0) ||
      x.some(
        (value, i) =>
          !value.isFinite() ||
          value.lt(0) ||
          (previous && exceeds(previous[i]!, value)),
      )
    ) {
      throw new EngineError(
        'The conversions and the pool would take the whole pre-money valuation',
      )
    }
    const next = rows.map(([base, alternative], i) => {
      const candidate = active[i] === base ? alternative : base
      return candidate && exceeds(at(candidate, x), x[i]!)
        ? candidate
        : active[i]!
    })
    if (next.every((rule, i) => rule === active[i])) return x
    previous = x
    active = next
  }
  throw new EngineError('These terms do not settle')
}

function settleRound(
  totals: Snapshot['totals'],
  valuation: Decimal,
  newMoney: Decimal,
  inPreMoney: boolean,
  pool: PoolTarget,
  convertibles: SettlementConvertible[],
) {
  const one = dec(1)
  const coefficients = (
    inversePrice: Decimal,
    growth: Decimal,
    shares: (index: number) => Decimal,
  ) => [inversePrice, growth, ...convertibles.map((_, i) => shares(i))]
  const initial = totals.fullyDiluted.plus(pool.forPromises)
  const perValue = one.div(valuation)
  const inversePrice: Affine = {
    constant: initial.div(valuation),
    coefficients: coefficients(ZERO, perValue, () =>
      inPreMoney ? perValue : ZERO,
    ),
  }
  const noTopUp: Affine = {
    constant: ZERO,
    coefficients: coefficients(ZERO, ZERO, () => ZERO),
  }
  const gain = poolGainPerShare(pool)
  const fraction = (pool.target ?? ZERO).div(gain)
  const topUp: Affine = {
    constant: poolDeficit(pool, totals.fullyDiluted)
      .div(gain)
      .minus(pool.forPromises),
    coefficients: coefficients(newMoney.mul(fraction), ZERO, () => fraction),
  }
  const conversions = convertibles.map(
    ({ terms: { cap, amount, discount }, capBasis }, i): [Affine, Affine?] => {
      const byRound: Affine = {
        constant: ZERO,
        coefficients: coefficients(
          amount.div(one.minus(discount)),
          ZERO,
          () => ZERO,
        ),
      }
      if (!cap) return [byRound]
      const k = amount.div(cap)
      const [funding, discretionary, own, other] = capBasis.coefficients
      return [
        byRound,
        {
          constant: capBasis.constant.mul(k),
          coefficients: coefficients(funding.mul(newMoney), discretionary, j =>
            j === i ? own : other,
          ).map(term => term.mul(k)),
        },
      ]
    },
  )
  // Each equation yields inverse price, discretionary pool growth, or one convertible's shares.
  const solution = solveSettlement([
    [inversePrice],
    [noTopUp, topUp],
    ...conversions,
  ])
  return one.div(solution[0]!)
}

// Suppresses the solver's last-digit error at a price tick boundary.
const roundPrice = (value: Decimal) =>
  value.toDecimalPlaces(20).toDecimalPlaces(PRICE_PLACES, Decimal.ROUND_DOWN)

const conversionTicks = dec(10).pow(NUMERIC_DECIMAL_PLACES)

function conversionPriceOf(
  label: string,
  amount: Decimal,
  capitalization = dec(1),
) {
  const ticks = amount.mul(conversionTicks).divToInt(capitalization)
  if (ticks.isZero())
    throw new EngineError(`${label}'s conversion price rounds to nothing`)
  return ticks.div(conversionTicks)
}

/** The least whole-share allocation at the rounded round price. */
function allocate(
  fullyDilutedBefore: Decimal,
  price: Decimal,
  newMoneyShares: Decimal,
  pool: PoolTarget,
  convertibles: SettlementConvertible[],
) {
  const discounted = convertibles.map(({ terms: c }) =>
    conversionPriceOf(c.name, price.mul(dec(1).minus(c.discount))),
  )
  const beforeConversionAndTopUp = fullyDilutedBefore.plus(newMoneyShares)
  let shares = convertibles.map(({ terms: c }, i) =>
    c.amount.divToInt(discounted[i]!),
  )
  let poolIncrease = pool.forPromises.ceil()
  for (let pass = 0; pass < 10_000; pass++) {
    const totalConversion = sum(shares)
    const nextIncrease = wholePoolIncrease(
      pool,
      beforeConversionAndTopUp.plus(totalConversion),
    )
    const discretionary = poolIncrease.minus(pool.forPromises)
    const terms = convertibles.map(({ terms: c, capBasis }, i) => {
      const own = shares[i]!
      const capitalization =
        c.cap &&
        at(capBasis, [
          newMoneyShares,
          discretionary,
          own,
          totalConversion.minus(own),
        ])
      const capPrice =
        c.cap && capitalization?.gt(0)
          ? conversionPriceOf(c.name, c.cap, capitalization)
          : undefined
      const byCap = capPrice !== undefined && capPrice.lt(discounted[i]!)
      const price = byCap ? capPrice : discounted[i]!
      return { capitalization, price, byCap, shares: c.amount.divToInt(price) }
    })
    if (
      nextIncrease.eq(poolIncrease) &&
      terms.every((t, i) => t.shares.eq(shares[i]!))
    ) {
      const invalid = terms.findIndex(t => t.capitalization?.lt(0))
      if (invalid >= 0)
        throw new EngineError(
          `${convertibles[invalid]!.terms.name}'s capitalization is negative`,
        )
      return { terms, poolIncrease }
    }
    shares = terms.map(t => t.shares)
    poolIncrease = nextIncrease
  }
  throw new EngineError('The whole-share allocations do not settle')
}

function investments(
  investors: RoundInvestor[],
  stakeholders: ReadonlySet<string>,
  newMoney: Decimal,
) {
  const named = investors.map<Omit<RoundPurchase, 'shares'>>(row => {
    const amount = positiveAmount(row.amount, 'Each investment')
    const stakeholderId = knownStakeholder(row.stakeholderId, stakeholders)
    if (stakeholderId) return { stakeholderId, name: '', amount }
    const name = row.name?.trim()
    if (!name) throw new EngineError('Name each new investor')
    return { name, amount }
  })
  const remaining = newMoney.minus(sum(named.map(i => i.amount)))
  if (remaining.lt(0))
    throw new EngineError('The investors put in more than the new money')
  if (remaining.gt(0)) {
    named.push({
      name: 'Other new investors',
      amount: remaining,
      unallocated: true,
    })
  }
  return named
}

/** Whether a ledger security can supply a convertible balance at the snapshot date. */
export function isOutstandingConvertible(
  security: Security | undefined,
): security is Security & { issuance: ConvertibleIssuance } {
  return (
    security?.issuance.object_type === 'TX_CONVERTIBLE_ISSUANCE' &&
    security.outstanding.gt(0)
  )
}

function roundConvertibles(
  pkg: Package,
  state: Snapshot,
  model: RoundModel,
  stakeholders: ReadonlySet<string>,
) {
  const overrides = new Map<string, RoundConvertible>()
  for (const row of model.convertibles) {
    if (!row.securityId) continue
    const security = state.securities.get(row.securityId)
    if (!isOutstandingConvertible(security)) {
      const label = issuanceOf(pkg, row.securityId)?.custom_id ?? row.securityId
      throw new EngineError(
        `${label} is not an outstanding convertible on ${state.asOf}; remove it from the model`,
      )
    }
    if (overrides.has(row.securityId)) {
      throw new EngineError(`${security.customId} has more than one override`)
    }
    overrides.set(row.securityId, row)
  }
  const converting: Converting[] = []
  for (const security of state.securities.values()) {
    if (!isOutstandingConvertible(security)) continue
    const override = overrides.get(security.id)
    if (override && !override.include) continue
    converting.push(
      ledgerConvertible(
        security.issuance,
        security.outstanding,
        override,
        state.asOf,
        model.currency,
      ),
    )
  }
  model.convertibles.forEach((row, index) => {
    if (!row.securityId && row.include)
      converting.push(addedConvertible(row, index, stakeholders))
  })
  return converting
}

/** Projects the rounded price, conversion shares and dilution for a proposed priced round. */
export function proForma(pkg: Package, model: RoundModel): ProForma {
  if (!isIsoDate(model.date)) throw new EngineError('Enter a closing date')
  const date = model.date
  if (!/^[A-Z]{3}$/.test(model.currency)) {
    throw new EngineError('Enter a three-letter currency code')
  }
  const valuation = positiveAmount(
    model.preMoneyValuation,
    'The pre-money valuation',
  )
  const newMoney = amountOf(model.newMoney, 'New money')
  const state = snapshot(pkg, date)
  const { totals } = state
  const stakeholders = new Set(pkg.stakeholders.map(person => person.id))
  const investors = investments(model.investors, stakeholders, newMoney)
  const pool = poolTarget(model.pool, state)
  const converting = roundConvertibles(pkg, state, model, stakeholders).map(
    ({ rules, ...terms }): SettlementConvertible => ({
      terms,
      capBasis: capBasis(rules, totals, pool.forPromises),
    }),
  )
  const preMoney = model.convertiblesIn === 'PRE_MONEY'
  const price = roundPrice(
    settleRound(totals, valuation, newMoney, preMoney, pool, converting),
  )
  if (price.isZero()) throw new EngineError('The price rounds to nothing')
  const purchases: RoundPurchase[] = investors.map(i => ({
    ...i,
    shares: i.amount.divToInt(price),
  }))
  const newMoneyShares = sum(purchases.map(p => p.shares))
  const settled = allocate(
    totals.fullyDiluted,
    price,
    newMoneyShares,
    pool,
    converting,
  )
  const conversions: RoundConversion[] = converting.map(({ terms: c }, i) => {
    const { capitalization, price, byCap, shares } = settled.terms[i]!
    return {
      ...c,
      capitalization,
      price,
      basis: byCap ? 'CAP' : c.discount.isZero() ? 'ROUND' : 'DISCOUNT',
      shares,
    }
  })
  const conversionShares = sum(conversions.map(c => c.shares))
  const { poolIncrease } = settled
  const postMoneyShares = totals.fullyDiluted
    .plus(poolIncrease)
    .plus(conversionShares)
    .plus(newMoneyShares)
  const preMoneyShares = totals.fullyDiluted
    .plus(poolIncrease)
    .plus(preMoney ? conversionShares : ZERO)
  const poolAfter = pool.before.plus(poolIncrease)
  return {
    date,
    currency: model.currency,
    price,
    preMoneyValuation: valuation,
    impliedPreMoney: price.mul(preMoneyShares),
    postMoneyValuation: price.mul(postMoneyShares),
    fullyDilutedBefore: totals.fullyDiluted,
    preMoneyShares,
    postMoneyShares,
    newMoney,
    newMoneyShares,
    conversionShares,
    poolBefore: pool.before,
    poolIncrease,
    poolAfter,
    promised: pool.promised,
    poolShare: share(poolAfter.minus(pool.promised), postMoneyShares),
    purchases,
    conversions,
    rows: ownershipRows(
      pkg,
      state,
      [...conversions, ...purchases],
      poolIncrease,
      postMoneyShares,
    ),
  }
}

const share = (value: Decimal, of: Decimal) =>
  of.isZero() ? ZERO : value.div(of)

function ownershipRows(
  pkg: Package,
  state: Snapshot,
  allocations: { stakeholderId?: string; name: string; shares: Decimal }[],
  poolIncrease: Decimal,
  postMoneyShares: Decimal,
): RoundRow[] {
  const added = new Map<string, Decimal>()
  const others = new Map<string, Decimal>()
  for (const item of allocations) {
    const into = item.stakeholderId ? added : others
    const key = item.stakeholderId ?? item.name
    into.set(key, (into.get(key) ?? ZERO).plus(item.shares))
  }
  const row = (
    fields: Pick<RoundRow, 'stakeholderId' | 'name' | 'pool'>,
    before: Decimal,
    more: Decimal,
  ): RoundRow => {
    const after = before.plus(more)
    return {
      ...fields,
      before,
      added: more,
      after,
      beforeShare: share(before, state.totals.fullyDiluted),
      afterShare: share(after, postMoneyShares),
    }
  }
  const rows: RoundRow[] = []
  for (const stakeholder of pkg.stakeholders) {
    const before = state.holdings.get(stakeholder.id)?.fullyDiluted ?? ZERO
    const more = added.get(stakeholder.id) ?? ZERO
    if (before.isZero() && more.isZero()) continue
    rows.push(row({ stakeholderId: stakeholder.id, name: '' }, before, more))
  }
  for (const [name, more] of others) rows.push(row({ name }, ZERO, more))
  rows.push(
    row(
      { name: 'Available pool', pool: true },
      state.totals.poolAvailable,
      poolIncrease,
    ),
  )
  return rows
}

const isText = (value: unknown): value is string => typeof value === 'string'

const optionalText = (value: unknown) => value === undefined || isText(value)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const isInvestor = (value: unknown) =>
  isRecord(value) &&
  optionalText(value['stakeholderId']) &&
  optionalText(value['name']) &&
  isText(value['amount'])

const isConvertible = (value: unknown) =>
  isRecord(value) &&
  typeof value['include'] === 'boolean' &&
  (value['terms'] === undefined ||
    CONVERTIBLE_TERMS.includes(value['terms'] as ConvertibleTerms)) &&
  ['securityId', 'name', 'stakeholderId', 'amount', 'cap', 'discount'].every(
    key => optionalText(value[key]),
  )

/** Whether a stored value has the model's shape; its contents are checked by `proForma`. */
export function isRoundModel(value: unknown): value is RoundModel {
  if (!isRecord(value)) return false
  const { pool, investors, convertibles, convertiblesIn } = value
  return (
    ['date', 'currency', 'preMoneyValuation', 'newMoney'].every(key =>
      isText(value[key]),
    ) &&
    (convertiblesIn === 'PRE_MONEY' || convertiblesIn === 'POST_MONEY') &&
    (pool === null ||
      (isRecord(pool) &&
        isText(pool['planId']) &&
        isText(pool['target']) &&
        isText(pool['promised']))) &&
    Array.isArray(investors) &&
    investors.every(isInvestor) &&
    Array.isArray(convertibles) &&
    convertibles.every(isConvertible)
  )
}

/** A new model: the cap table's convertibles as recorded, with no new money yet. */
export const emptyRoundModel = (
  currency: string,
  date: IsoDate,
): RoundModel => ({
  date,
  currency,
  preMoneyValuation: '',
  newMoney: '',
  investors: [],
  pool: null,
  convertiblesIn: 'PRE_MONEY',
  convertibles: [],
})
