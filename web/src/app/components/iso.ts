import { Component, computed, inject, input, resource } from '@angular/core'
import { TuiTable } from '@taiga-ui/addon-table'
import { TuiIcon, TuiLoader, TuiNotification, TuiTitle } from '@taiga-ui/core'
import {
  TuiCardLarge,
  tuiCardOptionsProvider,
  TuiHeader,
} from '@taiga-ui/layout'
import { MoneyPipe, QuantityPipe } from '../pipes/format'
import { ApiService } from '../services/api.service'
import { CapTableService } from '../services/cap-table.service'

@Component({
  selector: 'article[appIso]',
  template: `
    @let failed = ineligible();
    <header tuiHeader="body-l">
      <tui-icon icon="@tui.landmark" />
      <hgroup tuiTitle>
        <h3>ISO and NSO</h3>
        @if (failed) {
          <p tuiSubtitle>
            All {{ failed.shares | quantity }} originally granted shares are
            NSO.
          </p>
        } @else if (grant(); as grant) {
          <p tuiSubtitle>
            {{ grant.iso | quantity }} ISO, {{ grant.nso | quantity }} NSO under
            the $100,000 annual limit, at {{ grant.fmv | money }} per original
            share. Counts are in the grant's original share units.
          </p>
        }
      </hgroup>
    </header>
    @let identity = grant() ?? skipped();
    @if (identity?.disqualified || identity?.isoUntil) {
      <div tuiNotification appearance="info">
        @if (identity?.disqualified; as disqualified) {
          Exercises after {{ disqualified }} are NSO exercises.
          @if (grant()?.outsideLimit; as outside) {
            @if (outside !== '0') {
              Of its NSO shares, {{ outside | quantity }} first become
              exercisable after its ISO status ended, outside the limit.
            }
          }
        }
        @if (identity?.isoUntil; as until) {
          Exercises after {{ until }} do not meet the ISO employment rule.
        }
        @if (identity?.expires; as expires) {
          The grant's last day to exercise is {{ expires }}.
        }
      </div>
    }
    @if (report.error()) {
      <div tuiNotification appearance="negative">
        The ISO split couldn't be loaded.
      </div>
    } @else if (report.isLoading()) {
      <tui-loader size="s" />
    } @else if (failed) {
      <div tuiNotification appearance="negative">
        This grant doesn't meet the ISO conditions on its grant date, so it is
        not an ISO: {{ failed.reason }}.
      </div>
    } @else if (grant(); as grant) {
      @if (grant.years.length) {
        <table tuiTable class="g-table">
          <thead>
            <tr>
              <th tuiTh>Year</th>
              <th tuiTh class="g-num">Shares counted</th>
              <th tuiTh class="g-num">Value at grant</th>
              <th tuiTh class="g-num">ISO</th>
              <th tuiTh class="g-num">NSO</th>
            </tr>
          </thead>
          <tbody>
            @for (year of grant.years; track year.year) {
              <tr>
                <td tuiTd>{{ year.year }}</td>
                <td tuiTd class="g-num" data-label="Shares counted">
                  {{ year.shares | quantity }}
                </td>
                <td tuiTd class="g-num" data-label="Value at grant">
                  {{ { amount: year.value, currency: 'USD' } | money }}
                </td>
                <td tuiTd class="g-num" data-label="ISO">
                  {{ year.iso | quantity }}
                </td>
                <td tuiTd class="g-num" data-label="NSO">
                  {{ year.nso | quantity }}
                </td>
              </tr>
            }
          </tbody>
        </table>
      }
    } @else if (skipped(); as skipped) {
      <p>The $100,000 limit can't be applied: {{ skipped.reason }}.</p>
    } @else {
      <p>No ISO split for this grant on the selected date.</p>
    }
  `,
  providers: [
    tuiCardOptionsProvider({ space: 'compact', appearance: 'floating' }),
  ],
  hostDirectives: [TuiCardLarge],
  imports: [
    MoneyPipe,
    QuantityPipe,
    TuiHeader,
    TuiIcon,
    TuiLoader,
    TuiNotification,
    TuiTable,
    TuiTitle,
  ],
})
export class Iso {
  private readonly api = inject(ApiService)
  private readonly capTable = inject(CapTableService)
  private readonly view = computed(() =>
    this.report.hasValue() ? this.report.value() : undefined,
  )

  protected readonly report = resource({
    params: () => ({
      id: this.stakeholderId(),
      asOf: this.capTable.asOf(),
      seq: this.capTable.packageSeq() ?? undefined,
    }),
    loader: ({ params, abortSignal }) =>
      this.api.iso(params.id, params.asOf, abortSignal, params.seq),
  })
  protected readonly grant = computed(() =>
    this.view()?.grants.find(g => g.securityId === this.securityId()),
  )
  protected readonly skipped = computed(() =>
    this.view()?.skipped.find(s => s.securityId === this.securityId()),
  )
  protected readonly ineligible = computed(() =>
    this.view()?.ineligible.find(g => g.securityId === this.securityId()),
  )

  public readonly securityId = input.required<string>()
  public readonly stakeholderId = input.required<string>()
}
