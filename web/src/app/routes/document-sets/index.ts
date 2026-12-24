import { Component, computed, inject, input, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import type { SecurityKind } from '@start-equity/engine'
import { DOCUMENT_FIELDS } from '@start-equity/engine/document-fields'
import { TuiTable } from '@taiga-ui/addon-table'
import {
  TuiButton,
  TuiDialogService,
  TuiIcon,
  TuiLabel,
  TuiLink,
  TuiLoader,
  TuiNotificationService,
  TuiTextfield,
  TuiTitle,
} from '@taiga-ui/core'
import {
  TUI_CONFIRM,
  TuiChevron,
  TuiDataListWrapper,
  TuiFade,
  TuiSelect,
} from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { filter } from 'rxjs'
import { matches, Search, searchText } from '../../components/search'
import { SortBy } from '../../components/sort'
import type { DocumentSet } from '../../services/api.service'
import { DocumentSetsService } from '../../services/document-sets.service'
import { DRAFT_KINDS } from '../drafts/labels'
import { DOCUMENT_SET } from './dialog'

type Row = ReturnType<DocumentSetsPage['rows']>[number]

@Component({
  template: `
    @if (service.sets()) {
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.library" />
          <hgroup tuiTitle>
            <h3>Document sets</h3>
            <p tuiSubtitle>
              Agreements filled in for each security when you issue it.
            </p>
          </hgroup>
          <aside tuiAccessories>
            <app-search [q]="q()" />
            <button
              tuiButton
              appearance="secondary"
              size="s"
              iconStart="@tui.plus"
              (click)="edit()"
            >
              Add set
            </button>
          </aside>
        </header>
        <table tuiTable class="g-table">
          <thead>
            <tr>
              <th tuiTh [sorter]="byName | sortBy">Name</th>
              <th tuiTh [sorter]="byKind | sortBy">For</th>
              <th tuiTh [sorter]="byFiles | sortBy">Files</th>
              <th tuiTh></th>
            </tr>
          </thead>
          <tbody>
            @for (row of rows() | tuiTableSort; track row.set.id) {
              <tr>
                <td tuiTd>
                  <span tuiFade>{{ row.set.name }}</span>
                </td>
                <td tuiTd data-label="For">{{ row.kind }}</td>
                <td tuiTd data-label="Files">
                  <span tuiFade>{{ row.files }}</span>
                </td>
                <td tuiTd class="g-num">
                  <button
                    tuiButton
                    appearance="flat"
                    size="xs"
                    (click)="edit(row.set)"
                  >
                    Edit
                  </button>
                  <button
                    tuiIconButton
                    appearance="flat-grayscale"
                    size="xs"
                    iconStart="@tui.trash"
                    (click)="remove(row.set)"
                  >
                    Delete
                  </button>
                </td>
              </tr>
            } @empty {
              <tr>
                <td tuiTd colspan="4">
                  <tui-block-status>
                    {{ q().trim() ? 'No matches.' : 'No document sets yet.' }}
                  </tui-block-status>
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.braces" />
          <hgroup tuiTitle>
            <h3>Fields</h3>
            <p tuiSubtitle>What a document can name.</p>
          </hgroup>
        </header>
        <p>
          Write your agreement in Word, LibreOffice or any other editor, type
          fields where values go, and export it as a PDF. Start from a sample:
          <a tuiLink href="assets/templates/sample.docx" download>Word</a>
          or
          <a tuiLink href="assets/templates/sample.odt" download>LibreOffice</a>
        </p>
        <p>
          A value gets the space its field takes up, and shrinks to fit. Widen a
          field with underscores for long values:
          <code>{{ wide }}</code>
          Preview shows how a file comes out with long values.
        </p>
        <p>
          For a value StartEquity doesn’t keep, name a field yourself, and each
          draft asks for it:
          <code>{{ example }}</code>
        </p>
        <label tuiLabel>
          Fields for
          <tui-textfield
            tuiChevron
            [stringify]="kindName"
            [tuiTextfieldCleaner]="false"
          >
            @if (isMobile) {
              <select tuiSelect [items]="kinds" [(ngModel)]="kind"></select>
            } @else {
              <input tuiSelect [(ngModel)]="kind" />
            }
            @if (!isMobile) {
              <tui-data-list-wrapper *tuiDropdown [items]="kinds" />
            }
          </tui-textfield>
        </label>
        <table tuiTable class="g-table">
          <tbody>
            @for (field of fields(); track field.name) {
              <tr>
                <td tuiTd>
                  <code class="g-nowrap">{{ '{{' + field.name + '}}' }}</code>
                </td>
                <td tuiTd data-label="Value">{{ field.label }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    } @else if (service.error(); as error) {
      <tui-block-status size="l">
        <h2>The document sets couldn’t be loaded</h2>
        <span>{{ error }}</span>
      </tui-block-status>
    } @else {
      <tui-loader size="l" />
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
      max-inline-size: 56rem;
    }

    p {
      margin: 0;
    }
  `,
  imports: [
    FormsModule,
    Search,
    SortBy,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
    TuiChevron,
    TuiDataListWrapper,
    TuiFade,
    TuiHeader,
    TuiIcon,
    TuiLabel,
    TuiLink,
    TuiLoader,
    TuiSelect,
    TuiTable,
    TuiTextfield,
    TuiTitle,
  ],
})
export default class DocumentSetsPage {
  private readonly dialogs = inject(TuiDialogService)
  private readonly notifications = inject(TuiNotificationService)

  protected readonly service = inject(DocumentSetsService)
  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly example = '{{custom_job_title}}'
  protected readonly wide = '{{holder_name____________}}'
  protected readonly kinds = Object.keys(DRAFT_KINDS) as SecurityKind[]
  protected readonly kindName = (kind: SecurityKind) => DRAFT_KINDS[kind]
  protected readonly kind = signal<SecurityKind>('equity_compensation')
  protected readonly fields = computed(() =>
    DOCUMENT_FIELDS.filter(field => field.kinds.includes(this.kind())),
  )

  protected readonly rows = computed(() =>
    (this.service.sets() ?? [])
      .map(set => ({
        set,
        kind: DRAFT_KINDS[set.kind],
        files: set.files
          .map(({ name, fields, attachUnchanged }) =>
            attachUnchanged
              ? `${name} (attached unchanged)`
              : `${name} (${fields.length} field${fields.length === 1 ? '' : 's'})`,
          )
          .join(', '),
      }))
      .filter(row => matches(this.q(), row.set.name, row.kind, row.files)),
  )
  protected readonly byName = (r: Row) => r.set.name
  protected readonly byKind = (r: Row) => r.kind
  protected readonly byFiles = (r: Row) => r.files

  protected edit(set?: DocumentSet) {
    this.dialogs.open(DOCUMENT_SET, { data: { set } }).subscribe()
  }

  protected remove({ id, revision }: DocumentSet) {
    this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: 'Delete this document set?',
        size: 's',
        data: {
          content:
            'Documents already generated stay attached. Drafts and plans that use the set need another.',
          yes: 'Delete',
          no: 'Keep',
          appearance: ['primary-destructive', 'flat'],
        },
      })
      .pipe(filter(Boolean))
      .subscribe(() =>
        this.service
          .remove(id, revision)
          .catch((error: Error) =>
            this.notifications
              .open(error.message, { appearance: 'negative', label: 'Failed' })
              .subscribe(),
          ),
      )
  }

  public readonly q = input('', { transform: searchText })
}
