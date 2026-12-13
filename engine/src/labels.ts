import type { ConvertibleTerms } from './round.ts'

/** Display names for the financing terms of convertible instruments. */
export const CONVERTIBLE_TERM_LABELS: Readonly<
  Record<ConvertibleTerms, string>
> = {
  POST_MONEY_SAFE: 'Post-money SAFE',
  PRE_MONEY_SAFE: 'Pre-money SAFE',
  NOTE: 'Convertible note',
}

/** `TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT` → "Stock class authorized shares adjustment". */
export function transactionTypeLabel(objectType: string): string {
  const words = objectType.replace(/^TX_/, '').toLowerCase().split('_')
  return words.join(' ').replace(/^./, c => c.toUpperCase())
}

/** `EX_EMPLOYEE` → "Ex-employee", `BOARD_MEMBER` → "Board member". */
export function relationshipLabel(relationship: string | undefined): string {
  if (!relationship) return ''
  const words = relationship.toLowerCase().split('_')
  const text =
    words[0] === 'ex' ? `ex-${words.slice(1).join(' ')}` : words.join(' ')
  return text.replace(/^./, c => c.toUpperCase())
}
