import { TitleCasePipe } from '@angular/common'
import {
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
  type TemplateRef,
} from '@angular/core'
import { RouterLink } from '@angular/router'
import {
  canOfferRetraction,
  conversionTarget,
  dec,
  isIsoDisqualificationComment,
  isReversible,
  isSar,
  MODIFICATION_REASONS,
  recordedConditions,
  type DocumentTarget,
  type SecurityTransaction,
  type SecurityView,
} from '@start-equity/engine'
import { TuiTable } from '@taiga-ui/addon-table'
import {
  TuiButton,
  TuiDataList,
  TuiDialogService,
  TuiDropdown,
  TuiExpand,
  TuiIcon,
  TuiLink,
  TuiLoader,
  TuiNotification,
  TuiNotificationService,
  TuiTitle,
} from '@taiga-ui/core'
import { TUI_CONFIRM, TuiBadge, TuiButtonLoading } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import {
  certificateRepurchaseTerms,
  describeRepurchaseTerms,
  repurchaseRights,
  type OpenRepurchaseRight,
} from '@start-equity/engine/repurchase'
import { filter } from 'rxjs'
import { changeLines } from '../../components/changes'
import { DOCUMENTS, Documents } from '../../components/documents'
import { Iso } from '../../components/iso'
import { rightText } from '../../components/repurchase-right'
import { REPURCHASE_TERMS } from '../../components/repurchase-terms'
import { Tiles, type Tile } from '../../components/tiles'
import { formatMoney, formatQuantity, QuantityPipe } from '../../pipes/format'
import {
  KindPipe,
  StatusAppearancePipe,
  transactionAttachmentLabel,
  TransactionTypePipe,
} from '../../pipes/labels'
import { ApiService } from '../../services/api.service'
import { CapTableService, ledgerToday } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'
import { ExercisesService } from '../../services/exercises.service'
import { UsersService } from '../../services/users.service'
import { INVITE } from '../users/invite'
import { LIFECYCLE } from './lifecycle'
import { REQUEST_EXERCISE } from './request-exercise'
import { RECORD, type RecordAction } from './record'

type MenuAction = RecordAction | 'accept' | 'retract'

const MENU: [MenuAction, string][] = [
  ['accept', 'Acceptance'],
  ['transfer', 'Transfer'],
  ['repurchase', 'Repurchase'],
  ['cancel', 'Cancellation'],
  ['convert', 'Conversion'],
  ['exercise', 'Exercise'],
  ['accelerate', 'Vesting acceleration'],
  ['vesting', 'Vesting start or event'],
  ['retract', 'Retraction'],
]

