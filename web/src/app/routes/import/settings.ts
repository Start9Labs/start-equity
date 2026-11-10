import type { AbstractControl, ValidationErrors } from '@angular/forms'
import type { Ratio, Vesting } from '@start-equity/engine'
import type { Schedule } from '@start-equity/engine/import/pulley'

export const SCHEDULE_TYPES = ['immediate', 'monthly', 'dated'] as const

export const SCHEDULE_LABELS: Record<Schedule['type'], string> = {
  immediate: 'Vested on issuance',
  monthly: 'Monthly',
  dated: 'Fixed dates',
}

/** One vesting schedule as the form holds it: every field is text. */
export interface ScheduleValue {
  type: Schedule['type'] | ''
  months: string
  upfront: string
  cliff_months: string
  cliff_portion: string
  vestings: string
}

const FRACTION = /^\s*(\d+)\s*\/\s*([1-9]\d*)\s*$/
const WHOLE = /^\s*[1-9]\d*\s*$/
const VESTING = /^(\d{4}-\d{2}-\d{2})\s+(\d+(?:\.\d+)?)$/

const ratio = (text: string): Ratio => {
  const [, numerator, denominator] = FRACTION.exec(text)!
  return { numerator: numerator!, denominator: denominator! }
}

const lines = (text: string) =>
  text
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)

/** Each missing or malformed part of a schedule, keyed by its validation message. */
export function scheduleErrors(
  control: AbstractControl,
): ValidationErrors | null {
  const { type, months, upfront, cliff_months, cliff_portion, vestings } =
    control.value as ScheduleValue
  const errors: ValidationErrors = {}
  if (type === 'monthly') {
    if (!WHOLE.test(months)) errors['months'] = true
    if (upfront.trim() && !FRACTION.test(upfront)) errors['fraction'] = true
    if (cliff_months.trim() || cliff_portion.trim()) {
      if (!WHOLE.test(cliff_months)) errors['cliff'] = true
      if (!FRACTION.test(cliff_portion)) errors['fraction'] = true
    }
  }
  if (type === 'dated') {
    const parsed = lines(vestings)
    if (!parsed.length || parsed.some(line => !VESTING.test(line))) {
      errors['vestings'] = true
    }
  }
  return Object.keys(errors).length ? errors : null
}

export function toSchedule(value: ScheduleValue): Schedule {
  switch (value.type) {
    case 'monthly':
      return {
        type: 'monthly',
        months: Number(value.months),
        ...(value.upfront.trim() && { upfront: ratio(value.upfront) }),
        ...(value.cliff_months.trim() && {
          cliff: {
            months: Number(value.cliff_months),
            portion: ratio(value.cliff_portion),
          },
        }),
      }
    case 'dated':
      return {
        type: 'dated',
        vestings: lines(value.vestings).map(line => {
          const [, date, amount] = VESTING.exec(line)!
          return { date: date!, amount: amount! }
        }) as [Vesting, ...Vesting[]],
      }
    default:
      return { type: 'immediate' }
  }
}
