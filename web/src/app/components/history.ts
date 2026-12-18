import { Component, computed, inject, input } from '@angular/core'
import {
  eventHistory,
  type CapTableEvent,
  type EventSubject,
} from '@start-equity/engine'
import { TuiTable } from '@taiga-ui/addon-table'
import { TuiIcon, TuiTitle } from '@taiga-ui/core'
import {
  TuiCardLarge,
  tuiCardOptionsProvider,
  TuiHeader,
} from '@taiga-ui/layout'
import { formatQuantity } from '../pipes/format'
import { transactionAttachmentLabel } from '../pipes/labels'
import { CapTableService } from '../services/cap-table.service'
import { SessionService } from '../services/session.service'
import { TransactionDocuments } from './documents'

const approvals = (tx: CapTableEvent): string =>
  [
    'board_approval_date' in tx &&
      tx.board_approval_date &&
      `Board ${tx.board_approval_date}`,
    'stockholder_approval_date' in tx &&
      tx.stockholder_approval_date &&
      `Stockholders ${tx.stockholder_approval_date}`,
  ]
    .filter(Boolean)
    .join(' · ')

/** A stock class's, plan's or the company's events through the selected date, with their approvals and documents. */
@Component({
  selector: 'app-event-history',
  template: `
    <header tuiHeader="body-l">
      <tui-icon icon="@tui.history" />
      <h3 tuiTitle>History</h3>
    </header>
    <table tuiTable class="g-table">
      <thead>
        <tr>
          <th tuiTh>Date</th>
          <th tuiTh>Event</th>
          <th tuiTh>Approved</th>
          @if (attachments()) {
            <th tuiTh></th>
          }
        </tr>
      </thead>
      <tbody>
        @for (row of rows(); track row.id) {
          <tr>
            <td tuiTd class="g-nowrap">{{ row.date }}</td>
            <td tuiTd data-label="Event">{{ row.event }}</td>
            <td tuiTd data-label="Approved" [class._empty]="!row.approved">
              {{ row.approved }}
            </td>
            @if (attachments()) {
              <td
                tuiTd
                class="g-num"
                [class._empty]="!admin() && !row.documentCount"
              >
                <app-transaction-documents
                  [transaction]="row"
                  [label]="row.label"
                />
              </td>
            }
          </tr>
        }
      </tbody>
    </table>
  `,
  styles: `
    :host._empty {
      display: none;
    }
  `,
  host: { '[class._empty]': '!rows().length' },
  providers: [
    tuiCardOptionsProvider({ space: 'compact', appearance: 'floating' }),
  ],
  hostDirectives: [TuiCardLarge],
  imports: [TransactionDocuments, TuiHeader, TuiIcon, TuiTable, TuiTitle],
})
export class EventHistory {
  private readonly capTable = inject(CapTableService)
  private readonly session = inject(SessionService)

  protected readonly admin = computed(
    () => this.session.user()?.role === 'admin',
  )
  protected readonly rows = computed(() => {
    const pkg = this.capTable.package()
    if (!pkg) return []
    const subject = this.subject()
    const name =
      subject.kind === 'stockClass'
        ? (this.capTable.classNames().get(subject.stockClassId) ??
          subject.stockClassId)
        : subject.kind === 'plan'
          ? (this.capTable.planNames().get(subject.planId) ?? subject.planId)
          : 'Company'
    return eventHistory(pkg, subject, this.capTable.asOf()).map(tx => ({
      id: tx.id,
      objectType: tx.object_type,
      date: tx.date,
      event: this.describe(tx),
      approved: approvals(tx),
      label: transactionAttachmentLabel(name, tx.object_type, tx.date),
      documentCount: this.capTable.transactionDocumentCount({
        id: tx.id,
        objectType: tx.object_type,
      }),
    }))
  })
  protected readonly attachments = computed(
    () => this.admin() || this.rows().some(row => row.documentCount),
  )

  public readonly subject = input.required<EventSubject>()

  private describe(tx: CapTableEvent): string {
    switch (tx.object_type) {
      case 'TX_STOCK_CLASS_SPLIT':
        return `Split ${formatQuantity(tx.split_ratio.numerator)} for ${formatQuantity(tx.split_ratio.denominator)}`
      case 'TX_STOCK_CLASS_CONVERSION_RATIO_ADJUSTMENT': {
        const { numerator, denominator } =
          tx.new_ratio_conversion_mechanism.ratio
        return `Conversion ratio ${formatQuantity(numerator)}:${formatQuantity(denominator)}`
      }
      case 'TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT':
      case 'TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT':
        return `Authorized shares ${formatQuantity(tx.new_shares_authorized)}`
      case 'TX_STOCK_PLAN_POOL_ADJUSTMENT':
        return `Reserved shares ${formatQuantity(tx.shares_reserved)}`
      case 'TX_STOCK_PLAN_RETURN_TO_POOL':
        return `Returned ${formatQuantity(tx.quantity)} retired shares of ${this.capTable.securities()?.get(tx.security_id)?.customId ?? tx.security_id}`
    }
  }
}
