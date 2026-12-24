import { Component, computed, inject, signal } from '@angular/core'
import { FormControl, FormsModule } from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import type { SecurityKind } from '@start-equity/engine'
import {
  AGREEMENT_FIELDS,
  agreementFieldLabel,
} from '@start-equity/engine/agreement-fields'
import {
  TuiButton,
  TuiDialogService,
  TuiIcon,
  TuiLabel,
  TuiLink,
  TuiLoader,
  TuiNotificationService,
  TuiTextfield,
  TuiTitle,
} from '@taiga-ui/core'
import {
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
import { ApiService } from '../../services/api.service'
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
              } @else if (!service.configured) {
                No longer configured by the host
              } @else {
                Running beside StartEquity
              }
            </p>
          </hgroup>
          <aside tuiAccessories>
            @if (service.configured) {
              <button
                tuiButton
                appearance="secondary"
                size="s"
                (click)="connect()"
              >
                Replace key
              </button>
            }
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
            <h3>Templates</h3>
            <p tuiSubtitle>
              Make one in {{ names[service.kind] }} for each agreement holders
              sign: upload it, place text fields for the terms, and add each
              signer’s signature.
            </p>
          </hgroup>
        </header>
        <ul tuiList="s">
          <li>
            Name each text field after a value below. StartEquity fills it in
            and signers can’t change it. Any other text field is left for the
            signers.
          </li>
          <li>Name the signer who receives the security “Holder”.</li>
          <li>
            Give every other signer, such as the company, an email address in
            the template.
          </li>
          @if (service.kind === 'documenso') {
            <li>
              Set each text field’s overflow to Auto in its advanced settings,
              so a long value isn’t cut off.
            </li>
          }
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
          <app-template-picker
            label="Check a template"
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
      @let provided = signing.provided();
      <tui-block-status size="l">
        <tui-icon tuiSlot="top" icon="@tui.signature" />
        <h2>Have holders sign their agreements</h2>
        <span>
          Connect your own
          {{ provided ? names[provided] : 'Documenso or DocuSeal' }}. When you
          issue a security, StartEquity fills in its agreement there and the
          holder accepts by signing it. Without one, holders accept in
          StartEquity and you attach agreements yourself.
        </span>
        <button tuiButton (click)="connect()">
          Connect {{ provided ? names[provided] : 'a service' }}
        </button>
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
    FormsModule,
    TemplatePicker,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
    TuiChevron,
    TuiDataListWrapper,
    TuiForm,
    TuiHeader,
    TuiIcon,
    TuiLabel,
    TuiLink,
    TuiList,
    TuiLoader,
    TuiSelect,
    TuiTextfield,
    TuiTitle,
  ],
})
export default class Agreements {
  private readonly api = inject(ApiService)
  private readonly dialogs = inject(TuiDialogService)
  private readonly notifications = inject(TuiNotificationService)

  protected readonly signing = inject(SigningService)
  protected readonly names = SERVICE_NAMES
  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly kinds = Object.keys(DRAFT_KINDS) as SecurityKind[]
  protected readonly kindName = (kind: SecurityKind) => DRAFT_KINDS[kind]
  protected readonly kind = signal<SecurityKind>('equity_compensation')
  protected readonly template = new FormControl('', { nonNullable: true })
  protected readonly fields = computed(() =>
    AGREEMENT_FIELDS.filter(({ kinds }) => kinds.includes(this.kind())).map(
      ({ name }) => agreementFieldLabel(name),
    ),
  )

  protected connect() {
    this.dialogs.open(CONNECT).subscribe()
  }

  protected disconnect() {
    this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: 'Disconnect the signing service?',
        size: 's',
        data: {
          content:
            'Plans and drafts forget their templates. The service keeps its templates and documents, and signed copies stay attached.',
          yes: 'Disconnect',
          no: 'Cancel',
          appearance: ['primary-destructive', 'flat'],
        },
      })
      .pipe(filter(Boolean))
      .subscribe(() =>
        this.api
          .disconnectSigning()
          .then(() => this.signing.refresh())
          .catch((error: Error) =>
            this.notifications
              .open(error.message, { appearance: 'negative', label: 'Failed' })
              .subscribe(),
          ),
      )
  }
}
