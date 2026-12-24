import { Component, inject, signal } from '@angular/core'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import { tuiMarkControlAsTouchedAndValidate } from '@taiga-ui/cdk'
import {
  TuiButton,
  type TuiDialogContext,
  TuiError,
  TuiIcon,
  TuiInput,
  TuiLabel,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
} from '@taiga-ui/core'
import {
  TuiButtonLoading,
  TuiChevron,
  TuiDataListWrapper,
  TuiPassword,
  TuiSelect,
} from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { required } from '../../components/validators'
import { ApiService, type SigningServiceKind } from '../../services/api.service'
import { SigningService } from '../../services/signing.service'

export const SERVICE_NAMES: Record<SigningServiceKind, string> = {
  documenso: 'Documenso',
  docuseal: 'DocuSeal',
}

const KEY_HELP: Record<SigningServiceKind, string> = {
  documenso: 'In Documenso: Team Settings → API Tokens → Create token.',
  docuseal: 'In DocuSeal: Settings → API.',
}

/** Connects a signing service, once it answers with the key given. */
@Component({
  template: `
    <header tuiHeader>
      <h2 tuiTitle [id]="context.id">
        {{
          current
            ? 'Replace the API key'
            : 'Connect ' + (provided ? names[provided] : 'a signing service')
        }}
      </h2>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="submit()">
      @if (!current && !provided) {
        <tui-textfield
          tuiChevron
          [stringify]="serviceName"
          [tuiTextfieldCleaner]="false"
        >
          <label tuiLabel>Service</label>
          @if (isMobile) {
            <select tuiSelect formControlName="kind" [items]="kinds"></select>
          } @else {
            <input tuiSelect formControlName="kind" />
          }
          @if (!isMobile) {
            <tui-data-list-wrapper *tuiDropdown [items]="kinds" />
          }
        </tui-textfield>
        <tui-textfield>
          <label tuiLabel>Web address</label>
          <input
            tuiInput
            type="url"
            placeholder="https://sign.example.com"
            formControlName="address"
          />
        </tui-textfield>
        <tui-error formControlName="address" />
      }
      <tui-textfield>
        <label tuiLabel>API key</label>
        <input
          tuiInput
          type="password"
          autocomplete="off"
          formControlName="apiKey"
        />
        <tui-icon tuiPassword />
      </tui-textfield>
      <tui-error formControlName="apiKey" />
      <small>
        {{ keyHelp[form.controls.kind.value] }}
      </small>
      @if (error(); as error) {
        <div tuiNotification appearance="negative">{{ error }}</div>
      }
      <footer>
        <button
          tuiButton
          appearance="flat"
          type="button"
          (click)="context.$implicit.complete()"
        >
          Cancel
        </button>
        <button tuiButton [loading]="saving()">
          {{ current ? 'Save' : 'Connect' }}
        </button>
      </footer>
    </form>
  `,
  imports: [
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiChevron,
    TuiDataListWrapper,
    TuiError,
    TuiForm,
    TuiHeader,
    TuiIcon,
    TuiInput,
    TuiLabel,
    TuiNotification,
    TuiPassword,
    TuiSelect,
    TuiTextfield,
    TuiTitle,
  ],
})
class ConnectDialog {
  private readonly api = inject(ApiService)
  private readonly signing = inject(SigningService)

  protected readonly context = injectContext<TuiDialogContext<void, void>>()
  protected readonly current = this.signing.service()
  protected readonly provided = this.signing.provided()
  protected readonly names = SERVICE_NAMES
  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly kinds = Object.keys(SERVICE_NAMES) as SigningServiceKind[]
  protected readonly serviceName = (kind: SigningServiceKind) =>
    SERVICE_NAMES[kind]
  protected readonly keyHelp = KEY_HELP

  protected readonly saving = signal(false)
  protected readonly error = signal('')
  /** Whether the address is StartEquity's own configuration. */
  private readonly fixed = this.current
    ? this.current.address === null
    : !!this.provided
  protected readonly form = inject(NonNullableFormBuilder).group({
    kind: [
      this.current?.kind ??
        this.provided ??
        ('documenso' as SigningServiceKind),
    ],
    address: [
      this.current?.address ?? '',
      this.fixed ? [] : [required('Web address')],
    ],
    apiKey: ['', required('API key')],
  })

  protected async submit() {
    if (this.saving()) return
    tuiMarkControlAsTouchedAndValidate(this.form)
    if (this.form.invalid) return
    const { kind, address, apiKey } = this.form.getRawValue()
    this.saving.set(true)
    this.error.set('')
    try {
      await this.api.connectSigning(kind, this.fixed ? null : address, apiKey)
      this.signing.refresh()
      this.context.$implicit.complete()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.saving.set(false)
    }
  }
}

export const CONNECT = new PolymorpheusComponent(ConnectDialog)
