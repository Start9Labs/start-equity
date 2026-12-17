import { Pipe, type PipeTransform } from '@angular/core'
import {
  formatAuthorized,
  formatMoney,
  formatOwnership,
  formatQuantity,
} from './format-values'

export {
  formatAuthorized,
  formatMoney,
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
