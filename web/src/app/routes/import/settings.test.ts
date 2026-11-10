import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AbstractControl } from '@angular/forms'
import { scheduleErrors, toSchedule, type ScheduleValue } from './settings.ts'

const blank: ScheduleValue = {
  type: '',
  months: '',
  upfront: '',
  cliff_months: '',
  cliff_portion: '',
  vestings: '',
}
const errors = (value: Partial<ScheduleValue>) =>
  scheduleErrors({ value: { ...blank, ...value } } as AbstractControl)

test('a monthly schedule with a cliff and an upfront portion', () => {
  const value = {
    ...blank,
    type: 'monthly' as const,
    months: '47',
    upfront: '3/20',
    cliff_months: '12',
    cliff_portion: ' 1 / 5 ',
  }
  assert.equal(errors(value), null)
  assert.deepEqual(toSchedule(value), {
    type: 'monthly',
    months: 47,
    upfront: { numerator: '3', denominator: '20' },
    cliff: { months: 12, portion: { numerator: '1', denominator: '5' } },
  })
})

test('fixed dates, one per line', () => {
  const value = {
    ...blank,
    type: 'dated' as const,
    vestings: '2022-06-01 1000\n\n  2022-07-01   3000.5 ',
  }
  assert.equal(errors(value), null)
  assert.deepEqual(toSchedule(value), {
    type: 'dated',
    vestings: [
      { date: '2022-06-01', amount: '1000' },
      { date: '2022-07-01', amount: '3000.5' },
    ],
  })
})

test('flags each incomplete part', () => {
  assert.deepEqual(errors({ type: 'monthly', cliff_portion: '1/0' }), {
    months: true,
    cliff: true,
    fraction: true,
  })
  assert.deepEqual(errors({ type: 'dated', vestings: '2022-06-01' }), {
    vestings: true,
  })
  assert.equal(errors({ type: 'immediate', months: 'x' }), null)
})
