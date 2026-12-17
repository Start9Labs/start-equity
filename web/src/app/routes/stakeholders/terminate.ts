import { Component, computed, inject, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import {
  EngineError,
  formerRelationship,
  objectFields,
  snapshot,
  terminate,
  TERMINATION_TYPES,
  type Stakeholder,
  type TerminationEffect,
} from '@start-equity/engine'
import { TuiDay, tuiMarkControlAsTouchedAndValidate } from '@taiga-ui/cdk'
import {
  TuiButton,
  type TuiDialogContext,
  TuiError,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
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
import { repurchaseRights } from '@start-equity/engine/repurchase'
import { rightText } from '../../components/repurchase-right'
import { formatQuantity } from '../../pipes/format'
import { CapTableService, ledgerToday } from '../../services/cap-table.service'
import { newEntityId } from '../../services/entity-id'
import { required } from '../../components/validators'

const effectLine = (effect: TerminationEffect) => {
  switch (effect.kind) {
    case 'cancel':
      return `${effect.customId}: ${formatQuantity(effect.quantity)} unvested cancelled.`
    case 'window': {
      const { before, lastDay } = effect
      return `${effect.customId}: the last day to exercise becomes ${lastDay}${before ? `, from ${before}` : ''}.`
    }
    case 'no-window':
      return `${effect.customId}: the grant sets no exercise window for this type, so its expiration stays.`
    case 'repurchase':
      return `${effect.customId}: ${formatQuantity(effect.quantity)} unvested shares stay outstanding.`
  }
}

/**
 * Terminates a stakeholder: stops their vesting, cancels unvested awards, starts each option's
 * exercise window and shows the company's repurchase rights.
 */
@Component({
  template: `
    <header tuiHeader>
      <h2 tuiTitle [id]="context.id">
        Terminate {{ stakeholder.name.legal_name }}
      </h2>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="submit()">
      <tui-textfield>
        <label tuiLabel>Termination date</label>
        <input tuiInputDate formControlName="date" />
        <tui-calendar *tuiDropdown />
      </tui-textfield>
      <tui-error formControlName="date" />
      <tui-textfield
        tuiChevron
        [stringify]="typeName"
        [tuiTextfieldCleaner]="false"
      >
        <label tuiLabel>Type</label>
        @if (isMobile) {
          <select tuiSelect formControlName="type" [items]="types"></select>
        } @else {
          <input tuiSelect formControlName="type" />
        }
        @if (!isMobile) {
          <tui-data-list-wrapper *tuiDropdown [items]="types" />
        }
      </tui-textfield>
      <tui-textfield
        tuiChevron
        [stringify]="relationshipName"
        [tuiTextfieldCleaner]="false"
      >
        <label tuiLabel>Relationship from then on</label>
        @if (isMobile) {
          <select
            tuiSelect
            formControlName="relationship"
            [items]="relationships"
          ></select>
        } @else {
          <input tuiSelect formControlName="relationship" />
        }
        @if (!isMobile) {
          <tui-data-list-wrapper *tuiDropdown [items]="relationships" />
        }
      </tui-textfield>
      @if (preview(); as preview) {
        @if ('error' in preview) {
          <div tuiNotification appearance="warning">{{ preview.error }}</div>
        } @else {
          <ul>
            @for (line of preview.lines; track line.id) {
              <li>{{ line.text }}</li>
            } @empty {
              <li>No securities change; only the relationship does.</li>
            }
          </ul>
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
        <button tuiButton appearance="primary-destructive" [loading]="saving()">
          Terminate
        </button>
      </footer>
    </form>
  `,
  styles: `
    ul {
      margin: 0;
      padding-inline-start: 1.25rem;
    }
  `,
  imports: [
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiChevron,
    TuiDataListWrapper,
    TuiError,
    TuiForm,
    TuiHeader,
    TuiInputDate,
    TuiNotification,
    TuiSelect,
    TuiTextfield,
    TuiTitle,
  ],
})
class Terminate {
  private readonly capTable = inject(CapTableService)
  private readonly pkg = this.capTable.package()!
  private readonly book = this.capTable.repurchaseTerms()!
  private readonly basedOn = this.capTable.packageSeq()!

  protected readonly context =
    injectContext<TuiDialogContext<void, Stakeholder>>()
  protected readonly stakeholder = this.context.data
  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly types = Object.keys(TERMINATION_TYPES)
  protected readonly typeName = (type: string) =>
    TERMINATION_TYPES[type as keyof typeof TERMINATION_TYPES] ?? type
  private readonly relationshipChoices =
    objectFields(this.pkg, 'stakeholder', this.stakeholder.id).find(
      f => f.key === 'current_relationship',
    )?.choices ?? {}
  protected readonly relationships = Object.keys(this.relationshipChoices)
  protected readonly relationshipName = (key: string) =>
    this.relationshipChoices[key] ?? key

  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly form = inject(NonNullableFormBuilder).group({
    date: [
      TuiDay.jsonParse(ledgerToday()) as TuiDay | null,
      required('Termination date'),
    ],
    type: ['VOLUNTARY_OTHER' as keyof typeof TERMINATION_TYPES],
    relationship: [
      formerRelationship(this.stakeholder.current_relationship) ?? '',
    ],
  })
  private readonly value = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  })

  protected readonly preview = computed(() => {
    const { date, type, relationship } = this.value()
    if (!date || !type) return undefined
    try {
      const done = terminate(
        this.pkg,
        this.stakeholder.id,
        { date: date.toJSON(), type, relationship: relationship ?? '' },
        ledgerToday(),
        newEntityId,
      )
      const { package: pkg } = done
      const asOf = date.toJSON()
      const rights = repurchaseRights(
        pkg,
        this.book,
        snapshot(pkg, asOf),
        this.stakeholder.id,
      ).filter(right => right.terminated === asOf)
      return {
        lines: [
          ...done.effects
            .filter(
              effect =>
                effect.kind !== 'repurchase' ||
                !rights.some(
                  r =>
                    r.securityId === effect.securityId &&
                    r.shares === 'unvested',
                ),
            )
            .map(effect => ({
              id: `${effect.securityId}:${effect.kind}`,
              text: effectLine(effect),
            })),
          ...rights.map(right => ({
            id: `${right.securityId}:${right.shares}`,
            text: `${right.customId}: ${rightText(right)}`,
          })),
        ],
      }
    } catch (error) {
      if (error instanceof EngineError) return { error: error.message }
      throw error
    }
  })

  protected async submit() {
    tuiMarkControlAsTouchedAndValidate(this.form)
    if (this.form.invalid) return
    const { date, type, relationship } = this.form.getRawValue()
    this.saving.set(true)
    this.error.set('')
    try {
      await this.capTable.terminate(this.stakeholder.id, this.basedOn, {
        date: date!.toJSON(),
        type,
        relationship,
      })
      this.context.$implicit.complete()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.saving.set(false)
    }
  }
}

export const TERMINATE = new PolymorpheusComponent(Terminate)
