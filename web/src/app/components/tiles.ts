import { Component, input } from '@angular/core'
import { RouterLink } from '@angular/router'
import { TuiLink, TuiTitle } from '@taiga-ui/core'
import { TuiCardLarge } from '@taiga-ui/layout'

export interface Tile {
  label: string
  value: string
  link?: readonly string[]
}

@Component({
  selector: 'section[appTiles]',
  template: `
    @for (tile of tiles(); track tile.label) {
      <div tuiCardLarge="compact" appearance="floating">
        <span tuiTitle>
          <b>
            @if (tile.link; as link) {
              <a tuiLink [routerLink]="link">{{ tile.value }}</a>
            } @else {
              {{ tile.value }}
            }
          </b>
          <span tuiSubtitle>{{ tile.label }}</span>
        </span>
      </div>
    }
  `,
  styles: `
    :host {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
      gap: 1rem;
    }
  `,
  imports: [RouterLink, TuiCardLarge, TuiLink, TuiTitle],
})
export class Tiles {
  readonly tiles = input.required<Tile[]>({ alias: 'appTiles' })
}
