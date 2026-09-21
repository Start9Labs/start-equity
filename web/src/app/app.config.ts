import {
  ApplicationConfig,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core'
import {
  provideRouter,
  withComponentInputBinding,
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
import { ApiService, MockApiService } from './services/api.service'

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZonelessChangeDetection(),
    provideRouter(
      routes,
      withComponentInputBinding(),
      withRouterConfig({ defaultQueryParamsHandling: 'preserve' }),
    ),
    provideTaiga(),
    tuiButtonOptionsProvider({ size: 'm' }),
    tuiDateFormatProvider({ mode: 'yyyy/mm/dd', separator: '-' }),
    tuiTextfieldOptionsProvider({ size: signal('s'), cleaner: signal(false) }),
    tuiProvide(ApiService, MockApiService),
  ],
}
