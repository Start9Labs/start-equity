import { TitleCasePipe } from '@angular/common'
import { Component, computed, inject, input } from '@angular/core'
import { RouterLink } from '@angular/router'
import {
  dec,
  objectFields,
  recordedTerminations,
  relationshipLabel,
  TERMINATION_TYPES,
  type DocumentTarget,
  type Stakeholder,
} from '@start-equity/engine'
import {
  TuiButton,
  TuiDialogService,
  TuiIcon,
  TuiLink,
  TuiLoader,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { Documents } from '../../components/documents'
import {
  InfoCard,
  type InfoGroup,
  type InfoRow,
} from '../../components/info-card'
import { SecuritiesTable } from '../../components/securities-table'
import { formatOwnership, formatQuantity } from '../../pipes/format'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'
import { UsersService } from '../../services/users.service'
import { OBJECT_FORM } from '../../components/object-form'
import { REVERSE_TERMINATION } from './reverse-termination'
import { TERMINATE } from './terminate'
import { INVITE } from '../users/invite'

@Component({
  template: `
    @if (stakeholder(); as stakeholder) {
      <header tuiHeader>
        <h2 tuiTitle>{{ stakeholder.name.legal_name }}</h2>
        @if (admin()) {
          <aside tuiAccessories>
            <button
              tuiButton
              appearance="secondary"
              size="s"
              (click)="edit(stakeholder.id)"
            >
              Edit
            </button>
            <button
              tuiButton
              appearance="secondary-destructive"
              size="s"
              (click)="terminate(stakeholder)"
            >
              Terminate
            </button>
            @if (service.packageLineage(); as lineage) {
              <button
                tuiButton
                appearance="secondary"
                size="s"
                iconStart="@tui.eye"
                (click)="session.viewAsHolder(stakeholder.id, lineage)"
              >
                View as holder
              </button>
            }
            @if (users.byStakeholder().get(stakeholder.id); as user) {
              <a tuiButton appearance="flat" size="s" routerLink="/users">
                {{ user.invited ? 'Invited' : 'Signs in' }} as
                {{ user.username }}
              </a>
            } @else if (users.users()) {
              <button
                tuiButton
                size="s"
                iconStart="@tui.user-plus"
                (click)="invite(stakeholder)"
              >
                Invite to sign in
              </button>
            }
          </aside>
        }
      </header>
      @if (stakeholder.id === service.ownStakeholder()) {
        @let waiting = service.awaitingAcceptance();
        @if (waiting.length) {
          <div tuiNotification appearance="warning">
            {{
              waiting.length === 1
                ? 'A security waits'
                : waiting.length + ' securities wait'
            }}
            for your acceptance:
            @for (security of waiting; track security.id) {
              <a tuiLink [routerLink]="['/securities', security.id]">
                {{ security.customId }}
              </a>
            }
          </div>
        }
        @let amended = service.amendmentsToSign();
        @if (service.amendmentsError(); as error) {
          <div tuiNotification appearance="warning">
            Amendments couldn’t be checked. {{ error.message }}
          </div>
        } @else if (amended.length) {
          <div tuiNotification appearance="warning">
            {{
              amended.length === 1
                ? 'An amendment waits'
                : amended.length + ' amendments wait'
            }}
            for your signature:
            @for (security of amended; track security.id) {
              <a tuiLink [routerLink]="['/securities', security.id]">
                {{ security.customId }}
              </a>
            }
          </div>
        }
      }
      @for (termination of terminations(); track termination.id) {
        <div tuiNotification appearance="neutral" class="termination">
          <span>
            Terminated on {{ termination.date }} ({{ termination.type }})
          </span>
          @if (admin()) {
            <button
              tuiButton
              appearance="secondary"
              size="s"
              type="button"
              (click)="reverse(stakeholder, termination.id)"
            >
              Reverse
            </button>
          }
        </div>
      }
      <section [appInfoCard]="info()"></section>
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.scroll-text" />
          <h3 tuiTitle>Securities</h3>
        </header>
        <table [appSecurities]="securities()" [holder]="false"></table>
      </div>
      <app-documents [target]="documentTarget()" />
    } @else if (service.securities()) {
      <tui-block-status size="l">
        <h2>No such stakeholder</h2>
      </tui-block-status>
    } @else if (service.error(); as error) {
      <tui-block-status size="l">
        <h2>The cap table couldn't be computed</h2>
        <span>{{ error }}</span>
      </tui-block-status>
    } @else {
      <tui-loader size="l" />
    }
  `,
  styles: `
    [tuiNotification] {
      margin-block-end: 1rem;
    }

    .termination {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem 1rem;
      align-items: center;
      justify-content: space-between;
    }
  `,
  imports: [
    Documents,
    InfoCard,
    RouterLink,
    TuiButton,
    TuiIcon,
    SecuritiesTable,
    TuiBlockStatus,
    TuiCardLarge,
    TuiHeader,
    TuiLink,
    TuiLoader,
    TuiNotification,
    TuiTitle,
  ],
})
export default class StakeholderDetail {
  protected readonly session = inject(SessionService)
  private readonly dialogs = inject(TuiDialogService)

  protected readonly service = inject(CapTableService)
  protected readonly users = inject(UsersService)
  protected readonly admin = computed(
    () => this.session.user()?.role === 'admin',
  )

  readonly id = input.required<string>()

  protected terminate(stakeholder: Stakeholder) {
    this.dialogs.open(TERMINATE, { data: stakeholder }).subscribe()
  }

  protected reverse(stakeholder: Stakeholder, id: string) {
    this.dialogs
      .open(REVERSE_TERMINATION, { data: { stakeholder, id } })
      .subscribe()
  }

  protected edit(id: string) {
    this.dialogs
      .open(OBJECT_FORM, { data: { kind: 'stakeholder', id } })
      .subscribe()
  }

  protected readonly documentTarget = computed((): DocumentTarget => ({
    kind: 'stakeholder',
    stakeholderId: this.id(),
  }))
  protected readonly stakeholder = computed(() =>
    this.service.stakeholders().get(this.id()),
  )

  protected readonly terminations = computed(() => {
    const pkg = this.service.package()
    return pkg
      ? recordedTerminations(pkg.transactions, this.id()).map(
          ({ id, date, type }) => ({
            id,
            date,
            type: TERMINATION_TYPES[type].toLowerCase(),
          }),
        )
      : []
  })
  protected readonly securities = computed(() =>
    [...(this.service.securities()?.values() ?? [])]
      .filter(security => security.stakeholderId === this.id())
      .sort((a, b) => a.date.localeCompare(b.date)),
  )

  protected readonly info = computed((): InfoGroup[] => {
    const stakeholder = this.stakeholder()
    if (!stakeholder) return []
    const holding = this.service.holding(this.id())
    const groups: InfoGroup[] = []
    if (holding) {
      const classNames = this.service.classNames()
      const rows: InfoRow[] = holding.stock.map(([classId, shares]) => ({
        key: `stock:${classId}`,
        label: classNames.get(classId) ?? classId,
        value: formatQuantity(shares),
      }))
      if (!dec(holding.equityCompensation).isZero()) {
        rows.push(
          {
            label: 'Awards outstanding',
            value: formatQuantity(holding.equityCompensation),
          },
          {
            label: 'Awards vested',
            value: formatQuantity(holding.equityCompensationVested),
          },
        )
      }
      if (!dec(holding.warrants).isZero()) {
        rows.push({
          label: 'Warrants',
          value: formatQuantity(holding.warrants),
        })
      }
      for (const [currency, amount] of holding.convertibles) {
        rows.push({
          label: `Convertibles (${currency})`,
          value: formatQuantity(amount),
        })
      }
      rows.push({
        label: 'Fully diluted',
        value: formatQuantity(holding.fullyDiluted),
      })
      const ownership = this.service
        .snapshot()
        ?.holdings.get(stakeholder.id)?.ownership
      if (ownership) {
        rows.push({ label: 'Ownership', value: formatOwnership(ownership) })
      }
      groups.push({ heading: `As of ${this.service.asOf()}`, rows })
    }

    const pkg = this.service.package()
    const fields = pkg && objectFields(pkg, 'stakeholder', stakeholder.id)
    const issuerId = fields?.find(field => field.key === 'issuer_assigned_id')
    const email = fields?.find(field => field.key === 'email')
    const attributed = fields?.find(
      field => field.key === 'ten_percent_owner_since',
    )
    const rows: InfoRow[] = [
      { label: 'Legal name', value: stakeholder.name.legal_name },
      {
        label: 'Type',
        value: new TitleCasePipe().transform(stakeholder.stakeholder_type),
      },
      {
        label: 'Relationship',
        value: relationshipLabel(stakeholder.current_relationship),
      },
    ]
    if (issuerId) rows.push(issuerId)
    if (attributed) {
      rows.push({
        ...attributed,
        label: attributed.hint ? `${attributed.hint} since` : attributed.label,
      })
    }
    groups.push({ heading: 'Stakeholder', rows })
    if (email) groups.push({ heading: 'Contact', rows: [email] })
    return groups
  })

  constructor() {
    if (this.admin()) void this.users.load()
  }

  protected invite(stakeholder: Stakeholder) {
    this.dialogs.open(INVITE, { data: { stakeholder } }).subscribe()
  }
}
