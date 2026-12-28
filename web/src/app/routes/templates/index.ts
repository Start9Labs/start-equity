import { Component, computed, inject, signal } from '@angular/core'
import { FormControl, FormsModule } from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import {
  AGREEMENT_FIELDS,
  AMENDMENT_FIELDS,
  agreementFieldLabel,
} from '@start-equity/engine/agreement-fields'
import {
  TuiButton,
  TuiCheckbox,
  TuiDialogService,
  TuiIcon,
  TuiLabel,
  TuiLink,
  TuiLoader,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
} from '@taiga-ui/core'
import {
  TuiButtonLoading,
  TUI_CONFIRM,
  TuiChevron,
  TuiDataListWrapper,
  TuiSelect,
} from '@taiga-ui/kit'
import {
  TuiBlockStatus,
  TuiCardLarge,
  TuiForm,
  TuiHeader,
  TuiList,
} from '@taiga-ui/layout'
import { filter } from 'rxjs'
import { TemplatePicker } from '../../components/template-picker'
import { ActionService } from '../../services/action.service'
import {
  ApiService,
  type SigningServiceKind,
  type TemplateUse,
} from '../../services/api.service'
import { SigningService } from '../../services/signing.service'
import { DRAFT_KINDS } from '../drafts/labels'
import { CONNECT, SERVICE_NAMES } from './connect'

