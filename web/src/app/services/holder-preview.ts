import { inject, Service } from '@angular/core'
import { WA_SESSION_STORAGE } from '@ng-web-apis/common'

const KEY = 'holder-preview'

/** A stakeholder ID scopes a preview only in the selected cap table's lineage. */
@Service()
export class HolderPreview {
  private readonly storage = inject(WA_SESSION_STORAGE)

  scope(): string | null {
    return this.storage?.getItem(KEY) ?? null
  }

  select(stakeholderId: string, lineage: number): void {
    this.storage?.setItem(KEY, `${lineage}:${stakeholderId}`)
  }

  clear(): void {
    this.storage?.removeItem(KEY)
  }
}
