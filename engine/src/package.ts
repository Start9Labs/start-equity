import type {
  Document,
  Financing,
  Issuer,
  Stakeholder,
  StockClass,
  StockLegendTemplate,
  StockPlan,
  Transaction,
  Valuation,
  VestingTerms,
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

export class EngineError extends Error {}
