import { TitleCasePipe } from '@angular/common'
import { Component, computed, inject, input } from '@angular/core'
import { RouterLink } from '@angular/router'
import { relationshipLabel } from '@start-equity/engine'
import { TuiTable } from '@taiga-ui/addon-table'
import {
  TuiButton,
  TuiDialogService,
  TuiIcon,
  TuiLink,
  TuiLoader,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiFade } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { OBJECT_FORM } from '../../components/object-form'
import { matches, Search, searchText } from '../../components/search'
import { SortBy } from '../../components/sort'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'

type Row = ReturnType<Stakeholders['rows']>[number]

@Component({
  template: `
    @if (service.package()) {
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.users" />
          <h3 tuiTitle>Stakeholders</h3>
          <aside tuiAccessories>
            <app-search [q]="q()" />
            @if (admin()) {
              <button
                tuiButton
                appearance="secondary"
                size="s"
                iconStart="@tui.plus"
                (click)="edit('stakeholder')"
              >
                Add stakeholder
              </button>
            }
          </aside>
        </header>
        <table tuiTable class="g-table">
          <thead>
            <tr>
              <th tuiTh [sorter]="byName | sortBy">Name</th>
              <th tuiTh [sorter]="byType | sortBy">Type</th>
              <th tuiTh [sorter]="byRelationship | sortBy">Relationship</th>
              <th tuiTh [sorter]="byEmail | sortBy">Email</th>
            </tr>
          </thead>
          <tbody>
            @for (row of rows() | tuiTableSort; track row.id) {
              <tr>
                <td tuiTd>
                  <a tuiFade tuiLink [routerLink]="['/stakeholders', row.id]">
                    {{ row.name }}
                  </a>
                </td>
                <td tuiTd data-label="Type">
                  <span tuiFade>{{ row.type }}</span>
                </td>
                <td tuiTd data-label="Relationship">
                  <span tuiFade>{{ row.relationship }}</span>
                </td>
                <td tuiTd data-label="Email">
                  <span tuiFade>{{ row.email }}</span>
                </td>
              </tr>
            } @empty {
              <tr>
                <td tuiTd colspan="4">
                  <tui-block-status>
                    {{ q().trim() ? 'No matches.' : 'No stakeholders yet.' }}
                  </tui-block-status>
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    } @else if (service.error(); as error) {
      <tui-block-status size="l">
        <h2>The cap table couldn't be loaded</h2>
        <span>{{ error }}</span>
      </tui-block-status>
    } @else if (service.package() === undefined) {
      <tui-loader size="l" />
    }
  `,
  imports: [
    RouterLink,
    Search,
    SortBy,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
    TuiFade,
    TuiHeader,
    TuiIcon,
    TuiLink,
    TuiLoader,
    TuiTable,
    TuiTitle,
  ],
})
export default class Stakeholders {
  private readonly dialogs = inject(TuiDialogService)
  private readonly session = inject(SessionService)
  protected readonly service = inject(CapTableService)
  protected readonly admin = computed(
    () => this.session.user()?.role === 'admin',
  )

  protected edit(kind: 'stakeholder') {
    this.dialogs.open(OBJECT_FORM, { data: { kind } }).subscribe()
  }

  protected readonly rows = computed(() =>
    (this.service.package()?.stakeholders ?? [])
      .map(stakeholder => ({
        id: stakeholder.id,
        name: stakeholder.name.legal_name,
        type: new TitleCasePipe().transform(stakeholder.stakeholder_type),
        relationship: relationshipLabel(stakeholder.current_relationship),
        email: stakeholder.contact_info?.emails?.[0]?.email_address ?? '',
      }))
      .filter(row =>
        matches(this.q(), row.name, row.type, row.relationship, row.email),
      ),
  )

  protected readonly byName = (r: Row) => r.name
  protected readonly byType = (r: Row) => r.type
  protected readonly byRelationship = (r: Row) => r.relationship
  protected readonly byEmail = (r: Row) => r.email

  public readonly q = input('', { transform: searchText })
}
