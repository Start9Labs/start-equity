import { Pipe, type PipeTransform } from '@angular/core'
import type { SecurityKind, SecurityStatus } from '@start-equity/engine'

const KINDS: Record<SecurityKind, string> = {
  stock: 'Stock',
  equity_compensation: 'Equity award',
  convertible: 'Convertible',
  warrant: 'Warrant',
}

@Pipe({ name: 'kind' })
export class KindPipe implements PipeTransform {
  transform(kind: SecurityKind): string {
    return KINDS[kind]
  }
}

const STATUS_APPEARANCE: Record<SecurityStatus, string> = {
  outstanding: 'positive',
  transferred: 'info',
  exercised: 'info',
  converted: 'info',
  released: 'info',
  reissued: 'info',
  cancelled: 'negative',
  repurchased: 'negative',
  retracted: 'negative',
}

@Pipe({ name: 'statusAppearance' })
export class StatusAppearancePipe implements PipeTransform {
  transform(status: SecurityStatus): string {
    return STATUS_APPEARANCE[status]
  }
}

/** `TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT` → "Stock class authorized shares adjustment". */
@Pipe({ name: 'transactionType' })
export class TransactionTypePipe implements PipeTransform {
  transform(objectType: string): string {
    const words = objectType.replace(/^TX_/, '').toLowerCase().split('_')
    return words.join(' ').replace(/^./, c => c.toUpperCase())
  }
}

/** `EX_EMPLOYEE` → "Ex-employee", `BOARD_MEMBER` → "Board member". */
@Pipe({ name: 'relationship' })
export class RelationshipPipe implements PipeTransform {
  transform(relationship: string | undefined): string {
    if (!relationship) return ''
    const words = relationship.toLowerCase().split('_')
    const text =
      words[0] === 'ex' ? `ex-${words.slice(1).join(' ')}` : words.join(' ')
    return text.replace(/^./, c => c.toUpperCase())
  }
}
