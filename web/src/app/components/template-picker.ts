import { Component, computed, inject, input, resource } from '@angular/core'
import { toObservable, toSignal } from '@angular/core/rxjs-interop'
import { type FormControl, ReactiveFormsModule } from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import { agreementFieldLabel } from '@start-equity/engine/agreement-fields'
import {
  TuiInput,
  TuiLabel,
  TuiLoader,
  TuiNotification,
  TuiTextfield,
} from '@taiga-ui/core'
import { TuiChevron, TuiDataListWrapper, TuiSelect } from '@taiga-ui/kit'
import { startWith, switchMap } from 'rxjs'
import {
  ApiService,
  type SigningTemplate,
  type TemplateUse,
} from '../services/api.service'
import { SigningService } from '../services/signing.service'
import { hasDistinctOptionLabels } from './select-labels'

/** Picks a template from the signing service and shows what StartEquity makes of it. */
@Component({
  selector: 'app-template-picker',
  exportAs: 'templatePicker',
  template: `
    <tui-textfield
      tuiChevron
      [stringify]="templateName()"
      [tuiTextfieldCleaner]="false"
    >
      <label tuiLabel>{{ label() }}</label>
      @let nativePicker =
        isMobile &&
        ids().includes(chosen()) &&
        hasDistinctOptionLabels(ids(), templateName());
      @if (nativePicker) {
        <select tuiSelect [formControl]="control()" [items]="ids()"></select>
      } @else {
        <input tuiSelect [formControl]="control()" />
      }
      @if (!nativePicker) {
        <tui-data-list-wrapper *tuiDropdown [items]="ids()" />
      }
    </tui-textfield>
    @if (templates.error(); as error) {
      <div tuiNotification appearance="negative">{{ error.message }}</div>
    } @else if (reading.error(); as error) {
      <div tuiNotification appearance="negative">{{ error.message }}</div>
    } @else if (reading.isLoading()) {
      <tui-loader />
    } @else if (reading.hasValue()) {
      @let result = reading.value();
      @if ('problem' in result) {
        <div tuiNotification appearance="warning">{{ result.problem }}</div>
      } @else {
        @if (missing().length) {
          <div tuiNotification appearance="warning">
            It can’t be sent until these have a value:
            {{ missing().join(', ') }}
          </div>
        }
        <div tuiNotification appearance="info">
          StartEquity fills in {{ names(result.fills).join(', ') }}.
          @for (left of result.left; track left.id) {
            <strong>
              Left for {{ left.signer }} to fill in:
              {{ left.fields.join(', ') }}.
            </strong>
            &ngsp;
          }
          @if (result.others.length) {
            {{ kind() === 'board_consent' ? 'Signed by' : 'Also signed by' }}
            @for (signer of result.others; track $index; let last = $last) {
              {{ signer.name }} ({{
                signer.email ?? 'no email address in the template'
              }}){{ last ? '.' : ', ' }}
            }
          }
        </div>
      }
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
    ReactiveFormsModule,
    TuiChevron,
    TuiDataListWrapper,
    TuiInput,
    TuiLabel,
    TuiLoader,
    TuiNotification,
    TuiSelect,
    TuiTextfield,
  ],
})
export class TemplatePicker {
  private readonly api = inject(ApiService)

  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly hasDistinctOptionLabels = hasDistinctOptionLabels
  protected readonly templates = inject(SigningService).templates()
  private readonly byId = computed(
    () =>
      new Map(
        this.templates.hasValue()
          ? this.templates.value().map(t => [t.id, t])
          : [],
      ),
  )
  protected readonly ids = computed(() => ['', ...this.byId().keys()])
  protected readonly templateName = computed(() => {
    const byId = this.byId()
    const chosen = this.chosen()
    const reading = this.reading.hasValue() ? this.reading.value() : undefined
    const unknown =
      this.templates.isLoading() || this.reading.isLoading()
        ? 'Loading…'
        : 'Unavailable template'
    return (id: string) => {
      if (!id) return 'None'
      return (
        byId.get(id)?.name ??
        (id === chosen ? reading?.name : undefined) ??
        unknown
      )
    }
  })
  protected readonly names = (fields: string[]) =>
    fields.map(agreementFieldLabel)

  public readonly control = input.required<FormControl<string>>()
  public readonly kind = input.required<TemplateUse>()
  public readonly label = input('Agreement to sign')
  /** What the security says, once it says enough to check for missing values. */
  public readonly values = input<ReadonlyMap<string, string>>()
  public readonly amendment = input(false)

  protected readonly chosen = toSignal(
    toObservable(this.control).pipe(
      switchMap(control => control.valueChanges.pipe(startWith(control.value))),
    ),
    { initialValue: '' },
  )
  protected readonly reading = resource({
    params: () => {
      const id = this.chosen()
      return id
        ? { id, kind: this.kind(), amendment: this.amendment() }
        : undefined
    },
    loader: ({ params: { id, kind, amendment }, abortSignal }) =>
      this.api.readTemplate(id, kind, amendment, abortSignal),
  })
  protected readonly missing = computed(() => {
    const values = this.values()
    const result = this.reading.hasValue() ? this.reading.value() : undefined
    return values && result && 'fills' in result
      ? this.names(result.fills.filter(name => !values.has(name)))
      : []
  })
  /** Who signs besides a holder, once the template can be sent. */
  public readonly signers = computed(() => {
    const result = this.reading.hasValue() ? this.reading.value() : undefined
    return result && 'others' in result ? result.others : undefined
  })
  /** The chosen template, once the service has listed it. */
  public readonly template = computed((): SigningTemplate | undefined =>
    this.byId().get(this.chosen()),
  )
}
