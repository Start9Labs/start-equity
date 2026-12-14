import { computed, inject, resource, Service, signal } from '@angular/core'
import type {
  ClosingInput,
  LaterClosingInput,
} from '@start-equity/engine/closing'
import { ApiService, type Round, type RoundEdit } from './api.service'
import { CapTableService } from './cap-table.service'

/** Saved pro formas of priced rounds, kept off the ledger. */
@Service()
export class RoundsService {
  private readonly api = inject(ApiService)
  private readonly capTable = inject(CapTableService)
  // A mutation invalidates any list read already in flight.
  private readonly savedChanges = signal(0)
  private readonly list = resource({
    params: () => {
      const basedOn = this.capTable.packageSeq()
      return basedOn == null
        ? undefined
        : { basedOn, savedChanges: this.savedChanges() }
    },
    loader: ({ params, abortSignal }) =>
      this.api.rounds(params.basedOn, abortSignal),
  })

  readonly rounds = computed(() =>
    this.list.hasValue() ? this.list.value() : undefined,
  )
  readonly error = this.list.error
  readonly loading = this.list.isLoading
  readonly byId = computed(
    () => new Map(this.rounds()?.map(round => [round.id, round])),
  )

  refresh(): void {
    this.list.reload()
  }

  /** Saves a new pro forma, or a revision of a saved one; returns its ID and revision. */
  async save(
    basedOn: number,
    edit: RoundEdit,
    saved?: Pick<Round, 'id' | 'revision'>,
  ): Promise<Pick<Round, 'id' | 'revision'>> {
    this.capTable.loadedLedger(basedOn)
    const round = saved
      ? {
          id: saved.id,
          ...(await this.api.saveRound(
            saved.id,
            edit,
            saved.revision,
            basedOn,
          )),
        }
      : await this.api.createRound(edit, basedOn)
    this.savedChanges.update(count => count + 1)
    return round
  }

  /** Records a pro forma's closing on the ledger it was checked against. */
  async close(
    round: Pick<Round, 'id' | 'revision'>,
    basedOn: number,
    closing: ClosingInput,
  ): Promise<void> {
    this.capTable.loadedLedger(basedOn)
    const { package: pkg, seq } = await this.api.closeRound(
      round.id,
      round.revision,
      basedOn,
      closing,
    )
    this.capTable.acceptPackage(pkg, seq)
    this.savedChanges.update(count => count + 1)
  }

  async addClosing(
    financingId: string,
    basedOn: number,
    closing: LaterClosingInput,
  ): Promise<void> {
    this.capTable.loadedLedger(basedOn)
    const { package: pkg, seq } = await this.api.addClosing(
      financingId,
      basedOn,
      closing,
    )
    this.capTable.acceptPackage(pkg, seq)
  }

  async remove(id: number, revision: number): Promise<void> {
    await this.api.deleteRound(id, revision)
    this.savedChanges.update(count => count + 1)
  }
}
