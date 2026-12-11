import { TitleCasePipe } from '@angular/common'
import { Component, computed, inject, input } from '@angular/core'
import { RouterLink } from '@angular/router'
import {
  dec,
  type SecurityTransaction,
  type SecurityView,
} from '@start-equity/engine'
import { TuiTable } from '@taiga-ui/addon-table'
import { TuiLink, TuiLoader, TuiTitle, TuiIcon } from '@taiga-ui/core'
import { TuiBadge } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { Tiles, type Tile } from '../../components/tiles'
import { formatMoney, formatQuantity, QuantityPipe } from '../../pipes/format'
import {
  KindPipe,
  StatusAppearancePipe,
  TransactionTypePipe,
} from '../../pipes/labels'
import { CapTableService } from '../../services/cap-table.service'

@Component({
  template: `
    @if (security(); as security) {
      <header tuiHeader>
        <hgroup tuiTitle>
          <h2>
            {{ security.customId }}
            <span tuiBadge [appearance]="security.status | statusAppearance">
              {{ security.status | titlecase }}
            </span>
          </h2>
          <span tuiSubtitle>
            {{ security.kind | kind }} held by
            <a tuiLink [routerLink]="['/stakeholders', security.stakeholderId]">
              {{ holder() }}
            </a>
            · issued {{ security.date }}
          </span>
        </hgroup>
      </header>
      <section [appTiles]="tiles()"></section>

      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.history" />
          <h3 tuiTitle>History</h3>
        </header>
        <table tuiTable class="g-table">
          @let full = service.snapshot();
          <thead>
            <tr>
              <th tuiTh>Date</th>
              <th tuiTh>Transaction</th>
              <th tuiTh class="g-num">Amount</th>
              @if (full) {
                <th tuiTh>Details</th>
              }
              <th tuiTh>Related</th>
            </tr>
          </thead>
          <tbody>
            @for (row of history(); track row.id) {
              <tr>
                <td tuiTd>{{ row.date }}</td>
                <td tuiTd data-label="Transaction">
                  {{ row.objectType | transactionType }}
                </td>
                <td tuiTd class="g-num" data-label="Amount">
                  {{ row.amount }}
                </td>
                @if (full) {
                  <td tuiTd data-label="Details">{{ row.details }}</td>
                }
                <td tuiTd data-label="Related">
                  @for (link of row.related; track link.id) {
                    <a tuiLink [routerLink]="['/securities', link.id]">
                      {{ link.label }}
                    </a>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>

      @if (security.schedule.length > 1) {
        <div tuiCardLarge="compact" appearance="floating">
          <header tuiHeader="body-l">
            <tui-icon icon="@tui.calendar-clock" />
            <h3 tuiTitle>Vesting schedule</h3>
          </header>
          <table tuiTable class="g-table">
            <thead>
              <tr>
                <th tuiTh>Date</th>
                <th tuiTh class="g-num">Vests</th>
                <th tuiTh class="g-num">Cumulative</th>
              </tr>
            </thead>
            <tbody>
              @for (tranche of schedule(); track $index) {
                <tr>
                  <td tuiTd>{{ tranche.date }}</td>
                  <td tuiTd class="g-num" data-label="Vests">
                    {{ tranche.quantity | quantity }}
                  </td>
                  <td tuiTd class="g-num" data-label="Cumulative">
                    {{ tranche.cumulative | quantity }}
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    } @else if (service.securities()) {
      <tui-block-status size="l">
        <h2>No such security</h2>
      </tui-block-status>
    } @else if (service.error(); as error) {
      <tui-block-status size="l">
        <h2>The cap table couldn't be computed</h2>
        <span>{{ error }}</span>
      </tui-block-status>
    } @else {
      <tui-loader size="l" />
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }

    h2 {
      display: flex;
      gap: 0.75rem;
      align-items: center;
    }

    td a + a::before {
      content: ', ';
    }
  `,
  imports: [
    TuiIcon,
    KindPipe,
    QuantityPipe,
    RouterLink,
    StatusAppearancePipe,
    Tiles,
    TitleCasePipe,
    TransactionTypePipe,
    TuiBadge,
    TuiBlockStatus,
    TuiCardLarge,
    TuiHeader,
    TuiLink,
    TuiLoader,
    TuiTable,
    TuiTitle,
  ],
})
export default class SecurityDetail {
  protected readonly service = inject(CapTableService)

