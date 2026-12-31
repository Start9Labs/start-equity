import {
  computed,
  DOCUMENT,
  inject,
  resource,
  Service,
  signal,
} from '@angular/core'
import { toObservable, toSignal } from '@angular/core/rxjs-interop'
import { ActivatedRoute, Router } from '@angular/router'
import {
  documentArchive,
  documentName,
  holdingView,
  isIssuance,
  isIsoDate,
  MAX_DOCUMENT_BYTES,
  NO_COMPANY,
  referenceKey,
  reverseRemoval,
  removeVestingSchedule,
  saveObject,
  securityViews,
  snapshot,
  targetReference,
  withTransactions,
  writeOcf,
  type Document,
  type DocumentTarget,
  type IsoDate,
  type ModificationReason,
  type ObjectKind,
  type ObjectReference,
  type Package,
  type SecurityIssuance,
  type TerminationInput,
  type Transaction,
} from '@start-equity/engine'
import type { ReportTab } from '@start-equity/engine/report'
import type {
  RepurchaseTerms,
  RepurchaseTermsSubject,
} from '@start-equity/engine/repurchase'
import type { OptionTerms } from '@start-equity/engine/option-terms'
import { filter, firstValueFrom, map } from 'rxjs'
import {
  ApiError,
  ApiService,
  type CapTable,
  type DraftEdit,
  type ExerciseApproval,
  type SigningTemplate,
} from './api.service'
import { newEntityId } from './entity-id'
import { SessionService } from './session.service'
import { zipFiles } from './zip'

/** The ledger's today: the server dates and validates by the UTC day. */
export const ledgerToday = (): IsoDate => new Date().toISOString().slice(0, 10)

type DocumentSummary = { id: string; name: string }

@Service()
export class CapTableService {
  private readonly api = inject(ApiService)
  private readonly router = inject(Router)
  private readonly document = inject(DOCUMENT)
  private readonly session = inject(SessionService)
  private readonly holder = computed(
    () => this.session.user()?.role === 'holder',
  )

  private readonly loadError = signal<unknown>(undefined)

  private readonly ledger = signal<CapTable | undefined>(undefined)

  /** Undefined while loading, null before anything is saved. */
  readonly package = computed(() => this.ledger()?.package)
  readonly packageSeq = computed(() => this.ledger()?.seq)
  readonly packageLineage = computed(() => this.ledger()?.lineage)
  readonly repurchaseTerms = computed(() => this.ledger()?.repurchaseTerms)
  readonly optionTerms = computed(() => this.ledger()?.optionTerms)
  readonly asOf = toSignal(
    inject(ActivatedRoute).queryParamMap.pipe(
      map(params => {
        const asOf = params.get('asOf')
        return isIsoDate(asOf) ? asOf : ledgerToday()
      }),
    ),
    { initialValue: ledgerToday() },
  )

  private readonly holderResource = resource({
    params: () => (this.holder() ? this.asOf() : undefined),
    loader: ({ params, abortSignal }) => this.api.myEquity(params, abortSignal),
  })
  private readonly holderLoading$ = toObservable(this.holderResource.isLoading)
  private readonly equity = computed(() =>
    this.holderResource.hasValue() ? this.holderResource.value() : undefined,
  )

  /** Holder keys are transaction IDs; package keys are typed OCF references. */
  private readonly documentIndex = computed(() => {
    const view = this.equity()
    const entries = view
      ? view.documents.map(doc => ({ doc, keys: doc.transactionIds }))
      : (this.package()?.documents ?? []).map(doc => ({
          doc: { id: String(doc.id), name: documentName(doc) },
          keys: (doc.related_objects ?? []).map(referenceKey),
        }))
    const index = new Map<string, DocumentSummary[]>()
    for (const { doc, keys } of entries) {
      for (const key of new Set(keys)) {
        const documents = index.get(key)
        if (documents) documents.push(doc)
        else index.set(key, [doc])
      }
    }
    return index
  })

  /** The stakeholder link in the same lineage as the displayed cap table. */
  readonly ownStakeholder = computed(() => {
    if (this.holder()) return this.equity()?.stakeholder.id ?? null
    const user = this.session.user()
    return user && user.stakeholderLineage === this.packageLineage()
      ? user.stakeholderId
      : null
  })

