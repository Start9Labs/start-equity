import { computed, inject, Service, signal } from '@angular/core'
import {
  ApiService,
  type BoardConsent,
  type BoardRequest,
  type Draft,
  type DraftEdit,
} from './api.service'
import { CapTableService } from './cap-table.service'

/** Editable issuances kept outside the ledger. */
@Service()
export class DraftsService {
  private readonly api = inject(ApiService)
  private readonly capTable = inject(CapTableService)

  /** Undefined while loading. */
  readonly drafts = signal<Draft[] | undefined>(undefined)
  /** The board consents still open or refused. */
  readonly consents = signal<BoardConsent[]>([])
  readonly error = signal('')
  readonly byId = computed(
    () => new Map(this.drafts()?.map(draft => [draft.id, draft])),
  )

  async refresh(): Promise<void> {
    this.drafts.set(undefined)
    this.error.set('')
    try {
      const [drafts, consents] = await Promise.all([
        this.api.drafts(),
        this.api.boardConsents(),
      ])
      this.consents.set(consents)
      this.drafts.set(drafts)
    } catch (error) {
      this.error.set((error as Error).message)
    }
  }

  async save(edit: DraftEdit, endConsent?: number): Promise<void> {
    const basedOn = this.capTable.packageSeq()
    if (!basedOn) throw new Error('No cap table loaded')
    await this.api.saveDraft(edit, basedOn, endConsent)
  }

  async remove(
    id: string,
    revision: number,
    endConsent?: number,
  ): Promise<void> {
    await this.api.deleteDraft(id, revision, endConsent)
  }

  async requestApproval(
    drafts: readonly Draft[],
    request: BoardRequest,
  ): Promise<void> {
    const saved = await this.api.requestApproval(
      drafts,
      request,
      this.capTable.loadedLedger().seq,
    )
    if (saved) this.capTable.acceptPackage(saved.package, saved.seq)
    await this.refresh()
  }

  async stopConsent(id: number): Promise<void> {
    await this.api.stopConsent(id)
    await this.refresh()
  }
}
