import { Pipe, type PipeTransform } from '@angular/core'
import { formatMoney } from '@start-equity/engine'
import {
  formatAuthorized,
  formatOwnership,
  formatQuantity,
} from './format-values'

export { formatMoney } from '@start-equity/engine'
export {
  formatAuthorized,
  formatOwnership,
  formatQuantity,
  sentence,
} from './format-values'

@Pipe({ name: 'quantity' })
export class QuantityPipe implements PipeTransform {
  transform = formatQuantity
}

@Pipe({ name: 'ownership' })
export class OwnershipPipe implements PipeTransform {
  transform = formatOwnership
}

@Pipe({ name: 'money' })
export class MoneyPipe implements PipeTransform {
  transform = formatMoney
}

@Pipe({ name: 'authorized' })
export class AuthorizedPipe implements PipeTransform {
  transform = formatAuthorized
}
