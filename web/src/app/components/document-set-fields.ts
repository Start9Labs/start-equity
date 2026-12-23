import { Component, computed, inject, input } from '@angular/core'
import {
  type FormControl,
  type FormRecord,
  NonNullableFormBuilder,
  ReactiveFormsModule,
} from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import type { SecurityKind } from '@start-equity/engine'
import {
  customFieldLabel,
  isCustomField,
} from '@start-equity/engine/document-fields'
import { TuiMapperPipe, TuiValidator } from '@taiga-ui/cdk'
import { TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core'
import { TuiChevron, TuiDataListWrapper, TuiSelect } from '@taiga-ui/kit'
import { TuiForm } from '@taiga-ui/layout'
import { DocumentSetsService } from '../services/document-sets.service'
import { hasDistinctOptionLabels } from './select-labels'
import { engineValidator } from './validators'

/** The chosen set and a control for each custom field its templates have named. */
export const documentSetControls = (
  fb: NonNullableFormBuilder,
  setId: string,
  customFields: Readonly<Record<string, string>>,
) => ({
  document_set_id: fb.control(setId),
  custom_fields: fb.record<string>({ ...customFields }),
})

/** The custom fields a set's templates name, each once. */
export const customFieldsOf = (
  sets: DocumentSetsService,
  setId: string,
): string[] => [
  ...new Set(
    (sets.byId().get(setId)?.files ?? [])
      .flatMap(file => file.fields)
      .filter(isCustomField),
  ),
]

/** Chooses a document set for one kind of security and fills in its custom fields. */
@Component({
  selector: '[appDocumentSetFields]',
  template: `
    <tui-textfield
      tuiChevron
      [stringify]="setName"
      [tuiTextfieldCleaner]="false"
    >
      <label tuiLabel>Document set</label>
      @let nativePicker =
        isMobile && hasDistinctOptionLabels(setIds(), setName);
      @if (nativePicker) {
        <select
          tuiSelect
          [formControl]="setControl()"
          [items]="setIds()"
        ></select>
      } @else {
        <input tuiSelect [formControl]="setControl()" />
      }
      @if (!nativePicker) {
        <tui-data-list-wrapper *tuiDropdown [items]="setIds()" />
      }
    </tui-textfield>
    @for (field of customFields(); track field.name) {
      <tui-textfield>
        <label tuiLabel>{{ field.label }}</label>
        <input
          tuiInput
          [formControl]="field.control"
          [tuiValidator]="
            (field.control.value.trim() ? '' : field.label + ' is required')
              | tuiMapper: validator
          "
        />
      </tui-textfield>
      <tui-error [formControl]="field.control" />
    }
  `,
  hostDirectives: [{ directive: TuiForm, inputs: ['tuiForm'] }],
  imports: [
    ReactiveFormsModule,
    TuiChevron,
    TuiDataListWrapper,
    TuiError,
    TuiInput,
    TuiLabel,
    TuiMapperPipe,
    TuiSelect,
    TuiTextfield,
    TuiValidator,
  ],
})
export class DocumentSetFields {
  private readonly sets = inject(DocumentSetsService)
  private readonly fb = inject(NonNullableFormBuilder)

  protected readonly isMobile = inject(WA_IS_MOBILE)
  protected readonly hasDistinctOptionLabels = hasDistinctOptionLabels
  protected readonly validator = engineValidator

  protected readonly setIds = computed(() => [
    '',
    ...(this.sets.sets() ?? [])
      .filter(set => set.kind === this.kind())
      .map(set => set.id),
  ])
  protected readonly setName = (id: string) =>
    id ? (this.sets.byId().get(id)?.name ?? 'Deleted set') : 'None'

  protected readonly customFields = computed(() => {
    const record = this.record()
    return customFieldsOf(this.sets, this.setId()).map(name => {
      if (!record.contains(name))
        record.addControl(name, this.fb.control(''), { emitEvent: false })
      return {
        name,
        label: customFieldLabel(name),
        control: record.controls[name]!,
      }
    })
  })

  public readonly kind = input.required<SecurityKind>({
    alias: 'appDocumentSetFields',
  })
  public readonly setControl = input.required<FormControl<string>>()
  public readonly record = input.required<FormRecord<FormControl<string>>>()
  /** The chosen set, as the form's value signal has it. */
  public readonly setId = input.required<string>()
}
