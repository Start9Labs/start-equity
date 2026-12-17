import { isIsoDate } from './dates.ts'
import { dec, Decimal, isUnsignedDecimal, sum, ZERO } from './decimal.ts'
import { classAuthorization, poolAdjustment } from './events.ts'
import { nextCustomId } from './issue.ts'
import { formatMoney } from './money.ts'
import {
  planIncludesClassOn,
  ratioConversionRight,
  snapshot,
  validateFinancingShares,
} from './ledger.ts'
import type {
  Financing,
  IsoDate,
  Stakeholder,
  StakeholderType,
  StockClass,
  StockIssuance,
  Transaction,
} from './ocf/index.ts'
import { EngineError, withTransactions, type Package } from './package.ts'
import {
  convertibleConversion,
  newCertificateId,
  type NewId,
  wholeShares,
} from './record.ts'
import { proForma, type RoundModel } from './round.ts'

/** A class the closing creates: the round's own, or a shadow series for one conversion price. */
export interface ClosingClass {
  key: string
  name: string
  prefix: string
  /** Original issue price per share. */
  price: string
  authorized: string
}

/** One issuance at the closing, a purchase or a convertible's conversion, as the documents state it. */
export interface ClosingIssue {
  /** The convertible it converts; absent for a purchase. */
  securityId?: string
  triggerId?: string
  stakeholderId?: string
  /** A new stakeholder's legal name. */
  name?: string
  stakeholderType?: StakeholderType
  classKey: string
  shares: string
  price: string
  customId: string
}

export interface ClosingInput {
  financingName: string
  date: string
  boardApproval: string
  stockholderApproval: string
  currency: string
  /** The class every new class converts into, one for one. */
  convertsTo: string
  seniority: string
  liquidationMultiple: string
  classes: ClosingClass[]
  issues: ClosingIssue[]
  pool: { planId: string; increase: string } | null
  /** New authorized shares for the class the round converts into, when they change. */
  convertsToAuthorized: string
}

export interface Closing {
  package: Package
  transactions: Transaction[]
  financing: Financing
  stakeholders: Stakeholder[]
  stockClasses: StockClass[]
}

const STAKEHOLDER_TYPES: readonly StakeholderType[] = [
  'INDIVIDUAL',
  'INSTITUTION',
]

const text = (value: string, label: string) => {
  const trimmed = value.trim()
  if (!trimmed) throw new EngineError(`${label} is required`)
  return trimmed
}

const dateField = (value: string, label: string): IsoDate => {
  if (!isIsoDate(value)) throw new EngineError(`Enter ${label}`)
  return value
}

const number = (value: string, label: string): Decimal => {
  if (!isUnsignedDecimal(value.trim())) {
    throw new EngineError(`${label} must be a number`)
  }
  return dec(value.trim())
}

const whole = (value: string, label: string) => wholeShares(value.trim(), label)

const money = (amount: Decimal, currency: string) => ({
  amount: amount.toFixed(),
  currency,
})

/** The class prefix: P, then the initials of the name's distinguishing words. */
function prefixFor(name: string) {
  const initials = name
    .split(/\s+/)
    .filter(w => !/^(series|preferred|stock|class)$/i.test(w))
    .map(w => w[0]!.toUpperCase())
    .join('')
  return `P${initials || 'R'}`
}

