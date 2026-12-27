import { inject, Service } from '@angular/core'
import { WA_SESSION_STORAGE } from '@ng-web-apis/common'

const KEY = 'view-as'

/** The stakeholder whose view an admin has open in this browser tab. */
@Service()
export class ViewAsService {
  private readonly storage = inject(WA_SESSION_STORAGE)

  get(): string | null {
    return this.storage?.getItem(KEY) ?? null
  }

  set(stakeholderId: string | null): void {
    if (stakeholderId === null) this.storage?.removeItem(KEY)
    else this.storage?.setItem(KEY, stakeholderId)
  }
}
