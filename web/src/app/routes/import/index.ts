import {
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
  type WritableSignal,
} from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import {
  FormsModule,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
  type FormControl,
  type FormGroup,
} from '@angular/forms'
import { Router } from '@angular/router'
import type { StockPlanCancellationBehaviorType } from '@start-equity/engine'
import {
  CellError,
  importPulley,
  surveyPulley,
  type CellRef,
  type Correction,
  type PulleySurvey,
  type Schedule,
  type Workbook,
} from '@start-equity/engine/import/pulley'
import { TuiTable } from '@taiga-ui/addon-table'
import { TuiDay } from '@taiga-ui/cdk'
import {
  TuiButton,
  TuiError,
  TuiIcon,
  TuiInput,
  TuiNotification,
  TuiNotificationService,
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
  TuiTextarea,
} from '@taiga-ui/kit'
import { TuiCardLarge, TuiForm, TuiHeader } from '@taiga-ui/layout'
import { QuantityPipe } from '../../pipes/format'
import { CapTableService } from '../../services/cap-table.service'
import { decodeWorkbook } from './decode'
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

const WHOLE = /^\s*\d+\s*$/
const DECIMAL = /^\s*\d+(\.\d+)?\s*$/

type Export = 'capTable' | 'stakeholders'

type ScheduleGroup = FormGroup<{
  [K in keyof ScheduleValue]: FormControl<ScheduleValue[K]>
}>

