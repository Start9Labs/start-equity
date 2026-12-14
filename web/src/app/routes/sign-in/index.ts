import { Component, inject, resource, signal } from '@angular/core'
import {
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms'
import { ActivatedRoute, Router, RouterLink } from '@angular/router'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import { TuiAutoFocus, tuiMarkControlAsTouchedAndValidate } from '@taiga-ui/cdk'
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
import { TuiButtonLoading, TuiPassword } from '@taiga-ui/kit'
import { TuiCardLarge, TuiForm, TuiHeader } from '@taiga-ui/layout'
import { ApiError, ApiService } from '../../services/api.service'
import { SessionService } from '../../services/session.service'

@Component({
  template: `
    <form
      tuiCardLarge
      appearance="floating"
      tuiForm="m"
      [formGroup]="form"
      (submit.prevent)="signIn()"
    >
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.chart-pie" />
        <h1 tuiTitle>StartEquity</h1>
      </header>
      <tui-textfield>
        <label tuiLabel>Username or email</label>
        <input
          tuiInput
          autocomplete="username"
          formControlName="username"
          [tuiAutoFocus]="!isMobile"
        />
      </tui-textfield>
      <tui-error formControlName="username" />
      <tui-textfield>
        <label tuiLabel>Password</label>
        <input
          tuiInput
          type="password"
          autocomplete="current-password"
          formControlName="password"
        />
        <tui-icon tuiPassword />
      </tui-textfield>
      <tui-error formControlName="password" />
      @if (error(); as error) {
        <div tuiNotification appearance="negative">{{ error }}</div>
      }
      <footer>
        <button tuiButton [loading]="loading()">Sign in</button>
        @if (options.hasValue() && options.value().passwordReset) {
          <a tuiButton appearance="flat" routerLink="/forgot-password">
            Forgot your password?
          </a>
        }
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
  providers: [tuiValidationErrorsProvider({ required: 'Required' })],
  imports: [
    RouterLink,
    ReactiveFormsModule,
    TuiAutoFocus,
    TuiButton,
    TuiButtonLoading,
    TuiCardLarge,
    TuiError,
    TuiForm,
    TuiHeader,
    TuiIcon,
    TuiInput,
    TuiNotification,
    TuiPassword,
    TuiTextfield,
    TuiTitle,
  ],
})
export default class SignIn {
  private readonly session = inject(SessionService)
  private readonly router = inject(Router)
  private readonly route = inject(ActivatedRoute)
  private readonly api = inject(ApiService)

  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly options = resource({
    loader: () => this.api.signInOptions(),
  })
  protected readonly loading = signal(false)
  protected readonly error = signal('')
  protected readonly form = inject(NonNullableFormBuilder).group({
    username: ['', Validators.required],
    password: ['', Validators.required],
  })

  protected async signIn(): Promise<void> {
    tuiMarkControlAsTouchedAndValidate(this.form)
    if (this.form.invalid) return
    this.loading.set(true)
    this.error.set('')
    try {
      const { username, password } = this.form.getRawValue()
      await this.session.signIn(username, password)
      await this.router.navigateByUrl(
        this.route.snapshot.queryParamMap.get('next') ?? '/cap-table',
      )
    } catch (error) {
      this.error.set(
        error instanceof ApiError ? error.message : 'The server did not answer',
      )
    } finally {
      this.loading.set(false)
    }
  }
}
