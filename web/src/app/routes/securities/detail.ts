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
  isTerminationLink,
  DAY_COUNTS,
  isMaturityComment,
  type DayCount,
  isReversible,
  isSar,
  issuanceFields,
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
import { Documents, TransactionDocuments } from '../../components/documents'
import { windowInfoRows } from '../../components/exercise-windows'
import {
  InfoCard,
  type InfoGroup,
  type InfoRow,
} from '../../components/info-card'
import { AgreementStatus } from '../../components/agreement-status'
import { Iso } from '../../components/iso'
import { rightText } from '../../components/repurchase-right'
import { REPURCHASE_TERMS } from '../../components/repurchase-terms'
import { formatMoney, formatQuantity, QuantityPipe } from '../../pipes/format'
import {
  instrumentLabel,
  kindLabel,
  StatusAppearancePipe,
  transactionAttachmentLabel,
  TransactionTypePipe,
} from '../../pipes/labels'
import { ActionService } from '../../services/action.service'
import { ApiService } from '../../services/api.service'
import { CapTableService, ledgerToday } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'
import { ExercisesService } from '../../services/exercises.service'
import { UsersService } from '../../services/users.service'
import { COMPENSATION_TYPES, ISSUANCE_TYPES } from '../drafts/labels'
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

const GROUPS = ['Security', 'Terms', 'Vesting', 'Exercise', 'Approval'] as const

type Group = (typeof GROUPS)[number]

const GROUP: Partial<Record<string, Group>> = {
  custom_id: 'Security',
  date: 'Security',
  stakeholder_id: 'Security',
  issuance_type: 'Security',
  compensation_type: 'Security',
  vesting_terms_id: 'Vesting',
  early_exercisable: 'Vesting',
  expiration_date: 'Exercise',
  warrant_expiration_date: 'Exercise',
  iso_disqualification_date: 'Exercise',
  termination_exercise_windows: 'Exercise',
  board_approval_date: 'Approval',
}

type GroupRows = Partial<Record<Group, InfoRow[]>>

type Field = ReturnType<typeof issuanceFields>[number]

const priceLabel = (security: SecurityView): string =>
  security.kind === 'stock'
    ? 'Price per share'
    : isSar(security.instrumentType)
      ? 'Base price'
      : 'Exercise price'

const referenceRow = (
  label: string,
  id: string,
  names: ReadonlyMap<string, string>,
  route?: string,
): InfoRow => ({
  label,
  value: names.get(id) ?? id,
  ...(route && id && { link: [route, id] }),
})

const securityAmount = (value: string, currency?: string): string =>
  currency ? formatMoney({ amount: value, currency }) : formatQuantity(value)

const ISSUANCE_LABELS: Partial<Record<string, string>> = ISSUANCE_TYPES

const COMPENSATION_LABELS: Partial<Record<string, string>> = {
  ...COMPENSATION_TYPES,
  ISO: COMPENSATION_TYPES.OPTION_ISO,
  NSO: COMPENSATION_TYPES.OPTION_NSO,
}

