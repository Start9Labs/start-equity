import { inject } from '@angular/core'
import { Router, type Routes } from '@angular/router'
import Shell from './components/shell'
import { SessionService } from './services/session.service'

export const routes: Routes = [
  {
    path: 'sign-in',
    canMatch: [async () => !(await inject(SessionService).signedIn())],
    loadComponent: () => import('./routes/sign-in'),
  },
  {
    path: '',
    component: Shell,
    canMatch: [
      async () => {
        const router = inject(Router)
        const next = router.currentNavigation()?.initialUrl.toString()
        return (
          (await inject(SessionService).signedIn()) ||
          router.createUrlTree(['/sign-in'], {
            queryParams: next && next !== '/' ? { next } : {},
            queryParamsHandling: 'replace',
          })
        )
      },
    ],
    children: [
      { path: 'cap-table', loadComponent: () => import('./routes/cap-table') },
      {
        path: 'stakeholders',
        loadComponent: () => import('./routes/stakeholders'),
      },
      {
        path: 'stakeholders/:id',
        loadComponent: () => import('./routes/stakeholders/detail'),
      },
      {
        path: 'securities',
        loadComponent: () => import('./routes/securities'),
      },
      {
        path: 'securities/:id',
        loadComponent: () => import('./routes/securities/detail'),
      },
      {
        path: 'stock-classes',
        loadComponent: () => import('./routes/stock-classes'),
      },
      { path: 'plans', loadComponent: () => import('./routes/plans') },
      { path: 'import', loadComponent: () => import('./routes/import') },
      {
        path: 'import-ocf',
        loadComponent: () => import('./routes/import-ocf'),
      },
      { path: '**', redirectTo: 'cap-table' },
    ],
  },
  { path: '**', redirectTo: '' },
]
