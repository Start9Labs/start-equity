import { Component, input } from '@angular/core'
import { RouterLink } from '@angular/router'
import { TuiLink, TuiTitle } from '@taiga-ui/core'
import {
  TuiCardLarge,
  tuiCardOptionsProvider,
  TuiHeader,
  TuiList,
} from '@taiga-ui/layout'

/** One attribute; an empty value is unset. */
export interface InfoRow {
  label: string
  value: string
  /** Stable identity when labels can repeat. */
  key?: string
  link?: readonly string[]
}

export interface InfoGroup {
  heading: string
  rows: InfoRow[]
}

/** An object's attributes as key/value rows, grouped under subheadings. */
@Component({
  selector: 'section[appInfoCard]',
  template: `
    @for (group of groups(); track group.heading) {
      <header tuiHeader="body-l">
        <h3 tuiTitle>{{ group.heading }}</h3>
      </header>
      <dl tuiList="m">
        @for (row of group.rows; track row.key ?? 'label:' + row.label) {
          <dt>{{ row.label }}</dt>
          <dd>
            @if (row.link && row.value) {
              <a tuiLink [routerLink]="row.link">{{ row.value }}</a>
            } @else {
              {{ row.value || '—' }}
            }
          </dd>
        }
      </dl>
    }
  `,
  styles: `
    dl {
      grid-template-columns: min(12rem, 40%) minmax(0, 1fr);
      overflow-wrap: anywhere;
    }
  `,
  providers: [
    tuiCardOptionsProvider({ space: 'compact', appearance: 'floating' }),
  ],
  hostDirectives: [TuiCardLarge],
  imports: [RouterLink, TuiHeader, TuiLink, TuiList, TuiTitle],
})
export class InfoCard {
  public readonly groups = input.required<InfoGroup[]>({ alias: 'appInfoCard' })
}
