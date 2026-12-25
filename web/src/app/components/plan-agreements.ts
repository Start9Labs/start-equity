import { Component, inject, signal, viewChildren } from '@angular/core'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import {
  TuiButton,
  type TuiDialogContext,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiButtonLoading } from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import type { Signing } from '../services/api.service'
import { SigningService } from '../services/signing.service'
import { TemplatePicker } from './template-picker'

const KINDS = [
  { kind: 'equity_compensation', label: 'Equity awards' },
  { kind: 'stock', label: 'Stock' },
] as const

/** Sets the template a plan's new drafts start with, for awards and for stock. */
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
        <app-template-picker
          [control]="form.controls[item.kind]"
          [kind]="item.kind"
          [label]="item.label"
        />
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
    TemplatePicker,
    TuiButton,
    TuiButtonLoading,
    TuiForm,
    TuiHeader,
    TuiNotification,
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

  private readonly pickers = viewChildren(TemplatePicker)
  protected readonly kinds = KINDS
  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly form = inject(NonNullableFormBuilder).group({
    equity_compensation: [this.current.equity_compensation ?? ''],
    stock: [this.current.stock ?? ''],
  })
  protected async submit() {
    if (this.saving()) return
    const changes = KINDS.flatMap(({ kind }) => {
      const { value } = this.form.controls[kind]
      const template = this.pickers()
        .find(picker => picker.kind() === kind)
        ?.template()
      return value === (this.current[kind] ?? '') || (value && !template)
        ? []
        : [{ kind, template: template ?? null }]
    })
    this.saving.set(true)
    this.error.set('')
    try {
      for (const { kind, template } of changes) {
        await this.signing.setPlanAgreement(
          this.context.data.id,
          kind,
          template,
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
