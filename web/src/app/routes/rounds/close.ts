import { Component, computed, inject, input, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import { ActivatedRoute, Router, RouterLink } from '@angular/router'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import {
  EngineError,
  isIsoDate,
  type StakeholderType,
} from '@start-equity/engine'
import {
  closeRound,
  closingDraft,
  convertsToAuthorization,
  type ClosingClass,
  type ClosingInput,
  type ClosingIssue,
} from '@start-equity/engine/closing'
import { TuiDay } from '@taiga-ui/cdk'
import {
  TuiButton,
  TuiIcon,
  TuiInput,
  TuiLabel,
  TuiLoader,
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
  TuiTooltip,
} from '@taiga-ui/kit'
import {
  TuiBlockStatus,
  TuiCardLarge,
  TuiForm,
  TuiHeader,
} from '@taiga-ui/layout'
import { map, startWith } from 'rxjs'
import { hasDistinctOptionLabels } from '../../components/select-labels'
import { AuthorizedPipe, QuantityPipe } from '../../pipes/format'
import { CapTableService } from '../../services/cap-table.service'
import { RoundsService } from '../../services/rounds.service'
import { STAKEHOLDER_TYPES } from './labels'

const day = (date: string) => (isIsoDate(date) ? TuiDay.jsonParse(date) : null)

/** Records a saved pro forma's closing, with each figure editable to match the signed documents. */
@Component({
  selector: 'app-closing-form',
  template: `
    <form
      tuiCardLarge
      appearance="floating"
      tuiForm="m"
      [formGroup]="form"
      (submit.prevent)="close()"
    >
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.stamp" />
        <hgroup tuiTitle>
          <h2>Close the {{ round.name }}</h2>
          <p tuiSubtitle>
            Records the round on the cap table at the closing date. Check each
            figure against the signed documents.
          </p>
        </hgroup>
      </header>
      <tui-textfield>
        <label tuiLabel>Financing name</label>
        <input tuiInput formControlName="financingName" />
      </tui-textfield>
      <fieldset>
        <tui-textfield>
          <label tuiLabel>Closing date</label>
          <input tuiInputDate formControlName="date" />
          <tui-calendar *tuiDropdown />
        </tui-textfield>
        <tui-textfield>
          <label tuiLabel>Currency</label>
          <input tuiInput formControlName="currency" />
        </tui-textfield>
      </fieldset>
      <fieldset>
        <tui-textfield>
          <label tuiLabel>Board approval</label>
          <input tuiInputDate formControlName="boardApproval" />
          <tui-calendar *tuiDropdown />
        </tui-textfield>
        <tui-textfield>
          <label tuiLabel>Stockholder approval</label>
          <input tuiInputDate formControlName="stockholderApproval" />
          <tui-calendar *tuiDropdown />
        </tui-textfield>
      </fieldset>
      <fieldset>
        <tui-textfield>
          <label tuiLabel>Seniority</label>
          <input tuiInput formControlName="seniority" />
        </tui-textfield>
        <tui-textfield>
          <label tuiLabel>Liquidation preference (×)</label>
          <input tuiInput formControlName="liquidationMultiple" />
        </tui-textfield>
      </fieldset>
      <tui-textfield
        tuiChevron
        [stringify]="className"
        [tuiTextfieldCleaner]="false"
      >
        <label tuiLabel>Converts one for one into</label>
        @let nativePicker =
          isMobile && hasDistinctOptionLabels(classIds(), className);
        @if (nativePicker) {
          <select
            tuiSelect
            formControlName="convertsTo"
            [items]="classIds()"
          ></select>
        } @else {
          <input tuiSelect formControlName="convertsTo" />
        }
        @if (!nativePicker) {
          <tui-data-list-wrapper *tuiDropdown [items]="classIds()" />
        }
      </tui-textfield>

      <ng-container formArrayName="classes">
        @for (cls of form.controls.classes.controls; track cls) {
          <fieldset [formGroupName]="$index">
            <legend>
              {{ $index ? 'Shadow series ' + $index : 'Round class' }}
            </legend>
            <tui-textfield>
              <label tuiLabel>Name</label>
              <input tuiInput formControlName="name" />
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel>Certificate prefix</label>
              <input tuiInput formControlName="prefix" />
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel>Original issue price</label>
              <input tuiInput formControlName="price" />
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel>Authorized shares</label>
              <input tuiInput formControlName="authorized" />
            </tui-textfield>
          </fieldset>
        }
      </ng-container>

      <ng-container formArrayName="issues">
        @for (issue of form.controls.issues.controls; track issue) {
          @let row = value().issues[$index]!;
          <fieldset [formGroupName]="$index">
            <legend>{{ issueLabel(row) }}</legend>
            @if (!row.stakeholderId && !row.securityId) {
              <tui-textfield>
                <label tuiLabel>Legal name</label>
                <input tuiInput formControlName="name" />
              </tui-textfield>
              <tui-textfield
                tuiChevron
                [stringify]="typeName"
                [tuiTextfieldCleaner]="false"
              >
                <label tuiLabel>Type</label>
                @if (isMobile) {
                  <select
                    tuiSelect
                    formControlName="stakeholderType"
                    [items]="types"
                  ></select>
                } @else {
                  <input tuiSelect formControlName="stakeholderType" />
                }
                @if (!isMobile) {
                  <tui-data-list-wrapper *tuiDropdown [items]="types" />
                }
              </tui-textfield>
            }
            <tui-textfield
              tuiChevron
              [stringify]="classKeyName"
              [tuiTextfieldCleaner]="false"
            >
              <label tuiLabel>Class</label>
              @let nativePicker =
                isMobile && hasDistinctOptionLabels(classKeys(), classKeyName);
              @if (nativePicker) {
                <select
                  tuiSelect
                  formControlName="classKey"
                  [items]="classKeys()"
                ></select>
              } @else {
                <input tuiSelect formControlName="classKey" />
              }
              @if (!nativePicker) {
                <tui-data-list-wrapper *tuiDropdown [items]="classKeys()" />
              }
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel>Shares</label>
              <input tuiInput formControlName="shares" />
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel>Price per share</label>
              <input tuiInput formControlName="price" />
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel>Certificate ID</label>
              <input tuiInput formControlName="customId" />
            </tui-textfield>
          </fieldset>
        }
      </ng-container>

      @if (form.controls.poolIncrease.enabled) {
        <tui-textfield>
          <label tuiLabel>Increase to {{ planName }}</label>
          <input tuiInput formControlName="poolIncrease" />
        </tui-textfield>
      }
      @let capacity = authorization();
      <tui-textfield>
        <label tuiLabel>New authorized shares</label>
        <input tuiInput formControlName="convertsToAuthorized" />
        <tui-icon [tuiTooltip]="authorizedHint" />
        <ng-template #authorizedHint>
          Authorized shares of {{ className(value().convertsTo) }} after the
          closing.
          @if (capacity) {
            Leave blank to keep {{ capacity.authorized | authorized }}.
          }
        </ng-template>
      </tui-textfield>
      @if (capacity?.needed; as needed) {
        <p>
          {{ needed | quantity }} to cover stock conversions and this class's
          plan reserves.
        </p>
      }

      @if (problem(); as problem) {
        <div tuiNotification appearance="warning">{{ problem }}</div>
      }
      @if (failure(); as failure) {
        <div tuiNotification appearance="negative">{{ failure }}</div>
      }
      <footer>
        <a tuiButton appearance="flat" [routerLink]="['/rounds', id]">Cancel</a>
        <button
          tuiButton
          [disabled]="!!problem() || saving()"
          [loading]="saving()"
        >
          Close the round
        </button>
      </footer>
    </form>
  `,
  styles: `
    :host {
      display: block;
      max-inline-size: 52rem;
    }
  `,
  imports: [
    AuthorizedPipe,
    QuantityPipe,
    ReactiveFormsModule,
    RouterLink,
    TuiButton,
    TuiButtonLoading,
    TuiCardLarge,
    TuiChevron,
    TuiDataListWrapper,
    TuiForm,
    TuiHeader,
    TuiIcon,
    TuiInput,
    TuiInputDate,
    TuiLabel,
    TuiNotification,
    TuiSelect,
    TuiTextfield,
    TuiTitle,
    TuiTooltip,
  ],
})
class ClosingForm {
  private readonly fb = inject(NonNullableFormBuilder)
  private readonly router = inject(Router)
  private readonly rounds = inject(RoundsService)
  private readonly capTable = inject(CapTableService)
  private readonly ledger = this.capTable.loadedLedger()

  protected readonly id = Number(
    inject(ActivatedRoute).snapshot.paramMap.get('id'),
  )
  protected readonly round = this.rounds.byId().get(this.id)!
  private readonly draft = closingDraft(
    this.ledger.package,
    this.round.model,
    this.round.name,
  )
  protected readonly planName = this.draft.pool
    ? (this.capTable.planNames().get(this.draft.pool.planId) ?? '')
    : ''
  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly hasDistinctOptionLabels = hasDistinctOptionLabels
  protected readonly saving = signal(false)
  protected readonly failure = signal('')
  protected readonly types = Object.keys(STAKEHOLDER_TYPES) as StakeholderType[]
  protected readonly typeName = (type: StakeholderType) =>
    STAKEHOLDER_TYPES[type]
  protected readonly classIds = computed(() => [
    ...this.capTable.stockClasses().keys(),
  ])
  protected readonly className = (id: string) =>
    this.capTable.classNames().get(id) ?? id

  protected readonly form = this.fb.group({
    financingName: [this.draft.financingName],
    date: [day(this.draft.date)],
    boardApproval: [day(this.draft.boardApproval)],
    stockholderApproval: [day(this.draft.stockholderApproval)],
    currency: [this.draft.currency],
    convertsTo: [this.draft.convertsTo],
    seniority: [this.draft.seniority],
    liquidationMultiple: [this.draft.liquidationMultiple],
    classes: this.fb.array(
      this.draft.classes.map(c => this.fb.group<ClosingClass>(c)),
    ),
    issues: this.fb.array(
      this.draft.issues.map(i =>
        this.fb.group({
          securityId: [i.securityId ?? ''],
          triggerId: [i.triggerId ?? ''],
          stakeholderId: [i.stakeholderId ?? ''],
          name: [i.name ?? ''],
          stakeholderType: [
            i.stakeholderType ?? ('INSTITUTION' as StakeholderType),
          ],
          classKey: [i.classKey],
          shares: [i.shares],
          price: [i.price],
          customId: [i.customId],
        }),
      ),
    ),
    poolIncrease: [
      { value: this.draft.pool?.increase ?? '', disabled: !this.draft.pool },
    ],
    convertsToAuthorized: [this.draft.convertsToAuthorized],
  })
  protected readonly value = toSignal(
    this.form.valueChanges.pipe(
      startWith(null),
      map(() => this.form.getRawValue()),
    ),
    { requireSync: true },
  )

  private readonly input = computed((): ClosingInput => {
    const v = this.value()
    return {
      financingName: v.financingName,
      date: v.date?.toJSON() ?? '',
      boardApproval: v.boardApproval?.toJSON() ?? '',
      stockholderApproval: v.stockholderApproval?.toJSON() ?? '',
      currency: v.currency,
      convertsTo: v.convertsTo,
      seniority: v.seniority,
      liquidationMultiple: v.liquidationMultiple,
      classes: v.classes,
      issues: v.issues.map(
        ({
          securityId,
          triggerId,
          stakeholderId,
          name,
          stakeholderType,
          ...rest
        }): ClosingIssue => ({
          ...rest,
          ...(securityId
            ? { securityId, triggerId: triggerId || undefined, stakeholderId }
            : stakeholderId
              ? { stakeholderId }
              : { name, stakeholderType }),
        }),
      ),
      pool: this.draft.pool
        ? { planId: this.draft.pool.planId, increase: v.poolIncrease }
        : null,
      convertsToAuthorized: v.convertsToAuthorized,
    }
  })

  protected readonly problem = computed(() => {
    let n = 0
    try {
      closeRound(
        this.ledger.package,
        this.draft,
        this.input(),
        () => `check-${++n}`,
      )
      return undefined
    } catch (error) {
      if (!(error instanceof EngineError)) throw error
      return error.message
    }
  })

  protected readonly authorization = computed(() =>
    convertsToAuthorization(this.ledger.package, this.input()),
  )

  protected readonly classKeys = computed(() =>
    this.value().classes.map(c => c.key),
  )
  protected readonly classKeyName = (key: string) =>
    this.value().classes.find(c => c.key === key)?.name ?? key

  protected issueLabel(row: {
    securityId: string
    stakeholderId: string
    name: string
  }) {
    const holder = row.stakeholderId
      ? (this.capTable.stakeholders().get(row.stakeholderId)?.name.legal_name ??
        row.stakeholderId)
      : row.name || 'New investor'
    const security =
      row.securityId && this.capTable.securities()?.get(row.securityId)
    return security ? `${holder}, converting ${security.customId}` : holder
  }

  protected async close() {
    if (this.problem() || this.saving()) return
    this.saving.set(true)
    this.failure.set('')
    try {
      await this.rounds.close(this.round, this.ledger.seq, this.input())
      await this.router.navigate(['/rounds', this.id])
    } catch (error) {
      this.failure.set((error as Error).message)
    } finally {
      this.saving.set(false)
    }
  }
}

@Component({
  template: `
    @let error = rounds.error() || capTable.error();
    @if (error) {
      <tui-block-status size="l">
        <h2>The closing couldn't be prepared</h2>
        <span>{{ error }}</span>
      </tui-block-status>
    } @else if (!capTable.package() || !rounds.rounds()) {
      <tui-loader size="l" />
    } @else if (problem(); as problem) {
      <tui-block-status size="l">
        <h2>This pro forma can't be closed</h2>
        <span>{{ problem }}</span>
        <a tuiButton appearance="flat" [routerLink]="['/rounds', id()]">
          Back to the pro forma
        </a>
      </tui-block-status>
    } @else {
      @for (key of [id()]; track key) {
        <app-closing-form />
      }
    }
  `,
  imports: [ClosingForm, RouterLink, TuiBlockStatus, TuiButton, TuiLoader],
})
export default class CloseRound {
  protected readonly capTable = inject(CapTableService)
  protected readonly rounds = inject(RoundsService)

  public readonly id = input('')

  protected readonly problem = computed(() => {
    const round = this.rounds.byId().get(Number(this.id()))
    const pkg = this.capTable.package()
    if (!round) return 'There is no such pro forma.'
    if (round.closedSeq !== null) return 'It has already closed.'
    if (!round.current) return 'It was made for a previous cap table.'
    try {
      if (pkg) closingDraft(pkg, round.model, round.name)
      return undefined
    } catch (error) {
      if (!(error instanceof EngineError)) throw error
      return error.message
    }
  })
}
