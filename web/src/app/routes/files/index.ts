import {
  Component,
  computed,
  inject,
  input,
  resource,
  signal,
} from '@angular/core'
import { FormsModule } from '@angular/forms'
import { RouterLink } from '@angular/router'
import {
  documentName,
  eventWithSubject,
  isIssuance,
  issuanceOf,
  objectName,
  MAX_DOCUMENT_BYTES,
  objectsByReference,
  referenceKey,
  type DocumentTarget,
  type ObjectReference,
  type Package,
} from '@start-equity/engine'
import { TuiTable } from '@taiga-ui/addon-table'
import {
  TuiButton,
  TuiIcon,
  TuiLink,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiButtonLoading, TuiFade, TuiFiles, TuiSkeleton } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { DocumentActions } from '../../components/documents'
import { matches, Search, searchText } from '../../components/search'
import { SortBy } from '../../components/sort'
import { transactionAttachmentLabel } from '../../pipes/labels'
import { ApiService } from '../../services/api.service'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'

function attachment(
  pkg: Package,
  objects: ReturnType<typeof objectsByReference>,
  ref: ObjectReference,
) {
  const object = objects.get(referenceKey(ref))
  if (!object) return { label: ref.object_id, link: null }
  const capEvent = eventWithSubject(object)
  if (capEvent) {
    const { event, subject } = capEvent
    switch (subject.kind) {
      case 'stockClass':
        return {
          label: transactionAttachmentLabel(
            pkg.stockClasses.find(c => c.id === subject.stockClassId)?.name ??
              subject.stockClassId,
            event.object_type,
            event.date,
          ),
          link: ['/stock-classes', subject.stockClassId],
        }
      case 'plan':
        return {
          label: transactionAttachmentLabel(
            pkg.stockPlans.find(p => p.id === subject.planId)?.plan_name ??
              subject.planId,
            event.object_type,
            event.date,
          ),
          link: ['/plans', subject.planId],
        }
      case 'issuer':
        return {
          label: transactionAttachmentLabel(
            'Company',
            event.object_type,
            event.date,
          ),
          link: ['/stock-classes'],
        }
    }
  }
  switch (object.object_type) {
    case 'ISSUER':
      return { label: 'Company', link: ['/company'] }
    case 'STAKEHOLDER':
      return {
        label: object.name.legal_name,
        link: ['/stakeholders', ref.object_id],
      }
    case 'STOCK_CLASS':
      return { label: object.name, link: ['/stock-classes', ref.object_id] }
    case 'STOCK_PLAN':
      return { label: object.plan_name, link: ['/plans', ref.object_id] }
    case 'VALUATION':
      return {
        label: objectName('valuation', object),
        link: ['/valuations', ref.object_id],
      }
    case 'FINANCING':
      return { label: object.name, link: null }
    default:
      if (isIssuance(object))
        return {
          label: object.custom_id,
          link: ['/securities', object.security_id],
        }
      if ('security_id' in object && typeof object.security_id === 'string')
        return {
          label: transactionAttachmentLabel(
            issuanceOf(pkg, object.security_id)?.custom_id ??
              object.security_id,
            object.object_type,
            String(object.date),
          ),
          link: ['/securities', object.security_id],
        }
      return { label: ref.object_id, link: null }
  }
}

type Row = ReturnType<Files['rows']>[number]

