import { Service } from '@angular/core'
import type { Package } from '@start-equity/engine'

export abstract class ApiService {
  abstract package(): Promise<Package>
  abstract save(pkg: Package): Promise<void>
}

@Service()
export class MockApiService implements ApiService {
  #saved?: Package

  async package(): Promise<Package> {
    return (
      this.#saved ??
      (await import('@start-equity/engine/fixture/reference-company'))
        .referenceCompany
    )
  }

  async save(pkg: Package): Promise<void> {
    this.#saved = pkg
  }
}
