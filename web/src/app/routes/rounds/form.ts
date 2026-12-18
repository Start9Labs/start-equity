import { Component, computed, inject, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import { ActivatedRoute, Router } from '@angular/router'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import {
  dec,
  EngineError,
  isIsoDate,
  issuanceOf,
  packageCurrency,
  snapshot,
} from '@start-equity/engine'
import {
  type ConvertiblesIn,
  emptyRoundModel,
  proForma,
  type RoundConvertible,
  type RoundInvestor,
  type RoundModel,
  roundTerms,
} from '@start-equity/engine/round'
import { TuiTable } from '@taiga-ui/addon-table'
import { TuiDay, tuiMarkControlAsTouchedAndValidate } from '@taiga-ui/cdk'
import {
  TuiButton,
  TuiDialogService,
  TuiError,
  TuiIcon,
  TuiInput,
  TuiLabel,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
} from '@taiga-ui/core'
import {
  TUI_CONFIRM,
  TuiBadge,
  TuiButtonLoading,
  TuiChevron,
  TuiDataListWrapper,
  TuiInputDate,
  TuiSelect,
  TuiTabs,
  TuiTooltip,
} from '@taiga-ui/kit'
import {
  TuiBlockStatus,
  TuiCardLarge,
  TuiForm,
  TuiHeader,
} from '@taiga-ui/layout'
import { filter, map, startWith } from 'rxjs'
import { Documents } from '../../components/documents'
import { InfoCard, type InfoGroup } from '../../components/info-card'
import { hasDistinctOptionLabels } from '../../components/select-labels'
import {
  formatMoney,
  formatOwnership,
  formatQuantity,
  MoneyPipe,
  OwnershipPipe,
  QuantityPipe,
} from '../../pipes/format'
import { CapTableService, ledgerToday } from '../../services/cap-table.service'
import { RoundsService } from '../../services/rounds.service'
import { CONVERTIBLE_TERMS_DIALOG, type ConvertibleData } from './convertible'
import { BASIS, CONVERTIBLES_IN, roundMoney, TERMS } from './labels'
import { LATER_CLOSING, type LaterClosingData } from './later'
import { purchaserRows } from './purchasers'
import { required } from '../../components/validators'

const day = (date: string) => (isIsoDate(date) ? TuiDay.jsonParse(date) : null)

@Component({
  selector: 'app-round-form',
  template: `
    <form
      tuiCardLarge
      appearance="floating"
      tuiForm="m"
      [formGroup]="form"
      (submit.prevent)="save()"
    >
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.calculator" />
        <hgroup tuiTitle>
          <h2>{{ saved ? 'Pro forma' : 'New pro forma' }}</h2>
          <p tuiSubtitle>
            A priced round modeled on the cap table at its closing date. Nothing
            here changes the ledger.
          </p>
        </hgroup>
      </header>
      <tui-textfield>
        <label tuiLabel>Name</label>
        <input tuiInput formControlName="name" />
      </tui-textfield>
      <tui-error formControlName="name" />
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
          <label tuiLabel>Pre-money valuation</label>
          <input tuiInput formControlName="preMoneyValuation" />
        </tui-textfield>
        <tui-textfield>
          <label tuiLabel>New money</label>
          <input tuiInput formControlName="newMoney" />
        </tui-textfield>
      </fieldset>
      <tui-textfield
        tuiChevron
        [stringify]="convertiblesInLabel"
        [tuiTextfieldCleaner]="false"
      >
        <label tuiLabel>SAFE and note shares</label>
        @if (isMobile) {
          <select
            tuiSelect
            formControlName="convertiblesIn"
            [items]="convertiblesIn"
          ></select>
        } @else {
          <input tuiSelect formControlName="convertiblesIn" />
        }
        <tui-icon
          tuiTooltip="Whether shares from converting SAFEs and notes count in the pre-money capitalization that sets the round's price"
        />
        @if (!isMobile) {
          <tui-data-list-wrapper *tuiDropdown [items]="convertiblesIn" />
        }
      </tui-textfield>
      <tui-textfield
        tuiChevron
        [stringify]="planName"
        [tuiTextfieldCleaner]="false"
      >
        <label tuiLabel>Option pool</label>
        @let nativePicker =
          isMobile && hasDistinctOptionLabels(planIds(), planName);
        @if (nativePicker) {
          <select
            tuiSelect
            formControlName="planId"
            [items]="planIds()"
          ></select>
        } @else {
          <input tuiSelect formControlName="planId" />
        }
        @if (!nativePicker) {
          <tui-data-list-wrapper *tuiDropdown [items]="planIds()" />
        }
      </tui-textfield>
      @if (value().planId) {
        <fieldset>
          <tui-textfield>
            <label tuiLabel>Available after the round (%)</label>
            <input tuiInput formControlName="target" />
          </tui-textfield>
          <tui-textfield>
            <label tuiLabel>Promised options</label>
            <input tuiInput formControlName="promised" />
          </tui-textfield>
        </fieldset>
      }

      <ng-container formArrayName="investors">
        @for (investor of form.controls.investors.controls; track investor) {
          <fieldset [formGroupName]="$index">
            <legend>
              Investor {{ $index + 1 }}
              <button
                tuiIconButton
                appearance="icon"
                size="xs"
                type="button"
                iconStart="@tui.x"
                [disabled]="historical"
                (click)="form.controls.investors.removeAt($index)"
              >
                Remove investor {{ $index + 1 }}
              </button>
            </legend>
            <tui-textfield
              tuiChevron
              [stringify]="investorName"
              [tuiTextfieldCleaner]="false"
            >
              <label tuiLabel>Investor</label>
              @let nativePicker =
                isMobile &&
                hasDistinctOptionLabels(investorIds(), investorName);
              @if (nativePicker) {
                <select
                  tuiSelect
                  formControlName="stakeholderId"
                  [items]="investorIds()"
                ></select>
              } @else {
                <input tuiSelect formControlName="stakeholderId" />
              }
              @if (!nativePicker) {
                <tui-data-list-wrapper *tuiDropdown [items]="investorIds()" />
              }
            </tui-textfield>
            @if (!value().investors[$index]?.stakeholderId) {
              <tui-textfield>
                <label tuiLabel>New investor's name</label>
                <input tuiInput formControlName="name" />
              </tui-textfield>
            }
            <tui-textfield>
              <label tuiLabel>Investment</label>
              <input tuiInput formControlName="amount" />
            </tui-textfield>
          </fieldset>
        }
      </ng-container>
      <div>
        <button
          tuiButton
          appearance="flat"
          size="s"
          type="button"
          iconStart="@tui.plus"
          [disabled]="historical"
          (click)="addInvestor()"
        >
          Name an investor
        </button>
      </div>

      @if (error(); as error) {
        <div tuiNotification appearance="negative">{{ error }}</div>
      }
      @if (closed) {
        <div tuiNotification appearance="positive">
          Closed on the cap table. Its inputs stay as they were saved.
        </div>
      } @else if (historical) {
        <div tuiNotification appearance="warning">
          This pro forma was made for a previous cap table.
        </div>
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
            Delete
          </button>
        }
        @if (financingId; as financingId) {
          <button
            tuiButton
            appearance="secondary"
            type="button"
            (click)="addClosing(financingId)"
          >
            Add a later closing
          </button>
        }
        @if (!historical) {
          <button
            tuiButton
            [appearance]="saved ? 'secondary' : 'primary'"
            [disabled]="!!pending()"
            [loading]="pending() === 'saving'"
          >
            Save
          </button>
        }
        @if (saved && !historical) {
          <button
            tuiButton
            type="button"
            [disabled]="!!pending() || unsaved() || !outcome()?.result"
            (click)="closeRound(saved.id)"
          >
            {{ unsaved() ? 'Save before closing' : 'Close the round' }}
          </button>
        }
      </footer>
    </form>
    @if (financingId; as financingId) {
      <app-documents [target]="{ kind: 'financing', financingId }" />
    }

    @let result = outcome()?.result;
    @if (outcome()?.problem; as problem) {
      <div tuiNotification appearance="warning">{{ problem }}</div>
    }
    @if (result) {
      <section [appInfoCard]="results()"></section>
    }
    @if (!historical || convertibles().length) {
      <div tuiCardLarge="compact" appearance="floating">
        @if (historical) {
          <header tuiHeader="body-l">
            <h3 tuiTitle>Saved convertibles</h3>
          </header>
        } @else {
          <tui-tabs [(activeItemIndex)]="tab">
            <button tuiTab>Pro forma</button>
            <button tuiTab>Purchasers</button>
          </tui-tabs>
        }
        @if (!historical && tab() === 0) {
          @if (result) {
            <table tuiTable class="g-table">
              <thead>
                <tr>
                  <th tuiTh>Holder</th>
                  <th tuiTh class="g-num">Fully diluted now</th>
                  <th tuiTh class="g-num">Now</th>
                  <th tuiTh class="g-num">New shares</th>
                  <th tuiTh class="g-num">After the round</th>
                  <th tuiTh class="g-num">After</th>
                </tr>
              </thead>
              <tbody>
                @for (
                  row of result.rows;
                  track row.pool
                    ? 'pool'
                    : row.stakeholderId
                      ? 'holder-' + row.stakeholderId
                      : 'other-' + row.name
                ) {
                  <tr>
                    <td tuiTd>
                      {{
                        row.stakeholderId
                          ? stakeholderName(row.stakeholderId)
                          : row.name
                      }}
                    </td>
                    <td tuiTd class="g-num" data-label="Fully diluted now">
                      {{ row.before | quantity }}
                    </td>
                    <td tuiTd class="g-num" data-label="Now">
                      {{ row.beforeShare | ownership }}
                    </td>
                    <td tuiTd class="g-num" data-label="New shares">
                      {{ row.added | quantity: '–' }}
                    </td>
                    <td tuiTd class="g-num" data-label="After the round">
                      {{ row.after | quantity }}
                    </td>
                    <td tuiTd class="g-num" data-label="After">
                      {{ row.afterShare | ownership }}
                    </td>
                  </tr>
                }
              </tbody>
              <tfoot>
                <tr>
                  <td tuiTd>Total</td>
                  <td tuiTd class="g-num" data-label="Fully diluted now">
                    {{ result.fullyDilutedBefore | quantity }}
                  </td>
                  <td tuiTd class="_empty"></td>
                  <td tuiTd class="g-num" data-label="New shares">
                    {{
                      result.postMoneyShares.minus(result.fullyDilutedBefore)
                        | quantity
                    }}
                  </td>
                  <td tuiTd class="g-num" data-label="After the round">
                    {{ result.postMoneyShares | quantity }}
                  </td>
                  <td tuiTd class="_empty"></td>
                </tr>
              </tfoot>
            </table>
          } @else {
            <tui-block-status>
              Enter valid terms to see the pro forma.
            </tui-block-status>
          }
        } @else {
          <table tuiTable class="g-table">
            <thead>
              <tr>
                <th tuiTh>Purchaser</th>
                <th tuiTh>Terms</th>
                <th tuiTh class="g-num">Amount</th>
                @if (historical) {
                  <th tuiTh class="g-num">Valuation cap</th>
                  <th tuiTh class="g-num">Discount (%)</th>
                } @else {
                  <th tuiTh>Price from</th>
                  <th tuiTh class="g-num">Price per share</th>
                  <th tuiTh class="g-num">Shares</th>
                  <th tuiTh></th>
                }
              </tr>
            </thead>
            <tbody>
              @for (row of purchasers(); track row.key) {
                <tr>
                  <td tuiTd>
                    {{ row.name }}
                    @if (row.holder) {
                      <span tuiSubtitle>{{ row.holder }}</span>
                    }
                  </td>
                  <td tuiTd data-label="Terms">
                    {{
                      row.terms ? terms[row.terms] : row.edit ? '' : 'New money'
                    }}
                    @if (row.mfn) {
                      <span tuiBadge appearance="info">MFN</span>
                    }
                    @if (row.left) {
                      <span tuiBadge appearance="neutral">Left out</span>
                    }
                    @if (row.stale) {
                      <span tuiBadge appearance="warning">Not outstanding</span>
                    }
                  </td>
                  <td tuiTd class="g-num" data-label="Amount">
                    {{ historical ? row.edit?.amount : (row.amount | money) }}
                  </td>
                  @if (historical) {
                    <td tuiTd class="g-num" data-label="Valuation cap">
                      {{ row.edit?.cap }}
                    </td>
                    <td tuiTd class="g-num" data-label="Discount (%)">
                      {{ row.edit?.discount }}
                    </td>
                  } @else {
                    <td tuiTd data-label="Price from">
                      {{ row.basis ? basis[row.basis] : '' }}
                    </td>
                    <td tuiTd class="g-num" data-label="Price per share">
                      {{ row.price | money }}
                    </td>
                    <td tuiTd class="g-num" data-label="Shares">
                      {{ row.shares | quantity: '–' }}
                    </td>
                    <td tuiTd>
                      @if (row.edit; as edit) {
                        <button
                          tuiIconButton
                          appearance="icon"
                          size="xs"
                          iconStart="@tui.pencil"
                          type="button"
                          (click)="editConvertible(edit, row.modelIndex)"
                        >
                          Edit {{ row.name }}'s terms
                        </button>
                      }
                    </td>
                  }
                </tr>
              }
            </tbody>
          </table>
          @if (!historical) {
            <button
              tuiButton
              appearance="flat"
              size="s"
              type="button"
              iconStart="@tui.plus"
              (click)="editConvertible({ include: true })"
            >
              Add a convertible
            </button>
          }
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }

    form {
      max-inline-size: 44rem;
    }
  `,
  imports: [
    Documents,
    MoneyPipe,
    OwnershipPipe,
    QuantityPipe,
    InfoCard,
    ReactiveFormsModule,
    TuiBadge,
    TuiBlockStatus,
    TuiButton,
    TuiButtonLoading,
    TuiCardLarge,
    TuiChevron,
    TuiDataListWrapper,
    TuiError,
    TuiForm,
    TuiHeader,
    TuiIcon,
    TuiInput,
    TuiInputDate,
    TuiLabel,
    TuiNotification,
    TuiSelect,
    TuiTable,
    TuiTabs,
    TuiTextfield,
    TuiTitle,
    TuiTooltip,
  ],
})
export class RoundForm {
  private readonly router = inject(Router)
  private readonly fb = inject(NonNullableFormBuilder)
  private readonly dialogs = inject(TuiDialogService)
  private readonly rounds = inject(RoundsService)
  private readonly capTable = inject(CapTableService)
  private readonly basedOn = this.capTable.loadedLedger().seq

  protected readonly saved = this.rounds
    .byId()
    .get(Number(inject(ActivatedRoute).snapshot.paramMap.get('id')))

  protected readonly closed = this.saved?.closedSeq != null
  /** A replaced cap table's IDs name nothing in the current one. */
  private readonly foreign = this.saved?.current === false
  protected readonly historical = this.foreign || this.closed
  protected readonly financingId =
    this.closed && !this.foreign ? this.saved?.financingId : null
  private readonly owningPackage = computed(() =>
    this.historical ? undefined : this.capTable.package(),
  )

  private readonly initial =
    this.saved?.model ??
    emptyRoundModel(packageCurrency(this.capTable.package()!), ledgerToday())
  private revision = this.saved?.revision

  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly hasDistinctOptionLabels = hasDistinctOptionLabels
  protected readonly basis = BASIS
  protected readonly terms = TERMS
  protected readonly tab = signal(0)
  protected readonly pending = signal<'saving' | 'deleting' | null>(null)
  protected readonly error = signal('')
  protected readonly convertibles = signal(this.initial.convertibles)
  protected readonly convertiblesIn = Object.keys(
    CONVERTIBLES_IN,
  ) as ConvertiblesIn[]
  protected readonly convertiblesInLabel = (value: ConvertiblesIn) =>
    CONVERTIBLES_IN[value]
  private readonly duplicateNames = computed(() => {
    const names = new Set<string>()
    const duplicates = new Set<string>()
    for (const {
      name: { legal_name: name },
    } of this.capTable.stakeholders().values()) {
      if (names.has(name)) duplicates.add(name)
      names.add(name)
    }
    return duplicates
  })
  protected readonly stakeholderName = (id: string) =>
    this.foreign
      ? id
      : (this.capTable.stakeholders().get(id)?.name.legal_name ?? id)
  protected readonly investorName = (id: string) => {
    if (!id) return 'New investor'
    if (this.foreign) return id
    const name = this.stakeholderName(id)
    return this.duplicateNames().has(name) ? `${name} (${id})` : name
  }
  protected readonly investorIds = computed(() => [
    '',
    ...[...this.capTable.stakeholders().keys()].sort((a, b) =>
      this.investorName(a).localeCompare(this.investorName(b)),
    ),
  ])
  protected readonly planIds = computed(() => [
    '',
    ...this.capTable.stockPlans().keys(),
  ])
  protected readonly planName = (id: string) =>
    !id
      ? 'No target'
      : this.foreign
        ? id
        : (this.capTable.planNames().get(id) ?? id)

  protected readonly form = this.fb.group({
    name: [this.saved?.name ?? '', required('Name')],
    date: [day(this.initial.date)],
    currency: [this.initial.currency],
    preMoneyValuation: [this.initial.preMoneyValuation],
    newMoney: [this.initial.newMoney],
    convertiblesIn: [this.initial.convertiblesIn],
    planId: [this.initial.pool?.planId ?? ''],
    target: [this.initial.pool?.target ?? ''],
    promised: [this.initial.pool?.promised ?? ''],
    investors: this.fb.array(
      this.initial.investors.map(i => this.investorGroup(i)),
    ),
  })
  protected readonly value = toSignal(
    this.form.valueChanges.pipe(
      startWith(null),
      map(() => this.form.getRawValue()),
    ),
    { requireSync: true },
  )

  private readonly model = computed((): RoundModel => {
    const {
      date,
      planId,
      target,
      promised,
      investors,
      name: _,
      ...rest
    } = this.value()
    return {
      ...rest,
      date: date?.toJSON() ?? '',
      pool: planId ? { planId, target, promised } : null,
      investors,
      convertibles: this.convertibles(),
    }
  })

  private readonly edit = computed(() => ({
    name: this.value().name,
    model: this.model(),
  }))
  private readonly lastSaved = signal(JSON.stringify(this.edit()))
  protected readonly unsaved = computed(
    () => JSON.stringify(this.edit()) !== this.lastSaved(),
  )

  private readonly closingDate = computed(() => this.value().date?.toJSON())
  private readonly datedLedger = computed(() => {
    const pkg = this.owningPackage()
    const date = this.closingDate()
    if (!pkg || !isIsoDate(date)) return undefined
    try {
      return snapshot(pkg, date)
    } catch (error) {
      if (!(error instanceof EngineError)) throw error
      return undefined
    }
  })

  protected readonly outcome = computed(() => {
    const pkg = this.owningPackage()
    const model = this.model()
    if (!pkg || !model.preMoneyValuation || !model.newMoney) return undefined
    try {
      return { result: proForma(pkg, model), problem: '' }
    } catch (error) {
      if (!(error instanceof EngineError)) throw error
      return { result: undefined, problem: error.message }
    }
  })

  protected readonly results = computed((): InfoGroup[] => {
    const result = this.outcome()?.result
    if (!result) return []
    const { currency, poolAfter, poolIncrease, poolShare } = result
    const planId = this.value().planId
    const poolName = planId ? this.planName(planId) : 'Option pool'
    return [
      {
        heading: 'Result',
        rows: [
          {
            label: 'Price per share',
            value: roundMoney(currency, result.price),
          },
          {
            label: 'Pre-money valuation at that price',
            value: roundMoney(currency, result.impliedPreMoney, 0),
          },
          {
            label: 'Post-money valuation',
            value: roundMoney(currency, result.postMoneyValuation, 0),
          },
          {
            label: 'Post-money fully diluted shares',
            value: formatQuantity(result.postMoneyShares),
          },
          {
            label: `${poolName} after the round`,
            value: poolIncrease.isZero()
              ? formatQuantity(poolAfter)
              : `${formatQuantity(poolAfter)}, up ${formatQuantity(poolIncrease)}`,
          },
          {
            label: result.promised.isZero()
              ? 'Available in the pool'
              : 'Available beyond promised options',
            value: formatOwnership(poolShare),
          },
        ],
      },
    ]
  })

  protected readonly purchasers = computed(() => {
    const pkg = this.owningPackage()
    return purchaserRows(
      this.convertibles(),
      this.stakeholderName,
      pkg
        ? {
            pkg,
            state: this.datedLedger(),
            result: this.outcome()?.result,
          }
        : undefined,
    )
  })

  constructor() {
    if (this.historical) this.form.disable()
  }

  protected closeRound(id: number) {
    return this.router.navigate(['/rounds', id, 'close'])
  }

  protected addClosing(financingId: string) {
    this.dialogs
      .open(LATER_CLOSING, {
        data: { financingId } satisfies LaterClosingData,
        size: 'l',
      })
      .subscribe()
  }

  private investorGroup(investor?: RoundInvestor) {
    return this.fb.group({
      stakeholderId: [investor?.stakeholderId ?? ''],
      name: [investor?.name ?? ''],
      amount: [investor?.amount ?? ''],
    })
  }

  protected addInvestor() {
    this.form.controls.investors.push(this.investorGroup())
  }

  protected editConvertible(row: RoundConvertible, index?: number) {
    const pkg = this.owningPackage()
    if (!pkg) return
    const issuance = row.securityId
      ? issuanceOf(pkg, row.securityId)
      : undefined
    const recorded =
      issuance?.object_type === 'TX_CONVERTIBLE_ISSUANCE'
        ? roundTerms(issuance)
        : undefined
    const data: ConvertibleData = {
      row,
      canRemove: index !== undefined,
      label: issuance?.custom_id ?? row.securityId,
      recorded: row.securityId
        ? {
            terms: recorded?.terms ? TERMS[recorded.terms] : 'Not recorded',
            amount: 'what is outstanding, with interest',
            cap: recorded?.mechanism.conversion_valuation_cap
              ? formatMoney(recorded.mechanism.conversion_valuation_cap, 0)
              : 'none',
            discount: recorded?.mechanism.conversion_discount
              ? formatOwnership(dec(recorded.mechanism.conversion_discount))
              : 'none',
          }
        : undefined,
    }
    this.dialogs
      .open<RoundConvertible | null>(CONVERTIBLE_TERMS_DIALOG, { data })
      .subscribe(edited => {
        this.convertibles.update(rows => {
          if (index === undefined) return edited ? [...rows, edited] : rows
          return rows.flatMap((value, i) =>
            i !== index ? [value] : edited ? [edited] : [],
          )
        })
      })
  }

  protected save() {
    tuiMarkControlAsTouchedAndValidate(this.form)
    if (this.form.invalid || this.historical) return
    return this.run('saving', async () => {
      const submitted = this.edit()
      const { id, revision } = await this.rounds.save(
        this.basedOn,
        submitted,
        this.saved && { id: this.saved.id, revision: this.revision! },
      )
      this.lastSaved.set(JSON.stringify(submitted))
      this.revision = revision
      if (!this.saved) await this.router.navigate(['/rounds', id])
    })
  }

  protected remove() {
    const round = this.saved
    if (!round) return
    this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: 'Delete this pro forma?',
        size: 's',
        data: {
          content: 'The model is removed without changing the ledger.',
          yes: 'Delete',
          no: 'Keep',
          appearance: ['primary-destructive', 'flat'],
        },
      })
      .pipe(filter(Boolean))
      .subscribe(() =>
        this.run('deleting', async () => {
          await this.rounds.remove(round.id, this.revision!)
          await this.router.navigate(['/rounds'])
        }),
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
