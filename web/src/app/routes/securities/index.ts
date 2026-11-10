import { Component, computed, inject } from '@angular/core'
import { TuiLoader, TuiTitle, TuiIcon } from '@taiga-ui/core'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { SecuritiesTable } from '../../components/securities-table'
import { CapTableService } from '../../services/cap-table.service'

@Component({
  template: `
    @if (service.snapshot(); as s) {
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.scroll-text" />
          <h3 tuiTitle>Securities</h3>
        </header>
        <table [appSecurities]="securities()"></table>
      </div>
    } @else if (service.error(); as error) {
      <tui-block-status size="l">
        <h2>The cap table couldn't be computed</h2>
        <span>{{ error }}</span>
      </tui-block-status>
    } @else {
      <tui-loader size="l" />
    }
  `,
  imports: [
    TuiIcon,
    SecuritiesTable,
    TuiBlockStatus,
    TuiCardLarge,
    TuiHeader,
    TuiLoader,
    TuiTitle,
  ],
})
export default class Securities {
  protected readonly service = inject(CapTableService)

  protected readonly securities = computed(() =>
    [...(this.service.snapshot()?.securities.values() ?? [])].sort((a, b) =>
      a.date.localeCompare(b.date),
    ),
  )
}
