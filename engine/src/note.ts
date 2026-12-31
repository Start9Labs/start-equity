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

export const DEFAULT_DAY_COUNT: DayCount = 'ACTUAL_365'

/** How each convention counts the days interest accrues over. */
export const DAY_COUNTS: Readonly<Record<DayCount, string>> = {
  ACTUAL_365: 'Actual days over 365',
  ACTUAL_360: 'Actual days over 360',
  '30_360': '30-day months over 360',
}

export const isDayCount = (value: unknown): value is DayCount =>
  typeof value === 'string' && Object.hasOwn(DAY_COUNTS, value)

export const isNoteIssuance = (
  tx: object,
): tx is ConvertibleIssuance & { convertible_type: 'NOTE' } =>
  'object_type' in tx &&
  tx.object_type === 'TX_CONVERTIBLE_ISSUANCE' &&
  'convertible_type' in tx &&
  tx.convertible_type === 'NOTE'

const maturity = commentField<IsoDate>('Maturity date', value =>
  isIsoDate(value) ? value : undefined,
)

export const maturityDate = (tx: object) =>
  isNoteIssuance(tx) ? maturity.get(tx) : undefined
export const setMaturityDate = maturity.set
export const isMaturityComment = (tx: object, comment: unknown) =>
  isNoteIssuance(tx) && maturity.is(comment)

/** Why a draft or a correction cannot set this maturity (R-NOTE-1). */
export function maturityDateProblem(issued: string, matures: string) {
  if (!matures) return undefined
  if (!isIsoDate(matures)) return 'Maturity date must be a date'
  if (isIsoDate(issued) && matures <= issued)
    return 'Maturity date must be after the issue date'
}

/** The single editable mechanism, regardless of how its trigger is activated. */
export function singleConversionMechanism(issuance: ConvertibleIssuance) {
  const mechanisms = issuance.conversion_triggers
    .map(trigger => trigger.conversion_right.conversion_mechanism)
    .filter(
      m =>
        m.type === 'SAFE_CONVERSION' ||
        m.type === 'CONVERTIBLE_NOTE_CONVERSION',
    )
  return mechanisms.length === 1 ? mechanisms[0] : undefined
}

/** The note's mechanism when its conversion terms have a single editable target. */
export function noteMechanism(issuance: ConvertibleIssuance) {
  if (!isNoteIssuance(issuance)) return undefined
  const mechanism = singleConversionMechanism(issuance)
  return mechanism?.type === 'CONVERTIBLE_NOTE_CONVERSION'
    ? mechanism
    : undefined
}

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

const percent = (fraction: string) => `${dec(fraction).mul(100).toFixed()}%`

const rateText = (rate: string) => (rate ? percent(rate) : 'an unstated rate')

function describeInterest(
  m: NoteConversionMechanism,
  relativeTo?: IsoDate,
): string {
  const [first, ...later] = m.interest_rates
  if (!first) return 'None'
  const accrualDates = (
    r: NoteConversionMechanism['interest_rates'][number],
  ) => {
    const start =
      r.accrual_start_date === relativeTo
        ? 'the issue date'
        : r.accrual_start_date
    return r.accrual_end_date
      ? `from ${start} through ${r.accrual_end_date}`
      : `from ${start}`
  }
  const rates = later.length
    ? m.interest_rates
        .map(r => `${rateText(r.rate)} ${accrualDates(r)}`)
        .join(', ')
    : rateText(first.rate)
  return [
    `${rates} ${m.compounding_type === 'SIMPLE' ? 'simple' : 'compound'} interest`,
    `accrued ${PERIODS[m.interest_accrual_period]}`,
    DAY_COUNTS[m.day_count_convention].toLowerCase(),
    !later.length && accrualDates(first),
    m.interest_payout === 'CASH' && 'paid in cash',
  ]
    .filter(Boolean)
    .join(', ')
}

/** The recorded note terms visible to its holder, including read-only conversions. */
export function noteView(issuance: SecurityIssuance, relativeTo?: IsoDate) {
  if (!isNoteIssuance(issuance)) return undefined
  return {
    maturityDate: maturityDate(issuance),
    seniority: issuance.seniority,
    conversions: issuance.conversion_triggers.flatMap((trigger, index) => {
      const m = trigger.conversion_right.conversion_mechanism
      return m.type === 'CONVERTIBLE_NOTE_CONVERSION'
        ? [
            {
              position: index + 1,
              cap: m.conversion_valuation_cap,
              discount: m.conversion_discount
                ? percent(m.conversion_discount)
                : undefined,
              mfn: m.conversion_mfn,
              interest: describeInterest(m, relativeTo),
              accrualStart: m.interest_rates[0]?.accrual_start_date,
            },
          ]
        : []
    }),
  }
}

/** Recorded interest, relative to the issue date in a consent. */
export function noteInterestDescription(
  issuance: SecurityIssuance,
  relativeTo?: IsoDate,
) {
  const conversions = noteView(issuance, relativeTo)?.conversions ?? []
  const [first] = conversions
  if (!first) return undefined
  return conversions.length === 1
    ? first.interest
    : conversions.map(c => `Conversion ${c.position}: ${c.interest}`).join('; ')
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
