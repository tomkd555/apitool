import type { ResponseDraft, SpecDraft } from '../../../../shared/spec/draft'
import { useStrings } from '@/i18n'
import { BlockErrors, Section, TextField, type Change } from './fields'
import { SchemaHeader, SchemaRow } from './SchemaRows'

/** A response: its status code and its schema. */
export function ResponseEditor({
  response,
  onChange,
  location
}: {
  response: ResponseDraft
  onChange: Change<ResponseDraft>
  location: string
}) {
  const { form } = useStrings()
  return (
    <div className="flex flex-col gap-4">
      <BlockErrors location={location} />
      <TextField
        label={form.statusCode}
        value={response.status}
        location={`${location}.status`}
        onChange={(status, key) => onChange({ ...response, status }, key)}
        className="max-w-48"
      />
      <div className="flex flex-col gap-2">
        <SchemaHeader />
        <SchemaRow
          schema={response.schema}
          onChange={(schema, key) => onChange({ ...response, schema }, key)}
          location={`${location}.schema`}
          input={false}
          depth={0}
          lead={{ fixedName: form.responseBody }}
        />
      </div>
    </div>
  )
}

/** The group Output: the response for an input the endpoint accepts and the one for an input it rejects. */
export function OutputSection({ draft, onChange }: { draft: SpecDraft; onChange: Change<SpecDraft> }) {
  const { form } = useStrings()
  const { accepted, rejected } = draft.output
  return (
    <Section title={form.output}>
      <div className="flex flex-col gap-4">
        <h3 className="text-base font-medium">{form.acceptedResponse}</h3>
        <ResponseEditor
          response={accepted}
          location="output.accepted"
          onChange={(next, key) => onChange({ ...draft, output: { ...draft.output, accepted: next } }, key)}
        />
      </div>
      <div className="flex flex-col gap-4 border-t border-border pt-6">
        <h3 className="text-base font-medium">{form.rejectedResponse}</h3>
        <ResponseEditor
          response={rejected}
          location="output.rejected"
          onChange={(next, key) => onChange({ ...draft, output: { ...draft.output, rejected: next } }, key)}
        />
      </div>
    </Section>
  )
}
