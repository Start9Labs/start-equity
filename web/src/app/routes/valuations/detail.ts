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
import { InfoCard, type InfoGroup } from '../../components/info-card'
import { OBJECT_FORM } from '../../components/object-form'
import { formatMoney } from '../../pipes/format'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'

@Component({
  template: `
    @if (valuation(); as valuation) {
      <header tuiHeader>
        <h2 tuiTitle>{{ title() }}</h2>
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
      <section [appInfoCard]="info()"></section>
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
  imports: [
    Documents,
    InfoCard,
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
  protected readonly info = computed((): InfoGroup[] => {
    const valuation = this.valuation()
    if (!valuation) return []
    const classId = valuation.stock_class_id
    return [
      {
        heading: 'Valuation',
        rows: [
          { label: 'Type', value: valuation.valuation_type },
          { label: 'Provider', value: valuation.provider ?? '' },
          { label: 'Effective', value: valuation.effective_date },
        ],
      },
      {
        heading: 'Price',
        rows: [
          {
            label: 'Stock class',
            value: this.service.classNames().get(classId) ?? classId,
            link: ['/stock-classes', classId],
          },
          {
            label: 'Price per share',
            value: formatMoney(valuation.price_per_share),
          },
        ],
      },
      {
        heading: 'Approval',
        rows: [
          { label: 'Board', value: valuation.board_approval_date ?? '' },
          {
            label: 'Stockholders',
            value: valuation.stockholder_approval_date ?? '',
          },
        ],
      },
    ]
  })

  protected edit(id: string) {
    this.dialogs
      .open(OBJECT_FORM, { data: { kind: 'valuation', id } })
      .subscribe()
  }
}
