import { computed, inject, Service, signal } from '@angular/core'
import { ApiService, type Role, type User } from './api.service'
import { CapTableService } from './cap-table.service'
import { SessionService } from './session.service'

/** The accounts an admin manages; loaded on first use. */
@Service()
export class UsersService {
  private readonly api = inject(ApiService)
  private readonly capTable = inject(CapTableService)
  private readonly session = inject(SessionService)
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

  readonly unlinkedStakeholders = computed(() => {
    const linked = this.byStakeholder()
    return (this.capTable.package()?.stakeholders ?? []).filter(
      s => !linked.has(s.id),
    )
  })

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

  async setRole(id: number, role: Role): Promise<void> {
    this.users.set(await this.api.setRole(id, role))
  }

  link(user: User, stakeholderId: string, packageSeq: number): Promise<void> {
    return this.observeLinkChange(
      user,
      this.api.linkStakeholder(user.id, stakeholderId, packageSeq),
    )
  }

  unlink(user: User): Promise<void> {
    return this.observeLinkChange(user, this.api.unlinkStakeholder(user.id))
  }

  private async observeLinkChange(
    user: User,
    updated: Promise<User[]>,
  ): Promise<void> {
    this.users.set(await updated)
    if (user.username === this.session.user()?.username) {
      await this.session.refresh()
    }
  }

  async remove(id: number): Promise<void> {
    this.users.set(await this.api.removeUser(id))
  }
}
