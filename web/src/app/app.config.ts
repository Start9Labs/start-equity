import {
  ApplicationConfig,
  inject,
  isDevMode,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core'
import {
  provideRouter,
  withComponentInputBinding,
  withInMemoryScrolling,
  withNavigationErrorHandler,
  withPreloading,
  withRouterConfig,
} from '@angular/router'
import { provideServiceWorker } from '@angular/service-worker'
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
import { RolePreloading } from './services/preloading'

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZonelessChangeDetection(),
    provideRouter(
      routes,
      withComponentInputBinding(),
      withInMemoryScrolling({ scrollPositionRestoration: 'enabled' }),
      withPreloading(RolePreloading),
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
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
    provideTaiga(),
    tuiButtonOptionsProvider({ size: 'm' }),
    tuiDateFormatProvider({ mode: 'yyyy/mm/dd', separator: '-' }),
    tuiTextfieldOptionsProvider({ size: signal('s'), cleaner: signal(false) }),
    tuiProvide(ApiService, LiveApiService),
  ],
}
