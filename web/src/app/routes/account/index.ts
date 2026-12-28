import { Component, computed, inject, resource, signal } from '@angular/core'
import {
  type AbstractControl,
  FormsModule,
  type NgModel,
  NonNullableFormBuilder,
  ReactiveFormsModule,
} from '@angular/forms'
import { ActivatedRoute } from '@angular/router'
import { WA_WINDOW } from '@ng-web-apis/common'
import { tuiMarkControlAsTouchedAndValidate, TuiValidator } from '@taiga-ui/cdk'
import {
  TuiButton,
  TuiCheckbox,
  TuiError,
  TuiIcon,
  TuiInput,
  TuiLabel,
  TuiLoader,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
  tuiValidationErrorsProvider,
} from '@taiga-ui/core'
import { TuiButtonLoading, TuiPassword } from '@taiga-ui/kit'
import { TuiCardLarge, TuiForm, TuiHeader } from '@taiga-ui/layout'

import {
  type Account as AccountState,
  ApiError,
  ApiService,
} from '../../services/api.service'
import { SessionService } from '../../services/session.service'
import { SSO_PROBLEMS } from '../../components/sso-problems'
import { email, minLength, required } from '../../components/validators'

class Step {
  readonly pending = signal(false)
  readonly error = signal('')
  readonly done = signal('')

  async run(action: () => Promise<string>) {
    if (this.pending()) return
    this.pending.set(true)
    this.error.set('')
    this.done.set('')
    try {
      this.done.set(await action())
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.pending.set(false)
    }
  }
}

