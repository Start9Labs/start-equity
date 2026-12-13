import { Component, inject, signal } from '@angular/core'
import {
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms'
import { acceptance, retraction, type SecurityView } from '@start-equity/engine'
import { TuiDay, tuiMarkControlAsTouchedAndValidate } from '@taiga-ui/cdk'
import {
  TuiButton,
  type TuiDialogContext,
  TuiError,
  TuiInput,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
  tuiValidationErrorsProvider,
} from '@taiga-ui/core'
import { TuiButtonLoading, TuiInputDate } from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { CapTableService, ledgerToday } from '../../services/cap-table.service'
import { newEntityId } from '../../services/entity-id'

type Action = 'accept' | 'retract'

/** Records an acceptance made outside StartEquity, or retracts an unaccepted security. */
@Component({
  template: `
    <header tuiHeader>
      <h2 tuiTitle [id]="context.id">
        {{ retracting ? 'Retract' : 'Record acceptance of' }}
        {{ context.data.security.customId }}
      </h2>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="submit()">
      <p>
        @if (retracting) {
          The security comes off the cap table on the retraction date. Only a
          security its holder hasn't accepted can be retracted.
        } @else {
          For an acceptance made outside StartEquity, such as a signed grant
          agreement.
        }
      </p>
      <tui-textfield>
        <label tuiLabel>
          {{ retracting ? 'Retracted on' : 'Accepted on' }}
        </label>
        <input tuiInputDate formControlName="date" />
        <tui-calendar *tuiDropdown />
      </tui-textfield>
      <tui-error formControlName="date" />
      @if (retracting) {
        <tui-textfield>
          <label tuiLabel>Reason</label>
          <input tuiInput formControlName="reason" />
        </tui-textfield>
        <tui-error formControlName="reason" />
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
        <button
          tuiButton
          [appearance]="retracting ? 'primary-destructive' : 'primary'"
          [loading]="saving()"
        >
          {{ retracting ? 'Retract' : 'Record acceptance' }}
        </button>
      </footer>
    </form>
  `,
  providers: [tuiValidationErrorsProvider({ required: 'Required' })],
  imports: [
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiError,
    TuiForm,
    TuiHeader,
    TuiInput,
    TuiInputDate,
    TuiNotification,
    TuiTextfield,
    TuiTitle,
  ],
})
class Lifecycle {
  private readonly capTable = inject(CapTableService)
  private readonly basedOn = this.capTable.loadedLedger().seq

  protected readonly context =
    injectContext<
      TuiDialogContext<void, { security: SecurityView; action: Action }>
    >()
  protected readonly retracting = this.context.data.action === 'retract'
  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly form = inject(NonNullableFormBuilder).group({
    date: [
      this.retracting
        ? TuiDay.jsonParse(ledgerToday())
        : TuiDay.jsonParse(this.context.data.security.date),
      Validators.required,
    ],
    reason: ['', this.retracting ? Validators.required : []],
  })

  protected async submit() {
    tuiMarkControlAsTouchedAndValidate(this.form)
    if (this.form.invalid) return
    const { security } = this.context.data
    const { date, reason } = this.form.getRawValue()
    const iso = date!.toJSON()
    this.saving.set(true)
    this.error.set('')
    try {
      const id = newEntityId()
      await this.capTable.append(
        this.basedOn,
        [
          this.retracting
            ? retraction(security, id, iso, reason)
            : acceptance(security, id, iso),
        ],
        `${this.retracting ? 'Retracted' : 'Recorded acceptance of'} ${security.customId}`,
      )
      this.context.$implicit.complete()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.saving.set(false)
    }
  }
}

export const LIFECYCLE = new PolymorpheusComponent(Lifecycle)
