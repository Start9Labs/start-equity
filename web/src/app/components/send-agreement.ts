import { Component, inject, signal } from '@angular/core'
import { FormControl, ReactiveFormsModule } from '@angular/forms'
import type { SecurityKind } from '@start-equity/engine'
import type { AgreementChange } from '@start-equity/engine/agreement-fields'
import {
  TuiButton,
  type TuiDialogContext,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiButtonLoading } from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { SigningService } from '../services/signing.service'
import { TemplatePicker } from './template-picker'

/** Picks the agreement to send an unaccepted security's holder, or the amendment of a signed one. Completes with true once asked for. */
@Component({
  template: `
    <header tuiHeader>
      <h2 tuiTitle [id]="context.id">
        {{ context.data.changes ? 'Send an amendment' : 'Send to sign' }}
        <span tuiSubtitle>
          {{
            context.data.changes
              ? 'The security keeps its terms and its acceptance while the amendment is unsigned.'
              : 'The holder accepts by signing it.'
          }}
        </span>
      </h2>
    </header>
    <form tuiForm="m" (submit.prevent)="submit(picker)">
      <app-template-picker
        #picker="templatePicker"
        [changes]="context.data.changes"
        [control]="control"
        [kind]="context.data.kind"
        [label]="
          context.data.changes ? 'Amendment to sign' : 'Agreement to sign'
        "
        [values]="context.data.values"
      />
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
        <button tuiButton [disabled]="!picker.template()" [loading]="saving()">
          Send
        </button>
      </footer>
    </form>
  `,
  imports: [
    ReactiveFormsModule,
    TemplatePicker,
    TuiButton,
    TuiButtonLoading,
    TuiForm,
    TuiHeader,
    TuiNotification,
    TuiTitle,
  ],
})
class SendAgreementDialog {
  private readonly signing = inject(SigningService)

  protected readonly context = injectContext<
    TuiDialogContext<
      boolean,
      {
        securityId: string
        kind: SecurityKind
        values: ReadonlyMap<string, string> | undefined
        changes?: readonly AgreementChange[]
      }
    >
  >()
  protected readonly control = new FormControl('', { nonNullable: true })
  protected readonly saving = signal(false)
  protected readonly error = signal('')

  protected async submit(picker: TemplatePicker) {
    const template = picker.template()
    if (this.saving() || !template) return
    this.saving.set(true)
    this.error.set('')
    try {
      await this.signing.send(this.context.data.securityId, template)
      this.context.completeWith(true)
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.saving.set(false)
    }
  }
}

export const SEND_AGREEMENT = new PolymorpheusComponent(SendAgreementDialog)
