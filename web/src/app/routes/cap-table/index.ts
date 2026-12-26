import { KeyValuePipe } from '@angular/common'
import { Component, computed, inject, input } from '@angular/core'
import { RouterLink } from '@angular/router'
import type { Holding, Stakeholder } from '@start-equity/engine'
import { TuiTable } from '@taiga-ui/addon-table'
import {
  TuiButton,
  TuiDialogService,
  TuiIcon,
  TuiLink,
  TuiLoader,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { OBJECT_FORM } from '../../components/object-form'
import { matches, Search, searchText } from '../../components/search'
import { SortBy } from '../../components/sort'
import {
  formatOwnership,
  formatQuantity,
  OwnershipPipe,
  QuantityPipe,
} from '../../pipes/format'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'
import { EXPORT } from './export'

interface Row {
  stakeholder: Stakeholder
  holding: Holding
  stock: ReadonlyMap<string, string>
  awards: string
  warrants: string
  fullyDiluted: string
  ownership: string
  voting: string
}

@Component({
  template: `
    @if (service.snapshot(); as s) {
      @let issuer = service.package()!.issuer;
      <header tuiHeader>
        <hgroup tuiTitle>
          <h2>{{ issuer.legal_name }}</h2>
          <span tuiSubtitle>
            Formed {{ issuer.formation_date }} in
            {{ issuer.country_of_formation
            }}{{
              issuer.country_subdivision_of_formation
                ? '-' + issuer.country_subdivision_of_formation
                : issuer.country_subdivision_name_of_formation
                  ? ', ' + issuer.country_subdivision_name_of_formation
                  : ''
            }}
          </span>
        </hgroup>
        <aside tuiAccessories>
          @if (admin()) {
            <button
              tuiButton
              appearance="secondary"
              size="s"
              (click)="editCompany()"
            >
              Edit company
            </button>
          }
          <button
            tuiButton
            appearance="secondary"
            size="s"
            iconStart="@tui.download"
            (click)="export()"
          >
            Export
          </button>
        </aside>
      </header>
      <section class="totals">
        <div tuiCardLarge="compact" appearance="floating">
          <span tuiTitle>
            <b>{{ s.totals.outstanding | quantity }}</b>
            <span tuiSubtitle>Shares outstanding</span>
          </span>
        </div>
        <div tuiCardLarge="compact" appearance="floating">
          <span tuiTitle>
            <b>{{ s.totals.fullyDiluted | quantity }}</b>
            <span tuiSubtitle>Fully diluted</span>
          </span>
        </div>
        <div tuiCardLarge="compact" appearance="floating">
          <span tuiTitle>
            <b>{{ s.totals.equityCompensation | quantity }}</b>
            <span tuiSubtitle>Awards outstanding</span>
          </span>
        </div>
        <div tuiCardLarge="compact" appearance="floating">
          <span tuiTitle>
            <b>{{ s.totals.poolAvailable | quantity }}</b>
            <span tuiSubtitle>Pool available</span>
          </span>
        </div>
        @for (
          convertible of s.totals.convertibles | keyvalue;
          track convertible.key
        ) {
          <div tuiCardLarge="compact" appearance="floating">
            <span tuiTitle>
              <b>{{ convertible.value | quantity }} {{ convertible.key }}</b>
              <span tuiSubtitle>Convertibles outstanding</span>
            </span>
          </div>
        }
      </section>

      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.users" />
          <h3 tuiTitle>Holdings</h3>
          <aside tuiAccessories><app-search [q]="q()" /></aside>
        </header>
        <table tuiTable class="g-table">
          <thead>
            <tr>
              <th tuiTh [sorter]="byName | sortBy">Stakeholder</th>
              @for (cls of classes(); track cls.id) {
                <th tuiTh class="g-num" [sorter]="byClass | sortBy: cls.id">
                  {{ cls.name }}
                </th>
              }
              @if (!s.totals.equityCompensation.isZero()) {
                <th tuiTh class="g-num" [sorter]="byAwards | sortBy">Awards</th>
              }
              @if (!s.totals.warrants.isZero()) {
                <th tuiTh class="g-num" [sorter]="byWarrants | sortBy">
                  Warrants
                </th>
              }
              <th tuiTh class="g-num" [sorter]="byFullyDiluted | sortBy">
                Fully diluted
              </th>
              <th tuiTh class="g-num" [sorter]="byOwnership | sortBy">
                Fully diluted %
              </th>
              <th tuiTh class="g-num" [sorter]="byVoting | sortBy">Voting %</th>
            </tr>
          </thead>
          <tbody>
            @for (row of rows() | tuiTableSort; track row.stakeholder.id) {
              <tr>
                <td tuiTd>
                  <a
                    class="g-wrap"
                    tuiLink
                    [routerLink]="['/stakeholders', row.stakeholder.id]"
                  >
                    {{ row.stakeholder.name.legal_name }}
                  </a>
                </td>
                @for (cls of classes(); track cls.id) {
                  <td
                    tuiTd
                    class="g-num"
                    [attr.data-label]="cls.name"
                    [class._empty]="!row.stock.get(cls.id)"
                  >
                    {{ row.stock.get(cls.id) }}
                  </td>
                }
                @if (!s.totals.equityCompensation.isZero()) {
                  <td
                    tuiTd
                    class="g-num"
                    data-label="Awards"
                    [class._empty]="!row.awards"
                  >
                    {{ row.awards }}
                  </td>
                }
                @if (!s.totals.warrants.isZero()) {
                  <td
                    tuiTd
                    class="g-num"
                    data-label="Warrants"
                    [class._empty]="!row.warrants"
                  >
                    {{ row.warrants }}
                  </td>
                }
                <td tuiTd class="g-num" data-label="Fully diluted">
                  {{ row.fullyDiluted }}
                </td>
                <td tuiTd class="g-num" data-label="Fully diluted %">
                  {{ row.ownership }}
                </td>
                <td tuiTd class="g-num" data-label="Voting %">
                  {{ row.voting }}
                </td>
              </tr>
            } @empty {
              <tr>
                <td tuiTd [attr.colspan]="columns()">
                  <tui-block-status>
                    {{
                      q().trim()
                        ? 'No matches.'
                        : 'Nothing has been issued yet.'
                    }}
                  </tui-block-status>
                </td>
              </tr>
            }
          </tbody>
          @if (!s.totals.poolAvailable.isZero()) {
            <tfoot>
              <tr>
                <td tuiTd [attr.colspan]="columns() - 3">Unallocated pool</td>
                <td tuiTd class="g-num" data-label="Fully diluted">
                  {{ s.totals.poolAvailable | quantity }}
                </td>
                <td tuiTd class="g-num" data-label="Fully diluted %">
                  {{
                    s.totals.poolAvailable.div(s.totals.fullyDiluted)
                      | ownership
                  }}
                </td>
                <td tuiTd class="g-num _empty" data-label="Voting %"></td>
              </tr>
            </tfoot>
          }
        </table>
      </div>
    } @else if (service.error(); as error) {
      <tui-block-status size="l">
        <h2>The cap table couldn't be computed</h2>
        <span>{{ error }}</span>
        @if (service.package()) {
          <button tuiButton appearance="secondary" (click)="export()">
            Export
          </button>
        }
      </tui-block-status>
    } @else {
      <tui-loader size="l" />
    }
  `,
  styles: `
    .totals {
      margin-block-end: 1rem;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
      gap: 1rem;
    }
  `,
  imports: [
    KeyValuePipe,
    OwnershipPipe,
    QuantityPipe,
    RouterLink,
    Search,
    SortBy,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
    TuiHeader,
    TuiIcon,
    TuiLink,
    TuiLoader,
    TuiTable,
    TuiTitle,
  ],
})
export default class CapTable {
  private readonly dialogs = inject(TuiDialogService)
  private readonly session = inject(SessionService)
  protected readonly service = inject(CapTableService)
  protected readonly admin = computed(
    () => this.session.user()?.role === 'admin',
  )

  protected editCompany() {
    this.dialogs.open(OBJECT_FORM, { data: { kind: 'issuer' } }).subscribe()
  }

  protected export() {
    this.dialogs.open(EXPORT).subscribe()
  }

  protected readonly classes = computed(() => {
    const s = this.service.snapshot()
    return s
      ? [...s.stockClasses]
          .filter(([, state]) => !state.outstanding.isZero())
          .map(([id]) => this.service.stockClasses().get(id)!)
      : []
  })

  private readonly holdings = computed((): Row[] => {
    const s = this.service.snapshot()
    const classes = this.classes()
    return s
      ? [...s.holdings.values()]
          .filter(holding => !holding.fullyDiluted.isZero())
          .map(holding => ({
            stakeholder: this.service
              .stakeholders()
              .get(holding.stakeholderId)!,
            holding,
            stock: new Map(
              classes.map(({ id }) => [
                id,
                formatQuantity(holding.stock.get(id)),
              ]),
            ),
            awards: formatQuantity(holding.equityCompensation, ''),
            warrants: formatQuantity(holding.warrants, ''),
            fullyDiluted: formatQuantity(holding.fullyDiluted),
            ownership: formatOwnership(holding.ownership),
            voting: formatOwnership(holding.voting),
          }))
          .sort((a, b) => b.holding.ownership.comparedTo(a.holding.ownership))
      : []
  })

  protected readonly rows = computed(() => {
    const q = this.q()
    const holdings = this.holdings()
    return q.trim()
      ? holdings.filter(row =>
          matches(
            q,
            row.stakeholder.name.legal_name,
            ...row.stock.values(),
            row.awards,
            row.warrants,
            row.fullyDiluted,
            row.ownership,
            row.voting,
          ),
        )
      : holdings
  })

  protected readonly columns = computed(() => {
    const s = this.service.snapshot()
    return (
      4 +
      this.classes().length +
      Number(!!s && !s.totals.equityCompensation.isZero()) +
      Number(!!s && !s.totals.warrants.isZero())
    )
  })

  protected readonly byName = (r: Row) => r.stakeholder.name.legal_name
  protected readonly byClass = (r: Row, id: string) => r.holding.stock.get(id)
  protected readonly byAwards = (r: Row) =>
    r.awards ? r.holding.equityCompensation : null
  protected readonly byWarrants = (r: Row) =>
    r.warrants ? r.holding.warrants : null
  protected readonly byFullyDiluted = (r: Row) => r.holding.fullyDiluted
  protected readonly byOwnership = (r: Row) => r.holding.ownership
  protected readonly byVoting = (r: Row) => r.holding.voting

  public readonly q = input('', { transform: searchText })
}
