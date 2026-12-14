import { Component, inject, input, resource } from '@angular/core'
import { RouterLink } from '@angular/router'
import {
  TuiButton,
  TuiIcon,
  TuiLoader,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { ApiService } from '../../services/api.service'

/** Confirms a new sign-in email from the link sent to it. */
@Component({
  template: `
    <section tuiCardLarge appearance="floating">
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.at-sign" />
        <h1 tuiTitle>StartEquity</h1>
      </header>
      @if (change.error(); as error) {
        <div tuiNotification appearance="negative">{{ error.message }}</div>
      } @else if (change.value(); as changed) {
        <div tuiNotification appearance="positive">
          You now sign in as {{ changed.username }}.
        </div>
      } @else {
        <tui-loader />
      }
      <footer>
        <a tuiButton appearance="secondary" routerLink="/">Open StartEquity</a>
      </footer>
    </section>
  `,
  styles: `
    :host {
      display: grid;
      place-items: center;
      block-size: 100%;
      background: var(--tui-background-base-alt);
    }

    section {
      inline-size: min(24rem, 100% - 2rem);
    }
  `,
  imports: [
    RouterLink,
    TuiButton,
    TuiCardLarge,
    TuiHeader,
    TuiIcon,
    TuiLoader,
    TuiNotification,
    TuiTitle,
  ],
})
export default class ConfirmEmail {
  private readonly api = inject(ApiService)

  public readonly token = input('')

  protected readonly change = resource({
    params: () => this.token(),
    loader: ({ params }) => this.api.confirmEmail(params),
  })
}
