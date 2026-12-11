import type { IsoDate } from '@start-equity/engine'
import type { Correction, Workbook } from '@start-equity/engine/import/pulley'
import type { ScheduleValue } from './settings'

export type Export = 'capTable' | 'stakeholders'

/** The settings form's value, with its date as ISO text. */
export interface ImportAnswers {
  formation_date: IsoDate | null
  country_of_formation: string
  country_subdivision_of_formation: string
  currency: string
  convertibleSeniority: string
  stockClasses: Record<string, { seniority: string; votes_per_share: string }>
  stockPlans: Record<string, string>
  schedules: Record<string, ScheduleValue>
  /** Absent from an import saved before the option existed. */
  acceptAtIssuance?: boolean
}

/** An import in progress, as the server keeps it between visits. */
export interface ImportDraft {
  step: number
  files: Partial<Record<Export, { name: string; book: Workbook }>>
  answers?: ImportAnswers
  /** Corrections belong to the uploaded pair of exports. */
  corrections: Correction[]
}
