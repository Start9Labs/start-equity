import { Component, computed, inject } from '@angular/core'
import { RouterLink } from '@angular/router'
import { EngineError } from '@start-equity/engine'
import { proForma } from '@start-equity/engine/round'
import { TuiTable } from '@taiga-ui/addon-table'
import { TuiButton, TuiIcon, TuiLink, TuiTitle } from '@taiga-ui/core'
import { TuiBadge, TuiFade, TuiSkeleton } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { SortBy } from '../../components/sort'
import { CapTableService } from '../../services/cap-table.service'
import { RoundsService } from '../../services/rounds.service'
import { roundMoney } from './labels'

type Row = NonNullable<ReturnType<Rounds['rows']>>[number]

@Component({
  template: `
    <div tuiCardLarge="compact" appearance="floating">
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.calculator" />
        <hgroup tuiTitle>
          <h3>Pro formas</h3>
          <p tuiSubtitle>
            Priced rounds modeled on the cap table, off the ledger.
          </p>
        </hgroup>
        <aside tuiAccessories>
          <a tuiButton iconStart="@tui.plus" routerLink="/rounds/new">
            New pro forma
          </a>
        </aside>
      </header>
      <table
        tuiTable
        class="g-table"
        [tuiSkeleton]="!rows() && !rounds.error()"
      >
        <thead>
          <tr>
            <th tuiTh [sorter]="byName | sortBy">Name</th>
            <th tuiTh [sorter]="byClosing | sortBy">Closing</th>
            <th tuiTh class="g-num" [sorter]="byPrice | sortBy">
              Price per share
            </th>
            <th tuiTh class="g-num" [sorter]="byPostMoney | sortBy">
              Post-money valuation
            </th>
            <th tuiTh [sorter]="bySaved | sortBy">Last saved</th>
          </tr>
        </thead>
        <tbody>
          @for (row of rows() ?? [] | tuiTableSort; track row.id) {
            <tr>
              <td tuiTd>
                <a tuiFade tuiLink [routerLink]="['/rounds', row.id]">
                  {{ row.name }}
                </a>
              </td>
              <td tuiTd class="g-nowrap" data-label="Closing">
                {{ row.model.date }}
              </td>
              @if (row.problem) {
                <td tuiTd colspan="2" data-label="Result">
                  <span
                    tuiBadge
                    [appearance]="
                      row.closedSeq === null ? 'warning' : 'positive'
                    "
                  >
                    {{ row.problem }}
                  </span>
                </td>
              } @else {
                <td tuiTd class="g-num" data-label="Price per share">
                  {{ row.price }}
                </td>
                <td tuiTd class="g-num" data-label="Post-money valuation">
                  {{ row.postMoney }}
                </td>
              }
              <td tuiTd data-label="Last saved">
                <span class="g-wrap">
                  <time class="g-nowrap">{{ row.updatedAt.slice(0, 10) }}</time>
                  &ngsp;by
                  {{ row.updatedBy ?? '–' }}
                </span>
              </td>
            </tr>
          } @empty {
            <tr>
              <td tuiTd colspan="5">
                <tui-block-status>
                  {{ loadError() || 'No pro formas.' }}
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
    SortBy,
    TuiBadge,
    TuiBlockStatus,
    TuiButton,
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
export default class Rounds {
  private readonly capTable = inject(CapTableService)

  protected readonly rounds = inject(RoundsService)
  protected readonly loadError = computed(() => {
    const error = this.rounds.error()
    return error instanceof Error ? error.message : ''
  })
  protected readonly rows = computed(() => {
    const pkg = this.capTable.package()
    return pkg
      ? this.rounds.rounds()?.map(round => {
          if (round.closedSeq !== null) {
            return {
              ...round,
              problem: 'Closed',
              price: '',
              postMoney: '',
              priceValue: null,
              postMoneyValue: null,
            }
          }
          if (!round.current) {
            return {
              ...round,
              problem: 'Made for a previous cap table',
              price: '',
              postMoney: '',
              priceValue: null,
              postMoneyValue: null,
            }
          }
          try {
            const result = proForma(pkg, round.model)
            return {
              ...round,
              problem: '',
              price: roundMoney(result.currency, result.price),
              priceValue: result.price,
              postMoneyValue: result.postMoneyValuation,
              postMoney: roundMoney(
                result.currency,
                result.postMoneyValuation,
                0,
              ),
            }
          } catch (error) {
            if (!(error instanceof EngineError)) throw error
            return {
              ...round,
              problem: error.message,
              price: '',
              postMoney: '',
              priceValue: null,
              postMoneyValue: null,
            }
          }
        })
      : undefined
  })

  protected readonly byName = (r: Row) => r.name
  protected readonly byClosing = (r: Row) => r.model.date
  protected readonly byPrice = (r: Row) => r.priceValue
  protected readonly byPostMoney = (r: Row) => r.postMoneyValue
  protected readonly bySaved = (r: Row) => r.updatedAt

  constructor() {
    this.rounds.refresh()
  }
}