const typeLabel = ({ kind, instrumentType }: SecurityView): string =>
  (kind === 'stock'
    ? ISSUANCE_LABELS[instrumentType ?? '']
    : kind === 'equity_compensation' && instrumentType
      ? COMPENSATION_LABELS[instrumentType]
      : undefined) ??
  instrumentLabel(instrumentType) ??
  kindLabel(kind)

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
        </hgroup>
        @let pending = security.awaitingAcceptance;
        @let admin = session.user()?.role === 'admin';
        @let mine = service.ownStakeholder() === security.stakeholderId;
        @let basedOn = service.viewSeq();
        @let todayView = service.asOf() === today;
        @let agreement = toSign.hasValue() ? toSign.value() : undefined;
        @let signing = agreement?.signing;
        @let viewing = session.user()?.viewing === true;
        @let canExercise =
          mine &&
          exercises.latest(security.id)?.status !== 'pending' &&
          security.exerciseTerms;
        @let amendment = agreement?.amendment && signing;
        @let ownAction = mine && (pending || canExercise || amendment);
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
                  [disabled]="viewing"
                  (click)="requestExercise(security, canExercise, basedOn)"
                >
                  Exercise
                </button>
              }
              @if (signing && (pending || amendment)) {
                @let label = amendment ? 'Sign amendment' : 'Sign to accept';
                @if (signing.url; as url) {
                  <a
                    tuiButton
                    size="s"
                    target="_blank"
                    rel="noopener"
                    [href]="url"
                  >
                    {{ label }}
                  </a>
                } @else {
                  <button tuiButton size="s" disabled>{{ label }}</button>
                }
              } @else if (pending && agreement === null) {
                <button
                  tuiButton
                  size="s"
                  [disabled]="viewing"
                  [loading]="action.pending(['accept-security', security.id])"
                  (click)="accept(security, basedOn)"
                >
                  Accept
                </button>
              }
            } @else if (ownAction && !admin) {
              <button
                tuiButton
                size="s"
                type="button"
                (click)="service.setAsOf(today)"
              >
                View today
              </button>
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
      @if (!admin && mine && agreement?.mismatch && todayView) {
        <div tuiNotification appearance="info">
          The security’s terms no longer match its signed agreement.
          @if (amendment) {
            The amendment shows what changed.
          }
        </div>
      }
      @if (mine && pending && todayView) {
        @if (toSign.error(); as error) {
          <div tuiNotification appearance="negative">
            {{ error.message }}
          </div>
        } @else if (agreement) {
          <div tuiNotification appearance="info">
            @if (signing) {
              You accept this security by signing its agreement. Once everyone
              has signed, refresh this page to see it accepted.
            } @else if (agreement.state === 'declined') {
              This agreement is no longer open. Ask the company for a new one.
            } @else {
              The signing link isn’t ready. Refresh this page to check again.
            }
          </div>
        } @else if (toSign.isLoading()) {
          <tui-loader size="s" />
        }
      }
      @if (admin) {
        <app-agreement-status
          [securityId]="security.id"
          [kind]="security.kind"
          [canSend]="pending"
          (changed)="toSign.reload()"
        />
      }
      <section [appInfoCard]="info()"></section>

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
      @if (security.financing; as financing) {
        <app-documents
          readOnly
          [target]="{ kind: 'financing', financingId: financing.id }"
          [title]="financing.name + ' documents'"
        />
      }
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
                    <app-transaction-documents
                      [transaction]="row"
                      [label]="row.label"
                    />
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
    AgreementStatus,
    Documents,
    Iso,
    TuiButton,
    TuiDataList,
    TuiDropdown,
    TuiExpand,
    TuiIcon,
    InfoCard,
    QuantityPipe,
    RouterLink,
    StatusAppearancePipe,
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
    TransactionDocuments,
    TuiTable,
    TuiTitle,
  ],
})
export default class SecurityDetail {
  private readonly api = inject(ApiService)
  private readonly dialogs = inject(TuiDialogService)
  private readonly notifications = inject(TuiNotificationService)
  protected readonly action = inject(ActionService)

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
  protected readonly toSign = resource({
    params: () => {
      const security = this.security()
      const basedOn = this.service.viewSeq()
      return security?.status === 'outstanding' &&
        security.stakeholderId === this.service.ownStakeholder() &&
        this.service.asOf() === this.today &&
        basedOn != null
        ? { id: security.id, basedOn }
        : undefined
    },
    loader: ({ params, abortSignal }) =>
      this.api.ownAgreement(params.id, params.basedOn, abortSignal),
  })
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

