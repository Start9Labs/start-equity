import { Component, computed, inject, input, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import {
  FormControl,
  FormRecord,
  NonNullableFormBuilder,
  ReactiveFormsModule,
} from '@angular/forms'
import { ActivatedRoute, Router, RouterLink } from '@angular/router'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import {
  draftWindows,
  isIssuance,
  isOption,
  issuanceFields,
  MODIFICATION_REASONS,
  previewModification,
  windowsValue,
  type ModificationContext,
  type ModificationReason,
  type SecurityIssuance,
} from '@start-equity/engine'
import {
  TuiDay,
  TuiMapperPipe,
  tuiMarkControlAsTouchedAndValidate,
  TuiValidator,
} from '@taiga-ui/cdk'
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
import {
  EXERCISE_WINDOW_HELP,
  ExerciseWindow,
  filledWindows,
  windowsForm,
} from '../../components/exercise-windows'
import { hasDistinctOptionLabels } from '../../components/select-labels'
import { engineValidator, required } from '../../components/validators'
import { CapTableService, ledgerToday } from '../../services/cap-table.service'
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
      @let assessment = preview();
      @let problems = assessment.fieldProblems;
      @for (field of fields; track field.key) {
        @switch (field.type) {
          @case ('date') {
            <tui-textfield>
              <label tuiLabel>{{ field.label }}</label>
              <input
                tuiInputDate
                [formControl]="days.controls[field.key]!"
                [tuiValidator]="problems?.[field.key] | tuiMapper: validator"
              />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
            <tui-error [formControl]="days.controls[field.key]!" />
          }
          @case ('stakeholder') {
            <tui-textfield tuiChevron [stringify]="stakeholderName">
              <label tuiLabel>{{ field.label }}</label>
              <input
                tuiComboBox
                [formControl]="values.controls[field.key]!"
                [tuiValidator]="problems?.[field.key] | tuiMapper: validator"
              />
              <tui-data-list-wrapper
                *tuiDropdown
                [items]="stakeholderIds() | tuiFilterByInput"
              />
            </tui-textfield>
            <tui-error [formControl]="values.controls[field.key]!" />
          }
          @case ('windows') {
            <div tuiHeader="body-l">
              <h3 tuiTitle>
                {{ field.label }}
                <span tuiSubtitle>{{ windowHelp }}</span>
              </h3>
            </div>
            @for (row of form.controls.windows.controls; track row) {
              <fieldset
                [appExerciseWindow]="row"
                [problem]="problems?.[row.controls.reason.value] ?? undefined"
              ></fieldset>
            }
          }
          @case ('text')
          @case ('decimal')
          @case ('percent') {
            <tui-textfield>
              <label tuiLabel>{{ field.label }}</label>
              <input
                tuiInput
                [formControl]="values.controls[field.key]!"
                [tuiValidator]="problems?.[field.key] | tuiMapper: validator"
              />
            </tui-textfield>
            <tui-error [formControl]="values.controls[field.key]!" />
          }
          @default {
            @let items = options(field.type, field.optional);
            @let stringify = optionName(field.type);
            @let nativePicker =
              isMobile && hasDistinctOptionLabels(items, stringify);
            <tui-textfield
              tuiChevron
              [stringify]="stringify"
              [tuiTextfieldCleaner]="false"
            >
              <label tuiLabel>{{ field.label }}</label>
              @if (nativePicker) {
                <select
                  tuiSelect
                  [formControl]="values.controls[field.key]!"
                  [items]="items"
                  [tuiValidator]="problems?.[field.key] | tuiMapper: validator"
                ></select>
              } @else {
                <input
                  tuiSelect
                  [formControl]="values.controls[field.key]!"
                  [tuiValidator]="problems?.[field.key] | tuiMapper: validator"
                />
              }
              @if (!nativePicker) {
                <tui-data-list-wrapper *tuiDropdown [items]="items" />
              }
            </tui-textfield>
            <tui-error [formControl]="values.controls[field.key]!" />
          }
        }
      }
      <tui-textfield
        tuiChevron
        [stringify]="reasonName"
        [tuiTextfieldCleaner]="false"
      >
        <label tuiLabel>Reason</label>
        @if (isMobile) {
          <select tuiSelect formControlName="reason" [items]="reasons"></select>
        } @else {
          <input tuiSelect formControlName="reason" />
        }
        @if (!isMobile) {
          <tui-data-list-wrapper *tuiDropdown [items]="reasons" />
        }
      </tui-textfield>
      <tui-error formControlName="reason" />
      @if (amending()) {
        <tui-textfield>
          <label tuiLabel>Effective date</label>
          <input
            tuiInputDate
            formControlName="effectiveDate"
            [tuiValidator]="problems?.['effectiveDate'] | tuiMapper: validator"
          />
          <tui-calendar *tuiDropdown />
        </tui-textfield>
        <tui-error formControlName="effectiveDate" />
      }
      <tui-textfield>
        <label tuiLabel>Note</label>
        <textarea tuiTextarea formControlName="note"></textarea>
      </tui-textfield>
      @if (assessment.problem; as problem) {
        <div tuiNotification appearance="warning">{{ problem }}</div>
      } @else if (assessment.notices; as notices) {
        @for (notice of notices; track notice) {
          <div tuiNotification appearance="info">{{ notice }}</div>
        }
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
  imports: [
    ExerciseWindow,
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
    TuiMapperPipe,
    TuiNotification,
    TuiSelect,
    TuiTextarea,
    TuiTextfield,
    TuiTitle,
    TuiValidator,
  ],
})
class ModifyForm {
  private readonly router = inject(Router)
  private readonly fb = inject(NonNullableFormBuilder)
  private readonly capTable = inject(CapTableService)
  private readonly basedOn = this.capTable.packageSeq()!
  private readonly package = this.capTable.package()!

