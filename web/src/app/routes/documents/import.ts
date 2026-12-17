import { Component, computed, DestroyRef, inject, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { Router, RouterLink } from '@angular/router'
import {
  documentArchivePath,
  isIssuance,
  matchDocument,
  objectName,
  referenceKey,
  referenceOf,
  targetReference,
  type ObjectReference,
  type Package,
} from '@start-equity/engine'
import { TuiTable } from '@taiga-ui/addon-table'
import {
  TuiButton,
  TuiCheckbox,
  TuiFilterByInputPipe,
  TuiIcon,
  TuiInput,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
} from '@taiga-ui/core'
import {
  TuiButtonLoading,
  TuiChevron,
  TuiComboBox,
  TuiDataListWrapper,
} from '@taiga-ui/kit'
import { TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { formatQuantity } from '../../pipes/format'
import { CapTableService } from '../../services/cap-table.service'

function targets(
  pkg: Package,
  classNames: ReadonlyMap<string, string>,
): Map<string, { ref: ObjectReference; label: string }> {
  const names = new Map(pkg.stakeholders.map(s => [s.id, s.name.legal_name]))
  const options: [ObjectReference, string][] = [
    [referenceOf(pkg.issuer), 'Company'],
    ...pkg.transactions.flatMap((tx): [ObjectReference, string][] =>
      isIssuance(tx)
        ? [
            [
              referenceOf(tx),
              `${tx.custom_id} · ${names.get(tx.stakeholder_id) ?? tx.stakeholder_id}`,
            ],
          ]
        : [],
    ),
    ...pkg.stakeholders.map((s): [ObjectReference, string] => [
      referenceOf(s),
      s.name.legal_name,
    ]),
    ...pkg.stockClasses.map((c): [ObjectReference, string] => [
      referenceOf(c),
      c.name,
    ]),
    ...pkg.stockPlans.map((p): [ObjectReference, string] => [
      referenceOf(p),
      p.plan_name,
    ]),
    ...pkg.valuations.map((v): [ObjectReference, string] => [
      referenceOf(v),
      `${objectName('valuation', v)} · ${classNames.get(v.stock_class_id) ?? v.stock_class_id} · ${v.id}`,
    ]),
  ]
  const counts = new Map<string, number>()
  for (const [, label] of options)
    counts.set(label, (counts.get(label) ?? 0) + 1)
  return new Map(
    options.map(([ref, label]) => [
      referenceKey(ref),
      {
        ref,
        label:
          counts.get(label) === 1 ? label : `${label} · ${referenceKey(ref)}`,
      },
    ]),
  )
}

const attachmentKey = (path: string, target: string) => `${path}\0${target}`

interface Row {
  file: File
  path: string
  include: boolean
  target: string | null
}

@Component({
  template: `
    <div tuiCardLarge="compact" appearance="floating">
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.folder-input" />
        <hgroup tuiTitle>
          <h2>Import a folder of documents</h2>
          <p tuiSubtitle>
            Review the suggested attachments before importing. Choose a target
            for any file with more than one match.
          </p>
        </hgroup>
      </header>
      @if (!rows().length) {
        <input
          #folder
          type="file"
          hidden
          multiple
          webkitdirectory
          (change)="pick(folder.files)"
        />
        <button tuiButton type="button" (click)="folder.click()">
          Choose a folder
        </button>
      } @else {
        <div class="filter">
          <label tuiLabel>
            Show files whose path contains
            <tui-textfield>
              <input
                tuiInput
                [disabled]="progress() !== null"
                [(ngModel)]="query"
              />
            </tui-textfield>
          </label>
          <button
            tuiButton
            appearance="secondary"
            size="s"
            type="button"
            [disabled]="progress() !== null"
            (click)="includeShown(true)"
          >
            Include shown
          </button>
          <button
            tuiButton
            appearance="secondary"
            size="s"
            type="button"
            [disabled]="progress() !== null"
            (click)="includeShown(false)"
          >
            Skip shown
          </button>
        </div>
        <table tuiTable class="g-table">
          <thead>
            <tr>
              <th tuiTh></th>
              <th tuiTh>File</th>
              <th tuiTh class="g-num">Size</th>
              <th tuiTh>Attach to</th>
            </tr>
          </thead>
          <tbody>
            @for (row of shown(); track row.path) {
              <tr>
                <td tuiTd>
                  <input
                    type="checkbox"
                    tuiCheckbox
                    [attr.aria-label]="'Include ' + row.path"
                    [disabled]="progress() !== null || row.target === null"
                    [ngModel]="row.include"
                    (ngModelChange)="update(row, { include: $event })"
                  />
                </td>
                <td tuiTd data-label="File">
                  {{ row.path }}
                  @if (row.target === null) {
                    <div class="note">Choose an attachment target</div>
                  } @else if (attached(row)) {
                    <div class="note">Already attached here</div>
                  }
                </td>
                <td tuiTd class="g-num" data-label="Size">
                  {{ size(row.file.size) }}
                </td>
                <td tuiTd data-label="Attach to">
                  <tui-textfield
                    tuiChevron
                    [stringify]="targetLabel"
                    [tuiTextfieldCleaner]="false"
                  >
                    <input
                      tuiComboBox
                      [attr.aria-label]="'Attach ' + row.path + ' to'"
                      [disabled]="progress() !== null"
                      [ngModel]="row.target"
                      (ngModelChange)="
                        $event && update(row, { target: $event })
                      "
                    />
                    <tui-data-list-wrapper
                      *tuiDropdown
                      [items]="targetKeys() | tuiFilterByInput"
                    />
                  </tui-textfield>
                </td>
              </tr>
            }
          </tbody>
        </table>
        @if (error(); as error) {
          <div tuiNotification appearance="negative">{{ error }}</div>
        }
        <footer>
          @if (progress() === null) {
            <a tuiButton appearance="flat" routerLink="/documents">Cancel</a>
          }
          <button
            tuiButton
            type="button"
            [disabled]="!included().length"
            [loading]="progress() !== null"
            (click)="import()"
          >
            Attach {{ included().length }} files
          </button>
          @if (progress() !== null) {
            <span>Uploaded {{ progress() }} of {{ included().length }}</span>
          }
        </footer>
      }
    </div>
  `,
  styles: `
    .filter {
      display: flex;
      gap: 0.5rem;
      align-items: end;

      label {
        flex: 1;
      }
    }

    footer {
      display: flex;
      gap: 1rem;
      align-items: center;
      margin-block-start: 1rem;
    }

    tui-textfield {
      min-inline-size: 16rem;
    }

    .note {
      color: var(--tui-text-secondary);
    }
  `,
  imports: [
    FormsModule,
    RouterLink,
    TuiButton,
    TuiButtonLoading,
    TuiCardLarge,
    TuiCheckbox,
    TuiChevron,
    TuiComboBox,
    TuiDataListWrapper,
    TuiFilterByInputPipe,
    TuiHeader,
    TuiIcon,
    TuiInput,
    TuiNotification,
    TuiTable,
    TuiTextfield,
    TuiTitle,
  ],
})
export default class ImportDocuments {
  private readonly capTable = inject(CapTableService)
  private readonly router = inject(Router)
  private readonly destroyRef = inject(DestroyRef)
  private readonly targets = computed(() => {
    const pkg = this.capTable.package()
    return pkg
      ? targets(pkg, this.capTable.classNames())
      : new Map<string, { ref: ObjectReference; label: string }>()
  })
  private readonly existing = computed(
    () =>
      new Set(
        (this.capTable.package()?.documents ?? []).flatMap(doc => {
          const path = doc.path && documentArchivePath(doc.path)
          return path
            ? (doc.related_objects ?? []).map(ref =>
                attachmentKey(path, referenceKey(ref)),
              )
            : []
        }),
      ),
  )

  protected readonly rows = signal<Row[]>([])
  protected readonly query = signal('')
  protected readonly error = signal('')
  protected readonly progress = signal<number | null>(null)
  protected readonly targetKeys = computed(() => [...this.targets().keys()])
  protected readonly targetLabel = (key: string) =>
    this.targets().get(key)?.label ?? key
  protected readonly attached = ({
    path,
    target,
  }: Pick<Row, 'path' | 'target'>) =>
    target !== null && this.existing().has(attachmentKey(path, target))
  protected readonly shown = computed(() => {
    const query = this.query().trim().toLowerCase()
    return this.rows().filter(row => row.path.toLowerCase().includes(query))
  })
  protected readonly included = computed(() =>
    this.rows().filter(row => row.include),
  )
  protected readonly size = (bytes: number) =>
    `${formatQuantity(String(Math.ceil(bytes / 1024)))} KB`

  protected pick(picked: FileList | null) {
    const pkg = this.capTable.package()
    if (!pkg || !picked) return
    this.rows.set(
      Array.from(picked, file => {
        const source = file.webkitRelativePath || file.name
        const path = source.split('/').slice(1).join('/') || file.name
        const match = matchDocument(pkg, source)
        const ref = match && targetReference(pkg, match)
        const row = { file, path, target: ref ? referenceKey(ref) : null }
        return {
          ...row,
          include: !!ref && !this.attached(row) && !/\.zip$/i.test(path),
        }
      }).sort((a, b) => a.path.localeCompare(b.path)),
    )
  }

  protected update(row: Row, change: Partial<Row>) {
    this.rows.update(rows =>
      rows.map(r => (r === row ? { ...r, ...change } : r)),
    )
  }

  protected includeShown(include: boolean) {
    const shown = new Set(this.shown())
    this.rows.update(rows =>
      rows.map(r =>
        shown.has(r) && r.target !== null ? { ...r, include } : r,
      ),
    )
  }

  protected async import() {
    if (this.progress() !== null) return
    const targets = this.targets()
    this.error.set('')
    this.progress.set(0)
    try {
      await this.capTable.attach(
        this.included().map(({ file, path, target }) => {
          const choice = target !== null && targets.get(target)
          if (!choice) throw new Error(`Choose a target for ${path}`)
          return { file, path, related: [choice.ref] }
        }),
        uploaded => this.progress.set(uploaded),
      )
      if (!this.destroyRef.destroyed) await this.router.navigate(['/documents'])
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.progress.set(null)
    }
  }
}
