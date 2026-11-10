import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { dec } from './decimal.ts'
import type { VestingTerms } from './ocf/index.ts'
import { vestedAsOf, vestingSchedule } from './vesting.ts'

const fourYearOneYearCliff: VestingTerms = {
  id: 'vt-4y-1y',
  object_type: 'VESTING_TERMS',
  name: '4 years, 1 year cliff',
  description: '1/4 after one year, then 1/48 monthly',
  allocation_type: 'CUMULATIVE_ROUNDING',
  vesting_conditions: [
    {
      id: 'start',
      quantity: '0',
      trigger: { type: 'VESTING_START_DATE' },
      next_condition_ids: ['cliff'],
    },
    {
      id: 'cliff',
      portion: { numerator: '12', denominator: '48' },
      trigger: {
        type: 'VESTING_SCHEDULE_RELATIVE',
        period: {
          length: 12,
          type: 'MONTHS',
          occurrences: 1,
          day_of_month: 'VESTING_START_DAY_OR_LAST_DAY_OF_MONTH',
        },
        relative_to_condition_id: 'start',
      },
      next_condition_ids: ['monthly'],
    },
    {
      id: 'monthly',
      portion: { numerator: '1', denominator: '48' },
      trigger: {
        type: 'VESTING_SCHEDULE_RELATIVE',
        period: {
          length: 1,
          type: 'MONTHS',
          occurrences: 36,
          day_of_month: 'VESTING_START_DAY_OR_LAST_DAY_OF_MONTH',
        },
        relative_to_condition_id: 'cliff',
      },
      next_condition_ids: [],
    },
  ],
}

const thirds = (
  allocation_type: VestingTerms['allocation_type'],
): VestingTerms => ({
  id: 'vt-thirds',
  object_type: 'VESTING_TERMS',
  name: 'thirds',
  description: 'three equal annual tranches',
  allocation_type,
  vesting_conditions: [
    {
      id: 'start',
      quantity: '0',
      trigger: { type: 'VESTING_START_DATE' },
      next_condition_ids: ['annual'],
    },
    {
      id: 'annual',
      portion: { numerator: '1', denominator: '3' },
      trigger: {
        type: 'VESTING_SCHEDULE_RELATIVE',
        period: {
          length: 12,
          type: 'MONTHS',
          occurrences: 3,
          day_of_month: 'VESTING_START_DAY_OR_LAST_DAY_OF_MONTH',
        },
        relative_to_condition_id: 'start',
      },
      next_condition_ids: [],
    },
  ],
})

const quantities = (terms: VestingTerms, quantity = 100) =>
  vestingSchedule({
    quantity: dec(quantity),
    issuanceDate: '2024-01-15',
    terms,
  }).map(t => t.quantity.toNumber())

