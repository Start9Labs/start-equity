import type { Numeric } from '../../ocf/index.ts'
import { EngineError } from '../../package.ts'
import { cellAt, textOf, type Sheet } from './workbook.ts'

export interface Summary {
  classes: Map<
    string,
    { type: 'COMMON' | 'PREFERRED'; authorized: Numeric; outstanding: Numeric }
  >
  /** Plan name → label → the figure Pulley reports in the Issued and Outstanding column. */
  plans: Map<string, Map<string, Numeric>>
}

/** Pulley's Summary sheet: class sections, then one block per plan. */
export function readSummary(sheet: Sheet): Summary {
  const classes: Summary['classes'] = new Map()
  const plans: Summary['plans'] = new Map()
  let section: string | undefined
  let plan: Map<string, Numeric> | undefined
  const value = (cell: ReturnType<typeof cellAt>, where: string): Numeric => {
    const text = textOf(cell)
    if (!cell || text === undefined || !('number' in cell)) {
      throw new EngineError(`Summary ${where}: expected a number`)
    }
    return text
  }
  for (const row of [...sheet.rows].sort((a, b) => a.row - b.row)) {
    if (row.row <= 4) continue
    const a = textOf(row.cells.A)
    const b = textOf(row.cells.B)
    const c = textOf(row.cells.C)
    if (a) {
      plan =
        /stock|convertible|total|fully diluted/i.test(a) && !/plan/i.test(a)
          ? undefined
          : new Map()
      if (plan) plans.set(a, plan)
      section = undefined
      continue
    }
    if (b && !c) {
      section = b
      if (plan && (row.cells.F || row.cells.G)) {
        plan.set(b, value(row.cells.F ?? row.cells.G, `${b}`))
      }
      continue
    }
    if (!c) continue
    if (plan) {
      if (row.cells.G) plan.set(c, value(row.cells.G, `G${row.row}`))
      continue
    }
    if (section && /stock classes/i.test(section)) {
      classes.set(c, {
        type: /preferred/i.test(section) ? 'PREFERRED' : 'COMMON',
        authorized: value(row.cells.F, `F${row.row}`),
        outstanding: value(row.cells.G, `G${row.row}`),
      })
    }
  }
  return { classes, plans }
}

/** A plan sheet's own summary block: label in A, figure in C. */
export function planSummary(sheet: Sheet): Map<string, Numeric> {
  const start = sheet.rows.find(r =>
    /^Summary of /.test(textOf(r.cells.A) ?? ''),
  )
  const result = new Map<string, Numeric>()
  if (!start) return result
  for (const row of sheet.rows.filter(r => r.row > start.row)) {
    const label = textOf(row.cells.A)
    const cell = row.cells.C
    if (label && cell && 'number' in cell) result.set(label, cell.number)
  }
  return result
}
