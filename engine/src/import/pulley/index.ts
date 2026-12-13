import { dec, numeric } from '../../decimal.ts'
import type {
  ConvertibleIssuance,
  EquityCompensationIssuance,
  IsoDate,
  Monetary,
  Numeric,
  SecurityExemption,
  Stakeholder,
  StakeholderRelationshipType,
  StockClass,
  StockIssuance,
  StockPlan,
  StockPlanCancellationBehaviorType,
  Transaction,
  VestingTerms,
} from '../../ocf/index.ts'
import { returnToPool } from '../../ledger.ts'
import { EngineError, type Package } from '../../package.ts'
import { reconcile, type Check } from './reconcile.ts'
import { monthlyVestingTerms } from '../../terms.ts'
import type { Schedule } from './schedules.ts'
import { planSummary, readSummary } from './summary.ts'
import {
  cellAt,
  securityId,
  slug,
  sheetNamed,
  table,
  textOf,
  type Correction,
  type Line,
  type Sheet,
  type Workbook,
} from './workbook.ts'

export type { Check } from './reconcile.ts'
export type { Schedule } from './schedules.ts'
export { CellError } from './workbook.ts'
export type {
  Cell,
  CellInput,
  CellRef,
  Correction,
  Row,
  Sheet,
  Workbook,
} from './workbook.ts'

/** What the operator supplies that Pulley's export does not carry. */
export interface PulleySettings {
  currency: string
  issuer: {
    formation_date: IsoDate
    country_of_formation: string
    country_subdivision_of_formation?: string
  }
  /** Keyed by Pulley's class name ("Common", "Series Seed 1"). */
  stockClasses: Record<string, { seniority: Numeric; votes_per_share: Numeric }>
  /** Keyed by plan name. */
  stockPlans: Record<
    string,
    { default_cancellation_behavior: StockPlanCancellationBehaviorType }
  >
  /** Keyed by Pulley's vesting schedule name. */
  schedules: Record<string, Schedule>
  convertibleSeniority: number
  corrections?: Correction[]
}

export interface PulleyImport {
  package: Package
  asOf: IsoDate
  /** Every figure Pulley reports, beside the ledger's own; the import ties out when every one matches. */
  checks: Check[]
  /** Dates the import moved, so a certificate exists when the transaction that produced it happens. */
  adjustments: string[]
}

const STAKEHOLDER_TYPES = ['Individual', 'Institution'] as const
const CONVERSION_TYPES = ['Post-Money', 'Pre-Money'] as const

const RELATIONSHIPS: Record<string, StakeholderRelationshipType> = {
  Advisor: 'ADVISOR',
  'Board Member': 'BOARD_MEMBER',
  Consultant: 'CONSULTANT',
  Employee: 'EMPLOYEE',
  'Ex-Advisor': 'EX_ADVISOR',
  'Ex-Consultant': 'EX_CONSULTANT',
  'Ex-Employee': 'EX_EMPLOYEE',
  Executive: 'EXECUTIVE',
  Founder: 'FOUNDER',
  Investor: 'INVESTOR',
  Officer: 'OFFICER',
}
const RELATIONSHIP_INPUT = {
  type: 'choice',
  options: Object.keys(RELATIONSHIPS),
} as const

const isStockSheet = (sheet: Sheet) =>
  sheet.rows.some(
    r =>
      r.row <= 10 &&
      Object.values(r.cells).some(c => textOf(c) === 'Shares Issued'),
  )

const isPlanSheet = (sheet: Sheet) =>
  sheet.rows.some(
    r =>
      r.row <= 10 &&
      Object.values(r.cells).some(c => textOf(c) === 'Grant Type'),
  )

const nonEmpty = <T>(items: T[], context: string): [T, ...T[]] => {
  if (!items.length) throw new EngineError(`${context}: none`)
  return items as [T, ...T[]]
}

const SOURCE = /^(Repurchased|Transferred) from (\S+)$/

