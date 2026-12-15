import { Component, inject, signal } from '@angular/core'
import {
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms'
import type { Stakeholder } from '@start-equity/engine'
import { tuiMarkControlAsTouchedAndValidate } from '@taiga-ui/cdk'
import {
  TuiButton,
  type TuiDialogContext,
  TuiError,
  TuiFilterByInputPipe,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
  tuiValidationErrorsProvider,
} from '@taiga-ui/core'
import {
  TuiButtonLoading,
  TuiChevron,
  TuiComboBox,
  TuiDataListWrapper,
} from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import type { User } from '../../services/api.service'
import { CapTableService } from '../../services/cap-table.service'
import { UsersService } from '../../services/users.service'

@Component({
  template: `
    <header tuiHeader>
      <hgroup tuiTitle>
        <h2 [id]="context.id">Link to a stakeholder</h2>
        <p tuiSubtitle>
          {{ context.data.username }} can view and accept their own securities
          and request exercises, without changing roles.
        </p>
      </hgroup>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="link()">
      <tui-textfield tuiChevron [stringify]="name">
        <label tuiLabel>Stakeholder</label>
        <input tuiComboBox formControlName="stakeholder" />
        <tui-data-list-wrapper
          *tuiDropdown
          [items]="users.unlinkedStakeholders() | tuiFilterByInput"
        />
      </tui-textfield>
      <tui-error formControlName="stakeholder" />
      @if (error(); as error) {
        <div tuiNotification appearance="negative">{{ error }}</div>
      }
      <footer>
        <button
          tuiButton
          appearance="flat"
          type="button"
          (click)="context.$implicit.complete()"
        >
          Cancel
        </button>
        <button tuiButton [loading]="loading()">Link</button>
      </footer>
    </form>
  `,
  providers: [tuiValidationErrorsProvider({ required: 'Required' })],
  imports: [
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiChevron,
    TuiComboBox,
    TuiDataListWrapper,
    TuiError,
    TuiFilterByInputPipe,
    TuiForm,
    TuiHeader,
    TuiNotification,
    TuiTextfield,
    TuiTitle,
  ],
})
class Link {
  private readonly packageSeq = inject(CapTableService).packageSeq()

  protected readonly users = inject(UsersService)
  protected readonly context = injectContext<TuiDialogContext<void, User>>()
  protected readonly name = (stakeholder: Stakeholder) =>
    stakeholder.name.legal_name
  protected readonly loading = signal(false)
  protected readonly error = signal('')
  protected readonly form = inject(NonNullableFormBuilder).group({
    stakeholder: [null as Stakeholder | null, Validators.required],
  })

  protected async link() {
    tuiMarkControlAsTouchedAndValidate(this.form)
    const { stakeholder } = this.form.getRawValue()
    if (!stakeholder || this.packageSeq == null) return
    this.loading.set(true)
    this.error.set('')
    try {
      await this.users.link(this.context.data, stakeholder.id, this.packageSeq)
      this.context.$implicit.complete()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.loading.set(false)
    }
  }
}

export const LINK = new PolymorpheusComponent(Link)
