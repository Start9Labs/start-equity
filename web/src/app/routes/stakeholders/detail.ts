import { TitleCasePipe } from '@angular/common'
import { Component, computed, inject, input } from '@angular/core'
import { RouterLink } from '@angular/router'
import {
  dec,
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
import { SecuritiesTable } from '../../components/securities-table'
import { Tiles, type Tile } from '../../components/tiles'
import { formatOwnership, formatQuantity } from '../../pipes/format'
import { RelationshipPipe } from '../../pipes/labels'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'
import { UsersService } from '../../services/users.service'
import { OBJECT_FORM } from '../../components/object-form'
import { TERMINATE } from './terminate'
import { INVITE } from '../users/invite'

@Component({
  template: `
    @if (stakeholder(); as stakeholder) {
      <header tuiHeader>
        <hgroup tuiTitle>
          <h2>{{ stakeholder.name.legal_name }}</h2>
          <span tuiSubtitle>
            {{ stakeholder.current_relationship | relationship }}
            · {{ stakeholder.stakeholder_type | titlecase }}
          </span>
        </hgroup>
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
      }
      <section [appTiles]="tiles()"></section>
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
    section,
    [tuiNotification] {
      margin-block-end: 1rem;
    }
  `,
  imports: [
    Documents,
    RouterLink,
    TuiButton,
    TuiIcon,
    RelationshipPipe,
    SecuritiesTable,
    Tiles,
    TitleCasePipe,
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
  private readonly session = inject(SessionService)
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

  protected readonly securities = computed(() =>
    [...(this.service.securities()?.values() ?? [])]
      .filter(security => security.stakeholderId === this.id())
      .sort((a, b) => a.date.localeCompare(b.date)),
  )

  protected readonly tiles = computed((): Tile[] => {
    const holding = this.service.holding(this.id())
    if (!holding) return []
    const ownership = this.service
      .snapshot()
      ?.holdings.get(this.id())?.ownership
    return [
      ...holding.stock.map(([classId, shares]) => ({
        label: this.service.classNames().get(classId) ?? classId,
        value: formatQuantity(shares),
      })),
      ...(dec(holding.equityCompensation).isZero()
        ? []
        : [
            {
              label: 'Awards outstanding',
              value: formatQuantity(holding.equityCompensation),
            },
            {
              label: 'Awards vested',
              value: formatQuantity(holding.equityCompensationVested),
            },
          ]),
      ...(dec(holding.warrants).isZero()
        ? []
        : [{ label: 'Warrants', value: formatQuantity(holding.warrants) }]),
      ...holding.convertibles.map(([currency, amount]) => ({
        label: `Convertibles (${currency})`,
        value: formatQuantity(amount),
      })),
      { label: 'Fully diluted', value: formatQuantity(holding.fullyDiluted) },
      ...(ownership
        ? [{ label: 'Ownership', value: formatOwnership(ownership) }]
        : []),
    ]
  })

  constructor() {
    if (this.admin()) void this.users.load()
  }

  protected invite(stakeholder: Stakeholder) {
    this.dialogs.open(INVITE, { data: { stakeholder } }).subscribe()
  }
}
