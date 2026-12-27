import { Component, computed, inject, input } from '@angular/core'
import { RouterLink } from '@angular/router'
import { TuiTable } from '@taiga-ui/addon-table'
import {
  TuiButton,
  TuiDataList,
  TuiDialogService,
  TuiDropdown,
  TuiIcon,
  TuiLink,
  TuiTitle,
} from '@taiga-ui/core'
import {
  TuiButtonLoading,
  TUI_CONFIRM,
  TuiBadge,
  TuiFade,
  TuiSkeleton,
} from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { filter, switchMap } from 'rxjs'
import type { Role, User } from '../../services/api.service'
import { matches, Search, searchText } from '../../components/search'
import { SortBy } from '../../components/sort'
import { ActionService } from '../../services/action.service'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'
import { UsersService } from '../../services/users.service'
import { INVITE, ROLES } from './invite'
import { LINK } from './link'

type Row = ReturnType<Users['rows']>[number]

function userBadges(user: User, previous: boolean) {
  const badges: {
    label: string
    appearance: 'warning' | 'positive' | 'info'
  }[] = []
  if (previous)
    badges.push({ label: 'Previous cap table', appearance: 'warning' })
  else if (user.invited) {
    badges.push({
      label: `Invited until ${user.invitationExpiresAt?.slice(0, 10) ?? '–'}`,
      appearance: 'warning',
    })
  } else if (!user.sso) badges.push({ label: 'Active', appearance: 'positive' })
  if (user.sso) badges.push({ label: 'Single sign-on', appearance: 'info' })
  return badges
}

