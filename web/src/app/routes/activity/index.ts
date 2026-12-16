import { Component, computed, inject, input, resource } from '@angular/core'
import { RouterLink } from '@angular/router'
import { MODIFICATION_REASONS } from '@start-equity/engine'
import { TuiTable } from '@taiga-ui/addon-table'
import { TuiIcon, TuiLink, TuiTitle } from '@taiga-ui/core'
import { TuiFade, TuiSkeleton } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { actionLabel, changeLines } from '../../components/changes'
import { matches, Search, searchText } from '../../components/search'
import { SortBy } from '../../components/sort'
import { ApiService } from '../../services/api.service'
import { CapTableService } from '../../services/cap-table.service'

type Row = ReturnType<Activity['rows']>[number]

@Component({
  template: `
    <div tuiCardLarge="compact" appearance="floating">
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.history" />
        <h3 tuiTitle>Activity</h3>
        <aside tuiAccessories><app-search [q]="q()" /></aside>
      </header>
      <table tuiTable class="g-table" [tuiSkeleton]="log.isLoading()">
        <thead>
          <tr>
            <th tuiTh [sorter]="byWhen | sortBy">When</th>
            <th tuiTh [sorter]="byWho | sortBy">Who</th>
            <th tuiTh [sorter]="byWhat | sortBy">What</th>
            <th tuiTh [sorter]="byDetails | sortBy">Details</th>
          </tr>
        </thead>
        <tbody>
          @for (row of rows() | tuiTableSort; track row.id) {
            <tr>
              <td tuiTd class="g-nowrap">{{ row.at }}</td>
              <td tuiTd data-label="Who">
                <span tuiFade>{{ row.username ?? '–' }}</span>
              </td>
              <td tuiTd data-label="What">
                <span class="g-wrap">
                  {{ row.action }}
                  @if (row.security) {
                    <a tuiLink [routerLink]="['/securities', row.security]">
                      {{ row.label }}
                    </a>
                  } @else {
                    {{ row.label }}
                  }
                </span>
              </td>
              <td tuiTd data-label="Details">
                <div class="g-wrap">
                  @for (line of row.details; track $index) {
                    <div>{{ line }}</div>
                  }
                </div>
              </td>
            </tr>
          } @empty {
            <tr>
              <td tuiTd colspan="4">
                <tui-block-status>
                  {{
                    log.error()
                      ? 'The activity couldn’t be loaded.'
                      : q().trim()
                        ? 'No matches.'
                        : 'No activity yet.'
                  }}
                </tui-block-status>
              </td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
  imports: [
    RouterLink,
    Search,
    SortBy,
    TuiBlockStatus,
    TuiCardLarge,
    TuiFade,
    TuiHeader,
    TuiIcon,
    TuiLink,
    TuiSkeleton,
    TuiTable,
    TuiTitle,
  ],
})
export default class Activity {
  private readonly api = inject(ApiService)
  private readonly capTable = inject(CapTableService)

  protected readonly log = resource({
    params: () => this.capTable.packageSeq() ?? null,
    loader: () => this.api.activity(),
  })
  protected readonly rows = computed(() => {
    if (!this.log.hasValue()) return []
    const { lineage, entries } = this.log.value()
    const seq = this.capTable.packageSeq() ?? 0
    const rows = entries.map(entry => {
      const current =
        seq >= lineage &&
        entry.packageSeq !== null &&
        entry.packageSeq >= lineage
      return {
        id: entry.id,
        at: entry.at.slice(0, 16).replace('T', ' '),
        username: entry.username,
        action: actionLabel(entry.action),
        label: entry.label ?? '',
        security:
          current && entry.action.startsWith('security.')
            ? entry.subject
            : null,
        details: [
          ...(entry.reason ? [MODIFICATION_REASONS[entry.reason]] : []),
          ...changeLines(entry, current ? this.capTable : undefined),
          ...(entry.note ? [entry.note] : []),
        ],
      }
    })
    return rows.filter(row =>
      matches(
        this.q(),
        row.at,
        row.username,
        row.action,
        row.label,
        ...row.details,
      ),
    )
  })

  protected readonly byWhen = (r: Row) => r.at
  protected readonly byWho = (r: Row) => r.username
  protected readonly byWhat = (r: Row) => `${r.action} ${r.label}`
  protected readonly byDetails = (r: Row) => r.details.join(' ')

  public readonly q = input('', { transform: searchText })
}
