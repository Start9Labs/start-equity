import { dec } from './decimal.ts'
import { AWARD_TYPE_LABELS, CONVERTIBLE_TERM_LABELS } from './labels.ts'
import {
  issuanceKind,
  optionStockClass,
  snapshot,
  type SecurityKind,
} from './ledger.ts'
import { formatExact, formatMoney } from './money.ts'
import {
  effectiveVestingTermsId,
  exercisePriceKey,
  explicitVestings,
  isAwardIssuance,
  isEquityCompensationExercise,
  isOptionType,
  type IsoDate,
  type Monetary,
  type Numeric,
  type SecurityIssuance,
  type Stakeholder,
} from './ocf/index.ts'
import type { Package } from './package.ts'
import { roundTerms } from './round.ts'
import { describeVestingTerms } from './terms.ts'
import { describeWindows } from './windows.ts'

/** What a template can name, and the kinds of security that have it. */
export interface DocumentField {
  name: string
  label: string
  kinds: readonly SecurityKind[]
  /** An invented value on the long side, for previews. */
  sample: string
}

const ALL = ['stock', 'equity_compensation', 'convertible', 'warrant'] as const
const SHARES = ['stock', 'equity_compensation', 'warrant'] as const
const PLANNED = ['stock', 'equity_compensation'] as const
const EXERCISED = ['equity_compensation', 'warrant'] as const
const STOCK = ['stock'] as const
const AWARDS = ['equity_compensation'] as const
const SAFES = ['convertible'] as const
const WARRANTS = ['warrant'] as const

export const DOCUMENT_FIELDS: readonly DocumentField[] = [
  {
    name: 'company_name',
    label: 'Company’s legal name',
    kinds: ALL,
    sample: 'Example Robotics International, Inc.',
  },
  {
    name: 'holder_name',
    label: 'Holder’s legal name',
    kinds: ALL,
    sample: 'Alexandria Montgomery-Featherstone',
  },
  {
    name: 'holder_email',
    label: 'Holder’s email',
    kinds: ALL,
    sample: 'alexandria.montgomery@example.com',
  },
  {
    name: 'holder_address',
    label: 'Holder’s address',
    kinds: ALL,
    sample: '1234 Example Boulevard, Suite 567, San Francisco, CA 94104, US',
  },
  { name: 'security_id', label: 'Security ID', kinds: ALL, sample: 'OPT-1234' },
  {
    name: 'issue_date',
    label: 'Issue date',
    kinds: ALL,
    sample: 'September 30, 2026',
  },
  { name: 'quantity', label: 'Quantity', kinds: SHARES, sample: '10,000,000' },
  {
    name: 'stock_class',
    label: 'Stock class',
    kinds: SHARES,
    sample: 'Series Seed-1 Preferred Stock',
  },
  {
    name: 'plan_name',
    label: 'Plan',
    kinds: PLANNED,
    sample: '2026 Equity Incentive Plan',
  },
  {
    name: 'vesting_schedule',
    label: 'Vesting',
    kinds: PLANNED,
    sample:
      '25% after 12 months, then 75% in 36 equal installments over 36 months.',
  },
  {
    name: 'price_per_share',
    label: 'Price per share',
    kinds: STOCK,
    sample: '$12.3456',
  },
  {
    name: 'total_price',
    label: 'Quantity × price',
    kinds: STOCK,
    sample: '$123,456,000.00',
  },
  {
    name: 'award_type',
    label: 'Type, such as ISO',
    kinds: AWARDS,
    sample: 'ISO',
  },
  {
    name: 'exercise_price',
    label: 'Exercise or base price',
    kinds: EXERCISED,
    sample: '$12.3456',
  },
  {
    name: 'total_exercise_price',
    label: 'Quantity × exercise price',
    kinds: EXERCISED,
    sample: '$123,456,000.00',
  },
  {
    name: 'expiration_date',
    label: 'Expires',
    kinds: EXERCISED,
    sample: 'September 29, 2036',
  },
  {
    name: 'exercise_windows',
    label: 'Exercise after termination',
    kinds: AWARDS,
    sample:
      'Voluntary: within 90 days; Retirement: within 90 days; Involuntary: within 90 days; Death: within 12 months; Disability: within 12 months; For cause: through the termination date',
  },
  {
    name: 'early_exercisable',
    label: 'Early exercisable, Yes or No',
    kinds: AWARDS,
    sample: 'Yes',
  },
  {
    name: 'investment_amount',
    label: 'Investment',
    kinds: SAFES,
    sample: '$10,000,000.00',
  },
  {
    name: 'safe_type',
    label: 'Post-money or pre-money SAFE',
    kinds: SAFES,
    sample: 'Post-money SAFE',
  },
  {
    name: 'valuation_cap',
    label: 'Valuation cap',
    kinds: SAFES,
    sample: '$100,000,000.00',
  },
  {
    name: 'discount',
    label: 'Discount, as a percentage',
    kinds: SAFES,
    sample: '12.5%',
  },
  {
    name: 'most_favored_nation',
    label: 'Most favored nation, Yes or No',
    kinds: SAFES,
    sample: 'Yes',
  },
  {
    name: 'purchase_price',
    label: 'Purchase price',
    kinds: WARRANTS,
    sample: '$10,000.00',
  },
]

