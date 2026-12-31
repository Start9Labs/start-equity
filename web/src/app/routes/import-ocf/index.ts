import {
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core'
import { FormsModule } from '@angular/forms'
import { Router } from '@angular/router'
import {
  acceptAtIssuance,
  readOcf,
  snapshot,
  unaccepted,
} from '@start-equity/engine'
import {
  TuiButton,
  TuiCheckbox,
  TuiIcon,
  TuiLabel,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiButtonLoading, TuiFiles } from '@taiga-ui/kit'
import { TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { QuantityPipe } from '../../pipes/format'
import { ApiService } from '../../services/api.service'
import { CapTableService } from '../../services/cap-table.service'
import { unzipOcf } from '../../services/ocf-zip'

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

@Component({
  template: `
    @let basedOn = capTable.packageSeq();
    <header tuiHeader>
      <hgroup tuiTitle>
        <h1>Import an OCF package</h1>
        <p tuiSubtitle>
          A zipped Open Cap Format package, such as StartEquity's own export.
        </p>
      </hgroup>
    </header>

    <section tuiCardLarge="compact" appearance="floating">
      <header tuiHeader="body-l">
        <tui-icon icon="@tui.package" />
        <hgroup tuiTitle>
          <h2>Package</h2>
          <p tuiSubtitle>The zip of its manifest and the files it lists.</p>
        </hgroup>
      </header>
      @if (file(); as picked) {
        <tui-file [file]="picked" (remove)="pick(null)" />
      } @else {
        <label tuiInputFiles>
          <input
            tuiInputFiles
            accept=".zip"
            [disabled]="reading()"
            [ngModel]="null"
            (ngModelChange)="pick($event)"
          />
          <ng-template>
            @if (reading()) {
              Reading the package…
            } @else {
              Drop the
              <b>.zip</b>
              here, or click to browse
            }
          </ng-template>
        </label>
      }
      @if (error(); as error) {
        <div tuiNotification appearance="negative">{{ error }}</div>
      }
      @if (opened(); as o) {
        <div tuiNotification appearance="positive">
          {{ o.package.issuer.legal_name }} as of {{ o.asOf }}:
          {{ o.package.stakeholders.length }} stakeholders,
          {{ o.package.transactions.length }} transactions,
          {{ o.totals.outstanding | quantity }} shares outstanding,
          {{ o.totals.fullyDiluted | quantity }} fully diluted.
        </div>
        @if (basedOn === undefined) {
          @if (capTable.error()) {
            <div tuiNotification appearance="negative">
              Couldn't check the current cap table. Reload and try again.
            </div>
          } @else {
            <div tuiNotification>Checking the current cap table…</div>
          }
        } @else if (basedOn !== null) {
          <div tuiNotification appearance="warning">
            This replaces the cap table. The current one stays saved as an
            earlier version.
          </div>
        }
        @if (unaccepted()) {
          <label tuiLabel>
            <input type="checkbox" tuiCheckbox [(ngModel)]="acceptAll" />
            Record the {{ unaccepted() }} securities with no acceptance as
            accepted on their issue dates. Leave this off for any that are still
            waiting for their holder.
          </label>
        }
      }
      <footer>
        <button
          tuiButton
          type="button"
          [disabled]="!opened() || basedOn === undefined"
          [loading]="saving()"
          (click)="save(basedOn)"
        >
          Import
        </button>
      </footer>
    </section>
  `,
  imports: [
    FormsModule,
    QuantityPipe,
    TuiButton,
    TuiButtonLoading,
    TuiCardLarge,
    TuiCheckbox,
    TuiFiles,
    TuiHeader,
    TuiIcon,
    TuiLabel,
    TuiNotification,
    TuiTitle,
  ],
})
export default class ImportOcf {
  private readonly api = inject(ApiService)
  private readonly router = inject(Router)
  protected readonly capTable = inject(CapTableService)

  protected readonly file = signal<File | null>(null)
  protected readonly reading = signal(false)
  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly opened = signal<
    | (ReturnType<typeof readOcf> & {
        totals: ReturnType<typeof snapshot>['totals']
      })
    | null
  >(null)
  protected readonly unaccepted = computed(() => {
    const pkg = this.opened()?.package
    return pkg ? unaccepted(pkg).length : 0
  })
  protected readonly acceptAll = linkedSignal({
    source: this.opened,
    computation: () => false,
  })

  protected async pick(file: File | null): Promise<void> {
    this.file.set(file)
    this.opened.set(null)
    this.error.set('')
    if (!file) return
    this.reading.set(true)
    try {
      const read = readOcf(
        await unzipOcf(new Uint8Array(await file.arrayBuffer())),
      )
      if (this.file() !== file) return
      this.opened.set({
        ...read,
        totals: snapshot(read.package, read.asOf).totals,
      })
    } catch (error) {
      if (this.file() === file) this.error.set(message(error))
    } finally {
      this.reading.set(false)
    }
  }

  protected async save(basedOn: number | null | undefined): Promise<void> {
    const opened = this.opened()
    if (basedOn === undefined || !opened || this.saving()) return
    this.error.set('')
    this.saving.set(true)
    const pkg = this.acceptAll()
      ? acceptAtIssuance(opened.package)
      : opened.package
    try {
      const { seq } = await this.api.savePackage(
        pkg,
        `Imported from an OCF package as of ${opened.asOf}`,
        basedOn,
      )
      this.capTable.acceptReplacement(pkg, seq)
      await this.router.navigate(['/cap-table'], {
        queryParams: { asOf: opened.asOf },
      })
    } catch (error) {
      this.error.set(`The package was not imported: ${message(error)}`)
    } finally {
      this.saving.set(false)
    }
  }
}
