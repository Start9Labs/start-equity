import { Component, computed, DOCUMENT, inject } from '@angular/core'
import {
  TuiButton,
  TuiDialogService,
  TuiIcon,
  TuiLink,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import { TUI_CONFIRM, TuiButtonLoading } from '@taiga-ui/kit'
import { TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { filter } from 'rxjs'
import { ActionService } from '../../services/action.service'
import type { BoardConsent } from '../../services/api.service'
import { DraftsService } from '../../services/drafts.service'
import { draftName } from './labels'

/** Each consent the board hasn't finished signing, with its links and what to do next. */
@Component({
  selector: 'app-board-consents',
  template: `
    @for (consent of consents(); track consent.id) {
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.gavel" />
          <h3 tuiTitle>
            Board consent
            <span tuiSubtitle>
              {{ consent.status }} For {{ consent.names }}.
            </span>
          </h3>
          <aside tuiAccessories>
            @if (consent.state === 'declined') {
              <button
                tuiButton
                appearance="secondary"
                size="s"
                [loading]="actions.pending(['stop-consent', consent.id])"
                (click)="stop(consent.id)"
              >
                Dismiss
              </button>
            } @else {
              <button
                tuiButton
                appearance="secondary"
                size="s"
                (click)="refresh()"
              >
                Refresh
              </button>
              <button
                tuiButton
                appearance="secondary"
                size="s"
                [loading]="actions.pending(['stop-consent', consent.id])"
                (click)="confirmStop(consent)"
              >
                Stop
              </button>
            }
          </aside>
        </header>
        @if (consent.problem; as problem) {
          <div tuiNotification appearance="warning">{{ problem }}</div>
        }
        @if (consent.links; as links) {
          <p>
            {{ consent.notice ?? 'Signing links to pass on:' }}
            @for (link of links; track link.url; let last = $last) {
              <a tuiLink target="_blank" rel="noopener" [href]="link.url">
                {{ link.name }}
              </a>
              {{ last ? '' : ', ' }}
            }
          </p>
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;

      &:not(:empty) {
        margin-block-end: 1rem;
      }
    }

    p {
      margin: 0;
    }
  `,
  imports: [
    TuiButton,
    TuiButtonLoading,
    TuiCardLarge,
    TuiHeader,
    TuiIcon,
    TuiLink,
    TuiNotification,
    TuiTitle,
  ],
})
export class BoardConsents {
  private readonly document = inject(DOCUMENT)
  private readonly drafts = inject(DraftsService)
  private readonly dialogs = inject(TuiDialogService)
  protected readonly actions = inject(ActionService)

  protected readonly consents = computed(() => {
    const byId = this.drafts.byId()
    return this.drafts.consents().map(consent => ({
      ...consent,
      names: consent.drafts
        .flatMap(id => byId.get(id) ?? [])
        .map(({ fields }) => this.name(fields))
        .join(', '),
      status:
        consent.state === 'sending'
          ? 'Being sent to the signing service.'
          : consent.state === 'declined'
            ? 'A signer declined it, or the signing service stopped it.'
            : `${consent.signed} of ${consent.signers.length} signed.`,
    }))
  })
  private readonly name = draftName()

  /** A signature changes the cap table too, so the whole page looks again. */
  protected refresh() {
    this.document.location.reload()
  }

  protected confirmStop({ id, signed }: BoardConsent) {
    this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: 'Stop this consent?',
        size: 's',
        data: {
          content: `Its signing links end${signed ? `, and the ${signed} signature${signed === 1 ? '' : 's'} so far won’t count` : ''}. Its drafts can then be sent again or issued without approval.`,
          yes: 'Stop',
          no: 'Keep',
          appearance: ['primary-destructive', 'flat'],
        },
      })
      .pipe(filter(Boolean))
      .subscribe(() => this.stop(id))
  }

  protected stop(id: number) {
    return this.actions.run(['stop-consent', id], () =>
      this.drafts.stopConsent(id),
    )
  }
}
