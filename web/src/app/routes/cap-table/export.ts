import { Component, inject, linkedSignal, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import {
  REPORT_TAB_LABELS,
  REPORT_TABS,
  type ReportTab,
} from '@start-equity/engine/report'
import { TuiDay } from '@taiga-ui/cdk'
import {
  TuiButton,
  TuiCheckbox,
  type TuiDialogContext,
  TuiLabel,
  TuiNotification,
  TuiTextfield,
  TuiTitle,
} from '@taiga-ui/core'
import {
  TuiButtonLoading,
  TuiChevron,
  TuiDataListWrapper,
  TuiInputDate,
  TuiSelect,
} from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { CapTableService } from '../../services/cap-table.service'

const FORMATS = {
  xlsx: 'Excel workbook',
  csv: 'CSV, one file per tab',
  ocf: 'Open Cap Format',
} as const
type Format = keyof typeof FORMATS

@Component({
  template: `
    @let ocf = format() === 'ocf';
    <header tuiHeader>
      <h2 tuiTitle [id]="context.id">
        Export
        <span tuiSubtitle>
          @if (ocf) {
            Every record behind the cap table, to back up or move to other
            software that reads the format. Attached files aren’t included;
            download them from the Files page.
          } @else {
            The cap table as of a date. The first four tabs follow the Open Cap
            Table Coalition's OCX layout; the ledgers list every security by
            class and plan.
          }
        </span>
      </h2>
    </header>
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="download()">
      <fieldset>
        <tui-textfield
          tuiChevron
          [stringify]="formatName"
          [tuiTextfieldCleaner]="false"
        >
          <label tuiLabel>Format</label>
          @if (isMobile) {
            <select
              tuiSelect
              formControlName="format"
              [items]="formats"
            ></select>
          } @else {
            <input tuiSelect formControlName="format" />
          }
          @if (!isMobile) {
            <tui-data-list-wrapper *tuiDropdown [items]="formats" />
          }
        </tui-textfield>
        @if (!ocf) {
          <tui-textfield>
            <label tuiLabel>As of</label>
            <input tuiInputDate formControlName="asOf" />
            <tui-calendar *tuiDropdown />
          </tui-textfield>
        }
      </fieldset>
      @if (!ocf) {
        <ng-container formGroupName="tabs">
          @for (tab of tabs; track tab) {
            <label tuiLabel>
              <input type="checkbox" tuiCheckbox [formControlName]="tab" />
              {{ labels[tab] }}
            </label>
          }
        </ng-container>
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
        <button tuiButton [loading]="saving()">Download</button>
      </footer>
    </form>
  `,
  imports: [
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiCheckbox,
    TuiChevron,
    TuiDataListWrapper,
    TuiForm,
    TuiHeader,
    TuiInputDate,
    TuiLabel,
    TuiNotification,
    TuiSelect,
    TuiTextfield,
    TuiTitle,
  ],
})
class ExportDialog {
  private readonly capTable = inject(CapTableService)
  private readonly fb = inject(NonNullableFormBuilder)

  protected readonly context = injectContext<TuiDialogContext>()
  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly tabs = REPORT_TABS
  protected readonly labels = REPORT_TAB_LABELS
  protected readonly formats = Object.keys(FORMATS) as Format[]
  protected readonly formatName = (format: Format) => FORMATS[format]
  protected readonly saving = signal(false)
  protected readonly form = this.fb.group({
    asOf: [TuiDay.jsonParse(this.capTable.asOf()) as TuiDay | null],
    format: ['xlsx' as Format],
    tabs: this.fb.group(
      Object.fromEntries(REPORT_TABS.map(tab => [tab, true])) as Record<
        ReportTab,
        boolean
      >,
    ),
  })

  protected readonly format = toSignal(this.form.controls.format.valueChanges, {
    initialValue: this.form.controls.format.value,
  })
  protected readonly error = linkedSignal({
    source: this.format,
    computation: () => '',
  })

  protected async download() {
    if (this.saving()) return
    const { asOf, format, tabs } = this.form.getRawValue()
    const chosen = REPORT_TABS.filter(tab => tabs[tab])
    if (format !== 'ocf') {
      if (!asOf) return this.error.set('Choose a date')
      if (!chosen.length) return this.error.set('Choose at least one tab')
    }
    this.saving.set(true)
    this.error.set('')
    try {
      await (format === 'ocf'
        ? this.capTable.exportOcf()
        : this.capTable.exportReport(asOf!.toJSON(), chosen, format))
      this.context.$implicit.complete()
    } catch (error) {
      if (this.format() === format) this.error.set((error as Error).message)
    } finally {
      this.saving.set(false)
    }
  }
}

export const EXPORT = new PolymorpheusComponent(ExportDialog)
