import { agreementValues } from './agreement-fields.ts'
import { dec, isUnsignedDecimal } from './decimal.ts'
import {
  draftStartConditions,
  draftTransactions,
  isNoteDraft,
  type DraftValue,
} from './draft.ts'
import { optionStockClass } from './ledger.ts'
import { DEFAULT_DAY_COUNT, noteInterestDescription } from './note.ts'
import { isOptionType, type IsoDate } from './ocf/index.ts'
import { withTransactions, type Package } from './package.ts'
import { describeVestingTerms } from './terms.ts'

/** What a board approves of a draft, by draft field. Holders, plans and classes are IDs. */
export type GrantTerms = Record<string, string>

const amount = (value: string) =>
  isUnsignedDecimal(value) ? dec(value).toFixed() : value

/** The draft's listed terms, finished or not (R-BOARD-1). */
export function grantTerms(pkg: Package, v: DraftValue): GrantTerms {
  const terms = pkg.vestingTerms.find(t => t.id === v.vesting_terms_id)
  const common = {
    kind: v.kind,
    stakeholder_id: v.stakeholder_id,
    date: v.date,
    currency: v.currency,
    price: amount(v.price),
  }
  const planned = {
    quantity: amount(v.quantity),
    stock_class_id: v.stock_class_id,
    stock_plan_id: v.stock_plan_id,
    vesting: terms ? describeVestingTerms(terms) : v.vesting_terms_id,
    vesting_start: draftStartConditions(pkg, v).length
      ? (v.vesting_start ?? '')
      : '',
  }
  switch (v.kind) {
    case 'stock':
      return { ...common, ...planned, issuance_type: v.issuance_type }
    case 'equity_compensation':
      return {
        ...common,
        ...planned,
        stock_class_id:
          optionStockClass(pkg.stockPlans, {
            stockClassId: v.stock_class_id,
            stockPlanId: v.stock_plan_id,
          }) ?? '',
        compensation_type: v.compensation_type,
        expiration_date: v.expiration_date,
        early_exercisable: String(
          !!v.early_exercisable && isOptionType(v.compensation_type),
        ),
      }
    case 'convertible':
      return {
        ...common,
        cap: amount(v.cap),
        discount: amount(v.discount),
        mfn: String(v.mfn),
        ...(isNoteDraft(v)
          ? {
              convertible_type: 'NOTE',
              interest_rate: amount(v.interest_rate ?? ''),
              ...(v.interest_rate && {
                day_count: v.day_count ?? DEFAULT_DAY_COUNT,
              }),
              maturity_date: v.maturity_date ?? '',
            }
          : { timing: v.timing }),
      }
    case 'warrant':
      return {
        ...common,
        quantity: amount(v.quantity),
        stock_class_id: v.stock_class_id,
        purchase_price: amount(v.purchase_price),
        expiration_date: v.expiration_date,
      }
  }
}

/** The holders of these drafts who also sign their consent, as far as email addresses tell. */
export function approvesOwnGrant(
  pkg: Package,
  drafts: readonly Pick<DraftValue, 'stakeholder_id'>[],
  signers: readonly { email: string }[],
): string[] {
  const key = (email: string) => email.trim().toLowerCase()
  const signing = new Set(signers.map(({ email }) => key(email)))
  const holders = new Set(drafts.map(d => d.stakeholder_id))
  return pkg.stakeholders
    .filter(
      ({ id, contact_info, primary_contact }) =>
        holders.has(id) &&
        [
          ...(contact_info?.emails ?? []),
          ...(primary_contact?.emails ?? []),
        ].some(({ email_address }) => signing.has(key(email_address))),
    )
    .map(({ name }) => name.legal_name)
}

