import { emptyResponse, emptySchema, type HeaderDraft, type NamedResponseDraft, type ResponseDraft, type SpecDraft } from '../../../../shared/spec/draft'
import { useStrings } from '@/i18n'
import { withContentType, withHeaders, withOthers, withText } from './edits'
import { ActionButton, BlockErrors, RemoveButton, Section, TextField, useNewRow, type Change } from './fields'
import { SchemaHeader, SchemaRow } from './SchemaRows'

/** A response: its status code, its content type, its description, its headers and the schema of its body. */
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
  const row = useNewRow()
  const headers = response.headers ?? []
  const setHeaders = (next: HeaderDraft[], key?: string) => onChange(withHeaders(response, next), key)
  const addHeader = () => {
    row.mark(headers.length)
    setHeaders([...headers, { name: '', required: true, schema: emptySchema() }])
  }
  return (
    <div className="flex flex-col gap-4">
      <BlockErrors location={location} />
      <div className="flex flex-wrap items-start gap-2">
        <TextField
          label={form.statusCode}
          value={response.status}
          location={`${location}.status`}
          onChange={(status, key) => onChange({ ...response, status }, key)}
          className="w-48"
        />
        <TextField
          label="contentType"
          value={response.contentType ?? ''}
          location={`${location}.contentType`}
          onChange={(contentType, key) => onChange(withContentType(response, contentType), key)}
          className="w-72"
        />
        <TextField
          label="description"
          value={response.description ?? ''}
          location={`${location}.description`}
          onChange={(description, key) => onChange(withText(response, 'description', description), key)}
          className="min-w-48 flex-1"
        />
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-medium">{form.locations.header}</h4>
          <ActionButton onClick={addHeader}>{form.addRow}</ActionButton>
        </div>
        <BlockErrors location={`${location}.headers`} />
        {headers.length > 0 && <SchemaHeader />}
        {headers.map((header, index) => {
          const at = `${location}.headers.${header.name}`
          const set = (next: HeaderDraft, key?: string) => setHeaders(headers.map((entry, i) => (i === index ? next : entry)), key)
          return (
            <SchemaRow
              key={index}
              schema={header.schema}
              onChange={(schema, key) => set({ ...header, schema }, key)}
              location={`${at}.schema`}
              input={false}
              depth={0}
              lead={{
                name: { value: header.name, location: at, coalesceKey: `${location}.headers[${index}]`, onChange: (name, key) => set({ ...header, name }, key) },
                required: { checked: header.required, location: `${at}.required`, onChange: (required) => set({ ...header, required }) },
                onRemove: () => setHeaders(headers.filter((_, i) => i !== index)),
                firstField: row.ref(index)
              }}
            />
          )
        })}
      </div>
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

/** The group Output: the response for an input the endpoint accepts, the one for an input it rejects, and the responses under names of the reader's own. */
export function OutputSection({ draft, onChange }: { draft: SpecDraft; onChange: Change<SpecDraft> }) {
  const { form } = useStrings()
  const row = useNewRow()
  const { accepted, rejected } = draft.output
  const others = draft.output.others ?? []
  const setOthers = (next: NamedResponseDraft[], key?: string) => onChange(withOthers(draft, next), key)
  const add = () => {
    row.mark(others.length)
    setOthers([...others, { name: '', ...emptyResponse() }])
  }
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
      {others.map((other, index) => {
        const at = `output.${other.name}`
        const set = (next: NamedResponseDraft, key?: string) => setOthers(others.map((entry, i) => (i === index ? next : entry)), key)
        return (
          <div key={index} className="flex flex-col gap-4 border-t border-border pt-6">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <TextField
                label={form.physicalName}
                value={other.name}
                location={at}
                coalesceKey={`output.others[${index}]`}
                onChange={(name, key) => set({ ...other, name }, key)}
                className="max-w-xs flex-1"
                inputRef={row.ref(index)}
              />
              <RemoveButton
                name={other.name === '' ? form.physicalName : other.name}
                onClick={() => setOthers(others.filter((_, i) => i !== index))}
              />
            </div>
            <ResponseEditor response={other} location={at} onChange={(next, key) => set({ name: other.name, ...next }, key)} />
          </div>
        )
      })}
      <ActionButton onClick={add}>{form.addResponse}</ActionButton>
    </Section>
  )
}
