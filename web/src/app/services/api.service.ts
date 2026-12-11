import { Service } from '@angular/core'
import type { HolderEquity, IsoDate, Package } from '@start-equity/engine'
import type { ImportDraft } from '../routes/import/draft'

export type Role = 'admin' | 'viewer' | 'holder'

export interface SessionUser {
  username: string
  role: Role
  /** The stakeholder a holder is. */
  stakeholderId: string | null
}

export interface User extends SessionUser {
  id: number
  holderPackageSeq: number | null
  createdAt: string
  /** Waiting to set a password. */
  invited: boolean
  invitationExpiresAt: string | null
}

export type InvitationRequest = { email: string } & (
  | { role: 'holder'; stakeholderId: string; packageSeq: number }
  | { role: 'admin' | 'viewer' }
)

export interface Invitation {
  inviteUrl: string
  expiresAt: string
  emailed: boolean
  emailError: string | null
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
  seq: number | null
}

export interface SavedPackage extends ImportState {
  seq: number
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
  abstract myEquity(
    asOf: IsoDate,
    signal: AbortSignal,
  ): Promise<HolderEquity | null>
  /** Saves the package and ends the import at the observed revision. */
  abstract finishImport(
    pkg: Package,
    note: string,
    importRevision: number,
  ): Promise<SavedPackage>
  /** Saves the package as the cap table's next version, outside any import. */
  abstract savePackage(pkg: Package, note: string): Promise<SavedPackage>
  abstract importDraft(): Promise<SavedDraft>
  abstract saveImport(
    draft: ImportDraft,
    importRevision: number,
  ): Promise<ImportState>
  abstract discardImport(importRevision: number): Promise<ImportState>
  abstract users(): Promise<User[]>
  /** Invites a holder against the cap table version the admin selected from. */
  abstract invite(request: InvitationRequest): Promise<Invitation>
  /** Replaces the invitation of a user who has not set a password. */
  abstract reinvite(id: number): Promise<Invitation>
  abstract setRole(id: number, role: 'admin' | 'viewer'): Promise<User[]>
  abstract removeUser(id: number): Promise<User[]>
  /** The email an unexpired invitation is for. */
  abstract invitation(token: string): Promise<{ username: string }>
  abstract acceptInvitation(
    token: string,
    password: string,
  ): Promise<SessionUser>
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

  myEquity(asOf: IsoDate, signal: AbortSignal): Promise<HolderEquity | null> {
    return this.call(
      'GET',
      `/_api/my-equity?${new URLSearchParams({ asOf })}`,
      undefined,
      signal,
    )
  }

  finishImport(
    pkg: Package,
    note: string,
    importRevision: number,
  ): Promise<SavedPackage> {
    return this.call('PUT', '/_api/package', {
      package: pkg,
      note,
      importRevision,
    })
  }

  savePackage(pkg: Package, note: string): Promise<SavedPackage> {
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

  users(): Promise<User[]> {
    return this.call('GET', '/_api/users')
  }

  invite(request: InvitationRequest): Promise<Invitation> {
    return this.call('POST', '/_api/users', request)
  }

  reinvite(id: number): Promise<Invitation> {
    return this.call('POST', `/_api/users/${id}/invitation`)
  }

  setRole(id: number, role: 'admin' | 'viewer'): Promise<User[]> {
    return this.call('PATCH', `/_api/users/${id}`, { role })
  }

  removeUser(id: number): Promise<User[]> {
    return this.call('DELETE', `/_api/users/${id}`)
  }

  invitation(token: string): Promise<{ username: string }> {
    return this.call('GET', `/_api/invitations/${encodeURIComponent(token)}`)
  }

  acceptInvitation(token: string, password: string): Promise<SessionUser> {
    return this.call('POST', `/_api/invitations/${encodeURIComponent(token)}`, {
      password,
    })
  }

  private async call<T>(
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const res = await fetch(path, {
      method,
      signal,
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