const FIELDS = new Map(DOCUMENT_FIELDS.map(field => [field.name, field]))
const CUSTOM = /^custom_[a-z0-9_]+$/

/** A field the admin defines by naming it in a template, and fills in on each draft. */
export const isCustomField = (name: string): boolean => CUSTOM.test(name)

/** `custom_job_title` → "Job title". */
export const customFieldLabel = (name: string): string => {
  const words = name
    .replace(/^custom_/, '')
    .replaceAll('_', ' ')
    .trim()
  return words.replace(/^./, c => c.toUpperCase()) || name
}

/** What a field shows in a template's preview. */
export const sampleValue = (name: string): string =>
  FIELDS.get(name)?.sample ?? `Sample ${customFieldLabel(name).toLowerCase()}`

/** Why a template for this kind of security can't name the field. */
export function templateFieldProblem(
  kind: SecurityKind,
  name: string,
): string | undefined {
  if (isCustomField(name)) return undefined
  const field = FIELDS.get(name)
  if (!field)
    return `{{${name}}} is not a field. A field of your own starts with custom_, in lowercase.`
  return field.kinds.includes(kind)
    ? undefined
    : `{{${name}}} does not apply to this type of security`
}

const longDate = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'long',
  timeZone: 'UTC',
})
const date = (value: IsoDate | null | undefined) =>
  value ? longDate.format(new Date(`${value}T00:00:00Z`)) : undefined

const quantityFormat = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 10,
})
const quantity = (value: Numeric) => formatExact(quantityFormat, value)

const money = (value: Monetary | undefined) =>
  value ? formatMoney(value) : undefined

const product = (count: Numeric, price: Monetary | undefined) =>
  price &&
  formatMoney(
    { ...price, amount: dec(count).mul(price.amount).toFixed() },
    // Two factors of up to ten decimals each.
    20,
  )

const yesNo = (value: boolean | undefined) => (value ? 'Yes' : 'No')

const emailOf = ({ contact_info, primary_contact }: Stakeholder) =>
  contact_info?.emails?.[0]?.email_address ??
  primary_contact?.emails?.[0]?.email_address

function addressOf({ addresses }: Stakeholder): string | undefined {
  const address = addresses?.[0]
  if (!address) return undefined
  const region = [address.country_subdivision, address.postal_code]
    .filter(Boolean)
    .join(' ')
  return [address.street_suite, address.city, region, address.country]
    .filter(Boolean)
    .join(', ')
    .replace(/\s+/g, ' ')
}

function vestingOf(pkg: Package, issuance: SecurityIssuance) {
  const vestings = explicitVestings(issuance)
  if (vestings) {
    return vestings
      .map(({ amount, date: day }) => `${quantity(amount)} on ${date(day)}`)
      .join('; ')
  }
  const id = effectiveVestingTermsId(issuance)
  if (id) {
    const terms = pkg.vestingTerms.find(t => t.id === id)
    return terms && describeVestingTerms(terms)
  }
  if (
    issuance.object_type === 'TX_STOCK_ISSUANCE' &&
    pkg.transactions.some(
      tx =>
        isEquityCompensationExercise(tx) &&
        tx.resulting_security_ids.includes(issuance.security_id),
    ) &&
    snapshot(pkg, issuance.date).securities.get(issuance.security_id)?.vestsWith
  )
    return undefined
  return 'Fully vested on the issue date.'
}

