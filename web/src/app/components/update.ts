import { Component, inject, linkedSignal } from '@angular/core'
import { TuiButton, TuiNotification } from '@taiga-ui/core'
import { UpdateService } from '../services/update.service'

/** Offers a reload once a newer build is ready; it never reloads over unsaved work. */
@Component({
  selector: 'app-update',
  template: `
    <ng-template
      [tuiNotification]="ready()"
      [tuiNotificationOptions]="{
        label: 'A new version is ready',
        autoClose: 0,
      }"
      (tuiNotificationChange)="ready.set($event)"
    >
      <p>Reload to start using it.</p>
      <button tuiButton size="s" type="button" (click)="update.reload()">
        Reload
      </button>
    </ng-template>
  `,
  imports: [TuiButton, TuiNotification],
})
export class Update {
  protected readonly update = inject(UpdateService)
  protected readonly ready = linkedSignal({
    source: this.update.ready,
    computation: event => !!event,
  })
}
