import { KeyValuePipe } from '@angular/common'
import { Component, inject } from '@angular/core'
import { TuiTable } from '@taiga-ui/addon-table'
import { TuiIcon, TuiLoader, TuiTitle } from '@taiga-ui/core'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { QuantityPipe } from '../../pipes/format'
import { CapTableService } from '../../services/cap-table.service'

@Component({
  template: `
    @if (service.snapshot(); as s) {
      @if (s.stockPlans.size) {
        <div tuiCardLarge="compact" appearance="floating">
          <header tuiHeader="body-l">
            <tui-icon icon="@tui.briefcase-business" />
            <h3 tuiTitle>Equity plans</h3>
          </header>
          <table tuiTable class="g-table">
            <thead>
              <tr>
                <th tuiTh>Plan</th>
                <th tuiTh class="g-num">Reserved</th>
                <th tuiTh class="g-num">Awards outstanding</th>
                <th tuiTh class="g-num">Issued</th>
                <th tuiTh class="g-num">Retired</th>
                <th tuiTh class="g-num">Available</th>
              </tr>
            </thead>
            <tbody>
              @for (plan of s.stockPlans | keyvalue: asIs; track plan.key) {
                <tr>
                  <td tuiTd>
                    {{ service.stockPlans().get(plan.key)?.plan_name }}
                  </td>
                  <td tuiTd class="g-num" data-label="Reserved">
                    {{ plan.value.reserved | quantity }}
                  </td>
                  <td tuiTd class="g-num" data-label="Awards outstanding">
                    {{ plan.value.awards | quantity }}
                  </td>
                  <td tuiTd class="g-num" data-label="Issued">
                    {{ plan.value.issued | quantity }}
                  </td>
                  <td tuiTd class="g-num" data-label="Retired">
                    {{ plan.value.retired | quantity }}
                  </td>
                  <td tuiTd class="g-num" data-label="Available">
                    {{ plan.value.available | quantity }}
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      } @else {
        <tui-block-status>No equity plans yet.</tui-block-status>
      }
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
    KeyValuePipe,
    QuantityPipe,
    TuiBlockStatus,
    TuiCardLarge,
    TuiHeader,
    TuiIcon,
    TuiLoader,
    TuiTable,
    TuiTitle,
  ],
})
export default class Plans {
  protected readonly service = inject(CapTableService)
  protected readonly asIs = () => 0
}
