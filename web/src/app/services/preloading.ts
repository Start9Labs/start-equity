import { inject, Service } from '@angular/core'
import type { PreloadingStrategy, Route } from '@angular/router'
import { EMPTY, type Observable } from 'rxjs'
import { SessionService } from './session.service'

/** Loads page scripts ahead of the click: every page for staff, only those marked for holders otherwise. */
@Service()
export class RolePreloading implements PreloadingStrategy {
  private readonly session = inject(SessionService)

  preload(route: Route, load: () => Observable<unknown>): Observable<unknown> {
    const role = this.session.user()?.role
    return role && (role !== 'holder' || route.data?.['holder'])
      ? load()
      : EMPTY
  }
}