@Component({
  template: `
    <header tuiHeader>
      <hgroup tuiTitle>
        <h1>Import from Pulley</h1>
        <p tuiSubtitle>
          Nothing is saved until every figure Pulley reports matches the ledger
          built from its history.
        </p>
      </hgroup>
    </header>

    <section tuiCardLarge="compact" appearance="floating">
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.file-spreadsheet" />
        <hgroup tuiTitle>
          <h2>Exports</h2>
          <p tuiSubtitle>
            Cap Table → Download → All time, and the Stakeholders export.
          </p>
        </hgroup>
      </header>
      <div class="files">
        @for (item of exports; track item.key) {
          @if (files[item.key](); as file) {
            <tui-file [file]="file" (remove)="pick(item.key, null)" />
          } @else {
            <label tuiInputFiles>
              <input
                tuiInputFiles
                accept=".xlsx"
                [ngModel]="null"
                (ngModelChange)="pick(item.key, $event)"
              />
              <ng-template>
                Drop the
                <b>{{ item.label }}</b>
                workbook here, or click to browse
              </ng-template>
            </label>
          }
        }
      </div>
      @if (survey().error; as error) {
        <div tuiNotification appearance="negative">{{ error }}</div>
      }
    </section>

    @if (survey().value; as s) {
      <form
        tuiCardLarge="compact"
        appearance="floating"
        tuiForm="m"
        [formGroup]="form"
      >
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.sliders-horizontal" />
          <hgroup tuiTitle>
            <h2>{{ s.legalName }}</h2>
            <p tuiSubtitle>As of {{ s.asOf }}. What the export leaves out:</p>
          </hgroup>
        </header>
        <fieldset>
          <legend>Company</legend>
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
        </fieldset>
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
        <div tuiHeader><h3 tuiTitle>Plans</h3></div>
        <ng-container formGroupName="stockPlans">
          @for (name of s.stockPlans; track name) {
            <fieldset>
              <legend>{{ name }}</legend>
              <tui-textfield tuiChevron [stringify]="behavior">
                <label tuiLabel>Shares repurchased or cancelled</label>
                <input tuiSelect [formControlName]="name" />
                <tui-data-list-wrapper *tuiDropdown [items]="behaviors" />
              </tui-textfield>
            </fieldset>
            <tui-error [formControlName]="name" />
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
        <div tuiHeader><h3 tuiTitle>Vesting schedules</h3></div>
        <ng-container formGroupName="schedules">
          @for (name of s.schedules; track name) {
            <fieldset [formGroupName]="name">
              <legend>{{ name }}</legend>
              <tui-textfield tuiChevron [stringify]="scheduleType">
                <label tuiLabel>Type</label>
                <input tuiSelect formControlName="type" />
                <tui-data-list-wrapper *tuiDropdown [items]="scheduleTypes" />
              </tui-textfield>
              @switch (form.controls.schedules.controls[name]?.value?.type) {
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
      </form>
    }

    @if (corrections().length) {
      <section tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.pencil-line" />
          <h2 tuiTitle>Corrections</h2>
        </header>
        <table tuiTable class="g-table">
          <tbody>
            @for (
              fix of corrections();
              track fix.sheet + fix.key + fix.column
            ) {
              <tr>
                <td tuiTd>{{ fix.sheet }} {{ fix.key }}, {{ fix.column }}</td>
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
      </section>
    }

    @if (result(); as r) {
      @if (r.error; as error) {
        <section tuiCardLarge="compact" appearance="floating">
          <div tuiNotification appearance="negative">{{ error.message }}</div>
          @if (error.cell; as cell) {
            <form class="fix" (submit.prevent)="correct(cell)">
              <tui-textfield>
                <label tuiLabel>Correct {{ cell.column }} to</label>
                <input tuiInput [(ngModel)]="fix" name="fix" />
              </tui-textfield>
              <button tuiButton [disabled]="!fix().trim()">Correct</button>
            </form>
          }
        </section>
      } @else if (r.value; as done) {
        <section tuiCardLarge="compact" appearance="floating">
          @if (failing().length) {
            <div tuiNotification appearance="negative">
              {{ failing().length }} of {{ done.checks.length }} figures Pulley
              reports do not match.
            </div>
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
                <h2>Dates moved</h2>
                <p tuiSubtitle>
                  Each certificate is dated with the transaction that produced
                  it.
                </p>
              </hgroup>
            </header>
            <ul>
              @for (line of done.adjustments; track line) {
                <li>{{ line }}</li>
              }
            </ul>
          }
          @if (failing().length) {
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
          }
          <footer>
            <button
              tuiButton
              type="button"
              [disabled]="failing().length > 0"
              [loading]="saving()"
              (click)="save()"
            >
              Import
            </button>
          </footer>
        </section>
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

    .fix {
      display: flex;
      gap: 1rem;
      align-items: center;
      margin-block-start: 1rem;

      tui-textfield {
        flex: 1;
      }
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
    TuiNotification,
    TuiSelect,
    TuiTable,
    TuiTextarea,
    TuiTextfield,
    TuiTitle,
  ],
})
export default class Import {
  private readonly fb = inject(NonNullableFormBuilder)
  private readonly capTable = inject(CapTableService)
  private readonly router = inject(Router)
  private readonly notifications = inject(TuiNotificationService)
  private readonly books = signal<Partial<Record<Export, Workbook>>>({})

  protected readonly exports = [
    { key: 'capTable', label: 'All time cap table' },
    { key: 'stakeholders', label: 'Stakeholders' },
  ] as const
  protected readonly files: Record<Export, WritableSignal<File | null>> = {
    capTable: signal(null),
    stakeholders: signal(null),
  }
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
    stockClasses: this.fb.record<
      FormGroup<{
        seniority: FormControl<string>
        votes_per_share: FormControl<string>
      }>
    >({}),
    stockPlans: this.fb.record<FormControl<string>>({}),
    schedules: this.fb.record<ScheduleGroup>({}),
  })

  protected readonly corrections = signal<Correction[]>([])
  protected readonly saving = signal(false)

  private readonly status = toSignal(this.form.statusChanges, {
    initialValue: this.form.status,
  })
  private readonly value = toSignal(this.form.valueChanges)

  protected readonly survey = computed(
    (): { value?: PulleySurvey; error?: string } => {
      const book = this.books().capTable
      if (!book) return {}
      try {
        return { value: surveyPulley(book) }
      } catch (error) {
        return { error: String((error as Error).message ?? error) }
      }
    },
  )

  protected readonly result = computed(() => {
    const { capTable, stakeholders } = this.books()
    this.value()
    if (!capTable || !stakeholders || this.status() !== 'VALID')
      return undefined
    const v = this.form.getRawValue()
    try {
      return {
        value: importPulley(capTable, stakeholders, {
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
      return {
        error: {
          message: String((error as Error).message ?? error),
          cell: error instanceof CellError ? error.cell : undefined,
        },
      }
    }
  })

  protected readonly failing = computed(
    () => this.result()?.value?.checks.filter(c => !c.ok) ?? [],
  )

  protected readonly fix = linkedSignal({
    source: () => this.result()?.error?.message,
    computation: () => '',
  })

  protected async pick(kind: Export, file: File | null): Promise<void> {
    this.files[kind].set(file)
    if (!file) {
      this.books.update(({ [kind]: _, ...rest }) => rest)
      return
    }
    try {
      const book = await decodeWorkbook(await file.arrayBuffer())
      this.books.update(books => ({ ...books, [kind]: book }))
      if (kind === 'capTable') this.describe(surveyPulley(book))
    } catch (error) {
      this.files[kind].set(null)
      this.notifications
        .open(String((error as Error).message ?? error), {
          label: `${file.name} could not be read`,
          appearance: 'negative',
        })
        .subscribe()
    }
  }

  protected correct(cell: CellRef): void {
    const value = this.fix().trim()
    this.corrections.update(list => [
      ...list.filter(c => !same(c, cell)),
      { ...cell, value },
    ])
  }

  protected unfix(fix: Correction): void {
    this.corrections.update(list => list.filter(c => c !== fix))
  }

  protected async save(): Promise<void> {
    const done = this.result()?.value
    if (!done || this.failing().length) return
    this.saving.set(true)
    try {
      await this.capTable.replace(
        done.package,
        `Imported from Pulley's export as of ${done.asOf}`,
      )
      await this.router.navigate(['/cap-table'], {
        queryParams: { asOf: done.asOf },
      })
    } catch (error) {
      this.notifications
        .open(String((error as Error).message ?? error), {
          label: 'The import was not saved',
          appearance: 'negative',
        })
        .subscribe()
    } finally {
      this.saving.set(false)
    }
  }

  /** One control per name the workbook needs described, keeping what is already filled in. */
  private describe({
    stockClasses,
    stockPlans,
    schedules,
  }: PulleySurvey): void {
    const { controls } = this.form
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
      )
    }
    for (const name of stockPlans) {
      if (controls.stockPlans.contains(name)) continue
      controls.stockPlans.addControl(
        name,
        this.fb.control('', Validators.required),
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
      )
    }
  }
}

const same = (a: CellRef, b: CellRef) =>
  a.sheet === b.sheet && a.key === b.key && a.column === b.column