  public readonly id = input.required<string>()

  protected readonly security = computed(() =>
    this.service.securities()?.get(this.id()),
  )

  protected readonly holder = computed(() => {
    const security = this.security()
    return (
      security &&
      (this.service.stakeholders().get(security.stakeholderId)?.name
        .legal_name ??
        security.stakeholderId)
    )
  })

  protected readonly tiles = computed((): Tile[] => {
    const security = this.security()
    if (!security) return []
    const { currency, price, stockClassId, stockPlanId } = security
    const amount = (value: string) =>
      `${formatQuantity(value)}${currency ? ` ${currency}` : ''}`
    const counters = (
      [
        ['transferred', 'Transferred'],
        ['cancelled', 'Cancelled'],
        ['repurchased', 'Repurchased'],
        ['exercised', 'Exercised'],
      ] as const
    ).filter(([key]) => !dec(security[key]).isZero())
    return [
      { label: 'Quantity', value: amount(security.quantity) },
      { label: 'Outstanding', value: amount(security.outstanding) },
      ...counters.map(([key, label]) => ({
        label,
        value: amount(security[key]),
      })),
      ...(security.kind === 'convertible'
        ? []
        : [
            { label: 'Vested', value: formatQuantity(security.vested) },
            { label: 'Unvested', value: formatQuantity(security.unvested) },
          ]),
      ...(price
        ? [
            {
              label:
                security.kind === 'stock' ? 'Share price' : 'Exercise price',
              value: formatMoney(price),
            },
          ]
        : []),
      ...(stockClassId
        ? [
            {
              label: 'Stock class',
              value:
                this.service.classNames().get(stockClassId) ?? stockClassId,
            },
          ]
        : []),
      ...(stockPlanId
        ? [
            {
              label: 'Plan',
              value: this.service.planNames().get(stockPlanId) ?? stockPlanId,
            },
          ]
        : []),
    ]
  })

  protected readonly history = computed(() => {
    const security = this.security()
    if (!security) return []
    const securities = this.service.securities()
    const raw = this.service.snapshot()?.securities.get(security.id)
    const details = new Map(raw?.transactions.map(tx => [tx.id, detailsOf(tx)]))
    return [...security.history]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(({ id, date, objectType, amount, relatedIds }) => ({
        id,
        date,
        objectType,
        amount: formatAmount(amount),
        details: details.get(id),
        related: relatedIds.map(id => ({
          id,
          label: securities?.get(id)?.customId ?? id,
        })),
      }))
  })

  protected readonly schedule = computed(() => {
    const security = this.security()
    if (!security) return []
    let cumulative = dec(0)
    return security.schedule.map(tranche => {
      cumulative = cumulative.plus(tranche.quantity)
      return { ...tranche, cumulative }
    })
  })
}

function formatAmount(
  amount: SecurityView['history'][number]['amount'],
): string {
  if (!amount) return ''
  if ('money' in amount) return formatMoney(amount.money)
  return `${formatQuantity(amount.quantity)}${amount.currency ? ` ${amount.currency}` : ''}`
}

function detailsOf(tx: SecurityTransaction): string {
  return [
    'reason_text' in tx ? tx.reason_text : undefined,
    'consideration_text' in tx ? tx.consideration_text : undefined,
    'vesting_condition_id' in tx
      ? `Condition ${tx.vesting_condition_id}`
      : undefined,
    ...(tx.comments ?? []),
  ]
    .filter(Boolean)
    .join(' · ')
}
