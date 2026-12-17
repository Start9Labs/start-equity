import { Component, computed, inject, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import {
  draftPeriod,
  draftWindows,
  type PeriodType,
} from '@start-equity/engine'
import {
  optionTermsFieldProblems,
  optionTermsProblem,
  type OptionTerms,
} from '@start-equity/engine/option-terms'
import {
  TuiMapperPipe,
  tuiMarkControlAsTouchedAndValidate,
  TuiValidator,
} from '@taiga-ui/cdk'
import {
  TuiButton,
  type TuiDialogContext,
  TuiError,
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
import { map, startWith } from 'rxjs'
import { CapTableService } from '../services/cap-table.service'
import { engineValidator } from './validators'
import {
  EXERCISE_WINDOW_HELP,
  ExerciseWindow,
  filledWindows,
  PERIOD_TYPES,
  UNITS,
  windowsForm,
} from './exercise-windows'

export interface OptionTermsData {
  id: string
  name: string
  terms: OptionTerms | null
}

/** Sets the exercise windows and option term a plan's new grants start from. */
@Component({
  template: `
    <header tuiHeader>
      <h2 tuiTitle [id]="context.id">
        Option terms for {{ data.name }}
        <span tuiSubtitle>
          New options in the plan start with these. {{ windowHelp }}
        </span>
      </h2>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="submit()">
      @for (row of form.controls.windows.controls; track row) {
        <fieldset
          [appExerciseWindow]="row"
          [problem]="problems()[row.controls.reason.value]"
        ></fieldset>
      }
      <fieldset formGroupName="term">
        <legend>Option term</legend>
        <div tuiForm="m">
          <tui-textfield>
            <label tuiLabel>Expires after</label>
            <input
              tuiInput
              inputmode="numeric"
              formControlName="period"
              [tuiValidator]="problems().term | tuiMapper: validator"
            />
          </tui-textfield>
          <tui-error formControlName="period" />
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
                formControlName="period_type"
                [items]="units"
              ></select>
            } @else {
              <input tuiSelect formControlName="period_type" />
            }
            @if (!isMobile) {
              <tui-data-list-wrapper *tuiDropdown [items]="units" />
            }
          </tui-textfield>
        </div>
      </fieldset>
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
    ExerciseWindow,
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
    TuiSelect,
    TuiTextfield,
    TuiTitle,
    TuiValidator,
  ],
})
class OptionTermsDialog {
  private readonly capTable = inject(CapTableService)
  private readonly basedOn = this.capTable.packageSeq()!
  private readonly fb = inject(NonNullableFormBuilder)

  protected readonly context =
    injectContext<TuiDialogContext<void, OptionTermsData>>()
  protected readonly data = this.context.data
  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly units = PERIOD_TYPES
  protected readonly unitName = (unit: PeriodType) => UNITS[unit]
  protected readonly windowHelp = EXERCISE_WINDOW_HELP

  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly form = this.fb.group({
    windows: windowsForm(this.fb, this.data.terms?.windows ?? []),
    term: this.fb.group({
      period: [String(this.data.terms?.term?.period ?? '')],
      period_type: [
        this.data.terms?.term?.period_type ?? ('YEARS' as PeriodType),
      ],
    }),
  })

  private readonly terms = toSignal(
    this.form.valueChanges.pipe(
      startWith(null),
      map((): OptionTerms => {
        const { windows, term } = this.form.getRawValue()
        return {
          windows: draftWindows(filledWindows(windows)),
          term: term.period
            ? { ...term, period: draftPeriod(term.period) }
            : null,
        }
      }),
    ),
    { requireSync: true },
  )
  protected readonly problems = computed(() =>
    optionTermsFieldProblems(this.terms(), this.data.terms),
  )
  protected readonly validator = engineValidator

  protected async submit() {
    if (this.saving()) return
    tuiMarkControlAsTouchedAndValidate(this.form)
    if (Object.keys(this.problems()).length) return
    const terms = this.terms()
    const problem = optionTermsProblem(terms)
    if (problem) {
      this.error.set(problem)
      return
    }
    this.saving.set(true)
    this.error.set('')
    try {
      await this.capTable.saveOptionTerms(
        this.data.id,
        terms.windows.length || terms.term ? terms : null,
        this.basedOn,
      )
      this.context.$implicit.complete()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.saving.set(false)
    }
  }
}

export const OPTION_TERMS = new PolymorpheusComponent(OptionTermsDialog)
