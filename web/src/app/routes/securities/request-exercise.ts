import { Component, computed, inject, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import {
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms'
import {
  dec,
  exerciseRequestTerms,
  isUnsignedDecimal,
  type ExerciseTerms,
  type SecurityView,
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
  tuiValidationErrorsProvider,
} from '@taiga-ui/core'
import { TuiButtonLoading } from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { formatMoney, formatQuantity } from '../../pipes/format'
import { formatExerciseCost } from '../../pipes/format-values'
import { ExercisesService } from '../../services/exercises.service'

interface RequestExerciseData {
  security: SecurityView
  terms: ExerciseTerms
  basedOn: number
}

@Component({
  template: `
    <header tuiHeader>
      <h2 tuiTitle [id]="context.id">
        Exercise options of {{ security.customId }}
      </h2>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="submit()">
      <p>{{ intro }}</p>
      <tui-textfield>
        <label tuiLabel>Options to exercise</label>
        <input tuiInput inputmode="decimal" formControlName="quantity" />
      </tui-textfield>
      <tui-error formControlName="quantity" />
      <tui-textfield>
        <label tuiLabel>How you will pay</label>
        <input tuiInput formControlName="payment" />
      </tui-textfield>
      <tui-error formControlName="payment" />
      @if (cost(); as cost) {
        <p>You will pay {{ cost }}, plus any tax the exercise brings.</p>
      }
      @if (unvested()) {
        <div tuiNotification appearance="warning">
          You are exercising shares that have not vested. In the US, an 83(b)
          election for them must be filed with the IRS within 30 days of the
          exercise; ask a tax advisor whether to make one.
        </div>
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
        <button tuiButton [loading]="saving()">Send request</button>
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
    TuiNotification,
    TuiTextfield,
    TuiTitle,
  ],
})
class RequestExercise {
  private readonly exercises = inject(ExercisesService)

  protected readonly context =
    injectContext<TuiDialogContext<void, RequestExerciseData>>()
  protected readonly security = this.context.data.security
  private readonly terms = this.context.data.terms
  protected readonly intro = `${formatQuantity(this.security.vested)} are vested, at ${formatMoney(this.terms.price)} each.${
    this.security.earlyExercisable
      ? ` The grant is early exercisable, so you can exercise up to ${formatQuantity(this.security.exercisable)}: shares exercised before they vest keep vesting on its schedule, and if you leave, the company can buy back those still unvested at your exercise price.`
      : ''
  } The company reviews your request and issues the shares once your payment arrives.`
  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly form = inject(NonNullableFormBuilder).group({
    quantity: [
      dec(this.security.vested).isZero()
        ? this.security.exercisable
        : this.security.vested,
      Validators.required,
    ],
    payment: ['', Validators.required],
  })
  private readonly quantity = toSignal(
    this.form.controls.quantity.valueChanges,
    { initialValue: this.form.controls.quantity.value },
  )
  private readonly requestedTerms = computed(() => {
    const quantity = this.quantity().trim()
    return isUnsignedDecimal(quantity)
      ? exerciseRequestTerms(
          this.terms,
          dec(quantity),
          dec(this.security.vested),
        )
      : this.terms
  })
  protected readonly unvested = computed(() => !!this.requestedTerms().unvested)
  protected readonly cost = computed(() => {
    const quantity = this.quantity().trim()
    return isUnsignedDecimal(quantity)
      ? formatExerciseCost(quantity, this.terms.price)
      : ''
  })

  protected async submit() {
    tuiMarkControlAsTouchedAndValidate(this.form)
    if (this.form.invalid) return
    const { quantity, payment } = this.form.getRawValue()
    this.saving.set(true)
    this.error.set('')
    try {
      await this.exercises.request(
        this.security.id,
        quantity,
        payment,
        this.requestedTerms(),
        this.context.data.basedOn,
      )
      this.context.$implicit.complete()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.saving.set(false)
    }
  }
}

export const REQUEST_EXERCISE = new PolymorpheusComponent(RequestExercise)
