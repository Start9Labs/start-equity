import { Component, computed, inject, input } from '@angular/core'
import { RouterLink } from '@angular/router'
import { dec, isUnsignedDecimal, type SecurityKind } from '@start-equity/engine'
import { TuiTable } from '@taiga-ui/addon-table'
import {
  TuiButton,
  TuiDataList,
  TuiDropdown,
  TuiIcon,
  TuiLink,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiBadge, TuiFade, TuiSkeleton } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { matches, Search, searchText } from '../../components/search'
import { SortBy } from '../../components/sort'
import { CapTableService } from '../../services/cap-table.service'
import { DraftsService } from '../../services/drafts.service'
import { DRAFT_KINDS } from './labels'

type Row = NonNullable<ReturnType<Drafts['rows']>>[number]

@Component({
  template: `
    <div tuiCardLarge="compact" appearance="floating">
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.file-pen" />
        <h3 tuiTitle>Drafts</h3>
        <aside tuiAccessories>
          <app-search [q]="q()" />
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
            <th tuiTh [sorter]="byId | sortBy">ID</th>
            <th tuiTh [sorter]="byKind | sortBy">Kind</th>
            <th tuiTh [sorter]="byHolder | sortBy">Holder</th>
            <th tuiTh [sorter]="byDate | sortBy">Issue date</th>
            <th tuiTh class="g-num" [sorter]="byAmount | sortBy">Amount</th>
            <th tuiTh [sorter]="byReady | sortBy">Ready</th>
            <th tuiTh [sorter]="bySaved | sortBy">Last saved</th>
          </tr>
        </thead>
        <tbody>
          @for (row of rows() ?? [] | tuiTableSort; track row.id) {
            <tr>
              <td tuiTd>
                <a tuiFade tuiLink [routerLink]="['/drafts', row.id]">
                  {{ row.customId }}
                </a>
              </td>
              <td tuiTd data-label="Kind">
                <span tuiFade>{{ row.kind }}</span>
              </td>
              <td tuiTd data-label="Holder">
                <span tuiFade>{{ row.holder }}</span>
              </td>
              <td tuiTd class="g-nowrap" data-label="Issue date">
                {{ row.date }}
              </td>
              <td tuiTd class="g-num" data-label="Amount">
                {{ row.amount }}
              </td>
              <td tuiTd data-label="Ready">
                <span
                  tuiBadge
                  [appearance]="row.problem ? 'warning' : 'positive'"
                >
                  {{ row.status }}
                </span>
              </td>
              <td tuiTd data-label="Last saved">
                <span class="g-wrap">
                  <time class="g-nowrap">{{ row.savedOn }}</time>
                  &ngsp;by {{ row.updatedBy ?? '–' }}
                </span>
              </td>
            </tr>
          } @empty {
            <tr>
              <td tuiTd colspan="7">
                <tui-block-status>
                  {{
                    drafts.error() ||
                      (q().trim() ? 'No matches.' : 'No drafts.')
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
    TuiBadge,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
    TuiDataList,
    TuiDropdown,
    TuiFade,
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
    this.drafts
      .drafts()
      ?.map(({ fields, ...draft }) => ({
        ...draft,
        customId: fields.custom_id || 'Untitled',
        kind: DRAFT_KINDS[fields.kind],
        savedOn: draft.updatedAt.slice(0, 10),
        status: draft.problem || 'Ready to issue',
        holder: draft.current
          ? this.capTable.stakeholders().get(fields.stakeholder_id)?.name
              .legal_name
          : '',
        date: fields.date,
        amount: fields.kind === 'convertible' ? fields.price : fields.quantity,
      }))
      .filter(row =>
        matches(
          this.q(),
          row.customId,
          row.kind,
          row.holder,
          row.date,
          row.amount,
          row.status,
          row.savedOn,
          row.updatedBy,
        ),
      ),
  )

  protected readonly byId = (r: Row) => r.customId
  protected readonly byKind = (r: Row) => r.kind
  protected readonly byHolder = (r: Row) => r.holder
  protected readonly byDate = (r: Row) => r.date
  protected readonly byAmount = (r: Row) =>
    isUnsignedDecimal(r.amount) ? dec(r.amount) : null
  protected readonly byReady = (r: Row) => r.status
  protected readonly bySaved = (r: Row) => r.updatedAt

  public readonly q = input('', { transform: searchText })

  constructor() {
    void this.drafts.refresh()
  }
}
