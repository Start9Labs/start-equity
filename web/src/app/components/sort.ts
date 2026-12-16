import { inject, Pipe } from '@angular/core'
import { TuiTableDirective, type TuiComparator } from '@taiga-ui/addon-table'

import { compareSortKeys, type SortKey } from './sort-keys'

@Pipe({ name: 'sortBy' })
export class SortBy {
  private readonly table = inject(TuiTableDirective)

  transform<T, Args extends unknown[]>(
    key: (row: T, ...args: Args) => SortKey,
    ...args: Args
  ): TuiComparator<T> {
    return (a, b) => {
      const direction = this.table.direction()
      // tuiTableSort applies the direction to this result.
      return (
        direction * compareSortKeys(key(a, ...args), key(b, ...args), direction)
      )
    }
  }
}
