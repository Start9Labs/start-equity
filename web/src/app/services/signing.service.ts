import {
  computed,
  inject,
  linkedSignal,
  resource,
  Service,
} from '@angular/core'
import { ApiService, type AgreementEdit, type Signing } from './api.service'
import { CapTableService } from './cap-table.service'
import { SessionService } from './session.service'

/** The connected signing service, the agreements made from its templates, and what waits to be signed. */
@Service()
export class SigningService {
  private readonly api = inject(ApiService)
  private readonly capTable = inject(CapTableService)
  private readonly session = inject(SessionService)

  private readonly loaded = resource({
    params: () =>
      this.session.user()?.role === 'admin'
        ? { seq: this.capTable.packageSeq() }
        : undefined,
    loader: () => this.api.signing(),
  })
  /** Keeps the last answer while a newer one loads. */
  private readonly data = linkedSignal<
    Signing | undefined,
    Signing | undefined
  >({
    source: () => (this.loaded.hasValue() ? this.loaded.value() : undefined),
    computation: (next, previous) => next ?? previous?.value,
  })

  /** Undefined while loading, null when none is connected. */
  readonly service = computed(() => {
    const data = this.data()
    return data && (data.service ?? null)
  })
  readonly agreements = computed(() => this.data()?.agreements)
  readonly byId = computed(
    () => new Map(this.agreements()?.map(a => [a.id, a])),
  )
  readonly plans = computed(() =>
    this.loaded.hasValue() ? this.loaded.value().plans : undefined,
  )
  readonly documents = computed(() => this.data()?.documents ?? [])
  readonly error = computed(() => this.loaded.error()?.message ?? '')

  refresh(): void {
    this.loaded.reload()
  }

  async save(edit: AgreementEdit): Promise<void> {
    await this.api.saveAgreement(edit)
    this.refresh()
  }

  async remove(id: string, revision: number): Promise<void> {
    await this.api.deleteAgreement(id, revision)
    this.refresh()
  }

  async setPlanAgreement(
    planId: string,
    kind: 'stock' | 'equity_compensation',
    agreementId: string | null,
    basedOn: number,
  ): Promise<void> {
    await this.api.setPlanAgreement(planId, kind, agreementId, basedOn)
    this.refresh()
  }

  async send(securityId: string, agreementId: string | null): Promise<void> {
    await this.api.sendAgreement(
      securityId,
      agreementId,
      this.capTable.loadedLedger().seq,
    )
    this.refresh()
  }
}
