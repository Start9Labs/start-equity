import { dec, Decimal, sum, ZERO } from './decimal.ts'
import {
  AWARD_TYPE_LABELS,
  CONVERTIBLE_TERM_LABELS,
  relationshipLabel,
  transactionTypeLabel,
} from './labels.ts'
import {
  participationCap,
  snapshot,
  transactionsThrough,
  type Security,
  type Snapshot,
} from './ledger.ts'
import {
  exercisePriceKey,
  isAwardIssuance,
  isIssuance,
  isSecurityTransaction,
  relatedSecurityIds,
  type ConvertibleIssuance,
  type IsoDate,
  type Monetary,
  type Numeric,
  type Ratio,
  type SecurityIssuance,
  type Stakeholder,
  type Transaction,
} from './ocf/index.ts'
import { maturityDate, noteInterestDescription } from './note.ts'
import type { Package } from './package.ts'
import { disclosedConversionTerms } from './round.ts'

/** A cell: text, an exact number, or a fraction shown as a percentage. */
export type ReportCell = string | Decimal | { percent: Decimal } | null

export interface ReportSheet {
  name: string
  rows: ReportCell[][]
  /** Rows that head a table, for bold type. */
  headings: number[]
}

export const REPORT_TABS = [
  'summary',
  'stakeholders',
  'voting',
  'context',
  'ledgers',
  'transactions',
] as const

export type ReportTab = (typeof REPORT_TABS)[number]

export const REPORT_TAB_LABELS: Record<ReportTab, string> = {
  summary: 'Summary Snapshot',
  stakeholders: 'Stakeholder Snapshot',
  voting: 'Voting by SH Group',
  context: 'Context',
  ledgers: 'Securities ledgers',
  transactions: 'Transactions',
}

class Sheet {
  readonly rows: ReportCell[][] = []
  readonly headings: number[] = []
  readonly name: string
  constructor(name: string) {
    this.name = name
  }
  row(...cells: ReportCell[]) {
    this.rows.push(cells)
  }
  heading(...cells: ReportCell[]) {
    this.headings.push(this.rows.length)
    this.rows.push(cells)
  }
  blank() {
    this.rows.push([])
  }
  done(): ReportSheet {
    return { name: this.name, rows: this.rows, headings: this.headings }
  }
}

const percent = (value: Decimal, of: Decimal): ReportCell =>
  of.isZero() ? null : { percent: value.div(of) }

const amount = (money: Monetary | undefined): ReportCell =>
  money ? dec(money.amount) : null

const nonZero = (value: Decimal): ReportCell => (value.isZero() ? null : value)

function namesById<T extends { id: string }>(
  objects: readonly T[],
  name: (object: T) => string,
) {
  const names = new Map(objects.map(object => [object.id, name(object)]))
  return (id: string | undefined) =>
    id === undefined ? undefined : (names.get(id) ?? id)
}

const ratioText = ({ numerator, denominator }: Ratio) =>
  `${numerator}:${denominator}`

const email = (stakeholder: Stakeholder) =>
  stakeholder.contact_info?.emails?.[0]?.email_address ??
  stakeholder.primary_contact?.emails?.[0]?.email_address ??
  ''

function sheetNames() {
  const used = new Set(['history'])
  return (name: string) => {
    const base =
      name
        .replace(/[[\]:*?/\\]/g, '-')
        .slice(0, 31)
        .replace(/^'|'$/g, '-') || 'Sheet'
    let candidate = base
    for (let n = 2; used.has(candidate.toLowerCase()); n++) {
      const suffix = ` (${n})`
      candidate = base.slice(0, 31 - suffix.length) + suffix
    }
    used.add(candidate.toLowerCase())
    return candidate
  }
}

