import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dec } from '@start-equity/engine'
import { compareSortKeys } from './sort-keys.ts'

test('blank cells stay after populated cells when sorting either way', () => {
  const keys = [null, dec('10.1'), '', dec('2.9'), undefined]
  assert.deepEqual(
    [...keys].sort((a, b) => compareSortKeys(a, b, 1)),
    [dec('2.9'), dec('10.1'), null, '', undefined],
  )
  assert.deepEqual(
    [...keys].sort((a, b) => compareSortKeys(a, b, -1)),
    [dec('10.1'), dec('2.9'), null, '', undefined],
  )
})

test('decimal sort preserves precision beyond floating point', () => {
  assert.ok(
    compareSortKeys(dec('9007199254740993.01'), dec('9007199254740993.1'), 1) <
      0,
  )
})

test('security IDs sort naturally and ignore case', () => {
  assert.ok(compareSortKeys('cs-2', 'CS-10', 1) < 0)
  assert.equal(compareSortKeys('cs-2', 'CS-2', 1), 0)
})
