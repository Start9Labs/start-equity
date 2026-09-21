import { Service } from '@angular/core'
import { referenceCompany, type Package } from '@start-equity/engine'

export abstract class ApiService {
  abstract package(): Promise<Package>
}

@Service()
export class MockApiService implements ApiService {
  async package(): Promise<Package> {
    return referenceCompany
  }
}
