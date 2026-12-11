import { Component, inject, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { Router } from '@angular/router'
import { readOcf, snapshot } from '@start-equity/engine'
import { TuiButton, TuiIcon, TuiNotification, TuiTitle } from '@taiga-ui/core'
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
        @if (capTable.package()) {
          <div tuiNotification appearance="warning">
            This replaces the cap table. The current one stays saved as an
            earlier version.
          </div>
        }
      }
      <footer>
        <button
          tuiButton
          type="button"
          [disabled]="!opened()"
          [loading]="saving()"
          (click)="save()"
        >
          Import
        </button>
      </footer>
    </section>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }
  `,
  imports: [
    FormsModule,
    QuantityPipe,
    TuiButton,
    TuiButtonLoading,
    TuiCardLarge,
    TuiFiles,
    TuiHeader,
    TuiIcon,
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

  protected async save(): Promise<void> {
    const opened = this.opened()
    if (!opened || this.saving()) return
    this.error.set('')
    this.saving.set(true)
    try {
      const state = await this.api.savePackage(
        opened.package,
        `Imported from an OCF package as of ${opened.asOf}`,
      )
      this.capTable.acceptPackage(opened.package, state.seq)
      this.capTable.observeImport(state)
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
