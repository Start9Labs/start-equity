import { isIsoDate } from './dates.ts'
import { isUnsignedDecimal, percentageProblem } from './decimal.ts'
import type { Monetary } from './ocf/index.ts'
import { EngineError } from './package.ts'

export type Loose = Record<string, unknown>

export interface FieldChange {
  key: string
  label: string
  before: string
  after: string
}

export const text = (value: unknown) => (typeof value === 'string' ? value : '')

export function setText(object: Loose, key: string, value: string): void {
  if (value) object[key] = value
  else delete object[key]
}

export const monetary = (object: Loose, key: string) =>
  object[key] as Monetary | undefined

export function setMonetaryAmount(
  object: Loose,
  key: string,
  value: string,
  defaultCurrency: () => string,
): void {
  if (value) {
    object[key] = {
      amount: value,
      currency: monetary(object, key)?.currency ?? defaultCurrency(),
    }
  } else delete object[key]
}

export function checkField(
  { label, optional, type }: { label: string; optional: boolean; type: string },
  value: string,
): void {
  if (!value) {
    if (!optional) throw new EngineError(`${label} is required`)
    return
  }
  switch (type) {
    case 'date':
      if (!isIsoDate(value)) throw new EngineError(`${label} must be a date`)
      break
    case 'decimal':
      if (!isUnsignedDecimal(value))
        throw new EngineError(`${label} must be a number`)
      break
    case 'percent': {
      const problem = percentageProblem(label, value)
      if (problem) throw new EngineError(problem)
      break
    }
    case 'whole':
      if (!/^\d+$/.test(value))
        throw new EngineError(`${label} must be a whole number`)
      break
    case 'yesNo':
      if (value !== 'yes' && value !== 'no')
        throw new EngineError(`${label} must be yes or no`)
      break
    case 'email':
      if (!/^[^\s@]+@[^\s@]+$/.test(value))
        throw new EngineError(`${label} must be an email address`)
      break
  }
}

export function changedFields(
  fields: readonly {
    key: string
    label: string
    get(object: Loose): string
    describe?(object: Loose): string
  }[],
  before: Loose | undefined,
  after: Loose,
): FieldChange[] {
  return fields.flatMap(({ key, label, get, describe = get }) =>
    (before ? get(before) : '') === get(after)
      ? []
      : [
          {
            key,
            label,
            before: before ? describe(before) : '',
            after: describe(after),
          },
        ],
  )
}
