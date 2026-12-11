import { computed, inject, Service, signal } from '@angular/core'
import { ApiService, type Draft, type DraftEdit } from './api.service'
import { CapTableService } from './cap-table.service'

/** Editable issuances kept outside the ledger. */
@Service()
export class DraftsService {
  private readonly api = inject(ApiService)
  private readonly capTable = inject(CapTableService)

  /** Undefined while loading. */
  readonly drafts = signal<Draft[] | undefined>(undefined)
  readonly error = signal('')
  readonly byId = computed(
    () => new Map(this.drafts()?.map(draft => [draft.id, draft])),
  )

  async refresh(): Promise<void> {
    this.drafts.set(undefined)
    this.error.set('')
    try {
      this.drafts.set(await this.api.drafts())
    } catch (error) {
      this.error.set((error as Error).message)
    }
  }

  async save(edit: DraftEdit): Promise<void> {
    const basedOn = this.capTable.packageSeq()
    if (!basedOn) throw new Error('No cap table loaded')
    await this.api.saveDraft(edit, basedOn)
  }

  async remove(id: string, revision: number): Promise<void> {
    await this.api.deleteDraft(id, revision)
  }
}
