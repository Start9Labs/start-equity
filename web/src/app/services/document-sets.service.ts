import {
  computed,
  DOCUMENT,
  inject,
  linkedSignal,
  resource,
  Service,
} from '@angular/core'
import type { SecurityKind } from '@start-equity/engine'
import {
  ApiService,
  type DocumentSetEdit,
  type DocumentSets,
} from './api.service'
import { CapTableService } from './cap-table.service'
import { SessionService } from './session.service'

/** The templates admins issue with, each plan's defaults, and what each security's documents were made from. */
@Service()
export class DocumentSetsService {
  private readonly api = inject(ApiService)
  private readonly capTable = inject(CapTableService)
  private readonly session = inject(SessionService)
  private readonly document = inject(DOCUMENT)

  private readonly loaded = resource({
    params: () =>
      this.session.user()?.role === 'admin'
        ? { seq: this.capTable.packageSeq() }
        : undefined,
    loader: () => this.api.documentSets(),
  })
  /** Keeps the last answer while a newer one loads. */
  private readonly data = linkedSignal<
    DocumentSets | undefined,
    DocumentSets | undefined
  >({
    source: () => (this.loaded.hasValue() ? this.loaded.value() : undefined),
    computation: (next, previous) => next ?? previous?.value,
  })

  private readonly observed = computed(() => {
    const data = this.data()
    return this.session.user()?.role === 'admin' &&
      data?.basedOn === this.capTable.packageSeq()
      ? data
      : undefined
  })

  /** Undefined while loading. */
  readonly sets = computed(() =>
    this.session.user()?.role === 'admin' ? this.data()?.sets : undefined,
  )
  readonly byId = computed(
    () => new Map(this.sets()?.map(set => [set.id, set])),
  )
  readonly plans = computed(() => this.observed()?.plans)
  readonly generated = computed(() => this.observed()?.generated)
  readonly error = computed(() => this.loaded.error()?.message ?? '')

  async save(edit: DocumentSetEdit): Promise<void> {
    await this.api.saveDocumentSet(edit)
    this.loaded.reload()
  }

  async remove(id: string, revision: number): Promise<void> {
    await this.api.deleteDocumentSet(id, revision)
    this.loaded.reload()
  }

  async setPlanDefault(
    planId: string,
    kind: 'stock' | 'equity_compensation',
    setId: string | null,
    basedOn: number,
  ): Promise<void> {
    await this.api.setPlanDocumentSet(planId, kind, setId, basedOn)
    this.loaded.reload()
  }

  /** Makes a security's documents, replacing the ones made before. */
  async generate(
    securityId: string,
    setId: string,
    customFields: Record<string, string>,
    basedOn: number,
  ): Promise<void> {
    const { package: pkg, seq } = await this.api.generateDocuments(
      securityId,
      setId,
      customFields,
      basedOn,
    )
    this.capTable.acceptPackage(pkg, seq)
  }

  /** Downloads a template filled with sample values. */
  async preview(
    kind: SecurityKind,
    file: { name: string; md5: string },
  ): Promise<void> {
    const link = this.document.createElement('a')
    link.href = URL.createObjectURL(await this.api.previewTemplate(kind, file))
    link.download = `${file.name.replace(/\.\w+$/, '')} preview.pdf`
    link.click()
    URL.revokeObjectURL(link.href)
  }
}
