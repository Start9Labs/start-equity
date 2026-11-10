import { dec, Decimal, numeric, sum, ZERO } from '../../decimal.ts'
import { snapshot } from '../../ledger.ts'
import type { IsoDate, Numeric } from '../../ocf/index.ts'
import { EngineError, type Package } from '../../package.ts'
import { planSummary, type Summary } from './summary.ts'
import {
  securityId,
  sheetNamed,
  table,
  type Correction,
  type Line,
  type Sheet,
  type Workbook,
} from './workbook.ts'

export interface Check {
  /** Where Pulley reports the figure. */
  label: string
  pulley: Numeric
  ours: Numeric
  ok: boolean
}

export interface ReconcileInput {
  capTable: Workbook
  summary: Summary
  stockLines: Line[]
  optionLines: Line[]
  convertibles: Line[]
  planSheets: Sheet[]
  stakeholderIds: Map<string, string>
  classIds: Map<string, string>
  planIds: Map<string, string>
  corrections: Correction[]
}

export function reconcile(
  pkg: Package,
  asOf: IsoDate,
  input: ReconcileInput,
): Check[] {
  const snap = snapshot(pkg, asOf)
  const checks: Check[] = []
  const check = (label: string, pulley: Numeric, ours: Decimal) =>
    checks.push({
      label,
      pulley,
      ours: numeric(ours),
      ok: dec(pulley).eq(ours),
    })
  const security = (key: string) => snap.securities.get(securityId(key))!

  for (const [name, { outstanding }] of input.summary.classes) {
    check(
      `Summary: ${name} issued and outstanding`,
      outstanding,
      snap.stockClasses.get(input.classIds.get(name)!)!.outstanding,
    )
  }

  for (const line of input.stockLines) {
    const sec = security(line.key)
    check(
      `${line.sheet} ${line.key}: shares outstanding`,
      line.amount('Shares Outstanding'),
      sec.outstanding,
    )
    if (sec.outstanding.isZero()) continue
    check(
      `${line.sheet} ${line.key}: shares vested`,
      line.amount('Shares Vested'),
      sec.vested,
    )
    check(
      `${line.sheet} ${line.key}: shares unvested`,
      line.amount('Shares Unvested'),
      sec.unvested,
    )
  }
  for (const line of input.optionLines) {
    const sec = security(line.key)
    check(
      `${line.sheet} ${line.key}: outstanding`,
      line.amount('Outstanding'),
      sec.outstanding,
    )
    if (sec.outstanding.isZero()) continue
    check(
      `${line.sheet} ${line.key}: vested`,
      line.amount('Vested'),
      sec.vested,
    )
    check(
      `${line.sheet} ${line.key}: unvested`,
      line.amount('Unvested'),
      sec.unvested,
    )
  }
  for (const line of input.convertibles) {
    check(
      `Convertibles ${line.key}: principal outstanding`,
      line.amount('Principal Outstanding'),
      security(line.key).outstanding,
    )
  }

  const equityByPlan = (stakeholderId: string, planId: string | undefined) =>
    sum(
      [...snap.securities.values()]
        .filter(
          s =>
            s.kind === 'equity_compensation' &&
            s.stakeholderId === stakeholderId &&
            s.stockPlanId === planId,
        )
        .map(s => s.outstanding),
    )

  const listed = new Set<string>()
  let pool = ZERO
  const poolLabels: string[] = []
  for (const line of table(
    sheetNamed(input.capTable, 'Ownership'),
    'Stakeholder',
    input.corrections,
  )) {
    if (line.text('Stakeholder Type') === undefined) {
      pool = pool.plus(line.amount('Fully Diluted'))
      poolLabels.push(line.key)
      continue
    }
    const id = input.stakeholderIds.get(line.key)
    if (!id) {
      checks.push({
        label: `Ownership ${line.key}: not in the stakeholder export`,
        pulley: line.amount('Fully Diluted'),
        ours: '0',
        ok: false,
      })
      continue
    }
    listed.add(id)
    const holding = snap.holdings.get(id)!
    for (const [name, classId] of input.classIds) {
      check(
        `Ownership ${line.key}: ${name}`,
        line.amount(name),
        holding.stock.get(classId) ?? ZERO,
      )
    }
    for (const [name, planId] of input.planIds) {
      check(
        `Ownership ${line.key}: ${name}`,
        line.amount(name),
        equityByPlan(id, planId),
      )
    }
    check(
      `Ownership ${line.key}: awards outside a plan`,
      line.amount('Awards Issued Outside of a Plan'),
      equityByPlan(id, undefined),
    )
    check(
      `Ownership ${line.key}: fully diluted`,
      line.amount('Fully Diluted'),
      holding.fullyDiluted,
    )
  }
  for (const [id, holding] of snap.holdings) {
    if (!listed.has(id) && !holding.fullyDiluted.isZero()) {
      const name = pkg.stakeholders.find(s => s.id === id)!.name.legal_name
      check(
        `Ownership: ${name} holds equity but is not listed`,
        '0',
        holding.fullyDiluted,
      )
    }
  }
  check(
    `Ownership: unallocated pool (${poolLabels.join(', ')})`,
    numeric(pool),
    snap.totals.poolAvailable,
  )

  const votesPerShare = new Map(
    pkg.stockClasses.map(c => [c.id, dec(c.votes_per_share)]),
  )
  for (const line of table(
    sheetNamed(input.capTable, 'Voting Ownership'),
    'Stakeholder Name',
    input.corrections,
  )) {
    const id = input.stakeholderIds.get(line.key)
    const votes = id
      ? sum(
          [...snap.holdings.get(id)!.stock].map(([classId, shares]) =>
            shares.mul(votesPerShare.get(classId)!),
          ),
        )
      : ZERO
    check(`Voting Ownership ${line.key}: votes`, line.amount('Votes'), votes)
  }

  for (const sheet of input.planSheets) {
    const planId = input.planIds.get(sheet.name)!
    const state = snap.stockPlans.get(planId)!
    const fromSummary = input.summary.plans.get(sheet.name)
    if (!fromSummary)
      throw new EngineError(`Summary: no block for ${sheet.name}`)
    const reported: [string, Map<string, Numeric>, string, Decimal][] = [
      ['Summary', fromSummary, 'Plan Size', state.reserved],
      ['Summary', fromSummary, 'Options Outstanding', state.awards],
      [
        'Summary',
        fromSummary,
        'Restricted Stock Awards Outstanding',
        state.issued,
      ],
      ['Summary', fromSummary, 'Shares Available', state.available],
      ['Summary', fromSummary, 'Equity Retired', state.retired],
    ]
    const own = planSummary(sheet)
    const repurchased = sum(
      [...snap.securities.values()]
        .filter(s => s.kind === 'stock' && s.stockPlanId === planId)
        .map(s => s.repurchased),
    )
    reported.push(
      [sheet.name, own, 'Available for Issuance', state.available],
      [sheet.name, own, 'Repurchased', repurchased],
      [sheet.name, own, 'Equity Retired', state.retired],
    )
    for (const [where, figures, label, ours] of reported) {
      const pulley = figures.get(label)
      if (pulley !== undefined)
        check(`${where}: ${sheet.name} ${label}`, pulley, ours)
    }
  }

  return checks
}
