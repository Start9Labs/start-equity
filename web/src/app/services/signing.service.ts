import {
  computed,
  inject,
  linkedSignal,
  resource,
  Service,
} from '@angular/core'
import { ApiService, type Signing, type SigningTemplate } from './api.service'
import { CapTableService } from './cap-table.service'
import { SessionService } from './session.service'

/** The connected signing service, each plan's default templates, and what waits to be signed. */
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
  readonly host = computed(() => this.data()?.host)
  readonly open = computed(() => this.data()?.open ?? [])
  readonly stuck = computed(() => this.data()?.stuck ?? false)
  readonly plans = computed(() =>
    this.loaded.hasValue() ? this.loaded.value().plans : undefined,
  )
  readonly documents = computed(() => this.data()?.documents ?? [])
  readonly error = computed(() => this.loaded.error()?.message ?? '')

  refresh(): void {
    this.loaded.reload()
    this.capTable.refreshAmendments()
  }

  /** The service's templates as they are now, for as long as the caller lives. */
  templates() {
    return resource({
      params: () => this.service()?.id,
      loader: () => this.api.signingTemplates(),
    })
  }

  /** Null confirms that the security has no signed terms. */
  signedTerms(params: () => { id: string; basedOn: number } | undefined) {
    return resource({
      params,
      loader: ({ params: { id, basedOn }, abortSignal }) =>
        this.api.signedTerms(id, basedOn, abortSignal),
    })
  }

  async setPlanAgreement(
    planId: string,
    kind: 'stock' | 'equity_compensation',
    template: SigningTemplate | null,
    basedOn: number,
  ): Promise<void> {
    await this.api.setPlanAgreement(planId, kind, template, basedOn)
    this.refresh()
  }

  async send(
    securityId: string,
    template: SigningTemplate | null,
  ): Promise<void> {
    await this.api.sendAgreement(
      securityId,
      template,
      this.capTable.loadedLedger().seq,
    )
    this.refresh()
  }
}
