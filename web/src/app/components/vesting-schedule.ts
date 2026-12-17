import { Component, computed, inject, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import {
  buildVestingSchedule,
  describeVestingTerms,
  vestingScheduleEdit,
  type SchedulePart,
  type SchedulePartField,
  type ScheduleProblem,
} from '@start-equity/engine'
import {
  tuiMarkControlAsTouchedAndValidate,
  TuiMapperPipe,
  TuiValidator,
} from '@taiga-ui/cdk'
import {
  TuiButton,
  type TuiDialogContext,
  TuiDialogService,
  TuiError,
  TuiInput,
  TuiLabel,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
} from '@taiga-ui/core'
import {
  TUI_CONFIRM,
  TuiButtonLoading,
  TuiChevron,
  TuiDataListWrapper,
  TuiSelect,
} from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { filter, map } from 'rxjs'
import { CapTableService } from '../services/cap-table.service'
import { newEntityId } from '../services/entity-id'
import { engineValidator } from './validators'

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
              <div tuiForm="m">
                <tui-textfield>
                  <label tuiLabel>Portion: 1/4, 25% or rest</label>
                  <input
                    tuiInput
                    formControlName="portion"
                    [tuiValidator]="
                      problems() | tuiMapper: validator : i : 'portion'
                    "
                  />
                </tui-textfield>
                <tui-error formControlName="portion" />
              </div>
              <div tuiForm="m">
                <tui-textfield>
                  <label tuiLabel>Over</label>
                  <input
                    tuiInput
                    inputmode="numeric"
                    formControlName="length"
                    [tuiValidator]="
                      problems() | tuiMapper: validator : i : 'length'
                    "
                  />
                </tui-textfield>
                <tui-error formControlName="length" />
              </div>
              <div tuiForm="m">
                <tui-textfield
                  tuiChevron
                  [stringify]="unitName"
                  [tuiTextfieldCleaner]="false"
                >
                  <label tuiLabel>Unit</label>
                  @if (isMobile) {
                    <select
                      tuiSelect
                      formControlName="unit"
                      [items]="units"
                    ></select>
                  } @else {
                    <input tuiSelect formControlName="unit" />
                  }
                  @if (!isMobile) {
                    <tui-data-list-wrapper *tuiDropdown [items]="units" />
                  }
                </tui-textfield>
              </div>
              <div tuiForm="m">
                <tui-textfield>
                  <label tuiLabel>Installments</label>
                  <input
                    tuiInput
                    inputmode="numeric"
                    formControlName="installments"
                    [tuiValidator]="
                      problems() | tuiMapper: validator : i : 'installments'
                    "
                  />
                </tui-textfield>
                <tui-error formControlName="installments" />
              </div>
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
        @if (summary(); as summary) {
          <div tuiHeader="body-l">
            <h3 tuiTitle>
              Summary
              <span tuiSubtitle>{{ summary }}</span>
            </h3>
          </div>
        } @else if (form.touched && scheduleProblems().length) {
          <div tuiNotification appearance="warning">
            @for (problem of scheduleProblems(); track problem.message) {
              <div>{{ problem.message }}</div>
            }
          </div>
        }
      } @else if (terms) {
        <p>{{ describe(terms) }}</p>
        <p>{{ editProblem }}</p>
      }
      @if (error(); as error) {
        <div tuiNotification appearance="negative">{{ error }}</div>
      }
      <footer>
        @if (terms && !edit?.references) {
          <button
            tuiButton
            appearance="flat-destructive"
            type="button"
            [disabled]="pending() !== null"
            [loading]="pending() === 'delete'"
            (click)="remove(terms.id)"
          >
            Delete schedule
          </button>
        }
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
          [disabled]="pending() !== null"
          [loading]="pending() === 'save'"
        >
          Save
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
    TuiError,
    TuiForm,
    TuiHeader,
    TuiInput,
    TuiLabel,
    TuiMapperPipe,
    TuiNotification,
    TuiValidator,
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
  protected readonly edit =
    this.pkg && this.terms
      ? vestingScheduleEdit(this.pkg, this.terms)
      : undefined
  protected readonly editProblem = this.edit?.problem
  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly units = Object.keys(UNITS) as Unit[]
  protected readonly unitName = (unit: Unit) => UNITS[unit]
  protected readonly describe = describeVestingTerms

  protected readonly pending = signal<'save' | 'delete' | null>(null)
  private readonly dialogs = inject(TuiDialogService)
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

  private readonly built = computed(() => buildVestingSchedule(this.parts()))
  protected readonly problems = computed(
    () => {
      const built = this.built()
      return 'problems' in built ? built.problems : []
    },
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  )
  protected readonly scheduleProblems = computed(() =>
    this.problems().filter(problem => problem.part === undefined),
  )
  protected readonly summary = computed(() => {
    const built = this.built()
    return 'problems' in built ? '' : describeVestingTerms(built)
  })
  protected readonly validator = (
    problems: readonly ScheduleProblem[],
    part: number,
    field: SchedulePartField,
  ) =>
    engineValidator(
      problems.find(p => p.part === part && p.field === field)?.message,
    )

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

  protected remove(id: string) {
    this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: 'Delete this schedule?',
        size: 's',
        data: {
          content: 'No security uses it. The change log records its deletion.',
          yes: 'Delete',
          no: 'Keep',
          appearance: ['primary-destructive', 'flat'],
        },
      })
      .pipe(filter(Boolean))
      .subscribe(() =>
        this.commit('delete', () =>
          this.capTable.removeVestingSchedule(id, this.basedOn),
        ),
      )
  }

  protected submit() {
    const name = this.form.controls.name.value
    const schedule = this.editProblem ? undefined : JSON.stringify(this.parts())
    const values = {
      ...(name !== this.terms?.name && { name }),
      ...(schedule !== undefined &&
        schedule !== JSON.stringify(this.edit?.parts) && { schedule }),
    }
    tuiMarkControlAsTouchedAndValidate(this.form)
    if (values.schedule && this.problems().length) return
    return this.commit('save', async () => {
      if (this.terms && !Object.keys(values).length) return
      await this.capTable.saveObject(
        'vestingTerms',
        this.terms?.id ?? newEntityId(),
        this.basedOn,
        values,
      )
    })
  }

  private async commit(action: 'save' | 'delete', write: () => Promise<void>) {
    if (this.pending() !== null) return
    this.pending.set(action)
    this.error.set('')
    try {
      await write()
      this.context.$implicit.complete()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.pending.set(null)
    }
  }
}

export const VESTING_SCHEDULE = new PolymorpheusComponent(VestingScheduleDialog)
