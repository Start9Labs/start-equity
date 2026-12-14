import {
  type Decimal,
  issuanceOf,
  type Package,
  type Snapshot,
} from '@start-equity/engine'
import {
  isOutstandingConvertible,
  type ProForma,
  type RoundConvertible,
  roundTerms,
} from '@start-equity/engine/round'

export const inCurrency = (currency: string, amount: Decimal) => ({
  currency,
  amount: amount.toFixed(),
})

interface PurchaserLedger {
  pkg: Package
  state?: Snapshot
  result?: ProForma
}

/** Without the owning ledger, shows only the model's stored convertible inputs. */
export function purchaserRows(
  overrides: RoundConvertible[],
  stakeholderName: (id: string) => string,
  ledger?: PurchaserLedger,
) {
  const { pkg, state, result }: Partial<PurchaserLedger> = ledger ?? {}
  const holder = (id?: string) =>
    id ? (ledger ? stakeholderName(id) : id) : ''
  const conversions = new Map(
    result?.conversions.map(c => [c.securityId ?? c.modelIndex, c] as const),
  )
  const edited = new Set(overrides.map(row => row.securityId))
  const editable: { row: RoundConvertible; index?: number }[] = overrides.map(
    (row, index) => ({ row, index }),
  )
  for (const security of state?.securities.values() ?? []) {
    if (isOutstandingConvertible(security) && !edited.has(security.id)) {
      editable.push({ row: { securityId: security.id, include: true } })
    }
  }
  return [
    ...(result?.purchases.map((p, i) => ({
      key: `purchase-${i}`,
      name: holder(p.stakeholderId) || p.name,
      holder: '',
      terms: undefined,
      mfn: false,
      left: false,
      stale: false,
      amount: inCurrency(result.currency, p.amount),
      basis: 'ROUND' as const,
      price: inCurrency(result.currency, result.price),
      shares: p.shares,
      edit: undefined,
      modelIndex: undefined,
    })) ?? []),
    ...editable.map(({ row, index }) => {
      const security =
        row.securityId === undefined
          ? undefined
          : state?.securities.get(row.securityId)
      const outstanding = isOutstandingConvertible(security)
      const issuance =
        security?.issuance ??
        (pkg && row.securityId ? issuanceOf(pkg, row.securityId) : undefined)
      const recorded =
        issuance?.object_type === 'TX_CONVERTIBLE_ISSUANCE'
          ? roundTerms(issuance)
          : undefined
      const conversion = conversions.get(row.securityId ?? index)
      const terms = conversion?.terms ?? row.terms ?? recorded?.terms
      const amount =
        conversion && result
          ? inCurrency(result.currency, conversion.amount)
          : outstanding
            ? inCurrency(
                security.issuance.investment_amount.currency,
                security.outstanding,
              )
            : undefined
      return {
        key: index === undefined ? `security-${row.securityId}` : row,
        name:
          issuance?.custom_id ??
          row.securityId ??
          (row.name || 'Unnamed convertible'),
        holder: holder(issuance?.stakeholder_id ?? row.stakeholderId),
        terms,
        mfn: conversion?.mfn ?? recorded?.mechanism.conversion_mfn ?? false,
        left: !row.include,
        stale: !!row.securityId && !!state && !outstanding,
        amount,
        basis: conversion?.basis,
        price:
          conversion && result
            ? inCurrency(result.currency, conversion.price)
            : undefined,
        shares: conversion?.shares,
        edit: row,
        modelIndex: index,
      }
    }),
  ]
}
