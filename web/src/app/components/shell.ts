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
  TuiScrollbar,
  TuiTextfield,
} from '@taiga-ui/core'
import { TuiInputDate } from '@taiga-ui/kit'
import { TuiNavigation } from '@taiga-ui/layout'
import { filter } from 'rxjs'
import { CapTableService } from '../services/cap-table.service'

@Component({
  template: `
    <header tuiNavigationHeader>
      <tui-icon icon="@tui.chart-pie" />
      <h1>StartEquity</h1>
      @if (service.package()?.issuer; as issuer) {
        <span class="issuer">{{ issuer.legal_name }}</span>
      }
      <label class="as-of">
        <span>As of</span>
        <tui-textfield>
          <input
            tuiInputDate
            aria-label="As of"
            [ngModel]="day()"
            (ngModelChange)="$event && service.setAsOf($event.toJSON())"
          />
        </tui-textfield>
      </label>
      <button
        tuiIconButton
        appearance="flat-grayscale"
        type="button"
        [iconStart]="dark() ? '@tui.sun' : '@tui.moon'"
        (click)="dark.set(!dark())"
      >
        Switch theme
      </button>
    </header>
    <aside [tuiNavigationAside]="open()">
      @for (route of routes; track $index) {
        <a
          tuiAsideItem
          routerLinkActive="active"
          [iconStart]="route.icon"
          [routerLink]="route.link"
        >
          {{ route.name }}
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
    <main>
      <tui-scrollbar>
        <router-outlet />
      </tui-scrollbar>
    </main>
  `,
  styles: `
    :host {
      display: grid;
      grid-template: 3rem 1fr / min-content 1fr;
      block-size: 100%;
      overflow: hidden;
    }

    header {
      grid-column: span 2;
    }

    h1 {
      font: var(--tui-typography-body-l);
      font-weight: bold;
    }

    tui-icon {
      margin-inline: 0.25rem 0.5rem;
    }

    .issuer {
      color: var(--tui-text-secondary);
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

    main {
      isolation: isolate;
      overflow: hidden;
      background: var(--tui-background-base-alt);
    }

    tui-scrollbar {
      block-size: 100%;
    }

    :where(router-outlet) + ::ng-deep :where(*) {
      display: block;
      inline-size: min(100% - 3rem, 90rem);
      margin: 1.5rem auto;
    }

    :host-context(tui-root._mobile) {
      .issuer,
      .as-of span {
        display: none;
      }

      :where(router-outlet) + ::ng-deep :where(*) {
        inline-size: calc(100% - 2rem);
        margin-block: 1rem;
      }
    }
  `,
  imports: [
    FormsModule,
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
    TuiButton,
    TuiIcon,
    TuiInputDate,
    TuiNavigation,
    TuiScrollbar,
    TuiTextfield,
  ],
})
export default class Shell {
  private readonly breakpoint = inject(TUI_BREAKPOINT)
  private readonly navigation = toSignal(
    inject(Router).events.pipe(filter(event => event instanceof NavigationEnd)),
  )

  protected readonly service = inject(CapTableService)
  protected readonly dark = inject(TUI_DARK_MODE)
  protected readonly day = computed(() => TuiDay.jsonParse(this.service.asOf()))
  protected readonly routes = [
    { name: 'Cap table', icon: '@tui.chart-pie', link: 'cap-table' },
    { name: 'Stakeholders', icon: '@tui.users', link: 'stakeholders' },
    { name: 'Securities', icon: '@tui.scroll-text', link: 'securities' },
    { name: 'Import', icon: '@tui.upload', link: 'import' },
  ] as const

  protected readonly open = linkedSignal<string[], boolean>({
    source: () => [this.breakpoint(), String(this.navigation())],
    computation: (source, previous) =>
      previous?.value !== false && source[0] !== 'mobile',
  })
}
