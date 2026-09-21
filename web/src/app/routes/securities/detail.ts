import { TitleCasePipe } from '@angular/common'
import { Component, computed, inject, input } from '@angular/core'
import { RouterLink } from '@angular/router'
import type { Security, SecurityTransaction } from '@start-equity/engine'
import { TuiTable } from '@taiga-ui/addon-table'
import { TuiLink, TuiLoader, TuiTitle } from '@taiga-ui/core'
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

interface HistoryRow {
  transaction: SecurityTransaction
  amount: string
  details: string
  related: { id: string; label: string }[]
}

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
          <h3 tuiTitle>History</h3>
        </header>
        <table tuiTable class="g-table">
          <thead>
            <tr>
              <th tuiTh>Date</th>
              <th tuiTh>Transaction</th>
              <th tuiTh class="g-num">Amount</th>
              <th tuiTh>Details</th>
              <th tuiTh>Related</th>
            </tr>
          </thead>
          <tbody>
            @for (row of history(); track row.transaction.id) {
              <tr>
                <td tuiTd>{{ row.transaction.date }}</td>
                <td tuiTd data-label="Transaction">
                  {{ row.transaction.object_type | transactionType }}
                </td>
                <td tuiTd class="g-num" data-label="Amount">
                  {{ row.amount }}
                </td>
                <td tuiTd data-label="Details">{{ row.details }}</td>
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
            <h3 tuiTitle>Vesting schedule</h3>
          </header>
          <table tuiTable class="g-table">
            <thead>
              <tr>
                <th tuiTh>Date</th>
                <th tuiTh class="g-num">Vests</th>
                <th tuiTh class="g-num">Cumulative</th>
                <th tuiTh>Status</th>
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
                  <td tuiTd data-label="Status">
                    <span
                      tuiBadge
                      [appearance]="tranche.vested ? 'positive' : 'neutral'"
                    >
                      {{ tranche.vested ? 'Vested' : 'Unvested' }}
                    </span>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    } @else if (service.snapshot()) {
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
      display: grid;
      gap: 1.5rem;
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

  readonly id = input.required<string>()

  protected readonly security = computed(() =>
    this.service.snapshot()?.securities.get(this.id()),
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
    const { issuance, currency } = security
    const amount = (value: Security['quantity']) =>
      `${formatQuantity(value)}${currency ? ` ${currency}` : ''}`
    const price =
      'share_price' in issuance
        ? { label: 'Share price', value: formatMoney(issuance.share_price) }
        : 'exercise_price' in issuance && issuance.exercise_price
          ? {
              label: 'Exercise price',
              value: formatMoney(issuance.exercise_price),
            }
          : undefined
    const counters = (
      [
        ['transferred', 'Transferred'],
        ['cancelled', 'Cancelled'],
        ['repurchased', 'Repurchased'],
        ['exercised', 'Exercised'],
      ] as const
    ).filter(([key]) => !security[key].isZero())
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
      ...(price ? [price] : []),
      ...('stock_class_id' in issuance && issuance.stock_class_id
        ? [
            {
              label: 'Stock class',
              value:
                this.service.stockClasses().get(issuance.stock_class_id)
                  ?.name ?? issuance.stock_class_id,
            },
          ]
        : []),
      ...(security.stockPlanId
        ? [
            {
              label: 'Plan',
              value:
                this.service.stockPlans().get(security.stockPlanId)
                  ?.plan_name ?? security.stockPlanId,
            },
          ]
        : []),
    ]
  })

  protected readonly history = computed((): HistoryRow[] => {
    const security = this.security()
    if (!security) return []
    const securities = this.service.snapshot()!.securities
    return [...security.transactions]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(transaction => ({
        transaction,
        amount: amountOf(transaction, security.currency),
        details: detailsOf(transaction),
        related: relatedIds(transaction).map(id => ({
          id,
          label: securities.get(id)?.customId ?? id,
        })),
      }))
  })

  protected readonly schedule = computed(() => {
    const security = this.security()
    if (!security) return []
    const asOf = this.service.asOf()
    let cumulative = security.quantity.minus(security.quantity)
    return security.schedule.map(tranche => {
      cumulative = cumulative.plus(tranche.quantity)
      return { ...tranche, cumulative, vested: tranche.date <= asOf }
    })
  })
}

function amountOf(tx: SecurityTransaction, currency?: string): string {
  const suffix = currency ? ` ${currency}` : ''
  if ('investment_amount' in tx) return formatMoney(tx.investment_amount)
  if ('amount' in tx && typeof tx.amount === 'object')
    return formatMoney(tx.amount)
  if ('quantity_converted' in tx && tx.quantity_converted) {
    return `${Number(tx.quantity_converted).toLocaleString('en-US')}${suffix}`
  }
  if ('quantity' in tx && typeof tx.quantity === 'string') {
    return Number(tx.quantity).toLocaleString('en-US')
  }
  return ''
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

function relatedIds(tx: SecurityTransaction): string[] {
  return [
    ...('resulting_security_ids' in tx &&
    Array.isArray(tx.resulting_security_ids)
      ? tx.resulting_security_ids
      : []),
    ...('balance_security_id' in tx && tx.balance_security_id
      ? [tx.balance_security_id]
      : []),
  ]
}