/** The closing a pro forma proposes: its classes, purchases and conversions, ready to edit. */
export function closingDraft(
  pkg: Package,
  model: RoundModel,
  financingName: string,
): ClosingInput {
  if (model.convertibles.some(row => !row.securityId && row.include)) {
    throw new EngineError(
      'Remove the convertibles the pro forma adds before closing it; only recorded ones convert',
    )
  }
  const result = proForma(pkg, model)
  if (result.purchases.some(p => p.unallocated)) {
    throw new EngineError(
      'Assign all new money to named investors before closing',
    )
  }
  const name = financingName.trim()
  const base = prefixFor(name)
  const roundKey = 'round'
  const prices = [
    ...new Set(
      result.conversions
        .filter(c => !c.price.eq(result.price))
        .map(c => c.price.toFixed()),
    ),
  ].sort((a, b) => dec(a).comparedTo(dec(b)))
  const classes: ClosingClass[] = [
    {
      key: roundKey,
      name: `${name} Preferred Stock`,
      prefix: `${base}-`,
      price: result.price.toFixed(),
      authorized: '',
    },
    ...prices.map((price, i) => ({
      key: price,
      name: `${name}-${i + 1} Preferred Stock`,
      prefix: `${base}${i + 1}-`,
      price,
      authorized: '',
    })),
  ]
  const reserved = new Set<string>()
  const customId = (cls: ClosingClass) => {
    const id = nextCustomId(pkg, cls.prefix, reserved)
    reserved.add(id)
    return id
  }
  const classFor = (price: Decimal) =>
    classes.find(c => c.key === price.toFixed()) ?? classes[0]!
  const issues: ClosingIssue[] = [
    ...result.purchases.map(p => ({
      ...(p.stakeholderId
        ? { stakeholderId: p.stakeholderId }
        : { name: p.name, stakeholderType: 'INSTITUTION' as const }),
      classKey: roundKey,
      shares: p.shares.toFixed(),
      price: result.price.toFixed(),
      customId: customId(classes[0]!),
    })),
    ...result.conversions.map(c => {
      const cls = classFor(c.price)
      return {
        securityId: c.securityId,
        triggerId: c.triggerId,
        stakeholderId: c.stakeholderId,
        classKey: cls.key,
        shares: c.shares.toFixed(),
        price: c.price.toFixed(),
        customId: customId(cls),
      }
    }),
  ]
  for (const cls of classes) {
    cls.authorized = sum(
      issues.filter(i => i.classKey === cls.key).map(i => dec(i.shares)),
    ).toFixed()
  }
  const common = pkg.stockClasses.find(c => c.class_type === 'COMMON')
  const plan = model.pool?.planId
  return {
    financingName: name,
    date: result.date,
    boardApproval: result.date,
    stockholderApproval: result.date,
    currency: result.currency,
    convertsTo: common?.id ?? '',
    seniority: Decimal.max(ZERO, ...pkg.stockClasses.map(c => dec(c.seniority)))
      .floor()
      .plus(1)
      .toFixed(),
    liquidationMultiple: '1',
    classes: classes.filter(
      c => c.key === roundKey || issues.some(i => i.classKey === c.key),
    ),
    issues,
    pool:
      plan && result.poolIncrease.gt(0)
        ? { planId: plan, increase: result.poolIncrease.toFixed() }
        : null,
    convertsToAuthorized: '',
  }
}

/** The target's dated authorization and coverage for stock conversions and its unissued plan reserves. */
export function convertsToAuthorization(pkg: Package, input: ClosingInput) {
  const { date, convertsTo, pool } = input
  if (!isIsoDate(date)) return undefined
  const state = snapshot(pkg, date)
  const target = state.stockClasses.get(convertsTo)
  if (!target) return undefined
  const { authorized } = target
  const allocations = input.issues.map(i => i.shares.trim())
  const increase = pool?.increase.trim() ?? '0'
  if (![...allocations, increase].every(isUnsignedDecimal)) {
    return { authorized, needed: undefined }
  }
  const converting = sum(
    pkg.stockClasses.map(cls =>
      ratioConversionRight(cls)?.converts_to_stock_class_id === convertsTo
        ? (state.stockClasses.get(cls.id)?.asConverted ?? ZERO)
        : ZERO,
    ),
  )
  const reserves = sum(
    pkg.stockPlans
      .filter(plan => planIncludesClassOn(plan, convertsTo, date))
      .map(plan => {
        const balance = state.stockPlans.get(plan.id)!
        const after = balance.available.plus(
          plan.id === pool?.planId ? increase : '0',
        )
        return balance.awards.plus(Decimal.max(ZERO, after))
      }),
  )
  const needed = target.outstanding
    .plus(converting)
    .plus(reserves)
    .plus(sum(allocations.map(value => dec(value))))
    .ceil()
  return { authorized, needed }
}

