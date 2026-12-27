import { Component, computed, inject } from '@angular/core'
import { Router, RouterOutlet } from '@angular/router'
import { TuiRoot } from '@taiga-ui/core'
import { TuiProgress } from '@taiga-ui/kit'
import { Update } from './components/update'

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, TuiProgress, TuiRoot, Update],
  template: `
    <tui-root>
      <router-outlet />
      <app-update />
      @if (navigating()) {
        <progress tuiProgressBar size="xs" aria-label="Loading page"></progress>
      }
    </tui-root>
  `,
  styles: `
    :host {
      height: 100%;
      display: block;
    }

    tui-root {
      height: 100%;
      padding: env(safe-area-inset-top) env(safe-area-inset-right)
        env(safe-area-inset-bottom) env(safe-area-inset-left);
      box-sizing: border-box;
    }

    progress {
      position: fixed;
      inset-block-start: env(safe-area-inset-top);
      inset-inline: 0;
      z-index: 2;
      // Quick navigations finish before it shows.
      transition: opacity 0.15s 0.15s;

      @starting-style {
        opacity: 0;
      }

      // Easing would hold the moving part out of view at both ends.
      &:indeterminate {
        animation-duration: 1.5s;
        animation-timing-function: linear;
      }
    }
  `,
})
export class App {
  private readonly router = inject(Router)
  protected readonly navigating = computed(
    () => !!this.router.currentNavigation(),
  )
}
