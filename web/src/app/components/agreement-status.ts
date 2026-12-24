import {
  Component,
  computed,
  DOCUMENT,
  inject,
  input,
  output,
  signal,
} from '@angular/core'
import type { SecurityKind } from '@start-equity/engine'
import {
  TuiButton,
  TuiDataList,
  TuiDropdown,
  TuiIcon,
  TuiLink,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiButtonLoading } from '@taiga-ui/kit'
import {
  TuiCardLarge,
  tuiCardOptionsProvider,
  TuiHeader,
} from '@taiga-ui/layout'
import { SigningService } from '../services/signing.service'

const STATES: Record<string, string> = {
  sending: 'Being sent to the signing service.',
  pending: 'Waiting for signatures.',
  declined: 'A signer declined it, or the signing service stopped it.',
  suspended: 'Signing is paused while the security isn’t outstanding.',
}

/** For admins: where an unaccepted security's agreement stands, its signing links, and what to do next. */
@Component({
  selector: 'app-agreement-status',
  template: `
    <header tuiHeader="body-l">
      <tui-icon icon="@tui.signature" />
      <h3 tuiTitle>
        Agreement
        <span tuiSubtitle>
          @if (open(); as document) {
            {{ states[document.state] }}
          } @else if (canSend()) {
            None. The holder accepts without signing.
          } @else {
            No agreement to sign.
          }
        </span>
      </h3>
      <aside tuiAccessories>
        @if (open()) {
          <button
            tuiButton
            appearance="secondary"
            size="s"
            [loading]="busy()"
            (click)="refresh()"
          >
            Refresh
          </button>
          <button
            tuiButton
            appearance="secondary"
            size="s"
            [disabled]="busy()"
            (click)="send(null)"
          >
            Stop
          </button>
        }
        @if (choices().length) {
          <button
            tuiButton
            appearance="secondary"
            size="s"
            tuiDropdown
            tuiDropdownAlign="end"
            tuiDropdownAuto
            [disabled]="busy()"
          >
            {{ open() ? 'Send again' : 'Send to sign' }}
            <tui-data-list *tuiDropdown="let close" (click)="close()">
              @for (agreement of choices(); track agreement.id) {
                <button tuiOption (click)="send(agreement.id)">
                  {{ agreement.name }}
                </button>
              }
            </tui-data-list>
          </button>
        }
      </aside>
    </header>
    @for (document of problems(); track document.id) {
      <div tuiNotification appearance="warning">{{ document.problem }}</div>
    }
    @if (open()?.links; as links) {
      @if (links.length) {
        <p>
          Signing links to pass on:
          @for (link of links; track link.id; let last = $last) {
            <a tuiLink target="_blank" rel="noopener" [href]="link.url">
              {{ link.name }}
            </a>
            {{ last ? '' : ', ' }}
          }
        </p>
      }
    }
    @if (error(); as error) {
      <div tuiNotification appearance="negative">{{ error }}</div>
    }
  `,
  styles: `
    :host._empty {
      display: none;
    }

    p {
      margin: 0;
    }
  `,
  host: {
    '[class._empty]': '!open() && !choices().length && !problems().length',
  },
  providers: [
    tuiCardOptionsProvider({ space: 'compact', appearance: 'floating' }),
  ],
  hostDirectives: [TuiCardLarge],
  imports: [
    TuiButton,
    TuiButtonLoading,
    TuiDataList,
    TuiDropdown,
    TuiHeader,
    TuiIcon,
    TuiLink,
    TuiNotification,
    TuiTitle,
  ],
})
export class AgreementStatus {
  private readonly document = inject(DOCUMENT)
  private readonly signing = inject(SigningService)

  protected readonly states = STATES
  protected readonly busy = signal(false)
  protected readonly error = signal('')

  private readonly documents = computed(() =>
    this.signing.documents().filter(d => d.securityId === this.securityId()),
  )
  protected readonly open = computed(() =>
    this.documents().find(
      d => d.state === 'suspended' || (this.canSend() && d.state in STATES),
    ),
  )
  protected readonly problems = computed(() =>
    this.documents().filter(d => d.problem),
  )
  protected readonly choices = computed(() =>
    this.canSend() && this.open()?.state !== 'suspended'
      ? (this.signing.agreements() ?? []).filter(
          agreement => agreement.securityKind === this.kind(),
        )
      : [],
  )
  public readonly securityId = input.required<string>()
  public readonly kind = input.required<SecurityKind>()
  public readonly canSend = input.required<boolean>()
  public readonly changed = output<void>()

  /** A signature changes the cap table too, so the whole page looks again. */
  protected refresh() {
    this.document.location.reload()
  }

  protected async send(agreementId: string | null) {
    if (this.busy()) return
    this.busy.set(true)
    this.error.set('')
    try {
      await this.signing.send(this.securityId(), agreementId)
      this.changed.emit()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.busy.set(false)
    }
  }
}
