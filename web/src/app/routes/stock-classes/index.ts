import { KeyValuePipe, TitleCasePipe } from '@angular/common'
import { Component, computed, inject } from '@angular/core'
import { ratioConversionRight, type ClassState } from '@start-equity/engine'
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
import { AuthorizedPipe, QuantityPipe } from '../../pipes/format'
import { EVENT, type EventKind } from '../../components/event'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'

@Component({
  template: `
    @if (service.snapshot(); as s) {
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.layers" />
          <h3 tuiTitle>Stock classes</h3>
        </header>
        <table tuiTable class="g-table">
          <thead>
            <tr>
              <th tuiTh>Class</th>
              <th tuiTh>Type</th>
              <th tuiTh class="g-num">Authorized</th>
              <th tuiTh class="g-num">Outstanding</th>
              <th tuiTh class="g-num">As converted</th>
              @if (admin()) {
                <th tuiTh></th>
              }
            </tr>
          </thead>
          <tbody>
            @for (cls of s.stockClasses | keyvalue: asIs; track cls.key) {
              @let stockClass = service.stockClasses().get(cls.key)!;
              <tr>
                <td tuiTd>{{ stockClass.name }}</td>
                <td tuiTd data-label="Type">
                  {{ stockClass.class_type | titlecase }}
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
                      <tui-data-list
                        *tuiDropdown="let close"
                        size="s"
                        (click)="close()"
                      >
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
    KeyValuePipe,
    QuantityPipe,
    TitleCasePipe,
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
  protected readonly asIs = () => 0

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
