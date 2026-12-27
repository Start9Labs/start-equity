import { inject, Service } from '@angular/core'
import {
  PreloadAllModules,
  type PreloadingStrategy,
  type Route,
} from '@angular/router'
import { EMPTY, type Observable } from 'rxjs'
import { SessionService } from './session.service'

/** A failed page preload does not stop preloading on later navigations. */
@Service()
export class RolePreloading implements PreloadingStrategy {
  private readonly session = inject(SessionService)
  private readonly loader = inject(PreloadAllModules)

  preload(route: Route, load: () => Observable<unknown>): Observable<unknown> {
    const role = this.session.user()?.role
    return role && (role !== 'holder' || route.data?.['holder'])
      ? this.loader.preload(route, load)
      : EMPTY
  }
}
