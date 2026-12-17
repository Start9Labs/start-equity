import { Pipe, type PipeTransform } from '@angular/core'
import {
  AWARD_TYPE_LABELS,
  relationshipLabel,
  transactionTypeLabel,
  type SecurityKind,
  type SecurityStatus,
  type SecurityView,
} from '@start-equity/engine'

const KINDS: Record<SecurityKind, string> = {
  stock: 'Stock',
  equity_compensation: 'Equity award',
  convertible: 'Convertible',
  warrant: 'Warrant',
}

export const kindLabel = (kind: SecurityKind): string => KINDS[kind]

type InstrumentType = NonNullable<SecurityView['instrumentType']>

const INSTRUMENT_TYPES: Partial<Record<InstrumentType, string>> = {
  ...AWARD_TYPE_LABELS,
  ISO: AWARD_TYPE_LABELS.OPTION_ISO,
  NSO: AWARD_TYPE_LABELS.OPTION_NSO,
  INTL: 'International option',
  SAFE: 'SAFE',
  NOTE: 'Convertible note',
  CONVERTIBLE_SECURITY: 'Convertible security',
}

export const instrumentLabel = (
  type: InstrumentType | undefined,
): string | undefined => type && (INSTRUMENT_TYPES[type] ?? type)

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