function kindValues(
  pkg: Package,
  issuance: SecurityIssuance,
): Record<string, string | undefined> {
  const className = (id: string | undefined) =>
    pkg.stockClasses.find(c => c.id === id)?.name
  if (issuance.object_type === 'TX_STOCK_ISSUANCE') {
    return {
      quantity: quantity(issuance.quantity),
      stock_class: className(issuance.stock_class_id),
      price_per_share: money(issuance.share_price),
      total_price: product(issuance.quantity, issuance.share_price),
    }
  }
  if (isAwardIssuance(issuance)) {
    const type = issuance.compensation_type
    const price = issuance[exercisePriceKey(type)]
    return {
      quantity: quantity(issuance.quantity),
      stock_class: className(
        optionStockClass(pkg.stockPlans, {
          stockClassId: issuance.stock_class_id,
          stockPlanId: issuance.stock_plan_id,
        }),
      ),
      award_type:
        type === 'OPTION'
          ? (issuance.option_grant_type ?? AWARD_TYPE_LABELS[type])
          : AWARD_TYPE_LABELS[type],
      exercise_price: money(price),
      total_exercise_price: product(issuance.quantity, price),
      expiration_date: date(issuance.expiration_date),
      ...(isOptionType(type) && {
        exercise_windows: describeWindows(
          issuance.termination_exercise_windows,
        ),
        early_exercisable: yesNo(issuance.early_exercisable),
      }),
    }
  }
  if (issuance.object_type === 'TX_CONVERTIBLE_ISSUANCE') {
    const recorded = roundTerms(issuance)
    const mechanism = recorded?.mechanism
    return {
      investment_amount: money(issuance.investment_amount),
      safe_type: recorded?.terms && CONVERTIBLE_TERM_LABELS[recorded.terms],
      valuation_cap: money(mechanism?.conversion_valuation_cap),
      discount:
        mechanism?.conversion_discount &&
        `${quantity(dec(mechanism.conversion_discount).mul(100).toFixed())}%`,
      most_favored_nation: mechanism && yesNo(mechanism.conversion_mfn),
    }
  }
  const classes = new Set(
    issuance.exercise_triggers.map(({ conversion_right: right }) =>
      'converts_to_stock_class_id' in right
        ? right.converts_to_stock_class_id
        : undefined,
    ),
  )
  return {
    quantity: issuance.quantity && quantity(issuance.quantity),
    stock_class: classes.size === 1 ? className([...classes][0]) : undefined,
    exercise_price: money(issuance.exercise_price),
    total_exercise_price:
      issuance.quantity && product(issuance.quantity, issuance.exercise_price),
    expiration_date: date(issuance.warrant_expiration_date),
    purchase_price: money(issuance.purchase_price),
  }
}

/** Each field's value for a security, custom ones included. A field with nothing to say is absent. */
export function documentValues(
  pkg: Package,
  issuance: SecurityIssuance,
  custom: Readonly<Record<string, string>> = {},
): Map<string, string> {
  const holder = pkg.stakeholders.find(s => s.id === issuance.stakeholder_id)
  const planId =
    'stock_plan_id' in issuance ? issuance.stock_plan_id : undefined
  const kind = issuanceKind(issuance)
  const values: Record<string, string | undefined> = {
    company_name: pkg.issuer.legal_name,
    holder_name: holder?.name.legal_name,
    holder_email: holder && emailOf(holder),
    holder_address: holder && addressOf(holder),
    security_id: issuance.custom_id,
    issue_date: date(issuance.date),
    plan_name: pkg.stockPlans.find(p => p.id === planId)?.plan_name,
    ...((PLANNED as readonly string[]).includes(kind) && {
      vesting_schedule: vestingOf(pkg, issuance),
    }),
    ...kindValues(pkg, issuance),
  }
  return new Map([
    ...Object.entries(values).flatMap(([name, value]) =>
      value && FIELDS.get(name)?.kinds.includes(kind)
        ? [[name, value] as const]
        : [],
    ),
    ...Object.entries(custom).flatMap(([name, value]) =>
      isCustomField(name) && value.trim()
        ? [[name, value.trim()] as const]
        : [],
    ),
  ])
}

/** The fields the templates name that this security has no value for. */
export const missingFields = (
  names: Iterable<string>,
  values: ReadonlyMap<string, string>,
): string[] => [...new Set(names)].filter(name => !values.has(name))

/** Why documents can't be made, naming every field to fill in. */
export function missingFieldsProblem(
  missing: readonly string[],
): string | undefined {
  if (!missing.length) return undefined
  const labels = missing.map(name =>
    isCustomField(name)
      ? customFieldLabel(name)
      : (FIELDS.get(name)?.label ?? name),
  )
  return `The documents need a value for: ${labels.join(', ')}`
}

export interface DocumentSetPdf {
  name: string
  md5: string
  /** The admin explicitly chose not to interpret any fields in the PDF. */
  attachUnchanged?: boolean
}

/** What a security's documents were made from. */
export interface DocumentsSource {
  customFields: Record<string, string>
  /** The value of each field its templates name. */
  values: Record<string, string>
  /** Empty when they were withdrawn from a holder who no longer has the security. */
  documentIds: string[]
}

/**
 * Whether a holder needs a newly generated copy of the full set before accepting.
 */
export function outdatedDocuments(
  pkg: Package,
  issuance: SecurityIssuance,
  { customFields, values, documentIds }: DocumentsSource,
): boolean {
  if (!documentIds.length) return true
  const missing = new Set(documentIds)
  for (const { id } of pkg.documents) if (id !== undefined) missing.delete(id)
  if (missing.size) return true
  const now = documentValues(pkg, issuance, customFields)
  return Object.entries(values).some(([name, value]) => now.get(name) !== value)
}