@Component({
  template: `
    <div tuiCardLarge="compact" appearance="floating">
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.files" />
        <h3 tuiTitle>Files</h3>
        <aside tuiAccessories>
          <app-search [q]="q()" />
          @if (hasArchive()) {
            <button
              tuiButton
              appearance="secondary"
              size="s"
              iconStart="@tui.download"
              type="button"
              [loading]="exporting()"
              (click)="exportAll()"
            >
              Download all
            </button>
          }
          @if (admin()) {
            <a
              tuiButton
              size="s"
              iconStart="@tui.folder-input"
              routerLink="/files/import"
            >
              Import a folder
            </a>
          }
        </aside>
      </header>
      @if (unstored.error(); as error) {
        <div tuiNotification appearance="negative">
          Could not check which files are on this server. {{ error.message }}
        </div>
      }
      @if (missing().size; as count) {
        <div tuiNotification appearance="warning">
          {{ count === 1 ? '1 file isn’t' : count + ' files aren’t' }} on this
          server.
          @if (admin()) {
            If they are on another install, use Download all there, unzip it,
            and choose that folder under Import a folder here.
          }
        </div>
      }
      <table tuiTable class="g-table" [tuiSkeleton]="loading()">
        <thead>
          <tr>
            <th tuiTh [sorter]="byName | sortBy">File</th>
            <th tuiTh [sorter]="byAttachment | sortBy">Attached to</th>
            @if (admin()) {
              <th tuiTh></th>
            }
          </tr>
        </thead>
        <tbody>
          @for (row of rows() | tuiTableSort; track row.id) {
            <tr>
              <td tuiTd>
                @if (missing().has(row.id)) {
                  <span tuiFade>{{ row.name }}</span>
                  <div class="missing">Not on this server</div>
                } @else {
                  <a
                    tuiFade
                    tuiLink
                    [href]="
                      api.documentUrl(
                        row.id,
                        capTable.packageSeq() ?? undefined
                      )
                    "
                  >
                    {{ row.name }}
                  </a>
                }
              </td>
              <td tuiTd data-label="Attached to">
                <span tuiFade>
                  @for (to of row.attachedTo; track to.key) {
                    @if (to.link) {
                      <a tuiLink [routerLink]="to.link">{{ to.label }}</a>
                    } @else {
                      <span>{{ to.label }}</span>
                    }
                    @if (!$last) {
                      <ng-container>,&ngsp;</ng-container>
                    }
                  }
                </span>
              </td>
              @if (admin()) {
                <td tuiTd class="g-num">
                  <button
                    tuiIconButton
                    appearance="flat-grayscale"
                    size="xs"
                    iconStart="@tui.trash"
                    type="button"
                    [loading]="actions.removing(row.id)"
                    (click)="actions.remove(row.id)"
                  >
                    Remove
                  </button>
                </td>
              }
            </tr>
          } @empty {
            @if (!capTable.error()) {
              <tr>
                <td tuiTd colspan="3">
                  <tui-block-status>
                    {{ q().trim() ? 'No matches.' : 'No files yet.' }}
                  </tui-block-status>
                </td>
              </tr>
            }
          }
        </tbody>
      </table>
      @if (admin()) {
        <label tuiInputFiles>
          <input
            #picker="ngModel"
            tuiInputFiles
            multiple
            [disabled]="actions.busy()"
            [maxFileSize]="maxDocumentBytes"
            [ngModel]="null"
            (ngModelChange)="
              actions.attach(company, $event);
              picker.control.setValue(null, { emitViewToModelChange: false })
            "
          />
          <ng-template>
            {{
              actions.busy()
                ? 'Attaching…'
                : 'Drop company files here, or choose them'
            }}
          </ng-template>
        </label>
      }
      @if (actions.error(); as error) {
        <div tuiNotification appearance="negative">{{ error }}</div>
      }
      @if (capTable.error(); as error) {
        <div tuiNotification appearance="negative">{{ error }}</div>
      }
      @if (error(); as error) {
        <div tuiNotification appearance="negative">{{ error }}</div>
      }
      @if (left().length) {
        <div tuiNotification appearance="warning">
          These files aren’t on this server and couldn’t be downloaded:
          {{ left().join(', ') }}
        </div>
      }
    </div>
  `,
  styles: `
    .missing {
      color: var(--tui-text-secondary);
    }
  `,
  providers: [DocumentActions],
  imports: [
    FormsModule,
    RouterLink,
    Search,
    SortBy,
    TuiBlockStatus,
    TuiButton,
    TuiButtonLoading,
    TuiCardLarge,
    TuiFade,
    TuiFiles,
    TuiHeader,
    TuiIcon,
    TuiLink,
    TuiNotification,
    TuiSkeleton,
    TuiTable,
    TuiTitle,
  ],
})
export default class Files {
  protected readonly capTable = inject(CapTableService)
  private readonly session = inject(SessionService)

  protected readonly admin = computed(
    () => this.session.user()?.role === 'admin',
  )
  protected readonly loading = computed(
    () =>
      this.unstored.isLoading() ||
      (this.capTable.package() === undefined && !this.capTable.error()),
  )
  protected readonly exporting = signal(false)
  protected readonly error = signal('')

  protected readonly left = signal<readonly string[]>([])

  protected readonly api = inject(ApiService)
  protected readonly unstored = resource({
    params: () => this.capTable.packageSeq() ?? undefined,
    loader: ({ params, abortSignal }) =>
      this.api.missingDocuments(params, abortSignal),
  })
  protected readonly missing = computed(
    () => new Set(this.unstored.hasValue() ? this.unstored.value() : []),
  )
  protected readonly actions = inject(DocumentActions)
  protected readonly maxDocumentBytes = MAX_DOCUMENT_BYTES
  protected readonly company: DocumentTarget = { kind: 'issuer' }
  protected readonly hasArchive = computed(() =>
    this.capTable.package()?.documents.some(doc => doc.path !== undefined),
  )
  protected readonly rows = computed(() => {
    const pkg = this.capTable.package()
    if (!pkg) return []
    const objects = objectsByReference(pkg)
    return pkg.documents
      .map(doc => ({
        id: String(doc.id),
        name: documentName(doc),
        attachedTo: [
          ...new Map(
            (doc.related_objects ?? []).map(ref => {
              const key = referenceKey(ref)
              return [key, { key, ...attachment(pkg, objects, ref) }]
            }),
          ).values(),
        ],
      }))
      .filter(row =>
        matches(this.q(), row.name, ...row.attachedTo.map(to => to.label)),
      )
      .sort((a, b) => a.name.localeCompare(b.name))
  })

  protected readonly byName = (r: Row) => r.name
  protected readonly byAttachment = (r: Row) =>
    r.attachedTo.map(to => to.label).join(', ')

  public readonly q = input('', { transform: searchText })

  protected async exportAll() {
    this.exporting.set(true)
    this.error.set('')
    this.left.set([])
    try {
      this.left.set(await this.capTable.exportDocuments())
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.exporting.set(false)
    }
  }
}
