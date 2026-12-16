import { KeyValuePipe } from '@angular/common'
import { Component, computed, inject, signal } from '@angular/core'
import type { IsoDate, TerminationWindow } from '@start-equity/engine'
import { TuiTable } from '@taiga-ui/addon-table'
import {
  TuiButton,
  TuiDataList,
  TuiDialogService,
  TuiDropdown,
  TuiIcon,
  TuiLoader,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import { TUI_CONFIRM } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { filter } from 'rxjs'
import {
  describeWindows,
  grantsWithoutWindows,
  optionWindowsKey,
  recordedOptionTerms,
} from '@start-equity/engine/option-terms'
import { recordedRepurchaseTerms } from '@start-equity/engine/repurchase'
import { describeVestingTerms } from '@start-equity/engine'
import { QuantityPipe } from '../../pipes/format'
import { EVENT, type EventKind } from '../../components/event'
import { OBJECT_FORM } from '../../components/object-form'
import { OPTION_TERMS } from '../../components/option-terms'
import { REPURCHASE_TERMS } from '../../components/repurchase-terms'
import { VESTING_SCHEDULE } from '../../components/vesting-schedule'
import { CapTableService, ledgerToday } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'

interface WindowsPreview {
  basedOn: number
  asOf: IsoDate
  windows: readonly TerminationWindow[]
  count: number
}

@Component({
  template: `
    @if (service.snapshot(); as s) {
      @if (s.stockPlans.size) {
        <div tuiCardLarge="compact" appearance="floating">
          <header tuiHeader="body-l">
            <tui-icon icon="@tui.briefcase-business" />
            <h3 tuiTitle>Equity plans</h3>
            @if (admin()) {
              <aside tuiAccessories>
                <button
                  tuiButton
                  appearance="secondary"
                  size="s"
                  iconStart="@tui.plus"
                  (click)="edit('stockPlan')"
                >
                  Add plan
                </button>
              </aside>
            }
          </header>
          @if (applyError(); as error) {
            <div tuiNotification appearance="negative">{{ error }}</div>
          }
          <table tuiTable class="g-table">
            <thead>
              <tr>
                <th tuiTh>Plan</th>
                <th tuiTh class="g-num">Reserved</th>
                <th tuiTh class="g-num">Awards outstanding</th>
                <th tuiTh class="g-num">Issued</th>
                <th tuiTh class="g-num">Retired</th>
                <th tuiTh class="g-num">Available</th>
                @if (admin()) {
                  <th tuiTh></th>
                }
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
                  @if (admin()) {
                    @let name =
                      service.stockPlans().get(plan.key)?.plan_name ?? plan.key;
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
                            (click)="edit('stockPlan', plan.key)"
                          >
                            Edit
                          </button>
                          <button
                            tuiOption
                            (click)="
                              record(
                                'reserved',
                                plan.key,
                                name,
                                plan.value.reserved.toFixed()
                              )
                            "
                          >
                            Reserve
                          </button>
                          <button tuiOption (click)="terms(plan.key, name)">
                            Repurchase terms
                          </button>
                          <button
                            tuiOption
                            (click)="optionTerms(plan.key, name)"
                          >
                            Option terms
                          </button>
                          @let missing = windowsPreviews()?.get(plan.key);
                          @if (missing) {
                            <button
                              tuiOption
                              (click)="applyWindows(plan.key, missing)"
                            >
                              Record windows on options without any
                            </button>
                          }
                          @if (!plan.value.retired.isZero()) {
                            <button
                              tuiOption
                              (click)="record('return', plan.key, name)"
                            >
                              Return retired shares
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
      } @else {
        <tui-block-status>
          No equity plans yet.
          @if (admin()) {
            <button
              tuiButton
              appearance="secondary"
              size="s"
              iconStart="@tui.plus"
              (click)="edit('stockPlan')"
            >
              Add plan
            </button>
          }
        </tui-block-status>
      }
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.calendar-clock" />
          <h3 tuiTitle>Vesting schedules</h3>
          @if (admin()) {
            <aside tuiAccessories>
              <button
                tuiButton
                appearance="secondary"
                size="s"
                iconStart="@tui.plus"
                (click)="schedule()"
              >
                Add schedule
              </button>
            </aside>
          }
        </header>
        <table tuiTable class="g-table">
          <thead>
            <tr>
              <th tuiTh>Name</th>
              <th tuiTh>Schedule</th>
              @if (admin()) {
                <th tuiTh></th>
              }
            </tr>
          </thead>
          <tbody>
            @for (terms of service.package()?.vestingTerms; track terms.id) {
              <tr>
                <td tuiTd>{{ terms.name }}</td>
                <td tuiTd data-label="Schedule">{{ describe(terms) }}</td>
                @if (admin()) {
                  <td tuiTd class="g-num">
                    <button
                      tuiButton
                      appearance="flat"
                      size="xs"
                      (click)="schedule(terms.id)"
                    >
                      Edit
                    </button>
                  </td>
                }
              </tr>
            } @empty {
              <tr>
                <td tuiTd colspan="3">
                  <tui-block-status>No vesting schedules yet.</tui-block-status>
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
  styles: `
    tui-block-status + [tuiCardLarge] {
      margin-block-start: 1rem;
    }
  `,
  imports: [
    KeyValuePipe,
    QuantityPipe,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
    TuiDataList,
    TuiDropdown,
    TuiHeader,
    TuiIcon,
    TuiLoader,
    TuiNotification,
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
  protected readonly asIs = () => 0
  protected readonly applyError = signal('')
  protected readonly windowsPreviews = computed(() => {
    const pkg = this.service.package()
    const basedOn = this.service.packageSeq()
    const plans = Object.entries(
      this.service.optionTerms()?.plans ?? {},
    ).filter(([, terms]) => terms.windows.length)
    if (!pkg || basedOn == null || !plans.length) return undefined
    const asOf = ledgerToday()
    const grants = grantsWithoutWindows(pkg, asOf)
    return new Map<string, WindowsPreview>(
      plans.flatMap(([id, { windows }]) => {
        const count = grants.get(id)?.length
        return count ? [[id, { basedOn, asOf, windows, count }] as const] : []
      }),
    )
  })

  protected readonly describe = describeVestingTerms

  protected edit(kind: 'stockPlan', id?: string) {
    this.dialogs.open(OBJECT_FORM, { data: { kind, id } }).subscribe()
  }

  protected schedule(id?: string) {
    this.dialogs.open(VESTING_SCHEDULE, { data: { id } }).subscribe()
  }

  protected terms(id: string, name: string) {
    const book = this.service.repurchaseTerms()
    if (!book) return
    this.dialogs
      .open(REPURCHASE_TERMS, {
        data: {
          subject: 'plan',
          id,
          name,
          terms: recordedRepurchaseTerms(book, 'plan', id) ?? null,
        },
      })
      .subscribe()
  }

  protected optionTerms(id: string, name: string) {
    this.dialogs
      .open(OPTION_TERMS, {
        data: {
          id,
          name,
          terms: recordedOptionTerms(this.service.optionTerms(), id) ?? null,
        },
      })
      .subscribe()
  }

  protected applyWindows(
    id: string,
    { basedOn, asOf, windows, count }: WindowsPreview,
  ) {
    this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: 'Record exercise windows?',
        size: 's',
        data: {
          content: `Record ${describeWindows(windows)} on ${count} outstanding option${count === 1 ? '' : 's'} without windows? This does not change any expiration dates.`,
          yes: 'Record',
          no: 'Cancel',
        },
      })
      .pipe(filter(Boolean))
      .subscribe(() => {
        this.applyError.set('')
        void this.service
          .applyOptionWindows(id, basedOn, optionWindowsKey(windows, asOf))
          .catch((error: Error) => this.applyError.set(error.message))
      })
  }

  protected record(
    kind: EventKind,
    id: string,
    name: string,
    current?: string,
  ) {
    this.dialogs.open(EVENT, { data: { kind, id, name, current } }).subscribe()
  }
}
