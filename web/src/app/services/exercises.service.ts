import { computed, inject, resource, Service } from '@angular/core'
import {
  exerciseTermsKey,
  type ExerciseRequest,
  type ExerciseTerms,
} from '@start-equity/engine'
import { ApiService } from './api.service'
import { CapTableService } from './cap-table.service'
import { SessionService } from './session.service'

/** Exercise requests: a holder's own, or every one for admins and viewers. */
@Service()
export class ExercisesService {
  private readonly api = inject(ApiService)
  private readonly capTable = inject(CapTableService)
  private readonly session = inject(SessionService)

  private readonly list = resource({
    params: () => {
      const role = this.session.user()?.role
      return role && { role, seq: this.capTable.packageSeq() }
    },
    loader: ({ params }) =>
      params.role === 'holder' ? this.api.myExercises() : this.api.exercises(),
  })

  readonly requests = computed((): ExerciseRequest[] =>
    this.list.hasValue() ? this.list.value() : [],
  )
  readonly error = this.list.error
  readonly loading = this.list.isLoading
  /** The newest request for a security. */
  latest(securityId: string): ExerciseRequest | undefined {
    return this.requests().find(r => r.securityId === securityId)
  }

  async request(
    securityId: string,
    quantity: string,
    payment: string,
    terms: ExerciseTerms,
    basedOn: number,
  ) {
    await this.api.requestExercise(
      securityId,
      quantity,
      payment,
      exerciseTermsKey(terms),
      basedOn,
    )
    this.list.reload()
  }

  async reject(id: number, reason: string) {
    await this.api.rejectExercise(id, reason)
    this.list.reload()
  }
}