@Component({
  template: `
    @if (security(); as security) {
      <header tuiHeader>
        <hgroup tuiTitle>
          <h2>
            {{ security.customId }}
            <span tuiBadge [appearance]="security.status | statusAppearance">
              {{ security.status | titlecase }}
            </span>
          </h2>
          <span tuiSubtitle>
            {{ security.kind | kind }} held by
            <a tuiLink [routerLink]="['/stakeholders', security.stakeholderId]">
              {{ holder() }}
            </a>
            · issued {{ security.date }} ·
            {{
              security.accepted
                ? 'accepted ' + security.accepted
                : 'not accepted'
            }}
            @if (security.earlyExercisable) {
              · early exercisable
            }
            @if (security.vestsWith; as grant) {
              · vests with
              <a tuiLink [routerLink]="['/securities', grant.id]">
                {{ grant.customId }}
              </a>
            }
          </span>
        </hgroup>
        @let pending = security.awaitingAcceptance;
        @let admin = session.user()?.role === 'admin';
        @let mine = service.ownStakeholder() === security.stakeholderId;
        @let basedOn = service.viewSeq();
        @let todayView = service.asOf() === today;
        @let canExercise =
          mine &&
          exercises.latest(security.id)?.status !== 'pending' &&
          security.exerciseTerms;
        @let ownAction = mine && (pending || canExercise);
        @if (admin || ownAction) {
          <aside tuiAccessories>
            @if (admin) {
              <a
                tuiButton
                appearance="secondary"
                size="s"
                [routerLink]="['/securities', security.id, 'modify']"
              >
                Modify
              </a>
              @if (actions().length) {
                <button
                  tuiButton
                  appearance="secondary"
                  size="s"
                  tuiDropdown
                  tuiDropdownAlign="end"
                  tuiDropdownAuto
                >
                  Record
                  <tui-data-list *tuiDropdown="let close" (click)="close()">
                    @for (item of actions(); track item[0]) {
                      <button tuiOption (click)="record(security, item[0])">
                        {{ item[1] }}
                      </button>
                    }
                  </tui-data-list>
                </button>
              }
              @if (
                pending &&
                !mine &&
                todayView &&
                basedOn != null &&
                users.users()
              ) {
                @let linked = users.byStakeholder().has(security.stakeholderId);
                <button
                  tuiButton
                  appearance="secondary"
                  size="s"
                  iconStart="@tui.mail"
                  [loading]="sendingReminder()"
                  (click)="
                    linked
                      ? remindToAccept(security.id, basedOn, reminderFailure)
                      : inviteToAccept(security.stakeholderId)
                  "
                >
                  {{ linked ? 'Ask to accept' : 'Invite to accept' }}
                </button>
              }
            }
            @if (ownAction && todayView && basedOn != null) {
              @if (canExercise) {
                <button
                  tuiButton
                  appearance="secondary"
                  size="s"
                  (click)="requestExercise(security, canExercise, basedOn)"
                >
                  Exercise
                </button>
              }
              @if (pending) {
                <button tuiButton size="s" (click)="accept(security, basedOn)">
                  Accept
                </button>
              }
            } @else if (ownAction && !admin) {
              <a
                tuiButton
                size="s"
                [routerLink]="[]"
                [queryParams]="{ asOf: today }"
              >
                View today
              </a>
            }
          </aside>
        }
      </header>
      @if (exercises.latest(security.id); as request) {
        @if (request.status === 'pending') {
          <div tuiNotification appearance="info">
            {{ mine ? 'You' : request.requestedBy }} asked on
            {{ request.requestedAt.slice(0, 10) }} to exercise
            {{ request.quantity | quantity }} options, paying by
            {{ request.payment }}.
            @if (admin) {
              <a tuiLink routerLink="/exercises">Review it</a>
            } @else if (mine) {
              The company will review it.
            }
          </div>
        } @else if (mine && request.status === 'approved') {
          <div tuiNotification appearance="positive">
            The company approved your request of
            {{ request.requestedAt.slice(0, 10) }}.
          </div>
        } @else if (mine && request.status === 'rejected') {
          <div tuiNotification appearance="negative">
            The company rejected your request of
            {{ request.requestedAt.slice(0, 10) }}: {{ request.reason }}
          </div>
        }
      }
      <section [appTiles]="tiles()"></section>

      @if (repurchase(); as terms) {
        @let staffAdmin = session.user()?.role === 'admin';
        <div tuiCardLarge="compact" appearance="floating">
          <header tuiHeader="body-l">
            <tui-icon icon="@tui.hand-coins" />
            <h3 tuiTitle>
              Repurchase terms
              <span tuiSubtitle>{{ terms.summary }}</span>
            </h3>
            @if (staffAdmin) {
              <aside tuiAccessories>
                <button
                  tuiButton
                  appearance="secondary"
                  size="s"
                  (click)="editTerms(security)"
                >
                  Change
                </button>
              </aside>
            }
          </header>
          @for (right of terms.rights; track right.shares) {
            <p class="right">
              {{ rightText(right) }}
              @if (staffAdmin && right.asOf <= today) {
                @if (right.recordProblem; as problem) {
                  <small>{{ problem }}.</small>
                } @else if (!right.problem) {
                  <button
                    tuiButton
                    appearance="secondary"
                    size="s"
                    (click)="recordRight(security, right)"
                  >
                    Record
                  </button>
                }
              }
            </p>
          }
        </div>
      }

      <app-documents [target]="documentTarget()" />
      @if (security.isIso && security.status !== 'retracted') {
        <article
          appIso
          [securityId]="security.id"
          [stakeholderId]="security.stakeholderId"
        ></article>
      }

      @if (log.error()) {
        <div tuiNotification appearance="negative">
          The changes couldn't be loaded.
        </div>
      } @else if (changes().length) {
        <div tuiCardLarge="compact" appearance="floating">
          <header tuiHeader="body-l">
            <tui-icon icon="@tui.file-pen-line" />
            <h3 tuiTitle>Changes</h3>
          </header>
          <table tuiTable class="g-table">
            <thead>
              <tr>
                <th tuiTh>Saved</th>
                <th tuiTh>Effective</th>
                <th tuiTh>By</th>
                <th tuiTh>Reason</th>
                <th tuiTh>What changed</th>
              </tr>
            </thead>
            <tbody>
              @for (change of changes(); track change.id) {
                <tr>
                  <td tuiTd class="g-nowrap">{{ change.at }}</td>
                  <td tuiTd class="g-nowrap" data-label="Effective">
                    {{ change.effective ?? '–' }}
                  </td>
                  <td tuiTd data-label="By">{{ change.username ?? '–' }}</td>
                  <td tuiTd data-label="Reason">
                    <div class="g-wrap">
                      {{ change.reason }}
                      @if (change.note) {
                        <div class="note">{{ change.note }}</div>
                      }
                    </div>
                  </td>
                  <td tuiTd data-label="What changed">
                    <div class="g-wrap">
                      @for (line of change.lines; track $index) {
                        <div>{{ line }}</div>
                      }
                    </div>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }

      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.history" />
          <h3 tuiTitle>History</h3>
        </header>
        <table tuiTable class="g-table">
          @let full = service.snapshot();
          @let attachments = admin || documented();
          <thead>
            <tr>
              <th tuiTh>Date</th>
              <th tuiTh>Transaction</th>
              <th tuiTh class="g-num">Amount</th>
              @if (full) {
                <th tuiTh>Details</th>
              }
              <th tuiTh>Related</th>
              @if (attachments) {
                <th tuiTh></th>
              }
            </tr>
          </thead>
          <tbody>
            @for (row of history(); track row.id) {
              <tr>
                <td tuiTd class="g-nowrap">{{ row.date }}</td>
                <td tuiTd data-label="Transaction">
                  {{ row.objectType | transactionType }}
                </td>
                <td tuiTd class="g-num" data-label="Amount">
                  {{ row.amount }}
                </td>
                @if (full) {
                  <td tuiTd data-label="Details">{{ row.details }}</td>
                }
                <td tuiTd data-label="Related">
                  @for (link of row.related; track link.id) {
                    <a tuiLink [routerLink]="['/securities', link.id]">
                      {{ link.label }}
                    </a>
                    @if (!$last) {
                      <ng-container>,&ngsp;</ng-container>
                    }
                  }
                </td>
                @if (attachments) {
                  <td
                    tuiTd
                    class="g-num"
                    [class._empty]="!admin && !row.documentCount"
                  >
                    @if (row.documentCount; as count) {
                      <button
                        tuiButton
                        appearance="flat"
                        size="xs"
                        iconStart="@tui.paperclip"
                        [attr.aria-label]="
                          count + (count === 1 ? ' document' : ' documents')
                        "
                        (click)="openDocuments(security, row)"
                      >
                        {{ count }}
                      </button>
                    } @else if (admin && row.documentCount === 0) {
                      <button
                        tuiIconButton
                        appearance="flat"
                        size="xs"
                        iconStart="@tui.paperclip"
                        (click)="openDocuments(security, row)"
                      >
                        Attach documents
                      </button>
                    }
                    @if (admin && row.reversible) {
                      <button
                        tuiButton
                        appearance="flat"
                        size="xs"
                        (click)="reverse(security, row)"
                      >
                        Reverse
                      </button>
                    }
                  </td>
                }
              </tr>
            }
          </tbody>
        </table>
      </div>

      @if (security.schedule.length > 1) {
        <div tuiCardLarge="compact" appearance="floating">
          <header tuiHeader="body-l">
            <tui-icon icon="@tui.calendar-clock" />
            <hgroup tuiTitle>
              <h3>Vesting schedule</h3>
              @if (security.vestingSchedule; as vesting) {
                <p tuiSubtitle>{{ vesting.name }}: {{ vesting.description }}</p>
              }
            </hgroup>
            <aside tuiAccessories>
              <button
                tuiButton
                appearance="flat"
                size="s"
                type="button"
                aria-controls="vesting-dates"
                [attr.aria-expanded]="showSchedule()"
                [iconEnd]="
                  showSchedule() ? '@tui.chevron-up' : '@tui.chevron-down'
                "
                (click)="showSchedule.set(!showSchedule())"
              >
                {{
                  showSchedule()
                    ? 'Hide dates'
                    : 'Show all ' + security.schedule.length + ' dates'
                }}
              </button>
            </aside>
          </header>
          <tui-expand id="vesting-dates" [expanded]="showSchedule()">
            <table tuiTable class="g-table">
              <thead>
                <tr>
                  <th tuiTh>Date</th>
                  <th tuiTh class="g-num">Vests</th>
                  <th tuiTh class="g-num">Cumulative</th>
                </tr>
              </thead>
              <tbody>
                @for (tranche of schedule(); track $index) {
                  <tr>
                    <td tuiTd class="g-nowrap">{{ tranche.date }}</td>
                    <td tuiTd class="g-num" data-label="Vests">
                      {{ tranche.quantity | quantity }}
                    </td>
                    <td tuiTd class="g-num" data-label="Cumulative">
                      {{ tranche.cumulative | quantity }}
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </tui-expand>
        </div>
      }
    } @else if (service.securities()) {
      <tui-block-status size="l">
        <h2>No such security</h2>
      </tui-block-status>
    } @else if (service.error(); as error) {
      <tui-block-status size="l">
        <h2>The cap table couldn't be computed</h2>
        <span>{{ error }}</span>
      </tui-block-status>
    } @else {
      <tui-loader size="l" />
    }
    <ng-template #reminderFailure let-message="data">
      {{ message }}
    </ng-template>
  `,
  styles: `
    section {
      margin-block-end: 1rem;
    }

    :host > [tuiNotification] {
      margin-block: 1rem;
    }

    h2 {
      display: flex;
      gap: 0.75rem;
      align-items: center;
    }

    .note {
      color: var(--tui-text-secondary);
    }

    .right {
      display: flex;
      gap: 0.75rem;
      align-items: center;
      justify-content: space-between;
      margin: 0;
    }
  `,
  imports: [
    Documents,
    Iso,
    TuiButton,
    TuiDataList,
    TuiDropdown,
    TuiExpand,
    TuiIcon,
    KindPipe,
    QuantityPipe,
    RouterLink,
    StatusAppearancePipe,
    Tiles,
    TitleCasePipe,
    TransactionTypePipe,
    TuiBadge,
    TuiBlockStatus,
    TuiButtonLoading,
    TuiCardLarge,
    TuiHeader,
    TuiLink,
    TuiLoader,
    TuiNotification,
    TuiTable,
    TuiTitle,
  ],
})
export default class SecurityDetail {
  private readonly api = inject(ApiService)
  private readonly dialogs = inject(TuiDialogService)
  private readonly notifications = inject(TuiNotificationService)

