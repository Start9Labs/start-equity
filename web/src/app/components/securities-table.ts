import { TitleCasePipe } from '@angular/common'
import { Component, computed, inject, input } from '@angular/core'
import { RouterLink } from '@angular/router'
import { dec, type SecurityView } from '@start-equity/engine'
import { TuiTable, TuiTableDirective } from '@taiga-ui/addon-table'
import { TuiLink } from '@taiga-ui/core'
import { TuiBadge } from '@taiga-ui/kit'
import { TuiBlockStatus } from '@taiga-ui/layout'
import { formatQuantity } from '../pipes/format'
import { kindLabel, StatusAppearancePipe } from '../pipes/labels'
import { CapTableService } from '../services/cap-table.service'
import { matches } from './search'
import { SortBy } from './sort'

interface Row {
  security: SecurityView
  holder: string
  instrument: string
  kind: string
  status: string
  quantity: string
  outstanding: string
  vested: string
}

const titleCase = new TitleCasePipe()

@Component({
  selector: 'table[appSecurities]',
  template: `
    <thead>
      <tr>
        <th tuiTh [sorter]="byId | sortBy">ID</th>
        <th tuiTh [sorter]="byKind | sortBy">Kind</th>
        @if (holder()) {
          <th tuiTh [sorter]="byHolder | sortBy">Holder</th>
        }
        <th tuiTh [sorter]="byInstrument | sortBy">Instrument</th>
        <th tuiTh [sorter]="byDate | sortBy">Issued</th>
        <th tuiTh class="g-num" [sorter]="byQuantity | sortBy">Quantity</th>
        <th tuiTh class="g-num" [sorter]="byOutstanding | sortBy">
          Outstanding
        </th>
        <th tuiTh class="g-num" [sorter]="byVested | sortBy">Vested</th>
        <th tuiTh [sorter]="byStatus | sortBy">Status</th>
      </tr>
    </thead>
    <tbody>
      @for (row of rows() | tuiTableSort; track row.security.id) {
        <tr>
          <td tuiTd>
            <a tuiLink [routerLink]="['/securities', row.security.id]">
              {{ row.security.customId }}
            </a>
          </td>
          <td tuiTd data-label="Kind">{{ row.kind }}</td>
          @if (holder()) {
            <td tuiTd data-label="Holder">
              <a
                tuiLink
                [routerLink]="['/stakeholders', row.security.stakeholderId]"
              >
                {{ row.holder }}
              </a>
            </td>
          }
          <td tuiTd data-label="Instrument">{{ row.instrument }}</td>
          <td tuiTd data-label="Issued">{{ row.security.date }}</td>
          <td tuiTd class="g-num" data-label="Quantity">{{ row.quantity }}</td>
          <td tuiTd class="g-num" data-label="Outstanding">
            {{ row.outstanding }}
          </td>
          <td tuiTd class="g-num" data-label="Vested">{{ row.vested }}</td>
          <td tuiTd data-label="Status">
            <span
              tuiBadge
              [appearance]="row.security.status | statusAppearance"
            >
              {{ row.status }}
            </span>
          </td>
        </tr>
      } @empty {
        <tr>
          <td tuiTd [attr.colspan]="holder() ? 9 : 8">
            <tui-block-status>
              {{ search().trim() ? 'No matches.' : 'No securities.' }}
            </tui-block-status>
          </td>
        </tr>
      }
    </tbody>
  `,
  host: { class: 'g-table', tuiTable: '' },
  hostDirectives: [TuiTableDirective],
  imports: [
    RouterLink,
    SortBy,
    StatusAppearancePipe,
    TuiBadge,
    TuiBlockStatus,
    TuiLink,
    TuiTable,
  ],
})
export class SecuritiesTable {
  private readonly service = inject(CapTableService)

  public readonly securities = input.required<SecurityView[]>({
    alias: 'appSecurities',
  })
  public readonly holder = input(true)
  public readonly search = input('')

  private readonly displayed = computed((): Row[] =>
    this.securities().map(security => {
      const amount = (value: string) =>
        [formatQuantity(value), security.currency].filter(Boolean).join(' ')
      return {
        security,
        holder:
          this.service.stakeholders().get(security.stakeholderId)?.name
            .legal_name ?? security.stakeholderId,
        instrument: this.instrument(security),
        kind: kindLabel(security.kind),
        status: titleCase.transform(security.status),
        quantity: amount(security.quantity),
        outstanding: amount(security.outstanding),
        vested:
          security.kind === 'convertible'
            ? ''
            : formatQuantity(security.vested),
      }
    }),
  )

  protected readonly rows = computed(() => {
    const search = this.search()
    const displayed = this.displayed()
    return search.trim()
      ? displayed.filter(row =>
          matches(
            search,
            row.security.customId,
            row.kind,
            this.holder() ? row.holder : '',
            row.instrument,
            row.security.date,
            row.quantity,
            row.outstanding,
            row.vested,
            row.status,
          ),
        )
      : displayed
  })

  protected readonly byId = (r: Row) => r.security.customId
  protected readonly byKind = (r: Row) => r.kind
  protected readonly byHolder = (r: Row) => r.holder
  protected readonly byInstrument = (r: Row) => r.instrument
  protected readonly byDate = (r: Row) => r.security.date
  protected readonly byQuantity = (r: Row) => dec(r.security.quantity)
  protected readonly byOutstanding = (r: Row) => dec(r.security.outstanding)
  protected readonly byVested = (r: Row) =>
    r.vested ? dec(r.security.vested) : null
  protected readonly byStatus = (r: Row) => r.status

  private instrument({
    instrumentType,
    kind,
    stockClassId,
    stockPlanId,
  }: SecurityView): string {
    const plan = this.service.planNames().get(stockPlanId ?? '')
    switch (kind) {
      case 'convertible':
        return instrumentType === 'CONVERTIBLE_SECURITY'
          ? 'Convertible security'
          : (instrumentType ?? '')
      case 'warrant':
        return 'Warrant'
      case 'stock':
        return [
          this.service.classNames().get(stockClassId ?? ''),
          instrumentType === 'FOUNDERS_STOCK'
            ? 'Founders’ stock'
            : instrumentType,
          plan,
        ]
          .filter(Boolean)
          .join(' · ')
      case 'equity_compensation':
        return [instrumentType, plan].filter(Boolean).join(' · ')
    }
  }
}