  /** Acceptance tasks appear only in today's view. */
  readonly awaitingAcceptance = computed(() => {
    const own = this.ownStakeholder()
    if (own === null || this.asOf() !== ledgerToday()) return []
    return [...(this.securities()?.values() ?? [])].filter(
      s => s.stakeholderId === own && s.awaitingAcceptance,
    )
  })

  readonly viewSeq = computed(() =>
    this.holder() ? this.equity()?.seq : this.packageSeq(),
  )

  private readonly amendmentRefresh = signal(0)
  private readonly amendments = resource({
    params: () => {
      const own = this.ownStakeholder()
      const seq = this.viewSeq()
      if (own === null || seq == null || this.asOf() !== ledgerToday())
        return undefined
      return {
        own,
        seq,
        navigation: this.router.lastSuccessfulNavigation()?.id,
        refresh: this.amendmentRefresh(),
      }
    },
    loader: ({ params, abortSignal }) =>
      this.api.myAmendments(params.seq, abortSignal),
  })
  readonly amendmentsError = this.amendments.error
  /** The account's own securities with an amendment to sign, in today's view. */
  readonly amendmentsToSign = computed(() => {
    if (!this.amendments.hasValue()) return []
    const securities = this.securities()
    return this.amendments.value().flatMap(id => securities?.get(id) ?? [])
  })

  private readonly state = computed(() => {
    const pkg = this.package()
    if (!pkg) return undefined
    try {
      return { snapshot: snapshot(pkg, this.asOf()) }
    } catch (error) {
      return { error }
    }
  })

  readonly snapshot = computed(() => this.state()?.snapshot)
  readonly error = computed(() =>
    this.holder()
      ? this.holderResource.error()
      : (this.loadError() ?? this.state()?.error),
  )
  readonly noEquity = computed(() =>
    this.holder() ? this.equity() === null : this.package() === null,
  )
  readonly issuerName = computed(() =>
    this.holder()
      ? this.equity()?.issuerName
      : this.package()?.issuer.legal_name,
  )
  readonly viewedHolder = computed(
    () => this.equity()?.stakeholder.name.legal_name,
  )
  readonly stakeholders = computed(() => {
    const holder = this.equity()?.stakeholder
    const visible = holder ? [holder] : this.package()?.stakeholders
    return new Map(visible?.map(s => [s.id, s]))
  })
  readonly securities = computed(() => {
    const equity = this.equity()
    if (equity) return new Map(equity.securities.map(s => [s.id, s]))
    const state = this.snapshot()
    const pkg = this.package()
    if (!state || !pkg) return undefined
    return new Map(securityViews(pkg, state).map(s => [s.id, s]))
  })

  readonly classNames = computed(
    () =>
      new Map(
        this.equity()?.stockClassNames ??
          this.package()?.stockClasses.map(c => [c.id, c.name] as const),
      ),
  )
  readonly planNames = computed(
    () =>
      new Map(
        this.equity()?.stockPlanNames ??
          this.package()?.stockPlans.map(p => [p.id, p.plan_name] as const),
      ),
  )
  readonly stockClasses = computed(
    () => new Map(this.package()?.stockClasses.map(c => [c.id, c])),
  )
  readonly stockPlans = computed(
    () => new Map(this.package()?.stockPlans.map(p => [p.id, p])),
  )

  constructor() {
    if (!this.holder()) void this.load()
  }

  /** The documents attached to a target that the signed-in user may open. */
  documents(target: DocumentTarget): readonly DocumentSummary[] {
    const view = this.equity()
    if (view) {
      switch (target.kind) {
        case 'transaction':
          return this.documentIndex().get(target.transactionId) ?? []
        case 'security':
          return view.documents.filter(doc =>
            doc.securityIds.includes(target.securityId),
          )
        case 'stakeholder':
          return target.stakeholderId === view.stakeholder.id
            ? view.documents.filter(doc => doc.attachedToStakeholder)
            : []
        case 'financing':
          return view.documents.filter(doc =>
            doc.financingIds.includes(target.financingId),
          )
        default:
          return []
      }
    }
    const pkg = this.package()
    const ref = pkg && targetReference(pkg, target)
    return ref ? (this.documentIndex().get(referenceKey(ref)) ?? []) : []
  }

