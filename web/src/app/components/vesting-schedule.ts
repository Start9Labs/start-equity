import { Component, computed, inject, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import {
  buildVestingSchedule,
  describeVestingTerms,
  vestingScheduleEdit,
  type SchedulePart,
} from '@start-equity/engine'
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
  TuiSelect,
} from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { map } from 'rxjs'
import { CapTableService } from '../services/cap-table.service'
import { newEntityId } from '../services/entity-id'

type Unit = 'DAYS' | 'MONTHS' | 'YEARS'

const UNITS: Record<Unit, string> = {
  DAYS: 'Days',
  MONTHS: 'Months',
  YEARS: 'Years',
}

const STANDARD: SchedulePart[] = [
  { portion: '1/4', length: 12, unit: 'MONTHS', installments: 1 },
  { portion: 'rest', length: 36, unit: 'MONTHS', installments: 36 },
]

@Component({
  template: `
    <header tuiHeader>
      <h2 tuiTitle [id]="context.id">
        {{ terms ? 'Edit vesting schedule' : 'New vesting schedule' }}
        <span tuiSubtitle>
          Each part vests its portion of the grant in equal installments over
          its length, starting when the part before it ends.
        </span>
      </h2>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="submit()">
      <tui-textfield>
        <label tuiLabel>Name</label>
        <input tuiInput formControlName="name" />
      </tui-textfield>
      @if (!editProblem) {
        <ng-container formArrayName="parts">
          @for (
            part of form.controls.parts.controls;
            track part;
            let i = $index
          ) {
            <fieldset [formGroupName]="i">
              <legend>
                Part {{ i + 1 }}
                @if (form.controls.parts.length > 1) {
                  <button
                    tuiIconButton
                    type="button"
                    appearance="icon"
                    size="xs"
                    iconStart="@tui.trash-2"
                    (click)="form.controls.parts.removeAt(i)"
                  >
                    Remove part {{ i + 1 }}
                  </button>
                }
              </legend>
              <tui-textfield>
                <label tuiLabel>Portion: 1/4, 25% or rest</label>
                <input tuiInput formControlName="portion" />
              </tui-textfield>
              <tui-textfield>
                <label tuiLabel>Over</label>
                <input tuiInput inputmode="numeric" formControlName="length" />
              </tui-textfield>
              <tui-textfield
                tuiChevron
                [stringify]="unitName"
                [tuiTextfieldCleaner]="false"
              >
                <label tuiLabel>Unit</label>
                <input tuiSelect formControlName="unit" />
                <tui-data-list-wrapper *tuiDropdown [items]="units" />
              </tui-textfield>
              <tui-textfield>
                <label tuiLabel>Installments</label>
                <input
                  tuiInput
                  inputmode="numeric"
                  formControlName="installments"
                />
              </tui-textfield>
            </fieldset>
          }
        </ng-container>
        <button
          tuiButton
          type="button"
          appearance="flat"
          size="s"
          iconStart="@tui.plus"
          (click)="addPart()"
        >
          Add a part
        </button>
        @let summary = preview();
        <div
          tuiNotification
          [appearance]="summary.problem ? 'warning' : 'info'"
        >
          {{ summary.text }}
        </div>
      } @else if (terms) {
        <p>{{ describe(terms) }}</p>
        <p>{{ editProblem }}</p>
      }
      @if (error(); as error) {
        <div tuiNotification appearance="negative">{{ error }}</div>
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
        <button tuiButton [loading]="saving()">Save</button>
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
    TuiLabel,
    TuiNotification,
    TuiSelect,
    TuiTextfield,
    TuiTitle,
  ],
})
class VestingScheduleDialog {
  private readonly capTable = inject(CapTableService)
  private readonly basedOn = this.capTable.packageSeq()!
  private readonly pkg = this.capTable.package()
  private readonly fb = inject(NonNullableFormBuilder)

  protected readonly context =
    injectContext<TuiDialogContext<void, { id?: string }>>()
  protected readonly terms = this.pkg?.vestingTerms.find(
    t => t.id === this.context.data.id,
  )
  private readonly edit =
    this.pkg && this.terms
      ? vestingScheduleEdit(this.pkg, this.terms)
      : undefined
  protected readonly editProblem = this.edit?.problem
  protected readonly units = Object.keys(UNITS) as Unit[]
  protected readonly unitName = (unit: Unit) => UNITS[unit]
  protected readonly describe = describeVestingTerms

  protected readonly saving = signal(false)
  protected readonly error = signal('')

  private part({ portion, length, unit, installments }: SchedulePart) {
    return this.fb.group({
      portion: [portion],
      length: [String(length)],
      unit: [unit as Unit],
      installments: [String(installments)],
    })
  }

  protected readonly form = this.fb.group({
    name: [this.terms?.name ?? ''],
    parts: this.fb.array(
      (this.terms ? (this.edit?.parts ?? []) : STANDARD).map(part =>
        this.part(part),
      ),
    ),
  })
  private readonly partValues = toSignal(
    this.form.controls.parts.valueChanges.pipe(
      map(() => this.form.controls.parts.getRawValue()),
    ),
    { initialValue: this.form.controls.parts.getRawValue() },
  )

  private readonly parts = computed((): SchedulePart[] => {
    const whole = (value: string) => (/^\d+$/.test(value) ? Number(value) : NaN)
    return this.partValues().map(p => ({
      portion: p.portion,
      length: whole(p.length) * (p.unit === 'YEARS' ? 12 : 1),
      unit: p.unit === 'DAYS' ? 'DAYS' : 'MONTHS',
      installments: whole(p.installments),
    }))
  })

  protected readonly preview = computed(() => {
    const built = buildVestingSchedule(this.parts())
    return 'problem' in built
      ? { problem: true, text: built.problem }
      : { problem: false, text: describeVestingTerms(built) }
  })

  protected addPart() {
    this.form.controls.parts.push(
      this.part({
        portion: 'rest',
        length: 12,
        unit: 'MONTHS',
        installments: 12,
      }),
    )
  }

  protected async submit() {
    const name = this.form.controls.name.value
    const schedule = this.editProblem ? undefined : JSON.stringify(this.parts())
    const values = {
      ...(name !== this.terms?.name && { name }),
      ...(schedule !== undefined &&
        schedule !== JSON.stringify(this.edit?.parts) && { schedule }),
    }
    if (values.schedule && this.preview().problem) return
    if (this.terms && !Object.keys(values).length) {
      this.context.$implicit.complete()
      return
    }
    this.saving.set(true)
    this.error.set('')
    try {
      await this.capTable.saveObject(
        'vestingTerms',
        this.terms?.id ?? newEntityId(),
        this.basedOn,
        values,
      )
      this.context.$implicit.complete()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.saving.set(false)
    }
  }
}

export const VESTING_SCHEDULE = new PolymorpheusComponent(VestingScheduleDialog)
