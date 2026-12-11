import { Service } from '@angular/core'
import type { Package } from '@start-equity/engine'
import type { ImportDraft } from '../routes/import/draft'

export type Role = 'admin' | 'viewer'

export interface SessionUser {
  username: string
  role: Role
}

/** Who started the import in progress, and when it last changed. */
export interface ImportStatus {
  startedBy: string | null
  startedAt: string
  updatedBy: string | null
  updatedAt: string
}

export interface ImportState {
  /** The revision of the last observed draft, including when it is empty. */
  importRevision: number
  importing: ImportStatus | null
}

export interface SavedDraft extends ImportState {
  draft: ImportDraft | null
}

export interface CapTable extends ImportState {
  /** Null before the first save. */
  package: Package | null
}

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export abstract class ApiService {
  /** The signed-in user, or null without a session. */
  abstract session(): Promise<SessionUser | null>
  abstract signIn(username: string, password: string): Promise<SessionUser>
  abstract signOut(): Promise<void>
  abstract capTable(): Promise<CapTable>
  /** Saves the package and ends the import at the observed revision. */
  abstract finishImport(
    pkg: Package,
    note: string,
    importRevision: number,
  ): Promise<ImportState>
  /** Saves the package as the cap table's next version, outside any import. */
  abstract savePackage(pkg: Package, note: string): Promise<ImportState>
  abstract importDraft(): Promise<SavedDraft>
  abstract saveImport(
    draft: ImportDraft,
    importRevision: number,
  ): Promise<ImportState>
  abstract discardImport(importRevision: number): Promise<ImportState>
}

@Service()
export class LiveApiService implements ApiService {
  async session(): Promise<SessionUser | null> {
    try {
      return await this.call<SessionUser>('GET', '/_api/session')
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return null
      throw error
    }
  }

  signIn(username: string, password: string): Promise<SessionUser> {
    return this.call('POST', '/_api/session', { username, password })
  }

  signOut(): Promise<void> {
    return this.call('DELETE', '/_api/session')
  }

  capTable(): Promise<CapTable> {
    return this.call('GET', '/_api/package')
  }

  finishImport(
    pkg: Package,
    note: string,
    importRevision: number,
  ): Promise<ImportState> {
    return this.call('PUT', '/_api/package', {
      package: pkg,
      note,
      importRevision,
    })
  }

  savePackage(pkg: Package, note: string): Promise<ImportState> {
    return this.call('PUT', '/_api/package', { package: pkg, note })
  }

  importDraft(): Promise<SavedDraft> {
    return this.call('GET', '/_api/import')
  }

  saveImport(draft: ImportDraft, importRevision: number): Promise<ImportState> {
    return this.call('PUT', '/_api/import', { draft, importRevision })
  }

  discardImport(importRevision: number): Promise<ImportState> {
    return this.call('DELETE', '/_api/import', { importRevision })
  }

  private async call<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const res = await fetch(path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!res.ok) {
      const reply = await res.json().catch(() => ({}))
      throw new ApiError(res.status, reply.error ?? res.statusText)
    }
    return (res.status === 204 ? undefined : await res.json()) as T
  }
}