/** The company name and as-of date in the Ownership report's heading. */
function report(capTable: Workbook): { legalName: string; asOf: IsoDate } {
  const ownership = sheetNamed(capTable, 'Ownership')
  const legalName = textOf(cellAt(ownership, 'A1'))
  if (!legalName) throw new EngineError('Ownership A1: no company name')
  const asOf = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(
    textOf(cellAt(ownership, 'I2')) ?? '',
  )
  if (textOf(cellAt(ownership, 'H2')) !== 'As of Date:' || !asOf) {
    throw new EngineError('Ownership I2: no as-of date')
  }
  return {
    legalName,
    asOf: `${asOf[3]}-${asOf[1]!.padStart(2, '0')}-${asOf[2]!.padStart(2, '0')}`,
  }
}

export interface PulleySurvey {
  legalName: string
  asOf: IsoDate
  /** The names `PulleySettings` must cover, in workbook order. */
  stockClasses: string[]
  stockPlans: string[]
  schedules: string[]
}

/** What a cap table workbook holds that the operator must describe before it can import. */
export function surveyPulley(capTable: Workbook): PulleySurvey {
  const stockSheets = capTable.sheets.filter(isStockSheet)
  const planSheets = capTable.sheets.filter(isPlanSheet)
  const lines = [
    ...stockSheets.flatMap(s => table(s, 'Certificate ID')),
    ...planSheets.flatMap(s =>
      table(s, 'Certificate ID').filter(
        l => l.text('Grant Type') !== undefined,
      ),
    ),
  ]
  return {
    ...report(capTable),
    stockClasses: stockSheets.map(s => s.name.replace(/^[A-Za-z0-9]+-/, '')),
    stockPlans: planSheets.map(s => s.name),
    schedules: [
      ...new Set(lines.flatMap(l => l.text('Vesting Schedule') ?? [])),
    ],
  }
}

