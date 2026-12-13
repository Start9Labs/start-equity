import { Component, computed, inject, signal } from '@angular/core'
import {
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms'
import {
  cancellation,
  recordedConditions,
  repurchase,
  returnsToPoolByDefault,
  suggestedCustomId,
  transferStock,
  vestingAcceleration,
  vestingTrigger,
  type PendingCondition,
  type SecurityView,
  type Transaction,
} from '@start-equity/engine'
import { TuiDay, tuiMarkControlAsTouchedAndValidate } from '@taiga-ui/cdk'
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
  tuiValidationErrorsProvider,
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
import { formatQuantity } from '../../pipes/format'
import { CapTableService } from '../../services/cap-table.service'
import { newEntityId } from '../../services/entity-id'

export type RecordAction =
  'transfer' | 'cancel' | 'repurchase' | 'accelerate' | 'vesting' | 'reverse'

export interface RecordData {
  security: SecurityView
  action: RecordAction
  /** The cancellation or repurchase a reversal takes back. */
  removal?: { id: string; date: string; objectType: string }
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
  accelerate: ['date', 'quantity', 'reason'],
  vesting: ['condition', 'date'],
  reverse: ['reason'],
}

const OPTIONAL = new Set<Field>(['consideration', 'return_to_pool'])

const removalName = (objectType: string) =>
  objectType === 'TX_STOCK_REPURCHASE' ? 'repurchase' : 'cancellation'

/** Records a transfer, cancellation, repurchase or vesting event on a security, or reverses a removal. */
@Component({
  template: `
    <header tuiHeader>
      <h2 tuiTitle [id]="context.id">{{ title }}</h2>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="submit()">
      <p>{{ explanation }}</p>
      @if (fields.has('condition')) {
        <tui-textfield
          tuiChevron
          [stringify]="conditionName"
          [tuiTextfieldCleaner]="false"
        >
          <label tuiLabel>Condition</label>
          <input tuiSelect formControlName="condition" />
          <tui-data-list-wrapper *tuiDropdown [items]="conditions" />
        </tui-textfield>
        <tui-error formControlName="condition" />
      }
      @if (fields.has('date')) {
        <tui-textfield>
          <label tuiLabel>Date</label>
          <input tuiInputDate formControlName="date" />
          <tui-calendar *tuiDropdown />
        </tui-textfield>
        <tui-error formControlName="date" />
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
      @if (fields.has('quantity')) {
        <tui-textfield>
          <label tuiLabel>{{ quantityLabel }}</label>
          <input tuiInput inputmode="decimal" formControlName="quantity" />
        </tui-textfield>
        <tui-error formControlName="quantity" />
      }
      @if (fields.has('price')) {
        <tui-textfield>
          <label tuiLabel>Price per share ({{ currency }})</label>
          <input tuiInput inputmode="decimal" formControlName="price" />
        </tui-textfield>
        <tui-error formControlName="price" />
      }
      @if (fields.has('custom_id')) {
        <tui-textfield>
          <label tuiLabel>New certificate ID</label>
          <input tuiInput formControlName="custom_id" />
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
  providers: [tuiValidationErrorsProvider({ required: 'Required' })],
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
    TuiNotification,
    TuiSelect,
    TuiTextfield,
    TuiTitle,
  ],
})
class RecordTransaction {
  private readonly capTable = inject(CapTableService)

  protected readonly context =
    injectContext<TuiDialogContext<void, RecordData>>()
  private readonly security = this.context.data.security
  private readonly action = this.context.data.action
  private readonly removal = this.context.data.removal
  private readonly pkg = this.capTable.package()!
  private readonly stockPlan = this.capTable
    .stockPlans()
    .get(this.security.stockPlanId ?? '')

  protected readonly fields = new Set(FIELDS[this.action])
  protected readonly destructive =
    this.action === 'cancel' || this.action === 'reverse'
  protected readonly currency = this.security.price?.currency ?? 'USD'
  protected readonly quantityLabel =
    this.security.kind === 'convertible'
      ? `Amount (${this.security.currency})`
      : 'Shares'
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
    accelerate: `Accelerate vesting of ${this.security.customId}`,
    vesting: `Record vesting of ${this.security.customId}`,
    reverse: `Reverse the ${removalName(this.removal?.objectType ?? '')} of ${this.security.customId}`,
  }[this.action]
  protected readonly explanation = {
    transfer:
      'Vested shares move to the buyer, who holds them in a new certificate.',
    cancel:
      'The security stops vesting on this date, so the cancellation must include every unvested share.',
    repurchase:
      'The security stops vesting on this date, so the repurchase must include every unvested share.',
    accelerate: 'The shares vest on this date instead of on their schedule.',
    vesting:
      'The date a condition of the vesting terms was met. Until a start is recorded, vesting runs from the issue date.',
    reverse: `The ${removalName(this.removal?.objectType ?? '')} on ${this.removal?.date} comes off the ledger, as if it never happened. The change log keeps it.`,
  }[this.action]
  protected readonly submitLabel = {
    transfer: 'Transfer',
    cancel: 'Cancel security',
    repurchase: 'Repurchase',
    accelerate: 'Accelerate',
    vesting: 'Record',
    reverse: 'Reverse',
  }[this.action]

  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly form = inject(NonNullableFormBuilder).group({
    date: [
      TuiDay.jsonParse(
        this.action === 'vesting' ? this.security.date : this.capTable.asOf(),
      ),
      this.required('date'),
    ],
    stakeholder_id: ['', this.required('stakeholder_id')],
    quantity: [
      this.action === 'transfer'
        ? this.security.vested
        : this.action === 'accelerate'
          ? this.security.unvested
          : this.security.outstanding,
      this.required('quantity'),
    ],
    price: [this.security.price?.amount ?? '', this.required('price')],
    custom_id: [
      this.action === 'transfer'
        ? suggestedCustomId(this.pkg, 'stock', this.security.stockClassId ?? '')
        : '',
      this.required('custom_id'),
    ],
    consideration: [''],
    reason: ['', this.required('reason')],
    return_to_pool: [
      !!this.stockPlan && returnsToPoolByDefault(this.stockPlan),
    ],
    condition: [this.conditions[0] ?? null, this.required('condition')],
  })

  private required(field: Field) {
    return this.fields.has(field) && !OPTIONAL.has(field)
      ? Validators.required
      : []
  }

  protected async submit() {
    tuiMarkControlAsTouchedAndValidate(this.form)
    if (this.form.invalid) return
    this.saving.set(true)
    this.error.set('')
    try {
      if (this.action === 'reverse') {
        await this.capTable.reverse(
          this.removal!.id,
          this.form.getRawValue().reason,
        )
      } else {
        const [transactions, note] = this.build()
        await this.capTable.append(transactions, note)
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
          repurchase(this.pkg, id, input, newEntityId),
          `Repurchased ${shares} shares of ${customId}`,
        ]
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
