import {
  ApplicationConfig,
  inject,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core'
import {
  PreloadAllModules,
  provideRouter,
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
  TuiNotificationService,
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
      // An open tab's page scripts are gone once an update replaces them.
      withNavigationErrorHandler(() => {
        inject(TuiNotificationService)
          .open('Check your connection, then reload StartEquity.', {
            appearance: 'negative',
            autoClose: 0,
            label: 'The page could not be opened',
          })
          .subscribe()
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
