import { Component, computed, inject, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import {
  EngineError,
  nextCustomId,
  type StakeholderType,
} from '@start-equity/engine'
import {
  addClosing,
  financingClasses,
  type ClosingIssue,
  type LaterClosingInput,
} from '@start-equity/engine/closing'
import { TuiDay } from '@taiga-ui/cdk'
import {
  TuiButton,
  type TuiDialogContext,
  TuiInput,
  TuiLabel,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
} from '@taiga-ui/core'
import {
  TuiButtonLoading,
  TuiChevron,
  TuiDataListWrapper,
  TuiInputDate,
  TuiSelect,
} from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { map, startWith } from 'rxjs'
import { hasDistinctOptionLabels } from '../../components/select-labels'
import { CapTableService, ledgerToday } from '../../services/cap-table.service'
import { RoundsService } from '../../services/rounds.service'
import { STAKEHOLDER_TYPES } from './labels'

export interface LaterClosingData {
  financingId: string
}

/** Sells more of a closed round's classes, added to the same financing. */
@Component({
  template: `
    <header tuiHeader>
      <h2 tuiTitle [id]="context.id">
        Add a closing to the {{ financing.name }}
      </h2>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="submit()">
      <tui-textfield>
        <label tuiLabel>Closing date</label>
        <input tuiInputDate formControlName="date" />
        <tui-calendar *tuiDropdown />
      </tui-textfield>
      <ng-container formArrayName="issues">
        @for (issue of form.controls.issues.controls; track issue) {
          <fieldset [formGroupName]="$index">
            <legend>
              Investor {{ $index + 1 }}
              <button
                tuiIconButton
                appearance="icon"
                size="xs"
                type="button"
                iconStart="@tui.x"
                (click)="form.controls.issues.removeAt($index)"
              >
                Remove investor {{ $index + 1 }}
              </button>
            </legend>
            <tui-textfield
              tuiChevron
              [stringify]="holderName"
              [tuiTextfieldCleaner]="false"
            >
              <label tuiLabel>Investor</label>
              @let nativePicker =
                isMobile && hasDistinctOptionLabels(holders(), holderName);
              @if (nativePicker) {
                <select
                  tuiSelect
                  formControlName="stakeholderId"
                  [items]="holders()"
                ></select>
              } @else {
                <input tuiSelect formControlName="stakeholderId" />
              }
              @if (!nativePicker) {
                <tui-data-list-wrapper *tuiDropdown [items]="holders()" />
              }
            </tui-textfield>
            @if (!value().issues[$index]?.stakeholderId) {
              <tui-textfield>
                <label tuiLabel>Legal name</label>
                <input tuiInput formControlName="name" />
              </tui-textfield>
              <tui-textfield
                tuiChevron
                [stringify]="typeName"
                [tuiTextfieldCleaner]="false"
              >
                <label tuiLabel>Type</label>
                @if (isMobile) {
                  <select
                    tuiSelect
                    formControlName="stakeholderType"
                    [items]="types"
                  ></select>
                } @else {
                  <input tuiSelect formControlName="stakeholderType" />
                }
                @if (!isMobile) {
                  <tui-data-list-wrapper *tuiDropdown [items]="types" />
                }
              </tui-textfield>
            }
            <tui-textfield
              tuiChevron
              [stringify]="className"
              [tuiTextfieldCleaner]="false"
            >
              <label tuiLabel>Class</label>
              @let nativeClassPicker =
                isMobile && hasDistinctOptionLabels(classIds, className);
              @if (nativeClassPicker) {
                <select
                  tuiSelect
                  formControlName="classKey"
                  [items]="classIds"
                ></select>
              } @else {
                <input tuiSelect formControlName="classKey" />
              }
              @if (!nativeClassPicker) {
                <tui-data-list-wrapper *tuiDropdown [items]="classIds" />
              }
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel>Shares</label>
              <input tuiInput formControlName="shares" />
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel>Price per share</label>
              <input tuiInput formControlName="price" />
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel>Certificate ID</label>
              <input tuiInput formControlName="customId" />
            </tui-textfield>
          </fieldset>
        }
      </ng-container>
      <div>
        <button
          tuiButton
          appearance="flat"
          size="s"
          type="button"
          iconStart="@tui.plus"
          (click)="addInvestor()"
        >
          Add an investor
        </button>
      </div>
      @if (problem(); as problem) {
        <div tuiNotification appearance="warning">{{ problem }}</div>
      }
      @if (failure(); as failure) {
        <div tuiNotification appearance="negative">{{ failure }}</div>
      }
      <footer>
        <button
          tuiButton
          appearance="flat"
          type="button"
          (click)="context.$implicit.complete()"
        >
          Cancel
        </button>
        <button
          tuiButton
          [disabled]="!!problem() || saving()"
          [loading]="saving()"
        >
          Record the closing
        </button>
      </footer>
    </form>
  `,
  imports: [
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiChevron,
    TuiDataListWrapper,
    TuiForm,
    TuiHeader,
    TuiInput,
    TuiInputDate,
    TuiLabel,
    TuiNotification,
    TuiSelect,
    TuiTextfield,
    TuiTitle,
  ],
})
class LaterClosing {
  private readonly fb = inject(NonNullableFormBuilder)
  private readonly rounds = inject(RoundsService)
  private readonly capTable = inject(CapTableService)
  private readonly ledger = this.capTable.loadedLedger()

  protected readonly context =
    injectContext<TuiDialogContext<void, LaterClosingData>>()
  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly hasDistinctOptionLabels = hasDistinctOptionLabels
  private readonly financingId = this.context.data.financingId
  private readonly terms = financingClasses(
    this.ledger.package,
    this.financingId,
  )
  protected readonly financing = this.terms.financing
  protected readonly classIds = this.terms.classes.map(c => c.id)
  protected readonly className = (id: string) =>
    this.terms.classes.find(c => c.id === id)?.name ?? id
  protected readonly types = Object.keys(STAKEHOLDER_TYPES) as StakeholderType[]
  protected readonly typeName = (type: StakeholderType) =>
    STAKEHOLDER_TYPES[type]
  protected readonly holders = computed(() => [
    '',
    ...this.capTable.stakeholders().keys(),
  ])
  protected readonly holderName = (id: string) =>
    id
      ? (this.capTable.stakeholders().get(id)?.name.legal_name ?? id)
      : 'New investor'
  protected readonly saving = signal(false)
  protected readonly failure = signal('')

  protected readonly form = this.fb.group({
    date: [TuiDay.jsonParse(ledgerToday()) as TuiDay | null],
    issues: this.fb.array([this.issueGroup()]),
  })
  protected readonly value = toSignal(
    this.form.valueChanges.pipe(
      startWith(null),
      map(() => this.form.getRawValue()),
    ),
    { requireSync: true },
  )

  private readonly input = computed((): LaterClosingInput => ({
    date: this.value().date?.toJSON() ?? '',
    issues: this.value().issues.map(
      ({ stakeholderId, name, stakeholderType, ...rest }): ClosingIssue => ({
        ...rest,
        ...(stakeholderId ? { stakeholderId } : { name, stakeholderType }),
      }),
    ),
  }))

  protected readonly problem = computed(() => {
    let n = 0
    try {
      addClosing(
        this.ledger.package,
        this.financingId,
        this.input(),
        () => `check-${++n}`,
      )
      return undefined
    } catch (error) {
      if (!(error instanceof EngineError)) throw error
      return error.message
    }
  })

  private issueGroup(reserved: readonly string[] = []) {
    const cls = this.terms.classes[0]!
    return this.fb.group({
      stakeholderId: [''],
      name: [''],
      stakeholderType: ['INSTITUTION' as StakeholderType],
      classKey: [cls.id],
      shares: [''],
      price: [cls.price_per_share?.amount ?? ''],
      customId: [
        nextCustomId(this.ledger.package, cls.default_id_prefix, reserved),
      ],
    })
  }

  protected addInvestor() {
    this.form.controls.issues.push(
      this.issueGroup(this.value().issues.map(row => row.customId)),
    )
  }

  protected async submit() {
    if (this.problem() || this.saving()) return
    this.saving.set(true)
    this.failure.set('')
    try {
      await this.rounds.addClosing(
        this.financingId,
        this.ledger.seq,
        this.input(),
      )
      this.context.$implicit.complete()
    } catch (error) {
      this.failure.set((error as Error).message)
    } finally {
      this.saving.set(false)
    }
  }
}

export const LATER_CLOSING = new PolymorpheusComponent(LaterClosing)
