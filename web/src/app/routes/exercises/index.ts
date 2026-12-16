import { TitleCasePipe } from '@angular/common'
import { Component, computed, inject, input } from '@angular/core'
import { RouterLink } from '@angular/router'
import { TuiTable } from '@taiga-ui/addon-table'
import {
  TuiButton,
  TuiDialogService,
  TuiIcon,
  TuiLink,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiBadge, TuiFade, TuiSkeleton } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { dec, exerciseCost } from '@start-equity/engine'
import { matches, Search, searchText } from '../../components/search'
import { SortBy } from '../../components/sort'
import { formatMoney, formatQuantity } from '../../pipes/format'
import { formatExerciseCost } from '../../pipes/format-values'
import { CapTableService } from '../../services/cap-table.service'
import { ExercisesService } from '../../services/exercises.service'
import { SessionService } from '../../services/session.service'
import { DECIDE, type DecideData } from './decide'

const STATUS_APPEARANCE = {
  pending: 'warning',
  approved: 'positive',
  rejected: 'negative',
} as const

type Row = ReturnType<Exercises['rows']>[number]

/** Holders' exercise requests, pending first; admins approve or reject them. */
@Component({
  template: `
    <div tuiCardLarge="compact" appearance="floating">
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.hand-coins" />
        <h3 tuiTitle>Exercise requests</h3>
        <aside tuiAccessories><app-search [q]="q()" /></aside>
      </header>
      @if (exercises.error()) {
        <div tuiNotification appearance="negative">
          The requests couldn't be loaded.
        </div>
      }
      @let basedOn = capTable.packageSeq();
      <table
        tuiTable
        class="g-table"
        [tuiSkeleton]="exercises.loading() && !rows().length"
      >
        <thead>
          <tr>
            <th tuiTh [sorter]="byRequested | sortBy">Requested</th>
            <th tuiTh [sorter]="bySecurity | sortBy">Security</th>
            <th tuiTh [sorter]="byHolder | sortBy">Holder</th>
            <th tuiTh class="g-num" [sorter]="byOptions | sortBy">Options</th>
            <th tuiTh class="g-num" [sorter]="byCost | sortBy">Cost</th>
            <th tuiTh [sorter]="byPayment | sortBy">Paying by</th>
            <th tuiTh [sorter]="byStatus | sortBy">Status</th>
            @if (admin()) {
              <th tuiTh></th>
            }
          </tr>
        </thead>
        <tbody>
          @for (row of rows() | tuiTableSort; track row.request.id) {
            <tr>
              <td tuiTd class="g-nowrap">{{ row.requestedOn }}</td>
              <td tuiTd data-label="Security">
                <a
                  tuiFade
                  tuiLink
                  [routerLink]="['/securities', row.request.securityId]"
                >
                  {{ row.label }}
                </a>
              </td>
              <td tuiTd data-label="Holder">
                <span tuiFade>{{ row.holder }}</span>
              </td>
              <td tuiTd class="g-num" data-label="Options">
                {{ row.options }}
              </td>
              <td tuiTd class="g-num" data-label="Cost">{{ row.cost }}</td>
              <td tuiTd data-label="Paying by">
                <span tuiFade>{{ row.request.payment }}</span>
              </td>
              <td tuiTd data-label="Status">
                <span tuiBadge [appearance]="appearance[row.request.status]">
                  {{ row.request.status | titlecase }}
                </span>
                @if (row.decidedOn) {
                  <small>
                    @if (row.request.decidedBy) {
                      {{ row.request.decidedBy }},
                    }
                    {{ row.decidedOn }}
                    @if (row.request.reason) {
                      : {{ row.request.reason }}
                    }
                  </small>
                }
              </td>
              @if (admin()) {
                <td tuiTd class="g-num">
                  @if (row.request.status === 'pending') {
                    <button
                      tuiButton
                      appearance="flat"
                      size="xs"
                      (click)="decide(row, { status: 'rejected' })"
                    >
                      Reject
                    </button>
                    @if (basedOn != null) {
                      <button
                        tuiButton
                        size="xs"
                        (click)="decide(row, { status: 'approved', basedOn })"
                      >
                        Approve
                      </button>
                    }
                  }
                </td>
              }
            </tr>
          } @empty {
            <tr>
              <td tuiTd colspan="8">
                <tui-block-status>
                  {{ q().trim() ? 'No matches.' : 'No exercise requests yet.' }}
                </tui-block-status>
              </td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
  styles: `
    td button + button {
      margin-inline-start: 0.5rem;
    }
  `,
  imports: [
    RouterLink,
    Search,
    SortBy,
    TitleCasePipe,
    TuiBadge,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
    TuiFade,
    TuiHeader,
    TuiIcon,
    TuiLink,
    TuiNotification,
    TuiSkeleton,
    TuiTable,
    TuiTitle,
  ],
})
export default class Exercises {
  private readonly dialogs = inject(TuiDialogService)
  private readonly session = inject(SessionService)

  protected readonly capTable = inject(CapTableService)
  protected readonly exercises = inject(ExercisesService)
  protected readonly appearance = STATUS_APPEARANCE
  protected readonly admin = computed(
    () => this.session.user()?.role === 'admin',
  )

  protected readonly rows = computed(() =>
    this.exercises
      .requests()
      .map(request => {
        const security = this.capTable.securities()?.get(request.securityId)
        return {
          request,
          label: security?.customId ?? request.securityId,
          holder:
            this.capTable.stakeholders().get(request.stakeholderId)?.name
              .legal_name ?? request.stakeholderId,
          requestedOn: request.requestedAt.slice(0, 10),
          decidedOn: request.decidedAt?.slice(0, 10),
          options: formatQuantity(request.quantity),
          cost: formatExerciseCost(request.quantity, request.terms.price),
        }
      })
      .filter(row =>
        matches(
          this.q(),
          row.requestedOn,
          row.label,
          row.holder,
          row.options,
          row.cost,
          row.request.payment,
          row.request.status,
          row.decidedOn,
          row.decidedOn ? row.request.decidedBy : null,
          row.decidedOn ? row.request.reason : null,
        ),
      ),
  )

  protected readonly byRequested = (r: Row) => r.request.requestedAt
  protected readonly bySecurity = (r: Row) => r.label
  protected readonly byHolder = (r: Row) => r.holder
  protected readonly byOptions = (r: Row) => dec(r.request.quantity)
  protected readonly byCost = (r: Row) =>
    exerciseCost(r.request.quantity, r.request.terms.price)
  protected readonly byPayment = (r: Row) => r.request.payment
  protected readonly byStatus = (r: Row) => r.request.status

  public readonly q = input('', { transform: searchText })

  protected decide(row: Row, decision: DecideData['decision']) {
    const { request, label, holder, cost } = row
    this.dialogs
      .open(DECIDE, {
        data: {
          request,
          label,
          decision,
          summary: `${holder} asks to exercise ${formatQuantity(request.quantity)} options of ${label} at ${formatMoney(request.terms.price)} each, ${cost} in all, paying by ${request.payment}.`,
        },
      })
      .subscribe()
  }
}