  protected readonly service = inject(CapTableService)
  protected readonly session = inject(SessionService)
  protected readonly exercises = inject(ExercisesService)
  protected readonly users = inject(UsersService)
  protected readonly today = ledgerToday()
  protected readonly sendingReminder = signal(false)

  public readonly id = input.required<string>()

  protected readonly security = computed(() =>
    this.service.securities()?.get(this.id()),
  )
  protected readonly rightText = rightText
  protected readonly repurchase = computed(() => {
    const pkg = this.service.package()
    const state = this.service.snapshot()
    const book = this.service.repurchaseTerms()
    const security = state?.securities.get(this.id())
    if (!pkg || !state || !book || security?.kind !== 'stock') return undefined
    const { effective, own, inherited } = certificateRepurchaseTerms(
      book,
      state,
      security,
    )
    const name = ({ source, id }: NonNullable<typeof effective>) =>
      (source === 'plan'
        ? this.service.planNames().get(id)
        : state.securities.get(id)?.customId) ?? id
    return {
      own: own?.terms ?? null,
      inherited: inherited && { name: name(inherited), terms: inherited.terms },
      summary: effective
        ? `${describeRepurchaseTerms(effective.terms)}${own ? '' : ` (from ${name(effective)})`}.`
        : 'None.',
      rights: repurchaseRights(pkg, book, state, security.stakeholderId).filter(
        right => right.securityId === security.id,
      ),
    }
  })
  protected readonly documentTarget = computed((): DocumentTarget => ({
    kind: 'security',
    securityId: this.id(),
  }))

