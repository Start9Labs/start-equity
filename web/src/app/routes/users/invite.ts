import { Component, inject, signal } from '@angular/core'
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop'
import {
  type AbstractControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
} from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import type { Stakeholder } from '@start-equity/engine'
import { tuiMarkControlAsTouchedAndValidate } from '@taiga-ui/cdk'
import {
  TuiButton,
  type TuiDialogContext,
  TuiError,
  TuiFilterByInputPipe,
  TuiIcon,
  TuiInput,
  TuiLoader,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
  tuiValidationErrorsProvider,
} from '@taiga-ui/core'
import {
  TuiButtonLoading,
  TuiChevron,
  TuiComboBox,
  TuiCopy,
  TuiDataListWrapper,
  TuiSelect,
} from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { map } from 'rxjs'
import {
  ApiService,
  type Invitation,
  type Role,
  type User,
} from '../../services/api.service'
import { CapTableService } from '../../services/cap-table.service'
import { UsersService } from '../../services/users.service'
import { email, required } from '../../components/validators'

const ROLES: Record<Role, string> = {
  holder: 'Holder: sees their own equity',
  viewer: 'Viewer: reads the whole cap table',
  admin: 'Admin: manages the cap table and users',
}

/** The stakeholder's own email in OCF, if it has one. */
const emailOf = ({ contact_info, primary_contact }: Stakeholder) =>
  contact_info?.emails?.[0]?.email_address ??
  primary_contact?.emails?.[0]?.email_address ??
  ''

@Component({
  template: `
    @if (sent(); as sent) {
      <header tuiHeader>
        <h2 tuiTitle [id]="context.id">
          {{
            context.data.reset
              ? 'Reset link ready'
              : context.data.unlink
                ? 'Password link ready'
                : 'Invitation ready'
          }}
        </h2>
      </header>
      <form tuiForm="m" (submit.prevent)="context.completeWith(true)">
        @let until =
          'The link works once, until ' + sent.expiresAt.slice(0, 10) + '.';
        @if (sent.emailed) {
          <div tuiNotification appearance="positive">
            Emailed to
            {{
              (context.data.resend ?? context.data.reset ?? context.data.unlink)
                ?.username ?? form.controls.email.value
            }}.
            {{ until }}
          </div>
        } @else if (sent.emailError) {
          <div tuiNotification appearance="negative">
            The email could not be sent: {{ sent.emailError }}. Send them the
            link yourself. {{ until }}
          </div>
        } @else {
          <div tuiNotification>
            Email is not set up on this server, so send them the link yourself.
            {{ until }}
          </div>
        }
        <tui-textfield>
          <label tuiLabel>
            {{
              context.data.reset
                ? 'Reset link'
                : context.data.unlink
                  ? 'Password link'
                  : 'Invitation link'
            }}
          </label>
          <input tuiInput [readonly]="true" [value]="sent.inviteUrl" />
          <tui-icon tuiCopy />
        </tui-textfield>
        <footer>
          <button tuiButton>Done</button>
        </footer>
      </form>
    } @else if (
      context.data.resend || context.data.reset || context.data.unlink
    ) {
      <header tuiHeader>
        <h2 tuiTitle [id]="context.id">
          {{
            context.data.reset
              ? 'Reset password'
              : context.data.unlink
                ? 'Turn off single sign-on'
                : 'New invitation link'
          }}
        </h2>
      </header>
      @if (error(); as error) {
        <div tuiNotification appearance="negative">{{ error }}</div>
      } @else {
        <tui-loader />
      }
    } @else {
      <header tuiHeader>
        <h2 tuiTitle [id]="context.id">Invite to StartEquity</h2>
      </header>
      <form tuiForm="m" [formGroup]="form" (submit.prevent)="invite()">
        @if (!context.data.stakeholder) {
          <tui-textfield
            tuiChevron
            [stringify]="role"
            [tuiTextfieldCleaner]="false"
          >
            <label tuiLabel>Role</label>
            @if (isMobile) {
              <select tuiSelect formControlName="role" [items]="roles"></select>
            } @else {
              <input tuiSelect formControlName="role" />
            }
            @if (!isMobile) {
              <tui-data-list-wrapper *tuiDropdown [items]="roles" />
            }
          </tui-textfield>
          @if (holder()) {
            <tui-textfield tuiChevron [stringify]="name">
              <label tuiLabel>Stakeholder</label>
              <input tuiComboBox formControlName="stakeholder" />
              <tui-data-list-wrapper
                *tuiDropdown
                [items]="users.unlinkedStakeholders() | tuiFilterByInput"
              />
            </tui-textfield>
            <tui-error formControlName="stakeholder" />
          }
        }
        <tui-textfield>
          <label tuiLabel>Email</label>
          <input
            tuiInput
            type="email"
            autocomplete="off"
            formControlName="email"
          />
        </tui-textfield>
        <tui-error formControlName="email" />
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
          <button tuiButton [loading]="loading()">Invite</button>
        </footer>
      </form>
    }
  `,
  providers: [
    tuiValidationErrorsProvider({
      required: 'Stakeholder is required',
    }),
  ],
  imports: [
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiChevron,
    TuiComboBox,
    TuiCopy,
    TuiDataListWrapper,
    TuiError,
    TuiFilterByInputPipe,
    TuiForm,
    TuiHeader,
    TuiIcon,
    TuiInput,
    TuiLoader,
    TuiNotification,
    TuiSelect,
    TuiTextfield,
    TuiTitle,
  ],
})
class Invite {
  private readonly api = inject(ApiService)
  private readonly capTable = inject(CapTableService)
  private readonly openingPackageSeq = this.capTable.packageSeq()