  /** The visible attachment count. Undefined for an issuance. */
  transactionDocumentCount({
    id,
    objectType,
  }: {
    id: string
    objectType: ObjectReference['object_type']
  }): number | undefined {
    if (isIssuance({ object_type: objectType })) return undefined
    const key = this.equity()
      ? id
      : referenceKey({ object_type: objectType, object_id: id })
    return this.documentIndex().get(key)?.length ?? 0
  }

  holding(id: string) {
    const view = this.equity()
    if (view?.stakeholder.id === id) return view.holding
    const full = this.snapshot()?.holdings.get(id)
    return full && holdingView(full)
  }

  /** Signing tasks can change independently of the ledger. */
  refreshAmendments(): void {
    this.amendmentRefresh.update(revision => revision + 1)
  }

  setAsOf(asOf: IsoDate): void {
    void this.router.navigate([], { queryParams: { asOf }, scroll: 'manual' })
  }

  /** Appends transactions only to the version that supplied them. */
  async append(
    basedOn: number,
    transactions: Transaction[],
    note: string,
  ): Promise<void> {
    const ledger = this.loadedLedger(basedOn)
    const { seq } = await this.api.append(ledger.seq, transactions, note)
    this.observeAppend(ledger.package, seq, transactions)
  }

  /** Saves against the version that supplied the form's fields; null creates the company. */
  async saveObject(
    kind: ObjectKind,
    id: string,
    basedOn: number | null,
    values: Record<string, string>,
  ): Promise<void> {
    const base =
      basedOn === null ? NO_COMPANY : this.loadedLedger(basedOn).package
    const { seq } = await this.api.saveObject(kind, id, basedOn, values)
    if (seq <= (this.packageSeq() ?? 0)) return
    const next = saveObject(base, kind, id, values).package
    if (basedOn === null) this.acceptReplacement(next, seq)
    else this.acceptPackage(next, seq)
  }

  /** Reverses a removal only on the version where the admin opened it. */
  async reverse(
    basedOn: number,
    transactionId: string,
    reason: string,
  ): Promise<void> {
    const ledger = this.loadedLedger(basedOn)
    const { seq } = await this.api.reverse(ledger.seq, transactionId, reason)
    if (seq > (this.packageSeq() ?? 0))
      this.acceptPackage(
        reverseRemoval(ledger.package, transactionId).package,
        seq,
      )
  }

  /** Modifies an issued security in place; a 409 means someone else saved first. */
  async modify(
    id: string,
    basedOn: number,
    changes: Record<string, string>,
    reason: ModificationReason,
    effectiveDate: string | undefined,
    note: string,
    amendment?: SigningTemplate,
  ): Promise<void> {
    this.loadedLedger(basedOn)
    const { package: pkg, seq } = await this.api.modifySecurity(
      id,
      basedOn,
      changes,
      reason,
      effectiveDate,
      note,
      amendment,
    )
    if (seq > (this.packageSeq() ?? 0)) this.acceptPackage(pkg, seq)
  }

  /** Attaches files under their original names to one existing object. */
  async attachTo(target: DocumentTarget, files: File[]): Promise<void> {
    const { package: pkg, seq } = this.loadedLedger()
    const ref = targetReference(pkg, target)
    if (!ref) throw new Error('The object to attach files to no longer exists')
    await this.attach(
      files.map(file => ({ file, path: file.name, related: [ref] })),
      seq,
    )
  }

  /** Uploads and attaches files in one append to the observed package. */
  async attach(
    files: { file: File; path: string; related: ObjectReference[] }[],
    basedOn: number,
    progress?: (uploaded: number) => void,
  ): Promise<void> {
    const ledger = this.loadedLedger(basedOn)
    const oversized = files.find(({ file }) => file.size > MAX_DOCUMENT_BYTES)
    if (oversized) {
      throw new Error(
        `${oversized.path} exceeds the document upload limit (${MAX_DOCUMENT_BYTES / 1024 ** 2} MiB)`,
      )
    }
    const documents: Document[] = []
    for (const { file, path, related } of files) {
      const { md5 } = await this.api.uploadFile(file, ledger.seq)
      documents.push({
        id: newEntityId(),
        object_type: 'DOCUMENT',
        path,
        md5,
        related_objects: related,
      })
      progress?.(documents.length)
    }
    const { seq, documents: added } = await this.api.addDocuments(
      ledger.seq,
      documents,
    )
    if (seq > (this.packageSeq() ?? 0))
      this.acceptPackage(
        {
          ...ledger.package,
          documents: [...ledger.package.documents, ...added],
        },
        seq,
      )
  }