  protected readonly log = resource({
    params: () =>
      this.security() && { id: this.id(), seq: this.service.packageSeq() },
    loader: ({ params }) => this.api.securityChanges(params.id, params.seq),
  })
  protected readonly changes = computed(() =>
    (this.log.hasValue() ? this.log.value() : []).map(entry => ({
      id: entry.id,
      at: entry.at.slice(0, 10),
      effective: entry.effectiveDate,
      username: entry.username,
      reason:
        entry.action === 'security.reversed'
          ? 'Reversal'
          : entry.reason
            ? MODIFICATION_REASONS[entry.reason]
            : '',
      note: entry.note,
      lines: changeLines(entry, this.service),
    })),
  )

  protected readonly holder = computed(() => {
    const security = this.security()
    return (
      security &&
      (this.service.stakeholders().get(security.stakeholderId)?.name
        .legal_name ??
        security.stakeholderId)
    )
  })

  protected readonly tiles = computed((): Tile[] => {
    const security = this.security()
    if (!security) return []
    const {
      currency,
      exerciseTerms,
      stockClassId,
      stockPlanId,
      vestingSchedule,
    } = security
    const price = exerciseTerms?.price ?? security.price
    const amount = (value: string) =>
      `${formatQuantity(value)}${currency ? ` ${currency}` : ''}`
    const counters = (
      [
        ['transferred', 'Transferred'],
        ['cancelled', 'Cancelled'],
        ['repurchased', 'Repurchased'],
        ['exercised', 'Exercised'],
      ] as const
    ).filter(([key]) => !dec(security[key]).isZero())
    return [
      { label: 'Quantity', value: amount(security.quantity) },
      { label: 'Outstanding', value: amount(security.outstanding) },
      ...counters.map(([key, label]) => ({
        label,
        value: amount(security[key]),
      })),
      ...(security.kind === 'convertible'
        ? []
        : [
            { label: 'Vested', value: formatQuantity(security.vested) },
            { label: 'Unvested', value: formatQuantity(security.unvested) },
          ]),
      ...(price
        ? [
            {
              label:
                security.kind === 'stock'
                  ? 'Share price'
                  : isSar(security.instrumentType)
                    ? 'Base price'
                    : security.kind === 'equity_compensation' && !exerciseTerms
                      ? 'Grant exercise price'
                      : 'Exercise price',
              value: formatMoney(price),
            },
          ]
        : []),
      ...(stockClassId
        ? [
            {
              label: 'Stock class',
              value:
                this.service.classNames().get(stockClassId) ?? stockClassId,
            },
          ]
        : []),
      ...(stockPlanId
        ? [
            {
              label: 'Plan',
              value: this.service.planNames().get(stockPlanId) ?? stockPlanId,
            },
          ]
        : []),
      ...(vestingSchedule
        ? [{ label: 'Vesting schedule', value: vestingSchedule.name }]
        : []),
      ...(security.expires
        ? [{ label: 'Last day to exercise', value: security.expires }]
        : []),
      ...(security.exerciseWindows
        ? [{ label: 'Exercise windows', value: security.exerciseWindows }]
        : []),
    ]
  })

