import { commentField } from './comment-field.ts'
import { isIsoDate } from './dates.ts'
import { dec } from './decimal.ts'
import type {
  ConvertibleIssuance,
  IsoDate,
  Monetary,
  NoteConversionMechanism,
  Numeric,
  SecurityIssuance,
} from './ocf/index.ts'

export type DayCount = NoteConversionMechanism['day_count_convention']

/** How each convention counts the days interest accrues over. */
export const DAY_COUNTS: Readonly<Record<DayCount, string>> = {
  ACTUAL_365: 'Actual days over 365',
  ACTUAL_360: 'Actual days over 360',
  '30_360': '30-day months over 360',
}

export const isDayCount = (value: unknown): value is DayCount =>
  typeof value === 'string' && Object.hasOwn(DAY_COUNTS, value)

/** OCF has no maturity on a convertible, so it is a comment on the issuance. */
const maturity = commentField<IsoDate>('Maturity date', value =>
  isIsoDate(value) ? value : undefined,
)
export const maturityDate = maturity.get
export const setMaturityDate = maturity.set
export const isMaturityComment = maturity.is

/** Whether one rate of simple interest accrues daily, or none does, which a form can edit. */
export const hasPlainInterest = (m: NoteConversionMechanism): boolean =>
  m.compounding_type === 'SIMPLE' &&
  m.interest_accrual_period === 'DAILY' &&
  m.interest_payout === 'DEFERRED' &&
  m.interest_rates.length <= 1 &&
  !m.interest_rates[0]?.accrual_end_date

const PERIODS: Record<
  NoteConversionMechanism['interest_accrual_period'],
  string
> = {
  DAILY: 'daily',
  MONTHLY: 'monthly',
  QUARTERLY: 'quarterly',
  SEMI_ANNUAL: 'twice a year',
  ANNUAL: 'yearly',
}

const percent = (rate: string) =>
  rate ? `${dec(rate).mul(100).toFixed()}%` : 'an unstated rate'

/** A note's interest in words, such as "8% simple interest, accrued daily, actual days over 365". */
export function describeInterest(m: NoteConversionMechanism): string {
  const [first] = m.interest_rates
  if (!first) return 'None'
  const rates =
    m.interest_rates.length === 1
      ? percent(first.rate)
      : m.interest_rates
          .map(r => `${percent(r.rate)} from ${r.accrual_start_date}`)
          .join(', ')
  return [
    `${rates} ${m.compounding_type === 'SIMPLE' ? 'simple' : 'compound'} interest`,
    `accrued ${PERIODS[m.interest_accrual_period]}`,
    DAY_COUNTS[m.day_count_convention].toLowerCase(),
    m.interest_payout === 'CASH' && 'paid in cash',
  ]
    .filter(Boolean)
    .join(', ')
}

/** An imported note's interest in words, when it is more than a form can edit. */
export function unusualInterest(
  issuance: SecurityIssuance,
): string | undefined {
  if (issuance.object_type !== 'TX_CONVERTIBLE_ISSUANCE') return undefined
  const [first, ...others] = issuance.conversion_triggers.flatMap(
    ({ conversion_right: { conversion_mechanism: m } }) =>
      m.type === 'CONVERTIBLE_NOTE_CONVERSION' ? [m] : [],
  )
  return first && !others.length && !hasPlainInterest(first)
    ? describeInterest(first)
    : undefined
}

/** A note's single trigger: conversion in the next equity financing, with simple interest accrued daily. */
export const noteConversionTriggers = (
  securityId: string,
  terms: {
    /** When interest starts. */
    from: IsoDate
    rate?: Numeric
    dayCount: DayCount
    mfn: boolean
    cap?: Monetary
    discount?: Numeric
  },
): ConvertibleIssuance['conversion_triggers'] => [
  {
    type: 'AUTOMATIC_ON_CONDITION',
    trigger_id: `${securityId}-financing`,
    nickname: 'Equity financing',
    trigger_condition: 'An equity financing, as defined in the note.',
    conversion_right: {
      type: 'CONVERTIBLE_CONVERSION_RIGHT',
      conversion_mechanism: {
        type: 'CONVERTIBLE_NOTE_CONVERSION',
        interest_rates: terms.rate
          ? [{ rate: terms.rate, accrual_start_date: terms.from }]
          : [],
        day_count_convention: terms.dayCount,
        interest_payout: 'DEFERRED',
        interest_accrual_period: 'DAILY',
        compounding_type: 'SIMPLE',
        conversion_mfn: terms.mfn,
        ...(terms.cap && { conversion_valuation_cap: terms.cap }),
        ...(terms.discount && { conversion_discount: terms.discount }),
      },
      converts_to_future_round: true,
    },
  },
]
