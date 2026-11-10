import { KeyValuePipe, TitleCasePipe } from '@angular/common'
import { Component, computed, inject } from '@angular/core'
import { RouterLink } from '@angular/router'
import type { Holding, Stakeholder } from '@start-equity/engine'
import { TuiComparator, TuiTable } from '@taiga-ui/addon-table'
import { TuiLink, TuiLoader, TuiTitle, TuiIcon } from '@taiga-ui/core'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { AuthorizedPipe, OwnershipPipe, QuantityPipe } from '../../pipes/format'
import { CapTableService } from '../../services/cap-table.service'

interface Row {
  stakeholder: Stakeholder
  holding: Holding
}

@Component({
  template: `
    @if (service.snapshot(); as s) {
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
        </header>
        <table tuiTable class="g-table">
          <thead>
            <tr>
              <th tuiTh [sorter]="byName">Stakeholder</th>
              @for (cls of classes(); track cls.id) {
                <th tuiTh class="g-num">{{ cls.name }}</th>
              }
              @if (!s.totals.equityCompensation.isZero()) {
                <th tuiTh class="g-num">Awards</th>
              }
              @if (!s.totals.warrants.isZero()) {
                <th tuiTh class="g-num">Warrants</th>
              }
              <th tuiTh class="g-num" [sorter]="byFullyDiluted">
                Fully diluted
              </th>
              <th tuiTh class="g-num" [sorter]="byOwnership">Ownership</th>
            </tr>
          </thead>
          <tbody>
            @for (row of rows() | tuiTableSort; track row.stakeholder.id) {
              <tr>
                <td tuiTd>
                  <a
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
                    [class._empty]="!row.holding.stock.get(cls.id)"
                  >
                    {{ row.holding.stock.get(cls.id) | quantity }}
                  </td>
                }
                @if (!s.totals.equityCompensation.isZero()) {
                  <td
                    tuiTd
                    class="g-num"
                    data-label="Awards"
                    [class._empty]="row.holding.equityCompensation.isZero()"
                  >
                    {{ row.holding.equityCompensation | quantity: '' }}
                  </td>
                }
                @if (!s.totals.warrants.isZero()) {
                  <td
                    tuiTd
                    class="g-num"
                    data-label="Warrants"
                    [class._empty]="row.holding.warrants.isZero()"
                  >
                    {{ row.holding.warrants | quantity: '' }}
                  </td>
                }
                <td tuiTd class="g-num" data-label="Fully diluted">
                  {{ row.holding.fullyDiluted | quantity }}
                </td>
                <td tuiTd class="g-num" data-label="Ownership">
                  {{ row.holding.ownership | ownership }}
                </td>
              </tr>
            } @empty {
              <tr>
                <td tuiTd [attr.colspan]="columns()">
                  <tui-block-status>
                    Nothing has been issued yet.
                  </tui-block-status>
                </td>
              </tr>
            }
          </tbody>
          @if (!s.totals.poolAvailable.isZero()) {
            <tfoot>
              <tr>
                <td tuiTd [attr.colspan]="columns() - 2">Unallocated pool</td>
                <td tuiTd class="g-num" data-label="Fully diluted">
                  {{ s.totals.poolAvailable | quantity }}
                </td>
                <td tuiTd class="g-num" data-label="Ownership">
                  {{
                    s.totals.poolAvailable.div(s.totals.fullyDiluted)
                      | ownership
                  }}
                </td>
              </tr>
            </tfoot>
          }
        </table>
      </div>

      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.layers" />
          <h3 tuiTitle>Stock classes</h3>
        </header>
        <table tuiTable class="g-table">
          <thead>
            <tr>
              <th tuiTh>Class</th>
              <th tuiTh>Type</th>
              <th tuiTh class="g-num">Authorized</th>
              <th tuiTh class="g-num">Outstanding</th>
              <th tuiTh class="g-num">As converted</th>
            </tr>
          </thead>
          <tbody>
            @for (cls of s.stockClasses | keyvalue: asIs; track cls.key) {
              @let stockClass = service.stockClasses().get(cls.key)!;
              <tr>
                <td tuiTd>{{ stockClass.name }}</td>
                <td tuiTd data-label="Type">
                  {{ stockClass.class_type | titlecase }}
                </td>
                <td tuiTd class="g-num" data-label="Authorized">
                  {{ cls.value.authorized | authorized }}
                </td>
                <td tuiTd class="g-num" data-label="Outstanding">
                  {{ cls.value.outstanding | quantity }}
                </td>
                <td tuiTd class="g-num" data-label="As converted">
                  {{ cls.value.asConverted | quantity }}
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>

      @if (s.stockPlans.size) {
        <div tuiCardLarge="compact" appearance="floating">
          <header tuiHeader="body-l">
            <tui-icon icon="@tui.briefcase-business" />
            <h3 tuiTitle>Equity plans</h3>
          </header>
          <table tuiTable class="g-table">
            <thead>
              <tr>
                <th tuiTh>Plan</th>
                <th tuiTh class="g-num">Reserved</th>
                <th tuiTh class="g-num">Awards outstanding</th>
                <th tuiTh class="g-num">Issued</th>
                <th tuiTh class="g-num">Retired</th>
                <th tuiTh class="g-num">Available</th>
              </tr>
            </thead>
            <tbody>
              @for (plan of s.stockPlans | keyvalue: asIs; track plan.key) {
                <tr>
                  <td tuiTd>
                    {{ service.stockPlans().get(plan.key)?.plan_name }}
                  </td>
                  <td tuiTd class="g-num" data-label="Reserved">
                    {{ plan.value.reserved | quantity }}
                  </td>
                  <td tuiTd class="g-num" data-label="Awards outstanding">
                    {{ plan.value.awards | quantity }}
                  </td>
                  <td tuiTd class="g-num" data-label="Issued">
                    {{ plan.value.issued | quantity }}
                  </td>
                  <td tuiTd class="g-num" data-label="Retired">
                    {{ plan.value.retired | quantity }}
                  </td>
                  <td tuiTd class="g-num" data-label="Available">
                    {{ plan.value.available | quantity }}
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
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
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }

    .totals {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
      gap: 1rem;
    }
  `,
  imports: [
    TuiIcon,
    AuthorizedPipe,
    KeyValuePipe,
    OwnershipPipe,
    QuantityPipe,
    RouterLink,
    TitleCasePipe,
    TuiBlockStatus,
    TuiCardLarge,
    TuiHeader,
    TuiLink,
    TuiLoader,
    TuiTable,
    TuiTitle,
  ],
})
export default class CapTable {
  protected readonly service = inject(CapTableService)
  protected readonly asIs = () => 0

