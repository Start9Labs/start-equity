import { DOCUMENT, inject, Service, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { Router } from '@angular/router'
import { WA_LOCATION, WA_WINDOW } from '@ng-web-apis/common'
import { filter, fromEvent } from 'rxjs'

import { ApiService, type SessionUser } from './api.service'
import { HolderPreview } from './holder-preview'

@Service()
export class SessionService {
  private readonly api = inject(ApiService)
  private readonly router = inject(Router)
  private readonly location = inject(WA_LOCATION)
  private readonly preview = inject(HolderPreview)
  private readonly scopeAtLoad = this.preview.scope()
  private readonly root = inject(DOCUMENT).documentElement
  /** History can restore a document after its account or preview selection changed. */
  private readonly restore = fromEvent<PageTransitionEvent>(
    inject(WA_WINDOW),
    'pageshow',
  )
    .pipe(
      filter(event => event.persisted),
      takeUntilDestroyed(),
    )
    .subscribe(() => this.recheck())

  private checked?: Promise<SessionUser | null>

  readonly user = signal<SessionUser | null>(null)

  /** Whether a session exists, asking the server once per page load. */
  async signedIn(): Promise<boolean> {
    this.checked ??= this.api.session().then(user => {
      this.start(user)
      return user
    })
    return !!(await this.checked)
  }

  async signIn(username: string, password: string): Promise<void> {
    this.start(await this.api.signIn(username, password))
  }

  async acceptInvitation(
    token: string,
    password: string | null,
  ): Promise<void> {
    this.start(await this.api.acceptInvitation(token, password))
    this.location.replace(
      this.router.serializeUrl(this.router.createUrlTree(['/'])),
    )
  }

  /** Signs in with an emailed link and opens the page it was requested for. */
  async useSignInLink(token: string): Promise<void> {
    const { next } = await this.api.useSignInLink(token)
    this.preview.clear()
    this.location.replace(next)
  }

  /** Rereads the signed-in account after an admin changed it. */
  async refresh(): Promise<void> {
    this.start(await this.api.session())
  }

  /** Keeps a restored page hidden until the server confirms its account; one signed out here is already hidden. */
  private async recheck(): Promise<void> {
    const { hidden } = this.root
    this.root.hidden = true
    if (!hidden && this.scopeAtLoad === this.preview.scope()) {
      const user = await this.api.session().catch(() => undefined)
      if (JSON.stringify(user) === JSON.stringify(this.user())) {
        this.root.hidden = false
        return
      }
    }
    this.location.reload()
  }

  private start(user: SessionUser | null) {
    if (!user?.viewing) this.preview.clear()
    this.checked = Promise.resolve(user)
    this.user.set(user)
  }

  viewAsHolder(stakeholderId: string, lineage: number): void {
    this.preview.select(stakeholderId, lineage)
    this.openStakeholder(stakeholderId)
  }

  stopViewing(): void {
    const stakeholderId = this.user()?.stakeholderId ?? null
    this.preview.clear()
    this.openStakeholder(stakeholderId)
  }

  private openStakeholder(stakeholderId: string | null): void {
    this.location.assign(
      this.router.serializeUrl(
        this.router.createUrlTree(
          stakeholderId === null ? ['/'] : ['/stakeholders', stakeholderId],
        ),
      ),
    )
  }

  async signOut(): Promise<void> {
    await this.api.signOut()
    this.root.hidden = true
    // A full reload drops every service holding the cap table.
    this.location.assign(
      this.router.serializeUrl(this.router.createUrlTree(['/sign-in'])),
    )
  }
}