function summary(
  pkg: Package,
  state: Snapshot,
  unplanned: Decimal,
): ReportSheet {
  const sheet = new Sheet('Summary Snapshot')
  const { totals } = state
  sheet.row(
    `As of ${state.asOf}`,
    `${pkg.issuer.legal_name} Summary Capitalization`,
  )
  sheet.blank()
  sheet.heading(
    'Share Class',
    'Shares Authorized/ Reserved',
    'Outstanding Shares',
    'Fully Diluted Shares',
    '% Fully Diluted',
    'Liquidation Preference Multiple',
    'Voting Multiplier',
    'Voting Power',
    'Voting %',
  )
  for (const cls of pkg.stockClasses) {
    const st = state.stockClasses.get(cls.id)
    if (!st) continue
    const votes = st.outstanding.mul(st.votesPerShare)
    const preference =
      cls.class_type === 'PREFERRED' && cls.liquidation_preference_multiple
        ? dec(cls.liquidation_preference_multiple)
        : null
    sheet.row(
      cls.name,
      st.authorized instanceof Decimal
        ? st.authorized
        : st.authorized.toLowerCase(),
      st.outstanding,
      st.asConverted,
      percent(st.asConverted, totals.fullyDiluted),
      preference,
      st.votesPerShare,
      votes,
      percent(votes, totals.votes),
    )
  }
  if (totals.warrants.gt(0)) {
    sheet.row(
      'Warrants',
      null,
      null,
      totals.warrants,
      percent(totals.warrants, totals.fullyDiluted),
    )
  }
  if (unplanned.gt(0)) {
    sheet.row(
      'Non-plan awards',
      null,
      null,
      unplanned,
      percent(unplanned, totals.fullyDiluted),
    )
  }
  for (const plan of pkg.stockPlans) {
    const st = state.stockPlans.get(plan.id)
    if (!st) continue
    sheet.row(
      `${plan.plan_name}: awards outstanding`,
      st.reserved,
      null,
      st.awards,
      percent(st.awards, totals.fullyDiluted),
    )
    sheet.row(
      `${plan.plan_name}: available for grant`,
      null,
      null,
      st.available,
      percent(st.available, totals.fullyDiluted),
    )
  }
  sheet.heading(
    'Total',
    null,
    totals.outstanding,
    totals.fullyDiluted,
    percent(totals.fullyDiluted, totals.fullyDiluted),
    null,
    null,
    totals.votes,
    percent(totals.votes, totals.votes),
  )

  outstandingConvertibles(sheet, state)
  sheet.blank()
  sheet.row(
    'Fully diluted shares are as-converted stock, unexercised awards, warrants and the unallocated pool; convertibles are not included until they convert.',
  )
  return sheet.done()
}

function commonTerm<T>(
  terms: readonly T[],
  key: (term: T) => string | undefined,
): T | 'Various' {
  const first = terms[0]!
  const firstKey = key(first)
  return terms.every(term => key(term) === firstKey) ? first : 'Various'
}

function outstandingConvertibles(sheet: Sheet, state: Snapshot) {
  const groups = new Map<
    string,
    {
      type: string
      currency: string
      members: (ReturnType<typeof convertibleTerms> & { balance: Decimal })[]
    }
  >()
  for (const { issuance, outstanding } of state.securities.values()) {
    if (
      issuance.object_type !== 'TX_CONVERTIBLE_ISSUANCE' ||
      outstanding.isZero()
    )
      continue
    const terms = convertibleTerms(issuance)
    const currency = issuance.investment_amount.currency
    const key = `${terms.type}\u0000${currency}`
    const group = groups.get(key)
    const member = { ...terms, balance: outstanding }
    if (group) group.members.push(member)
    else groups.set(key, { type: terms.type, currency, members: [member] })
  }
  if (!groups.size) return
  sheet.blank()
  sheet.heading('Outstanding Convertible Securities')
  sheet.heading(
    'Security Type',
    '# of Securities',
    'Outstanding Amount',
    'Currency',
    'Discount',
    'Valuation Cap',
    'Valuation Cap Currency',
  )
  for (const { type, currency, members } of groups.values()) {
    const discount = commonTerm(
      members.map(m => m.discount),
      d => d?.toFixed(),
    )
    const cap = commonTerm(
      members.map(m => m.cap),
      c => c && `${c.currency}:${dec(c.amount).toFixed()}`,
    )
    sheet.row(
      type,
      dec(members.length),
      sum(members.map(m => m.balance)),
      currency,
      discount instanceof Decimal ? { percent: discount } : (discount ?? null),
      cap === 'Various' ? cap : amount(cap),
      cap === 'Various' ? null : (cap?.currency ?? null),
    )
  }
}

