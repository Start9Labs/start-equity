import { Component, computed, inject, input, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { RouterLink } from '@angular/router'
import { dec, isUnsignedDecimal, type SecurityKind } from '@start-equity/engine'
import { TuiTable } from '@taiga-ui/addon-table'
import {
  TuiButton,
  TuiCheckbox,
  TuiDataList,
  TuiDialogService,
  TuiDropdown,
  TuiIcon,
  TuiLink,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiBadge, TuiFade, TuiSkeleton } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { matches, Search, searchText } from '../../components/search'
import { SortBy } from '../../components/sort'
import type { Draft } from '../../services/api.service'
import { CapTableService } from '../../services/cap-table.service'
import { DraftsService } from '../../services/drafts.service'
import { filter } from 'rxjs'
import { BOARD_APPROVAL } from './board-approval'
import { BoardConsents } from './consents'
import { DRAFT_KINDS, draftKind } from './labels'

/** Whether the board was asked and hasn't finished answering. */
const isOut = ({ board }: Pick<Draft, 'board'>) =>
  board?.state === 'sending' || board?.state === 'pending'

type Row = NonNullable<ReturnType<Drafts['rows']>>[number]

@Component({
  template: `
    <app-board-consents />
    <div tuiCardLarge="compact" appearance="floating">
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.file-pen" />
        <h3 tuiTitle>Drafts</h3>
        <aside tuiAccessories>
          <app-search [q]="q()" />
          <button
            tuiButton
            appearance="secondary"
            iconStart="@tui.gavel"
            [disabled]="!chosen().length"
            (click)="approve()"
          >
            Get board approval
            @if (chosen().length; as count) {
              ({{ count }})
            }
          </button>
          <button
            tuiButton
            iconStart="@tui.plus"
            tuiDropdown
            tuiDropdownAlign="end"
            tuiDropdownAuto
          >
            New draft
            <tui-data-list *tuiDropdown="let close" (click)="close()">
              @for (kind of kinds; track kind[0]) {
                <a tuiOption [routerLink]="['/drafts/new', kind[0]]">
                  {{ kind[1] }}
                </a>
              }
            </tui-data-list>
          </button>
        </aside>
      </header>
      <table
        tuiTable
        class="g-table"
        [tuiSkeleton]="!rows() && !drafts.error()"
      >
        <thead>
          <tr>
            <th tuiTh class="select" [sorter]="null">
              <input
                type="checkbox"
                tuiCheckbox
                size="s"
                aria-label="Select every ready draft"
                [disabled]="!selectable().length"
                [ngModel]="
                  !!selectable().length &&
                  chosen().length === selectable().length
                "
                (ngModelChange)="selectAll($event)"
              />
            </th>
            <th tuiTh [sorter]="byId | sortBy">ID</th>
            <th tuiTh [sorter]="byKind | sortBy">Kind</th>
            <th tuiTh [sorter]="byHolder | sortBy">Holder</th>
            <th tuiTh [sorter]="byDate | sortBy">Issue date</th>
            <th tuiTh class="g-num" [sorter]="byAmount | sortBy">Amount</th>
            <th tuiTh [sorter]="byReady | sortBy">Ready</th>
            <th tuiTh [sorter]="byBoard | sortBy">Board</th>
            <th tuiTh [sorter]="bySaved | sortBy">Last saved</th>
          </tr>
        </thead>
        <tbody>
          @for (row of rows() ?? [] | tuiTableSort; track row.id) {
            <tr>
              <td tuiTd class="select" data-label="Select">
                <input
                  type="checkbox"
                  tuiCheckbox
                  size="s"
                  [attr.aria-label]="'Select ' + row.customId"
                  [disabled]="!row.selectable"
                  [ngModel]="row.selectable && selected().has(row.id)"
                  (ngModelChange)="select(row.id, $event)"
                />
              </td>
              <td tuiTd>
                <a tuiFade tuiLink [routerLink]="['/drafts', row.id]">
                  {{ row.customId }}
                </a>
              </td>
              <td tuiTd data-label="Kind">
                <span tuiFade>{{ row.kind }}</span>
              </td>
              <td tuiTd data-label="Holder">
                <span tuiFade>{{ row.holder }}</span>
              </td>
              <td tuiTd class="g-nowrap" data-label="Issue date">
                {{ row.date }}
              </td>
              <td tuiTd class="g-num" data-label="Amount">
                {{ row.amount }}
              </td>
              <td tuiTd data-label="Ready">
                <span
                  tuiBadge
                  [appearance]="
                    row.problem
                      ? 'warning'
                      : row.waiting
                        ? 'neutral'
                        : 'positive'
                  "
                >
                  {{ row.status }}
                </span>
              </td>
              <td tuiTd data-label="Board">
                @if (row.boardStatus; as status) {
                  <span tuiBadge [appearance]="status.appearance">
                    {{ status.text }}
                  </span>
                } @else {
                  –
                }
              </td>
              <td tuiTd data-label="Last saved">
                <span class="g-wrap">
                  <time class="g-nowrap">{{ row.savedOn }}</time>
                  &ngsp;by {{ row.updatedBy ?? '–' }}
                </span>
              </td>
            </tr>
          } @empty {
            <tr>
              <td tuiTd colspan="9">
                <tui-block-status>
                  {{
                    drafts.error() ||
                      (q().trim() ? 'No matches.' : 'No drafts.')
                  }}
                </tui-block-status>
              </td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
  styles: `
    .select {
      inline-size: 1%;
    }
  `,
  imports: [
    BoardConsents,
    FormsModule,
    RouterLink,
    Search,
    SortBy,
    TuiBadge,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
    TuiCheckbox,
    TuiDataList,
    TuiDropdown,
    TuiFade,
    TuiHeader,
    TuiIcon,
    TuiLink,
    TuiSkeleton,
    TuiTable,
    TuiTitle,
  ],
})
export default class Drafts {
  private readonly capTable = inject(CapTableService)
  private readonly dialogs = inject(TuiDialogService)

  protected readonly drafts = inject(DraftsService)
  protected readonly kinds = Object.entries(DRAFT_KINDS) as [
    SecurityKind,
    string,
  ][]
  protected readonly rows = computed(() =>
    this.drafts
      .drafts()
      ?.map(({ fields, ...draft }) => ({
        ...draft,
        ...this.boardView(draft),
        customId: fields.custom_id || 'Untitled',
        kind: draftKind(fields),
        savedOn: draft.updatedAt.slice(0, 10),
        status:
          draft.problem ||
          (isOut(draft) ? 'Waiting for approval' : 'Ready to issue'),
        holder: draft.current
          ? this.capTable.stakeholders().get(fields.stakeholder_id)?.name
              .legal_name
          : '',
        date: fields.date,
        amount: fields.kind === 'convertible' ? fields.price : fields.quantity,
      }))
      .filter(row =>
        matches(
          this.q(),
          row.customId,
          row.kind,
          row.holder,
          row.date,
          row.amount,
          row.status,
          row.boardStatus?.text,
          row.savedOn,
          row.updatedBy,
        ),
      ),
  )

  protected readonly byId = (r: Row) => r.customId
  protected readonly byKind = (r: Row) => r.kind
  protected readonly byHolder = (r: Row) => r.holder
  protected readonly byDate = (r: Row) => r.date
  protected readonly byAmount = (r: Row) =>
    isUnsignedDecimal(r.amount) ? dec(r.amount) : null
  protected readonly byReady = (r: Row) => r.status
  protected readonly byBoard = (r: Row) => r.boardStatus?.text ?? ''
  protected readonly bySaved = (r: Row) => r.updatedAt

  protected readonly selected = signal<ReadonlySet<string>>(new Set())
  protected readonly selectable = computed(() =>
    (this.rows() ?? []).filter(row => row.selectable),
  )
  protected readonly chosen = computed(() =>
    this.selectable().filter(({ id }) => this.selected().has(id)),
  )

  public readonly q = input('', { transform: searchText })

  constructor() {
    void this.drafts.refresh()
  }

  protected select(id: string, on: boolean) {
    this.selected.update(ids => {
      const next = new Set(ids)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  }

  protected selectAll(on: boolean) {
    this.selected.set(new Set(on ? this.selectable().map(({ id }) => id) : []))
  }

  protected approve() {
    this.dialogs
      .open<boolean>(BOARD_APPROVAL, {
        data: this.chosen().flatMap(
          ({ id }) => this.drafts.byId().get(id) ?? [],
        ),
      })
      .pipe(filter(Boolean))
      .subscribe(() => this.selected.set(new Set()))
  }

  private boardView(draft: Pick<Draft, 'board' | 'current' | 'problem'>) {
    const { board, current, problem } = draft
    const waiting = isOut(draft)
    const late = !!board?.approvedOn
    return {
      waiting,
      selectable: current && !waiting && (!problem || late),
      boardStatus:
        board &&
        {
          sending: { text: 'Being sent', appearance: 'neutral' },
          pending: {
            text: this.signedSoFar(board.consentId),
            appearance: 'info',
          },
          declined: { text: 'Declined', appearance: 'negative' },
          approved: {
            text: `Approved ${board.approvedOn}`,
            appearance: 'positive',
          },
        }[board.state],
    }
  }

  private signedSoFar(consentId: number) {
    const consent = this.drafts.consents().find(({ id }) => id === consentId)
    return consent
      ? `${consent.signed} of ${consent.signers.length} signed`
      : 'Waiting for signatures'
  }
}
