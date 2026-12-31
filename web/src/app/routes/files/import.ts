import { Component, computed, DestroyRef, inject, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { Router, RouterLink } from '@angular/router'
import {
  documentArchivePath,
  fileMd5,
  isIssuance,
  matchDocument,
  MAX_DOCUMENT_BYTES,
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
import { ApiService } from '../../services/api.service'
import { CapTableService } from '../../services/cap-table.service'
import { folderFileMatcher } from './folder-match'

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

type Row = { file: File; path: string; include: boolean } & (
  | { kind: 'restore'; paths: readonly string[] }
  | { kind: 'attach'; target: string | null; listed: boolean }
)

interface FolderReview {
  basedOn: number
  rows: Row[]
}

@Component({
  template: `
    <div tuiCardLarge="compact" appearance="floating">
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.folder-input" />
        <hgroup tuiTitle>
          <h2>Import a folder of files</h2>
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
          (change)="pick(folder)"
        />
        <button
          tuiButton
          type="button"
          [loading]="reading()"
          (click)="folder.click()"
        >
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
                    [disabled]="progress() !== null || !importable(row)"
                    [ngModel]="row.include"
                    (ngModelChange)="setIncluded(row, $event)"
                  />
                </td>
                <td tuiTd data-label="File">
                  {{ row.path }}
                  @if (row.kind === 'restore') {
                    <div class="note">Restores {{ row.paths.join(', ') }}</div>
                  } @else if (row.listed) {
                    <div class="note">Already in the cap table</div>
                  } @else if (row.target === null) {
                    <div class="note">Choose an attachment target</div>
                  } @else if (attached(row.path, row.target)) {
                    <div class="note">Already attached here</div>
                  }
                </td>
                <td tuiTd class="g-num" data-label="Size">
                  {{ size(row.file.size) }}
                </td>
                <td tuiTd data-label="Attach to">
                  @if (row.kind === 'restore') {
                    Already listed
                  } @else {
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
                        (ngModelChange)="$event && setTarget(row, $event)"
                      />
                      <tui-data-list-wrapper
                        *tuiDropdown
                        [items]="targetKeys() | tuiFilterByInput"
                      />
                    </tui-textfield>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
        <footer>
          @if (progress() === null) {
            <a tuiButton appearance="flat" routerLink="/files">Cancel</a>
          }
          <button
            tuiButton
            type="button"
            [disabled]="!included().length"
            [loading]="progress() !== null"
            (click)="import()"
          >
            Import {{ included().length }} files
          </button>
          @if (progress() !== null) {
            <span>Uploaded {{ progress() }} of {{ included().length }}</span>
          }
        </footer>
      }
      @if (error(); as error) {
        <div tuiNotification appearance="negative">{{ error }}</div>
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
  private readonly api = inject(ApiService)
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

  private readonly review = signal<FolderReview | undefined>(undefined)

  protected readonly rows = computed(() => this.review()?.rows ?? [])
  protected readonly reading = signal(false)
  protected readonly query = signal('')
  protected readonly error = signal('')
  protected readonly progress = signal<number | null>(null)
  protected readonly targetKeys = computed(() => [...this.targets().keys()])
  protected readonly targetLabel = (key: string) =>
    this.targets().get(key)?.label ?? key
  protected readonly attached = (path: string, target: string | null) =>
    target !== null && this.existing().has(attachmentKey(path, target))
  protected readonly importable = (row: Row) =>
    row.kind === 'restore' || row.target !== null
  protected readonly shown = computed(() => {
    const query = this.query().trim().toLowerCase()
    return this.rows().filter(row => row.path.toLowerCase().includes(query))
  })
  protected readonly included = computed(() =>
    this.rows().filter(row => row.include),
  )
  protected readonly size = (bytes: number) =>
    `${formatQuantity(String(Math.ceil(bytes / 1024)))} KB`

  protected async pick(input: HTMLInputElement) {
    if (this.reading()) return
    const picked = Array.from(input.files ?? [])
    input.value = ''
    if (!picked.length) return
    this.error.set('')
    this.reading.set(true)
    try {
      const { package: pkg, seq } = this.capTable.loadedLedger()
      const matchFile = folderFileMatcher(
        pkg.documents,
        new Set(await this.api.missingDocuments(seq)),
      )
      const rows: Row[] = []
      for (const file of picked) {
        const source = file.webkitRelativePath || file.name
        const path = source.split('/').slice(1).join('/') || file.name
        const existing =
          file.size <= MAX_DOCUMENT_BYTES
            ? await matchFile(path, async () =>
                fileMd5(new Uint8Array(await file.arrayBuffer())),
              )
            : undefined
        if (existing?.kind === 'restore') {
          rows.push({ ...existing, file, path, include: true })
          continue
        }
        const match = matchDocument(pkg, source)
        const ref = match && targetReference(pkg, match)
        const target = ref ? referenceKey(ref) : null
        const listed = existing?.kind === 'listed'
        rows.push({
          kind: 'attach',
          file,
          path,
          target,
          listed,
          include:
            target !== null &&
            !listed &&
            !this.attached(path, target) &&
            !/\.zip$/i.test(path),
        })
      }
      this.review.set({
        basedOn: seq,
        rows: rows.sort((a, b) => a.path.localeCompare(b.path)),
      })
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.reading.set(false)
    }
  }

  protected setIncluded(row: Row, include: boolean) {
    this.updateRows(rows => rows.map(r => (r === row ? { ...r, include } : r)))
  }

  protected setTarget(row: Row, target: string) {
    this.updateRows(rows =>
      rows.map(r => (r === row && r.kind === 'attach' ? { ...r, target } : r)),
    )
  }

  protected includeShown(include: boolean) {
    const shown = new Set(this.shown())
    this.updateRows(rows =>
      rows.map(r =>
        shown.has(r) && this.importable(r) ? { ...r, include } : r,
      ),
    )
  }

  private updateRows(update: (rows: Row[]) => Row[]) {
    this.review.update(
      review => review && { ...review, rows: update(review.rows) },
    )
  }

  protected async import() {
    const review = this.review()
    if (!review || this.progress() !== null) return
    const targets = this.targets()
    this.error.set('')
    this.progress.set(0)
    try {
      const included = this.included()
      const added = included.flatMap(row => {
        if (row.kind === 'restore') return []
        const { file, path, target } = row
        const choice = target !== null && targets.get(target)
        if (!choice) throw new Error(`Choose a target for ${path}`)
        return [{ file, path, related: [choice.ref] }]
      })
      const restored = included.filter(row => row.kind === 'restore')
      for (const [i, { file }] of restored.entries()) {
        await this.api.uploadFile(file, review.basedOn)
        this.progress.set(i + 1)
      }
      if (added.length)
        await this.capTable.attach(added, review.basedOn, uploaded =>
          this.progress.set(restored.length + uploaded),
        )
      if (!this.destroyRef.destroyed) await this.router.navigate(['/files'])
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.progress.set(null)
    }
  }
}