  protected readonly classes = computed(() => {
    const s = this.service.snapshot()
    return s
      ? [...s.stockClasses]
          .filter(([, state]) => !state.outstanding.isZero())
          .map(([id]) => this.service.stockClasses().get(id)!)
      : []
  })

  protected readonly rows = computed((): Row[] => {
    const s = this.service.snapshot()
    return s
      ? [...s.holdings.values()]
          .filter(holding => !holding.fullyDiluted.isZero())
          .map(holding => ({
            stakeholder: this.service
              .stakeholders()
              .get(holding.stakeholderId)!,
            holding,
          }))
          .sort((a, b) => b.holding.ownership.comparedTo(a.holding.ownership))
      : []
  })

  protected readonly columns = computed(() => {
    const s = this.service.snapshot()
    return (
      3 +
      this.classes().length +
      Number(!!s && !s.totals.equityCompensation.isZero()) +
      Number(!!s && !s.totals.warrants.isZero())
    )
  })

  protected readonly byName: TuiComparator<Row> = (a, b) =>
    a.stakeholder.name.legal_name.localeCompare(b.stakeholder.name.legal_name)
  protected readonly byFullyDiluted: TuiComparator<Row> = (a, b) =>
    a.holding.fullyDiluted.comparedTo(b.holding.fullyDiluted)
  protected readonly byOwnership: TuiComparator<Row> = (a, b) =>
    a.holding.ownership.comparedTo(b.holding.ownership)
}
