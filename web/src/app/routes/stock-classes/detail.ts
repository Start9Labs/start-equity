import { TitleCasePipe } from '@angular/common'
import { Component, computed, inject, input } from '@angular/core'
import {
  participationCap,
  ratioConversionRight,
  type DocumentTarget,
} from '@start-equity/engine'
import {
  TuiButton,
  TuiDialogService,
  TuiDropdown,
  TuiLoader,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiBlockStatus, TuiHeader } from '@taiga-ui/layout'
import { Documents } from '../../components/documents'
import { OBJECT_FORM } from '../../components/object-form'
import { Tiles, type Tile } from '../../components/tiles'
import {
  formatAuthorized,
  formatMoney,
  formatQuantity,
} from '../../pipes/format'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'
import { ClassActions } from './actions'

@Component({
  template: `
    @if (stockClass(); as stockClass) {
      <header tuiHeader>
        <h2 tuiTitle>{{ stockClass.name }}</h2>
        @if (admin()) {
          <aside tuiAccessories>
            <button
              tuiButton
              appearance="secondary"
              size="s"
              (click)="edit(stockClass.id)"
            >
              Edit
            </button>
            <button
              tuiButton
              appearance="secondary"
              size="s"
              tuiDropdown
              tuiDropdownAlign="end"
              tuiDropdownAuto
            >
              Actions
              <app-class-actions
                *tuiDropdown="let close"
                [classId]="stockClass.id"
                (click)="close()"
              />
            </button>
          </aside>
        }
      </header>
      <section [appTiles]="tiles()"></section>
      <app-documents [target]="documentTarget()" />
    } @else if (service.package()) {
      <tui-block-status size="l">
        <h2>No such stock class</h2>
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
    ClassActions,
    Documents,
    Tiles,
    TuiBlockStatus,
    TuiButton,
    TuiDropdown,
    TuiHeader,
    TuiLoader,
    TuiTitle,
  ],
})
export default class StockClassDetail {
  private readonly dialogs = inject(TuiDialogService)
  private readonly session = inject(SessionService)
  protected readonly service = inject(CapTableService)
  protected readonly admin = computed(
    () => this.session.user()?.role === 'admin',
  )

  public readonly id = input.required<string>()

  protected readonly stockClass = computed(() =>
    this.service.stockClasses().get(this.id()),
  )
  protected readonly documentTarget = computed((): DocumentTarget => ({
    kind: 'stockClass',
    stockClassId: this.id(),
  }))
  protected readonly tiles = computed((): Tile[] => {
    const stockClass = this.stockClass()
    if (!stockClass) return []
    const state = this.service.snapshot()?.stockClasses.get(this.id())
    const convertsTo =
      ratioConversionRight(stockClass)?.converts_to_stock_class_id
    const preference = stockClass.liquidation_preference_multiple
    const cap = participationCap(stockClass.participation_cap_multiple)
    let participation = ''
    if (stockClass.class_type === 'PREFERRED') {
      if (cap === undefined) participation = 'Non-participating'
      else if (cap.valid)
        participation = `Capped at ${formatQuantity(cap.value)}×`
      else participation = `Invalid cap (${cap.value}×)`
    }
    const tiles: Tile[] = [
      ...(state
        ? [
            { label: 'Authorized', value: formatAuthorized(state.authorized) },
            { label: 'Outstanding', value: formatQuantity(state.outstanding) },
            {
              label: 'As converted',
              value: formatQuantity(state.asConverted),
            },
          ]
        : []),
      {
        label: 'Type',
        value: new TitleCasePipe().transform(stockClass.class_type),
      },
      {
        label: 'Price per share',
        value: formatMoney(stockClass.price_per_share),
      },
      { label: 'Par value', value: formatMoney(stockClass.par_value) },
      {
        label: 'Votes per share',
        value: formatQuantity(stockClass.votes_per_share),
      },
      { label: 'Seniority', value: formatQuantity(stockClass.seniority) },
      {
        label: 'Liquidation preference',
        value: preference === undefined ? '' : `${formatQuantity(preference)}×`,
      },
      { label: 'Participation', value: participation },
      ...(convertsTo
        ? [
            {
              label: 'Converts into',
              value: this.service.classNames().get(convertsTo) ?? convertsTo,
              link: ['/stock-classes', convertsTo],
            },
          ]
        : []),
      ...(convertsTo && state
        ? [
            {
              label: 'Conversion ratio',
              value: `${formatQuantity(state.conversionRatio.numerator)}:${formatQuantity(state.conversionRatio.denominator)}`,
            },
          ]
        : []),
      { label: 'Certificate prefix', value: stockClass.default_id_prefix },
      {
        label: 'Initial authorized shares',
        value: formatAuthorized(stockClass.initial_shares_authorized),
      },
      {
        label: 'Board approval',
        value: stockClass.board_approval_date ?? '',
      },
      {
        label: 'Stockholder approval',
        value: stockClass.stockholder_approval_date ?? '',
      },
    ]
    return tiles.filter(tile => tile.value)
  })

  protected edit(id: string) {
    this.dialogs
      .open(OBJECT_FORM, { data: { kind: 'stockClass', id } })
      .subscribe()
  }
}
