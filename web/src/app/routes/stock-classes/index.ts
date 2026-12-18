import { TitleCasePipe } from '@angular/common'
import { Component, computed, inject, input } from '@angular/core'
import { RouterLink } from '@angular/router'
import { dec, type ClassState, type EventSubject } from '@start-equity/engine'
import { TuiTable } from '@taiga-ui/addon-table'
import {
  TuiButton,
  TuiDialogService,
  TuiDropdown,
  TuiIcon,
  TuiLink,
  TuiLoader,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiFade } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import {
  AuthorizedPipe,
  formatAuthorized,
  formatQuantity,
  QuantityPipe,
} from '../../pipes/format'
import { EVENT } from '../../components/event'
import { EventHistory } from '../../components/history'
import { OBJECT_FORM } from '../../components/object-form'
import { matches, Search, searchText } from '../../components/search'
import { SortBy } from '../../components/sort'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'
import { ClassActions } from './actions'

type ClassRow = ReturnType<StockClasses['classes']>[number]

@Component({
  template: `
    @if (service.snapshot(); as s) {
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.layers" />
          <h3 tuiTitle>Stock classes</h3>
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
                Add class
              </button>
            }
          </aside>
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
              <tr>
                <td tuiTd>
                  <a tuiLink tuiFade [routerLink]="['/stock-classes', cls.key]">
                    {{ cls.stockClass.name }}
                  </a>
                </td>
                <td tuiTd data-label="Type">
                  <span tuiFade>{{ cls.type }}</span>
                </td>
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
                      <app-class-actions
                        *tuiDropdown="let close"
                        withEdit
                        [classId]="cls.key"
                        (click)="close()"
                      />
                    </button>
                  </td>
                }
              </tr>
            } @empty {
              <tr>
                <td tuiTd [attr.colspan]="admin() ? 6 : 5">
                  <tui-block-status>No matches.</tui-block-status>
                </td>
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
                        issuerAuthorized(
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
      <app-event-history [subject]="issuer" />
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
    ClassActions,
    EventHistory,
    QuantityPipe,
    RouterLink,
    Search,
    SortBy,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
    TuiDropdown,
    TuiFade,
    TuiHeader,
    TuiIcon,
    TuiLink,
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
  protected readonly issuer: EventSubject = { kind: 'issuer' }
  protected readonly classes = computed(() =>
    [...(this.service.snapshot()?.stockClasses ?? [])]
      .map(([key, value]) => {
        const stockClass = this.service.stockClasses().get(key)!
        return {
          key,
          value,
          stockClass,
          type: new TitleCasePipe().transform(stockClass.class_type),
        }
      })
      .filter(row =>
        matches(
          this.q(),
          row.stockClass.name,
          row.type,
          formatAuthorized(row.value.authorized),
          formatQuantity(row.value.outstanding),
          formatQuantity(row.value.asConverted),
        ),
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

  protected add() {
    this.dialogs.open(OBJECT_FORM, { data: { kind: 'stockClass' } }).subscribe()
  }

  protected issuerAuthorized(
    id: string,
    name: string,
    authorized: ClassState['authorized'] | undefined,
  ) {
    const current =
      authorized === undefined || typeof authorized === 'string'
        ? undefined
        : authorized.toFixed()
    this.dialogs
      .open(EVENT, { data: { kind: 'issuer', id, name, current } })
      .subscribe()
  }

  public readonly q = input('', { transform: searchText })
}
