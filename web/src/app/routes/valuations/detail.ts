import { Component, computed, inject, input } from '@angular/core'
import { objectName, type DocumentTarget } from '@start-equity/engine'
import {
  TuiButton,
  TuiDialogService,
  TuiLoader,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiBlockStatus, TuiHeader } from '@taiga-ui/layout'
import { Documents } from '../../components/documents'
import { OBJECT_FORM } from '../../components/object-form'
import { Tiles, type Tile } from '../../components/tiles'
import { formatMoney } from '../../pipes/format'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'

@Component({
  template: `
    @if (valuation(); as valuation) {
      <header tuiHeader>
        <hgroup tuiTitle>
          <h2>{{ title() }}</h2>
          @if (valuation.provider) {
            <span tuiSubtitle>By {{ valuation.provider }}</span>
          }
        </hgroup>
        @if (admin()) {
          <aside tuiAccessories>
            <button
              tuiButton
              appearance="secondary"
              size="s"
              (click)="edit(valuation.id)"
            >
              Edit
            </button>
          </aside>
        }
      </header>
      <section [appTiles]="tiles()"></section>
      <app-documents title="Documents" [target]="documentTarget()" />
    } @else if (service.package()) {
      <tui-block-status size="l">
        <h2>No such valuation</h2>
      </tui-block-status>
    } @else if (service.error(); as error) {
      <tui-block-status size="l">
        <h2>The cap table couldn't be loaded</h2>
        <span>{{ error }}</span>
      </tui-block-status>
    } @else {
      <tui-loader size="l" />
    }
  `,
  styles: `
    section {
      margin-block-end: 1rem;
    }
  `,
  imports: [
    Documents,
    Tiles,
    TuiBlockStatus,
    TuiButton,
    TuiHeader,
    TuiLoader,
    TuiTitle,
  ],
})
export default class ValuationDetail {
  private readonly dialogs = inject(TuiDialogService)
  private readonly session = inject(SessionService)
  protected readonly service = inject(CapTableService)
  protected readonly admin = computed(
    () => this.session.user()?.role === 'admin',
  )

  public readonly id = input.required<string>()

  protected readonly valuation = computed(() =>
    this.service.package()?.valuations.find(v => v.id === this.id()),
  )
  protected readonly title = computed(() => {
    const valuation = this.valuation()
    return valuation ? objectName('valuation', valuation) : ''
  })
  protected readonly documentTarget = computed((): DocumentTarget => ({
    kind: 'valuation',
    valuationId: this.id(),
  }))
  protected readonly tiles = computed((): Tile[] => {
    const valuation = this.valuation()
    if (!valuation) return []
    return [
      {
        label: 'Price per share',
        value: formatMoney(valuation.price_per_share),
      },
      {
        label: 'Stock class',
        value:
          this.service.classNames().get(valuation.stock_class_id) ??
          valuation.stock_class_id,
      },
      { label: 'Effective', value: valuation.effective_date },
      ...(valuation.board_approval_date
        ? [{ label: 'Board approval', value: valuation.board_approval_date }]
        : []),
      { label: 'Type', value: valuation.valuation_type },
    ]
  })

  protected edit(id: string) {
    this.dialogs
      .open(OBJECT_FORM, { data: { kind: 'valuation', id } })
      .subscribe()
  }
}
