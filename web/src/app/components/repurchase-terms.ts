import { Component, inject, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import {
  describeRepurchaseTerms,
  REPURCHASE_PRICES,
  repurchaseTermsProblem,
  type PeriodType,
  type RepurchasePrice,
  type RepurchaseRight,
  type RepurchaseTerms,
  type RepurchaseTermsSubject,
} from '@start-equity/engine/repurchase'
import {
  TuiButton,
  TuiCheckbox,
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

export interface RepurchaseTermsData {
  subject: RepurchaseTermsSubject
  id: string
  name: string
  /** Null applies the inherited terms, if any. */
  terms: RepurchaseTerms | null
  inherited?: { name: string; terms: RepurchaseTerms }
}

type Choice = RepurchasePrice | 'NONE'

const CHOICE_LABELS: Record<Choice, string> = {
  NONE: 'No right',
  COST: 'Repurchased at cost',
  LOWER_OF_COST_AND_FMV:
    'Repurchased at the lower of cost and fair market value',
  FMV: 'Repurchased at fair market value',
  FORFEIT: 'Forfeited',
}

const UNITS: Record<PeriodType, string> = {
  DAYS: 'Days',
  MONTHS: 'Months',
  YEARS: 'Years',
}

/** Sets a plan's repurchase terms, or a certificate's own. */
@Component({
  template: `
    <header tuiHeader>
      <h2 tuiTitle [id]="context.id">
        Repurchase terms for {{ data.name }}
        <span tuiSubtitle>
          The company's rights over the shares a holder keeps when they leave,
          counted from the termination, or from a later exercise.
        </span>
      </h2>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="submit()">
      @if (data.subject === 'security') {
        <label tuiLabel>
          <input type="checkbox" tuiCheckbox formControlName="own" />
          Set its own terms
        </label>
        @if (!value().own) {
          <p>
            @if (data.inherited; as inherited) {
              It follows {{ inherited.name }}: {{ describe(inherited.terms) }}.
            } @else {
              It inherits no repurchase terms.
            }
          </p>
        }
      }
      @if (data.subject === 'plan' || value().own) {
        @for (shares of sides; track shares) {
          <tui-textfield
            tuiChevron
            [stringify]="choiceName"
            [tuiTextfieldCleaner]="false"
          >
            <label tuiLabel>
              {{ shares === 'unvested' ? 'Unvested' : 'Vested' }} shares
            </label>
            <input tuiSelect [formControlName]="shares" />
            <tui-data-list-wrapper *tuiDropdown [items]="choices[shares]" />
          </tui-textfield>
          @let choice = value()[shares];
          @if (choice !== 'NONE') {
            <fieldset>
              <tui-textfield>
                <label tuiLabel>Within</label>
                <input
                  tuiInput
                  inputmode="numeric"
                  [formControlName]="shares + 'Period'"
                />
              </tui-textfield>
              <tui-textfield
                tuiChevron
                [stringify]="unitName"
                [tuiTextfieldCleaner]="false"
              >
                <label tuiLabel>Unit</label>
                <input tuiSelect [formControlName]="shares + 'Unit'" />
                <tui-data-list-wrapper *tuiDropdown [items]="units" />
              </tui-textfield>
            </fieldset>
          }
        }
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
    TuiCheckbox,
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
class RepurchaseTermsDialog {
  private readonly capTable = inject(CapTableService)
  private readonly basedOn = this.capTable.packageSeq()!

  protected readonly context =
    injectContext<TuiDialogContext<void, RepurchaseTermsData>>()
  protected readonly data = this.context.data
  protected readonly sides = ['unvested', 'vested'] as const
  protected readonly choices = {
    unvested: ['NONE', ...REPURCHASE_PRICES.unvested] as Choice[],
    vested: ['NONE', ...REPURCHASE_PRICES.vested] as Choice[],
  }
  protected readonly units = Object.keys(UNITS) as PeriodType[]
  protected readonly choiceName = (choice: Choice) => CHOICE_LABELS[choice]
  protected readonly unitName = (unit: PeriodType) => UNITS[unit]
  protected readonly describe = describeRepurchaseTerms

  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly form = inject(NonNullableFormBuilder).group({
    own: [this.data.subject === 'plan' || this.data.terms !== null],
    unvested: [(this.data.terms?.unvested?.price ?? 'NONE') as Choice],
    unvestedPeriod: [String(this.data.terms?.unvested?.period ?? 90)],
    unvestedUnit: [this.data.terms?.unvested?.period_type ?? 'DAYS'],
    vested: [(this.data.terms?.vested?.price ?? 'NONE') as Choice],
    vestedPeriod: [String(this.data.terms?.vested?.period ?? 90)],
    vestedUnit: [this.data.terms?.vested?.period_type ?? 'DAYS'],
  })
  protected readonly value = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  })

  private right(
    choice: Choice,
    period: string,
    unit: PeriodType,
  ): RepurchaseRight | null {
    if (choice === 'NONE') return null
    return {
      price: choice,
      period: /^\d+$/.test(period) ? Number(period) : NaN,
      period_type: unit,
    }
  }

  protected async submit() {
    const value = this.form.getRawValue()
    const terms = value.own
      ? {
          unvested: this.right(
            value.unvested,
            value.unvestedPeriod,
            value.unvestedUnit,
          ),
          vested: this.right(
            value.vested,
            value.vestedPeriod,
            value.vestedUnit,
          ),
        }
      : null
    const cleared =
      terms && this.data.subject === 'plan' && !terms.unvested && !terms.vested
    const problem =
      terms && !cleared ? repurchaseTermsProblem(terms) : undefined
    if (problem) {
      this.error.set(problem)
      return
    }
    this.saving.set(true)
    this.error.set('')
    try {
      await this.capTable.saveRepurchaseTerms(
        this.data.subject,
        this.data.id,
        cleared ? null : terms,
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

export const REPURCHASE_TERMS = new PolymorpheusComponent(RepurchaseTermsDialog)
