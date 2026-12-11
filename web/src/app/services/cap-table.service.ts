import { computed, DOCUMENT, inject, Service, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { ActivatedRoute, Router } from '@angular/router'
import {
  parseDate,
  snapshot,
  writeOcf,
  type IsoDate,
  type Package,
} from '@start-equity/engine'
import { TuiDay } from '@taiga-ui/cdk'
import { map } from 'rxjs'
import { ApiService, type ImportState } from './api.service'
import { zipOcf } from './ocf-zip'

const isDate = (value: string | null): value is IsoDate => {
  if (!value) return false
  try {
    parseDate(value)
    return true
  } catch {
    return false
  }
}

@Service()
export class CapTableService {
  private readonly api = inject(ApiService)
  private readonly router = inject(Router)
  private readonly document = inject(DOCUMENT)

  private readonly loadError = signal<unknown>(undefined)
  private readonly importState = signal<ImportState | undefined>(undefined)

  /** Undefined while loading, null before anything is saved. */
  readonly package = signal<Package | null | undefined>(undefined)
  readonly importing = computed(() => this.importState()?.importing ?? null)
  readonly asOf = toSignal(
    inject(ActivatedRoute).queryParamMap.pipe(
      map(params => {
        const asOf = params.get('asOf')
        return isDate(asOf) ? asOf : TuiDay.currentLocal().toJSON()
      }),
    ),
    { initialValue: TuiDay.currentLocal().toJSON() },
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
  readonly error = computed(() => this.loadError() ?? this.state()?.error)
  readonly stakeholders = computed(
    () => new Map(this.package()?.stakeholders.map(s => [s.id, s])),
  )
  readonly stockClasses = computed(
    () => new Map(this.package()?.stockClasses.map(c => [c.id, c])),
  )
  readonly stockPlans = computed(
    () => new Map(this.package()?.stockPlans.map(p => [p.id, p])),
  )

  constructor() {
    void this.load()
  }

  setAsOf(asOf: IsoDate): void {
    void this.router.navigate([], { queryParams: { asOf } })
  }

  observeImport({ importRevision, importing }: ImportState): void {
    if (importRevision >= (this.importState()?.importRevision ?? 0))
      this.importState.set({ importRevision, importing })
  }

  acceptPackage(pkg: Package): void {
    this.package.set(pkg)
    this.loadError.set(undefined)
  }

  private async load(): Promise<void> {
    try {
      const { package: pkg, ...state } = await this.api.capTable()
      if (this.package() === undefined) this.package.set(pkg)
      this.observeImport(state)
    } catch (error) {
      if (this.package() === undefined) this.loadError.set(error)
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