/** Whether the board's approval still covers the draft (R-BOARD-2). Without a date it hasn't approved yet. */
export function approvalCovers(
  approved: Readonly<GrantTerms>,
  now: Readonly<GrantTerms>,
  approvedOn: IsoDate | null,
): boolean {
  const late =
    approvedOn !== null &&
    approvedOn > approved['date']! &&
    now['date'] === approvedOn
  return [...new Set([...Object.keys(approved), ...Object.keys(now)])].every(
    term => approved[term] === now[term] || (term === 'date' && late),
  )
}

/** One draft as a board consent lists it. Throws while the draft couldn't be issued. */
export function describeGrant(pkg: Package, id: string, v: DraftValue): string {
  const transactions = draftTransactions(pkg, id, v)
  const values = agreementValues(
    withTransactions(pkg, transactions),
    transactions[0],
  )
  const value = (name: string, before = '', after = '') => {
    const text = values.get(name)
    return text && `${before}${text.replace(/\.$/, '')}${after}`
  }
  const kinds = {
    stock: {
      RSA: 'Restricted stock award',
      FOUNDERS_STOCK: 'Founders’ stock',
      '': 'Stock issuance',
    }[v.issuance_type],
    equity_compensation: value('award_type'),
    convertible: value('safe_type'),
    warrant: 'Warrant',
  }
  const shares = value('quantity', '', ' shares')
  const interest = noteInterestDescription(transactions[0], v.date)
  const vests = v.kind === 'stock' || v.kind === 'equity_compensation'
  return [
    value('holder_name'),
    kinds[v.kind],
    value('plan_name'),
    shares && `${shares}${value('stock_class', ' of ') ?? ''}`,
    value('investment_amount'),
    value('price_per_share', '', ' per share'),
    value(
      'exercise_price',
      v.compensation_type === 'CSAR' || v.compensation_type === 'SSAR'
        ? 'base price '
        : 'exercise price ',
      ' per share',
    ),
    value('valuation_cap', 'valuation cap '),
    value('discount', 'discount '),
    v.mfn && v.kind === 'convertible' && 'most favored nation',
    interest !== 'None' && interest,
    value('maturity_date', 'matures '),
    value('purchase_price', 'purchase price '),
    vests && value('vesting_schedule', 'vesting: '),
    vests &&
      draftStartConditions(pkg, v).length > 0 &&
      (v.vesting_start
        ? value('vesting_start_date', 'vesting from ')
        : 'vesting from the issue date'),
    values.get('early_exercisable') === 'Yes' && 'early exercisable',
    value('issue_date', 'issue date '),
    value('expiration_date', 'expires '),
  ]
    .filter(Boolean)
    .join('; ')
}

/** The text of a consent's Grants field, one numbered line per draft. */
export const describeGrants = (
  pkg: Package,
  drafts: readonly { id: string; fields: DraftValue }[],
): string =>
  drafts
    .map(
      ({ id, fields }, index) =>
        `${index + 1}. ${describeGrant(pkg, id, fields)}.`,
    )
    .join('\n')

const LISTED_LABELS: Record<string, string> = {
  stakeholder_id: 'holder',
  date: 'issue date',
  currency: 'currency',
  price: 'price',
  quantity: 'quantity',
  stock_class_id: 'stock class',
  stock_plan_id: 'plan',
  vesting: 'vesting',
  vesting_start: 'vesting start',
  issuance_type: 'type',
  compensation_type: 'type',
  expiration_date: 'expiration',
  early_exercisable: 'early exercise',
  cap: 'valuation cap',
  discount: 'discount',
  timing: 'cap type',
  mfn: 'most favored nation',
  convertible_type: 'type',
  interest_rate: 'interest rate',
  day_count: 'interest accrual',
  maturity_date: 'maturity date',
  purchase_price: 'purchase price',
}

/** The listed terms that differ, as people call them. */
export const changedTerms = (
  approved: Readonly<GrantTerms>,
  now: Readonly<GrantTerms>,
): string[] =>
  Object.keys(LISTED_LABELS)
    .filter(term => approved[term] !== now[term])
    .map(term => LISTED_LABELS[term]!)
