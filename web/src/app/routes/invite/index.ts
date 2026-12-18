import { Component, inject, input, resource, signal } from '@angular/core'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import { RouterLink } from '@angular/router'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import {
  TuiAutoFocus,
  tuiMarkControlAsTouchedAndValidate,
  TuiValidator,
} from '@taiga-ui/cdk'
import {
  TuiButton,
  TuiError,
  TuiIcon,
  TuiInput,
  TuiLoader,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
  tuiValidationErrorsProvider,
} from '@taiga-ui/core'
import { TuiButtonLoading, TuiPassword, TuiSkeleton } from '@taiga-ui/kit'
import { TuiCardLarge, TuiForm, TuiHeader } from '@taiga-ui/layout'
import type { AbstractControl } from '@angular/forms'
import { ApiService } from '../../services/api.service'
import { SessionService } from '../../services/session.service'
import { Logo } from '../../components/logo'
import { minLength, required } from '../../components/validators'

@Component({
  template: `
    <form
      tuiCardLarge
      appearance="floating"
      tuiForm="m"
      [formGroup]="form"
      (submit.prevent)="accept()"
    >
      <header tuiHeader="body-l">
        <img appLogo />
        <h1 tuiTitle [tuiSkeleton]="invitation.isLoading()">
          {{
            (invitation.hasValue() && invitation.value().company) ||
              'StartEquity'
          }}
        </h1>
      </header>
      @if (invitation.error()) {
        <div tuiNotification appearance="negative">
          This link has expired or was already used. Ask an admin for a new one.
        </div>
        <footer>
          <a tuiButton appearance="flat" routerLink="/sign-in">Sign in</a>
        </footer>
      } @else if (invitation.value(); as invitation) {
        <p>
          @if (invitation.reset) {
            Choose a new password for {{ invitation.username }}. Every browser
            signed in as you is signed out.
          } @else {
            Choose a password for {{ invitation.username }}. You sign in with
            this email and password.
          }
        </p>
        <tui-textfield>
          <label tuiLabel>Password</label>
          <input
            tuiInput
            type="password"
            autocomplete="new-password"
            formControlName="password"
            [tuiAutoFocus]="!isMobile"
          />
          <tui-icon tuiPassword />
        </tui-textfield>
        <tui-error formControlName="password" />
        <tui-textfield>
          <label tuiLabel>Password again</label>
          <input
            tuiInput
            type="password"
            autocomplete="new-password"
            formControlName="confirm"
            [tuiValidator]="matches"
          />
        </tui-textfield>
        <tui-error formControlName="confirm" />
        @if (error(); as error) {
          <div tuiNotification appearance="negative">{{ error }}</div>
        }
        <footer>
          <button tuiButton [loading]="loading()">Set password</button>
        </footer>
      } @else {
        <tui-loader />
      }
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
      match: 'Password again must match the password',
    }),
  ],
  imports: [
    Logo,
    ReactiveFormsModule,
    RouterLink,
    TuiAutoFocus,
    TuiButton,
    TuiButtonLoading,
    TuiCardLarge,
    TuiError,
    TuiForm,
    TuiHeader,
    TuiIcon,
    TuiInput,
    TuiLoader,
    TuiNotification,
    TuiPassword,
    TuiSkeleton,
    TuiTextfield,
    TuiTitle,
    TuiValidator,
  ],
})
export default class Invite {
  private readonly api = inject(ApiService)
  private readonly session = inject(SessionService)

  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly loading = signal(false)
  protected readonly error = signal('')
  protected readonly form = inject(NonNullableFormBuilder).group({
    password: ['', [required('Password'), minLength('Password', 12)]],
    confirm: ['', required('Password again')],
  })
  protected readonly matches = ({ value }: AbstractControl<string>) =>
    value && value !== this.form.controls.password.value
      ? { match: true }
      : null
  protected readonly invitation = resource({
    params: () => this.token(),
    loader: ({ params }) => this.api.invitation(params),
  })

  public readonly token = input('')

  protected async accept(): Promise<void> {
    tuiMarkControlAsTouchedAndValidate(this.form)
    if (this.form.invalid) return
    this.loading.set(true)
    this.error.set('')
    try {
      await this.session.acceptInvitation(
        this.token(),
        this.form.getRawValue().password,
      )
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.loading.set(false)
    }
  }
}
