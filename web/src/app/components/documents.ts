import {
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
  targetReference,
  type DocumentTarget,
} from '@start-equity/engine'
import { TuiTable } from '@taiga-ui/addon-table'
import {
  TuiButton,
  TuiDialogService,
  TuiIcon,
  TuiLink,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import { TUI_CONFIRM, TuiFiles } from '@taiga-ui/kit'
import {
  TuiCardLarge,
  tuiCardOptionsProvider,
  TuiHeader,
} from '@taiga-ui/layout'
import { filter } from 'rxjs'
import { ApiService } from '../services/api.service'
import { CapTableService } from '../services/cap-table.service'
import { SessionService } from '../services/session.service'

/** Attaching and removing documents, with the progress and error a view shows. */
@Injectable()
export class DocumentActions {
  private readonly capTable = inject(CapTableService)
  private readonly dialogs = inject(TuiDialogService)

  readonly busy = signal(false)
  readonly error = signal('')

  async attach(target: DocumentTarget, picked: File | File[] | null) {
    const files = [picked ?? []].flat()
    const pkg = this.capTable.package()
    const ref = pkg && targetReference(pkg, target)
    if (this.busy() || !files.length || !ref) return
    this.busy.set(true)
    this.error.set('')
    try {
      await this.capTable.attach(
        files.map(file => ({ file, path: file.name, related: [ref] })),
      )
    } catch (error) {
      this.error.set((error as Error).message)
    } finally {
      this.busy.set(false)
    }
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
      .subscribe(() => {
        this.error.set('')
        void this.capTable
          .removeDocument(id, basedOn)
          .catch((error: Error) => this.error.set(error.message))
      })
  }
}

/** The documents attached to one object; admins attach and remove them here. */
@Component({
  selector: 'app-documents',
  template: `
    <header tuiHeader="body-l">
      <tui-icon icon="@tui.paperclip" />
      <h3 tuiTitle>{{ title() }}</h3>
    </header>
    @if (documents().length) {
      <table tuiTable class="g-table">
        <tbody>
          @for (doc of documents(); track doc.id) {
            <tr>
              <td tuiTd>
                <a tuiLink [href]="api.documentUrl(doc.id)">{{ doc.name }}</a>
              </td>
              @if (admin()) {
                <td tuiTd class="actions">
                  <button
                    tuiIconButton
                    appearance="flat-grayscale"
                    size="xs"
                    iconStart="@tui.trash"
                    type="button"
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
    @if (admin()) {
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
    :host._empty {
      display: none;
    }

    .actions {
      inline-size: 1%;
      text-align: end;
    }
  `,
  host: { '[class._empty]': '!documents().length && !admin()' },
  providers: [
    DocumentActions,
    tuiCardOptionsProvider({ space: 'compact', appearance: 'floating' }),
  ],
  hostDirectives: [TuiCardLarge],
  imports: [
    FormsModule,
    TuiButton,
    TuiFiles,
    TuiHeader,
    TuiIcon,
    TuiLink,
    TuiNotification,
    TuiTable,
    TuiTitle,
  ],
})
export class Documents {
  private readonly capTable = inject(CapTableService)
  private readonly session = inject(SessionService)

  protected readonly api = inject(ApiService)
  protected readonly maxDocumentBytes = MAX_DOCUMENT_BYTES
  protected readonly actions = inject(DocumentActions)
  protected readonly admin = computed(
    () => this.session.user()?.role === 'admin',
  )
  protected readonly documents = computed(() =>
    this.capTable.documents(this.target()),
  )

  public readonly target = input.required<DocumentTarget>()
  public readonly title = input('Documents')
}
