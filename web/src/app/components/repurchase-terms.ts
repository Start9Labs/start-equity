import { NgTemplateOutlet } from '@angular/common'
import { Component, computed, inject, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import { TERMINATION_TYPES } from '@start-equity/engine'
import {
  describeRepurchaseTerms,
  REPURCHASE_PRICES,
  repurchaseTermsFieldProblems,
  repurchaseTermsProblem,
  type PeriodType,
  type RepurchaseOverride,
  type RepurchasePrice,
  type RepurchaseRight,
  type RepurchaseRights,
  type RepurchaseTerms,
  type RepurchaseTermsSubject,
} from '@start-equity/engine/repurchase'
import {
  TuiMapperPipe,
  tuiMarkControlAsTouchedAndValidate,
  TuiValidator,
} from '@taiga-ui/cdk'
import {
  TuiButton,
  TuiCheckbox,
  type TuiDialogContext,
  TuiError,
  TuiInput,
  TuiLabel,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
} from '@taiga-ui/core'
import {
  TuiButtonLoading,
  TuiChevron,
  TuiDataListWrapper,
  TuiSelect,
} from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { map } from 'rxjs'
import { CapTableService } from '../services/cap-table.service'
import { engineValidator } from './validators'
import { PERIOD_TYPES, UNITS } from './exercise-windows'

export interface RepurchaseTermsData {
  subject: RepurchaseTermsSubject
  id: string
  name: string
  /** Null applies the inherited terms, if any. */
  terms: RepurchaseTerms | null
  inherited?: { name: string; terms: RepurchaseTerms }
}

type Choice = RepurchasePrice | 'NONE'
type Reason = RepurchaseOverride['reason']

const CHOICE_LABELS: Record<Choice, string> = {
  NONE: 'No right',
  COST: 'Repurchased at cost',
  LOWER_OF_COST_AND_FMV:
    'Repurchased at the lower of cost and fair market value',
  FMV: 'Repurchased at fair market value',
  FORFEIT: 'Forfeited',
}

const REASONS = Object.keys(TERMINATION_TYPES) as Reason[]

/** Sets a plan's repurchase terms, or a certificate's own. */
@Component({
  template: `
    <header tuiHeader>
      <h2 tuiTitle [id]="context.id">
        Repurchase terms for {{ data.name }}
        <span tuiSubtitle>
          The company's rights over the shares a holder keeps when they leave,
          counted from the termination, or from a later exercise.
        </span>
      </h2>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="submit()">
      @if (data.subject === 'security') {
        <label tuiLabel>
          <input type="checkbox" tuiCheckbox formControlName="own" />
          Set its own terms
        </label>
        @if (!value().own) {
          <p>
            @if (data.inherited; as inherited) {
              It follows {{ inherited.name }}: {{ describe(inherited.terms) }}.
            } @else {
              It inherits no repurchase terms.
            }
          </p>
        }
      }
      <!-- value() re-renders the rows below when a choice changes -->
      @if (data.subject === 'plan' || value().own) {
        <ng-container
          *ngTemplateOutlet="
            rightsFields;
            context: {
              $implicit: form.controls.general,
              problems: problems().general,
            }
          "
        />
        @for (
          override of form.controls.overrides.controls;
          track override;
          let i = $index
        ) {
          <div tuiHeader="body-l">
            <h3 tuiTitle>Instead, after one kind of termination</h3>
            <aside tuiAccessories>
              <button
                tuiIconButton
                type="button"
                appearance="icon"
                size="xs"
                iconStart="@tui.trash-2"
                (click)="form.controls.overrides.removeAt(i)"
              >
                Remove
              </button>
            </aside>
          </div>
          <tui-textfield
            tuiChevron
            [stringify]="reasonName"
            [tuiTextfieldCleaner]="false"
          >
            <label tuiLabel>Termination type</label>
            @if (isMobile) {
              <select
                tuiSelect
                [formControl]="override.controls.reason"
                [items]="reasons"
              ></select>
            } @else {
              <input tuiSelect [formControl]="override.controls.reason" />
            }
            @if (!isMobile) {
              <tui-data-list-wrapper *tuiDropdown [items]="reasons" />
            }
          </tui-textfield>
          <ng-container
            *ngTemplateOutlet="
              rightsFields;
              context: {
                $implicit: override.controls.rights,
                problems: problems().overrides[i],
              }
            "
          />
        }
        @if (form.controls.overrides.length < reasons.length) {
          <button
            tuiButton
            type="button"
            appearance="flat"
            size="s"
            iconStart="@tui.plus"
            (click)="addOverride()"
          >
            Different terms for a kind of termination
          </button>
        }
      }
      <ng-template #rightsFields let-rights let-problems="problems">
        @for (shares of sides; track shares) {
          @let side = rights.controls[shares];
          <tui-textfield
            tuiChevron
            [stringify]="choiceName"
            [tuiTextfieldCleaner]="false"
          >
            <label tuiLabel>
              {{ shares === 'unvested' ? 'Unvested' : 'Vested' }} shares
            </label>
            @if (isMobile) {
              <select
                tuiSelect
                [formControl]="side.controls.price"
                [items]="choices[shares]"
              ></select>
            } @else {
              <input tuiSelect [formControl]="side.controls.price" />
            }
            @if (!isMobile) {
              <tui-data-list-wrapper *tuiDropdown [items]="choices[shares]" />
            }
          </tui-textfield>
          @if (side.controls.price.value !== 'NONE') {
            <fieldset>
              <div tuiForm="m">
                <tui-textfield>
                  <label tuiLabel>Within</label>
                  <input
                    tuiInput
                    inputmode="numeric"
                    [formControl]="side.controls.period"
                    [tuiValidator]="problems[shares] | tuiMapper: validator"
                  />
                </tui-textfield>
                <tui-error [formControl]="side.controls.period" />
              </div>
              <div tuiForm="m">
                <tui-textfield
                  tuiChevron
                  [stringify]="unitName"
                  [tuiTextfieldCleaner]="false"
                >
                  <label tuiLabel>Unit</label>
                  @if (isMobile) {
                    <select
                      tuiSelect
                      [formControl]="side.controls.unit"
                      [items]="units"
                    ></select>
                  } @else {
                    <input tuiSelect [formControl]="side.controls.unit" />
                  }
                  @if (!isMobile) {
                    <tui-data-list-wrapper *tuiDropdown [items]="units" />
                  }
                </tui-textfield>
              </div>
            </fieldset>
          }
        }
      </ng-template>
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
        <button tuiButton [loading]="saving()">Save</button>
      </footer>
    </form>
  `,
  imports: [
    NgTemplateOutlet,
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiCheckbox,
    TuiChevron,
    TuiDataListWrapper,
    TuiError,
    TuiForm,
    TuiHeader,
    TuiInput,
    TuiLabel,
    TuiMapperPipe,
    TuiNotification,
    TuiSelect,
    TuiTextfield,
    TuiTitle,
    TuiValidator,
  ],
})
class RepurchaseTermsDialog {
  private readonly capTable = inject(CapTableService)
  private readonly basedOn = this.capTable.packageSeq()!
  private readonly fb = inject(NonNullableFormBuilder)

  protected readonly context =
    injectContext<TuiDialogContext<void, RepurchaseTermsData>>()
  protected readonly data = this.context.data
  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly sides = ['unvested', 'vested'] as const
  protected readonly choices = {
    unvested: ['NONE', ...REPURCHASE_PRICES.unvested] as Choice[],
    vested: ['NONE', ...REPURCHASE_PRICES.vested] as Choice[],
  }
  protected readonly units = PERIOD_TYPES
  protected readonly reasons = REASONS
  protected readonly choiceName = (choice: Choice) => CHOICE_LABELS[choice]
  protected readonly unitName = (unit: PeriodType) => UNITS[unit]
  protected readonly reasonName = (reason: Reason) => TERMINATION_TYPES[reason]
  protected readonly describe = describeRepurchaseTerms

  protected readonly saving = signal(false)
  protected readonly error = signal('')

  private side(right: RepurchaseRight | null | undefined) {
    return this.fb.group({
      price: [(right?.price ?? 'NONE') as Choice],
      period: [String(right?.period ?? 90)],
      unit: [right?.period_type ?? ('DAYS' as PeriodType)],
    })
  }

  private rights(rights?: RepurchaseRights | null) {
    return this.fb.group({
      unvested: this.side(rights?.unvested),
      vested: this.side(rights?.vested),
    })
  }

  private override(reason: Reason, rights?: RepurchaseRights) {
    return this.fb.group({ reason: [reason], rights: this.rights(rights) })
  }

  protected readonly form = this.fb.group({
    own: [this.data.subject === 'plan' || this.data.terms !== null],
    general: this.rights(this.data.terms),
    overrides: this.fb.array(
      (this.data.terms?.overrides ?? []).map(o => this.override(o.reason, o)),
    ),
  })

  protected readonly value = toSignal(
    this.form.valueChanges.pipe(map(() => this.form.getRawValue())),
    { initialValue: this.form.getRawValue() },
  )
  private readonly terms = computed((): RepurchaseTerms | null => {
    const value = this.value()
    const overrides = value.overrides.map(o => ({
      reason: o.reason,
      ...this.toRights(o.rights),
    }))
    return value.own
      ? {
          ...this.toRights(value.general),
          ...(overrides.length && { overrides }),
        }
      : null
  })
  protected readonly problems = computed(() => {
    const terms = this.terms()
    return terms
      ? repurchaseTermsFieldProblems(terms, this.data.terms)
      : { general: {}, overrides: [] }
  })
  protected readonly validator = engineValidator

  protected addOverride() {
    const used = new Set(
      this.form.controls.overrides.controls.map(o => o.controls.reason.value),
    )
    const reason = (['INVOLUNTARY_WITH_CAUSE', ...REASONS] as Reason[]).find(
      r => !used.has(r),
    )
    if (reason) this.form.controls.overrides.push(this.override(reason))
  }

  private toRights({
    unvested,
    vested,
  }: ReturnType<
    ReturnType<RepurchaseTermsDialog['rights']>['getRawValue']
  >): RepurchaseRights {
    const right = ({
      price,
      period,
      unit,
    }: typeof unvested): RepurchaseRight | null =>
      price === 'NONE'
        ? null
        : {
            price,
            period: /^\d+$/.test(period) ? Number(period) : NaN,
            period_type: unit,
          }
    return { unvested: right(unvested), vested: right(vested) }
  }

  protected async submit() {
    tuiMarkControlAsTouchedAndValidate(this.form)
    const { general, overrides } = this.problems()
    if ([general, ...overrides].some(p => Object.keys(p).length)) return
    const terms = this.terms()
    const cleared =
      terms &&
      this.data.subject === 'plan' &&
      !terms.unvested &&
      !terms.vested &&
      !terms.overrides
    const problem =
      terms && !cleared ? repurchaseTermsProblem(terms) : undefined
    if (problem) {
      this.error.set(problem)
      return
    }
    this.saving.set(true)
    this.error.set('')
    try {
      await this.capTable.saveRepurchaseTerms(
        this.data.subject,
        this.data.id,
        cleared ? null : terms,
        this.basedOn,
      )
      this.context.$implicit.complete()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.saving.set(false)
    }
  }
}

export const REPURCHASE_TERMS = new PolymorpheusComponent(RepurchaseTermsDialog)