  protected readonly info = computed((): InfoGroup[] => {
    const security = this.security()
    if (!security) return []
    const issuance = this.service
      .snapshot()
      ?.securities.get(security.id)?.issuance
    const fields = issuance ? issuanceFields(issuance) : []
    const groups = issuance
      ? this.issuanceRows(fields, security)
      : this.holderRows(security)
    if (security.noteTerms) {
      const terms = (groups.Terms ??= [])
      terms.push(...noteRows(security.noteTerms, fields))
    }
    const identity = (groups.Security ??= [])
    if (
      !identity.some(
        row => row.key === 'issuance_type' || row.key === 'compensation_type',
      )
    ) {
      identity.push({ label: 'Type', value: typeLabel(security) })
    }
    identity.push({
      label: 'Accepted',
      value: security.accepted ?? 'Not accepted',
    })
    if (security.vestsWith) {
      const vesting = (groups.Vesting ??= [])
      vesting.push({
        label: 'Vests with',
        value: security.vestsWith.customId,
        link: ['/securities', security.vestsWith.id],
      })
    }
    return [
      { heading: `As of ${this.service.asOf()}`, rows: figureRows(security) },
      ...GROUPS.flatMap(heading => {
        const rows = groups[heading]
        return rows?.length ? [{ heading, rows }] : []
      }),
    ]
  })

  private issuanceRows(
    fields: readonly Field[],
    security: SecurityView,
  ): GroupRows {
    const groups: GroupRows = {}
    if (
      security.stockClassId &&
      !fields.some(field => field.type === 'stockClass')
    ) {
      groups.Terms = [
        referenceRow(
          'Stock class',
          security.stockClassId,
          this.service.classNames(),
          '/stock-classes',
        ),
      ]
    }
    for (const field of fields) {
      const group = GROUP[field.key] ?? 'Terms'
      const rows = (groups[group] ??= [])
      if (field.type === 'windows') {
        rows.push(...windowInfoRows(security.exerciseWindows ?? []))
      } else {
        rows.push(this.issuanceRow(field, security))
      }
    }
    return groups
  }

  private holderRows(security: SecurityView): GroupRows {
    const {
      stockClassId,
      stockPlanId,
      price,
      vestingSchedule,
      exerciseWindows,
    } = security
    const terms: InfoRow[] = []
    if (stockClassId)
      terms.push(
        referenceRow('Stock class', stockClassId, this.service.classNames()),
      )
    if (stockPlanId)
      terms.push(referenceRow('Plan', stockPlanId, this.service.planNames()))
    if (security.kind !== 'convertible') {
      terms.push({
        label: 'Quantity',
        value: formatQuantity(security.quantity),
      })
    }
    if (price)
      terms.push({ label: priceLabel(security), value: formatMoney(price) })
    const vesting: InfoRow[] = []
    if (vestingSchedule)
      vesting.push({ label: 'Vesting', value: vestingSchedule.name })
    if (exerciseWindows)
      vesting.push({
        label: 'Early exercisable',
        value: security.earlyExercisable ? 'Yes' : 'No',
      })
    return {
      Security: [
        { label: 'ID', value: security.customId },
        { label: 'Issue date', value: security.date },
        this.holderRow(security.stakeholderId),
      ],
      Terms: terms,
      Vesting: vesting,
      Exercise: exerciseWindows ? windowInfoRows(exerciseWindows) : [],
    }
  }

  private holderRow(id: string): InfoRow {
    return {
      label: 'Holder',
      value: this.service.stakeholders().get(id)?.name.legal_name ?? id,
      link: ['/stakeholders', id],
    }
  }

  private issuanceRow(
    { key, label, value, type, currency }: Field,
    security: SecurityView,
  ): InfoRow {
    const row = (value: string): InfoRow => ({ key, label, value })
    switch (type) {
      case 'stakeholder':
        return { key, ...this.holderRow(value) }
      case 'stockClass':
        return {
          key,
          ...referenceRow(
            label,
            value,
            this.service.classNames(),
            '/stock-classes',
          ),
        }
      case 'stockPlan':
        return {
          key,
          ...referenceRow(label, value, this.service.planNames(), '/plans'),
        }
      case 'vestingTerms':
        return row(security.vestingSchedule?.name ?? '')
      case 'issuanceType':
        return row(
          ISSUANCE_TYPES[value as keyof typeof ISSUANCE_TYPES] ?? value,
        )
      case 'compensationType':
        return row(
          COMPENSATION_TYPES[value as keyof typeof COMPENSATION_TYPES] ?? value,
        )
      case 'yesNo':
        return row(value === 'yes' ? 'Yes' : 'No')
      case 'dayCount':
        return row(DAY_COUNTS[value as DayCount] ?? value)
      case 'decimal':
        return {
          key,
          label: key === 'exercise_price' ? priceLabel(security) : label,
          value: value && securityAmount(value, currency),
        }
      case 'percent':
        return {
          key,
          label: label.replace(/ \(%\)$/, ''),
          value: value && `${value}%`,
        }
      default:
        return {
          key,
          label: key === 'board_approval_date' ? 'Board' : label,
          value,
        }
    }
  }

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
          label: transactionAttachmentLabel(
            security.customId,
            objectType,
            date,
          ),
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
        this.action.run(['accept-security', security.id], () =>
          this.service.acceptMine(security.id, basedOn),
        ),
      )
  }
}

