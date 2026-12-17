import { Component, computed, inject, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import {
  cancellation,
  dec,
  conversionTarget,
  exercise,
  convertibleClasses,
  convertibleConversion,
  recordedConditions,
  recordFieldProblem,
  recordQuantity,
  repurchase,
  issuanceOf,
  returnsToPoolByDefault,
  snapshot,
  stockConversion,
  suggestedCustomId,
  transferStock,
  vestingAcceleration,
  vestingTrigger,
  type PendingCondition,
  type RecordField,
  type SecurityView,
  type Transaction,
} from '@start-equity/engine'
import type { OpenRepurchaseRight } from '@start-equity/engine/repurchase'
import {
  TuiDay,
  TuiMapperPipe,
  tuiMarkControlAsTouchedAndValidate,
  TuiValidator,
} from '@taiga-ui/cdk'
import {
  TuiButton,
  TuiCheckbox,
  type TuiDialogContext,
  TuiError,
  TuiFilterByInputPipe,
  TuiInput,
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
} from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { map, startWith } from 'rxjs'
import { hasDistinctOptionLabels } from '../../components/select-labels'
import { engineValidator, required } from '../../components/validators'
import { rightText } from '../../components/repurchase-right'
import { formatQuantity } from '../../pipes/format'
import { CapTableService } from '../../services/cap-table.service'
import { newEntityId } from '../../services/entity-id'

export type RecordAction =
  | 'transfer'
  | 'cancel'
  | 'repurchase'
  | 'convert'
  | 'exercise'
  | 'accelerate'
  | 'vesting'
  | 'reverse'

export interface RecordData {
  security: SecurityView
  action: RecordAction
  /** The cancellation or repurchase a reversal takes back. */
  removal?: { id: string; date: string; objectType: string }
  /** The right fixing the date, quantity and price of a removal. */
  right?: OpenRepurchaseRight
}

type Field =
  | 'date'
  | 'stakeholder_id'
  | 'quantity'
  | 'price'
  | 'custom_id'
  | 'consideration'
  | 'reason'
  | 'return_to_pool'
  | 'condition'
  | 'trigger_id'
  | 'stock_class_id'
  | 'shares'

const FIELDS: Record<RecordAction, Field[]> = {
  transfer: [
    'date',
    'stakeholder_id',
    'quantity',
    'price',
    'custom_id',
    'consideration',
  ],
  cancel: ['date', 'quantity', 'reason', 'return_to_pool'],
  repurchase: ['date', 'quantity', 'price', 'consideration', 'return_to_pool'],
  convert: ['date', 'quantity', 'price', 'custom_id'],
  exercise: ['date', 'quantity', 'custom_id', 'consideration'],
  accelerate: ['date', 'quantity', 'reason'],
  vesting: ['condition', 'date'],
  reverse: ['reason'],
}

const CONVERTIBLE_CONVERSION: Field[] = [
  'date',
  'trigger_id',
  'stock_class_id',
  'shares',
  'price',
  'custom_id',
  'reason',
]

const LABELS = {
  date: 'Date',
  stakeholder_id: 'To',
  trigger_id: 'Converts under',
  stock_class_id: 'Into',
  reason: 'Reason',
  condition: 'Condition',
} satisfies Partial<Record<Field, string>>

const removalName = (objectType: string) =>
  objectType === 'TX_STOCK_REPURCHASE' ? 'repurchase' : 'cancellation'

/** Records a transfer, cancellation, repurchase, conversion or vesting event on a security, or reverses a removal. */
@Component({
  template: `
    <header tuiHeader>
      <h2 tuiTitle [id]="context.id">{{ title }}</h2>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="submit()">
      @if (right) {
        <p>{{ quotedRight }} Transaction date: {{ right.asOf }}.</p>
      } @else {
        <p>{{ explanation() }}</p>
      }
      @if (fields.has('condition')) {
        <tui-textfield
          tuiChevron
          [stringify]="conditionName"
          [tuiTextfieldCleaner]="false"
        >
          <label tuiLabel>Condition</label>
          @let nativePicker =
            isMobile && hasDistinctOptionLabels(conditions, conditionName);
          @if (nativePicker) {
            <select
              tuiSelect
              formControlName="condition"
              [items]="conditions"
            ></select>
          } @else {
            <input tuiSelect formControlName="condition" />
          }
          @if (!nativePicker) {
            <tui-data-list-wrapper *tuiDropdown [items]="conditions" />
          }
        </tui-textfield>
        <tui-error formControlName="condition" />
      }
      @if (!right && fields.has('date')) {
        <tui-textfield>
          <label tuiLabel>Date</label>
          <input tuiInputDate formControlName="date" />
          <tui-calendar *tuiDropdown />
        </tui-textfield>
        <tui-error formControlName="date" />
      }
      @if (fields.has('trigger_id')) {
        <tui-textfield
          tuiChevron
          [stringify]="triggerName"
          [tuiTextfieldCleaner]="false"
        >
          <label tuiLabel>Converts under</label>
          @let nativePicker =
            isMobile && hasDistinctOptionLabels(triggerIds, triggerName);
          @if (nativePicker) {
            <select
              tuiSelect
              formControlName="trigger_id"
              [items]="triggerIds"
            ></select>
          } @else {
            <input tuiSelect formControlName="trigger_id" />
          }
          @if (!nativePicker) {
            <tui-data-list-wrapper *tuiDropdown [items]="triggerIds" />
          }
        </tui-textfield>
        <tui-error formControlName="trigger_id" />
      }
      @if (fields.has('stock_class_id')) {
        <tui-textfield
          tuiChevron
          [stringify]="className"
          [tuiTextfieldCleaner]="false"
        >
          <label tuiLabel>Into</label>
          @let nativePicker =
            isMobile && hasDistinctOptionLabels(classIds(), className);
          @if (nativePicker) {
            <select
              tuiSelect
              formControlName="stock_class_id"
              [items]="classIds()"
            ></select>
          } @else {
            <input tuiSelect formControlName="stock_class_id" />
          }
          @if (!nativePicker) {
            <tui-data-list-wrapper *tuiDropdown [items]="classIds()" />
          }
        </tui-textfield>
        <tui-error formControlName="stock_class_id" />
      }
      @if (fields.has('shares')) {
        <tui-textfield>
          <label tuiLabel>Shares</label>
          <input
            tuiInput
            inputmode="numeric"
            formControlName="shares"
            [tuiValidator]="problems().shares | tuiMapper: validator"
          />
        </tui-textfield>
        <tui-error formControlName="shares" />
      }
      @if (fields.has('stakeholder_id')) {
        <tui-textfield tuiChevron [stringify]="stakeholderName">
          <label tuiLabel>To</label>
          <input tuiComboBox formControlName="stakeholder_id" />
          <tui-data-list-wrapper
            *tuiDropdown
            [items]="stakeholderIds() | tuiFilterByInput"
          />
        </tui-textfield>
        <tui-error formControlName="stakeholder_id" />
      }
      @if (!right && fields.has('quantity')) {
        <tui-textfield>
          <label tuiLabel>{{ quantityLabel }}</label>
          <input
            tuiInput
            inputmode="decimal"
            formControlName="quantity"
            [tuiValidator]="problems().quantity | tuiMapper: validator"
          />
        </tui-textfield>
        <tui-error formControlName="quantity" />
      }
      @if (!right && fields.has('price')) {
        <tui-textfield>
          <label tuiLabel>Price per share ({{ currency }})</label>
          <input
            tuiInput
            inputmode="decimal"
            formControlName="price"
            [tuiValidator]="problems().price | tuiMapper: validator"
          />
        </tui-textfield>
        <tui-error formControlName="price" />
      }
      @if (fields.has('custom_id')) {
        <tui-textfield>
          <label tuiLabel>New certificate ID</label>
          <input
            tuiInput
            formControlName="custom_id"
            [tuiValidator]="problems().custom_id | tuiMapper: validator"
          />
        </tui-textfield>
        <tui-error formControlName="custom_id" />
      }
      @if (fields.has('consideration')) {
        <tui-textfield>
          <label tuiLabel>Consideration (optional)</label>
          <input tuiInput formControlName="consideration" />
        </tui-textfield>
      }
      @if (fields.has('reason')) {
        <tui-textfield>
          <label tuiLabel>Reason</label>
          <input tuiInput formControlName="reason" />
        </tui-textfield>
        <tui-error formControlName="reason" />
      }
      @if (plan !== undefined && fields.has('return_to_pool')) {
        <label tuiLabel>
          <input type="checkbox" tuiCheckbox formControlName="return_to_pool" />
          Return the shares to {{ plan }}'s pool
        </label>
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
        <button
          tuiButton
          [appearance]="destructive ? 'primary-destructive' : 'primary'"
          [loading]="saving()"
        >
          {{ submitLabel }}
        </button>
      </footer>
    </form>
  `,
  imports: [
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiCheckbox,
    TuiChevron,
    TuiComboBox,
    TuiDataListWrapper,
    TuiError,
    TuiFilterByInputPipe,
    TuiForm,
    TuiHeader,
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
class RecordTransaction {
  private readonly capTable = inject(CapTableService)

  protected readonly context =
    injectContext<TuiDialogContext<void, RecordData>>()
  private readonly security = this.context.data.security
  private readonly action = this.context.data.action
  private readonly removal = this.context.data.removal
  protected readonly right = this.context.data.right
  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly hasDistinctOptionLabels = hasDistinctOptionLabels
  protected readonly quotedRight = this.right && rightText(this.right)
  private readonly ledger = this.capTable.loadedLedger()
  private readonly pkg = this.ledger.package
  private readonly stockPlan = this.capTable
    .stockPlans()
    .get(this.security.stockPlanId ?? '')

  protected readonly fields = new Set(
    this.action === 'convert' && this.security.kind === 'convertible'
      ? CONVERTIBLE_CONVERSION
      : FIELDS[this.action],
  )
  private readonly initialTarget =
    this.action === 'convert' && this.security.kind === 'stock'
      ? conversionTarget(this.pkg, this.security.id, this.capTable.snapshot()!)
      : undefined
  private readonly issuance = issuanceOf(this.pkg, this.security.id)
  private readonly triggers =
    this.issuance?.object_type === 'TX_CONVERTIBLE_ISSUANCE'
      ? this.issuance.conversion_triggers
      : []
  protected readonly triggerIds = this.triggers.map(t => t.trigger_id)
  protected readonly triggerName = (id: string) =>
    this.triggers.find(t => t.trigger_id === id)?.nickname ?? id
  protected readonly className = (id: string) =>
    this.capTable.classNames().get(id) ?? id
  protected readonly destructive =
    this.action === 'cancel' || this.action === 'reverse'
  protected readonly currency =
    this.security.currency ?? this.security.price?.currency ?? 'USD'
  private readonly quantity = recordQuantity(this.security.kind)
  protected readonly quantityLabel =
    this.quantity.field === 'amount'
      ? `${this.quantity.label} (${this.currency})`
      : this.quantity.label
  protected readonly plan = this.stockPlan?.plan_name
  protected readonly conditions = recordedConditions(
    this.pkg,
    this.security.id,
  ).filter(c => !c.recorded)
  protected readonly conditionName = (c: PendingCondition) =>
    `${c.type === 'VESTING_START_DATE' ? 'Vesting start' : 'Event'}${c.description ? `: ${c.description}` : ` (${c.id})`}`
  protected readonly stakeholderIds = computed(() => [
    ...this.capTable.stakeholders().keys(),
  ])
  protected readonly stakeholderName = (id: string) =>
    this.capTable.stakeholders().get(id)?.name.legal_name ?? id

  protected readonly title = {
    transfer: `Transfer shares of ${this.security.customId}`,
    cancel: `Cancel ${this.security.customId}`,
    repurchase: `Repurchase shares of ${this.security.customId}`,
    convert: `Convert ${this.security.customId}`,
    exercise: `Exercise options of ${this.security.customId}`,
    accelerate: `Accelerate vesting of ${this.security.customId}`,
    vesting: `Record vesting of ${this.security.customId}`,
    reverse: `Reverse the ${removalName(this.removal?.objectType ?? '')} of ${this.security.customId}`,
  }[this.action]
  protected readonly explanation = computed(
    () =>
      ({
        transfer:
          'Vested shares move to the buyer, who holds them in a new certificate.',
        cancel:
          'The security stops vesting on this date, so the cancellation must include every unvested share.',
        repurchase:
          'The security stops vesting on this date, so the repurchase must include every unvested share.',
        convert: this.conversionExplanation(),
        exercise:
          'Vested options become shares of their class, held in a new certificate, at the exercise price.',
        accelerate:
          'The shares vest on this date instead of on their schedule.',
        vesting:
          'The date a condition of the vesting terms was met. Until a start is recorded, vesting runs from the issue date.',
        reverse: `The ${removalName(this.removal?.objectType ?? '')} on ${this.removal?.date} comes off the ledger, as if it never happened. The change log keeps it.`,
      })[this.action],
  )
  protected readonly submitLabel = {
    transfer: 'Transfer',
    cancel: 'Cancel security',
    repurchase: 'Repurchase',
    convert: 'Convert',
    exercise: 'Exercise',
    accelerate: 'Accelerate',
    vesting: 'Record',
    reverse: 'Reverse',
  }[this.action]

  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly form = inject(NonNullableFormBuilder).group({
    date: [
      TuiDay.jsonParse(
        this.right?.asOf ??
          (this.action === 'vesting'
            ? this.security.date
            : this.capTable.asOf()),
      ),
      this.required('date'),
    ],
    stakeholder_id: ['', this.required('stakeholder_id')],
    quantity: [
      this.right?.quantity ??
        (this.action === 'exercise' && dec(this.security.vested).isZero()
          ? this.security.exercisable
          : this.action === 'transfer' ||
              this.action === 'exercise' ||
              this.initialTarget
            ? this.security.vested
            : this.action === 'accelerate'
              ? this.security.accelerable
              : this.security.outstanding),
    ],
    price: [
      (this.right
        ? this.right.pricePerShare?.amount
        : this.security.price?.amount) ?? '',
    ],
    custom_id: [
      this.action === 'transfer' ||
      this.action === 'exercise' ||
      this.initialTarget
        ? suggestedCustomId(
            this.pkg,
            'stock',
            this.initialTarget?.stockClassId ??
              this.security.exerciseTerms?.stockClassId ??
              this.security.stockClassId ??
              '',
          )
        : '',
    ],
    trigger_id: [this.triggerIds[0] ?? '', this.required('trigger_id')],
    stock_class_id: ['', this.required('stock_class_id')],
    shares: [''],
    consideration: [''],
    reason: [
      this.right?.price === 'FORFEIT' ? 'Forfeited at termination' : '',
      this.required('reason'),
    ],
    return_to_pool: [
      !!this.stockPlan && returnsToPoolByDefault(this.stockPlan),
    ],
    condition: [this.conditions[0] ?? null, this.required('condition')],
  })

  private readonly value = toSignal(
    this.form.valueChanges.pipe(
      startWith(null),
      map(() => this.form.getRawValue()),
    ),
    { requireSync: true },
  )
  protected readonly problems = computed(() => {
    const { quantity, shares, price, custom_id } = this.value()
    const check = (key: Field, field: RecordField, value: string) =>
      this.fields.has(key)
        ? recordFieldProblem(this.pkg, field, value)
        : undefined
    return {
      quantity: this.right
        ? undefined
        : check(
            'quantity',
            this.action === 'exercise' ? 'options' : this.quantity.field,
            quantity,
          ),
      shares: check('shares', 'shares', shares),
      price: this.right ? undefined : check('price', 'price', price),
      custom_id: check('custom_id', 'custom_id', custom_id),
    }
  })
  protected readonly validator = engineValidator
  private readonly date = toSignal(this.form.controls.date.valueChanges, {
    initialValue: this.form.controls.date.value,
  })
  private readonly triggerId = toSignal(
    this.form.controls.trigger_id.valueChanges,
    {
      initialValue: this.form.controls.trigger_id.value,
    },
  )
  private readonly conversionState = computed(() => {
    const date = this.date()?.toJSON()
    if (this.action !== 'convert' || !date) return undefined
    return date === this.capTable.asOf()
      ? this.capTable.snapshot()
      : snapshot(this.pkg, date)
  })
  protected readonly classIds = computed(() => {
    const state = this.conversionState()
    const trigger = this.triggers.find(t => t.trigger_id === this.triggerId())
    return state ? convertibleClasses(state, trigger) : []
  })

  private conversionExplanation() {
    if (this.security.kind === 'convertible') {
      return 'The whole amount converts into the shares its financing set.'
    }
    const state = this.conversionState()
    const target = state && conversionTarget(this.pkg, this.security.id, state)
    return target
      ? `The ratio into ${this.className(target.stockClassId)} is ${formatQuantity(target.ratio.numerator)} for ${formatQuantity(target.ratio.denominator)} on this date.`
      : 'Vested shares convert at the ratio on the transaction date.'
  }

  private required(field: keyof typeof LABELS) {
    return this.fields.has(field) ? required(LABELS[field]) : []
  }

  protected async submit() {
    tuiMarkControlAsTouchedAndValidate(this.form)
    if (this.form.invalid || Object.values(this.problems()).some(Boolean))
      return
    this.saving.set(true)
    this.error.set('')
    try {
      if (this.action === 'reverse') {
        await this.capTable.reverse(
          this.ledger.seq,
          this.removal!.id,
          this.form.getRawValue().reason,
        )
      } else {
        const [transactions, note] = this.build()
        await this.capTable.append(this.ledger.seq, transactions, note)
      }
      this.context.$implicit.complete()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.saving.set(false)
    }
  }

  private build(): [Transaction[], string] {
    const value = this.form.getRawValue()
    const date = value.date?.toJSON() ?? ''
    const { id, customId } = this.security
    const shares = formatQuantity(value.quantity)
    const input = {
      date,
      quantity: value.quantity,
      price: value.price,
      consideration: value.consideration,
      reason: value.reason,
      returnToPool: value.return_to_pool,
    }
    switch (this.action) {
      case 'transfer':
        return [
          transferStock(
            this.pkg,
            id,
            {
              ...input,
              stakeholderId: value.stakeholder_id,
              customId: value.custom_id,
            },
            newEntityId,
          ),
          `Transferred ${shares} shares of ${customId} to ${this.stakeholderName(value.stakeholder_id)}`,
        ]
      case 'cancel':
        return [
          cancellation(this.pkg, id, input, newEntityId),
          `Cancelled ${shares} of ${customId}`,
        ]
      case 'repurchase':
        return [
          repurchase(
            this.pkg,
            id,
            {
              ...input,
              price: this.right?.pricePerShare ?? {
                amount: input.price,
                currency: this.currency,
              },
              ...(this.right?.shares === 'vested' && {
                vestedOnly: {
                  balanceCustomId: suggestedCustomId(
                    this.pkg,
                    'stock',
                    this.security.stockClassId ?? '',
                  ),
                },
              }),
            },
            newEntityId,
          ),
          `Repurchased ${shares} shares of ${customId}`,
        ]
      case 'exercise':
        return [
          exercise(
            this.pkg,
            id,
            { ...input, customId: value.custom_id },
            newEntityId,
          ).transactions,
          `Exercised ${shares} options of ${customId}`,
        ]
      case 'convert': {
        if (this.security.kind === 'stock') {
          const transactions = stockConversion(
            this.pkg,
            id,
            { ...input, customId: value.custom_id },
            newEntityId,
          )
          const [issued] = transactions
          return [
            transactions,
            `Converted ${shares} of ${customId} into ${formatQuantity(issued.quantity)} shares of ${this.className(issued.stock_class_id)}`,
          ]
        }
        return [
          convertibleConversion(
            this.pkg,
            id,
            {
              ...input,
              triggerId: value.trigger_id,
              stockClassId: value.stock_class_id,
              shares: value.shares,
              customId: value.custom_id,
            },
            newEntityId,
          ),
          `Converted ${customId} into ${formatQuantity(value.shares)} shares of ${this.className(value.stock_class_id)}`,
        ]
      }
      case 'accelerate':
        return [
          [vestingAcceleration(this.pkg, id, input, newEntityId)],
          `Accelerated vesting of ${shares} of ${customId}`,
        ]
      default:
        return [
          [
            vestingTrigger(
              this.pkg,
              id,
              { conditionId: value.condition?.id ?? '', date },
              newEntityId,
            ),
          ],
          `Recorded ${value.condition ? this.conditionName(value.condition) : 'vesting'} of ${customId}`,
        ]
    }
  }
}

export const RECORD = new PolymorpheusComponent(RecordTransaction)