function convertibleTerms(issuance: ConvertibleIssuance) {
  const { mechanism, terms } = disclosedConversionTerms(issuance)
  const type = terms
    ? CONVERTIBLE_TERM_LABELS[terms]
    : issuance.convertible_type === 'SAFE'
      ? 'SAFE'
      : transactionTypeLabel(issuance.convertible_type)
  return {
    type,
    discount: mechanism?.conversion_discount
      ? dec(mechanism.conversion_discount)
      : undefined,
    cap: mechanism?.conversion_valuation_cap,
    mfn: mechanism?.conversion_mfn,
  }
}

function awardBreakdown(state: Snapshot) {
  const byHolder = new Map<string, Map<string | undefined, Decimal>>()
  let unplanned = ZERO
  for (const s of state.securities.values()) {
    if (s.kind !== 'equity_compensation' || s.outstanding.isZero()) continue
    const byPlan =
      byHolder.get(s.stakeholderId) ?? new Map<string | undefined, Decimal>()
    const plan = s.stockPlanId
    byPlan.set(plan, (byPlan.get(plan) ?? ZERO).plus(s.outstanding))
    byHolder.set(s.stakeholderId, byPlan)
    if (plan === undefined) unplanned = unplanned.plus(s.outstanding)
  }
  return { byHolder, unplanned }
}

function stakeholders(
  pkg: Package,
  state: Snapshot,
  { byHolder, unplanned }: ReturnType<typeof awardBreakdown>,
): ReportSheet {
  const sheet = new Sheet('Stakeholder Snapshot')
  const { totals } = state
  sheet.row(
    `As of ${state.asOf}`,
    `${pkg.issuer.legal_name} Capitalization by Stakeholder`,
  )
  sheet.blank()
  const classes = pkg.stockClasses.filter(c => state.stockClasses.has(c.id))
  const plans = pkg.stockPlans.filter(p => state.stockPlans.has(p.id))
  const currencies = [...totals.convertibles.keys()].sort()
  const hasUnplanned = !unplanned.isZero()
  sheet.heading(
    'Stakeholder',
    'Current Stakeholder Group',
    ...classes.map(c => `${c.name} (outstanding)`),
    ...plans.map(p => `${p.plan_name} awards`),
    ...(hasUnplanned ? ['Non-plan awards'] : []),
    'Warrants',
    ...currencies.map(c => `Convertibles (${c})`),
    'Total Stock (outstanding)',
    'Total Stock (as converted)',
    'Total Stock % (as converted)',
    'Fully Diluted Shares',
    'Fully Diluted %',
    'Email Address',
  )
  for (const stakeholder of pkg.stakeholders) {
    const h = state.holdings.get(stakeholder.id)
    if (!h) continue
    const stock = sum(h.stock.values())
    const held =
      h.fullyDiluted.gt(0) || [...h.convertibles.values()].some(v => v.gt(0))
    if (!held) continue
    const byPlan = byHolder.get(stakeholder.id)
    sheet.row(
      stakeholder.name.legal_name,
      relationshipLabel(stakeholder.current_relationship),
      ...classes.map(c => nonZero(h.stock.get(c.id) ?? ZERO)),
      ...plans.map(p => nonZero(byPlan?.get(p.id) ?? ZERO)),
      ...(hasUnplanned ? [nonZero(byPlan?.get(undefined) ?? ZERO)] : []),
      nonZero(h.warrants),
      ...currencies.map(c => nonZero(h.convertibles.get(c) ?? ZERO)),
      stock,
      h.asConverted,
      percent(h.asConverted, totals.asConverted),
      h.fullyDiluted,
      percent(h.fullyDiluted, totals.fullyDiluted),
      email(stakeholder),
    )
  }
  const blanks = (n: number) => Array.from({ length: n }, () => null)
  const middle =
    classes.length +
    plans.length +
    (hasUnplanned ? 1 : 0) +
    1 +
    currencies.length
  sheet.row(
    'Options Remaining for Issuance',
    null,
    ...blanks(middle + 3),
    totals.poolAvailable,
    percent(totals.poolAvailable, totals.fullyDiluted),
  )
  sheet.heading(
    'Total',
    null,
    ...classes.map(c => state.stockClasses.get(c.id)!.outstanding),
    ...plans.map(p => state.stockPlans.get(p.id)!.awards),
    ...(hasUnplanned ? [unplanned] : []),
    totals.warrants,
    ...currencies.map(c => totals.convertibles.get(c)!),
    totals.outstanding,
    totals.asConverted,
    percent(totals.asConverted, totals.asConverted),
    totals.fullyDiluted,
    percent(totals.fullyDiluted, totals.fullyDiluted),
  )
  return sheet.done()
}

