import { Component, computed, inject } from '@angular/core'
import { RouterLink } from '@angular/router'
import type { SecurityKind } from '@start-equity/engine'
import { TuiTable } from '@taiga-ui/addon-table'
import {
  TuiButton,
  TuiDataList,
  TuiDropdown,
  TuiIcon,
  TuiLink,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiBadge, TuiSkeleton } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { CapTableService } from '../../services/cap-table.service'
import { DraftsService } from '../../services/drafts.service'
import { DRAFT_KINDS } from './labels'

@Component({
  template: `
    <div tuiCardLarge="compact" appearance="floating">
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.file-pen" />
        <h3 tuiTitle>Drafts</h3>
        <aside tuiAccessories>
          <button
            tuiButton
            iconStart="@tui.plus"
            tuiDropdown
            tuiDropdownAlign="end"
            tuiDropdownAuto
          >
            New draft
            <tui-data-list *tuiDropdown="let close" (click)="close()">
              @for (kind of kinds; track kind[0]) {
                <a tuiOption [routerLink]="['/drafts/new', kind[0]]">
                  {{ kind[1] }}
                </a>
              }
            </tui-data-list>
          </button>
        </aside>
      </header>
      <table
        tuiTable
        class="g-table"
        [tuiSkeleton]="!rows() && !drafts.error()"
      >
        <thead>
          <tr>
            <th tuiTh>ID</th>
            <th tuiTh>Kind</th>
            <th tuiTh>Holder</th>
            <th tuiTh>Issue date</th>
            <th tuiTh class="g-num">Amount</th>
            <th tuiTh>Ready</th>
            <th tuiTh>Last saved</th>
          </tr>
        </thead>
        <tbody>
          @for (row of rows(); track row.id) {
            <tr>
              <td tuiTd>
                <a tuiLink [routerLink]="['/drafts', row.id]">
                  {{ row.customId || 'Untitled' }}
                </a>
              </td>
              <td tuiTd data-label="Kind">{{ row.kind }}</td>
              <td tuiTd data-label="Holder">{{ row.holder }}</td>
              <td tuiTd data-label="Issue date">{{ row.date }}</td>
              <td tuiTd class="g-num" data-label="Amount">
                {{ row.amount }}
              </td>
              <td tuiTd data-label="Ready">
                @if (row.problem) {
                  <span tuiBadge appearance="warning">{{ row.problem }}</span>
                } @else {
                  <span tuiBadge appearance="positive">Ready to issue</span>
                }
              </td>
              <td tuiTd data-label="Last saved">
                {{ row.updatedAt.slice(0, 10) }} by {{ row.updatedBy ?? '–' }}
              </td>
            </tr>
          } @empty {
            <tr>
              <td tuiTd colspan="7">
                <tui-block-status>
                  {{ drafts.error() || 'No drafts.' }}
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
    TuiBadge,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
    TuiDataList,
    TuiDropdown,
    TuiHeader,
    TuiIcon,
    TuiLink,
    TuiSkeleton,
    TuiTable,
    TuiTitle,
  ],
})
export default class Drafts {
  private readonly capTable = inject(CapTableService)

  protected readonly drafts = inject(DraftsService)
  protected readonly kinds = Object.entries(DRAFT_KINDS) as [
    SecurityKind,
    string,
  ][]
  protected readonly rows = computed(() =>
    this.drafts.drafts()?.map(({ fields, ...draft }) => ({
      ...draft,
      customId: fields.custom_id,
      kind: DRAFT_KINDS[fields.kind],
      holder: draft.current
        ? this.capTable.stakeholders().get(fields.stakeholder_id)?.name
            .legal_name
        : '',
      date: fields.date,
      amount: fields.kind === 'convertible' ? fields.price : fields.quantity,
    })),
  )

  constructor() {
    void this.drafts.refresh()
  }
}
