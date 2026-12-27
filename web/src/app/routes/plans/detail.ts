import { Component, computed, inject, input } from '@angular/core'
import {
  objectFields,
  planStockClassIds,
  TERMINATION_TYPES,
  type EventSubject,
  type TerminationWindow,
} from '@start-equity/engine'
import { recordedOptionTerms } from '@start-equity/engine/option-terms'
import {
  describePeriod,
  describeRepurchaseRight,
  describeRepurchaseRights,
  recordedRepurchaseTerms,
} from '@start-equity/engine/repurchase'
import {
  TuiButton,
  TuiDialogService,
  TuiDropdown,
  TuiLoader,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiButtonLoading } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiHeader } from '@taiga-ui/layout'
import { Documents } from '../../components/documents'
import { windowInfoRows } from '../../components/exercise-windows'
import { EventHistory } from '../../components/history'
import { InfoCard, type InfoGroup } from '../../components/info-card'
import { OBJECT_FORM } from '../../components/object-form'
import { formatQuantity, sentence } from '../../pipes/format'
import { ActionService } from '../../services/action.service'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'
import { PlanActions } from './actions'

@Component({
  template: `
    @if (plan(); as plan) {
      <header tuiHeader>
        <h2 tuiTitle>{{ plan.plan_name }}</h2>
        @if (admin()) {
          <aside tuiAccessories>
            <button
              tuiButton
              appearance="secondary"
              size="s"
              (click)="edit(plan.id)"
            >
              Edit
            </button>
            @if (usage()) {
              <button
                tuiButton
                appearance="secondary"
                size="s"
                tuiDropdown
                tuiDropdownAlign="end"
                tuiDropdownAuto
                [loading]="actions.pending(['plan-windows', plan.id])"
              >
                Actions
                <app-plan-actions
                  *tuiDropdown="let close"
                  [planId]="plan.id"
                  (click)="close()"
                />
              </button>
            }
          </aside>
        }
      </header>
      <section [appInfoCard]="info()"></section>
      <app-documents [target]="subject()" />
      <app-event-history [subject]="subject()" />
    } @else if (service.package()) {
      <tui-block-status size="l">
        <h2>No such plan</h2>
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
    TuiButtonLoading,
    Documents,
    EventHistory,
    InfoCard,
    PlanActions,
    TuiBlockStatus,
    TuiButton,
    TuiDropdown,
    TuiHeader,
    TuiLoader,
    TuiTitle,
  ],
})
export default class PlanDetail {
  protected readonly actions = inject(ActionService)
  private readonly dialogs = inject(TuiDialogService)
  private readonly session = inject(SessionService)
  protected readonly service = inject(CapTableService)
  protected readonly admin = computed(
    () => this.session.user()?.role === 'admin',
  )

  public readonly id = input.required<string>()

  protected readonly plan = computed(() =>
    this.service.stockPlans().get(this.id()),
  )
  protected readonly usage = computed(() =>
    this.service.snapshot()?.stockPlans.get(this.id()),
  )
  protected readonly subject = computed((): EventSubject => ({
    kind: 'plan',
    planId: this.id(),
  }))
  protected readonly info = computed((): InfoGroup[] => {
    const pkg = this.service.package()
    const plan = this.plan()
    const usage = this.usage()
    if (!pkg || !plan) return []
    const cancellation = objectFields(pkg, 'stockPlan', plan.id).find(
      field => field.key === 'default_cancellation_behavior',
    )
    const classIds = planStockClassIds(plan)
    const [classId] = classIds
    const options = recordedOptionTerms(this.service.optionTerms(), plan.id)
    const book = this.service.repurchaseTerms()
    const repurchase = book && recordedRepurchaseTerms(book, 'plan', plan.id)
    const reasons = Object.keys(
      TERMINATION_TYPES,
    ) as TerminationWindow['reason'][]
    const groups: InfoGroup[] = []
    if (usage) {
      groups.push({
        heading: `As of ${this.service.asOf()}`,
        rows: [
          { label: 'Reserved', value: formatQuantity(usage.reserved) },
          {
            label: 'Awards outstanding',
            value: formatQuantity(usage.awards),
          },
          { label: 'Issued', value: formatQuantity(usage.issued) },
          { label: 'Retired', value: formatQuantity(usage.retired) },
          { label: 'Available', value: formatQuantity(usage.available) },
        ],
      })
    }
    groups.push(
      {
        heading: 'Plan',
        rows: [
          { label: 'Name', value: plan.plan_name },
          {
            label: classIds.length > 1 ? 'Stock classes' : 'Stock class',
            value: classIds
              .map(id => this.service.classNames().get(id) ?? id)
              .join(', '),
            ...(classIds.length === 1 && {
              link: ['/stock-classes', classId],
            }),
          },
        ],
      },
      {
        heading: 'Pool',
        rows: [
          {
            label: 'Initial reserved shares',
            value: formatQuantity(plan.initial_shares_reserved),
          },
          {
            label: 'Cancelled or repurchased shares',
            value: cancellation?.value
              ? (cancellation.choices?.[cancellation.value] ??
                cancellation.value)
              : '',
          },
        ],
      },
      {
        heading: 'Option terms',
        rows: [
          {
            label: 'Expires after',
            value: options?.term
              ? describePeriod(options.term.period, options.term.period_type)
              : '',
          },
          ...windowInfoRows(options?.windows ?? []),
        ],
      },
      {
        heading: 'Repurchase terms',
        rows: [
          {
            label: 'Unvested shares',
            value: repurchase
              ? sentence(describeRepurchaseRight(repurchase.unvested))
              : '',
          },
          {
            label: 'Vested shares',
            value: repurchase
              ? sentence(describeRepurchaseRight(repurchase.vested))
              : '',
          },
          ...reasons.flatMap(reason => {
            const override = repurchase?.overrides?.find(
              o => o.reason === reason,
            )
            return override
              ? [
                  {
                    label: TERMINATION_TYPES[reason],
                    value: describeRepurchaseRights(override),
                  },
                ]
              : []
          }),
        ],
      },
      {
        heading: 'Approval',
        rows: [
          { label: 'Board', value: plan.board_approval_date ?? '' },
          {
            label: 'Stockholders',
            value: plan.stockholder_approval_date ?? '',
          },
        ],
      },
    )
    return groups
  })

  protected edit(id: string) {
    this.dialogs
      .open(OBJECT_FORM, { data: { kind: 'stockPlan', id } })
      .subscribe()
  }
}
