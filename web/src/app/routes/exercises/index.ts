import { TitleCasePipe } from '@angular/common'
import { Component, computed, inject } from '@angular/core'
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
import { TuiBadge, TuiSkeleton } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { formatMoney, formatQuantity, QuantityPipe } from '../../pipes/format'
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

/** Holders' exercise requests, pending first; admins approve or reject them. */
@Component({
  template: `
    <div tuiCardLarge="compact" appearance="floating">
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.hand-coins" />
        <h3 tuiTitle>Exercise requests</h3>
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
            <th tuiTh>Requested</th>
            <th tuiTh>Security</th>
            <th tuiTh>Holder</th>
            <th tuiTh class="g-num">Options</th>
            <th tuiTh class="g-num">Cost</th>
            <th tuiTh>Paying by</th>
            <th tuiTh>Status</th>
            @if (admin()) {
              <th tuiTh></th>
            }
          </tr>
        </thead>
        <tbody>
          @for (row of rows(); track row.request.id) {
            <tr>
              <td tuiTd>{{ row.request.requestedAt.slice(0, 10) }}</td>
              <td tuiTd data-label="Security">
                <a
                  tuiLink
                  [routerLink]="['/securities', row.request.securityId]"
                >
                  {{ row.label }}
                </a>
              </td>
              <td tuiTd data-label="Holder">{{ row.holder }}</td>
              <td tuiTd class="g-num" data-label="Options">
                {{ row.request.quantity | quantity }}
              </td>
              <td tuiTd class="g-num" data-label="Cost">{{ row.cost }}</td>
              <td tuiTd data-label="Paying by">{{ row.request.payment }}</td>
              <td tuiTd data-label="Status">
                <span tuiBadge [appearance]="appearance[row.request.status]">
                  {{ row.request.status | titlecase }}
                </span>
                @if (row.request.decidedAt) {
                  <small>
                    @if (row.request.decidedBy) {
                      {{ row.request.decidedBy }},
                    }
                    {{ row.request.decidedAt.slice(0, 10) }}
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
                <tui-block-status>No exercise requests yet.</tui-block-status>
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
    QuantityPipe,
    RouterLink,
    TitleCasePipe,
    TuiBadge,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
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
    this.exercises.requests().map(request => {
      const security = this.capTable.securities()?.get(request.securityId)
      return {
        request,
        label: security?.customId ?? request.securityId,
        holder:
          this.capTable.stakeholders().get(request.stakeholderId)?.name
            .legal_name ?? request.stakeholderId,
        cost: formatExerciseCost(request.quantity, request.terms.price),
      }
    }),
  )

  protected decide(
    row: ReturnType<typeof this.rows>[number],
    decision: DecideData['decision'],
  ) {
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
