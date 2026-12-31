import { Component, computed, inject, linkedSignal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { FormsModule } from '@angular/forms'
import {
  NavigationEnd,
  Router,
  RouterLink,
  RouterOutlet,
} from '@angular/router'
import { TuiDay } from '@taiga-ui/cdk'
import {
  TUI_BREAKPOINT,
  TUI_DARK_MODE,
  TuiButton,
  TuiDialogService,
  TuiIcon,
  TuiNotification,
  TuiTextfield,
} from '@taiga-ui/core'
import {
  TuiButtonLoading,
  TuiBadgeNotification,
  TuiChevron,
  TuiInputDate,
} from '@taiga-ui/kit'
import { TuiBlockStatus, TuiNavigation } from '@taiga-ui/layout'
import { filter } from 'rxjs'
import { version } from '../../../package.json'
import { ActionService } from '../services/action.service'
import { CapTableService } from '../services/cap-table.service'
import { SessionService } from '../services/session.service'
import { Logo } from './logo'

interface NavItem {
  name: string
  link: string
}

interface NavRoute {
  name: string
  icon: string
  link?: string | string[]
  items?: readonly NavItem[]
  /** Securities waiting for the signed-in account to accept them or sign their amendment. */
  waiting?: number
}

/** A group of pages, or its page alone when the account sees only one. */
const group = (
  name: string,
  icon: string,
  items: readonly NavItem[],
): NavRoute[] =>
  items.length > 1
    ? [{ name, icon, items }]
    : items.map(item => ({ ...item, icon }))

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
      @if (!session.user()?.viewing) {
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
          [loading]="actions.pending(['sign-out'])"
          (click)="signOut()"
        >
          Sign out {{ session.user()?.username }}
        </button>
      }
    </header>
    <section>
      <aside [tuiNavigationAside]="open()">
        @for (route of routes(); track route.name) {
          @if (route.items; as items) {
            <tui-aside-group
              [open]="openGroups().has(route.name)"
              (openChange)="toggle(route.name, $event)"
            >
              <button
                tuiAsideItem
                tuiChevron
                type="button"
                [iconStart]="route.icon"
              >
                {{ route.name }}
                <ng-template>
                  @for (item of items; track item.name) {
                    <a
                      tuiAsideItem
                      [queryParams]="{ q: null }"
                      [routerLink]="item.link"
                    >
                      {{ item.name }}
                    </a>
                  }
                </ng-template>
              </button>
            </tui-aside-group>
          } @else {
            <a
              tuiAsideItem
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
          @if (open()) {
            <small>Version {{ version }}</small>
          }
        </footer>
      </aside>
      <main tuiNavigationMain>
        @if (session.user()?.viewing) {
          <div tuiNotification appearance="warning" class="viewing">
            <span>
              Viewing StartEquity as
              {{ service.viewedHolder() ?? 'a holder' }}. Nothing can be changed
              here.
            </span>
            <button
              tuiButton
              appearance="secondary"
              size="s"
              type="button"
              (click)="session.stopViewing()"
            >
              Stop viewing
            </button>
          </div>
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
              An admin has not set one up yet.
            }
            @if (session.user()?.role === 'admin') {
              Create your company, or import its cap table from an OCF package.
            }
            @if (session.user()?.role === 'admin') {
              <button
                tuiButton
                type="button"
                [loading]="actions.pending(['create-company'])"
                (click)="createCompany()"
              >
                Create a company
              </button>
            }
            @if (session.user()?.role === 'admin') {
              <a tuiButton appearance="secondary" routerLink="import-ocf">
                Import OCF
              </a>
            }
          </tui-block-status>
        } @else {
          <router-outlet />
        }
      </main>
    </section>
  `,
  styles: `
    // On the header and aside, which Taiga keeps dark, so they resolve the dark elevation in either theme.
    header,
    aside {
      --tui-theme-color: var(--tui-background-elevation-1);
    }

    // Workaround: taiga-ui#15709. The header and aside ignore safe areas.
    :host > header[tuiNavigationHeader] {
      inset-block-start: env(safe-area-inset-top);
      inline-size: 100%;
    }

    // Workaround: taiga-ui#15707. The page scrollbar covers the header's end.
    header > :last-child {
      margin-inline-end: 0.5rem;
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
      background: var(--tui-background-base-alt);
    }

    // Workaround: taiga-ui#15709. The header and aside ignore safe areas.
    section > aside {
      inset-block-start: calc(3rem + env(safe-area-inset-top));
      block-size: calc(100dvh - 3rem - env(safe-area-inset-top));
      padding-block-end: calc(0.25rem + env(safe-area-inset-bottom));
      --tui-background-neutral-1-hover: var(--tui-background-elevation-2);
      --tui-background-neutral-1-pressed: var(--tui-background-elevation-3);
    }

    small {
      display: block;
      padding: 0.25rem 0.75rem;
      color: var(--tui-text-tertiary);
      font: var(--tui-typography-body-xs);
      white-space: nowrap;
    }

    main {
      padding-block-end: env(safe-area-inset-bottom);
    }

    .viewing {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem 1rem;
      margin-block-start: 1rem;
    }

    :host-context(tui-root._mobile) {
      h1,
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
    }
  `,
  imports: [
    TuiButtonLoading,
    Logo,
    FormsModule,
    TuiBadgeNotification,
    RouterLink,
    RouterOutlet,
    TuiButton,
    TuiChevron,
    TuiIcon,
    TuiInputDate,
    TuiNavigation,
    TuiNotification,
    TuiTextfield,
    TuiBlockStatus,
  ],
})
export default class Shell {
  protected readonly version = version
  protected readonly actions = inject(ActionService)
  private readonly breakpoint = inject(TUI_BREAKPOINT)
  private readonly dialogs = inject(TuiDialogService)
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
              waiting:
                this.service.awaitingAcceptance().length +
                this.service.amendmentsToSign().length,
            },
          ]
    return user?.role === 'holder' ? mine : [...mine, ...this.capTableRoutes()]
  })

  private readonly capTableRoutes = computed((): NavRoute[] => {
    const admin = this.session.user()?.role === 'admin'
    const pkg = this.service.package()
    return [
      { name: 'Cap table', icon: '@tui.chart-pie', link: 'cap-table' },
      { name: 'Stakeholders', icon: '@tui.users', link: 'stakeholders' },
      { name: 'Securities', icon: '@tui.scroll-text', link: 'securities' },
      ...(admin && pkg === null
        ? [{ name: 'Import OCF', icon: '@tui.package', link: 'import-ocf' }]
        : []),
      ...group('Company', '@tui.building-2', [
        { name: 'Details', link: 'company' },
        { name: 'Stock classes', link: 'stock-classes' },
        { name: 'Plans', link: 'plans' },
        { name: 'Vesting schedules', link: 'vesting-schedules' },
        { name: 'Valuations', link: 'valuations' },
      ]),
      ...group('Transactions', '@tui.arrow-left-right', [
        ...(admin && pkg ? [{ name: 'Drafts', link: 'drafts' }] : []),
        ...(pkg ? [{ name: 'Exercises', link: 'exercises' }] : []),
        ...(admin && pkg ? [{ name: 'Pro formas', link: 'rounds' }] : []),
      ]),
      ...group('Documents', '@tui.files', [
        { name: 'Files', link: 'files' },
        ...(admin && pkg ? [{ name: 'Templates', link: 'templates' }] : []),
      ]),
      ...(admin
        ? group('Admin', '@tui.settings', [
            { name: 'Users', link: 'users' },
            { name: 'Activity', link: 'activity' },
          ])
        : []),
    ]
  })

  private readonly currentPath = computed(
    () => this.navigation()?.urlAfterRedirects.split(/[?#]/, 1)[0],
  )
  private readonly currentGroup = computed(() => {
    const page = this.currentPath()?.split('/')[1]
    return this.routes().find(route =>
      route.items?.some(item => item.link === page),
    )?.name
  })

  /** Changing pages opens the destination group. Query edits preserve expansion. */
  protected readonly openGroups = linkedSignal({
    source: () => ({ path: this.currentPath(), group: this.currentGroup() }),
    computation: ({ group }, previous): ReadonlySet<string> => {
      const names = new Set(previous?.value)
      if (group) names.add(group)
      return names
    },
  })

  protected signOut() {
    return this.actions.run(['sign-out'], () => this.session.signOut())
  }

  protected toggle(name: string, open: boolean) {
    this.openGroups.update(names => {
      const next = new Set(names)
      if (open) next.add(name)
      else next.delete(name)
      return next
    })
  }

  protected readonly open = linkedSignal<string[], boolean>({
    source: () => [this.breakpoint(), String(this.navigation())],
    computation: (source, previous) =>
      previous?.value !== false && source[0] !== 'mobile',
  })

  protected createCompany() {
    void this.actions.run(['create-company'], async () => {
      const { OBJECT_FORM } = await import('./object-form')
      this.dialogs.open(OBJECT_FORM, { data: { kind: 'issuer' } }).subscribe()
    })
  }
}
