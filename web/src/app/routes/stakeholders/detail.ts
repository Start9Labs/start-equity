import { TitleCasePipe } from '@angular/common'
import { Component, computed, inject, input } from '@angular/core'
import { TuiLoader, TuiTitle, TuiIcon } from '@taiga-ui/core'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { SecuritiesTable } from '../../components/securities-table'
import { Tiles, type Tile } from '../../components/tiles'
import { formatOwnership, formatQuantity } from '../../pipes/format'
import { RelationshipPipe } from '../../pipes/labels'
import { CapTableService } from '../../services/cap-table.service'

@Component({
  template: `
    @if (stakeholder(); as stakeholder) {
      <header tuiHeader>
        <hgroup tuiTitle>
          <h2>{{ stakeholder.name.legal_name }}</h2>
          <span tuiSubtitle>
            {{ stakeholder.current_relationship | relationship }}
            · {{ stakeholder.stakeholder_type | titlecase }}
          </span>
        </hgroup>
      </header>
      <section [appTiles]="tiles()"></section>
      <div tuiCardLarge="compact" appearance="floating">
        <header tuiHeader="body-l">
          <tui-icon icon="@tui.scroll-text" />
          <h3 tuiTitle>Securities</h3>
        </header>
        <table [appSecurities]="securities()" [holder]="false"></table>
      </div>
    } @else if (service.snapshot()) {
      <tui-block-status size="l">
        <h2>No such stakeholder</h2>
      </tui-block-status>
    } @else if (service.error(); as error) {
      <tui-block-status size="l">
        <h2>The cap table couldn't be computed</h2>
        <span>{{ error }}</span>
      </tui-block-status>
    } @else {
      <tui-loader size="l" />
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }
  `,
  imports: [
    TuiIcon,
    RelationshipPipe,
    SecuritiesTable,
    Tiles,
    TitleCasePipe,
    TuiBlockStatus,
    TuiCardLarge,
    TuiHeader,
    TuiLoader,
    TuiTitle,
  ],
})
export default class StakeholderDetail {
  protected readonly service = inject(CapTableService)

  readonly id = input.required<string>()

  protected readonly stakeholder = computed(() =>
    this.service.stakeholders().get(this.id()),
  )

  protected readonly securities = computed(() =>
    [...(this.service.snapshot()?.securities.values() ?? [])]
      .filter(security => security.stakeholderId === this.id())
      .sort((a, b) => a.date.localeCompare(b.date)),
  )

  protected readonly tiles = computed((): Tile[] => {
    const holding = this.service.snapshot()?.holdings.get(this.id())
    if (!holding) return []
    return [
      ...[...holding.stock].map(([classId, shares]) => ({
        label: this.service.stockClasses().get(classId)?.name ?? classId,
        value: formatQuantity(shares),
      })),
      ...(holding.equityCompensation.isZero()
        ? []
        : [
            {
              label: 'Awards outstanding',
              value: formatQuantity(holding.equityCompensation),
            },
            {
              label: 'Awards vested',
              value: formatQuantity(holding.equityCompensationVested),
            },
          ]),
      ...(holding.warrants.isZero()
        ? []
        : [{ label: 'Warrants', value: formatQuantity(holding.warrants) }]),
      ...[...holding.convertibles].map(([currency, amount]) => ({
        label: `Convertibles (${currency})`,
        value: formatQuantity(amount),
      })),
      { label: 'Fully diluted', value: formatQuantity(holding.fullyDiluted) },
      { label: 'Ownership', value: formatOwnership(holding.ownership) },
    ]
  })
}
