import { Component, inject, signal } from '@angular/core'
import {
  FormRecord,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms'
import {
  findObject,
  objectFields,
  objectName,
  type ObjectField,
  type ObjectKind,
} from '@start-equity/engine'
import { TuiDay, tuiMarkControlAsTouchedAndValidate } from '@taiga-ui/cdk'
import {
  TuiButton,
  type TuiDialogContext,
  TuiError,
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
  TuiInputDate,
  TuiSelect,
} from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { CapTableService } from '../services/cap-table.service'
import { newEntityId } from '../services/entity-id'

/** Vesting schedules have their own dialog. */
type FormKind = Exclude<ObjectKind, 'vestingTerms'>

export interface ObjectFormData {
  kind: FormKind
  /** Absent to add one. */
  id?: string
}

const NAMES: Record<FormKind, string> = {
  issuer: 'the company',
  stakeholder: 'a stakeholder',
  stockClass: 'a stock class',
  stockPlan: 'an equity plan',
  valuation: 'a valuation',
}

/** Adds or edits the company, a stakeholder, class, plan or valuation. */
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
            <input tuiSelect [formControl]="values.controls[field.key]!" />
            <tui-data-list-wrapper *tuiDropdown [items]="select.items" />
          </tui-textfield>
          <tui-error [formControl]="values.controls[field.key]!" />
        } @else if (field.type === 'date') {
          <tui-textfield>
            <label tuiLabel>{{ label }}</label>
            <input tuiInputDate [formControl]="days.controls[field.key]!" />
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
            />
          </tui-textfield>
          <tui-error [formControl]="values.controls[field.key]!" />
        }
      }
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
          {{ id ? 'Save' : 'Add' }}
        </button>
      </footer>
    </form>
  `,
  providers: [tuiValidationErrorsProvider({ required: 'Required' })],
  imports: [
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiChevron,
    TuiDataListWrapper,
    TuiError,
    TuiForm,
    TuiHeader,
    TuiInput,
    TuiInputDate,
    TuiNotification,
    TuiSelect,
    TuiTextfield,
    TuiTitle,
  ],
})
class ObjectForm {
  private readonly capTable = inject(CapTableService)
  private readonly fb = inject(NonNullableFormBuilder)
  private readonly pkg = this.capTable.package()!
  private readonly basedOn = this.capTable.packageSeq()!

  protected readonly context =
    injectContext<TuiDialogContext<void, ObjectFormData>>()
  private readonly kind = this.context.data.kind
  protected readonly id =
    this.context.data.id ?? (this.kind === 'issuer' ? this.pkg.issuer.id : '')
  protected readonly fields = objectFields(
    this.pkg,
    this.kind,
    this.id || undefined,
  ).map(field => ({ ...field, select: this.selectOptions(field) }))
  protected readonly title = this.id
    ? `Edit ${this.kind === 'issuer' ? NAMES.issuer : objectName(this.kind, findObject(this.pkg, this.kind, this.id)!)}`
    : `Add ${NAMES[this.kind]}`

  protected readonly values = new FormRecord(
    Object.fromEntries(
      this.fields
        .filter(f => f.type !== 'date')
        .map(f => [
          f.key,
          this.fb.control(f.value, f.optional ? [] : Validators.required),
        ]),
    ),
  )
  protected readonly days = new FormRecord(
    Object.fromEntries(
      this.fields
        .filter(f => f.type === 'date')
        .map(f => [
          f.key,
          this.fb.control(
            f.value ? TuiDay.jsonParse(f.value) : null,
            f.optional ? [] : Validators.required,
          ),
        ]),
    ),
  )
  protected readonly form = this.fb.group({
    values: this.values,
    days: this.days,
  })
  protected readonly saving = signal(false)
  protected readonly error = signal('')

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
    return {
      items: field.optional ? ['', ...keys] : keys,
      stringify: (key: string) => (key ? (choices[key] ?? key) : 'None'),
    }
  }

  protected async submit() {
    if (this.saving()) return
    tuiMarkControlAsTouchedAndValidate(this.form)
    if (this.form.invalid) return
    const { days, values } = this.form.getRawValue()
    const changed = Object.fromEntries(
      this.fields.flatMap(field => {
        const value =
          field.type === 'date'
            ? (days[field.key]?.toJSON() ?? '')
            : (values[field.key] ?? '')
        return this.id && value === field.value ? [] : [[field.key, value]]
      }),
    )
    if (this.id && !Object.keys(changed).length) {
      this.context.$implicit.complete()
      return
    }
    this.saving.set(true)
    this.error.set('')
    try {
      await this.capTable.saveObject(
        this.kind,
        this.id || newEntityId(),
        this.basedOn,
        changed,
      )
      this.context.$implicit.complete()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.saving.set(false)
    }
  }
}

export const OBJECT_FORM = new PolymorpheusComponent(ObjectForm)
