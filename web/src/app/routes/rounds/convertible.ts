import { Component, inject } from '@angular/core'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import {
  CONVERTIBLE_TERMS,
  type ConvertibleTerms,
  type RoundConvertible,
} from '@start-equity/engine/round'
import {
  TuiButton,
  TuiCheckbox,
  type TuiDialogContext,
  TuiIcon,
  TuiInput,
  TuiLabel,
  TuiTextfield,
  TuiTitle,
} from '@taiga-ui/core'
import {
  TuiChevron,
  TuiDataListWrapper,
  TuiSelect,
  TuiTooltip,
} from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { TERMS } from './labels'

export interface ConvertibleData {
  /** Set for a convertible on the cap table. */
  label?: string
  /** What the cap table records, shown where a field keeps it. */
  recorded?: Record<'terms' | 'amount' | 'cap' | 'discount', string>
  row: RoundConvertible
  canRemove: boolean
}

/** The model's terms for a convertible; null removes its entry from the model. */
@Component({
  template: `
    <header tuiHeader>
      <h2 tuiTitle [id]="context.id">
        {{
          data.label ?? (data.row.name ? data.row.name : 'Add a convertible')
        }}
      </h2>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="apply()">
      @if (data.label) {
        <label tuiLabel>
          <input type="checkbox" tuiCheckbox formControlName="include" />
          Converts in this round
        </label>
      } @else {
        <tui-textfield>
          <label tuiLabel>Name</label>
          <input tuiInput formControlName="name" />
        </tui-textfield>
      }
      <tui-textfield
        tuiChevron
        [stringify]="termsLabel"
        [tuiTextfieldCleaner]="false"
      >
        <label tuiLabel>Terms</label>
        @if (isMobile) {
          <select tuiSelect formControlName="terms" [items]="terms"></select>
        } @else {
          <input tuiSelect formControlName="terms" />
        }
        @if (!isMobile) {
          <tui-data-list-wrapper *tuiDropdown [items]="terms" />
        }
      </tui-textfield>
      <tui-textfield>
        <label tuiLabel>Amount converting</label>
        <input tuiInput formControlName="amount" />
        <tui-icon [tuiTooltip]="'Interest included. ' + blank('amount')" />
      </tui-textfield>
      <fieldset>
        <tui-textfield>
          <label tuiLabel>Valuation cap</label>
          <input tuiInput formControlName="cap" />
          @if (blank('cap'); as hint) {
            <tui-icon [tuiTooltip]="hint" />
          }
        </tui-textfield>
        <tui-textfield>
          <label tuiLabel>Discount (%)</label>
          <input tuiInput formControlName="discount" />
          @if (blank('discount'); as hint) {
            <tui-icon [tuiTooltip]="hint" />
          }
        </tui-textfield>
      </fieldset>
      <footer>
        @if (data.canRemove) {
          <button
            tuiButton
            appearance="flat-destructive"
            type="button"
            (click)="context.completeWith(null)"
          >
            {{ data.label ? 'Remove override' : 'Remove' }}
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
        <button tuiButton>Apply</button>
      </footer>
    </form>
  `,
  imports: [
    ReactiveFormsModule,
    TuiButton,
    TuiCheckbox,
    TuiChevron,
    TuiDataListWrapper,
    TuiForm,
    TuiHeader,
    TuiIcon,
    TuiInput,
    TuiLabel,
    TuiSelect,
    TuiTextfield,
    TuiTitle,
    TuiTooltip,
  ],
})
class ConvertibleTermsDialog {
  protected readonly context =
    injectContext<TuiDialogContext<RoundConvertible | null, ConvertibleData>>()
  protected readonly data = this.context.data
  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly terms: readonly (ConvertibleTerms | '')[] = this.data.label
    ? ['', ...CONVERTIBLE_TERMS]
    : CONVERTIBLE_TERMS
  protected readonly termsLabel = (terms: ConvertibleTerms | '') =>
    terms ? TERMS[terms] : (this.data.recorded?.terms ?? 'Not recorded')
  protected readonly form = inject(NonNullableFormBuilder).group({
    include: [this.data.row.include],
    name: [this.data.row.name ?? ''],
    terms: [
      (this.data.row.terms ?? (this.data.label ? '' : 'POST_MONEY_SAFE')) as
        ConvertibleTerms | '',
    ],
    amount: [this.data.row.amount ?? ''],
    cap: [this.data.row.cap ?? ''],
    discount: [this.data.row.discount ?? ''],
  })

  protected blank(key: keyof NonNullable<ConvertibleData['recorded']>) {
    const recorded = this.data.recorded?.[key]
    return recorded === undefined ? '' : `Leave blank for ${recorded}.`
  }

  protected apply() {
    const { terms, ...row } = this.form.getRawValue()
    this.context.completeWith({
      ...this.data.row,
      ...row,
      name: this.data.label ? undefined : row.name,
      terms: terms || undefined,
    })
  }
}

export const CONVERTIBLE_TERMS_DIALOG = new PolymorpheusComponent(
  ConvertibleTermsDialog,
)
