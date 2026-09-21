import { Pipe, type PipeTransform } from '@angular/core'
import type { Decimal, Monetary } from '@start-equity/engine'

const grouped = new Intl.NumberFormat('en-US', { maximumFractionDigits: 10 })

/** A share count or amount with thousands separators, up to ten decimals. */
export const formatQuantity = (
  value: Decimal | undefined,
  zero = '0',
): string =>
  value ? (value.isZero() ? zero : grouped.format(value.toNumber())) : ''

/** A fraction as a percentage with two decimals. */
export const formatOwnership = (value: Decimal | undefined): string =>
  value ? `${value.mul(100).toFixed(2)}%` : ''

export const formatMoney = (value: Monetary | undefined): string =>
  value
    ? new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: value.currency,
        maximumFractionDigits: 10,
      }).format(Number(value.amount))
    : ''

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