function closingStock(
  pkg: Package,
  date: IsoDate,
  financing: string,
  newId: NewId,
) {
  const reserved = new Set<string>()
  const known = new Set(pkg.stakeholders.map(s => s.id))
  const newInvestors = new Map<string, Stakeholder>()
  const certificate = (issue: ClosingIssue) => {
    const customId = newCertificateId(pkg, issue.customId, reserved)
    reserved.add(customId)
    return {
      customId,
      shares: whole(issue.shares, `${customId}'s shares`),
      price: number(issue.price, `${customId}'s price`),
    }
  }
  const holderFor = (issue: ClosingIssue) => {
    if (issue.stakeholderId) {
      if (!known.has(issue.stakeholderId)) {
        throw new EngineError(`No stakeholder ${issue.stakeholderId}`)
      }
      return issue.stakeholderId
    }
    const legal_name = text(issue.name ?? '', "Each new investor's name")
    const type = issue.stakeholderType
    if (!type || !STAKEHOLDER_TYPES.includes(type)) {
      throw new EngineError(
        `Choose whether ${legal_name} is a person or an institution`,
      )
    }
    const existing = newInvestors.get(legal_name)
    if (existing) {
      if (existing.stakeholder_type !== type) {
        throw new EngineError(`${legal_name} has conflicting investor types`)
      }
      return existing.id
    }
    const id = newId()
    newInvestors.set(legal_name, {
      id,
      object_type: 'STAKEHOLDER',
      name: { legal_name },
      stakeholder_type: type,
      current_relationship: 'INVESTOR',
    })
    return id
  }
  const purchase = (
    issue: ClosingIssue,
    stockClassId: string,
    currency: string,
  ): StockIssuance => {
    const { customId, shares, price } = certificate(issue)
    const holder = holderFor(issue)
    return {
      id: newId(),
      object_type: 'TX_STOCK_ISSUANCE',
      security_id: newId(),
      custom_id: customId,
      date,
      stakeholder_id: holder,
      stock_class_id: stockClassId,
      quantity: shares.toFixed(),
      share_price: money(price, currency),
      consideration_text: `${formatMoney(money(price.mul(shares), currency))} in the ${financing}`,
      security_law_exemptions: [],
      stock_legend_ids: [],
    }
  }
  return { certificate, purchase, newInvestors }
}

/**
 * Records edited closing terms without changing the saved model's issuance sources or plan.
 * Supply the draft from the observed model and cap table version.
 */
