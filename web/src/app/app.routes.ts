import { inject } from '@angular/core'
import { Router, type Routes } from '@angular/router'
import type { Role } from './services/api.service'
import Shell from './components/shell'
import { SessionService } from './services/session.service'

const not = (role: Role) => () => inject(SessionService).user()?.role !== role
const only = (role: Role) => () => inject(SessionService).user()?.role === role

/** A holder's own page, or the cap table for everyone else. */
const home = () => {
  const user = inject(SessionService).user()
  return user?.role === 'holder' && user.stakeholderId !== null
    ? inject(Router).createUrlTree(['/stakeholders', user.stakeholderId])
    : '/cap-table'
}

export const routes: Routes = [
  { path: 'invite/:token', loadComponent: () => import('./routes/invite') },
  {
    path: 'forgot-password',
    canMatch: [async () => !(await inject(SessionService).signedIn())],
    loadComponent: () => import('./routes/forgot-password'),
  },
  {
    path: 'account/email/:token',
    loadComponent: () => import('./routes/account/email'),
  },
  {
    path: 'sign-in/:token',
    loadComponent: () => import('./routes/sign-in/link'),
  },
  {
    path: 'sign-in',
    canMatch: [
      async () => {
        const session = inject(SessionService)
        const router = inject(Router)
        const sso = router
          .currentNavigation()
          ?.initialUrl.queryParamMap.get('sso')
        if (!(await session.signedIn())) return true
        return sso && !session.user()?.viewing
          ? router.createUrlTree(['/account'], { queryParams: { sso } })
          : false
      },
    ],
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
      { path: '', pathMatch: 'full', redirectTo: home },
      {
        path: 'account',
        canMatch: [() => !inject(SessionService).user()?.viewing],
        data: { holder: true },
        loadComponent: () => import('./routes/account'),
      },
      {
        path: 'stakeholders/:id',
        data: { holder: true },
        loadComponent: () => import('./routes/stakeholders/detail'),
      },
      {
        path: 'securities/:id',
        data: { holder: true },
        loadComponent: () => import('./routes/securities/detail'),
      },
      {
        path: '',
        canMatch: [not('holder')],
        children: [
          {
            path: 'cap-table',
            loadComponent: () => import('./routes/cap-table'),
          },
          {
            path: 'stakeholders',
            loadComponent: () => import('./routes/stakeholders'),
          },
          {
            path: 'securities',
            loadComponent: () => import('./routes/securities'),
          },
          { path: 'company', loadComponent: () => import('./routes/company') },
          {
            path: 'stock-classes',
            loadComponent: () => import('./routes/stock-classes'),
          },
          {
            path: 'stock-classes/:id',
            loadComponent: () => import('./routes/stock-classes/detail'),
          },
          {
            path: 'valuations',
            loadComponent: () => import('./routes/valuations'),
          },
          {
            path: 'valuations/:id',
            loadComponent: () => import('./routes/valuations/detail'),
          },
          { path: 'plans', loadComponent: () => import('./routes/plans') },
          {
            path: 'plans/:id',
            loadComponent: () => import('./routes/plans/detail'),
          },
          {
            path: 'vesting-schedules',
            loadComponent: () => import('./routes/vesting-schedules'),
          },
          {
            path: 'files',
            loadComponent: () => import('./routes/files'),
          },
          {
            path: 'exercises',
            loadComponent: () => import('./routes/exercises'),
          },
          {
            path: '',
            canMatch: [only('admin')],
            children: [
              {
                path: 'import-ocf',
                loadComponent: () => import('./routes/import-ocf'),
              },
              { path: 'users', loadComponent: () => import('./routes/users') },
              {
                path: 'files/import',
                loadComponent: () => import('./routes/files/import'),
              },
              {
                path: 'activity',
                loadComponent: () => import('./routes/activity'),
              },
              {
                path: 'securities/:id/modify',
                loadComponent: () => import('./routes/securities/modify'),
              },
              {
                path: 'templates',
                loadComponent: () => import('./routes/templates'),
              },
              {
                path: 'drafts',
                loadComponent: () => import('./routes/drafts'),
              },
              {
                path: 'drafts/new/:kind',
                loadComponent: () => import('./routes/drafts/editor'),
              },
              {
                path: 'drafts/:id',
                loadComponent: () => import('./routes/drafts/editor'),
              },
              {
                path: 'rounds',
                loadComponent: () => import('./routes/rounds'),
              },
              {
                path: 'rounds/new',
                loadComponent: () => import('./routes/rounds/editor'),
              },
              {
                path: 'rounds/:id',
                loadComponent: () => import('./routes/rounds/editor'),
              },
              {
                path: 'rounds/:id/close',
                loadComponent: () => import('./routes/rounds/close'),
              },
            ],
          },
        ],
      },
      { path: '**', redirectTo: home },
    ],
  },
  { path: '**', redirectTo: '' },
]
