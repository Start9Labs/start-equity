import { Component, computed, inject, input } from '@angular/core'
import { describeVestingTerms } from '@start-equity/engine'
import { TuiTable } from '@taiga-ui/addon-table'
import {
  TuiButton,
  TuiDialogService,
  TuiIcon,
  TuiLoader,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiFade } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { matches, Search, searchText } from '../../components/search'
import { SortBy } from '../../components/sort'
import { VESTING_SCHEDULE } from '../../components/vesting-schedule'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'

type Row = ReturnType<VestingSchedules['rows']>[number]

@Component({
  template: `
    @if (service.package()) {
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.calendar-clock" />
          <h3 tuiTitle>Vesting schedules</h3>
          <aside tuiAccessories>
            <app-search [q]="q()" />
            @if (admin()) {
              <button
                tuiButton
                appearance="secondary"
                size="s"
                iconStart="@tui.plus"
                (click)="edit()"
              >
                Add schedule
              </button>
            }
          </aside>
        </header>
        <table tuiTable class="g-table">
          <thead>
            <tr>
              <th tuiTh [sorter]="byName | sortBy">Name</th>
              <th tuiTh [sorter]="byDescription | sortBy">Schedule</th>
              @if (admin()) {
                <th tuiTh></th>
              }
            </tr>
          </thead>
          <tbody>
            @for (row of rows() | tuiTableSort; track row.id) {
              <tr>
                <td tuiTd>
                  <span tuiFade>{{ row.name }}</span>
                </td>
                <td tuiTd data-label="Schedule">
                  <span tuiFade>{{ row.description }}</span>
                </td>
                @if (admin()) {
                  <td tuiTd class="g-num">
                    <button
                      tuiButton
                      appearance="flat"
                      size="xs"
                      (click)="edit(row.id)"
                    >
                      Edit
                    </button>
                  </td>
                }
              </tr>
            } @empty {
              <tr>
                <td tuiTd colspan="3">
                  <tui-block-status>
                    {{
                      q().trim() ? 'No matches.' : 'No vesting schedules yet.'
                    }}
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
  styles: `
    :host {
      display: block;
      max-inline-size: 56rem;
    }
  `,
  imports: [
    Search,
    SortBy,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
    TuiFade,
    TuiHeader,
    TuiIcon,
    TuiLoader,
    TuiTable,
    TuiTitle,
  ],
})
export default class VestingSchedules {
  private readonly dialogs = inject(TuiDialogService)
  private readonly session = inject(SessionService)
  protected readonly service = inject(CapTableService)
  protected readonly admin = computed(
    () => this.session.user()?.role === 'admin',
  )

  protected readonly rows = computed(() => {
    const pkg = this.service.package()
    if (!pkg) return []
    return pkg.vestingTerms
      .map(terms => ({
        id: terms.id,
        name: terms.name,
        description: describeVestingTerms(terms),
      }))
      .filter(row => matches(this.q(), row.name, row.description))
  })

  protected readonly byName = (r: Row) => r.name
  protected readonly byDescription = (r: Row) => r.description

  protected edit(id?: string) {
    this.dialogs.open(VESTING_SCHEDULE, { data: { id } }).subscribe()
  }

  public readonly q = input('', { transform: searchText })
}
