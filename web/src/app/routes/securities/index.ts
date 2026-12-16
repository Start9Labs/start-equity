import { Component, computed, inject, input, signal } from '@angular/core'
import { RouterLink } from '@angular/router'
import { expiredOptions, expireOptions, snapshot } from '@start-equity/engine'
import { repurchaseRights } from '@start-equity/engine/repurchase'
import {
  TuiButton,
  TuiIcon,
  TuiLink,
  TuiLoader,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiButtonLoading } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { Search, searchText } from '../../components/search'
import { SecuritiesTable } from '../../components/securities-table'
import { CapTableService, ledgerToday } from '../../services/cap-table.service'
import { newEntityId } from '../../services/entity-id'
import { SessionService } from '../../services/session.service'

@Component({
  template: `
    @if (service.securities()) {
      @if (expiry().options.length) {
        <div tuiNotification appearance="warning">
          {{ expiredNote() }}
          @if (admin()) {
            <button
              tuiButton
              size="xs"
              [loading]="expiring()"
              (click)="recordExpiry()"
            >
              Record their expiry
            </button>
          }
        </div>
      }
      @if (openRights().length) {
        <div tuiNotification appearance="info">
          The company has open repurchase rights:
          @for (right of openRights(); track right.key; let last = $last) {
            <a
              tuiLink
              [routerLink]="['/securities', right.securityId]"
              [queryParams]="{ asOf: right.asOf }"
            >
              {{ right.customId }}
            </a>
            ({{ right.shares }} until {{ right.deadline }}){{
              last ? '.' : ','
            }}
          }
        </div>
      }
      @if (expiryProblem(); as problem) {
        <div tuiNotification appearance="negative" role="alert">
          {{ problem }}
        </div>
      }
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.scroll-text" />
          <h3 tuiTitle>Securities</h3>
          <aside tuiAccessories><app-search [q]="q()" /></aside>
        </header>
        <table [appSecurities]="securities()" [search]="q()"></table>
      </div>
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

    [tuiNotification] button {
      margin-inline-start: 0.5rem;
    }
  `,
  imports: [
    TuiButton,
    TuiButtonLoading,
    TuiIcon,
    TuiLink,
    TuiNotification,
    RouterLink,
    Search,
    SecuritiesTable,
    TuiBlockStatus,
    TuiCardLarge,
    TuiHeader,
    TuiLoader,
    TuiTitle,
  ],
})
export default class Securities {
  private readonly session = inject(SessionService)
  protected readonly service = inject(CapTableService)
  protected readonly admin = computed(
    () => this.session.user()?.role === 'admin',
  )
  protected readonly expiring = signal(false)
  protected readonly expiryProblem = signal('')

  protected readonly openRights = computed(() => {
    const pkg = this.service.package()
    const state = this.service.snapshot()
    const book = this.service.repurchaseTerms()
    if (!pkg || !state || !book) return []
    const today = ledgerToday()
    return repurchaseRights(
      pkg,
      book,
      state.asOf === today ? state : snapshot(pkg, today),
    ).map(right => ({ ...right, key: `${right.securityId}:${right.shares}` }))
  })

  protected readonly expiry = computed(() => {
    const pkg = this.service.package()
    const date = ledgerToday()
    return { date, options: pkg ? expiredOptions(pkg, date) : [] }
  })
  protected readonly expiredNote = computed(() => {
    const { options } = this.expiry()
    const names = options.map(s => s.customId).join(', ')
    return `${options.length === 1 ? 'An option has' : `${options.length} options have`} passed the last day to exercise with shares still outstanding: ${names}.`
  })

  protected async recordExpiry() {
    this.expiring.set(true)
    this.expiryProblem.set('')
    try {
      const { package: pkg, seq } = this.service.loadedLedger()
      const expiries = expireOptions(pkg, this.expiry().date, newEntityId)
      const recorded = expiries.filter(expiry => 'transactions' in expiry)
      if (recorded.length) {
        await this.service.append(
          seq,
          recorded.flatMap(expiry => expiry.transactions),
          `Recorded the expiry of ${recorded.map(expiry => expiry.customId).join(', ')}`,
        )
      }
      const problems = expiries.flatMap(expiry =>
        'problem' in expiry ? [`${expiry.customId}: ${expiry.problem}`] : [],
      )
      if (problems.length) {
        this.expiryProblem.set(`Expiry not recorded for ${problems.join('; ')}`)
      }
    } catch (error) {
      this.expiryProblem.set((error as Error).message)
    } finally {
      this.expiring.set(false)
    }
  }

  protected readonly securities = computed(() =>
    [...(this.service.securities()?.values() ?? [])].sort((a, b) =>
      a.date.localeCompare(b.date),
    ),
  )

  public readonly q = input('', { transform: searchText })
}
