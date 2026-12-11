import { computed, inject, Service, signal } from '@angular/core'
import { ApiService, type User } from './api.service'
import { CapTableService } from './cap-table.service'

/** The accounts an admin manages; loaded on first use. */
@Service()
export class UsersService {
  private readonly api = inject(ApiService)
  private readonly capTable = inject(CapTableService)
  private loading?: Promise<void>

  /** Undefined while loading. */
  readonly users = signal<User[] | undefined>(undefined)
  readonly error = signal('')
  readonly byStakeholder = computed(() => {
    const seq = this.capTable.packageSeq()
    return new Map(
      this.users()?.flatMap(user =>
        user.stakeholderId !== null && user.holderPackageSeq === seq
          ? [[user.stakeholderId, user] as const]
          : [],
      ),
    )
  })

  load(): Promise<void> {
    if (this.users()) return Promise.resolve()
    return (this.loading ??= this.refresh().finally(() => {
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
