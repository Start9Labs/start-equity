import { Component, computed, inject, linkedSignal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { FormsModule } from '@angular/forms'
import {
  NavigationEnd,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router'
import { TuiDay } from '@taiga-ui/cdk'
import {
  TUI_BREAKPOINT,
  TUI_DARK_MODE,
  TuiButton,
  TuiIcon,
  TuiLink,
  TuiNotification,
  TuiNotificationService,
  TuiScrollbar,
  TuiTextfield,
} from '@taiga-ui/core'
import { TuiBadgeNotification, TuiInputDate } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiNavigation } from '@taiga-ui/layout'
import { filter } from 'rxjs'
import { CapTableService } from '../services/cap-table.service'
import { SessionService } from '../services/session.service'
import { Logo } from './logo'

interface NavRoute {
  name: string
  icon: string
  link: string | string[]
  /** Securities waiting for the signed-in account's acceptance. */
  waiting?: number
}

@Component({
  template: `
    <header tuiNavigationHeader>
      <img appLogo />
      <h1>StartEquity</h1>
      @if (service.issuerName(); as name) {
        <span class="issuer">{{ name }}</span>
      }
      @if (!onImport() && !onAccount()) {
        <label class="as-of">
          <span>As of</span>
          <tui-textfield>
            <input
              tuiInputDate
              aria-label="As of"
              [ngModel]="day()"
              (ngModelChange)="$event && service.setAsOf($event.toJSON())"
            />
            <tui-calendar *tuiDropdown />
          </tui-textfield>
        </label>
      }
      <button
        class="theme"
        tuiIconButton
        appearance="flat-grayscale"
        type="button"
        [iconStart]="dark() ? '@tui.sun' : '@tui.moon'"
        (click)="dark.set(!dark())"
      >
        Switch theme
      </button>
      @if (service.package() && session.user()?.role !== 'holder') {
        <button
          tuiIconButton
          appearance="flat-grayscale"
          type="button"
          iconStart="@tui.download"
          (click)="exportOcf()"
        >
          Export OCF
        </button>
      }
      <a
        tuiIconButton
        appearance="flat-grayscale"
        iconStart="@tui.circle-user-round"
        routerLink="/account"
      >
        Account
      </a>
      <button
        tuiIconButton
        appearance="flat-grayscale"
        type="button"
        iconStart="@tui.log-out"
        (click)="session.signOut()"
      >
        Sign out {{ session.user()?.username }}
      </button>
    </header>
    <section>
      <aside [tuiNavigationAside]="open()">
        @for (route of routes(); track route.name) {
          <a
            tuiAsideItem
            routerLinkActive="active"
            [iconStart]="route.icon"
            [queryParams]="{ q: null }"
            [routerLink]="route.link"
          >
            {{ route.name }}
            @if (route.waiting) {
              <tui-badge-notification size="s">
                {{ route.waiting }}
              </tui-badge-notification>
            }
          </a>
        }
        <footer>
          <button
            tuiAsideItem
            type="button"
            [iconStart]="open() ? '@tui.chevron-left' : '@tui.chevron-right'"
            (click)="open.set(!open())"
          >
            {{ open() ? 'Collapse' : 'Expand' }}
          </button>
        </footer>
      </aside>
      <main tuiNavigationMain>
        <tui-scrollbar>
          @if (service.importing(); as started) {
            @if (!onImport()) {
              <div tuiNotification appearance="warning" class="importing">
                An import from Pulley is in progress{{
                  started.startedBy ? ', started by ' + started.startedBy : ''
                }}. The cap table stays as it is until the import finishes.
                @if (session.user()?.role === 'admin') {
                  <a tuiLink routerLink="import">Continue the import</a>
                }
              </div>
            }
          }
          @if (
            service.noEquity() &&
            !onImport() &&
            !onAccount() &&
            !onAdministration()
          ) {
            <tui-block-status>
              <tui-icon tuiSlot="top" icon="@tui.chart-pie" />
              <h2>
                {{
                  session.user()?.role === 'holder'
                    ? 'No access to the current cap table'
                    : 'No cap table yet'
                }}
              </h2>
              @if (session.user()?.role === 'holder') {
                Ask an admin to invite you to the current cap table.
              }
              @if (session.user()?.role === 'viewer') {
                An admin has not imported one yet.
              }
              @if (session.user()?.role === 'admin') {
                @if (service.importing()) {
                  Finish the import in progress to begin.
                } @else {
                  <span>
                    Import one from Pulley or
                    <a tuiLink routerLink="import-ocf">an OCF package</a>
                    to begin.
                  </span>
                }
              }
              @if (session.user()?.role === 'admin') {
                <a tuiButton routerLink="import">
                  {{
                    service.importing()
                      ? 'Continue the import'
                      : 'Import from Pulley'
                  }}
                </a>
              }
            </tui-block-status>
          } @else {
            <router-outlet />
          }
        </tui-scrollbar>
      </main>
    </section>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      block-size: 100%;
      overflow: hidden;
    }

    // On the header and aside, which Taiga keeps dark, so they resolve the dark elevation in either theme.
    header,
    aside {
      --tui-theme-color: var(--tui-background-elevation-1);
    }

    header {
      clip-path: inset(0);
    }

    h1 {
      font: var(--tui-typography-body-l);
      font-weight: bold;
    }

    [appLogo] {
      margin-inline: 0.25rem 0.5rem;
    }

    .issuer {
      color: var(--tui-text-secondary);
    }

    .importing {
      margin-block-end: 1rem;
    }

    .theme {
      margin-inline-start: auto;
    }

    .as-of + .theme {
      margin-inline-start: 0;
    }

    .as-of {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin-inline-start: auto;
      color: var(--tui-text-secondary);

      tui-textfield {
        inline-size: 9rem;
      }
    }

    section {
      display: flex;
      flex: 1;
      overflow: hidden;
      background: var(--tui-background-base-alt);
    }

    // Sized with its padding so it ends at main's 1.5rem bottom border, matching the gap above the content.
    tui-scrollbar {
      box-sizing: border-box;
      block-size: 100%;
      min-inline-size: 100%;
      padding-block-start: 1.5rem;
      border-radius: var(--tui-radius-s);

      > ::ng-deep tui-scroll-controls {
        transform: translateX(1.5rem);
      }
    }

    aside {
      --tui-background-neutral-1-hover: var(--tui-background-elevation-2);
      --tui-background-neutral-1-pressed: var(--tui-background-elevation-3);
    }

    :host-context(tui-root._mobile) {
      .issuer,
      .as-of span {
        display: none;
      }

      main {
        min-inline-size: calc(100vw - 3rem);
        border: 0.375rem solid transparent;
      }

      // A page's own heading lines up with the text inside its cards.
      router-outlet + ::ng-deep * > header[tuiHeader]:first-child {
        padding-inline: 1.25rem;
      }

      tui-scrollbar {
        padding: 0;

        // The thumb's painted 0.25rem, inside a 0.25rem transparent border, lands in main's 0.375rem border.
        > ::ng-deep tui-scroll-controls {
          transform: translateX(0.625rem);
        }
      }
    }
  `,
  imports: [
    Logo,
    FormsModule,
    TuiBadgeNotification,
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
    TuiButton,
    TuiIcon,
    TuiInputDate,
    TuiLink,
    TuiNotification,
    TuiNavigation,
    TuiScrollbar,
    TuiTextfield,
    TuiBlockStatus,
  ],
})
export default class Shell {
  private readonly breakpoint = inject(TUI_BREAKPOINT)
  protected readonly navigation = toSignal(
    inject(Router).events.pipe(filter(event => event instanceof NavigationEnd)),
  )

  protected readonly onImport = computed(
    () => !!this.navigation()?.urlAfterRedirects.startsWith('/import'),
  )
  protected readonly onAccount = computed(
    () => !!this.navigation()?.urlAfterRedirects.startsWith('/account'),
  )
  protected readonly onAdministration = computed(() => {
    const url = this.navigation()?.urlAfterRedirects
    return url?.startsWith('/users') || url?.startsWith('/activity')
  })
  protected readonly service = inject(CapTableService)
  protected readonly session = inject(SessionService)
  protected readonly dark = inject(TUI_DARK_MODE)
  protected readonly day = computed(() => TuiDay.jsonParse(this.service.asOf()))
  protected readonly routes = computed((): NavRoute[] => {
    const user = this.session.user()
    const stakeholderId =
      user?.role === 'holder'
        ? user.stakeholderId
        : this.service.ownStakeholder()
    const mine =
      stakeholderId === null
        ? []
        : [
            {
              name: 'My equity',
              icon: '@tui.wallet',
              link: ['stakeholders', stakeholderId],
              waiting: this.service.awaitingAcceptance().length,
            },
          ]
    return user?.role === 'holder' ? mine : [...mine, ...this.capTableRoutes()]
  })

  private readonly capTableRoutes = computed((): NavRoute[] => [
    { name: 'Cap table', icon: '@tui.chart-pie', link: 'cap-table' },
    { name: 'Stakeholders', icon: '@tui.users', link: 'stakeholders' },
    { name: 'Securities', icon: '@tui.scroll-text', link: 'securities' },
    { name: 'Stock classes', icon: '@tui.layers', link: 'stock-classes' },
    { name: 'Valuations', icon: '@tui.badge-dollar-sign', link: 'valuations' },
    { name: 'Plans', icon: '@tui.briefcase-business', link: 'plans' },
    {
      name: 'Vesting schedules',
      icon: '@tui.calendar-clock',
      link: 'vesting-schedules',
    },
    { name: 'Documents', icon: '@tui.files', link: 'documents' },
    ...(this.service.package()
      ? [{ name: 'Reports', icon: '@tui.file-spreadsheet', link: 'reports' }]
      : []),
    ...(this.service.package()
      ? [{ name: 'Exercises', icon: '@tui.hand-coins', link: 'exercises' }]
      : []),
    ...(this.session.user()?.role === 'admin' &&
    (this.service.package() === null || this.service.importing())
      ? [{ name: 'Import from Pulley', icon: '@tui.upload', link: 'import' }]
      : []),
    ...(this.session.user()?.role === 'admin' &&
    this.service.package() === null &&
    !this.service.importing()
      ? [{ name: 'Import OCF', icon: '@tui.package', link: 'import-ocf' }]
      : []),
    ...(this.session.user()?.role === 'admin' && this.service.package()
      ? [
          { name: 'Drafts', icon: '@tui.file-pen', link: 'drafts' },
          { name: 'Pro formas', icon: '@tui.calculator', link: 'rounds' },
        ]
      : []),
    ...(this.session.user()?.role === 'admin'
      ? [
          { name: 'Users', icon: '@tui.user-cog', link: 'users' },
          { name: 'Activity', icon: '@tui.history', link: 'activity' },
        ]
      : []),
  ])

  private readonly notifications = inject(TuiNotificationService)

  protected exportOcf() {
    this.service.exportOcf().catch((error: Error) =>
      this.notifications
        .open(error.message, {
          appearance: 'negative',
          label: 'Export failed',
        })
        .subscribe(),
    )
  }

  protected readonly open = linkedSignal<string[], boolean>({
    source: () => [this.breakpoint(), String(this.navigation())],
    computation: (source, previous) =>
      previous?.value !== false && source[0] !== 'mobile',
  })
}
