import { Component, computed, inject, signal } from '@angular/core'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import {
  TuiButton,
  type TuiDialogContext,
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
import type { Signing } from '../services/api.service'
import { SigningService } from '../services/signing.service'
import { hasDistinctOptionLabels } from './select-labels'

const KINDS = [
  { kind: 'equity_compensation', label: 'Equity awards' },
  { kind: 'stock', label: 'Stock' },
] as const

/** Sets the agreement a plan's new drafts start with, for awards and for stock. */
@Component({
  template: `
    <header tuiHeader>
      <h2 tuiTitle [id]="context.id">
        Agreements for {{ context.data.name }}
        <span tuiSubtitle>New drafts in the plan start with these.</span>
      </h2>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="submit()">
      @for (item of kinds; track item.kind) {
        @let ids = options()[item.kind];
        @let nativePicker =
          isMobile && hasDistinctOptionLabels(ids, agreementName);
        <tui-textfield
          tuiChevron
          [stringify]="agreementName"
          [tuiTextfieldCleaner]="false"
        >
          <label tuiLabel>{{ item.label }}</label>
          @if (nativePicker) {
            <select
              tuiSelect
              [formControlName]="item.kind"
              [items]="ids"
            ></select>
          } @else {
            <input tuiSelect [formControlName]="item.kind" />
          }
          @if (!nativePicker) {
            <tui-data-list-wrapper *tuiDropdown [items]="ids" />
          }
        </tui-textfield>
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
    TuiLabel,
    TuiNotification,
    TuiSelect,
    TuiTextfield,
    TuiTitle,
  ],
})
class PlanAgreementsDialog {
  private readonly signing = inject(SigningService)

  protected readonly context = injectContext<
    TuiDialogContext<
      void,
      {
        id: string
        name: string
        basedOn: number
        current: Signing['plans'][string]
      }
    >
  >()
  private readonly current = this.context.data.current

  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly hasDistinctOptionLabels = hasDistinctOptionLabels
  protected readonly kinds = KINDS
  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly form = inject(NonNullableFormBuilder).group({
    equity_compensation: [this.current.equity_compensation ?? ''],
    stock: [this.current.stock ?? ''],
  })
  protected readonly options = computed(() => {
    const ids = (kind: string) => [
      '',
      ...(this.signing.agreements() ?? [])
        .filter(s => s.securityKind === kind)
        .map(s => s.id),
    ]
    return {
      equity_compensation: ids('equity_compensation'),
      stock: ids('stock'),
    }
  })
  protected readonly agreementName = (id: string) =>
    id ? (this.signing.byId().get(id)?.name ?? id) : 'None'

  protected async submit() {
    if (this.saving()) return
    this.saving.set(true)
    this.error.set('')
    try {
      for (const { kind } of KINDS) {
        const control = this.form.controls[kind]
        if (control.value === (this.current[kind] ?? '')) continue
        await this.signing.setPlanAgreement(
          this.context.data.id,
          kind,
          control.value || null,
          this.context.data.basedOn,
        )
      }
      this.context.$implicit.complete()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.saving.set(false)
    }
  }
}

export const PLAN_AGREEMENTS = new PolymorpheusComponent(PlanAgreementsDialog)