export function closeRound(
  pkg: Package,
  draft: ClosingInput,
  input: ClosingInput,
  newId: NewId,
): Closing {
  if (
    input.pool?.planId !== draft.pool?.planId ||
    input.issues.length !== draft.issues.length ||
    input.issues.some((issue, index) => {
      const source = draft.issues[index]!
      return (
        issue.securityId !== source.securityId ||
        issue.triggerId !== source.triggerId ||
        issue.stakeholderId !== source.stakeholderId
      )
    })
  ) {
    throw new EngineError(
      'The closing must keep the pro forma’s investors, conversion sources and plan',
    )
  }
  const financingName = text(input.financingName, 'The financing name')
  const date = dateField(input.date, 'the closing date')
  const board = dateField(input.boardApproval, 'the board approval date')
  const stockholders = dateField(
    input.stockholderApproval,
    'the stockholder approval date',
  )
  if (board > date || stockholders > date) {
    throw new EngineError('Approvals come on or before the closing date')
  }
  if (!/^[A-Z]{3}$/.test(input.currency)) {
    throw new EngineError('Enter a three-letter currency code')
  }
  const before = snapshot(pkg, date)
  if (!before.stockClasses.has(input.convertsTo)) {
    throw new EngineError(
      'Choose a conversion target in effect on the closing date',
    )
  }
  const seniority = whole(input.seniority, 'Seniority')
  const multiple = number(
    input.liquidationMultiple,
    'The liquidation preference',
  )
  if (!input.classes.length) throw new EngineError('Add the round’s class')
  if (!input.issues.length) throw new EngineError('The closing issues nothing')
  const keys = new Set(input.classes.map(c => c.key))
  if (keys.size !== input.classes.length) {
    throw new EngineError('Each class needs its own key')
  }

  const names = new Set(pkg.stockClasses.map(c => c.name))
  const prefixes = new Set(pkg.stockClasses.map(c => c.default_id_prefix))
  const classIds = new Map<string, string>()
  const stockClasses: StockClass[] = input.classes.map(cls => {
    const name = text(cls.name, 'Each class name')
    if (names.has(name))
      throw new EngineError(`A class is already named ${name}`)
    names.add(name)
    const prefix = text(cls.prefix, `${name}'s prefix`)
    if (prefixes.has(prefix)) {
      throw new EngineError(`Another class already uses the prefix ${prefix}`)
    }
    prefixes.add(prefix)
    const price = number(cls.price, `${name}'s price`)
    if (price.isZero())
      throw new EngineError(`${name}'s price must be positive`)
    const id = newId()
    classIds.set(cls.key, id)
    return {
      id,
      object_type: 'STOCK_CLASS',
      name,
      class_type: 'PREFERRED',
      default_id_prefix: prefix,
      initial_shares_authorized: whole(
        cls.authorized,
        `${name}'s authorized shares`,
      ).toFixed(),
      board_approval_date: board,
      stockholder_approval_date: stockholders,
      votes_per_share: '1',
      price_per_share: money(price, input.currency),
      seniority: seniority.toFixed(),
      liquidation_preference_multiple: multiple.toFixed(),
      conversion_rights: [
        {
          type: 'STOCK_CLASS_CONVERSION_RIGHT',
          conversion_mechanism: {
            type: 'RATIO_CONVERSION',
            conversion_price: money(price, input.currency),
            ratio: { numerator: '1', denominator: '1' },
            rounding_type: 'NORMAL',
          },
          converts_to_stock_class_id: input.convertsTo,
        },
      ],
    }
  })

  const withClasses: Package = {
    ...pkg,
    stockClasses: [...pkg.stockClasses, ...stockClasses],
  }
  const { certificate, purchase, newInvestors } = closingStock(
    pkg,
    date,
    financingName,
    newId,
  )
  const transactions = input.issues.flatMap((issue): Transaction[] => {
    const classId = classIds.get(issue.classKey)
    if (!classId) throw new EngineError('Choose a class for each issuance')
    if (!issue.securityId) {
      return [
        {
          ...purchase(issue, classId, input.currency),
          board_approval_date: board,
          stockholder_approval_date: stockholders,
        },
      ]
    }
    const { customId, shares, price } = certificate(issue)
    if (!issue.triggerId) {
      throw new EngineError(
        `${customId}'s convertible has no single financing trigger to convert under`,
      )
    }
    const converted = convertibleConversion(
      withClasses,
      issue.securityId,
      {
        date,
        triggerId: issue.triggerId,
        stockClassId: classId,
        shares: shares.toFixed(),
        price: price.toFixed(),
        customId,
        reason: `Converted in the ${financingName}`,
      },
      newId,
    )
    if (converted[0].share_price.currency !== input.currency) {
      throw new EngineError(
        `${customId}'s convertible is not in ${input.currency}`,
      )
    }
    return converted
  })
  const issuanceIds = transactions.flatMap(tx =>
    tx.object_type === 'TX_STOCK_ISSUANCE' ? [tx.id] : [],
  )
  const stakeholders = [...newInvestors.values()]
  let next = withTransactions(
    { ...withClasses, stakeholders: [...pkg.stakeholders, ...stakeholders] },
    transactions,
  )
  validateFinancingShares(next, date, transactions)
  const append = (tx: Transaction) => {
    transactions.push(tx)
    next = withTransactions(next, [tx])
  }

  if (input.pool) {
    const increase = whole(input.pool.increase, 'The pool increase')
    const plan = before.stockPlans.get(input.pool.planId)
    if (!plan)
      throw new EngineError('Choose a plan in effect on the closing date')
    append(
      poolAdjustment(
        next,
        input.pool.planId,
        {
          date,
          shares: plan.reserved.plus(increase).toFixed(),
          boardApproval: board,
          stockholderApproval: stockholders,
        },
        newId,
      ),
    )
  }
  if (input.convertsToAuthorized.trim()) {
    append(
      classAuthorization(
        next,
        input.convertsTo,
        {
          date,
          shares: input.convertsToAuthorized.trim(),
          boardApproval: board,
          stockholderApproval: stockholders,
        },
        newId,
      ),
    )
  }

  const [first, ...rest] = issuanceIds
  const financing: Financing = {
    id: newId(),
    object_type: 'FINANCING',
    name: financingName,
    date,
    issuance_ids: [first!, ...rest],
  }
  return {
    package: { ...next, financings: [...next.financings, financing] },
    transactions,
    financing,
    stakeholders,
    stockClasses,
  }
}