function voting(pkg: Package, state: Snapshot): ReportSheet {
  const sheet = new Sheet('Voting by SH Group')
  sheet.row(`As of ${state.asOf}`, 'Voting Power by Shareholder Group')
  sheet.blank()
  sheet.heading(
    'Current Shareholder Group',
    'Total Stock (as converted)',
    'Voting Power',
    'Voting %',
  )
  const groups = new Map<string, { stock: Decimal; votes: Decimal }>()
  for (const stakeholder of pkg.stakeholders) {
    const h = state.holdings.get(stakeholder.id)
    if (!h || (h.asConverted.isZero() && h.votes.isZero())) continue
    const group =
      relationshipLabel(stakeholder.current_relationship) || 'Unspecified'
    const g = groups.get(group) ?? { stock: ZERO, votes: ZERO }
    groups.set(group, {
      stock: g.stock.plus(h.asConverted),
      votes: g.votes.plus(h.votes),
    })
  }
  for (const [group, g] of [...groups].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    sheet.row(group, g.stock, g.votes, percent(g.votes, state.totals.votes))
  }
  sheet.heading(
    'Total',
    state.totals.asConverted,
    state.totals.votes,
    percent(state.totals.votes, state.totals.votes),
  )
  return sheet.done()
}

function context(
  pkg: Package,
  state: Snapshot,
  through: readonly Transaction[],
  generatedOn: IsoDate,
): ReportSheet {
  const sheet = new Sheet('Context')
  const asOf = state.asOf
  const classes = new Map(pkg.stockClasses.map(cls => [cls.id, cls]))
  const issuances = new Map(
    through
      .filter(tx => tx.object_type === 'TX_STOCK_ISSUANCE')
      .map(tx => [tx.id, tx] as const),
  )
  sheet.row('Context Tab')
  sheet.row(`Generated on ${generatedOn}`, `As of ${asOf}`)
  sheet.blank()

  sheet.heading('Financing History')
  sheet.heading(
    'Round',
    'Class',
    'Initial Closing Date',
    'Most Recent Closing Date',
    'Original Issue Price',
    'Issue Price Currency',
    'Conversion Ratio',
    'Liquidation Multiple',
    'Participation Cap',
  )
  for (const financing of pkg.financings) {
    if (financing.date > asOf) continue
    const byClass = new Map<string, IsoDate>()
    for (const id of financing.issuance_ids) {
      const issuance = issuances.get(id)
      if (!issuance) continue
      const { stock_class_id: classId, date } = issuance
      const latest = byClass.get(classId)
      if (!latest || date > latest) byClass.set(classId, date)
    }
    for (const [classId, latest] of byClass) {
      const cls = classes.get(classId)
      const ratio = state.stockClasses.get(classId)?.conversionRatio
      const cap = participationCap(cls?.participation_cap_multiple)?.value
      sheet.row(
        financing.name,
        cls?.name ?? classId,
        financing.date,
        latest,
        amount(cls?.price_per_share),
        cls?.price_per_share?.currency ?? null,
        ratio ? ratioText(ratio) : null,
        cls?.liquidation_preference_multiple
          ? dec(cls.liquidation_preference_multiple)
          : null,
        cap === undefined ? null : dec(cap),
      )
    }
  }
  sheet.blank()

  sheet.heading('Valuations')
  sheet.heading(
    'Effective Date',
    'Type',
    'Class',
    'Price Per Share',
    'Currency',
    'Provider',
  )
  for (const v of [...pkg.valuations]
    .filter(v => v.effective_date <= asOf)
    .sort((a, b) => a.effective_date.localeCompare(b.effective_date))) {
    sheet.row(
      v.effective_date,
      v.valuation_type,
      classes.get(v.stock_class_id)?.name ?? v.stock_class_id,
      dec(v.price_per_share.amount),
      v.price_per_share.currency,
      v.provider ?? '',
    )
  }
  sheet.blank()

  sheet.heading('Stock Plan History')
  sheet.heading('Plan Name', 'Date', 'Action', 'Total Shares Reserved')
  const adjustments = through.filter(
    tx => tx.object_type === 'TX_STOCK_PLAN_POOL_ADJUSTMENT',
  )
  for (const plan of pkg.stockPlans) {
    if (!state.stockPlans.has(plan.id)) continue
    sheet.row(
      plan.plan_name,
      plan.board_approval_date ?? '',
      'Adopted',
      dec(plan.initial_shares_reserved),
    )
    for (const tx of adjustments) {
      if (tx.stock_plan_id === plan.id) {
        sheet.row(
          plan.plan_name,
          tx.date,
          'Reserve changed',
          dec(tx.shares_reserved),
        )
      }
    }
  }
  sheet.blank()

  sheet.heading('Stock Plan Details')
  sheet.heading(
    'Plan Name',
    'Total Reserved',
    'Awards Outstanding',
    'Issued or Exercised',
    'Retired',
    'Shares Available for Grant',
  )
  for (const plan of pkg.stockPlans) {
    const st = state.stockPlans.get(plan.id)
    if (!st) continue
    sheet.row(
      plan.plan_name,
      st.reserved,
      st.awards,
      st.issued,
      st.retired,
      st.available,
    )
  }
  sheet.blank()

  sheet.heading('Split/Combination Adjustment')
  sheet.heading('Date', 'Class', 'Ratio')
  for (const tx of through) {
    if (tx.object_type !== 'TX_STOCK_CLASS_SPLIT') continue
    sheet.row(
      tx.date,
      classes.get(tx.stock_class_id)?.name ?? tx.stock_class_id,
      ratioText(tx.split_ratio),
    )
  }
  return sheet.done()
}