  protected readonly users = inject(UsersService)
  protected readonly context = injectContext<
    TuiDialogContext<
      boolean,
      {
        stakeholder: Stakeholder | null
        resend?: User
        reset?: User
        unlink?: User
      }
    >
  >()
  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly roles = Object.keys(ROLES) as Role[]
  protected readonly role = (role: Role) => ROLES[role]
  protected readonly name = (stakeholder: Stakeholder) =>
    stakeholder.name.legal_name
  protected readonly loading = signal(false)
  protected readonly error = signal('')
  protected readonly sent = signal<Invitation | null>(null)
  protected readonly form = inject(NonNullableFormBuilder).group({
    role: ['holder' as Role],
    stakeholder: [
      this.context.data.stakeholder,
      (control: AbstractControl<Stakeholder | null>) =>
        control.parent?.value.role === 'holder' && !control.value
          ? { required: true }
          : null,
    ],
    email: [
      this.context.data.stakeholder
        ? emailOf(this.context.data.stakeholder)
        : '',
      [required('Email'), email('Email')],
    ],
  })
  protected readonly holder = toSignal(
    this.form.controls.role.valueChanges.pipe(map(role => role === 'holder')),
    { initialValue: true },
  )

  constructor() {
    const { resend, reset, unlink } = this.context.data
    if (resend) void this.send(() => this.api.reinvite(resend.id))
    if (reset) void this.send(() => this.api.resetPassword(reset.id))
    if (unlink) void this.send(() => this.api.unlinkSso(unlink.id))
    this.form.controls.stakeholder.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(stakeholder => {
        if (stakeholder && !this.form.controls.email.dirty) {
          this.form.controls.email.setValue(emailOf(stakeholder))
        }
      })
  }

  protected async invite() {
    tuiMarkControlAsTouchedAndValidate(this.form)
    if (this.form.invalid) return
    const { role, stakeholder, email } = this.form.getRawValue()
    if (role !== 'holder') {
      await this.send(() => this.api.invite({ email, role }))
      return
    }
    const packageSeq = this.context.data.stakeholder
      ? this.openingPackageSeq
      : this.capTable.packageSeq()
    if (packageSeq == null || !stakeholder) {
      this.error.set('Select a stakeholder from the current cap table')
      return
    }
    await this.send(() =>
      this.api.invite({
        email,
        role,
        stakeholderId: stakeholder.id,
        packageSeq,
      }),
    )
  }

  private async send(request: () => Promise<Invitation>) {
    this.loading.set(true)
    this.error.set('')
    try {
      this.sent.set(await request())
      void this.users.refresh()
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.loading.set(false)
    }
  }
}

export const INVITE = new PolymorpheusComponent(Invite)
