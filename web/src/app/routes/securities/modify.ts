import { Component, computed, inject, input, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import {
  FormControl,
  FormRecord,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms'
import { ActivatedRoute, Router, RouterLink } from '@angular/router'
import {
  isIssuance,
  issuanceFields,
  modificationProblem,
  type SecurityIssuance,
} from '@start-equity/engine'
import { TuiDay, tuiMarkControlAsTouchedAndValidate } from '@taiga-ui/cdk'
import {
  TuiButton,
  TuiError,
  TuiFilterByInputPipe,
  TuiIcon,
  TuiInput,
  TuiLoader,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
  tuiValidationErrorsProvider,
} from '@taiga-ui/core'
import {
  TuiButtonLoading,
  TuiChevron,
  TuiComboBox,
  TuiDataListWrapper,
  TuiInputDate,
  TuiSelect,
  TuiTextarea,
} from '@taiga-ui/kit'
import {
  TuiBlockStatus,
  TuiCardLarge,
  TuiForm,
  TuiHeader,
} from '@taiga-ui/layout'
import { map, startWith } from 'rxjs'
import { REASONS } from '../../components/changes'
import type { Reason } from '../../services/api.service'
import { CapTableService } from '../../services/cap-table.service'
import { COMPENSATION_TYPES, ISSUANCE_TYPES } from '../drafts/labels'

const day = (date: string) => (date ? TuiDay.jsonParse(date) : null)

/** The fields of one issued security; its route's cap table must be loaded when it is created. */
@Component({
  selector: 'app-modify-form',
  template: `
    <form
      tuiCardLarge
      appearance="floating"
      tuiForm="m"
      [formGroup]="form"
      (submit.prevent)="save()"
    >
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.pencil" />
        <hgroup tuiTitle>
          <h2>Modify {{ issuance.custom_id }}</h2>
          <p tuiSubtitle>
            Changes the security as issued. The change log keeps what it was
            before, and why it changed.
          </p>
        </hgroup>
      </header>
      @for (field of fields; track field.key) {
        @switch (field.type) {
          @case ('date') {
            <tui-textfield>
              <label tuiLabel>{{ field.label }}</label>
              <input tuiInputDate [formControl]="days.controls[field.key]!" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
          }
          @case ('stakeholder') {
            <tui-textfield tuiChevron [stringify]="stakeholderName">
              <label tuiLabel>{{ field.label }}</label>
              <input tuiComboBox [formControl]="values.controls[field.key]!" />
              <tui-data-list-wrapper
                *tuiDropdown
                [items]="stakeholderIds() | tuiFilterByInput"
              />
            </tui-textfield>
          }
          @case ('text') {
            <tui-textfield>
              <label tuiLabel>{{ field.label }}</label>
              <input tuiInput [formControl]="values.controls[field.key]!" />
            </tui-textfield>
          }
          @case ('decimal') {
            <tui-textfield>
              <label tuiLabel>{{ field.label }}</label>
              <input tuiInput [formControl]="values.controls[field.key]!" />
            </tui-textfield>
          }
          @case ('percent') {
            <tui-textfield>
              <label tuiLabel>{{ field.label }}</label>
              <input tuiInput [formControl]="values.controls[field.key]!" />
            </tui-textfield>
          }
          @default {
            <tui-textfield
              tuiChevron
              [stringify]="optionName(field.type)"
              [tuiTextfieldCleaner]="false"
            >
              <label tuiLabel>{{ field.label }}</label>
              <input tuiSelect [formControl]="values.controls[field.key]!" />
              <tui-data-list-wrapper
                *tuiDropdown
                [items]="options(field.type, field.optional)"
              />
            </tui-textfield>
          }
        }
      }
      <tui-textfield
        tuiChevron
        [stringify]="reasonName"
        [tuiTextfieldCleaner]="false"
      >
        <label tuiLabel>Reason</label>
        <input tuiSelect formControlName="reason" />
        <tui-data-list-wrapper *tuiDropdown [items]="reasons" />
      </tui-textfield>
      <tui-error formControlName="reason" />
      <tui-textfield>
        <label tuiLabel>Note</label>
        <textarea tuiTextarea formControlName="note"></textarea>
      </tui-textfield>
      @if (problem(); as problem) {
        <div tuiNotification appearance="warning">{{ problem }}</div>
      }
      @if (error(); as error) {
        <div tuiNotification appearance="negative">{{ error }}</div>
      }
      <footer>
        <a
          tuiButton
          appearance="flat"
          [routerLink]="['/securities', issuance.security_id]"
        >
          Cancel
        </a>
        <button tuiButton [loading]="saving()">Save change</button>
      </footer>
    </form>
  `,
  styles: `
    :host {
      display: block;
      max-inline-size: 44rem;
    }
  `,
  providers: [tuiValidationErrorsProvider({ required: 'Required' })],
  imports: [
    ReactiveFormsModule,
    RouterLink,
    TuiButton,
    TuiButtonLoading,
    TuiCardLarge,
    TuiChevron,
    TuiComboBox,
    TuiDataListWrapper,
    TuiError,
    TuiFilterByInputPipe,
    TuiForm,
    TuiHeader,
    TuiIcon,
    TuiInput,
    TuiInputDate,
    TuiNotification,
    TuiSelect,
    TuiTextarea,
    TuiTextfield,
    TuiTitle,
  ],
})
class ModifyForm {
  private readonly router = inject(Router)
  private readonly fb = inject(NonNullableFormBuilder)
  private readonly capTable = inject(CapTableService)

  protected readonly issuance = this.capTable
    .package()!
    .transactions.find(
      (tx): tx is SecurityIssuance =>
        isIssuance(tx) &&
        tx.security_id === inject(ActivatedRoute).snapshot.paramMap.get('id'),
    )!
  protected readonly fields = issuanceFields(this.issuance)
  protected readonly values = new FormRecord<FormControl<string>>(
    Object.fromEntries(
      this.fields
        .filter(f => f.type !== 'date')
        .map(f => [f.key, this.fb.control(f.value)]),
    ),
  )
  protected readonly days = new FormRecord<FormControl<TuiDay | null>>(
    Object.fromEntries(
      this.fields
        .filter(f => f.type === 'date')
        .map(f => [f.key, new FormControl(day(f.value))]),
    ),
  )
  protected readonly form = this.fb.group({
    values: this.values,
    days: this.days,
    reason: [null as Reason | null, Validators.required],
    note: [''],
  })
  protected readonly reasons = Object.keys(REASONS) as Reason[]
  protected readonly reasonName = (reason: Reason) => REASONS[reason]
  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly stakeholderIds = computed(() => [
    ...this.capTable.stakeholders().keys(),
  ])
  protected readonly stakeholderName = (id: string) =>
    this.capTable.stakeholders().get(id)?.name.legal_name ?? id

  private readonly value = toSignal(
    this.form.valueChanges.pipe(
      startWith(null),
      map(() => this.form.getRawValue()),
    ),
    { requireSync: true },
  )
  private readonly changes = computed(() => {
    const { values, days } = this.value()
    const current: Record<string, string> = {
      ...values,
      ...Object.fromEntries(
        Object.entries(days).map(([key, d]) => [key, d?.toJSON() ?? '']),
      ),
    }
    return Object.fromEntries(
      this.fields
        .filter(f => (current[f.key] ?? '').trim() !== f.value)
        .map(f => [f.key, current[f.key] ?? '']),
    )
  })
  protected readonly problem = computed(() => {
    const pkg = this.capTable.package()
    const changes = this.changes()
    if (!pkg) return undefined
    if (!Object.keys(changes).length) return 'Nothing has changed yet'
    return modificationProblem(
      pkg,
      this.issuance.security_id,
      changes,
      TuiDay.currentLocal().toJSON(),
    )
  })

  protected options(type: string, optional: boolean): string[] {
    switch (type) {
      case 'stockClass':
        return [...this.capTable.stockClasses().keys()]
      case 'stockPlan':
        return ['', ...this.capTable.stockPlans().keys()]
      case 'vestingTerms':
        return [
          '',
          ...(this.capTable.package()?.vestingTerms ?? []).map(t => t.id),
        ]
      case 'issuanceType':
        return Object.keys(ISSUANCE_TYPES)
      case 'compensationType':
        return Object.keys(COMPENSATION_TYPES)
      default:
        return optional ? [''] : []
    }
  }

  protected optionName(type: string) {
    return (id: string): string => {
      switch (type) {
        case 'stockClass':
          return this.capTable.classNames().get(id) ?? id
        case 'stockPlan':
          return id ? (this.capTable.planNames().get(id) ?? id) : 'None'
        case 'vestingTerms':
          return id
            ? (this.capTable.package()?.vestingTerms.find(t => t.id === id)
                ?.name ?? id)
            : 'None'
        case 'issuanceType':
          return ISSUANCE_TYPES[id as keyof typeof ISSUANCE_TYPES] ?? id
        case 'compensationType':
          return COMPENSATION_TYPES[id as keyof typeof COMPENSATION_TYPES] ?? id
        default:
          return id
      }
    }
  }

  protected async save() {
    tuiMarkControlAsTouchedAndValidate(this.form)
    const { reason, note } = this.form.getRawValue()
    if (this.form.invalid || !reason || this.problem()) return
    this.saving.set(true)
    this.error.set('')
    try {
      await this.capTable.modify(
        this.issuance.security_id,
        this.changes(),
        reason,
        note,
      )
      await this.router.navigate(['/securities', this.issuance.security_id])
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.saving.set(false)
    }
  }
}

@Component({
  template: `
    @if (service.error(); as error) {
      <tui-block-status size="l">
        <h2>The cap table couldn't be computed</h2>
        <span>{{ error }}</span>
      </tui-block-status>
    } @else if (!service.package()) {
      <tui-loader size="l" />
    } @else if (!exists()) {
      <tui-block-status size="l"><h2>No such security</h2></tui-block-status>
    } @else {
      <app-modify-form />
    }
  `,
  imports: [ModifyForm, TuiBlockStatus, TuiLoader],
})
export default class Modify {
  protected readonly service = inject(CapTableService)

  public readonly id = input('')

  protected readonly exists = computed(
    () =>
      !!this.service
        .package()
        ?.transactions.some(
          tx => isIssuance(tx) && tx.security_id === this.id(),
        ),
  )
}
