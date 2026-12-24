import { Component, computed, inject, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import type { SecurityKind } from '@start-equity/engine'
import { tuiMarkControlAsTouchedAndValidate } from '@taiga-ui/cdk'
import {
  TuiButton,
  type TuiDialogContext,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiButtonLoading } from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { DocumentSetsService } from '../services/document-sets.service'
import {
  customFieldsOf,
  documentSetControls,
  DocumentSetFields,
} from './document-set-fields'

export interface GenerateDocumentsData {
  basedOn: number
  securityId: string
  customId: string
  kind: SecurityKind
  setId: string
  customFields: Record<string, string>
  /** Whether documents made before will be replaced. */
  replaces: boolean
}

/** Makes an unaccepted security's documents from a set. */
@Component({
  template: `
    <header tuiHeader>
      <hgroup tuiTitle>
        <h2 [id]="context.id">Generate documents for {{ data.customId }}</h2>
        <p tuiSubtitle>
          {{
            data.replaces
              ? 'They replace the documents generated before. Files you attached yourself stay.'
              : 'They are attached to the security for its holder to read before accepting.'
          }}
        </p>
      </hgroup>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="submit()">
      <div
        tuiForm="m"
        [appDocumentSetFields]="data.kind"
        [setControl]="form.controls.document_set_id"
        [record]="form.controls.custom_fields"
        [setId]="setId()"
      ></div>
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
        <button tuiButton [disabled]="!setId()" [loading]="saving()">
          Generate
        </button>
      </footer>
    </form>
  `,
  imports: [
    DocumentSetFields,
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiForm,
    TuiHeader,
    TuiNotification,
    TuiTitle,
  ],
})
class GenerateDocumentsDialog {
  private readonly sets = inject(DocumentSetsService)

  protected readonly context =
    injectContext<TuiDialogContext<void, GenerateDocumentsData>>()
  protected readonly data = this.context.data
  protected readonly saving = signal(false)
  protected readonly error = signal('')

  private readonly fb = inject(NonNullableFormBuilder)
  protected readonly form = this.fb.group(
    documentSetControls(this.fb, this.data.setId, this.data.customFields),
  )
  private readonly value = toSignal(this.form.valueChanges, {
    initialValue: this.form.value,
  })
  protected readonly setId = computed(() => this.value().document_set_id ?? '')

  protected async submit() {
    if (this.saving()) return
    tuiMarkControlAsTouchedAndValidate(this.form)
    const setId = this.setId()
    const { custom_fields } = this.form.getRawValue()
    const custom = Object.fromEntries(
      customFieldsOf(this.sets, setId).map(name => [
        name,
        custom_fields[name] ?? '',
      ]),
    )
    if (Object.values(custom).some(value => !value.trim())) return
    this.saving.set(true)
    this.error.set('')
    try {
      await this.sets.generate(
        this.data.securityId,
        setId,
        custom,
        this.data.basedOn,
      )
      this.context.$implicit.complete()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.saving.set(false)
    }
  }
}

export const GENERATE_DOCUMENTS = new PolymorpheusComponent(
  GenerateDocumentsDialog,
)
