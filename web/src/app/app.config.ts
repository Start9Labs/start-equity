import {
  ApplicationConfig,
  inject,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core'
import { WA_LOCATION } from '@ng-web-apis/common'
import {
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
import { ApiService, LiveApiService } from './services/api.service'

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZonelessChangeDetection(),
    provideRouter(
      routes,
      withComponentInputBinding(),
      withPreloading(PreloadAllModules),
      // An update replaces the page files an open tab asks for; a full load gets the new ones.
      withNavigationErrorHandler(({ url }) => {
        if (inject(Router).navigated) inject(WA_LOCATION).assign(url)
      }),
      withRouterConfig({ defaultQueryParamsHandling: 'merge' }),
    ),
    provideTaiga(),
    tuiButtonOptionsProvider({ size: 'm' }),
    tuiDateFormatProvider({ mode: 'yyyy/mm/dd', separator: '-' }),
    tuiTextfieldOptionsProvider({ size: signal('s'), cleaner: signal(false) }),
    tuiProvide(ApiService, LiveApiService),
  ],
}