@Component({
  template: `
    @if (signing.service(); as service) {
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.plug" />
          <hgroup tuiTitle>
            <h3>{{ names[service.kind] }}</h3>
            <p tuiSubtitle>
              @if (service.address; as address) {
                <a tuiLink target="_blank" rel="noopener" [href]="address">
                  {{ address }}
                </a>
              } @else if (signing.host()) {
                Chosen in StartEquity’s server settings
              } @else {
                The service’s address is not configured
              }
            </p>
          </hgroup>
          <aside tuiAccessories>
            @if (!signing.host() && service.address) {
              <button
                tuiButton
                appearance="secondary"
                size="s"
                (click)="connect()"
              >
                Replace key
              </button>
            }
            @if (!hosted() || (signing.stuck() && signing.open().length)) {
              <button
                tuiButton
                appearance="flat-destructive"
                size="s"
                [loading]="actions.pending(['disconnect-signing', service.id])"
                (click)="disconnect(service.id, service.kind)"
              >
                {{ hosted() ? 'Give up open documents' : 'Disconnect' }}
              </button>
            }
          </aside>
        </header>
        @if (signing.host(); as host) {
          @if (host.superseded) {
            <div tuiNotification appearance="warning">
              StartEquity’s server settings now choose
              {{ host.kind ? names[host.kind] : 'no signing service' }}. It
              switches once no document is open in {{ names[service.kind] }}:
              {{ signing.open().length }} still to be signed or stopped.
              @if (host.away) {
                {{ names[service.kind] }} isn’t available, so they are on hold
                until it returns or you disconnect it.
              }
            </div>
          }
        }
      </div>
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.signature" />
          <hgroup tuiTitle>
            <h3>Templates</h3>
            <p tuiSubtitle>
              Make one in {{ names[service.kind] }} for each agreement holders
              sign, and one for board consents.
            </p>
          </hgroup>
        </header>
        <ul tuiList="s">
          <li>
            Upload the agreement, then place text fields for its terms and a
            signature for each signer.
          </li>
          <li>
            Name each text field after a value below. StartEquity fills it in
            and signers can’t change it. Any other text field is left for the
            signers.
          </li>
          <li>
            To offer only some of your templates here, put them in a folder
            named “StartEquity” in {{ names[service.kind] }}.
          </li>
          <li>Name the signer who receives the security “Holder”.</li>
          <li>
            Give every other signer, such as the company, an email address in
            the template.
          </li>
          <li>
            To have a change to a signed security signed, make an amendment with
            a text field named “Changes”. It lists each changed term as signed
            and as it is now.
          </li>
          <li>
            To have drafts approved, make a consent with a signer for everyone
            who must approve, each with a required signature, and a text field
            named “Grants” that takes up most of a page. It lists one grant per
            line. If more than one group approves grants, such as the board and
            a committee, make one for each and choose it when you send. You’re
            asked for the email address of any signer who has none in the
            template.
          </li>
          @if (service.kind === 'documenso') {
            <li>
              Set each text field’s overflow to Auto in its advanced settings,
              so a long value isn’t cut off.
            </li>
          }
        </ul>
        <h3 tuiHeader="body-l">Need a starting point?</h3>
        <ul tuiList="s">
          <li>
            <a
              tuiLink
              target="_blank"
              rel="noopener"
              href="https://www.clerky.com/blog/stock-plan-used-by-yc-companies"
            >
              Y Combinator and Clerky’s stock plan forms
            </a>
          </li>
          <li>
            <a
              tuiLink
              target="_blank"
              rel="noopener"
              href="https://www.ycombinator.com/safe"
            >
              Y Combinator’s SAFE
            </a>
          </li>
          <li>Have a lawyer review any agreement before you use it.</li>
        </ul>
        <form tuiForm="m">
          <tui-textfield
            tuiChevron
            [stringify]="kindName"
            [tuiTextfieldCleaner]="false"
          >
            <label tuiLabel>For</label>
            @if (isMobile) {
              <select
                tuiSelect
                name="kind"
                [items]="kinds"
                [(ngModel)]="kind"
              ></select>
            } @else {
              <input tuiSelect name="kind" [(ngModel)]="kind" />
            }
            @if (!isMobile) {
              <tui-data-list-wrapper *tuiDropdown [items]="kinds" />
            }
          </tui-textfield>
          @if (kind() !== 'board_consent') {
            <label tuiLabel>
              <input
                type="checkbox"
                tuiCheckbox
                name="amendment"
                [(ngModel)]="amendment"
              />
              Amendment template
            </label>
          }
          <app-template-picker
            label="Check a template"
            [amendment]="amendment()"
            [control]="template"
            [kind]="kind()"
          />
        </form>
        <h3 tuiHeader="body-l">Values</h3>
        <ul tuiList="s">
          @for (field of fields(); track field) {
            <li>{{ field }}</li>
          }
        </ul>
      </div>
    } @else if (signing.service() === null) {
      @let host = signing.host();
      <tui-block-status size="l">
        <tui-icon tuiSlot="top" icon="@tui.signature" />
        <h2>Have holders sign their agreements</h2>
        <span>
          With your own Documenso or DocuSeal connected, StartEquity fills in a
          security’s agreement there when you issue it, and the holder accepts
          by signing it. Without one, holders accept in StartEquity and you
          attach agreements yourself.
          @if (host) {
            <strong>
              {{
                host.kind
                  ? names[host.kind] + ' isn’t available yet.'
                  : 'Choose one in StartEquity’s server settings.'
              }}
            </strong>
          }
        </span>
        @if (!host) {
          <button tuiButton (click)="connect()">Connect a service</button>
        }
      </tui-block-status>
    } @else if (signing.error(); as error) {
      <tui-block-status size="l">
        <h2>Templates couldn’t be loaded</h2>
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
    TuiButtonLoading,
    FormsModule,
    TemplatePicker,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
    TuiCheckbox,
    TuiChevron,
    TuiDataListWrapper,
    TuiForm,
    TuiHeader,
    TuiIcon,
    TuiLabel,
    TuiLink,
    TuiList,
    TuiLoader,
    TuiNotification,
    TuiSelect,
    TuiTextfield,
    TuiTitle,
  ],
})
export default class Templates {
  private readonly api = inject(ApiService)
  private readonly dialogs = inject(TuiDialogService)
  protected readonly actions = inject(ActionService)

  protected readonly signing = inject(SigningService)
  protected readonly names = SERVICE_NAMES
  protected readonly isMobile = inject(WA_IS_MOBILE)
  private readonly uses: Record<TemplateUse, string> = {
    ...DRAFT_KINDS,
    board_consent: 'Board consent',
  }
  protected readonly kinds = Object.keys(this.uses) as TemplateUse[]
  protected readonly kindName = (kind: TemplateUse) => this.uses[kind]
  protected readonly kind = signal<TemplateUse>('equity_compensation')
  protected readonly amendment = signal(false)
  protected readonly template = new FormControl('', { nonNullable: true })
  protected readonly fields = computed(() => {
    const kind = this.kind()
    return (
      kind === 'board_consent'
        ? ['company_name', 'grants']
        : [
            ...(this.amendment() ? AMENDMENT_FIELDS : []),
            ...AGREEMENT_FIELDS.filter(({ kinds }) => kinds.includes(kind)).map(
              ({ name }) => name,
            ),
          ]
    ).map(agreementFieldLabel)
  })

  /** The host's service reconnects at once, so an admin has nothing to disconnect. */
  protected readonly hosted = computed(() => {
    const host = this.signing.host()
    return !!host?.available && !host.superseded
  })

  constructor() {
    this.signing.refresh()
  }

  protected connect() {
    this.dialogs.open(CONNECT).subscribe()
  }

  protected disconnect(connectionId: string, kind: SigningServiceKind) {
    const abandon = this.signing.open()
    const open = abandon.length
    const name = SERVICE_NAMES[kind]
    const hosted = this.hosted()
    const result = hosted
      ? `StartEquity stays connected to ${name}.`
      : 'The service keeps its templates and documents.'
    const forgets = `${result} Plans lose their default templates. Drafts using these templates need a different template or no template. Signed copies stay attached.`
    this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: open
          ? `Give up ${open} open document${open === 1 ? '' : 's'}?`
          : 'Disconnect?',
        size: 's',
        data: {
          content: open
            ? `If ${name} still works, stop each one first, from its security’s page or Drafts, which ends its signing links. Otherwise StartEquity stops following them: people may still sign there, but it won’t be recorded. Holders can then accept without signing, or be sent a new agreement, and drafts waiting for the board are free again. ${forgets}`
            : forgets,
          yes: hosted ? 'Give up' : open ? 'Disconnect anyway' : 'Disconnect',
          no: 'Cancel',
          appearance: ['primary-destructive', 'flat'],
        },
      })
      .pipe(filter(Boolean))
      .subscribe(() =>
        this.actions
          .run(['disconnect-signing', connectionId], () =>
            this.api.disconnectSigning(connectionId, abandon),
          )
          .finally(() => this.signing.refresh()),
      )
  }
}
