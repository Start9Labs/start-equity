import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatMoney } from './money.ts'

test('money retains every OCF decimal digit', () => {
  assert.equal(
    formatMoney({
      amount: '12345678901234567890.123456789',
      currency: 'USD',
    }),
    '$12,345,678,901,234,567,890.123456789',
  )
})

test('money uses its currency’s symbol and minimum digits', () => {
  assert.equal(formatMoney({ amount: '0.385', currency: 'USD' }), '$0.385')
  assert.equal(formatMoney({ amount: '0.1', currency: 'USD' }), '$0.10')
  assert.equal(formatMoney({ amount: '0.1', currency: 'EUR' }), '€0.10')
})
