import { Validators, type ValidatorFn } from '@angular/forms'
import { TuiValidationError } from '@taiga-ui/cdk'

const refusing =
  (check: ValidatorFn, message: string): ValidatorFn =>
  control => {
    const errors = check(control)
    return errors
      ? Object.fromEntries(
          Object.keys(errors).map(key => [
            key,
            new TuiValidationError(message),
          ]),
        )
      : null
  }

/** For `[tuiValidator]`: refuses the control with the engine's problem, if any. */
export const engineValidator =
  (problem?: string): ValidatorFn =>
  () =>
    problem ? { engine: new TuiValidationError(problem) } : null

export const required = (label: string) =>
  refusing(Validators.required, `${label} is required`)

export const email = (label: string) =>
  refusing(Validators.email, `${label} must be an email address`)

export const minLength = (label: string, length: number) =>
  refusing(
    Validators.minLength(length),
    `${label} must be at least ${length} characters`,
  )

export const pattern = (label: string, regex: RegExp, what: string) =>
  refusing(Validators.pattern(regex), `${label} must be ${what}`)
