import { computed, inject, Service, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { ActivatedRoute, Router } from '@angular/router'
import {
  parseDate,
  snapshot,
  type IsoDate,
  type Package,
} from '@start-equity/engine'
import { TuiDay } from '@taiga-ui/cdk'
import { map } from 'rxjs'
import { ApiService } from './api.service'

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

  private readonly loadError = signal<unknown>(undefined)

  /** Undefined while loading, null before anything is saved. */
  readonly package = signal<Package | null | undefined>(undefined)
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
    void this.router.navigate([], {
      queryParams: { asOf },
      queryParamsHandling: 'merge',
    })
  }

  async replace(pkg: Package, note: string): Promise<void> {
    await this.api.save(pkg, note)
    this.package.set(pkg)
  }

  private async load(): Promise<void> {
    try {
      this.package.set(await this.api.package())
    } catch (error) {
      this.loadError.set(error)
    }
  }
}
