import {
  booleanAttribute,
  Component,
  computed,
  inject,
  input,
} from '@angular/core'
import {
  describeWindows,
  type EventKind,
  type IsoDate,
  type TerminationWindow,
} from '@start-equity/engine'
import {
  grantsWithoutWindows,
  optionWindowsKey,
  recordedOptionTerms,
} from '@start-equity/engine/option-terms'
import { recordedRepurchaseTerms } from '@start-equity/engine/repurchase'
import {
  TuiDataList,
  TuiDialogService,
  TuiNotificationService,
} from '@taiga-ui/core'
import { TUI_CONFIRM } from '@taiga-ui/kit'
import { filter } from 'rxjs'
import { EVENT } from '../../components/event'
import { OBJECT_FORM } from '../../components/object-form'
import { OPTION_TERMS } from '../../components/option-terms'
import { PLAN_AGREEMENTS } from '../../components/plan-agreements'
import { REPURCHASE_TERMS } from '../../components/repurchase-terms'
import { CapTableService, ledgerToday } from '../../services/cap-table.service'
import { SigningService } from '../../services/signing.service'

interface WindowsPreview {
  basedOn: number
  asOf: IsoDate
  windows: readonly TerminationWindow[]
  count: number
}

@Component({
  selector: 'app-plan-actions',
  template: `
    <tui-data-list size="s">
      @if (withEdit()) {
        <button tuiOption (click)="edit()">Edit</button>
      }
      @if (plan(); as plan) {
        <button tuiOption (click)="record('reserved', plan.reserved.toFixed())">
          Reserve
        </button>
        <button tuiOption (click)="repurchaseTerms()">Repurchase terms</button>
        <button tuiOption (click)="optionTerms()">Option terms</button>
        @if (signing.plans() && signing.agreements()?.length) {
          <button tuiOption (click)="agreements()">Agreements</button>
        }
        @if (windowsPreview(); as preview) {
          <button tuiOption (click)="applyWindows(preview)">
            Record windows on options without any
          </button>
        }
        @if (!plan.retired.isZero()) {
          <button tuiOption (click)="record('return')">
            Return retired shares
          </button>
        }
      }
    </tui-data-list>
  `,
  imports: [TuiDataList],
})
export class PlanActions {
  private readonly dialogs = inject(TuiDialogService)
  private readonly notifications = inject(TuiNotificationService)
  private readonly service = inject(CapTableService)
  private readonly name = computed(
    () => this.service.stockPlans().get(this.planId())?.plan_name ?? '',
  )

  protected readonly signing = inject(SigningService)
  protected readonly plan = computed(() =>
    this.service.snapshot()?.stockPlans.get(this.planId()),
  )
  protected readonly windowsPreview = computed(
    (): WindowsPreview | undefined => {
      const pkg = this.service.package()
      const basedOn = this.service.packageSeq()
      const windows = recordedOptionTerms(
        this.service.optionTerms(),
        this.planId(),
      )?.windows
      if (!pkg || basedOn == null || !windows?.length) return undefined
      const asOf = ledgerToday()
      const count = grantsWithoutWindows(pkg, asOf).get(this.planId())?.length
      return count ? { basedOn, asOf, windows, count } : undefined
    },
  )

  public readonly planId = input.required<string>()
  public readonly withEdit = input(false, { transform: booleanAttribute })

  protected edit() {
    this.dialogs
      .open(OBJECT_FORM, { data: { kind: 'stockPlan', id: this.planId() } })
      .subscribe()
  }

  protected repurchaseTerms() {
    const book = this.service.repurchaseTerms()
    if (!book) return
    this.dialogs
      .open(REPURCHASE_TERMS, {
        data: {
          subject: 'plan',
          id: this.planId(),
          name: this.name(),
          terms: recordedRepurchaseTerms(book, 'plan', this.planId()) ?? null,
        },
      })
      .subscribe()
  }

  protected optionTerms() {
    this.dialogs
      .open(OPTION_TERMS, {
        data: {
          id: this.planId(),
          name: this.name(),
          terms:
            recordedOptionTerms(this.service.optionTerms(), this.planId()) ??
            null,
        },
      })
      .subscribe()
  }

  protected agreements() {
    const basedOn = this.service.packageSeq()
    const plans = this.signing.plans()
    if (basedOn == null || !plans) return
    const id = this.planId()
    this.dialogs
      .open(PLAN_AGREEMENTS, {
        data: { id, name: this.name(), basedOn, current: plans[id] ?? {} },
      })
      .subscribe()
  }

  protected applyWindows({ basedOn, asOf, windows, count }: WindowsPreview) {
    this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: 'Record exercise windows?',
        size: 's',
        data: {
          content: `Record the plan's exercise windows on ${count} outstanding option${count === 1 ? '' : 's'} without windows? ${describeWindows(windows)}. This does not change any expiration dates.`,
          yes: 'Record',
          no: 'Cancel',
        },
      })
      .pipe(filter(Boolean))
      .subscribe(() =>
        this.service
          .applyOptionWindows(
            this.planId(),
            basedOn,
            optionWindowsKey(windows, asOf),
          )
          .catch((error: Error) =>
            this.notifications
              .open(error.message, { appearance: 'negative', label: 'Failed' })
              .subscribe(),
          ),
      )
  }

  protected record(kind: EventKind, current?: string) {
    this.dialogs
      .open(EVENT, {
        data: { kind, id: this.planId(), name: this.name(), current },
      })
      .subscribe()
  }
}
