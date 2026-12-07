import { Service } from '@angular/core'
import type { Package } from '@start-equity/engine'

export type Role = 'admin' | 'viewer'

export interface SessionUser {
  username: string
  role: Role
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
  /** The saved cap table, or null before the first save. */
  abstract package(): Promise<Package | null>
  abstract save(pkg: Package, note: string): Promise<void>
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

  async package(): Promise<Package | null> {
    return (
      await this.call<{ package: Package | null }>('GET', '/_api/package')
    ).package
  }

  async save(pkg: Package, note: string): Promise<void> {
    await this.call('PUT', '/_api/package', { package: pkg, note })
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
