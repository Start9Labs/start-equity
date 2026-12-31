import {
  isIssuance,
  type Document,
  type Financing,
  type Issuer,
  type SecurityIssuance,
  type Stakeholder,
  type StockClass,
  type StockLegendTemplate,
  type StockPlan,
  type Transaction,
  type Valuation,
  type VestingTerms,
} from './ocf/index.ts'

/** An OCF package in memory: the manifest's issuer plus every object file, flattened. */
export interface Package {
  issuer: Issuer
  stakeholders: Stakeholder[]
  stockClasses: StockClass[]
  stockPlans: StockPlan[]
  vestingTerms: VestingTerms[]
  valuations: Valuation[]
  stockLegendTemplates: StockLegendTemplate[]
  financings: Financing[]
  documents: Document[]
  transactions: Transaction[]
}

export const emptyPackage = (issuer: Issuer): Package => ({
  issuer,
  stakeholders: [],
  stockClasses: [],
  stockPlans: [],
  vestingTerms: [],
  valuations: [],
  stockLegendTemplates: [],
  financings: [],
  documents: [],
  transactions: [],
})

/** The package before a company exists; saving an issuer to it makes the first one. */
export const NO_COMPANY = emptyPackage({
  id: '',
  object_type: 'ISSUER',
} as Issuer)

/** The package with additional transactions in append order. */
export const withTransactions = (
  pkg: Package,
  added: readonly Transaction[],
): Package => ({ ...pkg, transactions: [...pkg.transactions, ...added] })

/** The issuance with this security ID, independent of the viewing date. */
export const issuanceOf = (pkg: Package, securityId: string) =>
  pkg.transactions.find(
    (tx): tx is SecurityIssuance =>
      isIssuance(tx) && tx.security_id === securityId,
  )

export class EngineError extends Error {}

/** Returns an expected engine refusal and propagates unexpected errors. */
export function engineProblem(check: () => unknown): string | undefined {
  try {
    check()
  } catch (error) {
    if (error instanceof EngineError) return error.message
    throw error
  }
}