export function importPulley(
  capTable: Workbook,
  stakeholderBook: Workbook,
  settings: PulleySettings,
): PulleyImport {
  const { corrections = [], currency } = settings
  const money = (amount: Numeric): Monetary => ({ amount, currency })
  const adjustments: string[] = []

  const { legalName, asOf } = report(capTable)

  // Stakeholders, in the order of the stakeholder export.
  const stakeholders: Stakeholder[] = []
  const stakeholderIds = new Map<string, string>()
  for (const line of table(
    sheetNamed(stakeholderBook, 'Stakeholders'),
    'Name',
    corrections,
  )) {
    const type = line.requireChoice('Type', STAKEHOLDER_TYPES)
    const relationship = line.text('Relationship', RELATIONSHIP_INPUT)
    if (relationship && !Object.hasOwn(RELATIONSHIPS, relationship)) {
      throw line.error(
        'Relationship',
        `: "${relationship}" is not a relationship OCF knows`,
        RELATIONSHIP_INPUT,
      )
    }
    const id = `sh-${stakeholders.length + 1}`
    const email = line.text('Email')
    const taxId = line.text('SSN')
    const country = line.text('Country')
    if (taxId && !country) {
      throw line.error('Country', ' is empty, and the SSN needs one')
    }
    stakeholders.push({
      id,
      object_type: 'STAKEHOLDER',
      name: { legal_name: line.key },
      stakeholder_type: type === 'Individual' ? 'INDIVIDUAL' : 'INSTITUTION',
      ...(relationship && {
        current_relationship: RELATIONSHIPS[relationship],
      }),
      ...(line.text('External ID') && {
        issuer_assigned_id: line.text('External ID'),
      }),
      ...(email && {
        contact_info: {
          emails: [{ email_type: 'OTHER', email_address: email }],
        },
      }),
      ...(taxId && { tax_ids: [{ tax_id: taxId, country: country! }] }),
    })
    stakeholderIds.set(line.key, id)
  }
  const stakeholderInput = {
    type: 'choice',
    options: [...stakeholderIds.keys()],
  } as const
  const stakeholderOf = (line: Line, column: string) => {
    const name = line.requireText(column, stakeholderInput)
    const id = stakeholderIds.get(name)
    if (!id)
      throw line.error(
        column,
        `: "${name}" is not in the stakeholder export`,
        stakeholderInput,
      )
    return id
  }

  // Stock classes: one stock sheet per class, sized and typed by the Summary.
  const summary = readSummary(sheetNamed(capTable, 'Summary'))
  const stockSheets = capTable.sheets.filter(isStockSheet)
  const stockClasses: StockClass[] = []
  const classIds = new Map<string, string>()
  for (const sheet of stockSheets) {
    const match = /^([A-Za-z0-9]+)-(.+)$/.exec(sheet.name)
    if (!match)
      throw new EngineError(`${sheet.name}: not a "<prefix>-<class>" sheet`)
    const [, prefix, name] = match as unknown as [string, string, string]
    const sized = summary.classes.get(name)
    if (!sized) throw new EngineError(`Summary: no row for class ${name}`)
    const extra = settings.stockClasses[name]
    if (!extra)
      throw new EngineError(`settings: no seniority or votes for class ${name}`)
    const id = `cls-${slug(prefix)}`
    stockClasses.push({
      id,
      object_type: 'STOCK_CLASS',
      name,
      class_type: sized.type,
      default_id_prefix: `${prefix}-`,
      initial_shares_authorized: sized.authorized,
      seniority: extra.seniority,
      votes_per_share: extra.votes_per_share,
    })
    classIds.set(name, id)
  }
  const classOf = (line: Line, name: string) => {
    const id = classIds.get(name)
    if (!id)
      throw new EngineError(`${line.sheet} ${line.key}: no class "${name}"`)
    return id
  }

  // Plans, reserved by their own sheet's summary.
  const planSheets = capTable.sheets.filter(isPlanSheet)
  const stockPlans: StockPlan[] = []
  const planIds = new Map<string, string>()
  const planLines = new Map<string, Line[]>()
  for (const sheet of planSheets) {
    const extra = settings.stockPlans[sheet.name]
    if (!extra)
      throw new EngineError(
        `settings: no cancellation behavior for ${sheet.name}`,
      )
    const reserved = planSummary(sheet).get('Authorized Shares')
    if (reserved === undefined) {
      throw new EngineError(
        `${sheet.name}: no "Authorized Shares" in the plan summary`,
      )
    }
    const lines = table(sheet, 'Certificate ID', corrections).filter(
      line => line.text('Grant Type') !== undefined,
    )
    const classNames = new Set(
      lines.map(l => l.requireText('Share Class Name')),
    )
    const id = `plan-${slug(sheet.name)}`
    stockPlans.push({
      id,
      object_type: 'STOCK_PLAN',
      plan_name: sheet.name,
      initial_shares_reserved: reserved,
      default_cancellation_behavior: extra.default_cancellation_behavior,
      stock_class_ids: nonEmpty(
        [...classNames].map(name => classOf(lines[0]!, name)),
        `${sheet.name}: share classes`,
      ),
    })
    planIds.set(sheet.name, id)
    planLines.set(sheet.name, lines)
  }
  const planOf = (line: Line, name: string) => {
    const id = planIds.get(name)
    if (!id)
      throw new EngineError(`${line.sheet} ${line.key}: no plan "${name}"`)
    return id
  }

  // Vesting: a schedule name resolves to terms, explicit dates, or nothing (vested on issuance).
  const terms = new Map<string, VestingTerms>()
  const missing = new Set<string>()
  const vestingOf = (line: Line) => {
    const name = line.requireText('Vesting Schedule')
    const schedule = settings.schedules[name]
    if (!schedule) {
      missing.add(name)
      return {}
    }
    if (schedule.type === 'immediate') return {}
    if (schedule.type === 'dated') {
      return { issuance: { vestings: schedule.vestings } }
    }
    let found = terms.get(name)
    if (!found) {
      found = monthlyVestingTerms(`vt-${slug(name)}`, name, schedule)
      terms.set(name, found)
    }
    return {
      issuance: { vesting_terms_id: found.id },
      start: line.requireDate('Vesting Start Date'),
    }
  }

  const exemptions = (line: Line, column: string): SecurityExemption[] => {
    const federal = line.text(column)
    return federal ? [{ description: federal, jurisdiction: 'US' }] : []
  }

  const issuances: Transaction[] = []
  const events: { tx: Transaction; consumes: string }[] = []
  /** Certificate → the date of the transaction that produced it. */
  const producedOn = new Map<string, { date: IsoDate; by: string }>()

  // Stock certificates.
  const stockLines = new Map<string, Line & { classId: string }>()
  for (const sheet of stockSheets) {
    const name = /^[A-Za-z0-9]+-(.+)$/.exec(sheet.name)![1]!
    for (const line of table(sheet, 'Certificate ID', corrections)) {
      if (stockLines.has(line.key))
        throw new EngineError(`certificate ${line.key} appears twice`)
      stockLines.set(
        line.key,
        Object.assign(line, { classId: classOf(line, name) }),
      )
    }
  }
  const rsas = new Set(
    [...planLines.values()]
      .flat()
      .filter(l => l.text('Grant Type') === 'RSA')
      .map(l => l.key),
  )
  for (const key of rsas) {
    if (!stockLines.has(key))
      throw new EngineError(`RSA ${key} has no stock certificate`)
  }

  for (const line of stockLines.values()) {
    const sec = securityId(line.key)
    const issued = line.amount('Shares Issued')
    const repurchased = line.amount('Shares Repurchased')
    const transferred = line.amount('Shares Transferred')
    const cancelled = line.amount('Shares Cancelled')
    if (!dec(repurchased).isZero() && !dec(transferred).isZero()) {
      throw new EngineError(
        `${line.sheet} ${line.key}: both repurchased and transferred`,
      )
    }
    const derived = (kind: 'Repurchased' | 'Transferred') =>
      [...stockLines.values()].filter(other => {
        const source = SOURCE.exec(other.text('Source') ?? '')
        return source?.[1] === kind && source[2] === line.key
      })

    if (!dec(repurchased).isZero()) {
      const date = line.requireDate('Repurchase Date')
      const balances = derived('Repurchased')
      if (balances.length > 1) {
        throw new EngineError(
          `${line.sheet} ${line.key}: more than one certificate repurchased from it`,
        )
      }
      const paid = line.amount('Amount Paid for Repurchase')
      const price = dec(paid).div(repurchased)
      if (!price.mul(repurchased).eq(paid) || price.decimalPlaces() > 10) {
        throw line.error(
          'Amount Paid for Repurchase',
          `: ${paid} for ${repurchased} shares is not an exact price per share`,
        )
      }
      const balance = balances[0]
      if (balance)
        producedOn.set(balance.key, { date, by: `${line.key}'s repurchase` })
      events.push({
        consumes: line.key,
        tx: {
          id: `tx-${slug(line.key)}-repurchase`,
          object_type: 'TX_STOCK_REPURCHASE',
          security_id: sec,
          date,
          quantity: repurchased,
          price: money(numeric(price)),
          consideration_text: `${paid} ${currency} in total`,
          ...(balance && { balance_security_id: securityId(balance.key) }),
        },
      })
    } else if (!dec(transferred).isZero()) {
      const date =
        line.date('Transfer Date') ?? line.requireDate('Cancellation Date')
      const targets = line
        .requireText('Transferred To')
        .split(',')
        .map(t => t.trim())
      const sources = derived('Transferred').map(l => l.key)
      if (
        targets.length !== sources.length ||
        targets.some(t => !sources.includes(t))
      ) {
        throw line.error(
          'Transferred To',
          `: ${targets.join(', ')} are not the certificates transferred from it (${sources.join(', ')})`,
        )
      }
      const owner = stakeholderOf(line, 'Stakeholder Name')
      const balances = targets.filter(
        t => stakeholderOf(stockLines.get(t)!, 'Stakeholder Name') === owner,
      )
      if (balances.length > 1) {
        throw new EngineError(
          `${line.sheet} ${line.key}: more than one transferred certificate stays with the holder`,
        )
      }
      const resulting = targets.filter(t => !balances.includes(t))
      for (const t of targets)
        producedOn.set(t, { date, by: `${line.key}'s transfer` })
      const moved = resulting.reduce(
        (total, t) => total.plus(stockLines.get(t)!.amount('Shares Issued')),
        dec(0),
      )
      const paid = resulting
        .map(
          t =>
            [t, stockLines.get(t)!.amount('Amount Paid for Transfer')] as const,
        )
        .filter(([, amount]) => !dec(amount).isZero())
      events.push({
        consumes: line.key,
        tx: {
          id: `tx-${slug(line.key)}-transfer`,
          object_type: 'TX_STOCK_TRANSFER',
          security_id: sec,
          date,
          quantity: numeric(moved),
          resulting_security_ids: nonEmpty(
            resulting.map(securityId),
            `${line.sheet} ${line.key}: transferred to another holder`,
          ),
          ...(balances[0] && { balance_security_id: securityId(balances[0]) }),
          ...(paid.length && {
            consideration_text: paid
              .map(([t, amount]) => `${t}: ${amount} ${currency}`)
              .join('; '),
          }),
        },
      })
    } else if (!dec(cancelled).isZero()) {
      events.push({
        consumes: line.key,
        tx: {
          id: `tx-${slug(line.key)}-cancellation`,
          object_type: 'TX_STOCK_CANCELLATION',
          security_id: sec,
          date: line.requireDate('Cancellation Date'),
          quantity: cancelled,
          reason_text: line.text('Cancellation Reason') ?? 'Cancelled',
        },
      })
    }
    if (dec(issued).isZero())
      throw new EngineError(`${line.sheet} ${line.key}: no shares issued`)
  }

  // SAFEs, and the stock each converted into.
  const convertibles = table(
    sheetNamed(capTable, 'Convertibles'),
    'Convertible ID',
    corrections,
  )
  for (const line of convertibles) {
    if (!/^SAFE-/.test(line.key)) {
      throw new EngineError(
        `Convertibles ${line.key}: only SAFEs are supported`,
      )
    }
    const sec = securityId(line.key)
    const principal = line.amount('Principal Issued')
    const timing = line.requireChoice('Conversion Type', CONVERSION_TYPES)
    const cap = line.number('Valuation Cap')
    const discount = line.number('Conversion Discount')
    const issuance: ConvertibleIssuance = {
      id: `tx-${slug(line.key)}-issuance`,
      object_type: 'TX_CONVERTIBLE_ISSUANCE',
      security_id: sec,
      custom_id: line.key,
      date: line.requireDate('Grant Date'),
      stakeholder_id: stakeholderOf(line, 'Stakeholder'),
      convertible_type: 'SAFE',
      investment_amount: money(principal),
      seniority: settings.convertibleSeniority,
      security_law_exemptions: exemptions(line, 'Federal Exemption'),
      conversion_triggers: [
        {
          type: 'AUTOMATIC_ON_CONDITION',
          trigger_id: `${sec}-financing`,
          nickname: 'Equity financing',
          trigger_condition: 'An equity financing, as defined in the SAFE.',
          conversion_right: {
            type: 'CONVERTIBLE_CONVERSION_RIGHT',
            conversion_mechanism: {
              type: 'SAFE_CONVERSION',
              conversion_timing:
                timing === 'Post-Money' ? 'POST_MONEY' : 'PRE_MONEY',
              conversion_mfn: line.text('MFN') === 'Yes',
              ...(cap &&
                !dec(cap).isZero() && { conversion_valuation_cap: money(cap) }),
              ...(discount &&
                !dec(discount).isZero() && { conversion_discount: discount }),
            },
            converts_to_future_round: true,
          },
        },
      ],
    }
    issuances.push(issuance)
    const convertedTo = line.text('Converted To')
    if (!convertedTo) continue
    const date = line.requireDate('Converted Date')
    const targets = convertedTo.split(',').map(t => t.trim())
    for (const t of targets) {
      const target = stockLines.get(t)
      if (!target)
        throw new EngineError(`Convertibles ${line.key}: no certificate ${t}`)
      if (target.text('Converted From') !== line.key) {
        throw new EngineError(
          `${target.sheet} ${t}: Converted From does not name ${line.key}`,
        )
      }
      producedOn.set(t, { date, by: `${line.key}'s conversion` })
    }
    events.push({
      consumes: line.key,
      tx: {
        id: `tx-${slug(line.key)}-conversion`,
        object_type: 'TX_CONVERTIBLE_CONVERSION',
        security_id: sec,
        date,
        trigger_id: `${sec}-financing`,
        reason_text: `Converted into ${targets.join(', ')}.`,
        quantity_converted: principal,
        resulting_security_ids: nonEmpty(
          targets.map(securityId),
          `Convertibles ${line.key}: converted into`,
        ),
      },
    })
  }

  // Stock issuances, dated by the transaction that produced them where one did.
  const starts: Transaction[] = []
  for (const line of stockLines.values()) {
    const sec = securityId(line.key)
    const quantity = line.amount('Shares Issued')
    const recorded = line.requireDate('Issue Date')
    const produced = producedOn.get(line.key)
    const date = produced?.date ?? recorded
    if (produced && produced.date !== recorded) {
      adjustments.push(
        `${line.key}: issued ${produced.date}, the date of ${produced.by} (Pulley records ${recorded})`,
      )
    }
    if (!produced && line.text('Source')) {
      throw new EngineError(
        `${line.sheet} ${line.key}: Source "${line.text('Source')}" names no transaction`,
      )
    }
    const plan = line.text('Equity Plan Name')
    const vesting = vestingOf(line)
    const issuance: StockIssuance = {
      id: `tx-${slug(line.key)}-issuance`,
      object_type: 'TX_STOCK_ISSUANCE',
      security_id: sec,
      custom_id: line.key,
      date,
      stakeholder_id: stakeholderOf(line, 'Stakeholder Name'),
      stock_class_id: line.classId,
      quantity,
      share_price: money(line.amount('Price Per Share')),
      security_law_exemptions: exemptions(line, 'Federal Exemption'),
      stock_legend_ids: [],
      ...(plan && { stock_plan_id: planOf(line, plan) }),
      ...(rsas.has(line.key) && { issuance_type: 'RSA' as const }),
      ...(line.date('Board Approval Date') && {
        board_approval_date: line.date('Board Approval Date'),
      }),
      ...vesting.issuance,
    }
    issuances.push(issuance)
    if (vesting.start) {
      starts.push({
        id: `tx-${slug(line.key)}-vesting-start`,
        object_type: 'TX_VESTING_START',
        security_id: sec,
        date: vesting.start,
        vesting_condition_id: 'start',
      })
    }
  }

  // Options.
  const optionLines: Line[] = []
  for (const [planName, lines] of planLines) {
    for (const line of lines) {
      const grant = line.requireText('Grant Type')
      if (grant === 'RSA') continue
      if (grant !== 'ISO' && grant !== 'NSO' && grant !== 'INTL') {
        throw new EngineError(
          `${line.sheet} ${line.key}: unsupported grant type ${grant}`,
        )
      }
      if (!dec(line.amount('Exercised/Settled')).isZero()) {
        throw new EngineError(
          `${line.sheet} ${line.key}: exercises are not supported yet`,
        )
      }
      optionLines.push(line)
      const sec = securityId(line.key)
      const quantity = line.amount('Granted')
      const vesting = vestingOf(line)
      const issuance: EquityCompensationIssuance = {
        id: `tx-${slug(line.key)}-issuance`,
        object_type: 'TX_EQUITY_COMPENSATION_ISSUANCE',
        security_id: sec,
        custom_id: line.key,
        date: line.requireDate('Grant Date'),
        stakeholder_id: stakeholderOf(line, 'Stakeholder Name'),
        stock_plan_id: planOf(line, line.requireText('Equity Plan')),
        stock_class_id: classOf(line, line.requireText('Share Class Name')),
        ...(grant === 'ISO'
          ? {
              compensation_type: 'OPTION_ISO' as const,
              option_grant_type: grant,
            }
          : grant === 'NSO'
            ? {
                compensation_type: 'OPTION_NSO' as const,
                option_grant_type: grant,
              }
            : {
                compensation_type: 'OPTION' as const,
                option_grant_type: grant,
              }),
        quantity,
        exercise_price: money(line.amount('Exercise Price')),
        expiration_date: line.date('Expiration Date') ?? null,
        termination_exercise_windows: [],
        security_law_exemptions: exemptions(line, 'Federal Exemption'),
        ...(line.date('Board Approval Date') && {
          board_approval_date: line.date('Board Approval Date'),
        }),
        ...vesting.issuance,
      }
      if (
        planOf(line, line.requireText('Equity Plan')) !== planIds.get(planName)
      ) {
        throw new EngineError(
          `${line.sheet} ${line.key}: listed under another plan's sheet`,
        )
      }
      issuances.push(issuance)
      if (vesting.start) {
        starts.push({
          id: `tx-${slug(line.key)}-vesting-start`,
          object_type: 'TX_VESTING_START',
          security_id: sec,
          date: vesting.start,
          vesting_condition_id: 'start',
        })
      }
      const cancelled = line.amount('Amount Cancelled')
      if (!dec(cancelled).isZero()) {
        events.push({
          consumes: line.key,
          tx: {
            id: `tx-${slug(line.key)}-cancellation`,
            object_type: 'TX_EQUITY_COMPENSATION_CANCELLATION',
            security_id: sec,
            date: line.requireDate('Date of Cancellation'),
            quantity: cancelled,
            reason_text: line.text('Cancellation Reason') ?? 'Cancelled',
          },
        })
      }
    }
  }

  if (missing.size) {
    throw new EngineError(
      `define these vesting schedules: ${[...missing].map(n => `"${n}"`).join(', ')}`,
    )
  }

  // A certificate's own transaction follows the one that produced it.
  const depth = (key: string): number => {
    const produced = producedOn.get(key)
    if (!produced) return 0
    const parent = produced.by.replace(/'s \w+$/, '')
    return 1 + depth(parent)
  }
  events.sort((a, b) => depth(a.consumes) - depth(b.consumes))

  const pkg: Package = {
    issuer: {
      id: 'issuer',
      object_type: 'ISSUER',
      legal_name: legalName,
      ...settings.issuer,
    },
    stakeholders,
    stockClasses,
    stockPlans,
    vestingTerms: [...terms.values()],
    valuations: [],
    stockLegendTemplates: [],
    financings: [],
    documents: [],
    transactions: [...issuances, ...starts, ...events.map(e => e.tx)],
  }
  const withReturns = returnToPool(pkg, asOf)

  return {
    package: withReturns,
    asOf,
    adjustments,
    checks: reconcile(withReturns, asOf, {
      capTable,
      summary,
      stockLines: [...stockLines.values()],
      optionLines,
      convertibles,
      planSheets,
      stakeholderIds,
      classIds,
      planIds,
      corrections,
    }),
  }
}
