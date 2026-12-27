import {
  Component,
  computed,
  DOCUMENT,
  inject,
  input,
  output,
  signal,
} from '@angular/core'
import {
  isIssuance,
  type SecurityIssuance,
  type SecurityKind,
} from '@start-equity/engine'
import {
  agreementFieldLabel,
  agreementValues,
  amendmentValues,
} from '@start-equity/engine/agreement-fields'
import {
  TuiButton,
  TuiDialogService,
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
  TuiList,
} from '@taiga-ui/layout'
import { filter } from 'rxjs'
import { CapTableService } from '../services/cap-table.service'
import { SigningService } from '../services/signing.service'
import { SEND_AGREEMENT } from './send-agreement'

const STATES: Record<string, string> = {
  sending: 'Being sent to the signing service.',
  pending: 'Waiting for signatures.',
  declined: 'A signer declined it, or the signing service stopped it.',
  suspended: 'Signing is paused while the security isn’t outstanding.',
}

/** For admins: where a security's agreement or its amendment stands, its signing links, and what to do next. */
@Component({
  selector: 'app-agreement-status',
  template: `
    <header tuiHeader="body-l">
      <tui-icon icon="@tui.signature" />
      <h3 tuiTitle>
        {{ amending() ? 'Amendment' : 'Agreement' }}
        <span tuiSubtitle>
          @if (open(); as document) {
            {{ states[document.state] }}
          } @else if (amending()) {
            The signed agreement doesn’t match the security’s terms.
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
            [disabled]="busy()"
            (click)="refresh()"
          >
            Refresh
          </button>
          <button
            tuiButton
            appearance="secondary"
            size="s"
            [loading]="busy()"
            (click)="stop()"
          >
            Stop
          </button>
        }
        @if (sendable()) {
          <button
            tuiButton
            appearance="secondary"
            size="s"
            [disabled]="busy()"
            (click)="send()"
          >
            {{
              open()
                ? 'Send again'
                : amending()
                  ? 'Send an amendment'
                  : 'Send to sign'
            }}
          </button>
        }
      </aside>
    </header>
    @if (amending()) {
      <ul tuiList="s">
        @for (change of changes(); track change.name) {
          <li>
            {{ label(change.name) }}: signed as
            {{ change.before || 'nothing' }}, now
            {{ change.after || 'nothing' }}
          </li>
        }
      </ul>
      @if (signing.service() === null) {
        <div tuiNotification appearance="info">
          No signing service is connected. Have the change signed elsewhere and
          attach it below.
        </div>
      }
    }
    @if (signedTerms.error(); as error) {
      <div tuiNotification appearance="warning">{{ error.message }}</div>
    }
    @for (document of problems(); track document.id) {
      <div tuiNotification appearance="warning">{{ document.problem }}</div>
    }
    @if (open()?.links; as links) {
      @if (links.length) {
        <p>
          Signing links to pass on:
          @for (link of links; track link.url; let last = $last) {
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
    '[class._empty]':
      '!open() && !sendable() && !amending() && !problems().length && !signedTerms.error()',
  },
  providers: [
    tuiCardOptionsProvider({ space: 'compact', appearance: 'floating' }),
  ],
  hostDirectives: [TuiCardLarge],
  imports: [
    TuiButton,
    TuiButtonLoading,
    TuiHeader,
    TuiIcon,
    TuiLink,
    TuiList,
    TuiNotification,
    TuiTitle,
  ],
})
export class AgreementStatus {
  private readonly document = inject(DOCUMENT)
  protected readonly signing = inject(SigningService)
  private readonly capTable = inject(CapTableService)
  private readonly dialogs = inject(TuiDialogService)

  protected readonly states = STATES
  protected readonly busy = signal(false)
  protected readonly error = signal('')

  private readonly documents = computed(() =>
    this.signing.documents().filter(d => d.securityId === this.securityId()),
  )
  protected readonly open = computed(() =>
    this.documents().find(
      d =>
        d.state === 'suspended' ||
        ((d.amendment || this.canSend()) && d.state in STATES),
    ),
  )
  protected readonly problems = computed(() =>
    this.documents().filter(d => d.problem),
  )
  protected readonly label = agreementFieldLabel
  protected readonly signedTerms = this.signing.signedTerms(() => {
    const basedOn = this.capTable.packageSeq()
    return basedOn == null ? undefined : { id: this.securityId(), basedOn }
  })
  protected readonly changes = computed(() =>
    this.signedTerms.hasValue()
      ? (this.signedTerms.value()?.changes ?? [])
      : [],
  )
  protected readonly amending = computed(
    () => !!this.changes().length || !!this.open()?.amendment,
  )
  protected readonly sendable = computed(
    () =>
      (this.canSend() ||
        (this.signedTerms.hasValue() &&
          this.signedTerms.value()?.sendable &&
          this.changes().length > 0)) &&
      this.open()?.state !== 'suspended' &&
      !!this.signing.service(),
  )
  public readonly securityId = input.required<string>()
  public readonly kind = input.required<SecurityKind>()
  public readonly canSend = input.required<boolean>()
  public readonly changed = output<void>()

  /** A signature changes the cap table too, so the whole page looks again. */
  protected refresh() {
    this.document.location.reload()
  }

  protected send() {
    const securityId = this.securityId()
    const pkg = this.capTable.package()
    const issuance = pkg?.transactions.find(
      (tx): tx is SecurityIssuance =>
        isIssuance(tx) && tx.security_id === securityId,
    )
    const changes = this.changes()
    const amendment = changes.length > 0
    const values = pkg && issuance && agreementValues(pkg, issuance)
    this.dialogs
      .open<boolean>(SEND_AGREEMENT, {
        data: {
          securityId,
          kind: this.kind(),
          amendment,
          values:
            values && amendment ? amendmentValues(values, changes) : values,
        },
      })
      .pipe(filter(Boolean))
      .subscribe(() => this.changed.emit())
  }

  protected async stop() {
    if (this.busy()) return
    this.busy.set(true)
    this.error.set('')
    try {
      await this.signing.send(this.securityId(), null)
      this.changed.emit()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.busy.set(false)
    }
  }
}