  protected readonly issuance = this.package.transactions.find(
    (tx): tx is SecurityIssuance =>
      isIssuance(tx) &&
      tx.security_id === inject(ActivatedRoute).snapshot.paramMap.get('id'),
  )!
  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly hasDistinctOptionLabels = hasDistinctOptionLabels
  protected readonly fields = issuanceFields(this.issuance)
  protected readonly values = new FormRecord<FormControl<string>>(
    Object.fromEntries(
      this.fields
        .filter(f => f.type !== 'date' && f.type !== 'windows')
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
    windows: windowsForm(
      this.fb,
      isOption(this.issuance) ? this.issuance.termination_exercise_windows : [],
    ),
    reason: [null as ModificationReason | null, required('Reason')],
    effectiveDate: [day(ledgerToday())],
    note: [''],
  })
  protected readonly reasons = Object.keys(
    MODIFICATION_REASONS,
  ) as ModificationReason[]
  protected readonly reasonName = (reason: ModificationReason) =>
    MODIFICATION_REASONS[reason]
  protected readonly windowHelp = EXERCISE_WINDOW_HELP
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
  private readonly current = computed((): Record<string, string> => {
    const { values, days, windows } = this.value()
    return {
      ...values,
      ...Object.fromEntries(
        Object.entries(days).map(([key, d]) => [key, d?.toJSON() ?? '']),
      ),
      termination_exercise_windows: windowsValue(
        draftWindows(filledWindows(windows)),
      ),
    }
  })
  private readonly changes = computed(() => {
    const current = this.current()
    return Object.fromEntries(
      this.fields
        .filter(f => (current[f.key] ?? '').trim() !== f.value)
        .map(f => [f.key, current[f.key] ?? '']),
    )
  })
  private readonly context = computed((): ModificationContext => ({
    reason: this.value().reason,
    today: ledgerToday(),
    effective: this.value().effectiveDate?.toJSON() ?? '',
  }))
  protected readonly amending = computed(
    () => this.value().reason === 'amendment',
  )
  protected readonly validator = engineValidator
  protected readonly preview = computed(() =>
    previewModification(
      this.package,
      this.issuance.security_id,
      this.changes(),
      this.context(),
    ),
  )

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
      case 'yesNo':
        return ['no', 'yes']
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
        case 'yesNo':
          return id === 'yes' ? 'Yes' : 'No'
        default:
          return id
      }
    }
  }

  protected async save() {
    tuiMarkControlAsTouchedAndValidate(this.form)
    const { reason, note } = this.form.getRawValue()
    if (this.form.invalid || !reason || !this.preview().notices) return
    this.saving.set(true)
    this.error.set('')
    try {
      await this.capTable.modify(
        this.issuance.security_id,
        this.basedOn,
        this.changes(),
        reason,
        this.amending() ? this.context().effective : undefined,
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
