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
import { Logo } from '../../components/logo'

const SSO_PROBLEMS: Record<string, string> = {
  unavailable: 'Single sign-on is not set up on this server.',
  unreachable:
    "StartEquity couldn't reach the identity provider. Try again shortly.",
  expired:
    'That sign-in took too long or started in another browser. Try again.',
  refused: 'The identity provider did not complete the sign-in.',
  'signed-out':
    'The identity provider signed you out. Sign in again to continue.',
  'no-access':
    'Your account at the identity provider has no access to StartEquity. Ask an admin.',
  conflict:
    'Another StartEquity account already uses your email. Ask an admin.',
}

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
        <img appLogo />
        <h1 tuiTitle>StartEquity</h1>
      </header>
      @if (ssoProblem; as problem) {
        <div tuiNotification appearance="negative">{{ problem }}</div>
      }
      @if (options.value()?.sso) {
        <a tuiButton appearance="secondary" [href]="ssoStart">
          Sign in with {{ options.value()?.sso?.name }}
        </a>
      }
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
    Logo,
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
  private readonly next =
    this.route.snapshot.queryParamMap.get('next') ?? '/cap-table'
  protected readonly ssoStart = `/_api/auth/sso/start?${new URLSearchParams({ next: this.next })}`
  protected readonly ssoProblem =
    SSO_PROBLEMS[this.route.snapshot.queryParamMap.get('sso') ?? ''] ?? ''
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
      await this.router.navigateByUrl(this.next)
    } catch (error) {
      this.error.set(
        error instanceof ApiError ? error.message : 'The server did not answer',
      )
    } finally {
      this.loading.set(false)
    }
  }
}
