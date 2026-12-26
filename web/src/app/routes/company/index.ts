import { Component, computed, inject } from '@angular/core'
import { objectFields, type DocumentTarget } from '@start-equity/engine'
import {
  TuiButton,
  TuiDialogService,
  TuiLoader,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiBlockStatus, TuiHeader } from '@taiga-ui/layout'
import { Documents } from '../../components/documents'
import { InfoCard, type InfoGroup } from '../../components/info-card'
import { OBJECT_FORM } from '../../components/object-form'
import { formatAuthorized, formatQuantity } from '../../pipes/format'
import { CapTableService } from '../../services/cap-table.service'
import { SessionService } from '../../services/session.service'

@Component({
  template: `
    @if (service.package(); as pkg) {
      <header tuiHeader>
        <h2 tuiTitle>{{ pkg.issuer.legal_name }}</h2>
        @if (admin()) {
          <aside tuiAccessories>
            <button tuiButton appearance="secondary" size="s" (click)="edit()">
              Edit
            </button>
          </aside>
        }
      </header>
      <section [appInfoCard]="info()"></section>
      <app-documents title="Documents" [target]="company" />
    } @else if (service.error(); as error) {
      <tui-block-status size="l">
        <h2>The cap table couldn't be loaded</h2>
        <span>{{ error }}</span>
      </tui-block-status>
    } @else {
      <tui-loader size="l" />
    }
  `,
  imports: [
    Documents,
    InfoCard,
    TuiBlockStatus,
    TuiButton,
    TuiHeader,
    TuiLoader,
    TuiTitle,
  ],
})
export default class Company {
  private readonly dialogs = inject(TuiDialogService)
  private readonly session = inject(SessionService)

  protected readonly service = inject(CapTableService)
  protected readonly admin = computed(
    () => this.session.user()?.role === 'admin',
  )
  protected readonly company: DocumentTarget = { kind: 'issuer' }
  protected readonly info = computed((): InfoGroup[] => {
    const pkg = this.service.package()
    const state = this.service.snapshot()
    if (!pkg) return []
    return [
      ...(state
        ? [
            {
              heading: `As of ${this.service.asOf()}`,
              rows: [
                {
                  label: 'Authorized shares',
                  value:
                    state.issuerAuthorized === undefined
                      ? ''
                      : formatAuthorized(state.issuerAuthorized),
                },
                {
                  label: 'Shares outstanding',
                  value: formatQuantity(state.totals.outstanding),
                },
              ],
            },
          ]
        : []),
      {
        heading: 'Company',
        rows: objectFields(pkg, 'issuer', pkg.issuer.id).map(
          ({ label, value }) => ({ label, value }),
        ),
      },
    ]
  })

  protected edit() {
    this.dialogs.open(OBJECT_FORM, { data: { kind: 'issuer' } }).subscribe()
  }
}
