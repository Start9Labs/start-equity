import { computed, inject, Service, signal } from '@angular/core'
import { ApiService, type User } from './api.service'

/** The accounts an admin manages; loaded on first use. */
@Service()
export class UsersService {
  private readonly api = inject(ApiService)
  private loading?: Promise<void>

  /** Undefined while loading. */
  readonly users = signal<User[] | undefined>(undefined)
  readonly error = signal('')
  readonly byStakeholder = computed(
    () =>
      new Map(
        this.users()?.flatMap(user =>
          user.stakeholderId !== null && user.current
            ? [[user.stakeholderId, user] as const]
            : [],
        ),
      ),
  )

  load(): Promise<void> {
    if (this.loading) return this.loading
    this.users.set(undefined)
    return (this.loading = this.refresh().finally(() => {
      this.loading = undefined
    }))
  }

  async refresh(): Promise<void> {
    try {
      this.users.set(await this.api.users())
      this.error.set('')
    } catch (error) {
      this.error.set((error as Error).message)
    }
  }

  async setRole(id: number, role: 'admin' | 'viewer'): Promise<void> {
    this.users.set(await this.api.setRole(id, role))
  }

  async remove(id: number): Promise<void> {
    this.users.set(await this.api.removeUser(id))
  }
}
