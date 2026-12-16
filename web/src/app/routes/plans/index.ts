import { Component, computed, inject, input } from '@angular/core'
import { RouterLink } from '@angular/router'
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
import { DocumentLinks } from '../../components/document-links'
import { OBJECT_FORM } from '../../components/object-form'
import { matches, Search, searchText } from '../../components/search'
import { SortBy } from '../../components/sort'
import { formatQuantity, QuantityPipe } from '../../pipes/format'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'
import { PlanActions } from './actions'

type PlanRow = ReturnType<Plans['plans']>[number]

@Component({
  template: `
    @if (service.snapshot(); as s) {
      @if (s.stockPlans.size) {
        <div tuiCardLarge="compact" appearance="floating">
          <header tuiHeader="body-l">
            <tui-icon icon="@tui.briefcase-business" />
            <h3 tuiTitle>Equity plans</h3>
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
                  Add plan
                </button>
              }
            </aside>
          </header>
          <table tuiTable class="g-table">
            <thead>
              <tr>
                <th tuiTh [sorter]="byPlan | sortBy">Plan</th>
                <th tuiTh class="g-num" [sorter]="byReserved | sortBy">
                  Reserved
                </th>
                <th tuiTh class="g-num" [sorter]="byAwards | sortBy">
                  Awards outstanding
                </th>
                <th tuiTh class="g-num" [sorter]="byIssued | sortBy">Issued</th>
                <th tuiTh class="g-num" [sorter]="byRetired | sortBy">
                  Retired
                </th>
                <th tuiTh class="g-num" [sorter]="byAvailable | sortBy">
                  Available
                </th>
                <th tuiTh [sorter]="byDocuments | sortBy">Documents</th>
                @if (admin()) {
                  <th tuiTh></th>
                }
              </tr>
            </thead>
            <tbody>
              @for (plan of plans() | tuiTableSort; track plan.key) {
                <tr>
                  <td tuiTd>
                    <a tuiLink tuiFade [routerLink]="['/plans', plan.key]">
                      {{ plan.name }}
                    </a>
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
                  <td tuiTd data-label="Documents">
                    <span
                      [appDocumentLinks]="plan.documents"
                      noun="Document"
                    ></span>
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
                        <app-plan-actions
                          *tuiDropdown="let close"
                          withEdit
                          [planId]="plan.key"
                          (click)="close()"
                        />
                      </button>
                    </td>
                  }
                </tr>
              } @empty {
                <tr>
                  <td tuiTd [attr.colspan]="admin() ? 8 : 7">
                    <tui-block-status>No matches.</tui-block-status>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      } @else {
        <tui-block-status>
          No equity plans yet.
          @if (admin()) {
            <button
              tuiButton
              appearance="secondary"
              size="s"
              iconStart="@tui.plus"
              (click)="add()"
            >
              Add plan
            </button>
          }
        </tui-block-status>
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
    DocumentLinks,
    PlanActions,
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
export default class Plans {
  private readonly dialogs = inject(TuiDialogService)
  private readonly session = inject(SessionService)
  protected readonly service = inject(CapTableService)
  protected readonly admin = computed(
    () => this.session.user()?.role === 'admin',
  )
  protected readonly plans = computed(() =>
    [...(this.service.snapshot()?.stockPlans ?? [])]
      .map(([key, value]) => ({
        key,
        value,
        name: this.service.stockPlans().get(key)?.plan_name ?? key,
        documents: this.service.documents({ kind: 'plan', planId: key }),
      }))
      .filter(row =>
        matches(
          this.q(),
          row.name,
          formatQuantity(row.value.reserved),
          formatQuantity(row.value.awards),
          formatQuantity(row.value.issued),
          formatQuantity(row.value.retired),
          formatQuantity(row.value.available),
          ...row.documents.map(doc => doc.name),
        ),
      ),
  )

  protected readonly byPlan = (r: PlanRow) => r.name
  protected readonly byReserved = (r: PlanRow) => r.value.reserved
  protected readonly byAwards = (r: PlanRow) => r.value.awards
  protected readonly byIssued = (r: PlanRow) => r.value.issued
  protected readonly byRetired = (r: PlanRow) => r.value.retired
  protected readonly byAvailable = (r: PlanRow) => r.value.available
  protected readonly byDocuments = (r: PlanRow) =>
    r.documents.map(doc => doc.name).join(', ')

  protected add() {
    this.dialogs.open(OBJECT_FORM, { data: { kind: 'stockPlan' } }).subscribe()
  }

  public readonly q = input('', { transform: searchText })
}
