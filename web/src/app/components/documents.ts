import {
  booleanAttribute,
  Component,
  computed,
  inject,
  Injectable,
  input,
  signal,
} from '@angular/core'
import { FormsModule } from '@angular/forms'
import {
  MAX_DOCUMENT_BYTES,
  type DocumentTarget,
  type ObjectReference,
} from '@start-equity/engine'
import { TuiTable } from '@taiga-ui/addon-table'
import {
  TuiButton,
  type TuiDialogContext,
  TuiDialogService,
  TuiIcon,
  TuiLink,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import { TUI_CONFIRM, TuiButtonLoading, TuiFade, TuiFiles } from '@taiga-ui/kit'
import {
  TuiCardLarge,
  tuiCardOptionsProvider,
  TuiHeader,
} from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { filter } from 'rxjs'
import { ActionService } from '../services/action.service'
import { ApiService } from '../services/api.service'
import { CapTableService } from '../services/cap-table.service'
import { SessionService } from '../services/session.service'

/** Attaching and removing documents, with the progress and error a view shows. */
@Injectable()
export class DocumentActions {
  private readonly capTable = inject(CapTableService)
  private readonly dialogs = inject(TuiDialogService)
  private readonly action = inject(ActionService)

  readonly busy = signal(false)
  readonly error = signal('')

  async attach(target: DocumentTarget, picked: File | File[] | null) {
    const files = [picked ?? []].flat()
    if (this.busy() || !files.length) return
    this.busy.set(true)
    this.error.set('')
    try {
      await this.capTable.attachTo(target, files)
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.busy.set(false)
    }
  }

  removing(id: string) {
    return this.action.pending(['remove-document', id])
  }

  remove(id: string) {
    const basedOn = this.capTable.packageSeq()
    if (basedOn == null) return
    this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: 'Remove this document?',
        size: 's',
        data: {
          content:
            'It is no longer attached, and the change log records its removal.',
          yes: 'Remove',
          no: 'Keep',
          appearance: ['primary-destructive', 'flat'],
        },
      })
      .pipe(filter(Boolean))
      .subscribe(() =>
        this.action.run(['remove-document', id], () =>
          this.capTable.removeDocument(id, basedOn),
        ),
      )
  }
}

/** A target's documents to download; unless read-only, admins remove them and attach more. */
@Component({
  selector: 'app-document-list',
  template: `
    @if (documents().length) {
      <table tuiTable class="g-table">
        <tbody>
          @for (doc of documents(); track doc.id) {
            <tr>
              <td tuiTd>
                <a tuiFade tuiLink [href]="api.documentUrl(doc.id)">
                  {{ doc.name }}
                </a>
              </td>
              @if (editable()) {
                <td tuiTd class="actions">
                  <button
                    tuiIconButton
                    appearance="flat-grayscale"
                    size="xs"
                    iconStart="@tui.trash"
                    type="button"
                    [loading]="actions.removing(doc.id)"
                    (click)="actions.remove(doc.id)"
                  >
                    Remove
                  </button>
                </td>
              }
            </tr>
          }
        </tbody>
      </table>
    }
    @if (editable()) {
      <label tuiInputFiles>
        <input
          #picker="ngModel"
          tuiInputFiles
          multiple
          [disabled]="actions.busy()"
          [maxFileSize]="maxDocumentBytes"
          [ngModel]="null"
          (ngModelChange)="
            actions.attach(target(), $event);
            picker.control.setValue(null, { emitViewToModelChange: false })
          "
        />
        <ng-template>
          {{
            actions.busy() ? 'Attaching…' : 'Drop files here, or choose them'
          }}
        </ng-template>
      </label>
    }
    @if (actions.error(); as error) {
      <div tuiNotification appearance="negative">{{ error }}</div>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--t-space, 1rem);
    }

    .actions {
      inline-size: 1%;
      text-align: end;
    }
  `,
  providers: [DocumentActions],
  imports: [
    FormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiFade,
    TuiFiles,
    TuiLink,
    TuiNotification,
    TuiTable,
  ],
})
export class DocumentList {
  private readonly capTable = inject(CapTableService)
  private readonly session = inject(SessionService)