@Component({
  template: `
    @if (account.error()) {
      <div tuiNotification appearance="negative">
        {{ account.error()?.message }}
      </div>
    } @else if (account.value(); as state) {
      @if (ssoProblem) {
        <div tuiNotification appearance="negative">{{ ssoProblem }}</div>
      }
      @if (state.sso) {
        <section tuiCardLarge appearance="floating">
          <header tuiHeader="body-l">
            <tui-icon icon="@tui.at-sign" />
            <hgroup tuiTitle>
              <h2>Sign-in</h2>
              <p tuiSubtitle>
                You sign in as {{ state.username }} through single sign-on,
                which manages your email and password.
              </p>
            </hgroup>
          </header>
        </section>
      } @else if (state.passwordless) {
        <section tuiCardLarge appearance="floating" tuiForm="m">
          <header tuiHeader="body-l">
            <tui-icon icon="@tui.at-sign" />
            <hgroup tuiTitle>
              <h2>Sign-in</h2>
              <p tuiSubtitle>Links are emailed to {{ state.username }}.</p>
            </hgroup>
          </header>
          <p>
            Set a password to sign in with one too, or to change your email
            {{ state.provider ? 'or connect ' + state.provider : '' }}.
          </p>
          @if (password.error(); as error) {
            <div tuiNotification appearance="negative">{{ error }}</div>
          }
          @if (password.done(); as done) {
            <div tuiNotification appearance="positive">{{ done }}</div>
          } @else {
            <footer>
              <button
                tuiButton
                type="button"
                appearance="secondary"
                [loading]="password.pending()"
                (click)="emailPasswordLink(state.username)"
              >
                Email me a link to set a password
              </button>
            </footer>
          }
        </section>
      } @else {
        <form
          tuiCardLarge
          appearance="floating"
          tuiForm="m"
          [formGroup]="emailForm"
          (submit.prevent)="changeEmail()"
        >
          <header tuiHeader="body-l">
            <tui-icon icon="@tui.at-sign" />
            <hgroup tuiTitle>
              <h2>Sign-in email</h2>
              <p tuiSubtitle>You sign in as {{ state.username }}.</p>
            </hgroup>
          </header>
          @if (state.pendingEmail) {
            <div tuiNotification appearance="info">
              Waiting for {{ state.pendingEmail }} to confirm. Your email
              changes when you follow the link sent there.
            </div>
          }
          <tui-textfield>
            <label tuiLabel>New email</label>
            <input
              tuiInput
              type="email"
              autocomplete="email"
              formControlName="email"
            />
          </tui-textfield>
          <tui-error formControlName="email" />
          <tui-textfield>
            <label tuiLabel>Current password</label>
            <input
              tuiInput
              type="password"
              autocomplete="current-password"
              formControlName="password"
            />
            <tui-icon tuiPassword />
          </tui-textfield>
          <tui-error formControlName="password" />
          @if (email.error(); as error) {
            <div tuiNotification appearance="negative">{{ error }}</div>
          }
          @if (email.done(); as done) {
            <div tuiNotification appearance="positive">{{ done }}</div>
          }
          <footer>
            <button
              tuiButton
              [disabled]="password.pending()"
              [loading]="email.pending()"
            >
              Change email
            </button>
          </footer>
        </form>

        <form
          tuiCardLarge
          appearance="floating"
          tuiForm="m"
          [formGroup]="passwordForm"
          (submit.prevent)="changePassword()"
        >
          <header tuiHeader="body-l">
            <tui-icon icon="@tui.key-round" />
            <hgroup tuiTitle>
              <h2>Password</h2>
              <p tuiSubtitle>
                Changing it signs you out of every other browser.
              </p>
            </hgroup>
          </header>
          <tui-textfield>
            <label tuiLabel>Current password</label>
            <input
              tuiInput
              type="password"
              autocomplete="current-password"
              formControlName="current"
            />
            <tui-icon tuiPassword />
          </tui-textfield>
          <tui-error formControlName="current" />
          <tui-textfield>
            <label tuiLabel>New password</label>
            <input
              tuiInput
              type="password"
              autocomplete="new-password"
              formControlName="password"
            />
            <tui-icon tuiPassword />
          </tui-textfield>
          <tui-error formControlName="password" />
          <tui-textfield>
            <label tuiLabel>New password again</label>
            <input
              tuiInput
              type="password"
              autocomplete="new-password"
              formControlName="confirm"
              [tuiValidator]="matches"
            />
          </tui-textfield>
          <tui-error formControlName="confirm" />
          @if (password.error(); as error) {
            <div tuiNotification appearance="negative">{{ error }}</div>
          }
          @if (password.done(); as done) {
            <div tuiNotification appearance="positive">{{ done }}</div>
          }
          <footer>
            <button
              tuiButton
              [disabled]="email.pending()"
              [loading]="password.pending()"
            >
              Change password
            </button>
          </footer>
        </form>

        @if (state.provider; as provider) {
          <form
            tuiCardLarge
            appearance="floating"
            tuiForm="m"
            [formGroup]="connectForm"
            (submit.prevent)="connect()"
          >
            <header tuiHeader="body-l">
              <tui-icon icon="@tui.link" />
              <hgroup tuiTitle>
                <h2>{{ provider }}</h2>
                <p tuiSubtitle>
                  Sign in with {{ provider }} instead. It then manages your
                  role, email and password, and your password here stops
                  working.
                </p>
              </hgroup>
            </header>
            <tui-textfield>
              <label tuiLabel>Current password</label>
              <input
                tuiInput
                type="password"
                autocomplete="current-password"
                formControlName="password"
              />
              <tui-icon tuiPassword />
            </tui-textfield>
            <tui-error formControlName="password" />
            @if (connecting.error(); as error) {
              <div tuiNotification appearance="negative">{{ error }}</div>
            }
            <footer>
              <button tuiButton [loading]="connecting.pending()">
                Connect {{ provider }}
              </button>
            </footer>
          </form>
        }
      }

      <section tuiCardLarge appearance="floating" tuiForm="m">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.monitor-smartphone" />
          <hgroup tuiTitle>
            <h2>Browsers</h2>
            <p tuiSubtitle>Sign out everywhere you're signed in except here.</p>
          </hgroup>
        </header>
        @if (sessions.error(); as error) {
          <div tuiNotification appearance="negative">{{ error }}</div>
        }
        @if (sessions.done(); as done) {
          <div tuiNotification appearance="positive">{{ done }}</div>
        }
        <footer>
          <button
            tuiButton
            appearance="secondary"
            type="button"
            [loading]="sessions.pending()"
            (click)="signOutElsewhere()"
          >
            Sign out everywhere else
          </button>
        </footer>
      </section>

      @if (state.role === 'admin') {
        <section tuiCardLarge appearance="floating" tuiForm="m">
          <header tuiHeader="body-l">
            <tui-icon icon="@tui.mail" />
            <hgroup tuiTitle>
              <h2>Emails</h2>
              <p tuiSubtitle>
                @if (state.canEmail) {
                  What StartEquity emails you about.
                } @else {
                  StartEquity sends no email until SMTP is configured.
                }
              </p>
            </hgroup>
          </header>
          <label tuiLabel>
            <input
              #exerciseRequests="ngModel"
              type="checkbox"
              tuiCheckbox
              [ngModel]="state.emailPreferences.exerciseRequests"
              [disabled]="!state.canEmail || preferences.pending()"
              (ngModelChange)="setExerciseRequests($event, exerciseRequests)"
            />
            A holder asks to exercise options
          </label>
          @if (preferences.error(); as error) {
            <div tuiNotification appearance="negative">{{ error }}</div>
          }
        </section>
      }
    } @else {
      <tui-loader size="l" />
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
      max-inline-size: 36rem;
    }
  `,
  providers: [
    tuiValidationErrorsProvider({
      match: 'New password again must match the new password',
    }),
  ],
  imports: [
    FormsModule,
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiCardLarge,
    TuiCheckbox,
    TuiError,
    TuiForm,
    TuiHeader,
    TuiIcon,
    TuiInput,
    TuiLabel,
    TuiLoader,
    TuiNotification,
    TuiPassword,
    TuiTextfield,
    TuiTitle,
    TuiValidator,
  ],
})
export default class Account {
  private readonly api = inject(ApiService)
  private readonly session = inject(SessionService)
  private readonly fb = inject(NonNullableFormBuilder)
  private readonly window = inject(WA_WINDOW)

