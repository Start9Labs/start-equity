import { Component, inject, input } from '@angular/core'
import { TuiLoader } from '@taiga-ui/core'
import { TuiBlockStatus } from '@taiga-ui/layout'
import { CapTableService } from '../../services/cap-table.service'
import { RoundsService } from '../../services/rounds.service'
import { RoundForm } from './form'

@Component({
  template: `
    @let error = rounds.error() || capTable.error();
    @if (error) {
      <tui-block-status size="l">
        <h2>The pro forma couldn't be opened</h2>
        <span>{{ error }}</span>
      </tui-block-status>
    } @else if (
      !capTable.package() ||
      !rounds.rounds() ||
      (id() && !rounds.byId().has(+id()) && rounds.loading())
    ) {
      <tui-loader size="l" />
    } @else if (id() && !rounds.byId().has(+id())) {
      <tui-block-status size="l"><h2>No such pro forma</h2></tui-block-status>
    } @else {
      @for (key of [id()]; track key) {
        <app-round-form />
      }
    }
  `,
  imports: [RoundForm, TuiBlockStatus, TuiLoader],
})
export default class RoundEditor {
  protected readonly capTable = inject(CapTableService)
  protected readonly rounds = inject(RoundsService)

  public readonly id = input('')

  constructor() {
    this.rounds.refresh()
  }
}
