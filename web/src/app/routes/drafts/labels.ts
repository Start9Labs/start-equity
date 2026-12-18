import type {
  CompensationType,
  SecurityKind,
  StockIssuanceType,
} from '@start-equity/engine'

export const DRAFT_KINDS: Record<SecurityKind, string> = {
  stock: 'Stock',
  equity_compensation: 'Equity award',
  convertible: 'SAFE',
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
