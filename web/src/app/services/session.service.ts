import { inject, Service, signal } from '@angular/core'
import { Router } from '@angular/router'
import { WA_LOCATION } from '@ng-web-apis/common'
import { ApiService, type SessionUser } from './api.service'

@Service()
export class SessionService {
  private readonly api = inject(ApiService)
  private readonly router = inject(Router)
  private readonly location = inject(WA_LOCATION)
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

  async signOut(): Promise<void> {
    await this.api.signOut()
    // A full reload drops every service holding the cap table.
    this.location.assign(
      this.router.serializeUrl(this.router.createUrlTree(['/sign-in'])),
    )
  }
}