function links(state: Snapshot) {
  const origins = new Map<string, string[]>()
  const destinations = new Map<string, string[]>()
  for (const s of state.securities.values()) {
    for (const tx of s.transactions) {
      for (const id of relatedSecurityIds(tx)) {
        const other = state.securities.get(id)
        if (!other) continue
        destinations.set(s.id, [
          ...(destinations.get(s.id) ?? []),
          other.customId,
        ])
        origins.set(id, [...(origins.get(id) ?? []), s.customId])
      }
    }
  }
  return {
    origin: (s: Security) => origins.get(s.id)?.join(', ') ?? '',
    destination: (s: Security) => destinations.get(s.id)?.join(', ') ?? '',
  }
}

/** A tab name with its suffix when the two fit Excel's 31 characters. */
const titled = (label: string, suffix: string) =>
  label.length + suffix.length < 31 ? `${label} ${suffix}` : label

const statusLabel = (s: Security) =>
  s.status.replace(/^./, c => c.toUpperCase())

function issuedSecurities<I extends SecurityIssuance>(
  securities: readonly Security[],
  matches: (issuance: SecurityIssuance) => issuance is I,
) {
  return securities.flatMap(s => {
    const issuance = s.issuance
    return matches(issuance) ? [{ s, issuance }] : []
  })
}

