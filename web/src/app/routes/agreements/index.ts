import { Component, computed, inject, input } from '@angular/core'
import { TuiTable } from '@taiga-ui/addon-table'
import {
  TuiButton,
  TuiDialogService,
  TuiIcon,
  TuiLink,
  TuiLoader,
  TuiNotificationService,
  TuiTitle,
} from '@taiga-ui/core'
import { TUI_CONFIRM, TuiFade } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { filter } from 'rxjs'
import { matches, Search, searchText } from '../../components/search'
import { SortBy } from '../../components/sort'
import { ApiService, type Agreement } from '../../services/api.service'
import { SigningService } from '../../services/signing.service'
import { DRAFT_KINDS } from '../drafts/labels'
import { CONNECT, SERVICE_NAMES } from './connect'
import { AGREEMENT } from './dialog'

type Row = ReturnType<Agreements['rows']>[number]

@Component({
  template: `
    @if (signing.service(); as service) {
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.plug" />
          <hgroup tuiTitle>
            <h3>{{ names[service.kind] }}</h3>
            <p tuiSubtitle>
              <a
                tuiLink
                target="_blank"
                rel="noopener"
                [href]="service.address"
              >
                {{ service.address }}
              </a>
            </p>
          </hgroup>
          <aside tuiAccessories>
            <button
              tuiButton
              appearance="secondary"
              size="s"
              (click)="connect()"
            >
              Change
            </button>
            <button
              tuiButton
              appearance="flat-destructive"
              size="s"
              (click)="disconnect()"
            >
              Disconnect
            </button>
          </aside>
        </header>
      </div>
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.signature" />
          <hgroup tuiTitle>
            <h3>Agreements</h3>
            <p tuiSubtitle>What holders sign to accept their securities.</p>
          </hgroup>
          <aside tuiAccessories>
            <app-search [q]="q()" />
            <button
              tuiButton
              appearance="secondary"
              size="s"
              iconStart="@tui.plus"
              (click)="edit()"
            >
              Add agreement
            </button>
          </aside>
        </header>
        <table tuiTable class="g-table">
          <thead>
            <tr>
              <th tuiTh [sorter]="byName | sortBy">Name</th>
              <th tuiTh [sorter]="byKind | sortBy">For</th>
              <th tuiTh></th>
            </tr>
          </thead>
          <tbody>
            @for (row of rows() | tuiTableSort; track row.agreement.id) {
              <tr>
                <td tuiTd>
                  <span tuiFade>{{ row.agreement.name }}</span>
                </td>
                <td tuiTd data-label="For">{{ row.kind }}</td>
                <td tuiTd class="g-num">
                  <button
                    tuiButton
                    appearance="flat"
                    size="xs"
                    (click)="edit(row.agreement)"
                  >
                    Edit
                  </button>
                  <button
                    tuiIconButton
                    appearance="flat-grayscale"
                    size="xs"
                    iconStart="@tui.trash"
                    (click)="remove(row.agreement)"
                  >
                    Delete
                  </button>
                </td>
              </tr>
            } @empty {
              <tr>
                <td tuiTd colspan="3">
                  <tui-block-status>
                    {{ q().trim() ? 'No matches.' : 'No agreements yet.' }}
                  </tui-block-status>
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    } @else if (signing.service() === null) {
      <tui-block-status size="l">
        <tui-icon tuiSlot="top" icon="@tui.signature" />
        <h2>Have holders sign their agreements</h2>
        <span>
          Connect your own Documenso or DocuSeal. When you issue a security,
          StartEquity fills in its agreement there and the holder accepts by
          signing it. Without one, holders accept in StartEquity and you attach
          agreements yourself.
        </span>
        <button tuiButton (click)="connect()">Connect a service</button>
      </tui-block-status>
    } @else if (signing.error(); as error) {
      <tui-block-status size="l">
        <h2>Agreements couldn’t be loaded</h2>
        <span>{{ error }}</span>
      </tui-block-status>
    } @else {
      <tui-loader size="l" />
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
      max-inline-size: 56rem;
    }
  `,
  imports: [
    Search,
    SortBy,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
    TuiFade,
    TuiHeader,
    TuiIcon,
    TuiLink,
    TuiLoader,
    TuiTable,
    TuiTitle,
  ],
})
export default class Agreements {
  private readonly api = inject(ApiService)
  private readonly dialogs = inject(TuiDialogService)
  private readonly notifications = inject(TuiNotificationService)

  protected readonly signing = inject(SigningService)
  protected readonly names = SERVICE_NAMES
  protected readonly rows = computed(() =>
    (this.signing.agreements() ?? [])
      .map(agreement => ({
        agreement,
        kind: DRAFT_KINDS[agreement.securityKind],
      }))
      .filter(row => matches(this.q(), row.agreement.name, row.kind)),
  )
  protected readonly byName = (r: Row) => r.agreement.name
  protected readonly byKind = (r: Row) => r.kind

  protected connect() {
    this.dialogs.open(CONNECT).subscribe()
  }

  protected edit(agreement?: Agreement) {
    this.dialogs.open(AGREEMENT, { data: { agreement } }).subscribe()
  }

  protected disconnect() {
    this.confirm(
      'Disconnect the signing service?',
      'Agreements set up here are removed. The service keeps its templates and documents, and signed copies stay attached.',
      'Disconnect',
      async () => {
        await this.api.disconnectSigning()
        this.signing.refresh()
      },
    )
  }

  protected remove({ id, revision }: Agreement) {
    this.confirm(
      'Delete this agreement?',
      'Ones already sent can still be signed. The template stays in your signing service.',
      'Delete',
      () => this.signing.remove(id, revision),
    )
  }

  private confirm(
    label: string,
    content: string,
    yes: string,
    action: () => Promise<void>,
  ) {
    this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label,
        size: 's',
        data: {
          content,
          yes,
          no: 'Cancel',
          appearance: ['primary-destructive', 'flat'],
        },
      })
      .pipe(filter(Boolean))
      .subscribe(() =>
        action().catch((error: Error) =>
          this.notifications
            .open(error.message, { appearance: 'negative', label: 'Failed' })
            .subscribe(),
        ),
      )
  }

  public readonly q = input('', { transform: searchText })
}
