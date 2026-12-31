import { inject } from '@angular/core'
import type {
  CompensationType,
  DraftValue,
  SecurityKind,
  StockIssuanceType,
} from '@start-equity/engine'
import { CapTableService } from '../../services/cap-table.service'

export const DRAFT_KINDS: Record<SecurityKind, string> = {
  stock: 'Stock',
  equity_compensation: 'Equity award',
  convertible: 'SAFE or note',
  warrant: 'Warrant',
}

export const COMPENSATION_TYPES: Record<CompensationType, string> = {
  OPTION_ISO: 'Incentive stock option (ISO)',
  OPTION_NSO: 'Non-qualified stock option (NSO)',
  OPTION: 'Option',
  RSU: 'Restricted stock unit (RSU)',
  CSAR: 'Cash-settled SAR',
  SSAR: 'Stock-settled SAR',
}

export const ISSUANCE_TYPES: Record<StockIssuanceType | '', string> = {
  '': 'Standard issuance',
  RSA: 'Restricted stock award (RSA)',
  FOUNDERS_STOCK: 'Founders’ stock',
}

export const CONVERTIBLE_TYPES = {
  SAFE: 'SAFE',
  NOTE: 'Convertible note',
} as const

/** What a draft is, telling a SAFE from a note. */
export const draftKind = (fields: DraftValue): string =>
  fields.kind === 'convertible'
    ? CONVERTIBLE_TYPES[fields.convertible_type ?? 'SAFE']
    : DRAFT_KINDS[fields.kind]

/** The start of a label as it reads inside a sentence. */
export const uncapitalized = (label: string) =>
  label.replace(/^[A-Z](?=[a-z])/, c => c.toLowerCase())

/** Names a draft by its ID, or by its holder and kind while it has none. */
export function draftName() {
  const capTable = inject(CapTableService)
  return (fields: DraftValue): string => {
    const { custom_id, stakeholder_id } = fields
    const holder = capTable.stakeholders().get(stakeholder_id)?.name.legal_name
    return (
      custom_id ||
      (holder ? `${holder} (${uncapitalized(draftKind(fields))})` : 'Untitled')
    )
  }
}
