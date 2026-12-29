import { Component, inject, input } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { ActivatedRoute, Router } from '@angular/router'
import { TUI_DEFAULT_MATCHER } from '@taiga-ui/cdk'
import { TuiInput, TuiTextfield } from '@taiga-ui/core'

/** The first search term when a link repeats the query parameter. */
export const searchText = (
  value: string | readonly string[] | undefined,
): string => (typeof value === 'string' ? value : (value?.[0] ?? ''))

/** Whether any of the texts contains the search, ignoring case. */
export function matches(
  search: string,
  ...texts: (string | null | undefined)[]
): boolean {
  const query = search.trim()
  return (
    !query || texts.some(text => !!text && TUI_DEFAULT_MATCHER(text, query))
  )
}

@Component({
  selector: 'app-search',
  template: `
    <tui-textfield iconStart="@tui.search">
      <input
        tuiInput
        placeholder="Search"
        aria-label="Search"
        [ngModel]="q()"
        (ngModelChange)="update($event)"
      />
    </tui-textfield>
  `,
  styles: `
    :host {
      display: block;
      inline-size: min(16rem, 40vw);
    }

    :host-context(tui-root._mobile) {
      flex: 1 1 10rem;
      inline-size: auto;
    }
  `,
  imports: [FormsModule, TuiInput, TuiTextfield],
})
export class Search {
  private readonly router = inject(Router)
  private readonly route = inject(ActivatedRoute)

  public readonly q = input('')

  protected update(q: string) {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { q: q || null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
      scroll: 'manual',
    })
  }
}