@Component({
  template: `
    <div tuiCardLarge="compact" appearance="floating">
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.user-cog" />
        <h3 tuiTitle>Users</h3>
        <aside tuiAccessories>
          <app-search [q]="q()" />
          <button tuiButton iconStart="@tui.user-plus" (click)="invite()">
            Invite
          </button>
        </aside>
      </header>
      <table tuiTable class="g-table" [tuiSkeleton]="!users.users()">
        <thead>
          <tr>
            <th tuiTh [sorter]="bySignIn | sortBy">Sign-in</th>
            <th tuiTh [sorter]="byRole | sortBy">Role</th>
            <th tuiTh [sorter]="byStakeholder | sortBy">Stakeholder</th>
            <th tuiTh [sorter]="byStatus | sortBy">Status</th>
            <th tuiTh></th>
          </tr>
        </thead>
        <tbody>
          @for (user of rows() | tuiTableSort; track user.id) {
            @let self = user.username === session.user()?.username;
            @let stakeholderId = user.linkedStakeholderId;
            <tr>
              <td tuiTd>
                <span tuiFade>{{ user.username }}</span>
              </td>
              <td tuiTd data-label="Role">{{ roles[user.role] }}</td>
              <td tuiTd data-label="Stakeholder">
                @if (stakeholderId !== null) {
                  <a
                    tuiFade
                    tuiLink
                    [routerLink]="['/stakeholders', stakeholderId]"
                  >
                    {{ user.stakeholder }}
                  </a>
                }
              </td>
              <td tuiTd data-label="Status">
                @for (badge of user.badges; track badge.label) {
                  <span tuiBadge [appearance]="badge.appearance">
                    {{ badge.label }}
                  </span>
                }
              </td>
              <td tuiTd>
                @if (!self || stakeholderId !== null || capTable.package()) {
                  <button
                    tuiIconButton
                    size="xs"
                    tuiDropdown
                    tuiDropdownAlign="end"
                    tuiDropdownAuto
                    appearance="flat-grayscale"
                    iconStart="@tui.ellipsis-vertical"
                    [loading]="actions.pending(['user-actions', user.id])"
                  >
                    Actions
                    <tui-data-list
                      *tuiDropdown="let close"
                      size="s"
                      (click)="close()"
                    >
                      @if (!self && user.invited && !user.previous) {
                        <button
                          tuiOption
                          iconStart="@tui.mail"
                          (click)="reinvite(user)"
                        >
                          New invitation link
                        </button>
                      }
                      @if (
                        !self && !user.invited && !user.previous && !user.sso
                      ) {
                        <button
                          tuiOption
                          iconStart="@tui.key-round"
                          (click)="resetPassword(user)"
                        >
                          Reset password
                        </button>
                      }
                      @if (user.role !== 'holder') {
                        @if (stakeholderId !== null) {
                          <button
                            tuiOption
                            iconStart="@tui.unlink"
                            (click)="unlink(user)"
                          >
                            Unlink stakeholder
                          </button>
                        } @else if (capTable.package()) {
                          <button
                            tuiOption
                            iconStart="@tui.link"
                            (click)="link(user)"
                          >
                            Link to a stakeholder
                          </button>
                        }
                      }
                      @if (!self && user.sso) {
                        <button
                          tuiOption
                          iconStart="@tui.log-out"
                          (click)="turnOffSso(user)"
                        >
                          Turn off single sign-on
                        </button>
                      }
                      @if (!self && !user.sso) {
                        @if (user.role !== 'admin') {
                          <button
                            tuiOption
                            iconStart="@tui.shield-user"
                            (click)="setRole(user, 'admin')"
                          >
                            Make admin
                          </button>
                        }
                        @if (user.role !== 'viewer') {
                          <button
                            tuiOption
                            iconStart="@tui.eye"
                            (click)="setRole(user, 'viewer')"
                          >
                            Make viewer
                          </button>
                        }
                        @if (user.role !== 'holder' && stakeholderId !== null) {
                          <button
                            tuiOption
                            iconStart="@tui.wallet"
                            (click)="setRole(user, 'holder')"
                          >
                            Make holder
                          </button>
                        }
                      }
                      @if (!self) {
                        <button
                          tuiOption
                          iconStart="@tui.trash"
                          (click)="remove(user)"
                        >
                          Remove
                        </button>
                      }
                    </tui-data-list>
                  </button>
                }
              </td>
            </tr>
          } @empty {
            <tr>
              <td tuiTd colspan="5">
                <tui-block-status>
                  {{ users.error() || (q().trim() ? 'No matches.' : '') }}
                </tui-block-status>
              </td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
  imports: [
    TuiButtonLoading,
    RouterLink,
    Search,
    SortBy,
    TuiBadge,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
    TuiDataList,
    TuiDropdown,
    TuiFade,
    TuiHeader,
    TuiIcon,
    TuiLink,
    TuiSkeleton,
    TuiTable,
    TuiTitle,
  ],
})
export default class Users {
  private readonly dialogs = inject(TuiDialogService)
  protected readonly actions = inject(ActionService)

  protected readonly users = inject(UsersService)
  protected readonly capTable = inject(CapTableService)
  protected readonly session = inject(SessionService)
  protected readonly roles = ROLES
  protected readonly rows = computed(() =>
    (this.users.users() ?? [])
      .map(user => {
        const previous = !user.current && user.role === 'holder'
        const linkedStakeholderId = user.current ? user.stakeholderId : null
        return {
          ...user,
          previous,
          linkedStakeholderId,
          stakeholder:
            linkedStakeholderId === null
              ? ''
              : (this.capTable.stakeholders().get(linkedStakeholderId)?.name
                  .legal_name ?? linkedStakeholderId),
          badges: userBadges(user, previous),
        }
      })
      .filter(row =>
        matches(
          this.q(),
          row.username,
          ROLES[row.role],
          row.stakeholder,
          ...row.badges.map(badge => badge.label),
        ),
      ),
  )

  protected readonly bySignIn = (r: Row) => r.username
  protected readonly byRole = (r: Row) => ROLES[r.role]
  protected readonly byStakeholder = (r: Row) => r.stakeholder
  protected readonly byStatus = (r: Row) =>
    r.badges.map(badge => badge.label).join(', ')

  public readonly q = input('', { transform: searchText })

  constructor() {
    void this.users.load()
  }

  protected invite() {
    this.dialogs.open(INVITE, { data: { stakeholder: null } }).subscribe()
  }

  protected reinvite(user: User) {
    this.dialogs
      .open(INVITE, { data: { stakeholder: null, resend: user } })
      .subscribe()
  }

  protected resetPassword(user: User) {
    this.dialogs
      .open(INVITE, { data: { stakeholder: null, reset: user } })
      .subscribe()
  }

  protected setRole(user: User, role: Role) {
    return this.actions.run(['user-actions', user.id], () =>
      this.users.setRole(user.id, role),
    )
  }

  protected link(user: User) {
    this.dialogs.open(LINK, { data: user }).subscribe()
  }

  protected unlink(user: User) {
    return this.actions.run(['user-actions', user.id], () =>
      this.users.unlink(user),
    )
  }

  protected turnOffSso(user: User) {
    this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: 'Turn off single sign-on?',
        size: 's',
        data: {
          content: `They are signed out, keep their role, and get a link to set a password. Signing in through the identity provider with the same verified email turns it back on.`,
          yes: 'Turn off',
          no: 'Keep',
        },
      })
      .pipe(
        filter(Boolean),
        switchMap(() =>
          this.dialogs.open(INVITE, {
            data: { stakeholder: null, unlink: user },
          }),
        ),
      )
      .subscribe()
  }

  protected remove(user: User) {
    this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: 'Remove this user?',
        size: 's',
        data: {
          content:
            'They are signed out and this account is removed. If single sign-on grants them a staff role, signing in through it creates a new account.',
          yes: 'Remove',
          no: 'Keep',
          appearance: ['primary-destructive', 'flat'],
        },
      })
      .pipe(filter(Boolean))
      .subscribe(() =>
        this.actions.run(['user-actions', user.id], () =>
          this.users.remove(user.id),
        ),
      )
  }
}