function ledgers(pkg: Package, state: Snapshot) {
  const holder = namesById(pkg.stakeholders, s => s.name.legal_name)
  const planName = namesById(pkg.stockPlans, p => p.plan_name)
  const { origin, destination } = links(state)
  const securities = [...state.securities.values()].sort(
    (a, b) =>
      a.date.localeCompare(b.date) || a.customId.localeCompare(b.customId),
  )
  const sheets: ReportSheet[] = []

  const stock = issuedSecurities(
    securities,
    tx => tx.object_type === 'TX_STOCK_ISSUANCE',
  )
  for (const cls of pkg.stockClasses) {
    const rows = stock.filter(
      ({ issuance }) => issuance.stock_class_id === cls.id,
    )
    if (!rows.length) continue
    const sheet = new Sheet(titled(cls.name, 'ledger'))
    sheet.heading(
      'Security ID',
      'Stakeholder',
      'Issue Date',
      'Board Approval Date',
      'Quantity Issued',
      'Quantity Outstanding',
      'Vested',
      'Price Per Share',
      'Currency',
      'Issue Value (Quantity × Price)',
      'Plan',
      'Status',
      'Quantity Transferred',
      'Quantity Repurchased',
      'Quantity Cancelled',
      'Quantity Converted',
      'Origin',
      'Destination',
    )
    for (const { s, issuance } of rows) {
      const { share_price: price } = issuance
      const issued = dec(issuance.quantity)
      sheet.row(
        s.customId,
        holder(s.stakeholderId) ?? '',
        s.date,
        issuance.board_approval_date ?? '',
        issued,
        s.outstanding,
        s.vestsWith || s.schedule.length ? s.vested : null,
        amount(price),
        price.currency,
        issued.mul(price.amount),
        planName(s.stockPlanId) ?? '',
        statusLabel(s),
        nonZero(s.transferred),
        nonZero(s.repurchased),
        nonZero(s.cancelled),
        nonZero(s.converted),
        origin(s),
        destination(s),
      )
    }
    sheets.push(sheet.done())
  }

  const groups = [
    ...pkg.stockPlans.map(p => ({
      id: p.id as string | undefined,
      label: titled(p.plan_name, 'awards'),
    })),
    { id: undefined, label: 'Non-plan awards' },
  ]
  const awards = issuedSecurities(securities, isAwardIssuance)
  for (const group of groups) {
    const rows = awards.filter(({ s }) => s.stockPlanId === group.id)
    if (!rows.length) continue
    const sheet = new Sheet(group.label)
    sheet.heading(
      'Security ID',
      'Stakeholder',
      'Type',
      'Grant Date',
      'Quantity Granted',
      'Quantity Outstanding',
      'Vested',
      'Quantity Exercised',
      'Exercise or Base Price',
      'Currency',
      'Expiration Date',
      'Status',
      'Quantity Cancelled',
      'Origin',
      'Destination',
    )
    for (const { s, issuance } of rows) {
      const type = issuance.compensation_type
      const price = issuance[exercisePriceKey(type)]
      sheet.row(
        s.customId,
        holder(s.stakeholderId) ?? '',
        type === 'OPTION'
          ? (issuance.option_grant_type ?? AWARD_TYPE_LABELS[type])
          : AWARD_TYPE_LABELS[type],
        s.date,
        dec(issuance.quantity),
        s.outstanding,
        s.vested,
        nonZero(s.exercised),
        amount(price),
        price?.currency ?? '',
        issuance.expiration_date ?? '',
        statusLabel(s),
        nonZero(s.cancelled),
        origin(s),
        destination(s),
      )
    }
    sheets.push(sheet.done())
  }

  const warrants = issuedSecurities(
    securities,
    tx => tx.object_type === 'TX_WARRANT_ISSUANCE',
  )
  if (warrants.length) {
    const sheet = new Sheet('Warrants ledger')
    sheet.heading(
      'Security ID',
      'Stakeholder',
      'Issue Date',
      'Quantity',
      'Quantity Outstanding',
      'Quantity Exercised',
      'Exercise Price',
      'Exercise Currency',
      'Purchase Price',
      'Purchase Currency',
      'Expiration Date',
      'Status',
      'Origin',
      'Destination',
    )
    for (const { s, issuance } of warrants) {
      sheet.row(
        s.customId,
        holder(s.stakeholderId) ?? '',
        s.date,
        s.quantity,
        s.outstanding,
        nonZero(s.exercised),
        amount(issuance.exercise_price),
        issuance.exercise_price?.currency ?? '',
        amount(issuance.purchase_price),
        issuance.purchase_price.currency,
        issuance.warrant_expiration_date ?? '',
        statusLabel(s),
        origin(s),
        destination(s),
      )
    }
    sheets.push(sheet.done())
  }

  const convertibles = issuedSecurities(
    securities,
    tx => tx.object_type === 'TX_CONVERTIBLE_ISSUANCE',
  )
  if (convertibles.length) {
    const sheet = new Sheet('Convertibles ledger')
    sheet.heading(
      'Security ID',
      'Stakeholder',
      'Issue Date',
      'Type',
      'Investment',
      'Outstanding',
      'Currency',
      'Valuation Cap',
      'Valuation Cap Currency',
      'Discount',
      'Most Favored Nation',
      'Seniority',
      'Interest',
      'Maturity Date',
      'Status',
      'Origin',
      'Destination',
    )
    for (const { s, issuance } of convertibles) {
      const terms = convertibleTerms(issuance)
      sheet.row(
        s.customId,
        holder(s.stakeholderId) ?? '',
        s.date,
        terms.type,
        dec(issuance.investment_amount.amount),
        s.outstanding,
        issuance.investment_amount.currency,
        amount(terms.cap),
        terms.cap?.currency ?? '',
        terms.discount ? { percent: terms.discount } : null,
        terms.mfn === undefined ? '' : terms.mfn ? 'Yes' : 'No',
        dec(issuance.seniority),
        noteInterestDescription(issuance) ?? '',
        maturityDate(issuance) ?? '',
        statusLabel(s),
        origin(s),
        destination(s),
      )
    }
    sheets.push(sheet.done())
  }
  if (!sheets.length) {
    const sheet = new Sheet(REPORT_TAB_LABELS.ledgers)
    sheet.row(`No securities as of ${state.asOf}`)
    sheets.push(sheet.done())
  }
  return sheets
}

