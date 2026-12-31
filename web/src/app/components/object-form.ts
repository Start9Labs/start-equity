import { Component, computed, inject, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import {
  FormRecord,
  NonNullableFormBuilder,
  ReactiveFormsModule,
} from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import {
  findObject,
  MAX_DOCUMENT_BYTES,
  NO_COMPANY,
  objectFieldProblem,
  objectFields,
  objectName,
  type DocumentTarget,
  type ObjectField,
  type ObjectKind,
} from '@start-equity/engine'
import {
  TuiDay,
  TuiMapperPipe,
  tuiMarkControlAsTouchedAndValidate,
  TuiValidator,
} from '@taiga-ui/cdk'
import {
  TuiButton,
  type TuiDialogContext,
  TuiError,
  TuiIcon,
  TuiInput,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
  tuiValidationErrorsProvider,
} from '@taiga-ui/core'
import {
  TuiButtonLoading,
  TuiChevron,
  TuiDataListWrapper,
  TuiFiles,
  TuiInputDate,
  TuiSelect,
  TUI_SIZE_ERROR,
  TuiTooltip,
} from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { map, startWith } from 'rxjs'
import { CapTableService } from '../services/cap-table.service'
import { newEntityId } from '../services/entity-id'
import { hasDistinctOptionLabels } from './select-labels'
import { engineValidator } from './validators'

/** Vesting schedules have their own dialog. */
type FormKind = Exclude<ObjectKind, 'vestingTerms'>

export interface ObjectFormData {
  kind: FormKind
  /** Absent to add one. */
  id?: string
}

const ATTACHMENTS: Partial<
  Record<FormKind, { noun: string; target: (id: string) => DocumentTarget }>
> = {
  valuation: {
    noun: 'report',
    target: id => ({ kind: 'valuation', valuationId: id }),
  },
  stockClass: {
    noun: 'document',
    target: id => ({ kind: 'stockClass', stockClassId: id }),
  },
  stockPlan: {
    noun: 'plan document',
    target: id => ({ kind: 'plan', planId: id }),
  },
}

const NAMES: Record<FormKind, string> = {
  issuer: 'your company',
  stakeholder: 'a stakeholder',
  stockClass: 'a stock class',
  stockPlan: 'an equity plan',
  valuation: 'a valuation',
}

/** Creates or edits the company, or adds or edits a stakeholder, class, plan or valuation. */
@Component({
  template: `
    <header tuiHeader>
      <h2 tuiTitle [id]="context.id">{{ title }}</h2>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="submit()">
      @for (field of fields; track field.key) {
        @let label = field.label + (field.optional ? ' (optional)' : '');
        @if (field.select; as select) {
          <tui-textfield
            tuiChevron
            [stringify]="select.stringify"
            [tuiTextfieldCleaner]="false"
          >
            <label tuiLabel>{{ label }}</label>
            @let nativePicker = isMobile && select.hasDistinctLabels;
            @if (nativePicker) {
              <select
                tuiSelect
                [formControl]="values.controls[field.key]!"
                [items]="select.items"
                [tuiValidator]="problems()[field.key] | tuiMapper: validator"
              ></select>
            } @else {
              <input
                tuiSelect
                [formControl]="values.controls[field.key]!"
                [tuiValidator]="problems()[field.key] | tuiMapper: validator"
              />
            }
            @if (field.hint) {
              <tui-icon [tuiTooltip]="field.hint" />
            }
            @if (!nativePicker) {
              <tui-data-list-wrapper *tuiDropdown [items]="select.items" />
            }
          </tui-textfield>
          <tui-error [formControl]="values.controls[field.key]!" />
        } @else if (field.type === 'date') {
          <tui-textfield>
            <label tuiLabel>{{ label }}</label>
            <input
              tuiInputDate
              [formControl]="days.controls[field.key]!"
              [tuiValidator]="problems()[field.key] | tuiMapper: validator"
            />
            @if (field.hint) {
              <tui-icon [tuiTooltip]="field.hint" />
            }
            <tui-calendar *tuiDropdown />
          </tui-textfield>
          <tui-error [formControl]="days.controls[field.key]!" />
        } @else {
          <tui-textfield>
            <label tuiLabel>{{ label }}</label>
            <input
              tuiInput
              [attr.inputmode]="
                field.type === 'whole'
                  ? 'numeric'
                  : field.type === 'decimal'
                    ? 'decimal'
                    : null
              "
              [attr.type]="field.type === 'email' ? 'email' : null"
              [formControl]="values.controls[field.key]!"
              [tuiValidator]="problems()[field.key] | tuiMapper: validator"
            />
            @if (field.hint) {
              <tui-icon [tuiTooltip]="field.hint" />
            }
          </tui-textfield>
          <tui-error [formControl]="values.controls[field.key]!" />
        }
      }
      @if (attachment; as attachment) {
        <label tuiInputFiles>
          <input
            tuiInputFiles
            multiple
            [maxFileSize]="maxDocumentBytes"
            formControlName="files"
          />
          <ng-template>
            Drop the {{ attachment.noun }} here (optional), or choose it
          </ng-template>
        </label>
        <ng-template #selectedFile>
          <tui-icon icon="@tui.paperclip" />
        </ng-template>
        <tui-files>
          @for (file of files.value; track file) {
            <tui-file
              [file]="file"
              [leftContent]="selectedFile"
              [showDelete]="!saving()"
              (remove)="removeFile(file)"
            />
          }
        </tui-files>
        <tui-error formControlName="files" />
      }
      @if (error(); as error) {
        <div tuiNotification appearance="negative">{{ error }}</div>
      }
      <footer>
        <button
          tuiButton
          appearance="flat"
          type="button"
          [disabled]="saving()"
          (click)="context.$implicit.complete()"
        >
          {{ savedId() ? 'Close' : 'Cancel' }}
        </button>
        <button
          tuiButton
          [loading]="saving()"
          [disabled]="!!savedId() && !files.value.length"
        >
          {{ savedId() ? 'Retry attachment' : id ? 'Save' : verb }}
        </button>
      </footer>
    </form>
  `,
  providers: [
    tuiValidationErrorsProvider({
      [TUI_SIZE_ERROR]: `Each file must be ${MAX_DOCUMENT_BYTES / 1024 ** 2} MiB or smaller`,
    }),
  ],
  imports: [
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiChevron,
    TuiDataListWrapper,
    TuiError,
    TuiFiles,
    TuiForm,
    TuiHeader,
    TuiIcon,
    TuiInput,
    TuiInputDate,
    TuiMapperPipe,
    TuiNotification,
    TuiSelect,
    TuiTextfield,
    TuiTitle,
    TuiTooltip,
    TuiValidator,
  ],
})
class ObjectForm {
  private readonly capTable = inject(CapTableService)
  private readonly fb = inject(NonNullableFormBuilder)
  private readonly pkg = this.capTable.package() ?? NO_COMPANY
  private readonly basedOn = this.capTable.packageSeq() ?? null

  protected readonly context =
    injectContext<TuiDialogContext<void, ObjectFormData>>()
  protected readonly isMobile = inject(WA_IS_MOBILE)
  private readonly kind = this.context.data.kind
  protected readonly id =
    this.context.data.id ?? (this.kind === 'issuer' ? this.pkg.issuer.id : '')
  protected readonly fields = objectFields(
    this.pkg,
    this.kind,
    this.id || undefined,
  ).map(field => ({ ...field, select: this.selectOptions(field) }))
  protected readonly verb = this.kind === 'issuer' ? 'Create' : 'Add'
  protected readonly title = this.id
    ? `Edit ${this.kind === 'issuer' ? 'the company' : objectName(this.kind, findObject(this.pkg, this.kind, this.id)!)}`
    : `${this.verb} ${NAMES[this.kind]}`

  protected readonly values = new FormRecord(
    Object.fromEntries(
      this.fields
        .filter(f => f.type !== 'date')
        .map(f => [f.key, this.fb.control(f.value)]),
    ),
  )
  protected readonly days = new FormRecord(
    Object.fromEntries(
      this.fields
        .filter(f => f.type === 'date')
        .map(f => [
          f.key,
          this.fb.control(f.value ? TuiDay.jsonParse(f.value) : null),
        ]),
    ),
  )
  protected readonly files = this.fb.control<File[]>([])
  protected readonly form = this.fb.group({
    values: this.values,
    days: this.days,
    files: this.files,
  })
  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly maxDocumentBytes = MAX_DOCUMENT_BYTES
  private readonly attachable = ATTACHMENTS[this.kind]
  protected readonly attachment =
    this.attachable &&
    (!this.id ||
      !this.capTable.documents(this.attachable.target(this.id)).length)
      ? this.attachable
      : undefined
  private readonly current = toSignal(
    this.form.valueChanges.pipe(
      startWith(null),
      map((): Record<string, string> => {
        const { days, values } = this.form.getRawValue()
        return Object.fromEntries(
          this.fields.map(({ key, type }) => [
            key,
            type === 'date' ? (days[key]?.toJSON() ?? '') : (values[key] ?? ''),
          ]),
        )
      }),
    ),
    { requireSync: true },
  )
  protected readonly problems = computed(() => {
    const current = this.current()
    return Object.fromEntries(
      this.fields.flatMap(({ key }) => {
        const problem = objectFieldProblem(
          this.pkg,
          this.kind,
          key,
          current[key] ?? '',
          this.id || undefined,
        )
        return problem ? [[key, problem]] : []
      }),
    )
  })
  protected readonly validator = engineValidator
  // Once saved, this dialog can only retry the attachment.
  protected readonly savedId = signal<string | null>(null)

  protected removeFile(file: File) {
    this.files.setValue(this.files.value.filter(f => f !== file))
  }

  private selectOptions(field: ObjectField) {
    const choices =
      field.type === 'stockClass'
        ? Object.fromEntries(
            this.pkg.stockClasses
              .filter(c => this.kind !== 'stockClass' || c.id !== this.id)
              .map(c => [c.id, c.name]),
          )
        : field.choices
    if (!choices) return undefined
    const keys = Object.keys(choices)
    const items = field.optional ? ['', ...keys] : keys
    const stringify = (key: string) => (key ? (choices[key] ?? key) : 'None')
    return {
      items,
      stringify,
      hasDistinctLabels: hasDistinctOptionLabels(items, stringify),
    }
  }

  private changes() {
    const current = this.current()
    return Object.fromEntries(
      this.fields.flatMap(({ key, value }) =>
        this.id && current[key] === value ? [] : [[key, current[key]]],
      ),
    )
  }

  protected async submit() {
    if (this.saving()) return
    tuiMarkControlAsTouchedAndValidate(this.form)
    if (this.form.invalid || Object.keys(this.problems()).length) return
    const files = this.files.value
    const id = this.savedId() ?? (this.id || newEntityId())
    this.saving.set(true)
    this.error.set('')
    this.form.disable()
    try {
      if (!this.savedId()) {
        const changes = this.changes()
        if (!this.id || Object.keys(changes).length) {
          await this.capTable.saveObject(this.kind, id, this.basedOn, changes)
          this.savedId.set(id)
        }
      }
      if (files.length && this.attachment) {
        await this.capTable.attachTo(this.attachment.target(id), files)
      }
      this.context.$implicit.complete()
    } catch (error) {
      const message = (error as Error).message
      this.error.set(
        this.savedId()
          ? `Saved, but attaching the ${this.attachment?.noun} failed: ${message}`
          : message,
      )
    } finally {
      if (this.savedId()) this.files.enable()
      else this.form.enable()
      this.saving.set(false)
    }
  }
}

export const OBJECT_FORM = new PolymorpheusComponent(ObjectForm)
