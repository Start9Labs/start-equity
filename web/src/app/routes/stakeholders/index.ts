import { TitleCasePipe } from '@angular/common'
import { Component, computed, inject } from '@angular/core'
import { RouterLink } from '@angular/router'
import type { Holding, Stakeholder } from '@start-equity/engine'
import { TuiComparator, TuiTable } from '@taiga-ui/addon-table'
import { TuiLink, TuiLoader, TuiTitle, TuiIcon } from '@taiga-ui/core'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { OwnershipPipe, QuantityPipe } from '../../pipes/format'
import { RelationshipPipe } from '../../pipes/labels'
import { CapTableService } from '../../services/cap-table.service'

interface Row {
  stakeholder: Stakeholder
  holding: Holding
}

@Component({
  template: `
    @if (service.snapshot()) {
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.users" />
          <h3 tuiTitle>Stakeholders</h3>
        </header>
        <table tuiTable class="g-table">
          <thead>
            <tr>
              <th tuiTh [sorter]="byName">Name</th>
              <th tuiTh>Type</th>
              <th tuiTh>Relationship</th>
              <th tuiTh class="g-num" [sorter]="byShares">As converted</th>
              <th tuiTh class="g-num" [sorter]="byAwards">Awards</th>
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
                  <a tuiLink [routerLink]="row.stakeholder.id">
                    {{ row.stakeholder.name.legal_name }}
                  </a>
                </td>
                <td tuiTd data-label="Type">
                  {{ row.stakeholder.stakeholder_type | titlecase }}
                </td>
                <td tuiTd data-label="Relationship">
                  {{ row.stakeholder.current_relationship | relationship }}
                </td>
                <td tuiTd class="g-num" data-label="As converted">
                  {{ row.holding.asConverted | quantity }}
                </td>
                <td tuiTd class="g-num" data-label="Awards">
                  {{ row.holding.equityCompensation | quantity }}
                </td>
                <td tuiTd class="g-num" data-label="Fully diluted">
                  {{ row.holding.fullyDiluted | quantity }}
                </td>
                <td tuiTd class="g-num" data-label="Ownership">
                  {{ row.holding.ownership | ownership }}
                </td>
              </tr>
            } @empty {
              <tr>
                <td tuiTd colspan="7">
                  <tui-block-status>No stakeholders yet.</tui-block-status>
                </td>
              </tr>
            }
          </tbody>
        </table>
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
  imports: [
    TuiIcon,
    OwnershipPipe,
    QuantityPipe,
    RelationshipPipe,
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
export default class Stakeholders {
  protected readonly service = inject(CapTableService)

  protected readonly rows = computed((): Row[] => {
    const s = this.service.snapshot()
    return s
      ? (this.service.package()?.stakeholders ?? []).map(stakeholder => ({
          stakeholder,
          holding: s.holdings.get(stakeholder.id)!,
        }))
      : []
  })

  protected readonly byName: TuiComparator<Row> = (a, b) =>
    a.stakeholder.name.legal_name.localeCompare(b.stakeholder.name.legal_name)
  protected readonly byShares: TuiComparator<Row> = (a, b) =>
    a.holding.asConverted.comparedTo(b.holding.asConverted)
  protected readonly byAwards: TuiComparator<Row> = (a, b) =>
    a.holding.equityCompensation.comparedTo(b.holding.equityCompensation)
  protected readonly byFullyDiluted: TuiComparator<Row> = (a, b) =>
    a.holding.fullyDiluted.comparedTo(b.holding.fullyDiluted)
  protected readonly byOwnership: TuiComparator<Row> = (a, b) =>
    a.holding.ownership.comparedTo(b.holding.ownership)
}
