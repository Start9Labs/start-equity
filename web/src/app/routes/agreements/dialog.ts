import { Component, computed, inject, resource, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import type { SecurityKind } from '@start-equity/engine'
import {
  AGREEMENT_FIELDS,
  agreementFieldLabel,
} from '@start-equity/engine/agreement-fields'
import {
  TuiButton,
  type TuiDialogContext,
  TuiInput,
  TuiLabel,
  TuiLoader,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
} from '@taiga-ui/core'
import {
  TuiButtonLoading,
  TuiChevron,
  TuiDataListWrapper,
  TuiSelect,
} from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { hasDistinctOptionLabels } from '../../components/select-labels'
import {
  ApiService,
  type Agreement,
  type SigningTemplate,
} from '../../services/api.service'
import { newEntityId } from '../../services/entity-id'
import { SigningService } from '../../services/signing.service'
import { DRAFT_KINDS } from '../drafts/labels'

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .join('_')

/** The field a template field is named after, if one is. */
const guess = (kind: SecurityKind, name: string): string =>
  AGREEMENT_FIELDS.find(
    field =>
      field.kinds.includes(kind) &&
      [field.name, words(field.label)].includes(words(name)),
  )?.name ?? ''

/** Adds or edits an agreement: a template, who signs it, and what each of its fields shows. */
@Component({
  template: `
    <header tuiHeader>
      <hgroup tuiTitle>
        <h2 [id]="context.id">
          {{ existing ? 'Edit agreement' : 'Add agreement' }}
        </h2>
        <p tuiSubtitle>
          Make the template in your signing service first: upload your document,
          then place text fields for the values and a signature for each signer.
        </p>
      </hgroup>
    </header>
    <form tuiForm="m" (submit.prevent)="submit()">
      <tui-textfield
        tuiChevron
        [stringify]="templateName"
        [tuiTextfieldCleaner]="false"
      >
        <label tuiLabel>Template</label>
        @let nativeTemplates =
          isMobile && hasDistinctOptionLabels(templateIds(), templateName);
        @if (nativeTemplates) {
          <select
            tuiSelect
            name="template"
            [items]="templateIds()"
            [(ngModel)]="templateId"
          ></select>
        } @else {
          <input tuiSelect name="template" [(ngModel)]="templateId" />
        }
        @if (!nativeTemplates) {
          <tui-data-list-wrapper *tuiDropdown [items]="templateIds()" />
        }
      </tui-textfield>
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
            [disabled]="!!existing"
            [items]="kinds"
            [(ngModel)]="kind"
          ></select>
        } @else {
          <input
            tuiSelect
            name="kind"
            [disabled]="!!existing"
            [(ngModel)]="kind"
          />
        }
        @if (!isMobile) {
          <tui-data-list-wrapper *tuiDropdown [items]="kinds" />
        }
      </tui-textfield>
      @if (template(); as template) {
        <tui-textfield>
          <label tuiLabel>Name</label>
          <input
            tuiInput
            name="name"
            [placeholder]="template.name"
            [(ngModel)]="name"
          />
        </tui-textfield>
        <div tuiHeader="body-l">
          <h3 tuiTitle>
            Signers
            <span tuiSubtitle>
              The holder’s name and email come from StartEquity.
            </span>
          </h3>
        </div>
        <tui-textfield
          tuiChevron
          [stringify]="signerName"
          [tuiTextfieldCleaner]="false"
        >
          <label tuiLabel>Holder signs as</label>
          @let nativeSigners =
            isMobile && hasDistinctOptionLabels(signerIds(), signerName);
          @if (nativeSigners) {
            <select
              tuiSelect
              name="holder"
              [items]="signerIds()"
              [ngModel]="holder()"
              (ngModelChange)="chosenHolder.set($event)"
            ></select>
          } @else {
            <input
              tuiSelect
              name="holder"
              [ngModel]="holder()"
              (ngModelChange)="chosenHolder.set($event)"
            />
          }
          @if (!nativeSigners) {
            <tui-data-list-wrapper *tuiDropdown [items]="signerIds()" />
          }
        </tui-textfield>
        @for (signer of others(); track signer.id) {
          <fieldset>
            <legend>{{ signer.name }}</legend>
            <tui-textfield>
              <label tuiLabel>Name</label>
              <input
                tuiInput
                [name]="'name-' + signer.id"
                [ngModel]="signerValue(signer.id).name"
                (ngModelChange)="setSigner(signer.id, { name: $event })"
              />
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel>Email</label>
              <input
                tuiInput
                type="email"
                [name]="'email-' + signer.id"
                [ngModel]="signerValue(signer.id).email"
                (ngModelChange)="setSigner(signer.id, { email: $event })"
              />
            </tui-textfield>
          </fieldset>
        }
        <div tuiHeader="body-l">
          <h3 tuiTitle>
            Fields
            <span tuiSubtitle>
              A field left to the signer is theirs to fill in.
            </span>
          </h3>
        </div>
        @for (field of template.fields; track field.id) {
          <tui-textfield
            tuiChevron
            [stringify]="fieldName"
            [tuiTextfieldCleaner]="false"
          >
            <label tuiLabel>{{ field.name }}</label>
            @if (isMobile) {
              <select
                tuiSelect
                [name]="'field-' + field.id"
                [items]="fieldNames()"
                [ngModel]="shown(field)"
                (ngModelChange)="setField(field.id, $event)"
              ></select>
            } @else {
              <input
                tuiSelect
                [name]="'field-' + field.id"
                [ngModel]="shown(field)"
                (ngModelChange)="setField(field.id, $event)"
              />
            }
            @if (!isMobile) {
              <tui-data-list-wrapper *tuiDropdown [items]="fieldNames()" />
            }
          </tui-textfield>
        } @empty {
          <div tuiNotification appearance="warning">
            The template has no text fields to show the terms in.
          </div>
        }
      } @else if (templateId()) {
        @if (loadedTemplate.error(); as error) {
          <div tuiNotification appearance="negative">{{ error.message }}</div>
        } @else {
          <tui-loader />
        }
      }
      @if (error() || templates.error()?.message; as error) {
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
        <button tuiButton [disabled]="!template()" [loading]="saving()">
          Save
        </button>
      </footer>
    </form>
  `,
  imports: [
    FormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiChevron,
    TuiDataListWrapper,
    TuiForm,
    TuiHeader,
    TuiInput,
    TuiLabel,
    TuiLoader,
    TuiNotification,
    TuiSelect,
    TuiTextfield,
    TuiTitle,
  ],
})
class AgreementDialog {
  private readonly api = inject(ApiService)
  private readonly signing = inject(SigningService)
  private readonly connectionRevision = this.signing.service()?.revision

  protected readonly context =
    injectContext<TuiDialogContext<void, { agreement?: Agreement }>>()
  protected readonly existing = this.context.data.agreement
  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly hasDistinctOptionLabels = hasDistinctOptionLabels

  protected readonly kinds = Object.keys(DRAFT_KINDS) as SecurityKind[]
  protected readonly kindName = (kind: SecurityKind) => DRAFT_KINDS[kind]
  protected readonly kind = signal<SecurityKind>(
    this.existing?.securityKind ?? 'equity_compensation',
  )
  protected readonly name = signal(this.existing?.name ?? '')
  protected readonly templateId = signal(this.existing?.templateId ?? '')

  protected readonly templates = resource({
    loader: () => this.api.signingTemplates(),
  })
  private readonly templateNames = computed(
    () =>
      new Map(
        this.templates.hasValue()
          ? this.templates.value().map(t => [t.id, t.name])
          : [],
      ),
  )
  protected readonly templateIds = computed(() => [
    ...this.templateNames().keys(),
  ])
  protected readonly templateName = (id: string) =>
    this.templateNames().get(id) ?? id

  protected readonly loadedTemplate = resource({
    params: () => this.templateId() || undefined,
    loader: ({ params }) => this.api.signingTemplate(params),
  })
  protected readonly template = computed(() =>
    this.loadedTemplate.hasValue() ? this.loadedTemplate.value() : undefined,
  )

  protected readonly signerIds = computed(
    () => this.template()?.signers.map(signer => signer.id) ?? [],
  )
  protected readonly signerName = (id: string) =>
    this.template()?.signers.find(signer => signer.id === id)?.name ?? id
  protected readonly chosenHolder = signal(this.existing?.holderSigner ?? '')
  protected readonly holder = computed(() => {
    const signers = this.template()?.signers ?? []
    return (
      signers.find(signer => signer.id === this.chosenHolder()) ??
      signers.find(signer => /holder|employee|grantee/i.test(signer.name)) ??
      signers[0]
    )?.id
  })
  protected readonly others = computed(
    () => this.template()?.signers.filter(s => s.id !== this.holder()) ?? [],
  )
  private readonly signers = signal(this.existing?.signers ?? {})
  protected signerValue(id: string) {
    const signer = this.template()?.signers.find(s => s.id === id)
    return (
      this.signers()[id] ?? {
        name: signer?.email ? signer.name : '',
        email: signer?.email ?? '',
      }
    )
  }
  protected setSigner(id: string, value: { name?: string; email?: string }) {
    const signer = { ...this.signerValue(id), ...value }
    this.signers.update(all => ({ ...all, [id]: signer }))
  }

  protected readonly fieldNames = computed(() => [
    '',
    ...AGREEMENT_FIELDS.filter(f => f.kinds.includes(this.kind())).map(
      f => f.name,
    ),
  ])
  protected readonly fieldName = (name: string) =>
    name ? agreementFieldLabel(name) : 'Left to the signer'
  private readonly fields = signal<Record<string, string>>(
    this.existing?.fields ?? {},
  )
  protected shown({ id, name }: SigningTemplate['fields'][number]): string {
    const chosen = this.fields()[id]
    // An agreement already saved leaves a field out on purpose.
    if (chosen === undefined)
      return this.existing?.templateId === this.templateId()
        ? ''
        : guess(this.kind(), name)
    return this.fieldNames().includes(chosen) ? chosen : ''
  }
  protected setField(id: string, name: string) {
    this.fields.update(all => ({ ...all, [id]: name }))
  }

  protected readonly saving = signal(false)
  protected readonly error = signal('')

  protected async submit() {
    const template = this.template()
    const holderSigner = this.holder()
    const connectionRevision = this.connectionRevision
    if (
      this.saving() ||
      !template ||
      holderSigner === undefined ||
      !connectionRevision
    )
      return
    this.saving.set(true)
    this.error.set('')
    try {
      await this.signing.save({
        id: this.existing?.id ?? newEntityId(),
        revision: this.existing?.revision ?? null,
        connectionRevision,
        securityKind: this.kind(),
        name: this.name().trim() || template.name,
        templateId: template.id,
        holderSigner,
        signers: Object.fromEntries(
          this.others().map(({ id }) => [id, this.signerValue(id)]),
        ),
        fields: Object.fromEntries(
          template.fields.flatMap(field => {
            const name = this.shown(field)
            return name ? [[field.id, name]] : []
          }),
        ),
      })
      this.context.$implicit.complete()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.saving.set(false)
    }
  }
}

export const AGREEMENT = new PolymorpheusComponent(AgreementDialog)
