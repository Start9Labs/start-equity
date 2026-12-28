import {
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core'
import { toObservable, toSignal } from '@angular/core/rxjs-interop'
import {
  FormArray,
  FormControl,
  FormsModule,
  ReactiveFormsModule,
} from '@angular/forms'
import { MAX_DOCUMENT_BYTES } from '@start-equity/engine'
import { approvesOwnGrant } from '@start-equity/engine/board-consent'
import { TuiDay, tuiMarkControlAsTouchedAndValidate } from '@taiga-ui/cdk'
import {
  TuiButton,
  TuiCheckbox,
  type TuiDialogContext,
  TuiError,
  TuiInput,
  TuiLabel,
  TuiLoader,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
} from '@taiga-ui/core'
import {
  TuiButtonLoading,
  TuiFiles,
  TuiInputDate,
  TuiSegmented,
} from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { startWith, switchMap } from 'rxjs'
import { TemplatePicker } from '../../components/template-picker'
import { email, required } from '../../components/validators'
import {
  ApiService,
  type BoardRequest,
  type Draft,
} from '../../services/api.service'
import { CapTableService } from '../../services/cap-table.service'
import { DraftsService } from '../../services/drafts.service'
import { SigningService } from '../../services/signing.service'

/** Sends drafts to whoever must approve them, or records an approval given elsewhere. */
@Component({
  template: `
    <header tuiHeader>
      <h2 tuiTitle [id]="context.id">
        Get board approval
        <span tuiSubtitle>
          For {{ count }} draft{{ count === 1 ? '' : 's' }}. You issue them
          afterwards.
        </span>
      </h2>
    </header>
    <form tuiForm="m" (submit.prevent)="submit()">
      <tui-segmented [(activeItemIndex)]="mode">
        <button type="button">Send for signature</button>
        <button type="button">Record an approval</button>
      </tui-segmented>
      @if (mode() === 0) {
        @if (signing.service()) {
          <app-template-picker
            #picker="templatePicker"
            kind="board_consent"
            label="Consent to sign"
            [control]="template"
          />
          @for (name of unaddressed(); track name) {
            @let control = emails().controls[$index]!;
            <label tuiLabel>
              {{ name }}’s email
              <tui-textfield>
                <input
                  tuiInput
                  type="email"
                  autocomplete="email"
                  [formControl]="control"
                />
              </tui-textfield>
            </label>
            <tui-error [formControl]="control" />
          }
          @if (picker.signers(); as signers) {
            <label tuiLabel>
              <input
                type="checkbox"
                tuiCheckbox
                name="whole"
                [(ngModel)]="whole"
              />
              {{
                signers.length === 1
                  ? 'Nobody else’s approval is needed'
                  : 'These ' +
                    signers.length +
                    ' signers are everyone whose approval is needed'
              }}
            </label>
          }
          @if (own(); as names) {
            <div tuiNotification appearance="warning">
              {{ names }} would approve a grant of their own. Check that they
              may.
            </div>
          }
          <div tuiNotification appearance="info">
            The drafts are approved once every signer has signed.
          </div>
        } @else if (signing.service() === undefined) {
          <tui-loader />
        } @else {
          <div tuiNotification appearance="info">
            Connect Documenso or DocuSeal under Documents → Templates to send a
            consent. You can still record an approval given elsewhere.
          </div>
        }
      } @else {
        <tui-textfield>
          <label tuiLabel>Approved on</label>
          <input tuiInputDate [formControl]="approvedOn" [max]="today" />
          <tui-calendar *tuiDropdown />
        </tui-textfield>
        @if (file(); as chosen) {
          <tui-files>
            <tui-file [file]="chosen" (remove)="file.set(null)" />
          </tui-files>
        } @else {
          <label tuiInputFiles>
            <input
              tuiInputFiles
              accept=".pdf"
              name="file"
              [maxFileSize]="maxFileSize"
              [(ngModel)]="file"
            />
            <ng-template>
              Drop the signed consent or minutes here, or choose a PDF
              (optional)
            </ng-template>
          </label>
        }
      }
      @if (replaces) {
        <div tuiNotification appearance="warning">
          This replaces the approval some of these drafts already have.
        </div>
      }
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
        <button tuiButton [disabled]="!ready()" [loading]="saving()">
          {{ mode() === 0 ? 'Send' : 'Record' }}
        </button>
      </footer>
    </form>
  `,
  imports: [
    FormsModule,
    ReactiveFormsModule,
    TemplatePicker,
    TuiButton,
    TuiButtonLoading,
    TuiCheckbox,
    TuiError,
    TuiFiles,
    TuiForm,
    TuiHeader,
    TuiInput,
    TuiInputDate,
    TuiLabel,
    TuiLoader,
    TuiNotification,
    TuiSegmented,
    TuiTextfield,
    TuiTitle,
  ],
})
class BoardApproval {
  private readonly api = inject(ApiService)
  private readonly drafts = inject(DraftsService)
  private readonly capTable = inject(CapTableService)
  private readonly picker = viewChild(TemplatePicker)

  protected readonly signing = inject(SigningService)
  protected readonly context =
    injectContext<TuiDialogContext<boolean, readonly Draft[]>>()
  protected readonly count = this.context.data.length
  protected readonly replaces = this.context.data.some(
    ({ board }) => board?.state === 'approved',
  )
  protected readonly today = TuiDay.currentUtc()
  protected readonly maxFileSize = MAX_DOCUMENT_BYTES
  /** Recording comes first only when nothing can be sent. */
  protected readonly mode = linkedSignal(() =>
    this.signing.service() === null ? 1 : 0,
  )
  protected readonly template = new FormControl('', { nonNullable: true })
  protected readonly approvedOn = new FormControl<TuiDay | null>(null)
  private readonly date = toSignal(this.approvedOn.valueChanges)
  protected readonly file = signal<File | null>(null)
  /** The signers confirmed as everyone needed, unconfirmed when the template changes. */
  protected readonly whole = linkedSignal({
    source: () => this.picker()?.signers(),
    computation: () => false,
  })
  protected readonly unaddressed = computed(() =>
    (this.picker()?.signers() ?? [])
      .filter(({ email }) => email === null)
      .map(({ name }) => name),
  )
  protected readonly emails = computed(
    () =>
      new FormArray(
        this.unaddressed().map(
          name =>
            new FormControl('', {
              nonNullable: true,
              validators: [
                required(`${name}’s email`),
                email(`${name}’s email`),
              ],
            }),
        ),
      ),
  )
  private readonly entered = toSignal(
    toObservable(this.emails).pipe(
      switchMap(emails => emails.valueChanges.pipe(startWith(emails.value))),
    ),
    { initialValue: [] },
  )
  private readonly signers = computed(() => {
    const names = this.unaddressed()
    const entered = this.entered()
    return this.picker()
      ?.signers()
      ?.map(({ name, email }) =>
        email === null
          ? {
              name,
              email: entered[names.indexOf(name)] ?? '',
              enteredEmail: true as const,
            }
          : { name, email },
      )
  })
  /** Signers who receive one of these grants. */
  protected readonly own = computed(() => {
    const pkg = this.capTable.package()
    const signers = this.signers()
    return pkg && signers
      ? approvesOwnGrant(
          pkg,
          this.context.data.map(({ fields }) => fields),
          signers,
        ).join(', ')
      : ''
  })
  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly ready = computed(() =>
    this.mode() === 0
      ? this.whole() && !!this.picker()?.template()
      : !!this.date(),
  )

  protected async submit() {
    if (this.saving() || !this.ready()) return
    if (this.mode() === 0 && this.emails().invalid) {
      tuiMarkControlAsTouchedAndValidate(this.emails())
      return
    }
    this.saving.set(true)
    this.error.set('')
    try {
      await this.drafts.requestApproval(this.context.data, await this.request())
      this.context.completeWith(true)
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.saving.set(false)
    }
  }

  private async request(): Promise<BoardRequest> {
    if (this.mode() === 0)
      return {
        template: this.template.value,
        signers: this.signers() ?? [],
      }
    const approvedOn = this.approvedOn.value!.toJSON()
    const file = this.file()
    if (!file) return { approvedOn }
    const { md5 } = await this.api.uploadFile(file)
    return { approvedOn, document: { name: file.name, md5 } }
  }
}

export const BOARD_APPROVAL = new PolymorpheusComponent(BoardApproval)