  protected readonly ssoProblem =
    SSO_PROBLEMS[inject(ActivatedRoute).snapshot.queryParamMap.get('sso') ?? '']

  protected readonly account = resource({
    loader: () => this.api.account(),
  })
  private readonly state = computed(() =>
    this.account.hasValue() ? this.account.value() : undefined,
  )
  protected readonly email = new Step()
  protected readonly password = new Step()
  protected readonly connecting = new Step()
  protected readonly sessions = new Step()
  protected readonly preferences = new Step()

  protected readonly emailForm = this.fb.group({
    email: ['', [required('New email'), email('New email')]],
    password: ['', required('Current password')],
  })
  protected readonly passwordForm = this.fb.group({
    current: ['', required('Current password')],
    password: ['', [required('New password'), minLength('New password', 12)]],
    confirm: ['', required('New password again')],
  })
  protected readonly connectForm = this.fb.group({
    password: ['', required('Current password')],
  })
  protected readonly matches = ({ value }: AbstractControl<string>) =>
    value && value !== this.passwordForm.controls.password.value
      ? { match: true }
      : null

  protected changeEmail() {
    tuiMarkControlAsTouchedAndValidate(this.emailForm)
    if (this.emailForm.invalid || this.password.pending()) return
    const { email, password } = this.emailForm.getRawValue()
    return this.email.run(async () => {
      const result = await this.api
        .changeEmail(password, email)
        .catch(async (error: unknown) => {
          if (error instanceof ApiError && error.status === 502) {
            const account = await this.api.account().catch(() => undefined)
            if (account) this.updateEmail(account)
          }
          throw error
        })
      this.updateEmail(result)
      this.emailForm.reset()
      return result.pendingEmail ? '' : `You now sign in as ${result.username}.`
    })
  }

  protected changePassword() {
    tuiMarkControlAsTouchedAndValidate(this.passwordForm)
    if (this.passwordForm.invalid || this.email.pending()) return
    const { current, password } = this.passwordForm.getRawValue()
    return this.password.run(async () => {
      await this.api.changePassword(current, password)
      this.patchAccount({ pendingEmail: null })
      this.passwordForm.reset()
      return 'Your password is changed. Other browsers are signed out.'
    })
  }

  protected connect() {
    tuiMarkControlAsTouchedAndValidate(this.connectForm)
    if (this.connectForm.invalid) return
    return this.connecting.run(async () => {
      const { url } = await this.api.connectSso(
        this.connectForm.getRawValue().password,
      )
      this.window.location.assign(url)
      return ''
    })
  }

  protected emailPasswordLink(username: string) {
    return this.password.run(async () => {
      await this.api.requestPasswordReset(username)
      return `Check ${username} for a link to set your password.`
    })
  }

  protected signOutElsewhere() {
    return this.sessions.run(async () => {
      const { signedOut } = await this.api.signOutElsewhere()
      return signedOut
        ? `Signed out of ${signedOut} other ${signedOut === 1 ? 'session' : 'sessions'}.`
        : 'You were signed in nowhere else.'
    })
  }

  protected async setExerciseRequests(on: boolean, model: NgModel) {
    const state = this.state()
    if (!state) return
    await this.preferences.run(async () => {
      const emailPreferences = await this.api.setEmailPreferences({
        ...state.emailPreferences,
        exerciseRequests: on,
      })
      this.patchAccount({ emailPreferences })
      return ''
    })
    if (this.preferences.error()) {
      model.control.setValue(state.emailPreferences.exerciseRequests, {
        emitViewToModelChange: false,
      })
    }
  }

  private updateEmail({
    username,
    pendingEmail,
  }: Pick<AccountState, 'username' | 'pendingEmail'>) {
    this.patchAccount({ username, pendingEmail })
    this.session.user.update(user =>
      user && user.username !== username ? { ...user, username } : user,
    )
  }

  private patchAccount(change: Partial<AccountState>) {
    const state = this.state()
    if (state) this.account.set({ ...state, ...change })
  }
}