  protected readonly history = computed(() => {
    const security = this.security()
    if (!security) return []
    const securities = this.service.securities()
    const raw = this.service.snapshot()?.securities.get(security.id)
    const details = new Map(raw?.transactions.map(tx => [tx.id, detailsOf(tx)]))
    return [...security.history]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(row => {
        const { id, date, objectType, amount, relatedIds } = row
        return {
          id,
          date,
          objectType,
          documentCount: this.service.transactionDocumentCount(row),
          reversible: isReversible({ object_type: objectType }),
          amount: formatAmount(amount),
          details: details.get(id),
          related: relatedIds.map(id => ({
            id,
            label: securities?.get(id)?.customId ?? id,
          })),
        }
      })
  })

  protected readonly documented = computed(() =>
    this.history().some(row => row.documentCount),
  )

  protected readonly showSchedule = linkedSignal({
    source: this.id,
    computation: () => false,
  })
  protected readonly schedule = computed(() => {
    const security = this.security()
    if (!security) return []
    let cumulative = dec(0)
    return security.schedule.map(tranche => {
      cumulative = cumulative.plus(tranche.quantity)
      return { ...tranche, cumulative }
    })
  })

  protected readonly actions = computed(() => {
    const security = this.security()
    const pkg = this.service.package()
    const state = this.service.snapshot()
    if (!security || !pkg || !state) return []
    const outstanding = !dec(security.outstanding).isZero()
    const available: Record<MenuAction, boolean> = {
      accept: security.awaitingAcceptance,
      retract: canOfferRetraction(pkg, state, security.id),
      transfer: outstanding && security.kind === 'stock',
      repurchase: outstanding && security.kind === 'stock',
      cancel: outstanding,
      exercise: !!security.exerciseTerms,
      convert:
        outstanding &&
        (security.kind === 'convertible' ||
          !!conversionTarget(pkg, security.id, state)),
      accelerate: !dec(security.accelerable).isZero(),
      vesting:
        outstanding &&
        recordedConditions(pkg, security.id).some(c => !c.recorded),
      reverse: false,
    }
    return MENU.filter(([action]) => available[action])
  })

