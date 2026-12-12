import {
  computed,
  DOCUMENT,
  inject,
  resource,
  Service,
  signal,
} from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { ActivatedRoute, Router } from '@angular/router'
import {
  holdingView,
  isIsoDate,
  modifyIssuance,
  securityView,
  snapshot,
  writeOcf,
  type IsoDate,
  type ModificationReason,
  type Package,
  type SecurityIssuance,
  type Transaction,
} from '@start-equity/engine'
import { TuiDay } from '@taiga-ui/cdk'
import { map } from 'rxjs'
import {
  ApiService,
  type CapTable,
  type DraftEdit,
  type ImportState,
} from './api.service'
import { zipOcf } from './ocf-zip'
import { SessionService } from './session.service'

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
  private readonly importState = signal<ImportState | undefined>(undefined)

  private readonly ledger = signal<
    Pick<CapTable, 'package' | 'seq'> | undefined
  >(undefined)

  /** Undefined while loading, null before anything is saved. */
  readonly package = computed(() => this.ledger()?.package)
  readonly packageSeq = computed(() => this.ledger()?.seq)
  readonly importing = computed(() => this.importState()?.importing ?? null)
  readonly asOf = toSignal(
    inject(ActivatedRoute).queryParamMap.pipe(
      map(params => {
        const asOf = params.get('asOf')
        return isIsoDate(asOf) ? asOf : TuiDay.currentLocal().toJSON()
      }),
    ),
    { initialValue: TuiDay.currentLocal().toJSON() },
  )

  private readonly holderResource = resource({
    params: () => (this.holder() ? this.asOf() : undefined),
    loader: ({ params, abortSignal }) => this.api.myEquity(params, abortSignal),
  })
  private readonly equity = computed(() =>
    this.holderResource.hasValue() ? this.holderResource.value() : undefined,
  )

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
  readonly stakeholders = computed(() => {
    const holder = this.equity()?.stakeholder
    const visible = holder ? [holder] : this.package()?.stakeholders
    return new Map(visible?.map(s => [s.id, s]))
  })
  readonly securities = computed(() => {
    const full = this.snapshot()?.securities
    const visible =
      this.equity()?.securities ??
      (full && [...full.values()].map(s => securityView(s, full)))
    return visible && new Map(visible.map(s => [s.id, s]))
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

  holding(id: string) {
    const view = this.equity()
    if (view?.stakeholder.id === id) return view.holding
    const full = this.snapshot()?.holdings.get(id)
    return full && holdingView(full)
  }

  setAsOf(asOf: IsoDate): void {
    void this.router.navigate([], { queryParams: { asOf } })
  }

  observeImport({ importRevision, importing }: ImportState): void {
    if (importRevision >= (this.importState()?.importRevision ?? 0))
      this.importState.set({ importRevision, importing })
  }

  /** Saves transactions after the version on screen; a 409 means someone else saved first. */
  async append(transactions: Transaction[], note: string): Promise<void> {
    const ledger = this.loadedLedger()
    const { seq } = await this.api.append(ledger.seq, transactions, note)
    this.observeAppend(ledger.package, seq, transactions)
  }

  /** Modifies an issued security in place; a 409 means someone else saved first. */
  async modify(
    id: string,
    basedOn: number,
    changes: Record<string, string>,
    reason: ModificationReason,
    note: string,
  ): Promise<void> {
    const ledger = this.loadedLedger()
    if (ledger.seq !== basedOn)
      throw new Error('The cap table has changed. Reload and try again.')
    const { seq } = await this.api.modifySecurity(
      id,
      basedOn,
      changes,
      reason,
      note,
    )
    if (seq > (this.packageSeq() ?? 0))
      this.acceptPackage(
        modifyIssuance(ledger.package, id, changes).package,
        seq,
      )
  }

  async issueDraft(edit: DraftEdit): Promise<SecurityIssuance> {
    const ledger = this.loadedLedger()
    const { seq, issuance } = await this.api.issueDraft(edit, ledger.seq)
    this.observeAppend(ledger.package, seq, [issuance])
    return issuance
  }

  private loadedLedger() {
    const ledger = this.ledger()
    if (!ledger?.package || ledger.seq === null)
      throw new Error('No cap table loaded')
    return { package: ledger.package, seq: ledger.seq }
  }

  private observeAppend(
    pkg: Package,
    seq: number,
    transactions: Transaction[],
  ): void {
    if (seq <= (this.packageSeq() ?? 0)) return
    this.acceptPackage(
      { ...pkg, transactions: [...pkg.transactions, ...transactions] },
      seq,
    )
  }

  /** The signed-in holder accepts one of their securities. */
  async acceptMine(securityId: string): Promise<void> {
    await this.api.acceptMine(securityId)
    this.holderResource.reload()
  }

  acceptPackage(pkg: Package, seq: number): void {
    this.ledger.set({ package: pkg, seq })
    this.loadError.set(undefined)
  }

  private async load(): Promise<void> {
    try {
      const { package: pkg, seq, ...state } = await this.api.capTable()
      if (!this.ledger()) this.ledger.set({ package: pkg, seq })
      this.observeImport(state)
    } catch (error) {
      if (!this.ledger()) this.loadError.set(error)
    }
  }

  /** Downloads the whole ledger as an OCF package, dated today. */
  async exportOcf(): Promise<void> {
    const pkg = this.package()
    if (!pkg) return
    const asOf = TuiDay.currentLocal().toJSON()
    const zip = await zipOcf(
      writeOcf(pkg, { asOf, generatedAt: new Date().toISOString() }),
    )
    const link = this.document.createElement('a')
    link.href = URL.createObjectURL(
      new Blob([zip], { type: 'application/zip' }),
    )
    link.download = `${pkg.issuer.legal_name} OCF ${asOf}.zip`
    link.click()
    URL.revokeObjectURL(link.href)
  }
}
