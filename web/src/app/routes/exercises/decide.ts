import { Component, inject, signal } from '@angular/core'
import {
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms'
import { suggestedCustomId, type ExerciseRequest } from '@start-equity/engine'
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
import { ExercisesService } from '../../services/exercises.service'

export interface DecideData {
  request: ExerciseRequest
  summary: string
  label: string
  decision: { status: 'approved'; basedOn: number } | { status: 'rejected' }
}

/** Approves an exercise request, recording the exercise, or rejects it with a reason. */
@Component({
  template: `
    <header tuiHeader>
      <h2 tuiTitle [id]="context.id">
        {{ approving ? 'Approve' : 'Reject' }} the exercise of
        {{ data.label }}
      </h2>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="submit()">
      <p>{{ data.summary }}</p>
      @if (approving) {
        <p>
          Approving records the exercise and issues the shares in a new
          certificate. Confirm the payment has arrived first.
        </p>
        <tui-textfield>
          <label tuiLabel>Exercised on</label>
          <input tuiInputDate formControlName="date" />
          <tui-calendar *tuiDropdown />
        </tui-textfield>
        <tui-error formControlName="date" />
        <tui-textfield>
          <label tuiLabel>New certificate ID</label>
          <input tuiInput formControlName="customId" />
        </tui-textfield>
        <tui-error formControlName="customId" />
        <tui-textfield>
          <label tuiLabel>Consideration (optional)</label>
          <input tuiInput formControlName="consideration" />
        </tui-textfield>
      } @else {
        <tui-textfield>
          <label tuiLabel>Reason, shown to the holder</label>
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
          [appearance]="approving ? 'primary' : 'primary-destructive'"
          [loading]="saving()"
        >
          {{ approving ? 'Approve' : 'Reject' }}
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
class Decide {
  private readonly exercises = inject(ExercisesService)
  private readonly capTable = inject(CapTableService)

  protected readonly context =
    injectContext<TuiDialogContext<void, DecideData>>()
  protected readonly data = this.context.data
  protected readonly approving = this.data.decision.status === 'approved'
  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly form = inject(NonNullableFormBuilder).group({
    date: [
      TuiDay.jsonParse(ledgerToday()) as TuiDay | null,
      this.approving ? Validators.required : [],
    ],
    customId: [this.suggestedId(), this.approving ? Validators.required : []],
    consideration: [this.data.request.payment],
    reason: ['', this.approving ? [] : Validators.required],
  })

  private suggestedId() {
    const pkg = this.capTable.package()
    return pkg
      ? suggestedCustomId(pkg, 'stock', this.data.request.terms.stockClassId)
      : ''
  }

  protected async submit() {
    tuiMarkControlAsTouchedAndValidate(this.form)
    if (this.form.invalid) return
    const { date, customId, consideration, reason } = this.form.getRawValue()
    this.saving.set(true)
    this.error.set('')
    try {
      const { request, decision } = this.data
      if (decision.status === 'approved') {
        await this.capTable.approveExercise(request.id, decision.basedOn, {
          date: date!.toJSON(),
          customId,
          consideration,
        })
      } else {
        await this.exercises.reject(request.id, reason)
      }
      this.context.$implicit.complete()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.saving.set(false)
    }
  }
}

export const DECIDE = new PolymorpheusComponent(Decide)
