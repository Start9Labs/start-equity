import { Component, inject, signal } from '@angular/core'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import {
  EngineError,
  issuanceOf,
  reverseTermination,
  type Stakeholder,
} from '@start-equity/engine'
import { tuiMarkControlAsTouchedAndValidate } from '@taiga-ui/cdk'
import {
  TuiButton,
  type TuiDialogContext,
  TuiError,
  TuiInput,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiButtonLoading } from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { required } from '../../components/validators'
import { formatQuantity } from '../../pipes/format'
import { CapTableService } from '../../services/cap-table.service'

/** Takes a termination off the ledger, listing the cancelled awards that come back. */
@Component({
  template: `
    <header tuiHeader>
      <h2 tuiTitle [id]="context.id">
        Reverse the termination of {{ stakeholder.name.legal_name }}
      </h2>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="submit()">
      @if ('error' in preview) {
        <div tuiNotification appearance="warning">{{ preview.error }}</div>
      } @else {
        <ul>
          <li>
            Vesting and the last day to exercise go back to what they were
            without it.
          </li>
          @for (line of preview.lines; track line.id) {
            <li>{{ line.text }}</li>
          }
          <li>
            If the termination changed their relationship, and it hasn’t changed
            since, it goes back too.
          </li>
        </ul>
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
        <button tuiButton [disabled]="'error' in preview" [loading]="saving()">
          Reverse
        </button>
      </footer>
    </form>
  `,
  styles: `
    ul {
      margin: 0;
      padding-inline-start: 1.25rem;
    }
  `,
  imports: [
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiError,
    TuiForm,
    TuiHeader,
    TuiInput,
    TuiNotification,
    TuiTextfield,
    TuiTitle,
  ],
})
class ReverseTermination {
  private readonly capTable = inject(CapTableService)
  private readonly pkg = this.capTable.package()!
  private readonly basedOn = this.capTable.packageSeq()!

  protected readonly context =
    injectContext<
      TuiDialogContext<void, { stakeholder: Stakeholder; id: string }>
    >()
  protected readonly stakeholder = this.context.data.stakeholder
  protected readonly preview = this.effects()
  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly form = inject(NonNullableFormBuilder).group({
    reason: ['', required('Reason')],
  })

  private effects() {
    try {
      const { removed } = reverseTermination(
        this.pkg,
        this.stakeholder.id,
        this.context.data.id,
      )
      return {
        lines: removed.flatMap(tx =>
          tx.object_type === 'TX_EQUITY_COMPENSATION_CANCELLATION'
            ? [
                {
                  id: tx.id,
                  text: `${issuanceOf(this.pkg, tx.security_id)?.custom_id ?? tx.security_id}: the ${formatQuantity(tx.quantity)} cancelled shares come back.`,
                },
              ]
            : [],
        ),
      }
    } catch (error) {
      if (error instanceof EngineError) return { error: error.message }
      throw error
    }
  }

  protected async submit() {
    tuiMarkControlAsTouchedAndValidate(this.form)
    if (this.form.invalid || this.saving()) return
    this.saving.set(true)
    this.error.set('')
    try {
      await this.capTable.reverseTermination(
        this.stakeholder.id,
        this.basedOn,
        this.context.data.id,
        this.form.getRawValue().reason,
      )
      this.context.$implicit.complete()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.saving.set(false)
    }
  }
}

export const REVERSE_TERMINATION = new PolymorpheusComponent(ReverseTermination)
