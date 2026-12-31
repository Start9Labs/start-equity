import { NgTemplateOutlet } from '@angular/common'
import { Component, computed, inject, signal } from '@angular/core'
import {
  takeUntilDestroyed,
  toObservable,
  toSignal,
} from '@angular/core/rxjs-interop'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import { ActivatedRoute, Router } from '@angular/router'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import {
  defaultDraftWindows,
  draftFieldProblems,
  draftPriceLabel,
  draftStartConditions,
  draftTransactions,
  emptyDraft,
  isIsoDate,
  isOptionType,
  isTerminationType,
  DAY_COUNTS,
  DEFAULT_DAY_COUNT,
  isNoteDraft,
  suggestedCustomId,
  withTransactions,
  windowProblemText,
  type SecurityKind,
} from '@start-equity/engine'
import { agreementValues } from '@start-equity/engine/agreement-fields'
import {
  approvalCovers,
  changedTerms,
  grantTerms,
} from '@start-equity/engine/board-consent'
import {
  optionExpiration,
  recordedOptionTerms,
} from '@start-equity/engine/option-terms'
import {
  TuiDay,
  TuiMapperPipe,
  tuiMarkControlAsTouchedAndValidate,
  TuiValidator,
} from '@taiga-ui/cdk'
import {
  TuiButton,
  TuiCheckbox,
  TuiDialogService,
  TuiError,
  TuiFilterByInputPipe,
  TuiIcon,
  TuiInput,
  TuiLabel,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
} from '@taiga-ui/core'
import {
  TUI_CONFIRM,
  TuiButtonLoading,
  TuiChevron,
  TuiComboBox,
  TuiDataListWrapper,
  TuiInputDate,
  TuiSelect,
  TuiTooltip,
} from '@taiga-ui/kit'
import { TuiCardLarge, TuiForm, TuiHeader } from '@taiga-ui/layout'
import { combineLatest, firstValueFrom, map, merge, startWith } from 'rxjs'
import {
  EXERCISE_WINDOW_HELP,
  ExerciseWindow,
  filledWindows,
  windowRows,
  windowsForm,
} from '../../components/exercise-windows'
import { TemplatePicker } from '../../components/template-picker'
import { engineValidator } from '../../components/validators'
import { hasDistinctOptionLabels } from '../../components/select-labels'
import { CapTableService } from '../../services/cap-table.service'
import { DraftsService } from '../../services/drafts.service'
import { SigningService } from '../../services/signing.service'
import { newEntityId } from '../../services/entity-id'
import {
  COMPENSATION_TYPES,
  CONVERTIBLE_TYPES,
  draftKind,
  uncapitalized,
  draftName,
  ISSUANCE_TYPES,
} from './labels'
const TIMINGS = { POST_MONEY: 'Post-money', PRE_MONEY: 'Pre-money' }

const day = (date: string) => (isIsoDate(date) ? TuiDay.jsonParse(date) : null)
const label =
  <T extends string>(labels: Record<T, string>) =>
  (key: T) =>
    labels[key]

