import { TitleCasePipe } from '@angular/common'
import { Component, computed, inject } from '@angular/core'
import {
  dec,
  ratioConversionRight,
  type ClassState,
  type Valuation,
} from '@start-equity/engine'
import { TuiTable } from '@taiga-ui/addon-table'
import {
  TuiButton,
  TuiDataList,
  TuiDialogService,
  TuiDropdown,
  TuiIcon,
  TuiLoader,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { AuthorizedPipe, MoneyPipe, QuantityPipe } from '../../pipes/format'
import { EVENT, type EventKind } from '../../components/event'
import { OBJECT_FORM } from '../../components/object-form'
import { SortBy } from '../../components/sort'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'

type ClassRow = ReturnType<StockClasses['classes']>[number]

@Component({
  template: `
    @if (service.snapshot(); as s) {
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.layers" />
          <h3 tuiTitle>Stock classes</h3>
          @if (admin()) {
            <aside tuiAccessories>
              <button
                tuiButton
                appearance="secondary"
                size="s"
                iconStart="@tui.plus"
                (click)="edit('stockClass')"
              >
                Add class
              </button>
            </aside>
          }
        </header>
        <table tuiTable class="g-table">
          <thead>
            <tr>
              <th tuiTh [sorter]="byClass | sortBy">Class</th>
              <th tuiTh [sorter]="byType | sortBy">Type</th>
              <th tuiTh class="g-num" [sorter]="byAuthorized | sortBy">
                Authorized
              </th>
              <th tuiTh class="g-num" [sorter]="byOutstanding | sortBy">
                Outstanding
              </th>
              <th tuiTh class="g-num" [sorter]="byAsConverted | sortBy">
                As converted
              </th>
              @if (admin()) {
                <th tuiTh></th>
              }
            </tr>
          </thead>
          <tbody>
            @for (cls of classes() | tuiTableSort; track cls.key) {
              @let stockClass = cls.stockClass;
              <tr>
                <td tuiTd>{{ stockClass.name }}</td>
                <td tuiTd data-label="Type">{{ cls.type }}</td>
                <td tuiTd class="g-num" data-label="Authorized">
                  {{ cls.value.authorized | authorized }}
                </td>
                <td tuiTd class="g-num" data-label="Outstanding">
                  {{ cls.value.outstanding | quantity }}
                </td>
                <td tuiTd class="g-num" data-label="As converted">
                  {{ cls.value.asConverted | quantity }}
                </td>
                @if (admin()) {
                  <td tuiTd class="g-num">
                    <button
                      tuiIconButton
                      size="xs"
                      tuiDropdown
                      tuiDropdownAlign="end"
                      tuiDropdownAuto
                      appearance="flat-grayscale"
                      iconStart="@tui.ellipsis-vertical"
                    >
                      Actions
                      <tui-data-list
                        *tuiDropdown="let close"
                        size="s"
                        (click)="close()"
                      >
                        <button
                          tuiOption
                          (click)="edit('stockClass', stockClass.id)"
                        >
                          Edit
                        </button>
                        <button
                          tuiOption
                          (click)="
                            record('split', stockClass.id, stockClass.name)
                          "
                        >
                          Split
                        </button>
                        <button
                          tuiOption
                          (click)="
                            record(
                              'authorized',
                              stockClass.id,
                              stockClass.name,
                              cls.value.authorized
                            )
                          "
                        >
                          Authorized shares
                        </button>
                        @if (ratioRight(stockClass)) {
                          <button
                            tuiOption
                            (click)="
                              record('ratio', stockClass.id, stockClass.name)
                            "
                          >
                            Conversion ratio
                          </button>
                        }
                      </tui-data-list>
                    </button>
                  </td>
                }
              </tr>
            }
          </tbody>
          @if (s.issuerAuthorized !== undefined || admin()) {
            @let company = service.package()!.issuer;
            <tfoot>
              <tr>
                <td tuiTd colspan="2">All classes</td>
                <td tuiTd class="g-num" data-label="Authorized">
                  @if (s.issuerAuthorized === undefined) {
                    –
                  } @else {
                    {{ s.issuerAuthorized | authorized }}
                  }
                </td>
                <td tuiTd class="g-num" data-label="Outstanding">
                  {{ s.totals.outstanding | quantity }}
                </td>
                <td tuiTd></td>
                @if (admin()) {
                  <td tuiTd class="g-num">
                    <button
                      tuiIconButton
                      size="xs"
                      appearance="flat-grayscale"
                      iconStart="@tui.pencil"
                      (click)="
                        record(
                          'issuer',
                          company.id,
                          company.legal_name,
                          s.issuerAuthorized
                        )
                      "
                    >
                      Change the company's authorized shares
                    </button>
                  </td>
                }
              </tr>
            </tfoot>
          }
        </table>
      </div>
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.receipt-text" />
          <h3 tuiTitle>Valuations</h3>
          @if (admin()) {
            <aside tuiAccessories>
              <button
                tuiButton
                appearance="secondary"
                size="s"
                iconStart="@tui.plus"
                (click)="edit('valuation')"
              >
                Add valuation
              </button>
            </aside>
          }
        </header>
        <table tuiTable class="g-table">
          <thead>
            <tr>
              <th tuiTh [sorter]="byEffective | sortBy">Effective</th>
              <th tuiTh [sorter]="byValuationClass | sortBy">Class</th>
              <th tuiTh class="g-num" [sorter]="byPrice | sortBy">
                Price per share
              </th>
              <th tuiTh [sorter]="byValuationType | sortBy">Type</th>
              <th tuiTh [sorter]="byProvider | sortBy">Provider</th>
              @if (admin()) {
                <th tuiTh></th>
              }
            </tr>
          </thead>
          <tbody>
            @for (
              valuation of valuations() | tuiTableSort;
              track valuation.id
            ) {
              <tr>
                <td tuiTd>{{ valuation.effective_date }}</td>
                <td tuiTd data-label="Class">
                  {{ service.classNames().get(valuation.stock_class_id) }}
                </td>
                <td tuiTd class="g-num" data-label="Price per share">
                  {{ valuation.price_per_share | money }}
                </td>
                <td tuiTd data-label="Type">{{ valuation.valuation_type }}</td>
                <td tuiTd data-label="Provider">{{ valuation.provider }}</td>
                @if (admin()) {
                  <td tuiTd class="g-num">
                    <button
                      tuiButton
                      appearance="flat"
                      size="xs"
                      (click)="edit('valuation', valuation.id)"
                    >
                      Edit
                    </button>
                  </td>
                }
              </tr>
            } @empty {
              <tr>
                <td tuiTd colspan="6">
                  <tui-block-status>No valuations yet.</tui-block-status>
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
    AuthorizedPipe,
    MoneyPipe,
    QuantityPipe,
    SortBy,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
    TuiDataList,
    TuiDropdown,
    TuiHeader,
    TuiIcon,
    TuiLoader,
    TuiTable,
    TuiTitle,
  ],
})
export default class StockClasses {
  private readonly dialogs = inject(TuiDialogService)
  protected readonly service = inject(CapTableService)
  private readonly session = inject(SessionService)
  protected readonly admin = computed(
    () => this.session.user()?.role === 'admin',
  )
  protected readonly classes = computed(() =>
    [...(this.service.snapshot()?.stockClasses ?? [])].map(([key, value]) => {
      const stockClass = this.service.stockClasses().get(key)!
      return {
        key,
        value,
        stockClass,
        type: new TitleCasePipe().transform(stockClass.class_type),
      }
    }),
  )
  protected readonly valuations = computed(() =>
    [...(this.service.package()?.valuations ?? [])].sort((a, b) =>
      b.effective_date.localeCompare(a.effective_date),
    ),
  )

  protected readonly byClass = (r: ClassRow) => r.stockClass.name
  protected readonly byType = (r: ClassRow) => r.type
  protected readonly byAuthorized = ({ value }: ClassRow) =>
    typeof value.authorized !== 'string'
      ? value.authorized
      : value.authorized === 'UNLIMITED'
        ? dec(Infinity)
        : null
  protected readonly byOutstanding = (r: ClassRow) => r.value.outstanding
  protected readonly byAsConverted = (r: ClassRow) => r.value.asConverted
  protected readonly byEffective = (v: Valuation) => v.effective_date
  protected readonly byValuationClass = (v: Valuation) =>
    this.service.classNames().get(v.stock_class_id)
  protected readonly byPrice = (v: Valuation) => dec(v.price_per_share.amount)
  protected readonly byValuationType = (v: Valuation) => v.valuation_type
  protected readonly byProvider = (v: Valuation) => v.provider

  protected edit(kind: 'stockClass' | 'valuation', id?: string) {
    this.dialogs.open(OBJECT_FORM, { data: { kind, id } }).subscribe()
  }

  protected readonly ratioRight = ratioConversionRight

  protected record(
    kind: EventKind,
    id: string,
    name: string,
    authorized?: ClassState['authorized'],
  ) {
    const current =
      authorized === undefined || typeof authorized === 'string'
        ? undefined
        : authorized.toFixed()
    this.dialogs.open(EVENT, { data: { kind, id, name, current } }).subscribe()
  }
}
