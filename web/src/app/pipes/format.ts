import { Pipe, type PipeTransform } from '@angular/core'
import type { Decimal } from '@start-equity/engine'
import { formatMoney, formatOwnership, formatQuantity } from './format-values'

export { formatMoney, formatOwnership, formatQuantity } from './format-values'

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
  transform(value: Decimal | 'UNLIMITED' | 'NOT APPLICABLE'): string {
    return typeof value === 'string'
      ? value.toLowerCase().replace(/^./, c => c.toUpperCase())
      : formatQuantity(value)
  }
}
