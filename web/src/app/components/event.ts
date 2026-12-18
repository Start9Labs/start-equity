import { Component, computed, inject, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import {
  classAuthorization,
  classConversionRatio,
  classSplit,
  EVENT_NUMBERS,
  issuerAuthorization,
  MAX_DOCUMENT_BYTES,
  poolAdjustment,
  poolReturn,
  retiredShares,
  snapshot,
  type EventKind,
  type Transaction,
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
} from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { map, startWith } from 'rxjs'
import { formatQuantity } from '../pipes/format'
import { CapTableService } from '../services/cap-table.service'
import { newEntityId } from '../services/entity-id'
import { hasDistinctOptionLabels } from './select-labels'
import { engineValidator, required } from './validators'

export interface EventData {
  kind: EventKind
  /** The stock class, for `reserved` and `return` the plan, and for `issuer` the issuer. */
  id: string
  name: string
  /** The figure the event replaces, as of the date on screen. */
  current?: string
}

const TITLES: Record<EventKind, string> = {
  split: 'Split',
  ratio: 'Change the conversion ratio of',
  authorized: 'Change the authorized shares of',
  issuer: 'Change the authorized shares of',
  reserved: 'Change the reserve of',
  return: 'Return retired shares to',
}

const EXPLANATIONS: Record<EventKind, string> = {
  split:
    'A 2-for-1 split is 2 shares after for every 1 before, across the class and the plans that issue it. A split comes after every transaction in the class.',
  ratio:
    'How many shares of the class it converts into a share becomes, from this date.',
  authorized:
    'The most shares of the class the company may issue, from this date.',
  issuer:
    'The most shares the company may issue across all its classes, from this date, as its charter states.',
  reserved:
    "The plan's whole reserve from this date, including what it has already granted or issued.",
  return:
    'Shares a cancellation or repurchase took out of the plan go back into its pool.',
}

@Component({
  template: `
    <header tuiHeader>
      <h2 tuiTitle [id]="context.id">
        {{ titles[data.kind] }} {{ data.name }}
      </h2>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="submit()">
      <p>{{ explanations[data.kind] }}</p>
      <tui-textfield>
        <label tuiLabel>Date</label>
        <input tuiInputDate formControlName="date" />
        <tui-calendar *tuiDropdown />
      </tui-textfield>
      <tui-error formControlName="date" />
      @if (ratio; as ratio) {
        <fieldset>
          <div tuiForm="m">
            <tui-textfield>
              <label tuiLabel>{{ ratio.numerator.label }}</label>
              <input
                tuiInput
                inputmode="decimal"
                formControlName="numerator"
                [tuiValidator]="problems().numerator | tuiMapper: validator"
              />
            </tui-textfield>
            <tui-error formControlName="numerator" />
          </div>
          <div tuiForm="m">
            <tui-textfield>
              <label tuiLabel>{{ ratio.denominator.label }}</label>
              <input
                tuiInput
                inputmode="decimal"
                formControlName="denominator"
                [tuiValidator]="problems().denominator | tuiMapper: validator"
              />
            </tui-textfield>
            <tui-error formControlName="denominator" />
          </div>
        </fieldset>
      } @else if (shares; as shares) {
        @if (data.kind === 'return') {
          <tui-textfield
            tuiChevron
            [stringify]="retiredName"
            [tuiTextfieldCleaner]="false"
          >
            <label tuiLabel>From</label>
            @let nativePicker =
              isMobile && hasDistinctOptionLabels(retiredIds(), retiredName);
            @if (nativePicker) {
              <select
                tuiSelect
                formControlName="security_id"
                [items]="retiredIds()"
              ></select>
            } @else {
              <input tuiSelect formControlName="security_id" />
            }
            @if (!nativePicker) {
              <tui-data-list-wrapper *tuiDropdown [items]="retiredIds()" />
            }
          </tui-textfield>
          <tui-error formControlName="security_id" />
        }
        <tui-textfield>
          <label tuiLabel>{{ shares.label }}</label>
          <input
            tuiInput
            [attr.inputmode]="data.kind === 'return' ? 'decimal' : 'numeric'"
            formControlName="shares"
            [tuiValidator]="problems().shares | tuiMapper: validator"
          />
        </tui-textfield>
        <tui-error formControlName="shares" />
        @if (data.kind !== 'return') {
          <fieldset>
            <tui-textfield>
              <label tuiLabel>Board approval (optional)</label>
              <input tuiInputDate formControlName="board_approval" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel>Stockholder approval (optional)</label>
              <input tuiInputDate formControlName="stockholder_approval" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
          </fieldset>
        }
      }
      <label tuiInputFiles>
        <input
          tuiInputFiles
          multiple
          [maxFileSize]="maxDocumentBytes"
          formControlName="files"
        />
        <ng-template>
          Drop documents here (optional), or choose them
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
          {{ recorded() ? 'Close' : 'Cancel' }}
        </button>
        <button
          tuiButton
          [loading]="saving()"
          [disabled]="!!recorded() && !files.value.length"
        >
          {{ recorded() ? 'Retry attachment' : 'Record' }}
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
    TuiValidator,
  ],
})
class CapTableEvent {
  private readonly capTable = inject(CapTableService)
  private readonly ledger = this.capTable.loadedLedger()
  private readonly pkg = this.ledger.package

  protected readonly context =
    injectContext<TuiDialogContext<void, EventData>>()
  protected readonly data = this.context.data
  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly hasDistinctOptionLabels = hasDistinctOptionLabels
  protected readonly titles = TITLES
  protected readonly explanations = EXPLANATIONS
  private readonly numbers = EVENT_NUMBERS[this.data.kind]
  protected readonly ratio = 'numerator' in this.numbers ? this.numbers : null
  protected readonly shares =
    'shares' in this.numbers ? this.numbers.shares : null
  private readonly initiallyRetired =
    this.data.kind === 'return'
      ? retiredShares(this.capTable.snapshot()!, this.data.id)
      : []

  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly form = inject(NonNullableFormBuilder).group({
    date: [
      TuiDay.jsonParse(this.capTable.asOf()) as TuiDay | null,
      required('Date'),
    ],
    numerator: [''],
    denominator: [''],
    shares: [
      this.data.kind === 'return'
        ? (this.initiallyRetired[0]?.shares ?? '')
        : (this.data.current ?? ''),
    ],
    security_id: [
      this.initiallyRetired[0]?.securityId ?? '',
      this.data.kind === 'return' ? required('From') : [],
    ],
    board_approval: [null as TuiDay | null],
    stockholder_approval: [null as TuiDay | null],
    files: [[] as File[]],
  })
  protected readonly files = this.form.controls.files
  protected readonly maxDocumentBytes = MAX_DOCUMENT_BYTES
  protected readonly recorded = signal<string | null>(null)

  private readonly value = toSignal(
    this.form.valueChanges.pipe(
      startWith(null),
      map(() => this.form.getRawValue()),
    ),
    { requireSync: true },
  )
  protected readonly problems = computed(() => {
    const { numerator, denominator, shares } = this.value()
    return {
      numerator: this.ratio?.numerator.problem(numerator),
      denominator: this.ratio?.denominator.problem(denominator),
      shares: this.shares?.problem(shares),
    }
  })
  protected readonly validator = engineValidator
  private readonly date = toSignal(this.form.controls.date.valueChanges, {
    initialValue: this.form.controls.date.value,
  })
  private readonly retired = computed(() => {
    const date = this.date()?.toJSON()
    if (this.data.kind !== 'return' || !date) return []
    return date === this.capTable.asOf()
      ? this.initiallyRetired
      : retiredShares(snapshot(this.pkg, date), this.data.id)
  })
  protected readonly retiredIds = computed(() =>
    this.retired().map(r => r.securityId),
  )
  protected readonly retiredName = (id: string) => {
    const found = this.retired().find(r => r.securityId === id)
    return found ? `${found.customId} (${formatQuantity(found.shares)})` : id
  }

  protected removeFile(file: File) {
    this.files.setValue(this.files.value.filter(f => f !== file))
  }

  protected async submit() {
    if (this.saving()) return
    tuiMarkControlAsTouchedAndValidate(this.form)
    if (this.form.invalid || Object.values(this.problems()).some(Boolean))
      return
    const files = this.files.value
    this.saving.set(true)
    this.error.set('')
    this.form.disable()
    try {
      let id = this.recorded()
      if (!id) {
        const [transaction, note] = this.build()
        await this.capTable.append(this.ledger.seq, [transaction], note)
        id = transaction.id
        this.recorded.set(id)
      }
      if (files.length) {
        await this.capTable.attachTo(
          { kind: 'transaction', transactionId: id },
          files,
        )
      }
      this.context.$implicit.complete()
    } catch (error) {
      const message = (error as Error).message
      this.error.set(
        this.recorded()
          ? `Recorded, but attaching the documents failed: ${message}`
          : message,
      )
    } finally {
      if (this.recorded()) this.files.enable()
      else this.form.enable()
      this.saving.set(false)
    }
  }

  private build(): [Transaction, string] {
    const value = this.form.getRawValue()
    const date = value.date?.toJSON() ?? ''
    const { id, name } = this.data
    const ratio = {
      date,
      numerator: value.numerator,
      denominator: value.denominator,
    }
    const shares = {
      date,
      shares: value.shares,
      boardApproval: value.board_approval?.toJSON() ?? '',
      stockholderApproval: value.stockholder_approval?.toJSON() ?? '',
    }
    const count = () => formatQuantity(value.shares)
    switch (this.data.kind) {
      case 'split':
        return [
          classSplit(this.pkg, id, ratio, newEntityId),
          `Split ${name} ${value.numerator} for ${value.denominator}`,
        ]
      case 'ratio':
        return [
          classConversionRatio(this.pkg, id, ratio, newEntityId),
          `Set the conversion ratio of ${name} to ${value.numerator} for ${value.denominator}`,
        ]
      case 'authorized':
      case 'issuer':
        return [
          this.data.kind === 'issuer'
            ? issuerAuthorization(this.pkg, shares, newEntityId)
            : classAuthorization(this.pkg, id, shares, newEntityId),
          `Set the authorized shares of ${name} to ${count()}`,
        ]
      case 'reserved':
        return [
          poolAdjustment(this.pkg, id, shares, newEntityId),
          `Set the reserve of ${name} to ${count()}`,
        ]
      case 'return':
        return [
          poolReturn(
            this.pkg,
            id,
            { date, securityId: value.security_id, quantity: value.shares },
            newEntityId,
          ),
          `Returned ${count()} retired shares of ${this.retired().find(r => r.securityId === value.security_id)?.customId} to ${name}`,
        ]
    }
  }
}

export const EVENT = new PolymorpheusComponent(CapTableEvent)
