import { Component, computed, inject, resource } from '@angular/core'
import { RouterLink } from '@angular/router'
import { TuiTable } from '@taiga-ui/addon-table'
import { TuiIcon, TuiLink, TuiTitle } from '@taiga-ui/core'
import { TuiSkeleton } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { actionLabel, changeLines, REASONS } from '../../components/changes'
import { ApiService } from '../../services/api.service'
import { CapTableService } from '../../services/cap-table.service'

@Component({
  template: `
    <div tuiCardLarge="compact" appearance="floating">
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.history" />
        <h3 tuiTitle>Activity</h3>
      </header>
      <table tuiTable class="g-table" [tuiSkeleton]="log.isLoading()">
        <thead>
          <tr>
            <th tuiTh>When</th>
            <th tuiTh>Who</th>
            <th tuiTh>What</th>
            <th tuiTh>Details</th>
          </tr>
        </thead>
        <tbody>
          @for (row of rows(); track row.id) {
            <tr>
              <td tuiTd>{{ row.at }}</td>
              <td tuiTd data-label="Who">{{ row.username ?? '–' }}</td>
              <td tuiTd data-label="What">
                {{ row.action }}
                @if (row.security) {
                  <a tuiLink [routerLink]="['/securities', row.security]">
                    {{ row.label }}
                  </a>
                } @else {
                  {{ row.label }}
                }
              </td>
              <td tuiTd data-label="Details">
                @for (line of row.details; track $index) {
                  <div>{{ line }}</div>
                }
              </td>
            </tr>
          } @empty {
            <tr>
              <td tuiTd colspan="4">
                <tui-block-status>
                  {{
                    log.error()
                      ? 'The activity couldn’t be loaded.'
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
    TuiBlockStatus,
    TuiCardLarge,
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
    params: () => this.capTable.packageSeq(),
    loader: () => this.api.activity(),
  })
  protected readonly rows = computed(() =>
    (this.log.hasValue() ? this.log.value() : []).map(entry => ({
      id: entry.id,
      at: entry.at.slice(0, 16).replace('T', ' '),
      username: entry.username,
      action: actionLabel(entry.action),
      label: entry.label ?? '',
      security: entry.action.startsWith('security.') ? entry.subject : null,
      details: [
        ...(entry.reason ? [REASONS[entry.reason]] : []),
        ...changeLines(entry, this.capTable),
        ...(entry.note ? [entry.note] : []),
      ],
    })),
  )
}