@Component({
  selector: 'app-draft-form',
  template: `
    <form
      tuiCardLarge
      appearance="floating"
      tuiForm="m"
      [formGroup]="form"
      (submit.prevent)="issue()"
    >
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.file-pen" />
        <hgroup tuiTitle>
          <h2>{{ saved ? 'Draft' : 'New' }} {{ title() }}</h2>
          <p tuiSubtitle>A draft stays off the cap table until you issue it.</p>
        </hgroup>
      </header>
      <tui-textfield tuiChevron [stringify]="stakeholderName">
        <label tuiLabel>Holder</label>
        <input
          tuiComboBox
          formControlName="stakeholder_id"
          [tuiValidator]="problems().stakeholder_id | tuiMapper: validator"
        />
        <tui-data-list-wrapper
          *tuiDropdown
          [items]="stakeholderIds() | tuiFilterByInput"
        />
      </tui-textfield>
      <tui-error formControlName="stakeholder_id" />
      <fieldset>
        <div tuiForm="m">
          <tui-textfield>
            <label tuiLabel>Issue date</label>
            <input
              tuiInputDate
              formControlName="date"
              [tuiValidator]="problems().date | tuiMapper: validator"
            />
            <tui-calendar *tuiDropdown />
          </tui-textfield>
          <tui-error formControlName="date" />
        </div>
        <div tuiForm="m">
          <tui-textfield>
            <label tuiLabel>ID, or blank for {{ suggestedId() }}</label>
            <input
              tuiInput
              formControlName="custom_id"
              [tuiValidator]="problems().custom_id | tuiMapper: validator"
            />
          </tui-textfield>
          <tui-error formControlName="custom_id" />
        </div>
      </fieldset>

      @switch (kind) {
        @case ('stock') {
          <ng-container *ngTemplateOutlet="stockClass" />
          <tui-textfield
            tuiChevron
            [stringify]="issuanceType"
            [tuiTextfieldCleaner]="false"
          >
            <label tuiLabel>Type</label>
            @if (isMobile) {
              <select
                tuiSelect
                formControlName="issuance_type"
                [items]="issuanceTypes"
              ></select>
            } @else {
              <input tuiSelect formControlName="issuance_type" />
            }
            @if (!isMobile) {
              <tui-data-list-wrapper *tuiDropdown [items]="issuanceTypes" />
            }
          </tui-textfield>
          <ng-container *ngTemplateOutlet="plan" />
          <ng-container
            *ngTemplateOutlet="amounts; context: { $implicit: priceLabel() }"
          />
          <ng-container *ngTemplateOutlet="vesting" />
        }
        @case ('equity_compensation') {
          <tui-textfield
            tuiChevron
            [stringify]="compensationType"
            [tuiTextfieldCleaner]="false"
          >
            <label tuiLabel>Type</label>
            @if (isMobile) {
              <select
                tuiSelect
                formControlName="compensation_type"
                [items]="compensationTypes"
              ></select>
            } @else {
              <input tuiSelect formControlName="compensation_type" />
            }
            @if (!isMobile) {
              <tui-data-list-wrapper *tuiDropdown [items]="compensationTypes" />
            }
          </tui-textfield>
          <ng-container *ngTemplateOutlet="plan" />
          <ng-container
            *ngTemplateOutlet="amounts; context: { $implicit: priceLabel() }"
          />
          <tui-textfield>
            <label tuiLabel>Expires</label>
            <input
              tuiInputDate
              formControlName="expiration_date"
              [tuiValidator]="problems().expiration_date | tuiMapper: validator"
            />
            <tui-calendar *tuiDropdown />
          </tui-textfield>
          <tui-error formControlName="expiration_date" />
          <div tuiHeader="body-l">
            <h3 tuiTitle>
              Exercise after termination
              <span tuiSubtitle>{{ windowHelp }}</span>
            </h3>
          </div>
          @for (row of form.controls.windows.controls; track row) {
            <fieldset
              [appExerciseWindow]="row"
              [problem]="problems()[row.controls.reason.value]"
            ></fieldset>
          }
          <ng-container *ngTemplateOutlet="vesting" />
          @if (option()) {
            <label tuiLabel>
              <input
                type="checkbox"
                tuiCheckbox
                formControlName="early_exercisable"
              />
              Early exercisable: exercised shares vest on the option’s schedule
            </label>
          }
        }
        @case ('convertible') {
          <tui-textfield
            tuiChevron
            [stringify]="convertibleType"
            [tuiTextfieldCleaner]="false"
          >
            <label tuiLabel>Type</label>
            @if (isMobile) {
              <select
                tuiSelect
                formControlName="convertible_type"
                [items]="convertibleTypes"
              ></select>
            } @else {
              <input tuiSelect formControlName="convertible_type" />
            }
            @if (!isMobile) {
              <tui-data-list-wrapper *tuiDropdown [items]="convertibleTypes" />
            }
          </tui-textfield>
          <fieldset>
            <div tuiForm="m">
              <tui-textfield>
                <label tuiLabel>Investment</label>
                <input
                  tuiInput
                  formControlName="price"
                  [tuiValidator]="problems().price | tuiMapper: validator"
                />
              </tui-textfield>
              <tui-error formControlName="price" />
            </div>
            <div tuiForm="m">
              <tui-textfield>
                <label tuiLabel>Currency</label>
                <input
                  tuiInput
                  formControlName="currency"
                  [tuiValidator]="problems().currency | tuiMapper: validator"
                />
              </tui-textfield>
              <tui-error formControlName="currency" />
            </div>
          </fieldset>
          <fieldset>
            <div tuiForm="m">
              <tui-textfield>
                <label tuiLabel>Valuation cap</label>
                <input
                  tuiInput
                  formControlName="cap"
                  [tuiValidator]="problems().cap | tuiMapper: validator"
                />
              </tui-textfield>
              <tui-error formControlName="cap" />
            </div>
            <div tuiForm="m">
              <tui-textfield>
                <label tuiLabel>Discount (%)</label>
                <input
                  tuiInput
                  formControlName="discount"
                  [tuiValidator]="problems().discount | tuiMapper: validator"
                />
              </tui-textfield>
              <tui-error formControlName="discount" />
            </div>
          </fieldset>
          <fieldset>
            <div tuiForm="m">
              @if (note()) {
                <tui-textfield>
                  <label tuiLabel>Maturity date</label>
                  <input
                    tuiInputDate
                    formControlName="maturity_date"
                    [tuiValidator]="
                      problems().maturity_date | tuiMapper: validator
                    "
                  />
                  <tui-calendar *tuiDropdown />
                </tui-textfield>
                <tui-error formControlName="maturity_date" />
              } @else {
                <tui-textfield
                  tuiChevron
                  [stringify]="timing"
                  [tuiTextfieldCleaner]="false"
                >
                  <label tuiLabel>Cap is</label>
                  @if (isMobile) {
                    <select
                      tuiSelect
                      formControlName="timing"
                      [items]="timings"
                    ></select>
                  } @else {
                    <input tuiSelect formControlName="timing" />
                  }
                  @if (!isMobile) {
                    <tui-data-list-wrapper *tuiDropdown [items]="timings" />
                  }
                </tui-textfield>
              }
            </div>
            <div tuiForm="m">
              <tui-textfield>
                <label tuiLabel>Seniority</label>
                <input
                  tuiInput
                  formControlName="seniority"
                  [tuiValidator]="problems().seniority | tuiMapper: validator"
                />
              </tui-textfield>
              <tui-error formControlName="seniority" />
            </div>
          </fieldset>
          @if (note()) {
            <fieldset>
              <div tuiForm="m">
                <tui-textfield>
                  <label tuiLabel>Interest rate (%)</label>
                  <input
                    tuiInput
                    formControlName="interest_rate"
                    [tuiValidator]="
                      problems().interest_rate | tuiMapper: validator
                    "
                  />
                  <tui-icon
                    tuiTooltip="Simple interest, accrued daily from the issue date. Leave it empty for none."
                  />
                </tui-textfield>
                <tui-error formControlName="interest_rate" />
              </div>
              <div tuiForm="m">
                <tui-textfield
                  tuiChevron
                  [stringify]="dayCount"
                  [tuiTextfieldCleaner]="false"
                >
                  <label tuiLabel>Interest accrues on</label>
                  @if (isMobile) {
                    <select
                      tuiSelect
                      formControlName="day_count"
                      [items]="dayCounts"
                    ></select>
                  } @else {
                    <input tuiSelect formControlName="day_count" />
                  }
                  @if (!isMobile) {
                    <tui-data-list-wrapper *tuiDropdown [items]="dayCounts" />
                  }
                </tui-textfield>
              </div>
            </fieldset>
          }
          <label tuiLabel>
            <input type="checkbox" tuiCheckbox formControlName="mfn" />
            Most favored nation
          </label>
        }
        @case ('warrant') {
          <ng-container *ngTemplateOutlet="stockClass" />
          <ng-container
            *ngTemplateOutlet="amounts; context: { $implicit: priceLabel() }"
          />
          <fieldset>
            <div tuiForm="m">
              <tui-textfield>
                <label tuiLabel>Purchase price</label>
                <input
                  tuiInput
                  formControlName="purchase_price"
                  [tuiValidator]="
                    problems().purchase_price | tuiMapper: validator
                  "
                />
              </tui-textfield>
              <tui-error formControlName="purchase_price" />
            </div>
            <div tuiForm="m">
              <tui-textfield>
                <label tuiLabel>Expires</label>
                <input
                  tuiInputDate
                  formControlName="expiration_date"
                  [tuiValidator]="
                    problems().expiration_date | tuiMapper: validator
                  "
                />
                <tui-calendar *tuiDropdown />
              </tui-textfield>
              <tui-error formControlName="expiration_date" />
            </div>
          </fieldset>
        }
      }

      <ng-template #stockClass>
        <tui-textfield
          tuiChevron
          [stringify]="className"
          [tuiTextfieldCleaner]="false"
        >
          <label tuiLabel>
            {{ kind === 'warrant' ? 'Exercisable for' : 'Stock class' }}
          </label>
          @let nativePicker =
            isMobile && hasDistinctOptionLabels(classIds(), className);
          @if (nativePicker) {
            <select
              tuiSelect
              formControlName="stock_class_id"
              [items]="classIds()"
              [tuiValidator]="problems().stock_class_id | tuiMapper: validator"
            ></select>
          } @else {
            <input
              tuiSelect
              formControlName="stock_class_id"
              [tuiValidator]="problems().stock_class_id | tuiMapper: validator"
            />
          }
          @if (!nativePicker) {
            <tui-data-list-wrapper *tuiDropdown [items]="classIds()" />
          }
        </tui-textfield>
        <tui-error formControlName="stock_class_id" />
      </ng-template>
      <ng-template #plan>
        <tui-textfield
          tuiChevron
          [stringify]="planName"
          [tuiTextfieldCleaner]="false"
        >
          <label tuiLabel>Plan</label>
          @let nativePicker =
            isMobile && hasDistinctOptionLabels(planIds(), planName);
          @if (nativePicker) {
            <select
              tuiSelect
              formControlName="stock_plan_id"
              [items]="planIds()"
            ></select>
          } @else {
            <input tuiSelect formControlName="stock_plan_id" />
          }
          @if (!nativePicker) {
            <tui-data-list-wrapper *tuiDropdown [items]="planIds()" />
          }
        </tui-textfield>
      </ng-template>
      <ng-template #vesting>
        <tui-textfield
          tuiChevron
          [stringify]="termsName"
          [tuiTextfieldCleaner]="false"
        >
          <label tuiLabel>Vesting</label>
          @let nativePicker =
            isMobile && hasDistinctOptionLabels(termsIds(), termsName);
          @if (nativePicker) {
            <select
              tuiSelect
              formControlName="vesting_terms_id"
              [items]="termsIds()"
            ></select>
          } @else {
            <input tuiSelect formControlName="vesting_terms_id" />
          }
          @if (!nativePicker) {
            <tui-data-list-wrapper *tuiDropdown [items]="termsIds()" />
          }
        </tui-textfield>
        @if (hasVestingStart()) {
          <tui-textfield>
            <label tuiLabel>Vesting start</label>
            <input
              tuiInputDate
              formControlName="vesting_start"
              [tuiValidator]="problems().vesting_start | tuiMapper: validator"
            />
            <tui-icon
              tuiTooltip="When the schedule starts counting, on or before the issue date. Blank means the issue date."
            />
            <tui-calendar *tuiDropdown />
          </tui-textfield>
          <tui-error formControlName="vesting_start" />
        }
      </ng-template>
      <ng-template #amounts let-price>
        <fieldset>
          <div tuiForm="m">
            <tui-textfield>
              <label tuiLabel>Quantity</label>
              <input
                tuiInput
                formControlName="quantity"
                [tuiValidator]="problems().quantity | tuiMapper: validator"
              />
            </tui-textfield>
            <tui-error formControlName="quantity" />
          </div>
          <div tuiForm="m">
            <tui-textfield>
              <label tuiLabel>{{ price }}</label>
              <input
                tuiInput
                formControlName="price"
                [tuiValidator]="problems().price | tuiMapper: validator"
              />
            </tui-textfield>
            <tui-error formControlName="price" />
          </div>
          <div tuiForm="m">
            <tui-textfield>
              <label tuiLabel>Currency</label>
              <input
                tuiInput
                formControlName="currency"
                [tuiValidator]="problems().currency | tuiMapper: validator"
              />
            </tui-textfield>
            <tui-error formControlName="currency" />
          </div>
        </fieldset>
      </ng-template>

      @if (signing.service() || fields().agreement_template) {
        <app-template-picker
          [control]="form.controls.agreement_template"
          [kind]="kind"
          [values]="agreementValues()"
        />
        <div tuiNotification appearance="info">
          @if (fields().agreement_template) {
            The holder accepts by signing it. You’ll find the signing link on
            the security’s page.
          } @else {
            The holder accepts without signing an agreement.
          }
        </div>
      }

      @if (
        (form.pristine || saved?.current === false) && saved?.problem;
        as problem
      ) {
        @if (!shownByField(problem)) {
          <div tuiNotification appearance="warning">{{ problem }}</div>
        }
      }
      @if (waiting) {
        <div tuiNotification appearance="info">
          Waiting for approval: {{ consent()?.signed ?? 0 }} of
          {{ consent()?.signers?.length ?? 0 }} so far. You can issue it once
          everyone has.
        </div>
      } @else if (approvedOn(); as date) {
        <div tuiNotification appearance="positive">Approved on {{ date }}.</div>
      } @else if (option() && kind === 'equity_compensation') {
        <div tuiNotification appearance="warning">
          It hasn’t been approved. An option granted without board or committee
          approval may not be valid. Save the draft, then select it under Drafts
          to get approval.
        </div>
      }
      @if (!planAgreementReady()) {
        <div tuiNotification appearance="info">
          {{ signing.error() || 'Loading the plan’s agreement defaults.' }}
        </div>
      }
      @if (error(); as error) {
        <div tuiNotification appearance="negative">{{ error }}</div>
      }
      <footer>
        @if (saved) {
          <button
            tuiButton
            appearance="flat-destructive"
            type="button"
            [disabled]="!!pending()"
            [loading]="pending() === 'deleting'"
            (click)="remove()"
          >
            Delete draft
          </button>
        }
        <button
          tuiButton
          appearance="secondary"
          type="button"
          [disabled]="
            !!pending() || saved?.current === false || !planAgreementReady()
          "
          [loading]="pending() === 'saving'"
          (click)="save()"
        >
          Save draft
        </button>
        <button
          tuiButton
          [disabled]="
            !!pending() ||
            waiting ||
            saved?.current === false ||
            !planAgreementReady()
          "
          [loading]="pending() === 'issuing'"
        >
          Issue
        </button>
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
    NgTemplateOutlet,
    ReactiveFormsModule,
    TemplatePicker,
    TuiButton,
    TuiButtonLoading,
    TuiCardLarge,
    TuiCheckbox,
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
    TuiLabel,
    TuiMapperPipe,
    TuiNotification,
    TuiSelect,
    TuiTextfield,
    TuiTitle,
    TuiTooltip,
    TuiValidator,
  ],
})
export class DraftForm {
  private readonly router = inject(Router)
  private readonly fb = inject(NonNullableFormBuilder)
  private readonly drafts = inject(DraftsService)
  private readonly dialogs = inject(TuiDialogService)
  private readonly name = draftName()
  protected readonly signing = inject(SigningService)
  private readonly capTable = inject(CapTableService)
  private readonly params = inject(ActivatedRoute).snapshot.paramMap
  private readonly existing = this.drafts
    .byId()
    .get(this.params.get('id') ?? '')
  private readonly securityId = this.existing?.id ?? newEntityId()
  private readonly initial =
    this.existing?.fields ??
    emptyDraft(this.params.get('kind') as SecurityKind, this.defaultCurrency())

  protected readonly saved = this.existing
  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly hasDistinctOptionLabels = hasDistinctOptionLabels
  protected readonly kind = this.initial.kind
  protected readonly title = computed(() =>
    uncapitalized(draftKind(this.fields())),
  )
  protected readonly note = computed(() => isNoteDraft(this.fields()))
  protected readonly pending = signal<'saving' | 'issuing' | 'deleting' | null>(
    null,
  )
  protected readonly error = signal('')
  protected readonly issuanceTypes = Object.keys(ISSUANCE_TYPES)
  protected readonly issuanceType = label(ISSUANCE_TYPES)
  protected readonly compensationTypes = Object.keys(COMPENSATION_TYPES)
  protected readonly compensationType = label(COMPENSATION_TYPES)
  protected readonly timings = Object.keys(TIMINGS)
  protected readonly timing = label(TIMINGS)
  protected readonly convertibleTypes = Object.keys(CONVERTIBLE_TYPES)
  protected readonly convertibleType = label(CONVERTIBLE_TYPES)
  protected readonly dayCounts = Object.keys(DAY_COUNTS)
  protected readonly dayCount = label(DAY_COUNTS)
  protected readonly windowHelp = EXERCISE_WINDOW_HELP
  protected readonly stakeholderIds = computed(() => [
    ...this.capTable.stakeholders().keys(),
  ])
  protected readonly stakeholderName = (id: string) =>
    this.saved?.current === false
      ? id
      : (this.capTable.stakeholders().get(id)?.name.legal_name ?? id)
  protected readonly classIds = computed(() => [
    ...this.capTable.stockClasses().keys(),
  ])
  protected readonly className = (id: string) =>
    this.capTable.classNames().get(id) ?? id
  protected readonly planIds = computed(() => [
    '',
    ...this.capTable.stockPlans().keys(),
  ])
  protected readonly planName = (id: string) =>
    id ? (this.capTable.planNames().get(id) ?? id) : 'None'
  protected readonly termsIds = computed(() => [
    '',
    ...(this.capTable.package()?.vestingTerms ?? []).map(t => t.id),
  ])
  protected readonly termsName = (id: string) =>
    id
      ? (this.capTable.package()?.vestingTerms.find(t => t.id === id)?.name ??
        id)
      : 'Vested on issuance'

  protected readonly form = this.fb.group({
    stakeholder_id: [this.initial.stakeholder_id],
    custom_id: [this.initial.custom_id],
    date: [day(this.initial.date)],
    expiration_date: [day(this.initial.expiration_date)],
    currency: [this.initial.currency],
    quantity: [this.initial.quantity],
    price: [this.initial.price],
    stock_class_id: [this.initial.stock_class_id],
    stock_plan_id: [this.initial.stock_plan_id],
    vesting_terms_id: [this.initial.vesting_terms_id],
    vesting_start: [day(this.initial.vesting_start ?? '')],
    issuance_type: [this.initial.issuance_type],
    compensation_type: [this.initial.compensation_type],
    windows: windowsForm(this.fb, this.initial.windows),
    early_exercisable: [this.initial.early_exercisable ?? false],
    purchase_price: [this.initial.purchase_price],
    cap: [this.initial.cap],
    discount: [this.initial.discount],
    timing: [this.initial.timing],
    mfn: [this.initial.mfn],
    seniority: [this.initial.seniority],
    convertible_type: [this.initial.convertible_type ?? 'SAFE'],
    interest_rate: [this.initial.interest_rate ?? ''],
    day_count: [this.initial.day_count ?? DEFAULT_DAY_COUNT],
    maturity_date: [day(this.initial.maturity_date ?? '')],
    agreement_template: [this.initial.agreement_template ?? ''],
  })
  protected readonly fields = toSignal(
    this.form.valueChanges.pipe(
      startWith(null),
      map(() => {
        const {
          date,
          expiration_date,
          maturity_date,
          vesting_start,
          windows,
          ...fields
        } = this.form.getRawValue()
        return {
          ...fields,
          windows: filledWindows(windows),
          kind: this.kind,
          stakeholder_id: fields.stakeholder_id ?? '',
          date: date?.toJSON() ?? '',
          expiration_date: expiration_date?.toJSON() ?? '',
          maturity_date: maturity_date?.toJSON() ?? '',
          vesting_start: vesting_start?.toJSON() ?? '',
        }
      }),
    ),
    { requireSync: true },
  )
  private readonly optionDefaults = merge(
    this.form.controls.stock_plan_id.valueChanges,
    this.form.controls.compensation_type.valueChanges,
    this.form.controls.date.valueChanges,
  )
    .pipe(takeUntilDestroyed())
    .subscribe(() => {
      if (this.kind !== 'equity_compensation') return
      const {
        stock_plan_id,
        compensation_type,
        date,
        windows,
        expiration_date,
      } = this.form.controls
      const terms = isOptionType(compensation_type.value)
        ? recordedOptionTerms(this.capTable.optionTerms(), stock_plan_id.value)
        : undefined
      const savedPlan =
        this.saved && stock_plan_id.value === this.initial.stock_plan_id
      if (windows.pristine) {
        windows.setValue(
          windowRows(
            savedPlan
              ? this.initial.windows
              : (terms?.windows ?? defaultDraftWindows()),
          ),
          { emitEvent: false },
        )
      }
      if (expiration_date.pristine && !this.initial.expiration_date) {
        expiration_date.setValue(
          date.value && terms?.term
            ? day(optionExpiration(date.value.toJSON(), terms.term) ?? '')
            : null,
          { emitEvent: false },
        )
      }
    })
  protected readonly agreementValues = computed(() => {
    const pkg = this.capTable.package()
    const fields = this.fields()
    if (
      !pkg ||
      !fields.agreement_template ||
      Object.keys(this.problems()).length
    )
      return undefined
    try {
      const transactions = draftTransactions(pkg, this.securityId, fields)
      return agreementValues(
        withTransactions(pkg, transactions),
        transactions[0],
      )
    } catch {
      return undefined
    }
  })
  protected readonly planAgreementReady = signal(false)
  private readonly planAgreement = combineLatest([
    this.form.controls.stock_plan_id.valueChanges.pipe(
      startWith(this.initial.stock_plan_id),
    ),
    toObservable(this.signing.plans),
  ])
    .pipe(takeUntilDestroyed())
    .subscribe(([planId, plans]) => {
      const { agreement_template } = this.form.controls
      const usesDefault =
        !!planId &&
        (this.kind === 'stock' || this.kind === 'equity_compensation') &&
        !agreement_template.dirty &&
        !this.initial.agreement_template &&
        (!this.saved || planId !== this.initial.stock_plan_id)
      if (usesDefault && plans) {
        const id = plans[planId]?.[this.kind] ?? ''
        if (agreement_template.value !== id) agreement_template.setValue(id)
      }
      this.planAgreementReady.set(!usesDefault || plans !== undefined)
    })
  protected readonly suggestedId = computed(() => {
    const pkg = this.capTable.package()
    return pkg
      ? suggestedCustomId(
          pkg,
          this.kind,
          this.fields().stock_class_id,
          this.fields().convertible_type,
        )
      : ''
  })
  protected readonly option = computed(() =>
    isOptionType(this.fields().compensation_type),
  )
  protected readonly priceLabel = computed(() => draftPriceLabel(this.fields()))
  protected readonly problems = computed(() => {
    const pkg = this.capTable.package()
    return pkg ? draftFieldProblems(pkg, this.fields()) : {}
  })
  protected readonly hasVestingStart = computed(() => {
    const pkg = this.capTable.package()
    return !!pkg && draftStartConditions(pkg, this.fields()).length > 0
  })
  protected readonly validator = engineValidator
  private readonly board = this.saved?.board
  protected readonly waiting =
    this.board?.state === 'sending' || this.board?.state === 'pending'
  protected readonly consent = computed(() =>
    this.drafts.consents().find(({ id }) => id === this.board?.consentId),
  )
  /** The listed terms edited since the board was asked, while that would end its approval. */
  private readonly outgrown = computed(() => {
    const pkg = this.capTable.package()
    const { board } = this
    if (!pkg || !board || board.state === 'declined') return []
    const now = grantTerms(pkg, this.fields())
    return approvalCovers(board.terms, now, board.approvedOn)
      ? []
      : changedTerms(board.terms, now)
  })
  /** When the board approved the fields as they are, or null. */
  protected readonly approvedOn = computed(() =>
    this.board?.state === 'approved' && !this.outgrown().length
      ? this.board.approvedOn
      : null,
  )

  protected shownByField(message: string): boolean {
    const { windows, ...controls } = this.form.controls
    return Object.entries(this.problems()).some(
      ([field, problem]) =>
        (problem === message ||
          (isTerminationType(field) &&
            windowProblemText(field, problem) === message)) &&
        (
          controls[field as keyof typeof controls] ??
          windows.controls.find(row => row.controls.reason.value === field)
            ?.controls.period
        )?.touched,
    )
  }

  private defaultCurrency(): string {
    const price = this.capTable
      .package()
      ?.transactions.find(tx => 'share_price' in tx)
    return price && 'share_price' in price ? price.share_price.currency : 'USD'
  }

  private edit() {
    return {
      id: this.securityId,
      fields: this.fields(),
      revision: this.saved?.revision ?? null,
    }
  }

  protected save() {
    if (!this.planAgreementReady()) return
    return this.run('saving', async () => {
      const ends = !!this.outgrown().length
      if (
        ends &&
        !(await this.confirm(
          this.waiting ? 'Stop the consent?' : 'Clear the approval?',
          this.waiting
            ? `You changed the ${this.outgrown().join(', ')}, which the consent lists. Saving stops it. ${this.consentCost()}`
            : `You changed the ${this.outgrown().join(', ')}, approved as it was. Saving clears the approval of this draft.`,
          'Save anyway',
        ))
      )
        return
      await this.drafts.save(
        this.edit(),
        ends ? this.board?.consentId : undefined,
      )
      await this.router.navigate(['/drafts'])
    })
  }

  protected remove() {
    if (!this.saved) return
    const { id, revision } = this.saved
    return this.run('deleting', async () => {
      const waiting = this.waiting
      if (
        waiting &&
        !(await this.confirm(
          'Stop the consent?',
          `The consent lists this draft, so deleting it stops the consent. ${this.consentCost()}`,
          'Delete anyway',
        ))
      )
        return
      await this.drafts.remove(
        id,
        revision,
        waiting ? this.board?.consentId : undefined,
      )
      await this.router.navigate(['/drafts'])
    })
  }

  protected issue() {
    tuiMarkControlAsTouchedAndValidate(this.form)
    if (
      !this.planAgreementReady() ||
      this.form.invalid ||
      Object.keys(this.problems()).length
    )
      return
    return this.run('issuing', async () => {
      if (
        this.outgrown().length &&
        !(await this.confirm(
          'Issue without board approval?',
          `You changed the ${this.outgrown().join(', ')}, approved as it was. The approval doesn’t cover this.`,
          'Issue anyway',
        ))
      )
        return
      const issuance = await this.capTable.issueDraft(
        this.edit(),
        this.approvedOn(),
      )
      const asOf = this.capTable.asOf()
      await this.router.navigate(['/securities', issuance.security_id], {
        queryParams: issuance.date > asOf ? { asOf: issuance.date } : {},
      })
    })
  }

  private consentCost(): string {
    const consent = this.consent()
    const signed = consent?.signed ?? 0
    const byId = this.drafts.byId()
    const others = (consent?.drafts ?? [])
      .filter(id => id !== this.securityId)
      .flatMap(id => byId.get(id) ?? [])
      .map(({ fields }) => this.name(fields))
    return [
      signed &&
        `${signed} of ${consent?.signers.length} signers ${signed === 1 ? 'has' : 'have'} signed, and would have to sign again.`,
      others.length &&
        `It also covers ${others.join(', ')}, which would need approval again.`,
    ]
      .filter(Boolean)
      .join(' ')
  }

  /** Dialog content is HTML. */
  private confirm(label: string, content: string, yes: string) {
    return firstValueFrom(
      this.dialogs.open<boolean>(TUI_CONFIRM, {
        label,
        size: 's',
        data: {
          content: content.replaceAll('&', '&amp;').replaceAll('<', '&lt;'),
          yes,
          no: 'Cancel',
          appearance: ['primary-destructive', 'flat'],
        },
      }),
      { defaultValue: false },
    )
  }

  private async run(
    pending: NonNullable<ReturnType<typeof this.pending>>,
    action: () => Promise<unknown>,
  ) {
    if (this.pending()) return
    this.pending.set(pending)
    this.error.set('')
    try {
      await action()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.pending.set(null)
    }
  }
}
