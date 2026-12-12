import {
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import {
  FormsModule,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
  type AbstractControl,
  type FormControl,
  type FormGroup,
  type FormRecord,
} from '@angular/forms'
import { Router } from '@angular/router'
import {
  acceptAtIssuance,
  unaccepted,
  type StockPlanCancellationBehaviorType,
} from '@start-equity/engine'
import {
  CellError,
  importPulley,
  surveyPulley,
  type CellInput,
  type CellRef,
  type Correction,
  type PulleySurvey,
  type Schedule,
} from '@start-equity/engine/import/pulley'
import { TuiTable } from '@taiga-ui/addon-table'
import { TuiDay, tuiMarkControlAsTouchedAndValidate } from '@taiga-ui/cdk'
import {
  TuiButton,
  TuiCheckbox,
  TuiDialogService,
  TuiError,
  TuiIcon,
  TuiInput,
  TuiLabel,
  TuiLoader,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
  tuiValidationErrorsProvider,
} from '@taiga-ui/core'
import {
  TUI_CONFIRM,
  TuiButtonLoading,
  TuiChevron,
  TuiDataListWrapper,
  TuiFiles,
  TuiInputDate,
  TuiSelect,
  TuiStepper,
  TuiTextarea,
} from '@taiga-ui/kit'
import { TuiCardLarge, TuiForm, TuiHeader } from '@taiga-ui/layout'
import { filter } from 'rxjs'
import { QuantityPipe } from '../../pipes/format'
import { ImportService } from '../../services/import.service'
import { decodeWorkbook } from './decode'
import type { Export, ImportAnswers, ImportDraft } from './draft'
import {
  SCHEDULE_LABELS,
  SCHEDULE_TYPES,
  scheduleErrors,
  toSchedule,
  type ScheduleValue,
} from './settings'

const BEHAVIORS: Record<StockPlanCancellationBehaviorType, string> = {
  RETURN_TO_POOL: 'Return to the pool',
  RETIRE: 'Are retired',
  HOLD_AS_CAPITAL_STOCK: 'Are held as capital stock',
  DEFINED_PER_PLAN_SECURITY: 'Defined per security',
}

const STEPS = [
  'Exports',
  'Company',
  'Securities',
  'Vesting',
  'Corrections',
  'Review',
] as const

const WHOLE = /^\s*\d+\s*$/
const DECIMAL = /^\s*\d+(\.\d+)?\s*$/

type ScheduleGroup = FormGroup<{
  [K in keyof ScheduleValue]: FormControl<ScheduleValue[K]>
}>

type StepState = 'normal' | 'pass' | 'error'

@Component({
  host: { '[attr.inert]': 'service.ending() || null' },
  template: `
    @if (!restored()) {
      @if (loadError(); as error) {
        <div tuiNotification appearance="negative">{{ error }}</div>
        <button tuiButton type="button" (click)="restore()">Retry</button>
      } @else {
        <tui-loader size="l" />
      }
    } @else {
      <header tuiHeader>
        <hgroup tuiTitle>
          <h1>Import from Pulley</h1>
          <p tuiSubtitle>
            @switch (service.saved()) {
              @case ('saving') {
                Saving…
              }
              @case ('failed') {
                Not saved. Your next change tries again.
              }
              @case ('conflict') {
                The saved import has changed. Reload to get the latest draft.
                Unsaved edits in this tab will be lost.
              }
              @default {
                Your progress is saved as you go. The cap table changes only
                when you import.
              }
            }
          </p>
        </hgroup>
        @if (service.draft()) {
          <div tuiAccessories>
            <button
              tuiButton
              appearance="flat-destructive"
              size="s"
              type="button"
              [disabled]="blocked()"
              (click)="discard()"
            >
              Discard import
            </button>
          </div>
        }
      </header>

      @if (actionError(); as error) {
        <div tuiNotification appearance="negative">{{ error }}</div>
      }
      <tui-stepper
        [activeItemIndex]="step()"
        (activeItemIndexChange)="go($event)"
      >
        @for (name of steps; track name) {
          <button tuiStep type="button" [stepState]="states()[$index]!">
            {{ name }}
          </button>
        }
      </tui-stepper>

      @switch (step()) {
        @case (0) {
          <section tuiCardLarge="compact" appearance="floating">
            <header tuiHeader="body-l">
              <tui-icon icon="@tui.file-spreadsheet" />
              <hgroup tuiTitle>
                <h2>Exports</h2>
                <p tuiSubtitle>
                  From Pulley: Cap Table → Download → All time, and the
                  Stakeholders export.
                </p>
              </hgroup>
            </header>
            <div class="files">
              @for (item of exports; track item.key) {
                @if (service.draft()?.files?.[item.key]; as file) {
                  <tui-file [file]="file" (remove)="pick(item.key, null)" />
                } @else {
                  <label tuiInputFiles>
                    <input
                      tuiInputFiles
                      accept=".xlsx"
                      [disabled]="reading().has(item.key)"
                      [ngModel]="null"
                      (ngModelChange)="pick(item.key, $event)"
                    />
                    <ng-template>
                      @if (reading().has(item.key)) {
                        Reading {{ item.label }}…
                      } @else {
                        Drop the
                        <b>{{ item.label }}</b>
                        workbook here, or click to browse
                      }
                    </ng-template>
                  </label>
                }
              }
            </div>
            @if (!requirements()[0] && attempted().has(0)) {
              <div tuiNotification appearance="negative">
                Add both exports before continuing.
              </div>
            }
            @if (survey().error; as error) {
              <div tuiNotification appearance="negative">{{ error }}</div>
            } @else if (survey().value; as s) {
              <p>{{ s.legalName }}, as of {{ s.asOf }}.</p>
            }
            <footer>
              <button tuiButton type="button" (click)="next()">Next</button>
            </footer>
          </section>
        }
        @case (1) {
          <form
            tuiCardLarge="compact"
            appearance="floating"
            tuiForm="m"
            [formGroup]="form"
            (submit.prevent)="next()"
          >
            <header tuiHeader="body-l">
              <tui-icon icon="@tui.building-2" />
              <hgroup tuiTitle>
                <h2>Company</h2>
                <p tuiSubtitle>What the export leaves out about the company.</p>
              </hgroup>
            </header>
            <tui-textfield>
              <label tuiLabel>Formation date</label>
              <input tuiInputDate formControlName="formation_date" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
            <tui-error formControlName="formation_date" />
            <tui-textfield>
              <label tuiLabel>Country of formation</label>
              <input tuiInput formControlName="country_of_formation" />
            </tui-textfield>
            <tui-error formControlName="country_of_formation" />
            <tui-textfield>
              <label tuiLabel>State or province</label>
              <input
                tuiInput
                formControlName="country_subdivision_of_formation"
              />
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel>Currency</label>
              <input tuiInput formControlName="currency" />
            </tui-textfield>
            <tui-error formControlName="currency" />
            <footer>
              <button tuiButton appearance="flat" type="button" (click)="go(0)">
                Back
              </button>
              <button tuiButton>Next</button>
            </footer>
          </form>
        }
        @case (2) {
          <form
            tuiCardLarge="compact"
            appearance="floating"
            tuiForm="m"
            [formGroup]="form"
            (submit.prevent)="next()"
          >
            <header tuiHeader="body-l">
              <tui-icon icon="@tui.layers" />
              <hgroup tuiTitle>
                <h2>Securities</h2>
                <p tuiSubtitle>
                  How each class ranks and votes, and what each plan does with
                  shares it gets back.
                </p>
              </hgroup>
            </header>
            @if (survey().value; as s) {
              <div tuiHeader><h3 tuiTitle>Share classes</h3></div>
              <ng-container formGroupName="stockClasses">
                @for (name of s.stockClasses; track name) {
                  <fieldset [formGroupName]="name">
                    <legend>{{ name }}</legend>
                    <tui-textfield>
                      <label tuiLabel>Seniority</label>
                      <input tuiInput formControlName="seniority" />
                    </tui-textfield>
                    <tui-textfield>
                      <label tuiLabel>Votes per share</label>
                      <input tuiInput formControlName="votes_per_share" />
                    </tui-textfield>
                  </fieldset>
                  <tui-error [formGroupName]="name" />
                }
              </ng-container>
              <fieldset>
                <legend>SAFEs and notes</legend>
                <tui-textfield>
                  <label tuiLabel>Seniority</label>
                  <input tuiInput formControlName="convertibleSeniority" />
                </tui-textfield>
              </fieldset>
              <tui-error formControlName="convertibleSeniority" />
              <div tuiHeader><h3 tuiTitle>Plans</h3></div>
              <ng-container formGroupName="stockPlans">
                @for (name of s.stockPlans; track name) {
                  <fieldset>
                    <legend>{{ name }}</legend>
                    <tui-textfield
                      tuiChevron
                      [tuiTextfieldCleaner]="false"
                      [stringify]="behavior"
                    >
                      <label tuiLabel>Shares repurchased or cancelled</label>
                      <input tuiSelect [formControlName]="name" />
                      <tui-data-list-wrapper *tuiDropdown [items]="behaviors" />
                    </tui-textfield>
                  </fieldset>
                  <tui-error [formControlName]="name" />
                }
              </ng-container>
            } @else {
              <div tuiNotification>Add the cap table export first.</div>
            }
            <footer>
              <button tuiButton appearance="flat" type="button" (click)="go(1)">
                Back
              </button>
              <button tuiButton>Next</button>
            </footer>
          </form>
        }
        @case (3) {
          <form
            tuiCardLarge="compact"
            appearance="floating"
            tuiForm="m"
            [formGroup]="form"
            (submit.prevent)="next()"
          >
            <header tuiHeader="body-l">
              <tui-icon icon="@tui.calendar-range" />
              <hgroup tuiTitle>
                <h2>Vesting</h2>
                <p tuiSubtitle>
                  Pulley exports each schedule by name only. Describe each one.
                </p>
              </hgroup>
            </header>
            @if (survey().value; as s) {
              <ng-container formGroupName="schedules">
                @for (name of s.schedules; track name) {
                  <fieldset [formGroupName]="name">
                    <legend>{{ name }}</legend>
                    <tui-textfield
                      tuiChevron
                      [tuiTextfieldCleaner]="false"
                      [stringify]="scheduleType"
                    >
                      <label tuiLabel>Type</label>
                      <input tuiSelect formControlName="type" />
                      <tui-data-list-wrapper
                        *tuiDropdown
                        [items]="scheduleTypes"
                      />
                    </tui-textfield>
                    @switch (
                      form.controls.schedules.controls[name]?.value?.type
                    ) {
                      @case ('monthly') {
                        <tui-textfield>
                          <label tuiLabel>Vested at the start</label>
                          <input
                            tuiInput
                            placeholder="3/20"
                            formControlName="upfront"
                          />
                        </tui-textfield>
                        <tui-textfield>
                          <label tuiLabel>Cliff (months)</label>
                          <input tuiInput formControlName="cliff_months" />
                        </tui-textfield>
                        <tui-textfield>
                          <label tuiLabel>Vested at the cliff</label>
                          <input
                            tuiInput
                            placeholder="1/4"
                            formControlName="cliff_portion"
                          />
                        </tui-textfield>
                        <tui-textfield>
                          <label tuiLabel>Then monthly for (months)</label>
                          <input tuiInput formControlName="months" />
                        </tui-textfield>
                      }
                      @case ('dated') {
                        <tui-textfield>
                          <label tuiLabel>One date and amount per line</label>
                          <textarea
                            tuiTextarea
                            placeholder="2022-06-01 1000"
                            formControlName="vestings"
                          ></textarea>
                        </tui-textfield>
                      }
                    }
                  </fieldset>
                  <tui-error [formGroupName]="name" />
                }
              </ng-container>
            } @else {
              <div tuiNotification>Add the cap table export first.</div>
            }
            <footer>
              <button tuiButton appearance="flat" type="button" (click)="go(2)">
                Back
              </button>
              <button tuiButton>Next</button>
            </footer>
          </form>
        }
        @case (4) {
          <section tuiCardLarge="compact" appearance="floating">
            <header tuiHeader="body-l">
              <tui-icon icon="@tui.pencil-line" />
              <hgroup tuiTitle>
                <h2>Corrections</h2>
                <p tuiSubtitle>
                  Cells in the export the import cannot use, one at a time.
                </p>
              </hgroup>
            </header>
            @if (result(); as r) {
              @if (r.error; as error) {
                <div tuiNotification appearance="negative">
                  {{ error.message }}
                </div>
                @if (error.cell; as cell) {
                  <form tuiForm="m" (submit.prevent)="correct(cell)">
                    @let input = error.input;
                    @switch (input.type) {
                      @case ('choice') {
                        <tui-textfield tuiChevron [tuiTextfieldCleaner]="false">
                          <label tuiLabel>Correct {{ cell.column }} to</label>
                          <input tuiSelect name="fix" [(ngModel)]="fix" />
                          <tui-data-list-wrapper
                            *tuiDropdown
                            [items]="input.options"
                          />
                        </tui-textfield>
                      }
                      @case ('date') {
                        <tui-textfield>
                          <label tuiLabel>Correct {{ cell.column }} to</label>
                          <input tuiInputDate name="fix" [(ngModel)]="fix" />
                          <tui-calendar *tuiDropdown />
                        </tui-textfield>
                      }
                      @default {
                        <tui-textfield>
                          <label tuiLabel>Correct {{ cell.column }} to</label>
                          <input tuiInput name="fix" [(ngModel)]="fix" />
                        </tui-textfield>
                      }
                    }
                    <footer>
                      <button tuiButton [disabled]="!correction()">
                        Correct
                      </button>
                    </footer>
                  </form>
                }
              } @else {
                <div tuiNotification appearance="positive">
                  Every cell the import reads is usable.
                </div>
              }
            } @else {
              <div tuiNotification>
                Answer the earlier steps first: {{ unanswered() }}.
              </div>
            }
            @if (corrections().length) {
              <div tuiHeader><h3 tuiTitle>Made so far</h3></div>
              <table tuiTable class="g-table">
                <tbody>
                  @for (
                    fix of corrections();
                    track fix.sheet + fix.key + fix.column
                  ) {
                    <tr>
                      <td tuiTd>
                        {{ fix.sheet }} {{ fix.key }}, {{ fix.column }}
                      </td>
                      <td tuiTd>{{ fix.value }}</td>
                      <td tuiTd class="g-num">
                        <button
                          tuiIconButton
                          appearance="flat-grayscale"
                          size="s"
                          type="button"
                          iconStart="@tui.x"
                          (click)="unfix(fix)"
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            }
            <footer>
              <button tuiButton appearance="flat" type="button" (click)="go(3)">
                Back
              </button>
              <button tuiButton type="button" (click)="next()">Next</button>
            </footer>
          </section>
        }
        @case (5) {
          <section tuiCardLarge="compact" appearance="floating">
            <header tuiHeader="body-l">
              <tui-icon icon="@tui.list-checks" />
              <hgroup tuiTitle>
                <h2>Review</h2>
                <p tuiSubtitle>
                  Every figure Pulley reports must match the ledger built from
                  its history.
                </p>
              </hgroup>
            </header>
            @if (result()?.value; as done) {
              @if (failing().length) {
                <div tuiNotification appearance="negative">
                  {{ failing().length }} of {{ done.checks.length }} figures
                  Pulley reports do not match.
                </div>
                <table tuiTable class="g-table">
                  <thead>
                    <tr>
                      <th tuiTh>Figure</th>
                      <th tuiTh class="g-num">Pulley</th>
                      <th tuiTh class="g-num">Ledger</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (check of failing(); track check.label) {
                      <tr>
                        <td tuiTd>{{ check.label }}</td>
                        <td tuiTd class="g-num" data-label="Pulley">
                          {{ check.pulley | quantity }}
                        </td>
                        <td tuiTd class="g-num" data-label="Ledger">
                          {{ check.ours | quantity }}
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              } @else {
                <div tuiNotification appearance="positive">
                  All {{ done.checks.length }} figures Pulley reports match:
                  {{ done.package.stakeholders.length }} stakeholders,
                  {{ done.package.transactions.length }} transactions.
                </div>
              }
              @if (done.adjustments.length) {
                <header tuiHeader="body-l">
                  <tui-icon icon="@tui.calendar-clock" />
                  <hgroup tuiTitle>
                    <h3>Dates moved</h3>
                    <p tuiSubtitle>
                      Each certificate is dated with the transaction that
                      produced it.
                    </p>
                  </hgroup>
                </header>
                <ul>
                  @for (line of done.adjustments; track line) {
                    <li>{{ line }}</li>
                  }
                </ul>
              }
            } @else if (result()?.error) {
              <div tuiNotification appearance="negative">
                Make the corrections the import asks for first.
              </div>
            } @else {
              <div tuiNotification>
                Answer the earlier steps first: {{ unanswered() }}.
              </div>
            }
            @if (unaccepted()) {
              <label tuiLabel>
                <input
                  type="checkbox"
                  tuiCheckbox
                  [formControl]="form.controls.acceptAtIssuance"
                />
                Record all {{ unaccepted() }} securities as accepted on their
                issue dates. Pulley's export doesn't say which ones were
                accepted; a holder can't accept with a past date later.
              </label>
            }
            <footer>
              <button tuiButton appearance="flat" type="button" (click)="go(4)">
                Back
              </button>
              <button
                tuiButton
                type="button"
                [disabled]="!importable() || blocked()"
                [loading]="saving()"
                (click)="save()"
              >
                Import
              </button>
            </footer>
          </section>
        }
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }

    fieldset {
      align-items: start;
    }

    .files {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
      gap: 1rem;
    }
  `,
  providers: [
    tuiValidationErrorsProvider({
      required: 'Required',
      pattern: 'Not a valid value',
      months: 'Give the number of monthly installments',
      cliff:
        'Give the cliff in whole months, with the portion that vests at it',
      fraction: 'Write portions as fractions, such as 1/4',
      vestings: 'Write one date and amount per line, such as 2022-06-01 1000',
    }),
  ],
  imports: [
    FormsModule,
    QuantityPipe,
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiCheckbox,
    TuiLabel,
    TuiCardLarge,
    TuiChevron,
    TuiDataListWrapper,
    TuiError,
    TuiFiles,
    TuiForm,
    TuiHeader,
    TuiIcon,
    TuiInput,
    TuiInputDate,
    TuiLoader,
    TuiNotification,
    TuiSelect,
    TuiStepper,
    TuiTable,
    TuiTextarea,
    TuiTextfield,
    TuiTitle,
  ],
})
export default class Import {
  private readonly fb = inject(NonNullableFormBuilder)
  private readonly router = inject(Router)
  private readonly dialogs = inject(TuiDialogService)
  private readonly destroy = inject(DestroyRef)
  protected readonly service = inject(ImportService)

  protected readonly steps = STEPS
  protected readonly exports = [
    { key: 'capTable', label: 'All time cap table' },
    { key: 'stakeholders', label: 'Stakeholders' },
  ] as const
  protected readonly behaviors = Object.keys(BEHAVIORS)
  protected readonly behavior = (value: string) =>
    BEHAVIORS[value as StockPlanCancellationBehaviorType] ?? ''
  protected readonly scheduleTypes = SCHEDULE_TYPES
  protected readonly scheduleType = (value: string) =>
    SCHEDULE_LABELS[value as Schedule['type']] ?? ''

  protected readonly form = this.fb.group({
    formation_date: [null as TuiDay | null, Validators.required],
    country_of_formation: [
      'US',
      [Validators.required, Validators.pattern(/^[A-Z]{2}$/)],
    ],
    country_subdivision_of_formation: [''],
    currency: ['USD', [Validators.required, Validators.pattern(/^[A-Z]{3}$/)]],
    convertibleSeniority: [
      '1',
      [Validators.required, Validators.pattern(WHOLE)],
    ],
    acceptAtIssuance: [true],
    stockClasses: this.fb.record<
      FormGroup<{
        seniority: FormControl<string>
        votes_per_share: FormControl<string>
      }>
    >({}),
    stockPlans: this.fb.record<FormControl<string>>({}),
    schedules: this.fb.record<ScheduleGroup>({}),
  })

  private readonly status = toSignal(this.form.statusChanges, {
    initialValue: this.form.status,
  })
  private readonly value = toSignal(this.form.valueChanges)
  private readonly stepControls: AbstractControl[][] = [
    [],
    [
      this.form.controls.formation_date,
      this.form.controls.country_of_formation,
      this.form.controls.country_subdivision_of_formation,
      this.form.controls.currency,
    ],
    [
      this.form.controls.stockClasses,
      this.form.controls.stockPlans,
      this.form.controls.convertibleSeniority,
    ],
    [this.form.controls.schedules],
  ]
  protected readonly restored = signal(false)
  protected readonly loadError = signal('')
  protected readonly actionError = signal('')
  protected readonly attempted = signal<ReadonlySet<number>>(new Set())
  protected readonly reading = signal<ReadonlySet<Export>>(new Set())
  protected readonly blocked = computed(
    () => !!this.reading().size || this.service.saved() === 'conflict',
  )

  protected readonly step = computed(() => this.service.draft()?.step ?? 0)
  protected readonly corrections = computed(
    () => this.service.draft()?.corrections ?? [],
  )
  private readonly books = computed(() => this.service.draft()?.files ?? {})

  protected readonly survey = computed(
    (): { value?: PulleySurvey; error?: string } => {
      const book = this.books().capTable?.book
      if (!book) return {}
      try {
        return { value: surveyPulley(book) }
      } catch (error) {
        return { error: message(error) }
      }
    },
  )

  protected readonly requirements = computed(() => {
    this.restored()
    this.status()
    this.value()
    const valid = (step: number) => this.stepControls[step]!.every(c => c.valid)
    const surveyed = !!this.survey().value
    return [
      surveyed && !!this.books().stakeholders,
      valid(1),
      surveyed && valid(2),
      surveyed && valid(3),
    ]
  })

  protected readonly unanswered = computed(() =>
    this.requirements()
      .flatMap((done, index) => (done ? [] : [STEPS[index]]))
      .join(', '),
  )

  protected readonly result = computed(() => {
    // Valid edits also invalidate the reviewed package.
    this.value()
    const { capTable, stakeholders } = this.books()
    if (!capTable || !stakeholders || this.unanswered()) return undefined
    const v = this.form.getRawValue()
    try {
      return {
        value: importPulley(capTable.book, stakeholders.book, {
          currency: v.currency.trim(),
          issuer: {
            formation_date: v.formation_date!.toJSON(),
            country_of_formation: v.country_of_formation,
            ...(v.country_subdivision_of_formation.trim() && {
              country_subdivision_of_formation:
                v.country_subdivision_of_formation.trim(),
            }),
          },
          stockClasses: Object.fromEntries(
            Object.entries(v.stockClasses).map(([name, c]) => [
              name,
              {
                seniority: c.seniority.trim(),
                votes_per_share: c.votes_per_share.trim(),
              },
            ]),
          ),
          stockPlans: Object.fromEntries(
            Object.entries(v.stockPlans).map(([name, behavior]) => [
              name,
              {
                default_cancellation_behavior:
                  behavior as StockPlanCancellationBehaviorType,
              },
            ]),
          ),
          schedules: Object.fromEntries(
            Object.entries(v.schedules).map(([name, s]) => [
              name,
              toSchedule(s),
            ]),
          ),
          convertibleSeniority: Number(v.convertibleSeniority),
          corrections: this.corrections(),
        }),
      }
    } catch (error) {
      const input: CellInput =
        error instanceof CellError ? error.input : { type: 'text' }
      return {
        error: {
          message: message(error),
          cell: error instanceof CellError ? error.cell : undefined,
          input,
        },
      }
    }
  })

  protected readonly failing = computed(
    () => this.result()?.value?.checks.filter(c => !c.ok) ?? [],
  )

  protected readonly importable = computed(() =>
    this.failing().length ? undefined : this.result()?.value,
  )
  protected readonly unaccepted = computed(() => {
    const pkg = this.importable()?.package
    return pkg ? unaccepted(pkg).length : 0
  })

  protected readonly states = computed((): StepState[] => {
    const result = this.result()
    const attempted = this.attempted()
    const state = (done: boolean, error: boolean): StepState =>
      done ? 'pass' : error ? 'error' : 'normal'
    return [
      ...this.requirements().map((done, i) => state(done, attempted.has(i))),
      state(!!result?.value, !!result?.error || attempted.has(4)),
      state(!!this.importable(), !!this.failing().length),
    ]
  })

  protected readonly fix = linkedSignal<string, string | TuiDay | null>({
    source: () => this.result()?.error?.message ?? '',
    computation: () => null,
  })

  protected readonly correction = computed(() => {
    const fix = this.fix()
    return fix instanceof TuiDay ? fix.toJSON() : (fix ?? '').trim()
  })

  protected readonly saving = signal(false)

  constructor() {
    void this.restore()
    effect(() => {
      if (!this.value()) return
      untracked(() => this.service.update({ answers: this.answers() }))
    })
  }

  protected go(step: number): void {
    if (step !== this.step()) this.service.update({ step })
  }

  protected next(): void {
    const step = this.step()
    this.stepControls[step]?.forEach(c => tuiMarkControlAsTouchedAndValidate(c))
    if (this.states()[step] === 'pass') this.go(step + 1)
    else this.attempted.update(steps => new Set([...steps, step]))
  }

  protected async pick(kind: Export, file: File | null): Promise<void> {
    if (this.reading().has(kind)) return
    this.actionError.set('')
    if (!file) {
      this.setExport(kind, undefined)
      return
    }
    this.reading.update(files => new Set([...files, kind]))
    try {
      const book = await decodeWorkbook(await file.arrayBuffer())
      if (this.destroy.destroyed) return
      if (kind === 'capTable') this.describe(surveyPulley(book))
      this.setExport(kind, { name: file.name, book })
    } catch (error) {
      this.actionError.set(`${file.name} could not be read: ${message(error)}`)
    } finally {
      this.reading.update(files => new Set([...files].filter(f => f !== kind)))
    }
  }

  private setExport(kind: Export, file: ImportDraft['files'][Export]): void {
    const { [kind]: previous, ...rest } = this.books()
    const files: ImportDraft['files'] = file ? { ...rest, [kind]: file } : rest
    this.service.update({
      files,
      answers: this.answers(),
      corrections: previous ? [] : this.corrections(),
    })
  }

  protected correct(cell: CellRef): void {
    this.service.update({
      corrections: [
        ...this.corrections().filter(c => !same(c, cell)),
        { ...cell, value: this.correction() },
      ],
    })
  }

  protected unfix(fix: Correction): void {
    this.service.update({
      corrections: this.corrections().filter(c => c !== fix),
    })
  }

  protected discard(): void {
    this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: 'Discard this import?',
        size: 's',
        data: {
          content:
            'The uploaded exports, your answers and your corrections are deleted. The cap table stays as it is.',
          yes: 'Discard',
          no: 'Keep',
          appearance: ['primary-destructive', 'flat'],
        },
      })
      .pipe(filter(Boolean))
      .subscribe(async () => {
        if (this.destroy.destroyed || this.blocked()) return
        this.actionError.set('')
        try {
          if (await this.service.discard())
            await this.router.navigate(['/cap-table'])
        } catch (error) {
          this.actionError.set(
            `The import was not discarded: ${message(error)}`,
          )
        }
      })
  }

  protected async save(): Promise<void> {
    const done = this.importable()
    if (!done || this.blocked()) return
    this.actionError.set('')
    this.saving.set(true)
    try {
      const finished = await this.service.finish(
        this.form.controls.acceptAtIssuance.value
          ? acceptAtIssuance(done.package)
          : done.package,
        `Imported from Pulley's export as of ${done.asOf}`,
      )
      if (finished)
        await this.router.navigate(['/cap-table'], {
          queryParams: { asOf: done.asOf },
        })
    } catch (error) {
      this.actionError.set(`The import was not saved: ${message(error)}`)
    } finally {
      this.saving.set(false)
    }
  }

  private answers(): ImportAnswers {
    const { formation_date, ...rest } = this.form.getRawValue()
    return { ...rest, formation_date: formation_date?.toJSON() ?? null }
  }

  protected async restore(): Promise<void> {
    this.loadError.set('')
    try {
      await this.service.load()
      if (this.destroy.destroyed) return
      const draft = this.service.draft()
      const book = draft?.files.capTable?.book
      const answers = draft?.answers
      if (book) this.describe(surveyPulley(book))
      else if (answers)
        this.describe({
          stockClasses: Object.keys(answers.stockClasses),
          stockPlans: Object.keys(answers.stockPlans),
          schedules: Object.keys(answers.schedules),
        })
      if (answers) {
        const { formation_date, ...rest } = answers
        this.form.patchValue(
          {
            ...rest,
            formation_date: formation_date
              ? TuiDay.jsonParse(formation_date)
              : null,
          },
          { emitEvent: false },
        )
      }
      this.restored.set(true)
    } catch (error) {
      this.loadError.set(
        `The import draft could not be loaded: ${message(error)}`,
      )
    }
  }

  private describe({
    stockClasses,
    stockPlans,
    schedules,
  }: Pick<PulleySurvey, 'stockClasses' | 'stockPlans' | 'schedules'>): void {
    const { controls } = this.form
    const quiet = { emitEvent: false }
    prune(controls.stockClasses, stockClasses)
    prune(controls.stockPlans, stockPlans)
    prune(controls.schedules, schedules)
    for (const name of stockClasses) {
      if (controls.stockClasses.contains(name)) continue
      controls.stockClasses.addControl(
        name,
        this.fb.group({
          seniority: ['', [Validators.required, Validators.pattern(WHOLE)]],
          votes_per_share: [
            '1',
            [Validators.required, Validators.pattern(DECIMAL)],
          ],
        }),
        quiet,
      )
    }
    for (const name of stockPlans) {
      if (controls.stockPlans.contains(name)) continue
      controls.stockPlans.addControl(
        name,
        this.fb.control('', Validators.required),
        quiet,
      )
    }
    for (const name of schedules) {
      if (controls.schedules.contains(name)) continue
      controls.schedules.addControl(
        name,
        this.fb.group(
          {
            type: this.fb.control<ScheduleValue['type']>(
              '',
              Validators.required,
            ),
            months: [''],
            upfront: [''],
            cliff_months: [''],
            cliff_portion: [''],
            vestings: [''],
          },
          { validators: scheduleErrors },
        ),
        quiet,
      )
    }
  }
}

/** Drops the controls for names a replacement workbook no longer has. */
const prune = <T extends AbstractControl>(
  record: FormRecord<T>,
  names: readonly string[],
) => {
  for (const name of Object.keys(record.controls)) {
    if (!names.includes(name)) record.removeControl(name, { emitEvent: false })
  }
}

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

const same = (a: CellRef, b: CellRef) =>
  a.sheet === b.sheet && a.key === b.key && a.column === b.column
