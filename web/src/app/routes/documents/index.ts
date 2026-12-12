import { Component, computed, inject, signal } from '@angular/core'
import { RouterLink } from '@angular/router'
import {
  documentName,
  isIssuance,
  objectsByReference,
  referenceKey,
  type DocumentTarget,
  type ObjectReference,
} from '@start-equity/engine'
import { TuiTable } from '@taiga-ui/addon-table'
import {
  TuiButton,
  TuiIcon,
  TuiLink,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiButtonLoading } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { Documents } from '../../components/documents'
import { ApiService } from '../../services/api.service'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'

function attachment(
  objects: ReturnType<typeof objectsByReference>,
  ref: ObjectReference,
) {
  const object = objects.get(referenceKey(ref))
  switch (object?.object_type) {
    case 'ISSUER':
      return { label: 'Company', link: null }
    case 'STAKEHOLDER':
      return {
        label: object.name.legal_name,
        link: ['/stakeholders', ref.object_id],
      }
    case 'STOCK_PLAN':
      return { label: object.plan_name, link: null }
    default:
      return object && isIssuance(object)
        ? { label: object.custom_id, link: ['/securities', object.security_id] }
        : { label: ref.object_id, link: null }
  }
}

@Component({
  template: `
    <div tuiCardLarge="compact" appearance="floating">
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.files" />
        <h3 tuiTitle>All documents</h3>
        <aside tuiAccessories>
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
              routerLink="/documents/import"
            >
              Import a folder
            </a>
          }
        </aside>
      </header>
      @if (error(); as error) {
        <div tuiNotification appearance="negative">{{ error }}</div>
      }
      <table tuiTable class="g-table">
        <thead>
          <tr>
            <th tuiTh>Document</th>
            <th tuiTh>Attached to</th>
          </tr>
        </thead>
        <tbody>
          @for (row of rows(); track row.id) {
            <tr>
              <td tuiTd>
                <a tuiLink [href]="api.documentUrl(row.id)">{{ row.name }}</a>
              </td>
              <td tuiTd data-label="Attached to">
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
              </td>
            </tr>
          } @empty {
            <tr>
              <td tuiTd colspan="2">
                <tui-block-status>No documents yet.</tui-block-status>
              </td>
            </tr>
          }
        </tbody>
      </table>
    </div>
    <app-documents title="Company documents" [target]="company" />
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }
  `,
  imports: [
    Documents,
    RouterLink,
    TuiButton,
    TuiButtonLoading,
    TuiNotification,
    TuiBlockStatus,
    TuiCardLarge,
    TuiHeader,
    TuiIcon,
    TuiLink,
    TuiTable,
    TuiTitle,
  ],
})
export default class AllDocuments {
  private readonly capTable = inject(CapTableService)
  private readonly session = inject(SessionService)

  protected readonly admin = computed(
    () => this.session.user()?.role === 'admin',
  )
  protected readonly exporting = signal(false)
  protected readonly error = signal('')

  protected readonly api = inject(ApiService)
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
              return [key, { key, ...attachment(objects, ref) }]
            }),
          ).values(),
        ],
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
  })

  protected async exportAll() {
    this.exporting.set(true)
    this.error.set('')
    try {
      await this.capTable.exportDocuments()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.exporting.set(false)
    }
  }
}
