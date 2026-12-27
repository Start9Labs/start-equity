import { inject, Service, signal } from '@angular/core'
import { Router } from '@angular/router'
import { WA_LOCATION } from '@ng-web-apis/common'
import { ApiService, type SessionUser } from './api.service'
import { ViewAsService } from './view-as.service'

@Service()
export class SessionService {
  private readonly api = inject(ApiService)
  private readonly router = inject(Router)
  private readonly location = inject(WA_LOCATION)
  private readonly viewAs = inject(ViewAsService)
  private checked?: Promise<SessionUser | null>

  readonly user = signal<SessionUser | null>(null)

  /** Whether a session exists, asking the server once per page load. */
  async signedIn(): Promise<boolean> {
    this.checked ??= this.api.session().then(user => {
      this.user.set(user)
      return user
    })
    return !!(await this.checked)
  }

  async signIn(username: string, password: string): Promise<void> {
    this.viewAs.set(null)
    this.start(await this.api.signIn(username, password))
  }

  async acceptInvitation(
    token: string,
    password: string | null,
  ): Promise<void> {
    await this.api.acceptInvitation(token, password)
    this.location.replace(
      this.router.serializeUrl(this.router.createUrlTree(['/'])),
    )
  }

  /** Signs in with an emailed link and opens the page it was requested for. */
  async useSignInLink(token: string): Promise<void> {
    this.location.replace((await this.api.useSignInLink(token)).next)
  }

  /** Rereads the signed-in account after an admin changed it. */
  async refresh(): Promise<void> {
    this.start(await this.api.session())
  }

  private start(user: SessionUser | null) {
    this.checked = Promise.resolve(user)
    this.user.set(user)
  }

  /** Opens the app as a stakeholder sees it, or closes that view on their page. */
  view(stakeholderId: string | null): void {
    const viewed = stakeholderId ?? this.viewAs.get()
    this.viewAs.set(stakeholderId)
    // A full reload drops what the other view loaded.
    this.location.assign(
      this.router.serializeUrl(
        this.router.createUrlTree(
          viewed === null ? ['/'] : ['/stakeholders', viewed],
        ),
      ),
    )
  }

  async signOut(): Promise<void> {
    await this.api.signOut()
    // A full reload drops every service holding the cap table.
    this.location.assign(
      this.router.serializeUrl(this.router.createUrlTree(['/sign-in'])),
    )
  }
}