  async removeDocument(id: string, basedOn: number): Promise<void> {
    const ledger = this.loadedLedger(basedOn)
    const { seq } = await this.api.removeDocument(id, ledger.seq)
    if (seq > (this.packageSeq() ?? 0))
      this.acceptPackage(
        {
          ...ledger.package,
          documents: ledger.package.documents.filter(d => d.id !== id),
        },
        seq,
      )
  }

  async removeVestingSchedule(id: string, basedOn: number): Promise<void> {
    const ledger = this.loadedLedger(basedOn)
    const { seq } = await this.api.removeVestingSchedule(id, ledger.seq)
    if (seq > (this.packageSeq() ?? 0))
      this.acceptPackage(removeVestingSchedule(ledger.package, id).package, seq)
  }

  async issueDraft(
    edit: DraftEdit,
    approvedOn: string | null,
  ): Promise<SecurityIssuance> {
    const ledger = this.loadedLedger()
    const { seq, transactions } = await this.api.issueDraft(
      edit,
      ledger.seq,
      approvedOn,
    )
    this.observeAppend(ledger.package, seq, transactions)
    return transactions[0]
  }

  /** Transactions built from this package must append at its version. */
  loadedLedger(basedOn?: number) {
    const ledger = this.ledger()
    if (!ledger?.package || ledger.seq === null)
      throw new Error('No cap table loaded')
    if (basedOn !== undefined && ledger.seq !== basedOn)
      throw new Error('The cap table has changed. Reload and try again.')
    return { package: ledger.package, seq: ledger.seq }
  }

  private observeAppend(
    pkg: Package,
    seq: number,
    transactions: Transaction[],
  ): void {
    if (seq <= (this.packageSeq() ?? 0)) return
    this.acceptPackage(withTransactions(pkg, transactions), seq)
  }

  /** Accepts a security from the version the stakeholder reviewed. */
  async acceptMine(securityId: string, basedOn: number): Promise<void> {
    const ledger = this.holder() ? undefined : this.loadedLedger(basedOn)
    const { seq, transactions } = await this.api.acceptMine(securityId, basedOn)
    if (ledger) this.observeAppend(ledger.package, seq, transactions)
    else {
      this.holderResource.reload()
      // The replay can predate the reload.
      await firstValueFrom(
        this.holderLoading$.pipe(
          filter(loading => !loading && !this.holderResource.isLoading()),
        ),
      )
    }
  }

  /** Approves against the ledger version shown when review began. */
  async approveExercise(
    id: number,
    basedOn: number,
    approval: ExerciseApproval,
  ): Promise<void> {
    const ledger = this.loadedLedger(basedOn)
    const { seq, transactions } = await this.api.approveExercise(
      id,
      basedOn,
      approval,
    )
    this.observeAppend(ledger.package, seq, transactions)
  }

  /** Terminates a stakeholder at the version its dialog opened on. */
  async terminate(
    stakeholderId: string,
    basedOn: number,
    input: TerminationInput,
  ): Promise<void> {
    this.loadedLedger(basedOn)
    const { package: pkg, seq } = await this.api.terminate(
      stakeholderId,
      basedOn,
      input,
    )
    if (seq > (this.packageSeq() ?? 0)) this.acceptPackage(pkg, seq)
  }

  /** Reverses a termination at the version its dialog opened on. */
  async reverseTermination(
    stakeholderId: string,
    basedOn: number,
    transactionId: string,
    reason: string,
  ): Promise<void> {
    this.loadedLedger(basedOn)
    const { package: pkg, seq } = await this.api.reverseTermination(
      stakeholderId,
      basedOn,
      transactionId,
      reason,
    )
    if (seq > (this.packageSeq() ?? 0)) this.acceptPackage(pkg, seq)
  }

  async saveRepurchaseTerms(
    subject: RepurchaseTermsSubject,
    id: string,
    terms: RepurchaseTerms | null,
    basedOn: number,
  ): Promise<void> {
    const lineage = this.packageLineage()
    const repurchaseTerms = await this.api.setRepurchaseTerms(
      subject,
      id,
      terms,
      basedOn,
    )
    this.ledger.update(ledger =>
      ledger && ledger.lineage === lineage
        ? { ...ledger, repurchaseTerms }
        : ledger,
    )
  }

