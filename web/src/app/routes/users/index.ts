import { Component, inject } from '@angular/core'
import { RouterLink } from '@angular/router'
import { TuiTable } from '@taiga-ui/addon-table'
import {
  TuiButton,
  TuiDataList,
  TuiDialogService,
  TuiDropdown,
  TuiIcon,
  TuiLink,
  TuiNotificationService,
  TuiTitle,
} from '@taiga-ui/core'
import { TUI_CONFIRM, TuiBadge, TuiSkeleton } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { filter, switchMap } from 'rxjs'
import { ApiService, type User } from '../../services/api.service'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'
import { UsersService } from '../../services/users.service'
import { INVITE, type LinkRequest } from './invite'

const ROLES = { admin: 'Admin', viewer: 'Viewer', holder: 'Holder' }

@Component({
  template: `
    <div tuiCardLarge="compact" appearance="floating">
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.user-cog" />
        <h3 tuiTitle>Users</h3>
        <aside tuiAccessories>
          <button tuiButton iconStart="@tui.user-plus" (click)="invite()">
            Invite
          </button>
        </aside>
      </header>
      <table tuiTable class="g-table" [tuiSkeleton]="!users.users()">
        <thead>
          <tr>
            <th tuiTh>Sign-in</th>
            <th tuiTh>Role</th>
            <th tuiTh>Stakeholder</th>
            <th tuiTh>Status</th>
            <th tuiTh></th>
          </tr>
        </thead>
        <tbody>
          @for (user of users.users(); track user.id) {
            @let previous = !user.current;
            <tr>
              <td tuiTd>{{ user.username }}</td>
              <td tuiTd data-label="Role">
                {{ user.role === null ? '–' : roles[user.role] }}
              </td>
              <td tuiTd data-label="Stakeholder">
                @if (user.stakeholderId !== null && user.current) {
                  <a
                    tuiLink
                    [routerLink]="['/stakeholders', user.stakeholderId]"
                  >
                    {{
                      capTable.stakeholders().get(user.stakeholderId)?.name
                        ?.legal_name ?? user.stakeholderId
                    }}
                  </a>
                }
              </td>
              <td tuiTd data-label="Status">
                @if (user.role === null) {
                  <span tuiBadge appearance="warning">No access</span>
                } @else if (previous) {
                  <span tuiBadge appearance="warning">Previous cap table</span>
                } @else if (user.invited) {
                  <span tuiBadge appearance="warning">
                    Invited until
                    {{ user.invitationExpiresAt?.slice(0, 10) ?? '–' }}
                  </span>
                } @else {
                  <span tuiBadge appearance="positive">Active</span>
                }
                @if (user.sso) {
                  <span tuiBadge appearance="info">Single sign-on</span>
                }
              </td>
              <td tuiTd>
                @if (user.username !== session.user()?.username) {
                  <button
                    tuiIconButton
                    size="xs"
                    tuiDropdown
                    tuiDropdownAlign="end"
                    tuiDropdownAuto
                    appearance="flat-grayscale"
                    iconStart="@tui.ellipsis-vertical"
                  >
                    Actions
                    <tui-data-list
                      *tuiDropdown="let close"
                      size="s"
                      (click)="close()"
                    >
                      @if (user.invited && !previous) {
                        <button
                          tuiOption
                          iconStart="@tui.mail"
                          (click)="reinvite(user)"
                        >
                          New invitation link
                        </button>
                      }
                      @if (!user.invited && user.current && !user.sso) {
                        <button
                          tuiOption
                          iconStart="@tui.key-round"
                          (click)="resetPassword(user)"
                        >
                          Reset password
                        </button>
                      }
                      @if (user.sso && user.role !== null) {
                        <button
                          tuiOption
                          iconStart="@tui.unlink"
                          (click)="unlink(user)"
                        >
                          Turn off single sign-on
                        </button>
                      }
                      @if (!user.sso && user.role === 'viewer') {
                        <button
                          tuiOption
                          iconStart="@tui.shield-user"
                          (click)="setRole(user, 'admin')"
                        >
                          Make admin
                        </button>
                      } @else if (!user.sso && user.role === 'admin') {
                        <button
                          tuiOption
                          iconStart="@tui.eye"
                          (click)="setRole(user, 'viewer')"
                        >
                          Make viewer
                        </button>
                      }
                      <button
                        tuiOption
                        iconStart="@tui.trash"
                        (click)="remove(user)"
                      >
                        Remove
                      </button>
                    </tui-data-list>
                  </button>
                }
              </td>
            </tr>
          } @empty {
            <tr>
              <td tuiTd colspan="5">
                <tui-block-status>{{ users.error() }}</tui-block-status>
              </td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
  imports: [
    RouterLink,
    TuiBadge,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
    TuiDataList,
    TuiDropdown,
    TuiHeader,
    TuiIcon,
    TuiLink,
    TuiSkeleton,
    TuiTable,
    TuiTitle,
  ],
})
export default class Users {
  private readonly api = inject(ApiService)
  private readonly dialogs = inject(TuiDialogService)
  private readonly notifications = inject(TuiNotificationService)

  protected readonly users = inject(UsersService)
  protected readonly capTable = inject(CapTableService)
  protected readonly session = inject(SessionService)
  protected readonly roles = ROLES

  constructor() {
    void this.users.load()
  }

  protected invite() {
    this.dialogs.open(INVITE, { data: { stakeholder: null } }).subscribe()
  }

  protected reinvite(user: User) {
    this.openLink({
      pendingTitle: 'New invitation link',
      label: 'Invitation link',
      send: () => this.api.reinvite(user.id),
    }).subscribe()
  }

  protected resetPassword(user: User) {
    this.openLink({
      pendingTitle: 'Reset password',
      label: 'Reset link',
      send: () => this.api.resetPassword(user.id),
    }).subscribe()
  }

  protected unlink(user: User) {
    this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: 'Turn off single sign-on?',
        size: 's',
        data: {
          content:
            'They are signed out and get a link to set a password. Signing in through the identity provider with the same verified email turns it back on.',
          yes: 'Turn off',
          no: 'Keep',
        },
      })
      .pipe(
        filter(Boolean),
        switchMap(() =>
          this.openLink({
            pendingTitle: 'Turn off single sign-on',
            label: 'Password link',
            send: () => this.api.unlinkSso(user.id),
          }),
        ),
      )
      .subscribe()
  }

  protected setRole(user: User, role: 'admin' | 'viewer') {
    this.run(() => this.users.setRole(user.id, role))
  }

  protected remove(user: User) {
    this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: 'Remove this user?',
        size: 's',
        data: {
          content: user.sso
            ? 'This removes their StartEquity account and signs them out. Their provider’s groups may still allow them to sign in again.'
            : 'They are signed out and can no longer sign in.',
          yes: 'Remove',
          no: 'Keep',
          appearance: ['primary-destructive', 'flat'],
        },
      })
      .pipe(filter(Boolean))
      .subscribe(() => this.run(() => this.users.remove(user.id)))
  }

  private openLink(link: LinkRequest) {
    return this.dialogs.open(INVITE, { data: { link } })
  }

  private run(action: () => Promise<void>) {
    action().catch((error: Error) =>
      this.notifications
        .open(error.message, { appearance: 'negative', label: 'Failed' })
        .subscribe(),
    )
  }
}
