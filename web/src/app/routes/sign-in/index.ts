import { Component, computed, inject, resource, signal } from '@angular/core'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import { ActivatedRoute, Router, RouterLink } from '@angular/router'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import { TuiAutoFocus, tuiMarkControlAsTouchedAndValidate } from '@taiga-ui/cdk'
import {
  TuiButton,
  TuiError,
  TuiIcon,
  TuiInput,
  TuiLabel,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiButtonLoading, TuiPassword } from '@taiga-ui/kit'
import { TuiCardLarge, TuiForm, TuiHeader } from '@taiga-ui/layout'

import { Logo } from '../../components/logo'
import { email, required } from '../../components/validators'
import { ApiError, ApiService } from '../../services/api.service'
import { SessionService } from '../../services/session.service'

/** Choosing how to sign in, or one of the ways StartEquity itself signs people in. */
type Step = 'choose' | 'email' | 'password'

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
  unverified:
    'A StartEquity account already uses your email, but the identity provider hasn’t verified it. Verify it there, or ask an admin to, then sign in again.',
  conflict:
    'Another StartEquity account already uses your email. Ask an admin.',
}

@Component({
  template: `
    <form
      tuiCardLarge
      appearance="floating"
      tuiForm="m"
      (submit.prevent)="submit()"
    >
      <header tuiHeader="body-l">
        <img appLogo />
        <h1 tuiTitle>StartEquity</h1>
      </header>
      @if (ssoProblem; as problem) {
        <div tuiNotification appearance="negative">{{ problem }}</div>
      }
      @switch (step()) {
        @case ('choose') {
          <a tuiButton [href]="ssoStart">Sign in with {{ sso()?.name }}</a>
          <button
            tuiButton
            type="button"
            appearance="secondary"
            (click)="go(emailLinks() ? 'email' : 'password')"
          >
            Sign in with {{ emailLinks() ? 'email' : 'password' }}
          </button>
        }
        @case ('email') {
          @if (sent(); as sent) {
            <div tuiNotification appearance="positive">
              If {{ sent }} signs in by email here, a link is on its way. It
              works once, for 15 minutes. If you can't find it, ask an admin.
            </div>
          }
          <ng-container [formGroup]="emailForm">
            <tui-textfield>
              <label tuiLabel>Email</label>
              <input
                tuiInput
                type="email"
                autocomplete="username"
                formControlName="email"
                [tuiAutoFocus]="!isMobile"
              />
            </tui-textfield>
            <tui-error formControlName="email" />
          </ng-container>
          @if (error(); as error) {
            <div tuiNotification appearance="negative">{{ error }}</div>
          }
          <footer>
            <button tuiButton [loading]="loading()">Email me a link</button>
            <button
              tuiButton
              type="button"
              appearance="flat"
              [disabled]="loading()"
              (click)="usePassword()"
            >
              Use a password
            </button>
          </footer>
        }
        @case ('password') {
          <ng-container [formGroup]="passwordForm">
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
          </ng-container>
          @if (error(); as error) {
            <div tuiNotification appearance="negative">{{ error }}</div>
          }
          <footer>
            <button tuiButton [loading]="loading()">Sign in</button>
            @if (emailLinks()) {
              <a tuiButton appearance="flat" routerLink="/forgot-password">
                Forgot your password?
              </a>
            }
          </footer>
        }
      }
      @if (back(); as back) {
        <button
          tuiButton
          type="button"
          appearance="flat"
          iconStart="@tui.arrow-left"
          [disabled]="loading()"
          (click)="go(back)"
        >
          Back
        </button>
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

    form > [tuiButton] {
      inline-size: 100%;
    }
  `,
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
    TuiLabel,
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
  private readonly fb = inject(NonNullableFormBuilder)
  private readonly chosen = signal<Step | null>(null)
  private readonly next =
    this.route.snapshot.queryParamMap.get('next') ?? '/cap-table'

  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly ssoStart = `/_api/auth/sso/start?${new URLSearchParams({ next: this.next })}`
  protected readonly ssoProblem =
    SSO_PROBLEMS[this.route.snapshot.queryParamMap.get('sso') ?? ''] ?? ''
  protected readonly options = resource({
    loader: () => this.api.signInOptions(),
  })
  protected readonly sso = computed(() =>
    this.options.hasValue() ? this.options.value().sso : null,
  )
  protected readonly emailLinks = computed(
    () => this.options.hasValue() && this.options.value().emailLinks,
  )
  protected readonly step = computed(() =>
    this.options.isLoading()
      ? null
      : (this.chosen() ??
        (this.sso() ? 'choose' : this.emailLinks() ? 'email' : 'password')),
  )
  protected readonly back = computed<Step | null>(() =>
    this.step() === 'password' && this.emailLinks()
      ? 'email'
      : this.sso() && this.step() !== 'choose'
        ? 'choose'
        : null,
  )
  protected readonly sent = signal('')
  protected readonly loading = signal(false)
  protected readonly error = signal('')
  protected readonly emailForm = this.fb.group({
    email: ['', [required('Email'), email('Email')]],
  })
  protected readonly passwordForm = this.fb.group({
    username: ['', required('Username or email')],
    password: ['', required('Password')],
  })

  protected go(step: Step): void {
    this.error.set('')
    this.sent.set('')
    this.chosen.set(step)
  }

  protected usePassword(): void {
    this.passwordForm.patchValue({
      username: this.emailForm.getRawValue().email,
    })
    this.go('password')
  }

  protected async submit(): Promise<void> {
    const step = this.step()
    if (this.loading() || (step !== 'email' && step !== 'password')) return
    const form = step === 'email' ? this.emailForm : this.passwordForm
    tuiMarkControlAsTouchedAndValidate(form)
    if (form.invalid) return
    this.loading.set(true)
    this.error.set('')
    this.sent.set('')
    try {
      if (step === 'email') {
        const { email } = this.emailForm.getRawValue()
        await this.api.requestSignInLink(email, this.next)
        this.sent.set(email)
      } else {
        const { username, password } = this.passwordForm.getRawValue()
        await this.session.signIn(username, password)
        await this.router.navigateByUrl(this.next)
      }
    } catch (error) {
      this.error.set(
        error instanceof ApiError ? error.message : 'The server did not answer',
      )
    } finally {
      this.loading.set(false)
    }
  }
}
