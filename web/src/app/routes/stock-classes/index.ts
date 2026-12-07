import { KeyValuePipe, TitleCasePipe } from '@angular/common'
import { Component, inject } from '@angular/core'
import { TuiTable } from '@taiga-ui/addon-table'
import { TuiIcon, TuiLoader, TuiTitle } from '@taiga-ui/core'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { AuthorizedPipe, QuantityPipe } from '../../pipes/format'
import { CapTableService } from '../../services/cap-table.service'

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
    TuiCardLarge,
    TuiHeader,
    TuiIcon,
    TuiLoader,
    TuiTable,
    TuiTitle,
  ],
})
export default class StockClasses {
  protected readonly service = inject(CapTableService)
  protected readonly asIs = () => 0
}
