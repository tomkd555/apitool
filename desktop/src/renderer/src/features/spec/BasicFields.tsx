import { METHODS, type SpecDraft } from '../../../../shared/spec/draft'
import { useStrings } from '@/i18n'
import { Section, SelectField, TextField, type Change } from './fields'

const METHOD_OPTIONS = METHODS.map((method) => ({ value: method, label: method }))
const COMBINATION_OPTIONS = [
  { value: '2', label: '2' },
  { value: '3', label: '3' }
]

/** The category of the endpoint itself: `endpoint`, `method`, `path` and `combination`. */
export function BasicFields({ draft, onChange }: { draft: SpecDraft; onChange: Change<SpecDraft> }) {
  const { form } = useStrings()
  return (
    <Section title={form.basic}>
      <div className="flex flex-wrap gap-4">
        <TextField
          label="endpoint"
          value={draft.endpoint}
          location="endpoint"
          hint={form.endpointHint}
          onChange={(endpoint, key) => onChange({ ...draft, endpoint }, key)}
          className="min-w-48 flex-1"
        />
        <SelectField
          label="method"
          value={draft.method}
          options={METHOD_OPTIONS}
          location="method"
          onChange={(method) => onChange({ ...draft, method: method as SpecDraft['method'] })}
          className="min-w-36 flex-1"
        />
      </div>
      <div className="flex flex-wrap gap-4">
        <TextField
          label="path"
          value={draft.path}
          location="path"
          hint={form.pathHint}
          onChange={(path, key) => onChange({ ...draft, path }, key)}
          className="min-w-48 flex-1"
        />
        <SelectField
          label={form.combination}
          value={draft.combination}
          options={COMBINATION_OPTIONS}
          location="combination"
          onChange={(combination) => onChange({ ...draft, combination: combination as SpecDraft['combination'] })}
          className="min-w-36 flex-1"
        />
      </div>
    </Section>
  )
}
