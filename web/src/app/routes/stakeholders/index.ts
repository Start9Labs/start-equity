import { TitleCasePipe } from '@angular/common'
import { Component, computed, inject } from '@angular/core'
import { RouterLink } from '@angular/router'
import type { Stakeholder } from '@start-equity/engine'
import { TuiComparator, TuiTable } from '@taiga-ui/addon-table'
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
import { RelationshipPipe } from '../../pipes/labels'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'

@Component({
  template: `
    @if (service.package(); as pkg) {
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.users" />
          <h3 tuiTitle>Stakeholders</h3>
          @if (admin()) {
            <aside tuiAccessories>
              <button
                tuiButton
                appearance="secondary"
                size="s"
                iconStart="@tui.plus"
                (click)="edit('stakeholder')"
              >
                Add stakeholder
              </button>
            </aside>
          }
        </header>
        <table tuiTable class="g-table">
          <thead>
            <tr>
              <th tuiTh [sorter]="byName">Name</th>
              <th tuiTh>Type</th>
              <th tuiTh>Relationship</th>
              <th tuiTh>Email</th>
            </tr>
          </thead>
          <tbody>
            @for (
              stakeholder of pkg.stakeholders | tuiTableSort;
              track stakeholder.id
            ) {
              <tr>
                <td tuiTd>
                  <a tuiLink [routerLink]="stakeholder.id">
                    {{ stakeholder.name.legal_name }}
                  </a>
                </td>
                <td tuiTd data-label="Type">
                  {{ stakeholder.stakeholder_type | titlecase }}
                </td>
                <td tuiTd data-label="Relationship">
                  {{ stakeholder.current_relationship | relationship }}
                </td>
                <td tuiTd data-label="Email">
                  {{ stakeholder.contact_info?.emails?.[0]?.email_address }}
                </td>
              </tr>
            } @empty {
              <tr>
                <td tuiTd colspan="4">
                  <tui-block-status>No stakeholders yet.</tui-block-status>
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
    RelationshipPipe,
    RouterLink,
    TitleCasePipe,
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

  protected readonly byName: TuiComparator<Stakeholder> = (a, b) =>
    a.name.legal_name.localeCompare(b.name.legal_name)
}
