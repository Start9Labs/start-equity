import { inject, Service, signal } from '@angular/core'
import { TuiNotificationService } from '@taiga-ui/core'

type ActionKey =
  | readonly ['sign-out' | 'create-company']
  | readonly ['user-actions' | 'stop-consent', id: number]
  | readonly [
      (
        | 'remove-document'
        | 'plan-windows'
        | 'accept-security'
        | 'disconnect-signing'
      ),
      id: string,
    ]

const actionId = (key: ActionKey) => key.join(':')

/** Shares progress and error reporting for requests without their own form. */
@Service()
export class ActionService {
  private readonly notifications = inject(TuiNotificationService)
  private readonly running = signal<ReadonlySet<string>>(new Set())

  /** Whether this action is running on this target. */
  pending(key: ActionKey): boolean {
    return this.running().has(actionId(key))
  }

  /** Whether the action succeeded; a failure shows its message. */
  async run(key: ActionKey, action: () => Promise<unknown>): Promise<boolean> {
    const id = actionId(key)
    if (this.running().has(id)) return false
    this.running.update(keys => new Set(keys).add(id))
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
        keys => new Set([...keys].filter(running => running !== id)),
      )
    }
  }
}