  async saveOptionTerms(
    planId: string,
    terms: OptionTerms | null,
    basedOn: number,
  ): Promise<void> {
    const lineage = this.packageLineage()
    const optionTerms = await this.api.setOptionTerms(planId, terms, basedOn)
    this.ledger.update(ledger =>
      ledger && ledger.lineage === lineage
        ? { ...ledger, optionTerms }
        : ledger,
    )
  }

  async applyOptionWindows(
    planId: string,
    basedOn: number,
    windowsKey: string,
  ): Promise<void> {
    const { package: pkg, seq } = await this.api.applyOptionWindows(
      planId,
      basedOn,
      windowsKey,
    )
    this.acceptPackage(pkg, seq)
  }

  /** Observes an append in the displayed lineage. */
  acceptPackage(pkg: Package, seq: number): void {
    const lineage = this.packageLineage()
    if (lineage != null) this.observePackage(pkg, seq, lineage)
  }

  acceptReplacement(pkg: Package, seq: number): void {
    this.observePackage(pkg, seq, seq)
  }

  private observePackage(pkg: Package, seq: number, lineage: number): void {
    if (seq <= (this.packageSeq() ?? 0)) return
    const previous = this.ledger()
    const same = previous && previous.lineage === lineage
    this.ledger.set({
      package: pkg,
      seq,
      lineage,
      repurchaseTerms: same
        ? previous.repurchaseTerms
        : { plans: {}, securities: {} },
      optionTerms: same ? previous.optionTerms : { plans: {} },
    })
    this.loadError.set(undefined)
  }

  private async load(): Promise<void> {
    try {
      const capTable = await this.api.capTable()
      if (!this.ledger()) this.ledger.set(capTable)
    } catch (error) {
      if (!this.ledger()) this.loadError.set(error)
    }
  }

  /** Downloads available companion files and returns the omitted archive paths. */
  async exportDocuments(): Promise<string[]> {
    const { package: pkg, seq } = this.loadedLedger()
    const archive = documentArchive(pkg.documents)
    const missing: string[] = []
    const files: Record<string, Uint8Array> = Object.create(null)
    for (const [path, doc] of archive) {
      try {
        files[path] = new Uint8Array(
          await this.api.documentFile(String(doc.id), seq),
        )
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 404) throw error
        missing.push(path)
      }
    }
    if (missing.length < archive.size) {
      this.save(
        await zipFiles(files),
        `${pkg.issuer.legal_name} documents ${ledgerToday()}.zip`,
      )
    }
    return missing
  }

  private save(
    data: Uint8Array<ArrayBuffer> | string,
    name: string,
    type = 'application/zip',
  ) {
    const link = this.document.createElement('a')
    link.href = URL.createObjectURL(new Blob([data], { type }))
    link.download = name
    link.click()
    URL.revokeObjectURL(link.href)
  }

  /** Downloads the report as of a date: one Excel workbook, or a CSV file per sheet. */
  async exportReport(
    asOf: IsoDate,
    tabs: readonly ReportTab[],
    format: 'xlsx' | 'csv',
  ): Promise<void> {
    const { package: pkg } = this.loadedLedger()
    const { capTableReport, reportCsv } =
      await import('@start-equity/engine/report')
    const sheets = capTableReport(pkg, asOf, tabs, ledgerToday())
    const base = `${pkg.issuer.legal_name} cap table ${asOf}`
    if (format === 'xlsx') {
      const { reportXlsx } = await import('./report-file')
      this.save(
        await reportXlsx(sheets),
        `${base}.xlsx`,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      )
    } else if (sheets.length === 1) {
      this.save(reportCsv(sheets[0]!), `${base}.csv`, 'text/csv')
    } else {
      this.save(
        await zipFiles(
          Object.fromEntries(sheets.map(s => [`${s.name}.csv`, reportCsv(s)])),
        ),
        `${base}.zip`,
      )
    }
  }

  /** Downloads the whole ledger as an OCF package, dated today. */
  async exportOcf(): Promise<void> {
    const pkg = this.package()
    if (!pkg) return
    const asOf = ledgerToday()
    const zip = await zipFiles(
      writeOcf(pkg, { asOf, generatedAt: new Date().toISOString() }),
    )
    this.save(zip, `${pkg.issuer.legal_name} OCF ${asOf}.zip`)
  }
}
