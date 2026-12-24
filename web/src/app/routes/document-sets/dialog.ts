import { Component, inject, signal } from '@angular/core'
import {
  FormsModule,
  NonNullableFormBuilder,
  ReactiveFormsModule,
} from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import { MAX_DOCUMENT_BYTES, type SecurityKind } from '@start-equity/engine'
import type { DocumentSetPdf } from '@start-equity/engine/document-fields'
import { TuiTable } from '@taiga-ui/addon-table'
import { tuiMarkControlAsTouchedAndValidate } from '@taiga-ui/cdk'
import {
  TuiButton,
  TuiCheckbox,
  type TuiDialogContext,
  TuiError,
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
  TuiFade,
  TuiFiles,
  TuiSelect,
} from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { required } from '../../components/validators'
import { ApiService, type DocumentSet } from '../../services/api.service'
import { DocumentSetsService } from '../../services/document-sets.service'
import { newEntityId } from '../../services/entity-id'
import { DRAFT_KINDS } from '../drafts/labels'

/** Adds or edits a document set: its name and the files issued together. */
@Component({
  template: `
    <header tuiHeader>
      <hgroup tuiTitle>
        <h2 [id]="context.id">
          {{ existing ? 'Edit document set' : 'Add document set' }}
        </h2>
        <p tuiSubtitle>
          @if (existing) {
            Changes apply to documents generated from now on.
          } @else {
            Fields in a PDF are filled in for each security. Choose Attach
            unchanged for a supporting PDF.
          }
        </p>
      </hgroup>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="submit()">
      <tui-textfield>
        <label tuiLabel>Name</label>
        <input tuiInput formControlName="name" />
      </tui-textfield>
      <tui-error formControlName="name" />
      <tui-textfield
        tuiChevron
        [stringify]="kindName"
        [tuiTextfieldCleaner]="false"
      >
        <label tuiLabel>For</label>
        @if (isMobile) {
          <select tuiSelect formControlName="kind" [items]="kinds"></select>
        } @else {
          <input tuiSelect formControlName="kind" />
        }
        @if (!isMobile) {
          <tui-data-list-wrapper *tuiDropdown [items]="kinds" />
        }
      </tui-textfield>
      @if (files().length) {
        <table tuiTable class="g-table">
          <tbody>
            @for (file of files(); track file.md5 + file.name) {
              <tr>
                <td tuiTd>
                  <span tuiFade>{{ file.name }}</span>
                  <label tuiLabel>
                    <input
                      type="checkbox"
                      tuiCheckbox
                      [attr.aria-label]="'Attach ' + file.name + ' unchanged'"
                      [disabled]="!!busy()"
                      [ngModel]="!!file.attachUnchanged"
                      [ngModelOptions]="{ standalone: true }"
                      (ngModelChange)="attachUnchanged(file, $event)"
                    />
                    Attach unchanged
                  </label>
                </td>
                <td tuiTd class="actions">
                  <button
                    tuiButton
                    appearance="flat"
                    size="xs"
                    type="button"
                    [disabled]="!!busy()"
                    [loading]="busy() === file"
                    (click)="preview(file)"
                  >
                    Preview
                  </button>
                  <button
                    tuiIconButton
                    appearance="flat-grayscale"
                    size="xs"
                    iconStart="@tui.trash"
                    type="button"
                    (click)="remove(file)"
                  >
                    Remove
                  </button>
                </td>
              </tr>
            }
          </tbody>
        </table>
      }
      <label tuiInputFiles>
        <input
          #picker="ngModel"
          tuiInputFiles
          multiple
          accept=".pdf"
          [disabled]="!!busy()"
          [maxFileSize]="maxFileSize"
          [ngModel]="null"
          [ngModelOptions]="{ standalone: true }"
          (ngModelChange)="
            add($event);
            picker.control.setValue(null, { emitViewToModelChange: false })
          "
        />
        <ng-template>
          {{
            busy() === 'uploading'
              ? 'Uploading…'
              : 'Drop PDFs here, or choose them'
          }}
        </ng-template>
      </label>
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
        <button
          tuiButton
          [disabled]="!!busy() && busy() !== 'saving'"
          [loading]="busy() === 'saving'"
        >
          Save
        </button>
      </footer>
    </form>
  `,
  styles: `
    .actions {
      inline-size: 1%;
      min-inline-size: max-content;
      text-align: end;
      white-space: nowrap;
    }
  `,
  imports: [
    FormsModule,
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiCheckbox,
    TuiChevron,
    TuiDataListWrapper,
    TuiError,
    TuiFade,
    TuiFiles,
    TuiForm,
    TuiHeader,
    TuiInput,
    TuiLabel,
    TuiNotification,
    TuiSelect,
    TuiTable,
    TuiTextfield,
    TuiTitle,
  ],
})
class DocumentSetDialog {
  private readonly api = inject(ApiService)
  private readonly sets = inject(DocumentSetsService)

  protected readonly context =
    injectContext<TuiDialogContext<void, { set?: DocumentSet }>>()
  protected readonly existing = this.context.data.set
  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly maxFileSize = MAX_DOCUMENT_BYTES
  protected readonly kinds = Object.keys(DRAFT_KINDS) as SecurityKind[]
  protected readonly kindName = (kind: SecurityKind) => DRAFT_KINDS[kind]

  protected readonly form = inject(NonNullableFormBuilder).group({
    name: [this.existing?.name ?? '', required('Name')],
    kind: [
      {
        value: this.existing?.kind ?? ('equity_compensation' as SecurityKind),
        disabled: !!this.existing,
      },
    ],
  })
  protected readonly files = signal<DocumentSetPdf[]>(
    this.existing?.files ?? [],
  )
  protected readonly busy = signal<
    'uploading' | 'saving' | DocumentSetPdf | null
  >(null)
  protected readonly error = signal('')

  protected add(picked: File | File[] | null) {
    const files = [picked ?? []].flat()
    if (!files.length) return
    return this.run('uploading', async () => {
      for (const file of files) {
        const { md5 } = await this.api.uploadFile(file)
        // A file of the same name is a new edition of it.
        this.files.update(list => [
          ...list.filter(f => f.name !== file.name),
          { name: file.name, md5 },
        ])
      }
    })
  }

  protected remove(file: { name: string }) {
    this.files.update(list => list.filter(f => f !== file))
  }

  protected attachUnchanged(file: DocumentSetPdf, attachUnchanged: boolean) {
    this.files.update(list =>
      list.map(entry =>
        entry === file ? { ...entry, attachUnchanged } : entry,
      ),
    )
  }

  protected preview(file: DocumentSetPdf) {
    return this.run(file, () =>
      this.sets.preview(this.form.getRawValue().kind, file),
    )
  }

  protected submit() {
    tuiMarkControlAsTouchedAndValidate(this.form)
    if (this.form.controls.name.invalid) return
    if (!this.files().length) {
      this.error.set('Files are required')
      return
    }
    return this.run('saving', async () => {
      await this.sets.save({
        id: this.existing?.id ?? newEntityId(),
        revision: this.existing?.revision ?? null,
        ...this.form.getRawValue(),
        files: this.files(),
      })
      this.context.$implicit.complete()
    })
  }

  private async run(
    busy: NonNullable<ReturnType<typeof this.busy>>,
    action: () => Promise<unknown>,
  ) {
    if (this.busy()) return
    this.busy.set(busy)
    this.error.set('')
    try {
      await action()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.busy.set(null)
    }
  }
}

export const DOCUMENT_SET = new PolymorpheusComponent(DocumentSetDialog)
