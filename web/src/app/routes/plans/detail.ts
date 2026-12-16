import { Component, computed, inject, input } from '@angular/core'
import { objectFields, type DocumentTarget } from '@start-equity/engine'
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
import { formatQuantity } from '../../pipes/format'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'
import { PlanActions } from './actions'

@Component({
  template: `
    @if (plan(); as plan) {
      <header tuiHeader>
        <hgroup tuiTitle>
          <h2>{{ plan.plan_name }}</h2>
          @if (approvals(); as approvals) {
            <span tuiSubtitle>{{ approvals }}</span>
          }
        </hgroup>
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
      <section [appTiles]="tiles()"></section>
      <app-documents [target]="documentTarget()" />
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
  styles: `
    section {
      margin-block-end: 1rem;
    }
  `,
  imports: [
    Documents,
    PlanActions,
    Tiles,
    TuiBlockStatus,
    TuiButton,
    TuiDropdown,
    TuiHeader,
    TuiLoader,
    TuiTitle,
  ],
})
export default class PlanDetail {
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
  protected readonly approvals = computed(() => {
    const plan = this.plan()
    return [
      plan?.board_approval_date && `Board approval ${plan.board_approval_date}`,
      plan?.stockholder_approval_date &&
        `stockholder approval ${plan.stockholder_approval_date}`,
    ]
      .filter(Boolean)
      .join(', ')
  })
  protected readonly documentTarget = computed((): DocumentTarget => ({
    kind: 'plan',
    planId: this.id(),
  }))
  protected readonly tiles = computed((): Tile[] => {
    const pkg = this.service.package()
    const usage = this.usage()
    if (!pkg || !this.plan()) return []
    const cancellation = objectFields(pkg, 'stockPlan', this.id()).find(
      field => field.key === 'default_cancellation_behavior',
    )
    return [
      ...(usage
        ? [
            { label: 'Reserved', value: formatQuantity(usage.reserved) },
            {
              label: 'Awards outstanding',
              value: formatQuantity(usage.awards),
            },
            { label: 'Issued', value: formatQuantity(usage.issued) },
            { label: 'Retired', value: formatQuantity(usage.retired) },
            { label: 'Available', value: formatQuantity(usage.available) },
          ]
        : []),
      ...(cancellation?.value
        ? [
            {
              label: cancellation.label,
              value:
                cancellation.choices?.[cancellation.value] ??
                cancellation.value,
            },
          ]
        : []),
    ]
  })

  protected edit(id: string) {
    this.dialogs
      .open(OBJECT_FORM, { data: { kind: 'stockPlan', id } })
      .subscribe()
  }
}
