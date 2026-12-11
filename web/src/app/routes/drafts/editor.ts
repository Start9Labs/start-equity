import { Component, inject, input } from '@angular/core'
import { isDraftKind } from '@start-equity/engine'
import { TuiLoader } from '@taiga-ui/core'
import { TuiBlockStatus } from '@taiga-ui/layout'
import { CapTableService } from '../../services/cap-table.service'
import { DraftsService } from '../../services/drafts.service'
import { DraftForm } from './form'

@Component({
  template: `
    @let error = drafts.error() || capTable.error();
    @if (error) {
      <tui-block-status size="l">
        <h2>The draft couldn't be opened</h2>
        <span>{{ error }}</span>
      </tui-block-status>
    } @else if (!capTable.package() || !drafts.drafts()) {
      <tui-loader size="l" />
    } @else if (id() ? !drafts.byId().has(id()) : !isDraftKind(kind())) {
      <tui-block-status size="l"><h2>No such draft</h2></tui-block-status>
    } @else {
      @for (key of [id() || kind()]; track key) {
        <app-draft-form />
      }
    }
  `,
  imports: [DraftForm, TuiBlockStatus, TuiLoader],
})
export default class DraftEditor {
  protected readonly capTable = inject(CapTableService)
  protected readonly drafts = inject(DraftsService)

  protected readonly isDraftKind = isDraftKind

  public readonly id = input('')
  public readonly kind = input('')

  constructor() {
    void this.drafts.refresh()
  }
}
