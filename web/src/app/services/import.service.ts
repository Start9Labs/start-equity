import { inject, Service, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import type { Package } from '@start-equity/engine'
import { debounceTime, Subject } from 'rxjs'
import type { ImportDraft } from '../routes/import/draft'
import { ApiError, ApiService, type ImportState } from './api.service'
import { CapTableService } from './cap-table.service'

const START: ImportDraft = { step: 0, files: {}, corrections: [] }
const isConflict = (error: unknown) =>
  error instanceof ApiError && error.status === 409

/** The import in progress, saved to the server shortly after each change. */
@Service()
export class ImportService {
  private readonly api = inject(ApiService)
  private readonly capTable = inject(CapTableService)
  private readonly changes = new Subject<ImportDraft>()
  private readonly current = signal<ImportDraft | null | undefined>(undefined)
  private persisted: ImportDraft | null | undefined
  private revision = 0
  private queue = Promise.resolve()

  /** Undefined until loaded, null with no import in progress. */
  readonly draft = this.current.asReadonly()
  readonly saved = signal<'saved' | 'saving' | 'failed' | 'conflict'>('saved')
  readonly ending = signal(false)

  private readonly autosave = this.changes
    .pipe(debounceTime(500), takeUntilDestroyed())
    .subscribe(draft => {
      void this.write(async () => {
        if (
          draft !== this.draft() ||
          this.ending() ||
          this.saved() === 'conflict'
        )
          return
        try {
          this.accept(await this.api.saveImport(draft, this.revision), draft)
        } catch (error) {
          if (isConflict(error)) this.saved.set('conflict')
          else if (draft === this.draft()) this.saved.set('failed')
        }
      })
    })

  load(): Promise<void> {
    return this.write(async () => {
      if (this.draft() !== this.persisted) return
      const { draft, ...state } = await this.api.importDraft()
      this.current.set(draft)
      this.accept(state, draft)
    })
  }

  update(change: Partial<ImportDraft>): void {
    if (this.draft() === undefined || this.ending()) return
    const draft = { ...(this.draft() ?? START), ...change }
    this.current.set(draft)
    if (this.saved() !== 'conflict') {
      this.saved.set('saving')
      this.changes.next(draft)
    }
  }

  discard(): Promise<boolean> {
    return this.end(revision => this.api.discardImport(revision))
  }

  finish(pkg: Package, note: string): Promise<boolean> {
    return this.end(async revision => {
      const state = await this.api.finishImport(pkg, note, revision)
      this.capTable.acceptReplacement(pkg, state.seq)
      return state
    })
  }

  private async end(
    op: (revision: number) => Promise<ImportState>,
  ): Promise<boolean> {
    const draft = this.draft()
    if (!draft || this.ending() || this.saved() === 'conflict') return false
    this.ending.set(true)
    try {
      await this.write(async () => {
        const state = await op(this.revision)
        this.current.set(null)
        this.accept(state, null)
      })
      return true
    } catch (error) {
      if (isConflict(error)) this.saved.set('conflict')
      else if (draft !== this.persisted && this.saved() !== 'conflict')
        this.changes.next(draft)
      throw error
    } finally {
      this.ending.set(false)
    }
  }

  private accept(state: ImportState, draft: ImportDraft | null): void {
    this.revision = state.importRevision
    this.persisted = draft
    this.capTable.observeImport(state)
    if (draft === this.draft()) this.saved.set('saved')
  }

  private write<T>(op: () => Promise<T>): Promise<T> {
    const result = this.queue.then(op)
    this.queue = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }
}
