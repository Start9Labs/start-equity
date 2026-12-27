import { inject, Service, signal } from '@angular/core'
import { TuiNotificationService } from '@taiga-ui/core'

/** Runs requests whose failure has no place of its own; `pending` drives the spinner of the button that started one. */
@Service()
export class ActionService {
  private readonly notifications = inject(TuiNotificationService)
  private readonly running = signal<ReadonlySet<string | number>>(new Set())

  /** Whether the action named by its key, usually its object's ID, is running. */
  pending(key: string | number): boolean {
    return this.running().has(key)
  }

  /** Whether the action succeeded; a failure shows its message. */
  async run(
    key: string | number,
    action: () => Promise<unknown>,
  ): Promise<boolean> {
    if (this.pending(key)) return false
    this.running.update(keys => new Set(keys).add(key))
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
      this.running.update(
        keys => new Set([...keys].filter(running => running !== key)),
      )
    }
  }
}
