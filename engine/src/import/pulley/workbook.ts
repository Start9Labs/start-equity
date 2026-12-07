import { dec } from '../../decimal.ts'
import type { IsoDate, Numeric } from '../../ocf/index.ts'
import { EngineError } from '../../package.ts'

/** A spreadsheet cell as the decoder found it; numbers keep the decimal text of the stored value. */
export type Cell =
  | { text: string }
  | { number: Numeric }
  | { date: IsoDate }
  | { formula: string }

export interface Row {
  row: number
  /** Keyed by column letter. */
  cells: Record<string, Cell>
}

export interface Sheet {
  name: string
  rows: Row[]
}

export interface Workbook {
  sheets: Sheet[]
}

/** A cell, as a correction or an error names it. */
export interface CellRef {
  sheet: string
  key: string
  column: string
}

/** What a correction to a cell must be. */
export type CellInput =
  | { type: 'text' }
  | { type: 'date' }
  | { type: 'choice'; options: readonly string[] }

/** An input the import cannot use, at a cell a correction can replace. */
export class CellError extends EngineError {
  readonly cell: CellRef
  readonly input: CellInput

  constructor(message: string, cell: CellRef, input: CellInput) {
    super(message)
    this.cell = cell
    this.input = input
  }
}

/** An operator's fix for one cell, found by sheet, the row's key value and the column header. */
export interface Correction extends CellRef {
  value: string
}

const TOTALS = new Set(['total', 'totals'])
const DATE_INPUT: CellInput = { type: 'date' }

export const slug = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

export const securityId = (certificate: string) => `sec-${slug(certificate)}`

export const textOf = (cell: Cell | undefined): string | undefined => {
  if (!cell) return undefined
  const value =
    'text' in cell
      ? cell.text
      : 'number' in cell
        ? cell.number
        : 'date' in cell
          ? cell.date
          : undefined
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

export const sheetNamed = (book: Workbook, name: string): Sheet => {
  const sheet = book.sheets.find(s => s.name === name)
  if (!sheet) throw new EngineError(`the workbook has no "${name}" sheet`)
  return sheet
}

export const cellAt = (sheet: Sheet, address: string): Cell | undefined => {
  const [, column, row] = /^([A-Z]+)(\d+)$/.exec(address) ?? []
  return sheet.rows.find(r => r.row === Number(row))?.cells[column!]
}

export class Line {
  readonly sheet: string
  readonly row: number
  readonly key: string
  readonly #cells: Map<string, Cell>

  constructor(
    sheet: string,
    row: number,
    key: string,
    cells: Map<string, Cell>,
  ) {
    this.sheet = sheet
    this.row = row
    this.key = key
    this.#cells = cells
  }

  #where(column: string) {
    return `${this.sheet} ${this.key}, ${column}`
  }

  error(
    column: string,
    problem: string,
    input: CellInput = { type: 'text' },
  ): CellError {
    return new CellError(
      `${this.#where(column)}${problem}`,
      { sheet: this.sheet, key: this.key, column },
      input,
    )
  }

  cell(column: string): Cell | undefined {
    return this.#cells.get(column)
  }

  text(column: string, input?: CellInput): string | undefined {
    const cell = this.cell(column)
    if (cell && 'formula' in cell) {
      throw this.error(column, ': expected a value, found a formula', input)
    }
    return textOf(cell)
  }

  requireText(column: string, input?: CellInput): string {
    const value = this.text(column, input)
    if (value === undefined) throw this.error(column, ' is empty', input)
    return value
  }

  requireChoice<T extends string>(column: string, options: readonly T[]): T {
    const input = { type: 'choice', options } as const
    const value = this.requireText(column, input)
    const choice = options.find(option => option === value)
    if (choice === undefined)
      throw this.error(
        column,
        `: "${value}" is not one of ${options.join(', ')}`,
        input,
      )
    return choice
  }

  /** A blank quantity is zero: Pulley leaves unused amount columns empty. */
  amount(column: string): Numeric {
    const value = this.number(column)
    return value ?? '0'
  }

  number(column: string): Numeric | undefined {
    const cell = this.cell(column)
    if (!cell) return undefined
    if ('formula' in cell) {
      const constant = /^\(?\s*(-?\d+(?:\.\d+)?)\s*\)?$/.exec(cell.formula)
      if (constant) return constant[1]!
      throw this.error(column, `: formula ${cell.formula} has no stored value`)
    }
    const value = textOf(cell)
    if (value === undefined) return undefined
    if (!('number' in cell) && !/^-?\d+(\.\d+)?$/.test(value)) {
      throw this.error(column, `: "${value}" is not a number`)
    }
    if (!dec(value).isFinite())
      throw this.error(column, `: "${value}" is not a number`)
    return value
  }

  date(column: string): IsoDate | undefined {
    const cell = this.cell(column)
    if (!cell) return undefined
    const value = 'date' in cell ? cell.date : this.text(column, DATE_INPUT)
    if (value === undefined) return undefined
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
    const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value)
    const date = iso
      ? value
      : us
        ? `${us[3]}-${us[1]!.padStart(2, '0')}-${us[2]!.padStart(2, '0')}`
        : undefined
    if (!date)
      throw this.error(column, `: "${value}" is not a date`, DATE_INPUT)
    const year = Number(date.slice(0, 4))
    if (year < 1900) {
      throw this.error(
        column,
        `: ${date} is not a plausible date; correct it`,
        DATE_INPUT,
      )
    }
    return date
  }

  requireDate(column: string): IsoDate {
    const value = this.date(column)
    if (value === undefined) throw this.error(column, ' is empty', DATE_INPUT)
    return value
  }
}

