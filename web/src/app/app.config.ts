import {
  ApplicationConfig,
  inject,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core'
import { WA_LOCATION } from '@ng-web-apis/common'
import {
  type NavigationError,
  PreloadAllModules,
  provideRouter,
  Router,
  withComponentInputBinding,
  withNavigationErrorHandler,
  withPreloading,
  withRouterConfig,
} from '@angular/router'
import { tuiProvide } from '@taiga-ui/cdk'
import {
  provideTaiga,
  tuiButtonOptionsProvider,
  tuiDateFormatProvider,
  tuiTextfieldOptionsProvider,
} from '@taiga-ui/core'
import { routes } from './app.routes'
import { ActionService } from './services/action.service'
import { ApiService, LiveApiService } from './services/api.service'

/** An update replaces the page scripts an open tab asks for; a full load gets the new ones. */
function openInFull({ url }: NavigationError) {
  const router = inject(Router)
  const location = inject(WA_LOCATION)
  const from = router.url
  if (!router.navigated) return
  void inject(ActionService).run('Opening the page', async () => {
    const reachable = await fetch('/index.html', { cache: 'no-cache' }).then(
      res => res.ok,
      () => false,
    )
    if (router.currentNavigation() || router.url !== from) return
    if (!reachable)
      throw new Error(
        'The page could not be opened. Check your connection and try again.',
      )
    location.assign(url)
  })
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZonelessChangeDetection(),
    provideRouter(
      routes,
      withComponentInputBinding(),
      withPreloading(PreloadAllModules),
      withNavigationErrorHandler(openInFull),
      withRouterConfig({ defaultQueryParamsHandling: 'merge' }),
    ),
    provideTaiga(),
    tuiButtonOptionsProvider({ size: 'm' }),
    tuiDateFormatProvider({ mode: 'yyyy/mm/dd', separator: '-' }),
    tuiTextfieldOptionsProvider({ size: signal('s'), cleaner: signal(false) }),
    tuiProvide(ApiService, LiveApiService),
  ],
}
