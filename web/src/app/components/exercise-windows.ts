import { Component, inject, input } from '@angular/core'
import {
  type NonNullableFormBuilder,
  ReactiveFormsModule,
} from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import {
  describeWindow,
  TERMINATION_TYPES,
  type DraftWindow,
  type PeriodType,
  type TerminationWindow,
} from '@start-equity/engine'
import { TuiMapperPipe, TuiValidator } from '@taiga-ui/cdk'
import { TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core'
import { TuiChevron, TuiDataListWrapper, TuiSelect } from '@taiga-ui/kit'
import { TuiForm } from '@taiga-ui/layout'
import { sentence } from '../pipes/format'
import type { InfoRow } from './info-card'
import { engineValidator } from './validators'

export const UNITS: Record<PeriodType, string> = {
  DAYS: 'Days',
  MONTHS: 'Months',
  YEARS: 'Years',
}

export const PERIOD_TYPES = Object.keys(UNITS) as PeriodType[]

export const EXERCISE_WINDOW_HELP =
  'Leave blank to keep the grant’s expiration. Enter 0 to allow exercise through the termination date.'

const REASONS = Object.keys(TERMINATION_TYPES) as TerminationWindow['reason'][]

/** A row per termination type, blank where the windows give none. */
export const windowRows = (
  windows: readonly (DraftWindow | TerminationWindow)[],
): DraftWindow[] =>
  REASONS.map(reason => {
    const window = windows.find(w => w.reason === reason)
    return {
      reason,
      period: String(window?.period ?? ''),
      period_type: window?.period_type ?? 'MONTHS',
    }
  })

export const windowsForm = (
  fb: NonNullableFormBuilder,
  windows: readonly (DraftWindow | TerminationWindow)[],
) =>
  fb.array(
    windowRows(windows).map(({ reason, period, period_type }) =>
      fb.group({
        reason: [reason],
        period: [period],
        period_type: [period_type],
      }),
    ),
  )

export const windowInfoRows = (
  windows: readonly TerminationWindow[],
): InfoRow[] =>
  REASONS.map(reason => ({
    key: `window:${reason}`,
    label: TERMINATION_TYPES[reason],
    value: [
      ...new Set(
        windows
          .filter(window => window.reason === reason)
          .map(window => sentence(describeWindow(window))),
      ),
    ].join('; '),
  }))

/** The rows with a period, as a draft holds them. */
export const filledWindows = (rows: readonly DraftWindow[]): DraftWindow[] =>
  rows.filter(row => row.period !== '')

@Component({
  selector: 'fieldset[appExerciseWindow]',
  template: `
    @let controls = row().controls;
    <legend>{{ typeName[controls.reason.value] }}</legend>
    <div tuiForm="m">
      <tui-textfield>
        <label tuiLabel>Exercise within</label>
        <input
          tuiInput
          inputmode="numeric"
          [formControl]="controls.period"
          [tuiValidator]="problem() | tuiMapper: validator"
        />
      </tui-textfield>
      <tui-error [formControl]="controls.period" />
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
            [formControl]="controls.period_type"
            [items]="units"
          ></select>
        } @else {
          <input tuiSelect [formControl]="controls.period_type" />
        }
        @if (!isMobile) {
          <tui-data-list-wrapper *tuiDropdown [items]="units" />
        }
      </tui-textfield>
    </div>
  `,
  imports: [
    ReactiveFormsModule,
    TuiChevron,
    TuiDataListWrapper,
    TuiError,
    TuiForm,
    TuiInput,
    TuiLabel,
    TuiMapperPipe,
    TuiSelect,
    TuiTextfield,
    TuiValidator,
  ],
})
export class ExerciseWindow {
  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly units = PERIOD_TYPES
  protected readonly unitName = (unit: PeriodType) => UNITS[unit]
  protected readonly typeName = TERMINATION_TYPES

  public readonly row = input.required<
    ReturnType<typeof windowsForm>['controls'][number]
  >({ alias: 'appExerciseWindow' })

  public readonly problem = input<string>()

  protected readonly validator = engineValidator
}
