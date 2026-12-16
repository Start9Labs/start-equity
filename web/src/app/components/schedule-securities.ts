import { Component, inject, input } from '@angular/core'
import { RouterLink } from '@angular/router'
import type { SecurityIssuance } from '@start-equity/engine'
import { TuiLink } from '@taiga-ui/core'

import { CapTableService } from '../services/cap-table.service'

@Component({
  selector: 'app-schedule-securities',
  imports: [RouterLink, TuiLink],
  template: `
    @for (security of securities(); track security.security_id) {
      <a
        tuiLink
        [routerLink]="['/securities', security.security_id]"
        [queryParams]="
          security.date > capTable.asOf() ? { asOf: security.date } : null
        "
      >
        {{ security.custom_id }}
      </a>
      @if (!$last) {
        <ng-container>,&ngsp;</ng-container>
      }
    }
  `,
})
export class ScheduleSecurities {
  protected readonly capTable = inject(CapTableService)
  public readonly securities = input.required<readonly SecurityIssuance[]>()
}
