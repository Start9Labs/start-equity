import { Directive } from '@angular/core'

/** StartEquity's mark, beside its name. */
@Directive({
  selector: 'img[appLogo]',
  host: { src: 'assets/logo.svg', alt: '', width: '24', height: '24' },
})
export class Logo {}
