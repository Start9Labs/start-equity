import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hasDistinctOptionLabels } from './select-labels.ts'

test('native options need distinct labels even when their IDs differ', () => {
  const items = ['class-1', 'class-2']
  assert.equal(
    hasDistinctOptionLabels(items, () => 'Common'),
    false,
  )
  assert.equal(
    hasDistinctOptionLabels(items, id => id),
    true,
  )
})

test('a blank label conflicts with the native placeholder, not a blank ID', () => {
  assert.equal(
    hasDistinctOptionLabels(['class-1'], () => ''),
    false,
  )
  assert.equal(
    hasDistinctOptionLabels([''], () => 'None'),
    true,
  )
})