function transactionMeasures(
  tx: Transaction,
  security: Security | undefined,
): { quantity?: Numeric; money?: Monetary } {
  switch (tx.object_type) {
    case 'TX_STOCK_ISSUANCE':
      return { quantity: tx.quantity, money: tx.share_price }
    case 'TX_EQUITY_COMPENSATION_ISSUANCE':
    case 'TX_PLAN_SECURITY_ISSUANCE':
      return {
        quantity: tx.quantity,
        money: tx[exercisePriceKey(tx.compensation_type)],
      }
    case 'TX_WARRANT_ISSUANCE':
      return { quantity: tx.quantity, money: tx.purchase_price }
    case 'TX_CONVERTIBLE_ISSUANCE':
      return { money: tx.investment_amount }
    case 'TX_STOCK_REPURCHASE':
      return { quantity: tx.quantity, money: tx.price }
    case 'TX_EQUITY_COMPENSATION_RELEASE':
    case 'TX_PLAN_SECURITY_RELEASE':
      return { quantity: tx.quantity, money: tx.release_price }
    case 'TX_CONVERTIBLE_CANCELLATION':
    case 'TX_CONVERTIBLE_TRANSFER':
      return { money: tx.amount }
    case 'TX_STOCK_CONVERSION':
      return { quantity: tx.quantity_converted }
    case 'TX_CONVERTIBLE_CONVERSION':
      return tx.quantity_converted !== undefined && security?.currency
        ? {
            money: {
              amount: tx.quantity_converted,
              currency: security.currency,
            },
          }
        : {}
    case 'TX_STOCK_PLAN_POOL_ADJUSTMENT':
      return { quantity: tx.shares_reserved }
    case 'TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT':
    case 'TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT':
      return { quantity: tx.new_shares_authorized }
    case 'TX_STOCK_CLASS_CONVERSION_RATIO_ADJUSTMENT':
      return { money: tx.new_ratio_conversion_mechanism.conversion_price }
    case 'TX_STOCK_TRANSFER':
    case 'TX_EQUITY_COMPENSATION_TRANSFER':
    case 'TX_PLAN_SECURITY_TRANSFER':
    case 'TX_WARRANT_TRANSFER':
    case 'TX_STOCK_CANCELLATION':
    case 'TX_EQUITY_COMPENSATION_CANCELLATION':
    case 'TX_PLAN_SECURITY_CANCELLATION':
    case 'TX_WARRANT_CANCELLATION':
    case 'TX_EQUITY_COMPENSATION_EXERCISE':
    case 'TX_PLAN_SECURITY_EXERCISE':
    case 'TX_VESTING_ACCELERATION':
    case 'TX_STOCK_PLAN_RETURN_TO_POOL':
      return { quantity: tx.quantity }
    default:
      return {}
  }
}