/**
 * The rows under the header whose `keyColumn` cell holds a value, stopping at a
 * totals row. Columns are addressed by header text.
 */
export function table(
  sheet: Sheet,
  keyColumn: string,
  corrections: Correction[] = [],
): Line[] {
  const headerRow = sheet.rows.find(
    r =>
      r.row <= 10 && Object.values(r.cells).some(c => textOf(c) === keyColumn),
  )
  if (!headerRow) {
    throw new EngineError(`${sheet.name}: no header row with "${keyColumn}"`)
  }
  const headers = new Map<string, string>()
  for (const [letter, cell] of Object.entries(headerRow.cells)) {
    const header = textOf(cell)
    if (header === undefined) continue
    if ([...headers.values()].includes(header)) {
      throw new EngineError(`${sheet.name}: header "${header}" appears twice`)
    }
    headers.set(letter, header)
  }
  const keyLetter = [...headers].find(([, h]) => h === keyColumn)![0]
  const rows: { row: number; key: string; cells: Map<string, Cell> }[] = []
  for (const row of sheet.rows.filter(r => r.row > headerRow.row)) {
    const key = textOf(row.cells[keyLetter])
    if (key === undefined) continue
    if (TOTALS.has(key.toLowerCase())) break
    if (rows.some(r => r.key === key)) {
      throw new EngineError(`${sheet.name}: "${key}" appears twice`)
    }
    const cells = new Map<string, Cell>()
    for (const [letter, cell] of Object.entries(row.cells)) {
      const header = headers.get(letter)
      if (header !== undefined) cells.set(header, cell)
    }
    rows.push({ row: row.row, key, cells })
  }
  for (const fix of corrections.filter(c => c.sheet === sheet.name)) {
    const row = rows.find(r => r.key === fix.key)
    if (!row)
      throw new EngineError(`correction: ${sheet.name} has no row "${fix.key}"`)
    if (![...headers.values()].includes(fix.column)) {
      throw new EngineError(
        `correction: ${sheet.name} has no column "${fix.column}"`,
      )
    }
    row.cells.set(fix.column, { text: fix.value })
  }
  return rows.map(r => new Line(sheet.name, r.row, r.key, r.cells))
}
