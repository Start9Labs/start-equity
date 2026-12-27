import { DOCUMENT, inject, Service } from '@angular/core'
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop'
import { SwUpdate } from '@angular/service-worker'
import { WA_WINDOW } from '@ng-web-apis/common'
import { EMPTY, filter, fromEvent, interval, merge, of } from 'rxjs'

/** Newer builds of the app, which a reload starts using. */
@Service()
export class UpdateService {
  private readonly document = inject(DOCUMENT)
  private readonly worker = inject(SwUpdate)

  /** A newer build is ready, or this one's files are gone from the server. */
  readonly ready = toSignal(
    this.worker.isEnabled
      ? merge(
          this.worker.versionUpdates.pipe(
            filter(event => event.type === 'VERSION_READY'),
          ),
          this.worker.unrecoverable,
        )
      : EMPTY,
  )

  constructor() {
    if (!this.worker.isEnabled) return
    merge(
      of(null),
      fromEvent(this.document, 'visibilitychange'),
      fromEvent(inject(WA_WINDOW), 'online'),
      interval(60 * 60 * 1000),
    )
      .pipe(
        filter(() => !this.document.hidden),
        takeUntilDestroyed(),
      )
      .subscribe(() => void this.worker.checkForUpdate().catch(() => undefined))
  }

  reload(): void {
    this.document.location.reload()
  }
}
