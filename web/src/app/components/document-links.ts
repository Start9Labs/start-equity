import { Component, inject, input } from '@angular/core'
import { TuiLink } from '@taiga-ui/core'
import { ApiService } from '../services/api.service'

@Component({
  selector: 'span[appDocumentLinks]',
  template: `
    @for (doc of documents(); track doc.id) {
      <span>
        <a
          tuiLink
          class="g-nowrap"
          [attr.title]="doc.name"
          [href]="api.documentUrl(doc.id)"
          [textContent]="
            documents().length > 1 ? noun() + ' ' + ($index + 1) : noun()
          "
        ></a>
      </span>
    } @empty {
      None
    }
  `,
  styles: `
    span:not(:last-child)::after {
      content: ', ';
    }
  `,
  host: { class: 'g-wrap' },
  imports: [TuiLink],
})
export class DocumentLinks {
  protected readonly api = inject(ApiService)

  public readonly documents = input.required<
    readonly { id: string; name: string }[]
  >({ alias: 'appDocumentLinks' })
  public readonly noun = input.required<string>()
}
