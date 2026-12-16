import { Decimal } from '@start-equity/engine'

export type SortKey = string | number | Decimal | null | undefined

const empty = (key: SortKey) => key === null || key === undefined || key === ''
const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
})

/** Empty keys sort after populated keys in either direction. */
export function compareSortKeys(
  a: SortKey,
  b: SortKey,
  direction: 1 | -1,
): number {
  if (empty(a) || empty(b)) return Number(empty(a)) - Number(empty(b))
  if (a instanceof Decimal && b instanceof Decimal) return direction * a.cmp(b)
  if (typeof a === 'number' && typeof b === 'number') return direction * (a - b)
  return direction * collator.compare(String(a), String(b))
}