describe('vestingSchedule', () => {
  test('four years with a one-year cliff, monthly thereafter', () => {
    const schedule = vestingSchedule({
      quantity: dec(48000),
      issuanceDate: '2023-07-01',
      terms: fourYearOneYearCliff,
    })
    assert.equal(schedule.length, 37)
    assert.deepEqual(schedule[0], {
      date: '2024-07-01',
      conditionId: 'cliff',
      quantity: dec(12000),
    })
    assert.deepEqual(schedule[1], {
      date: '2024-08-01',
      conditionId: 'monthly',
      quantity: dec(1000),
    })
    assert.equal(schedule.at(-1)?.date, '2027-07-01')
    assert.equal(vestedAsOf(schedule, '2024-06-30').toNumber(), 0)
    assert.equal(vestedAsOf(schedule, '2024-07-01').toNumber(), 12000)
    assert.equal(vestedAsOf(schedule, '2025-06-30').toNumber(), 23000)
    assert.equal(vestedAsOf(schedule, '2030-01-01').toNumber(), 48000)
  })

  test('the vesting start transaction sets the start date', () => {
    const schedule = vestingSchedule({
      quantity: dec(48),
      issuanceDate: '2023-07-01',
      terms: fourYearOneYearCliff,
      transactions: [
        {
          id: 'vs',
          object_type: 'TX_VESTING_START',
          security_id: 's',
          date: '2023-09-01',
          vesting_condition_id: 'start',
        },
      ],
    })
    assert.equal(schedule[0]?.date, '2024-09-01')
  })

  test('month-end starts clamp to the last day of shorter months', () => {
    const schedule = vestingSchedule({
      quantity: dec(48),
      issuanceDate: '2023-01-31',
      terms: fourYearOneYearCliff,
    })
    assert.deepEqual(
      schedule.slice(0, 4).map(t => t.date),
      ['2024-01-31', '2024-02-29', '2024-03-31', '2024-04-30'],
    )
  })

  test('cumulative rounding keeps every tranche whole and the total exact', () => {
    assert.deepEqual(quantities(thirds('CUMULATIVE_ROUNDING')), [33, 34, 33])
    assert.deepEqual(quantities(thirds('CUMULATIVE_ROUND_DOWN')), [33, 33, 34])
    assert.deepEqual(quantities(thirds('FRONT_LOADED')), [34, 33, 33])
    assert.deepEqual(quantities(thirds('BACK_LOADED')), [33, 33, 34])
    assert.deepEqual(
      quantities(thirds('FRONT_LOADED_TO_SINGLE_TRANCHE'), 101),
      [35, 33, 33],
    )
    assert.deepEqual(
      quantities(thirds('BACK_LOADED_TO_SINGLE_TRANCHE'), 101),
      [33, 33, 35],
    )
    assert.deepEqual(
      quantities(thirds('FRACTIONAL')).map(q => q.toFixed(4)),
      ['33.3333', '33.3333', '33.3333'],
    )
  })

  test('explicit vestings win over terms', () => {
    const schedule = vestingSchedule({
      quantity: dec(100),
      issuanceDate: '2023-04-01',
      terms: fourYearOneYearCliff,
      vestings: [
        { date: '2023-10-01', amount: '25' },
        { date: '2024-04-01', amount: '75' },
      ],
    })
    assert.deepEqual(
      schedule.map(t => [t.date, t.quantity.toNumber()]),
      [
        ['2023-10-01', 25],
        ['2024-04-01', 75],
      ],
    )
  })

  test('no terms and no vestings means vested on issuance', () => {
    const schedule = vestingSchedule({
      quantity: dec(10),
      issuanceDate: '2024-05-05',
    })
    assert.deepEqual(schedule, [{ date: '2024-05-05', quantity: dec(10) }])
  })

  test('an event condition vests nothing until its event is recorded', () => {
    const terms: VestingTerms = {
      ...thirds('CUMULATIVE_ROUNDING'),
      vesting_conditions: [
        {
          id: 'sale',
          portion: { numerator: '1', denominator: '1' },
          trigger: { type: 'VESTING_EVENT' },
          next_condition_ids: [],
        },
      ],
    }
    assert.deepEqual(
      vestingSchedule({ quantity: dec(10), issuanceDate: '2024-01-01', terms }),
      [],
    )
    const schedule = vestingSchedule({
      quantity: dec(10),
      issuanceDate: '2024-01-01',
      terms,
      transactions: [
        {
          id: 've',
          object_type: 'TX_VESTING_EVENT',
          security_id: 's',
          date: '2025-03-03',
          vesting_condition_id: 'sale',
        },
      ],
    })
    assert.deepEqual(schedule, [
      { date: '2025-03-03', conditionId: 'sale', quantity: dec(10) },
    ])
  })

  test('a remainder portion takes whatever the other conditions leave', () => {
    const terms: VestingTerms = {
      ...thirds('CUMULATIVE_ROUNDING'),
      vesting_conditions: [
        {
          id: 'start',
          quantity: '0',
          trigger: { type: 'VESTING_START_DATE' },
          next_condition_ids: ['first', 'rest'],
        },
        {
          id: 'first',
          quantity: '40',
          trigger: { type: 'VESTING_SCHEDULE_ABSOLUTE', date: '2024-06-01' },
          next_condition_ids: [],
        },
        {
          id: 'rest',
          portion: { numerator: '1', denominator: '1', remainder: true },
          trigger: { type: 'VESTING_SCHEDULE_ABSOLUTE', date: '2025-06-01' },
          next_condition_ids: [],
        },
      ],
    }
    assert.deepEqual(quantities(terms), [40, 60])
  })

  test('a remainder portion is a fraction of what is still unvested', () => {
    const terms: VestingTerms = {
      ...thirds('CUMULATIVE_ROUNDING'),
      vesting_conditions: [
        {
          id: 'start',
          quantity: '0',
          trigger: { type: 'VESTING_START_DATE' },
          next_condition_ids: ['first', 'half', 'rest'],
        },
        {
          id: 'first',
          quantity: '40',
          trigger: { type: 'VESTING_SCHEDULE_ABSOLUTE', date: '2024-06-01' },
          next_condition_ids: [],
        },
        {
          id: 'half',
          portion: { numerator: '1', denominator: '2', remainder: true },
          trigger: { type: 'VESTING_SCHEDULE_ABSOLUTE', date: '2025-06-01' },
          next_condition_ids: [],
        },
        {
          id: 'rest',
          portion: { numerator: '1', denominator: '3', remainder: true },
          trigger: { type: 'VESTING_SCHEDULE_ABSOLUTE', date: '2026-06-01' },
          next_condition_ids: [],
        },
      ],
    }
    assert.deepEqual(quantities(terms), [40, 30, 10])
  })

  test('acceleration vests early and later tranches shrink to fit', () => {
    const schedule = vestingSchedule({
      quantity: dec(48000),
      issuanceDate: '2023-07-01',
      terms: fourYearOneYearCliff,
      transactions: [
        {
          id: 'va',
          object_type: 'TX_VESTING_ACCELERATION',
          security_id: 's',
          date: '2026-01-15',
          quantity: '10000',
          reason_text: 'change of control',
        },
      ],
    })
    assert.equal(vestedAsOf(schedule, '2026-01-15').toNumber(), 30000 + 10000)
    assert.equal(vestedAsOf(schedule, '2030-01-01').toNumber(), 48000)
    assert.equal(schedule.at(-1)?.date, '2026-09-01')
  })

  test('an explicit schedule must allocate the whole security exactly', () => {
    assert.throws(
      () =>
        vestingSchedule({
          quantity: dec(100),
          issuanceDate: '2024-01-01',
          vestings: [{ date: '2025-01-01', amount: '90' }],
        }),
      /explicit vesting schedule totals 90, expected 100/,
    )
    assert.throws(
      () =>
        vestingSchedule({
          quantity: dec(100),
          issuanceDate: '2024-01-01',
          vestings: [{ date: '2025-01-01', amount: '110' }],
        }),
      /vesting schedule totals 110, exceeding 100/,
    )
  })

  test('negative vesting amounts are rejected', () => {
    assert.throws(
      () =>
        vestingSchedule({
          quantity: dec(100),
          issuanceDate: '2024-01-01',
          vestings: [
            { date: '2025-01-01', amount: '-10' },
            { date: '2026-01-01', amount: '110' },
          ],
        }),
      /vesting tranche must not be negative/,
    )
  })
})