export interface LaterClosingInput {
  date: string
  issues: ClosingIssue[]
}

/** The classes of a financing, by key, that a later closing can issue into. */
export function financingClasses(pkg: Package, financingId: string) {
  const financing = pkg.financings.find(f => f.id === financingId)
  if (!financing) throw new EngineError('No such financing')
  const ids = new Set(
    pkg.transactions
      .filter(
        (tx): tx is StockIssuance =>
          tx.object_type === 'TX_STOCK_ISSUANCE' &&
          financing.issuance_ids.includes(tx.id),
      )
      .map(tx => tx.stock_class_id),
  )
  return { financing, classes: pkg.stockClasses.filter(c => ids.has(c.id)) }
}

/** Issues more of a financing's classes at a later date, added to the same financing. */
export function addClosing(
  pkg: Package,
  financingId: string,
  input: LaterClosingInput,
  newId: NewId,
): Closing {
  const { financing, classes } = financingClasses(pkg, financingId)
  const date = dateField(input.date, 'the closing date')
  if (date < financing.date) {
    throw new EngineError(`The financing first closed on ${financing.date}`)
  }
  if (!input.issues.length) throw new EngineError('The closing issues nothing')
  const { purchase, newInvestors } = closingStock(
    pkg,
    date,
    financing.name,
    newId,
  )
  const transactions = input.issues.map(issue => {
    if (issue.securityId || issue.triggerId) {
      throw new EngineError(
        'A later closing sells shares; convertibles convert at the first',
      )
    }
    const cls = classes.find(c => c.id === issue.classKey)
    if (!cls) throw new EngineError('Choose one of the financing’s classes')
    const currency = cls.price_per_share?.currency
    if (!currency) throw new EngineError(`${cls.name} has no issue currency`)
    return purchase(issue, cls.id, currency)
  })
  const stakeholders = [...newInvestors.values()]
  const updated: Financing = {
    ...financing,
    issuance_ids: [...financing.issuance_ids, ...transactions.map(t => t.id)],
  }
  const next = withTransactions(
    {
      ...pkg,
      stakeholders: [...pkg.stakeholders, ...stakeholders],
      financings: pkg.financings.map(f =>
        f.id === financing.id ? updated : f,
      ),
    },
    transactions,
  )
  validateFinancingShares(next, date, transactions)
  return {
    package: next,
    transactions,
    financing: updated,
    stakeholders,
    stockClasses: [],
  }
}

const isIssue = (value: unknown) => {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return (
    ['classKey', 'shares', 'price', 'customId'].every(
      k => typeof v[k] === 'string',
    ) &&
    ['securityId', 'triggerId', 'stakeholderId', 'name'].every(
      k => v[k] === undefined || typeof v[k] === 'string',
    ) &&
    (v['stakeholderType'] === undefined ||
      STAKEHOLDER_TYPES.includes(v['stakeholderType'] as StakeholderType))
  )
}

/** Whether a request body has a closing's shape; `closeRound` checks its contents. */
export function isClosingInput(value: unknown): value is ClosingInput {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  const pool = v['pool'] as Record<string, unknown> | null
  return (
    [
      'financingName',
      'date',
      'boardApproval',
      'stockholderApproval',
      'currency',
      'convertsTo',
      'seniority',
      'liquidationMultiple',
      'convertsToAuthorized',
    ].every(k => typeof v[k] === 'string') &&
    Array.isArray(v['classes']) &&
    v['classes'].every(
      c =>
        !!c &&
        typeof c === 'object' &&
        ['key', 'name', 'prefix', 'price', 'authorized'].every(
          k => typeof (c as Record<string, unknown>)[k] === 'string',
        ),
    ) &&
    Array.isArray(v['issues']) &&
    v['issues'].every(isIssue) &&
    (pool === null ||
      (!!pool &&
        typeof pool['planId'] === 'string' &&
        typeof pool['increase'] === 'string'))
  )
}

/** Whether a request body has a later closing's shape. */
export function isLaterClosingInput(
  value: unknown,
): value is LaterClosingInput {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return (
    typeof v['date'] === 'string' &&
    Array.isArray(v['issues']) &&
    v['issues'].every(isIssue)
  )
}