function noteRows(
  {
    maturityDate,
    seniority,
    conversions,
  }: NonNullable<SecurityView['noteTerms']>,
  fields: readonly Field[],
): InfoRow[] {
  const shown = new Set(fields.map(f => f.key))
  const row = (
    key: string,
    label: string,
    value: string | undefined,
    suffix = '',
  ) =>
    shown.has(key) || value === undefined
      ? []
      : [{ key: key + suffix, label: label + suffix, value }]
  return [
    ...row('seniority', 'Seniority', String(seniority)),
    ...row('maturity_date', 'Maturity date', maturityDate),
    ...conversions.flatMap(c => {
      const suffix = conversions.length > 1 ? ` (conversion ${c.position})` : ''
      return [
        ...row('cap', 'Valuation cap', c.cap && formatMoney(c.cap), suffix),
        ...row('discount', 'Discount', c.discount, suffix),
        ...row(
          'mfn',
          'Most favored nation',
          c.mfn === undefined ? undefined : c.mfn ? 'Yes' : 'No',
          suffix,
        ),
        ...(shown.has('interest_rate')
          ? row('accrual_start', 'Accrual starts', c.accrualStart, suffix)
          : row('interest', 'Interest', c.interest, suffix)),
      ]
    }),
  ]
}

function figureRows(security: SecurityView): InfoRow[] {
  const { currency, exerciseTerms, price } = security
  const counters = [
    ['outstanding', 'Outstanding'],
    ['transferred', 'Transferred'],
    ['cancelled', 'Cancelled'],
    ['repurchased', 'Repurchased'],
    ['exercised', 'Exercised'],
  ] as const
  const rows: InfoRow[] = counters
    .filter(([key]) => key === 'outstanding' || !dec(security[key]).isZero())
    .map(([key, label]) => ({
      label,
      value: securityAmount(security[key], currency),
    }))
  if (security.kind !== 'convertible') {
    rows.push(
      { label: 'Vested', value: formatQuantity(security.vested) },
      { label: 'Unvested', value: formatQuantity(security.unvested) },
    )
  }
  if (
    exerciseTerms &&
    price &&
    !dec(exerciseTerms.price.amount).eq(price.amount)
  ) {
    rows.push({
      label: priceLabel(security),
      value: formatMoney(exerciseTerms.price),
    })
  }
  if (security.exerciseWindows) {
    rows.push({ label: 'Last day to exercise', value: security.expires ?? '' })
  }
  return rows
}

function formatAmount(
  amount: SecurityView['history'][number]['amount'],
): string {
  if (!amount) return ''
  if ('money' in amount) return formatMoney(amount.money)
  return securityAmount(amount.quantity, amount.currency)
}

function detailsOf(tx: SecurityTransaction): string {
  return [
    'reason_text' in tx ? tx.reason_text : undefined,
    'consideration_text' in tx ? tx.consideration_text : undefined,
    'vesting_condition_id' in tx
      ? `Condition ${tx.vesting_condition_id}`
      : undefined,
    ...(tx.comments ?? []).filter(
      c =>
        !isIsoDisqualificationComment(c) &&
        !isMaturityComment(tx, c) &&
        !isTerminationLink(c),
    ),
  ]
    .filter(Boolean)
    .join(' · ')
}