function transactions(
  pkg: Package,
  state: Snapshot,
  through: readonly Transaction[],
): ReportSheet {
  const sheet = new Sheet('Transactions')
  const holder = namesById(pkg.stakeholders, s => s.name.legal_name)
  const className = namesById(pkg.stockClasses, c => c.name)
  const planName = namesById(pkg.stockPlans, p => p.plan_name)
  sheet.row(`As of ${state.asOf}`, `${pkg.issuer.legal_name} Transactions`)
  sheet.blank()
  sheet.heading(
    'Date',
    'Transaction',
    'Stakeholder',
    'Stakeholder ID',
    'Security ID',
    'Class or Plan',
    'Quantity',
    'Price or Amount',
    'Currency',
    'Related Securities',
    'Note',
  )
  for (const tx of through) {
    const event = isSecurityTransaction(tx) ? tx : undefined
    const sec = event && state.securities.get(event.security_id)
    const subject =
      className('stock_class_id' in tx ? tx.stock_class_id : undefined) ??
      planName('stock_plan_id' in tx ? tx.stock_plan_id : undefined) ??
      className(sec?.stockClassId) ??
      planName(sec?.stockPlanId) ??
      ''
    const { quantity, money } = transactionMeasures(tx, sec)
    const stakeholderId = isIssuance(tx)
      ? tx.stakeholder_id
      : sec?.stakeholderId
    const note =
      'reason_text' in tx && typeof tx.reason_text === 'string'
        ? tx.reason_text
        : 'consideration_text' in tx &&
            typeof tx.consideration_text === 'string'
          ? tx.consideration_text
          : ''
    sheet.row(
      tx.date,
      transactionTypeLabel(tx.object_type),
      holder(stakeholderId) ?? '',
      stakeholderId ?? '',
      sec?.customId ?? event?.security_id ?? '',
      subject,
      quantity === undefined ? null : dec(quantity),
      amount(money),
      money?.currency ?? '',
      event
        ? relatedSecurityIds(event)
            .map(id => state.securities.get(id)?.customId ?? id)
            .join(', ')
        : '',
      note,
    )
  }
  return sheet.done()
}

/** As-of ledger balances and transactions; undated metadata reflects the current package. */
export function capTableReport(
  pkg: Package,
  asOf: IsoDate,
  tabs: readonly ReportTab[],
  generatedOn: IsoDate,
): ReportSheet[] {
  const state = snapshot(pkg, asOf)
  const sheets: ReportSheet[] = []
  if (tabs.includes('summary') || tabs.includes('stakeholders')) {
    const awards = awardBreakdown(state)
    if (tabs.includes('summary'))
      sheets.push(summary(pkg, state, awards.unplanned))
    if (tabs.includes('stakeholders'))
      sheets.push(stakeholders(pkg, state, awards))
  }
  if (tabs.includes('voting')) sheets.push(voting(pkg, state))
  const through =
    tabs.includes('context') || tabs.includes('transactions')
      ? transactionsThrough(pkg.transactions, asOf)
      : []
  if (tabs.includes('context'))
    sheets.push(context(pkg, state, through, generatedOn))
  if (tabs.includes('ledgers')) sheets.push(...ledgers(pkg, state))
  if (tabs.includes('transactions'))
    sheets.push(transactions(pkg, state, through))
  const name = sheetNames()
  return sheets.map(sheet => ({ ...sheet, name: name(sheet.name) }))
}

/** A cell as text: exact decimals, percentages to four places. */
export function reportText(cell: ReportCell): string {
  if (cell === null) return ''
  if (typeof cell === 'string') return cell
  if (cell instanceof Decimal) return cell.toFixed()
  return `${cell.percent.mul(100).toDecimalPlaces(4).toFixed()}%`
}

/** One sheet as RFC 4180 CSV, apostrophe-prefixing formula-like text. */
export function reportCsv(sheet: ReportSheet): string {
  return sheet.rows
    .map(row =>
      row
        .map(cell => {
          const text =
            typeof cell === 'string' &&
            /^(?:[\t\r\n]|\s*[=+@＝＋－＠-])/.test(cell)
              ? `'${cell}`
              : reportText(cell)
          return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
        })
        .join(','),
    )
    .join('\r\n')
    .concat('\r\n')
}
