import { Pipe, type PipeTransform } from '@angular/core'
import {
  relationshipLabel,
  transactionTypeLabel,
  type SecurityKind,
  type SecurityStatus,
} from '@start-equity/engine'

const KINDS: Record<SecurityKind, string> = {
  stock: 'Stock',
  equity_compensation: 'Equity award',
  convertible: 'Convertible',
  warrant: 'Warrant',
}

export const kindLabel = (kind: SecurityKind): string => KINDS[kind]

@Pipe({ name: 'kind' })
export class KindPipe implements PipeTransform {
  transform = kindLabel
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

export const transactionAttachmentLabel = (
  security: string,
  objectType: string,
  date: string,
): string => `${security} · ${transactionTypeLabel(objectType)} · ${date}`

@Pipe({ name: 'transactionType' })
export class TransactionTypePipe implements PipeTransform {
  transform = transactionTypeLabel
}

@Pipe({ name: 'relationship' })
export class RelationshipPipe implements PipeTransform {
  transform = relationshipLabel
}