  protected readonly api = inject(ApiService)
  protected readonly maxDocumentBytes = MAX_DOCUMENT_BYTES
  protected readonly actions = inject(DocumentActions)
  protected readonly editable = computed(
    () => !this.readOnly() && this.session.user()?.role === 'admin',
  )
  protected readonly documents = computed(() =>
    this.capTable.documents(this.target()),
  )

  public readonly target = input.required<DocumentTarget>()
  public readonly readOnly = input(false)
}

/** The documents attached to one object; unless read-only, admins attach and remove them here. */
@Component({
  selector: 'app-documents',
  template: `
    <header tuiHeader="body-l">
      <tui-icon icon="@tui.paperclip" />
      <h3 tuiTitle>{{ title() }}</h3>
    </header>
    <app-document-list [target]="target()" [readOnly]="readOnly()" />
  `,
  styles: `
    :host._empty {
      display: none;
    }
  `,
  host: { '[class._empty]': 'empty()' },
  providers: [
    tuiCardOptionsProvider({ space: 'compact', appearance: 'floating' }),
  ],
  hostDirectives: [TuiCardLarge],
  imports: [DocumentList, TuiHeader, TuiIcon, TuiTitle],
})
export class Documents {
  private readonly capTable = inject(CapTableService)
  private readonly session = inject(SessionService)

  protected readonly empty = computed(
    () =>
      (this.readOnly() || this.session.user()?.role !== 'admin') &&
      !this.capTable.documents(this.target()).length,
  )

  public readonly target = input.required<DocumentTarget>()
  public readonly title = input('Documents')
  public readonly readOnly = input(false, { transform: booleanAttribute })
}

/** One transaction's documents in a dialog, titled by what the transaction is. */
@Component({
  template: `
    <header tuiHeader>
      <hgroup tuiTitle>
        <h2 [id]="context.id">Documents</h2>
        <p tuiSubtitle>{{ context.data.label }}</p>
      </hgroup>
    </header>
    <app-document-list [target]="context.data.target" />
  `,
  imports: [DocumentList, TuiHeader, TuiTitle],
})
class DocumentsDialog {
  protected readonly context =
    injectContext<
      TuiDialogContext<void, { label: string; target: DocumentTarget }>
    >()
}

export const DOCUMENTS = new PolymorpheusComponent(DocumentsDialog)

/** A transaction's document count, which opens its documents; for admins, an attach button when it has none. */
@Component({
  selector: 'app-transaction-documents',
  template: `
    @if (count(); as count) {
      <button
        tuiButton
        appearance="flat"
        size="xs"
        iconStart="@tui.paperclip"
        [attr.aria-label]="count + (count === 1 ? ' document' : ' documents')"
        (click)="open()"
      >
        {{ count }}
      </button>
    } @else if (admin() && count() === 0) {
      <button
        tuiIconButton
        appearance="flat"
        size="xs"
        iconStart="@tui.paperclip"
        (click)="open()"
      >
        Attach documents
      </button>
    }
  `,
  imports: [TuiButton],
})
export class TransactionDocuments {
  private readonly capTable = inject(CapTableService)
  private readonly session = inject(SessionService)
  private readonly dialogs = inject(TuiDialogService)

  protected readonly admin = computed(
    () => this.session.user()?.role === 'admin',
  )
  protected readonly count = computed(() =>
    this.capTable.transactionDocumentCount(this.transaction()),
  )

  public readonly transaction = input.required<{
    id: string
    objectType: ObjectReference['object_type']
  }>()
  public readonly label = input.required<string>()

  protected open() {
    this.dialogs
      .open(DOCUMENTS, {
        data: {
          label: this.label(),
          target: { kind: 'transaction', transactionId: this.transaction().id },
        },
      })
      .subscribe()
  }
}