  constructor() {
    if (this.session.user()?.role === 'admin') void this.users.load()
  }

  protected inviteToAccept(stakeholderId: string) {
    const stakeholder = this.service.stakeholders().get(stakeholderId)
    if (stakeholder)
      this.dialogs.open(INVITE, { data: { stakeholder } }).subscribe()
  }

  protected async remindToAccept(
    securityId: string,
    basedOn: number,
    failure: TemplateRef<{ data: string }>,
  ) {
    if (this.sendingReminder()) return
    this.sendingReminder.set(true)
    try {
      await this.api.remindToAccept(securityId, basedOn)
      this.notifications
        .open('The holder was emailed to accept.', {
          appearance: 'positive',
          label: 'Reminder sent',
        })
        .subscribe()
    } catch (error) {
      this.notifications
        .open(failure, {
          appearance: 'negative',
          label: 'Could not send reminder',
          data: (error as Error).message,
        })
        .subscribe()
    } finally {
      this.sendingReminder.set(false)
    }
  }

  protected requestExercise(
    security: SecurityView,
    terms: NonNullable<SecurityView['exerciseTerms']>,
    basedOn: number,
  ) {
    this.dialogs
      .open(REQUEST_EXERCISE, { data: { security, terms, basedOn } })
      .subscribe()
  }

  protected record(security: SecurityView, action: MenuAction) {
    this.dialogs
      .open(action === 'accept' || action === 'retract' ? LIFECYCLE : RECORD, {
        data: { security, action },
      })
      .subscribe()
  }

  protected editTerms(security: SecurityView) {
    const terms = this.repurchase()
    if (!terms) return
    this.dialogs
      .open(REPURCHASE_TERMS, {
        data: {
          subject: 'security',
          id: security.id,
          name: security.customId,
          terms: terms.own,
          inherited: terms.inherited,
        },
      })
      .subscribe()
  }

  protected recordRight(security: SecurityView, right: OpenRepurchaseRight) {
    this.dialogs
      .open(RECORD, {
        data: {
          security,
          action: right.price === 'FORFEIT' ? 'cancel' : 'repurchase',
          right,
        },
      })
      .subscribe()
  }

  protected reverse(
    security: SecurityView,
    { id, date, objectType }: { id: string; date: string; objectType: string },
  ) {
    this.dialogs
      .open(RECORD, {
        data: {
          security,
          action: 'reverse',
          removal: { id, date, objectType },
        },
      })
      .subscribe()
  }

  protected openDocuments(
    security: SecurityView,
    { id, date, objectType }: { id: string; date: string; objectType: string },
  ) {
    this.dialogs
      .open(DOCUMENTS, {
        data: {
          label: transactionAttachmentLabel(
            security.customId,
            objectType,
            date,
          ),
          target: { kind: 'transaction', transactionId: id },
        },
      })
      .subscribe()
  }

  protected accept(security: SecurityView, basedOn: number) {
    this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: 'Accept this security?',
        size: 's',
        data: {
          content:
            'You confirm you hold it as shown here. Acceptance is recorded with today’s date and can’t be undone.',
          yes: 'Accept',
          no: 'Not now',
        },
      })
      .pipe(filter(Boolean))
      .subscribe(() =>
        this.service
          .acceptMine(security.id, basedOn)
          .catch((error: Error) =>
            this.notifications
              .open(error.message, { appearance: 'negative', label: 'Failed' })
              .subscribe(),
          ),
      )
  }
}

function formatAmount(
  amount: SecurityView['history'][number]['amount'],
): string {
  if (!amount) return ''
  if ('money' in amount) return formatMoney(amount.money)
  return `${formatQuantity(amount.quantity)}${amount.currency ? ` ${amount.currency}` : ''}`
}

function detailsOf(tx: SecurityTransaction): string {
  return [
    'reason_text' in tx ? tx.reason_text : undefined,
    'consideration_text' in tx ? tx.consideration_text : undefined,
    'vesting_condition_id' in tx
      ? `Condition ${tx.vesting_condition_id}`
      : undefined,
    ...(tx.comments ?? []).filter(c => !isIsoDisqualificationComment(c)),
  ]
    .filter(Boolean)
    .join(' · ')
}
