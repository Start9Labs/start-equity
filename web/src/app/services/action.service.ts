import { inject, Service } from '@angular/core'
import { TuiNotificationService } from '@taiga-ui/core'
import { TuiNotificationMiddleService } from '@taiga-ui/kit'

/** Runs a request started from a control that can't show its own progress. */
@Service()
export class ActionService {
  private readonly loader = inject(TuiNotificationMiddleService)
  private readonly notifications = inject(TuiNotificationService)

  /** Whether the action succeeded; a failure shows its message. */
  async run(loading: string, action: () => Promise<unknown>): Promise<boolean> {
    const loader = this.loader.open(loading).subscribe()
    try {
      await action()
      return true
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      // Notification content is HTML.
      this.notifications
        .open(message.replaceAll('&', '&amp;').replaceAll('<', '&lt;'), {
          appearance: 'negative',
          label: 'Failed',
        })
        .subscribe()
      return false
    } finally {
      loader.unsubscribe()
    }
  }
}
