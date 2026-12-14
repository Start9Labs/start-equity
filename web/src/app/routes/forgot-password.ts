import { Component, inject, signal } from '@angular/core'
import {
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms'
import { RouterLink } from '@angular/router'
import { tuiMarkControlAsTouchedAndValidate } from '@taiga-ui/cdk'
import {
  TuiButton,
  TuiError,
  TuiIcon,
  TuiInput,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
  tuiValidationErrorsProvider,
} from '@taiga-ui/core'
import { TuiButtonLoading } from '@taiga-ui/kit'
import { TuiCardLarge, TuiForm, TuiHeader } from '@taiga-ui/layout'
import { ApiService } from '../services/api.service'

/** Emails a link to choose a new password. */
@Component({
  template: `
    <form
      tuiCardLarge
      appearance="floating"
      tuiForm="m"
      [formGroup]="form"
      (submit.prevent)="send()"
    >
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.key-round" />
        <hgroup tuiTitle>
          <h1>Forgot your password?</h1>
          <p tuiSubtitle>We'll email a link to choose a new one.</p>
        </hgroup>
      </header>
      @if (sent(); as sent) {
        <div tuiNotification appearance="positive">
          If {{ sent }} can reset a password here, check that inbox for a link.
          If you can't find one, ask an admin.
        </div>
      } @else {
        <tui-textfield>
          <label tuiLabel>Email</label>
          <input
            tuiInput
            type="email"
            autocomplete="username"
            formControlName="email"
          />
        </tui-textfield>
        <tui-error formControlName="email" />
        @if (error(); as error) {
          <div tuiNotification appearance="negative">{{ error }}</div>
        }
      }
      <footer>
        @if (!sent()) {
          <button tuiButton [loading]="loading()">Send link</button>
        }
        <a tuiButton appearance="flat" routerLink="/sign-in">Back to sign in</a>
      </footer>
    </form>
  `,
  styles: `
    :host {
      display: grid;
      place-items: center;
      block-size: 100%;
      background: var(--tui-background-base-alt);
    }

    form {
      inline-size: min(24rem, 100% - 2rem);
    }
  `,
  providers: [
    tuiValidationErrorsProvider({
      required: 'Required',
      email: 'Enter an email address',
    }),
  ],
  imports: [
    ReactiveFormsModule,
    RouterLink,
    TuiButton,
    TuiButtonLoading,
    TuiCardLarge,
    TuiError,
    TuiForm,
    TuiHeader,
    TuiIcon,
    TuiInput,
    TuiNotification,
    TuiTextfield,
    TuiTitle,
  ],
})
export default class ForgotPassword {
  private readonly api = inject(ApiService)

  protected readonly loading = signal(false)
  protected readonly error = signal('')
  protected readonly sent = signal('')
  protected readonly form = inject(NonNullableFormBuilder).group({
    email: ['', [Validators.required, Validators.email]],
  })

  protected async send() {
    tuiMarkControlAsTouchedAndValidate(this.form)
    if (this.form.invalid) return
    const { email } = this.form.getRawValue()
    this.loading.set(true)
    this.error.set('')
    try {
      await this.api.requestPasswordReset(email)
      this.sent.set(email)
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.loading.set(false)
    }
  }
}
