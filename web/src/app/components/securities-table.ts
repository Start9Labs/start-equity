import { TitleCasePipe } from '@angular/common'
import { Component, computed, inject, input } from '@angular/core'
import { RouterLink } from '@angular/router'
import type { Security } from '@start-equity/engine'
import {
  TuiComparator,
  TuiTable,
  TuiTableDirective,
} from '@taiga-ui/addon-table'
import { TuiLink } from '@taiga-ui/core'
import { TuiBadge } from '@taiga-ui/kit'
import { TuiBlockStatus } from '@taiga-ui/layout'
import { QuantityPipe } from '../pipes/format'
import { KindPipe, StatusAppearancePipe } from '../pipes/labels'
import { CapTableService } from '../services/cap-table.service'

const ISSUANCE_TYPES = { RSA: 'RSA', FOUNDERS_STOCK: 'Founders’ stock' }

interface Row {
  security: Security
  holder: string
  instrument: string
}

@Component({
  selector: 'table[appSecurities]',
  template: `
    <thead>
      <tr>
        <th tuiTh [sorter]="byId">ID</th>
        <th tuiTh>Kind</th>
        @if (holder()) {
          <th tuiTh [sorter]="byHolder">Holder</th>
        }
        <th tuiTh>Instrument</th>
        <th tuiTh [sorter]="byDate">Issued</th>
        <th tuiTh class="g-num" [sorter]="byQuantity">Quantity</th>
        <th tuiTh class="g-num" [sorter]="byOutstanding">Outstanding</th>
        <th tuiTh class="g-num">Vested</th>
        <th tuiTh>Status</th>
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
          <td tuiTd data-label="Kind">{{ row.security.kind | kind }}</td>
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
          <td tuiTd class="g-num" data-label="Quantity">
            {{ row.security.quantity | quantity }} {{ row.security.currency }}
          </td>
          <td tuiTd class="g-num" data-label="Outstanding">
            {{ row.security.outstanding | quantity }}
            {{ row.security.currency }}
          </td>
          <td tuiTd class="g-num" data-label="Vested">
            @if (row.security.kind !== 'convertible') {
              {{ row.security.vested | quantity }}
            }
          </td>
          <td tuiTd data-label="Status">
            <span
              tuiBadge
              [appearance]="row.security.status | statusAppearance"
            >
              {{ row.security.status | titlecase }}
            </span>
          </td>
        </tr>
      } @empty {
        <tr>
          <td tuiTd [attr.colspan]="holder() ? 9 : 8">
            <tui-block-status>No securities.</tui-block-status>
          </td>
        </tr>
      }
    </tbody>
  `,
  host: { class: 'g-table', tuiTable: '' },
  hostDirectives: [TuiTableDirective],
  imports: [
    KindPipe,
    QuantityPipe,
    RouterLink,
    StatusAppearancePipe,
    TitleCasePipe,
    TuiBadge,
    TuiBlockStatus,
    TuiLink,
    TuiTable,
  ],
})
export class SecuritiesTable {
  private readonly service = inject(CapTableService)

  readonly securities = input.required<Security[]>({ alias: 'appSecurities' })
  readonly holder = input(true)

  protected readonly rows = computed((): Row[] =>
    this.securities().map(security => ({
      security,
      holder:
        this.service.stakeholders().get(security.stakeholderId)?.name
          .legal_name ?? security.stakeholderId,
      instrument: this.instrument(security),
    })),
  )

  protected readonly byId: TuiComparator<Row> = (a, b) =>
    a.security.customId.localeCompare(b.security.customId)
  protected readonly byHolder: TuiComparator<Row> = (a, b) =>
    a.holder.localeCompare(b.holder)
  protected readonly byDate: TuiComparator<Row> = (a, b) =>
    a.security.date.localeCompare(b.security.date)
  protected readonly byQuantity: TuiComparator<Row> = (a, b) =>
    a.security.quantity.comparedTo(b.security.quantity)
  protected readonly byOutstanding: TuiComparator<Row> = (a, b) =>
    a.security.outstanding.comparedTo(b.security.outstanding)

  private instrument({
    issuance,
    stockClassId,
    stockPlanId,
  }: Security): string {
    const plan = this.service.stockPlans().get(stockPlanId ?? '')
    const stockClass = this.service.stockClasses().get(stockClassId ?? '')
    switch (issuance.object_type) {
      case 'TX_CONVERTIBLE_ISSUANCE':
        return issuance.convertible_type === 'CONVERTIBLE_SECURITY'
          ? 'Convertible security'
          : issuance.convertible_type
      case 'TX_WARRANT_ISSUANCE':
        return 'Warrant'
      case 'TX_STOCK_ISSUANCE':
        return [
          stockClass?.name,
          issuance.issuance_type && ISSUANCE_TYPES[issuance.issuance_type],
          plan?.plan_name,
        ]
          .filter(Boolean)
          .join(' · ')
      default:
        return [
          issuance.option_grant_type ?? issuance.compensation_type,
          plan?.plan_name,
        ]
          .filter(Boolean)
          .join(' · ')
    }
  }
}
