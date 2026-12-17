import {
  booleanAttribute,
  Component,
  computed,
  inject,
  input,
} from '@angular/core'
import { ratioConversionRight } from '@start-equity/engine'
import { TuiDataList, TuiDialogService } from '@taiga-ui/core'
import { EVENT, type EventKind } from '../../components/event'
import { OBJECT_FORM } from '../../components/object-form'
import { CapTableService } from '../../services/cap-table.service'

@Component({
  selector: 'app-class-actions',
  template: `
    <tui-data-list size="s">
      @if (withEdit()) {
        <button tuiOption (click)="edit()">Edit</button>
      }
      @if (stockClass(); as stockClass) {
        <button tuiOption (click)="record('split')">Split</button>
        <button tuiOption (click)="record('authorized', authorized())">
          Authorized shares
        </button>
        @if (ratioRight(stockClass)) {
          <button tuiOption (click)="record('ratio')">Conversion ratio</button>
        }
      }
    </tui-data-list>
  `,
  imports: [TuiDataList],
})
export class ClassActions {
  private readonly dialogs = inject(TuiDialogService)
  private readonly service = inject(CapTableService)

  protected readonly stockClass = computed(() =>
    this.service.stockClasses().get(this.classId()),
  )
  protected readonly authorized = computed(() => {
    const authorized = this.service
      .snapshot()
      ?.stockClasses.get(this.classId())?.authorized
    return authorized === undefined || typeof authorized === 'string'
      ? undefined
      : authorized.toFixed()
  })
  protected readonly ratioRight = ratioConversionRight

  public readonly classId = input.required<string>()
  public readonly withEdit = input(false, { transform: booleanAttribute })

  protected edit() {
    this.dialogs
      .open(OBJECT_FORM, { data: { kind: 'stockClass', id: this.classId() } })
      .subscribe()
  }

  protected record(kind: EventKind, current?: string) {
    this.dialogs
      .open(EVENT, {
        data: {
          kind,
          id: this.classId(),
          name: this.stockClass()?.name ?? '',
          current,
        },
      })
      .subscribe()
  }
}
