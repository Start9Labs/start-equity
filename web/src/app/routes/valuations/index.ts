import { Component, computed, inject, input } from '@angular/core'
import { RouterLink } from '@angular/router'
import { dec } from '@start-equity/engine'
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
import { formatMoney } from '../../pipes/format'
import { ApiService } from '../../services/api.service'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'

type Row = ReturnType<Valuations['rows']>[number]

@Component({
  template: `
    @if (service.package()) {
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.badge-dollar-sign" />
          <h3 tuiTitle>Valuations</h3>
          <aside tuiAccessories>
            <app-search [q]="q()" />
            @if (admin()) {
              <button
                tuiButton
                appearance="secondary"
                size="s"
                iconStart="@tui.plus"
                (click)="add()"
              >
                Add valuation
              </button>
            }
          </aside>
        </header>
        <table tuiTable class="g-table">
          <thead>
            <tr>
              <th tuiTh [sorter]="byEffective | sortBy">Effective</th>
              <th tuiTh [sorter]="byClass | sortBy">Class</th>
              <th tuiTh class="g-num" [sorter]="byPrice | sortBy">
                Price per share
              </th>
              <th tuiTh [sorter]="byType | sortBy">Type</th>
              <th tuiTh [sorter]="byProvider | sortBy">Provider</th>
              <th tuiTh [sorter]="byApproval | sortBy">Board approval</th>
              <th tuiTh [sorter]="byReport | sortBy">Report</th>
            </tr>
          </thead>
          <tbody>
            @for (row of rows() | tuiTableSort; track row.id) {
              <tr>
                <td tuiTd>
                  <a
                    tuiLink
                    class="g-nowrap"
                    [routerLink]="['/valuations', row.id]"
                  >
                    {{ row.effective }}
                  </a>
                </td>
                <td tuiTd data-label="Class">
                  <span tuiFade>{{ row.className }}</span>
                </td>
                <td tuiTd class="g-num" data-label="Price per share">
                  {{ row.priceText }}
                </td>
                <td tuiTd data-label="Type">{{ row.type }}</td>
                <td tuiTd data-label="Provider">
                  <span tuiFade>{{ row.provider }}</span>
                </td>
                <td tuiTd class="g-nowrap" data-label="Board approval">
                  {{ row.approval }}
                </td>
                <td tuiTd data-label="Report">
                  @for (doc of row.reports; track doc.id) {
                    <a
                      tuiLink
                      [attr.title]="doc.name"
                      [href]="api.documentUrl(doc.id)"
                    >
                      Report{{
                        row.reports.length > 1 ? ' ' + ($index + 1) : ''
                      }}
                    </a>
                    @if (!$last) {
                      <ng-container>,&ngsp;</ng-container>
                    }
                  } @empty {
                    None
                  }
                </td>
              </tr>
            } @empty {
              <tr>
                <td tuiTd colspan="7">
                  <tui-block-status>
                    {{ q().trim() ? 'No matches.' : 'No valuations yet.' }}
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
export default class Valuations {
  private readonly dialogs = inject(TuiDialogService)
  private readonly session = inject(SessionService)
  protected readonly service = inject(CapTableService)
  protected readonly api = inject(ApiService)
  protected readonly admin = computed(
    () => this.session.user()?.role === 'admin',
  )

  protected readonly rows = computed(() =>
    [...(this.service.package()?.valuations ?? [])]
      .sort((a, b) => b.effective_date.localeCompare(a.effective_date))
      .map(v => ({
        id: v.id,
        effective: v.effective_date,
        className:
          this.service.classNames().get(v.stock_class_id) ?? v.stock_class_id,
        price: dec(v.price_per_share.amount),
        priceText: formatMoney(v.price_per_share),
        type: v.valuation_type,
        provider: v.provider ?? '',
        approval: v.board_approval_date ?? '',
        reports: this.service.documents({
          kind: 'valuation',
          valuationId: v.id,
        }),
      }))
      .filter(row =>
        matches(
          this.q(),
          row.effective,
          row.className,
          row.priceText,
          row.type,
          row.provider,
          row.approval,
          ...row.reports.map(doc => doc.name),
        ),
      ),
  )

  protected readonly byEffective = (r: Row) => r.effective
  protected readonly byClass = (r: Row) => r.className
  protected readonly byPrice = (r: Row) => r.price
  protected readonly byType = (r: Row) => r.type
  protected readonly byProvider = (r: Row) => r.provider
  protected readonly byApproval = (r: Row) => r.approval
  protected readonly byReport = (r: Row) =>
    r.reports.map(doc => doc.name).join(', ')

  protected add() {
    this.dialogs.open(OBJECT_FORM, { data: { kind: 'valuation' } }).subscribe()
  }

  public readonly q = input('', { transform: searchText })
}
