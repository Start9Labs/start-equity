import { Component, inject, signal } from '@angular/core'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import {
  draftPeriod,
  draftWindows,
  type PeriodType,
} from '@start-equity/engine'
import {
  optionTermsProblem,
  type OptionTerms,
} from '@start-equity/engine/option-terms'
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
import { CapTableService } from '../services/cap-table.service'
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
        <fieldset [appExerciseWindow]="row"></fieldset>
      }
      <fieldset formGroupName="term">
        <legend>Option term</legend>
        <tui-textfield>
          <label tuiLabel>Expires after</label>
          <input tuiInput inputmode="numeric" formControlName="period" />
        </tui-textfield>
        <tui-textfield
          tuiChevron
          [stringify]="unitName"
          [tuiTextfieldCleaner]="false"
        >
          <label tuiLabel>Unit</label>
          <input tuiSelect formControlName="period_type" />
          <tui-data-list-wrapper *tuiDropdown [items]="units" />
        </tui-textfield>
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
class OptionTermsDialog {
  private readonly capTable = inject(CapTableService)
  private readonly basedOn = this.capTable.packageSeq()!
  private readonly fb = inject(NonNullableFormBuilder)

  protected readonly context =
    injectContext<TuiDialogContext<void, OptionTermsData>>()
  protected readonly data = this.context.data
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

  protected async submit() {
    if (this.saving()) return
    const { windows, term } = this.form.getRawValue()
    const terms: OptionTerms = {
      windows: draftWindows(filledWindows(windows)),
      term: term.period ? { ...term, period: draftPeriod(term.period) } : null,
    }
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
