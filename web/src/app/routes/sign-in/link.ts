import { Component, inject, input, resource, signal } from '@angular/core'
import { RouterLink } from '@angular/router'
import { TuiButton, TuiLoader, TuiNotification, TuiTitle } from '@taiga-ui/core'
import { TuiButtonLoading } from '@taiga-ui/kit'
import { TuiCardLarge, TuiForm, TuiHeader } from '@taiga-ui/layout'
import { Logo } from '../../components/logo'
import { ApiService } from '../../services/api.service'
import { SessionService } from '../../services/session.service'

/** Opening an emailed link only names the account; mail scanners open links too. */
@Component({
  template: `
    <form
      tuiCardLarge
      appearance="floating"
      tuiForm="m"
      (submit.prevent)="signIn()"
    >
      <header tuiHeader="body-l">
        <img appLogo />
        <h1 tuiTitle>StartEquity</h1>
      </header>
      @if (link.error() || error()) {
        <div tuiNotification appearance="negative">
          {{ error() || link.error()?.message }}
        </div>
        <footer>
          <a tuiButton routerLink="/sign-in">Back to sign in</a>
        </footer>
      } @else if (link.value(); as link) {
        <p>Sign in as {{ link.username }}.</p>
        <footer>
          <button tuiButton [loading]="loading()">Sign in</button>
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
  imports: [
    Logo,
    RouterLink,
    TuiButton,
    TuiButtonLoading,
    TuiCardLarge,
    TuiForm,
    TuiHeader,
    TuiLoader,
    TuiNotification,
    TuiTitle,
  ],
})
export default class SignInLink {
  private readonly api = inject(ApiService)
  private readonly session = inject(SessionService)

  protected readonly loading = signal(false)
  protected readonly error = signal('')
  protected readonly link = resource({
    params: () => this.token(),
    loader: ({ params }) => this.api.signInLink(params),
  })

  public readonly token = input('')

  protected async signIn(): Promise<void> {
    if (this.loading()) return
    this.loading.set(true)
    try {
      await this.session.useSignInLink(this.token())
    } catch (error) {
      this.error.set((error as Error).message)
      this.loading.set(false)
    }
  }
}
