import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dec } from '@start-equity/engine'
import {
  formatExerciseCost,
  formatMoney,
  formatQuantity,
} from './format-values.ts'

test('quantities retain precision above Number.MAX_SAFE_INTEGER', () => {
  assert.equal(
    formatQuantity(dec('12345678901234567890.123456789')),
    '12,345,678,901,234,567,890.123456789',
  )
})

test('quantities read OCF decimal strings', () => {
  assert.equal(formatQuantity('1234567.5'), '1,234,567.5')
  assert.equal(formatQuantity('0', '-'), '-')
})

test('an exercise cost retains fractional digits from both factors', () => {
  assert.equal(
    formatExerciseCost('0.0000000001', { amount: '0.1', currency: 'USD' }),
    '$0.00000000001',
  )
})

test('money retains every OCF decimal digit', () => {
  assert.equal(
    formatMoney({
      amount: '12345678901234567890.123456789',
      currency: 'USD',
    }),
    '$12,345,678,901,234,567,890.123456789',
  )
})
