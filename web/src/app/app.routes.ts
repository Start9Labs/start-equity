import { Routes } from '@angular/router'
import Shell from './components/shell'

export const routes: Routes = [
  {
    path: '',
    component: Shell,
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
      { path: 'import', loadComponent: () => import('./routes/import') },
      { path: '**', redirectTo: 'cap-table' },
    ],
  },
]
