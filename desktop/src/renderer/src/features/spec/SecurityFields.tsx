import { useId } from 'react'
import {
  API_KEY_PLACES,
  emptyScheme,
  FLOWS,
  HTTP_SCHEMES,
  SCHEME_TYPES,
  type FlowDraft,
  type ScopeDraft,
  type SecurityDraft,
  type SpecDraft
} from '../../../../shared/spec/draft'
import { useStrings } from '@/i18n'
import { cn } from '@/lib/utils'
import { changeSchemeType, toggleFlow, withSecurity } from './edits'
import { ActionButton, BlockErrors, CheckField, LABEL_HIDDEN, RemoveButton, SelectField, TextField, useNewRow, type Change } from './fields'

const options = (values: readonly string[]) => values.map((value) => ({ value, label: value }))
const TYPE_OPTIONS = options(SCHEME_TYPES)
const PLACE_OPTIONS = options(API_KEY_PLACES)
const HTTP_OPTIONS = options(HTTP_SCHEMES)
/** The URL keys that each flow needs. */
const FLOW_URLS: Record<FlowDraft['name'], ReadonlyArray<'authorizationUrl' | 'tokenUrl'>> = {
  implicit: ['authorizationUrl'],
  password: ['tokenUrl'],
  clientCredentials: ['tokenUrl'],
  authorizationCode: ['authorizationUrl', 'tokenUrl']
}

/** A list of texts under the key `name`, such as `tags`: one field for each member. */
export function TextListField({
  name,
  members,
  onChange,
  location
}: {
  name: string
  members: string[]
  onChange: Change<string[]>
  location: string
}) {
  const { form } = useStrings()
  const id = useId()
  const row = useNewRow()
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-2">
      <p id={id} className="text-sm font-medium">
        {name}
      </p>
      <BlockErrors location={location} />
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        {members.map((member, index) => (
          <div key={index} className="flex items-start gap-1">
            <TextField
              label={`${name} ${index + 1}`}
              value={member}
              location={`${location}[${index}]`}
              onChange={(next, key) => onChange(members.map((entry, i) => (i === index ? next : entry)), key)}
              className={cn(LABEL_HIDDEN, 'w-36')}
              inputRef={row.ref(index)}
            />
            <RemoveButton name={member === '' ? `${name} ${index + 1}` : member} onClick={() => onChange(members.filter((_, i) => i !== index))} />
          </div>
        ))}
        <ActionButton
          onClick={() => {
            row.mark(members.length)
            onChange([...members, ''])
          }}
        >
          {form.addValue}
        </ActionButton>
      </div>
    </div>
  )
}

/** One flow of an `oauth2` scheme: the URLs it needs, `refreshUrl` and the scopes it offers. */
function FlowFields({ flow, onChange, location }: { flow: FlowDraft; onChange: Change<FlowDraft>; location: string }) {
  const { form } = useStrings()
  const row = useNewRow()
  const setScopes = (scopes: ScopeDraft[], key?: string) => onChange({ ...flow, scopes }, key)
  return (
    <div className="flex flex-col gap-2 pl-6">
      <BlockErrors location={location} />
      <div className="flex flex-wrap items-start gap-4">
        {[...FLOW_URLS[flow.name], 'refreshUrl' as const].map((key) => (
          <TextField
            key={key}
            label={key}
            value={flow[key]}
            location={`${location}.${key}`}
            onChange={(url, coalesceKey) => onChange({ ...flow, [key]: url }, coalesceKey)}
            className="min-w-48 flex-1"
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="text-sm font-medium">scopes</h5>
        <ActionButton
          onClick={() => {
            row.mark(flow.scopes.length)
            setScopes([...flow.scopes, { name: '', description: '' }])
          }}
        >
          {form.addRow}
        </ActionButton>
      </div>
      <BlockErrors location={`${location}.scopes`} />
      {flow.scopes.map((scope, index) => {
        const at = `${location}.scopes.${scope.name}`
        const set = (next: ScopeDraft, key?: string) => setScopes(flow.scopes.map((entry, i) => (i === index ? next : entry)), key)
        return (
          <div key={index} className="flex flex-wrap items-start gap-2">
            <TextField
              label={form.physicalName}
              value={scope.name}
              location={at}
              coalesceKey={`${location}.scopes[${index}]`}
              onChange={(name, key) => set({ ...scope, name }, key)}
              className="w-48"
              inputRef={row.ref(index)}
            />
            <TextField
              label="description"
              value={scope.description}
              location={`${at}.description`}
              coalesceKey={`${location}.scopes[${index}].description`}
              onChange={(description, key) => set({ ...scope, description }, key)}
              className="min-w-48 flex-1"
            />
            <RemoveButton name={scope.name === '' ? form.physicalName : scope.name} onClick={() => setScopes(flow.scopes.filter((_, i) => i !== index))} />
          </div>
        )
      })}
    </div>
  )
}

/** One scheme: `id`, `type` and the keys of that type. */
function SchemeFields({
  scheme,
  onChange,
  onRemove,
  location,
  idRef
}: {
  scheme: SecurityDraft
  onChange: Change<SecurityDraft>
  onRemove: () => void
  location: string
  idRef: (element: HTMLElement | null) => void
}) {
  const scoped = scheme.type === 'oauth2' || scheme.type === 'openIdConnect'
  return (
    <div className="flex flex-col gap-4 border-t border-border pt-4">
      <BlockErrors location={location} />
      <div className="flex flex-wrap items-end gap-4">
        <TextField label="id" value={scheme.id} location={`${location}.id`} onChange={(id, key) => onChange({ ...scheme, id }, key)} className="min-w-36 flex-1" inputRef={idRef} />
        <SelectField
          label="type"
          value={scheme.type}
          options={TYPE_OPTIONS}
          location={`${location}.type`}
          onChange={(type) => onChange(changeSchemeType(scheme, type as SecurityDraft['type']))}
          className="min-w-36 flex-1"
        />
        <RemoveButton name={scheme.id === '' ? 'id' : scheme.id} onClick={onRemove} />
      </div>
      {scheme.type === 'apiKey' && (
        <div className="flex flex-wrap items-start gap-4">
          <SelectField
            label="in"
            value={scheme.in}
            options={PLACE_OPTIONS}
            location={`${location}.in`}
            onChange={(place) => onChange({ ...scheme, in: place as SecurityDraft['in'] })}
            className="min-w-36 flex-1"
          />
          <TextField label="name" value={scheme.name} location={`${location}.name`} onChange={(name, key) => onChange({ ...scheme, name }, key)} className="min-w-36 flex-1" />
        </div>
      )}
      {scheme.type === 'http' && (
        <div className="flex flex-wrap items-start gap-4">
          <SelectField
            label="scheme"
            value={scheme.scheme}
            options={HTTP_OPTIONS}
            location={`${location}.scheme`}
            onChange={(next) => onChange({ ...scheme, scheme: next as SecurityDraft['scheme'] })}
            className="min-w-36 flex-1"
          />
          <TextField
            label="bearerFormat"
            value={scheme.bearerFormat}
            location={`${location}.bearerFormat`}
            onChange={(bearerFormat, key) => onChange({ ...scheme, bearerFormat }, key)}
            className="min-w-36 flex-1"
          />
        </div>
      )}
      {scheme.type === 'oauth2' && (
        <div className="flex flex-col gap-2">
          <h4 className="text-sm font-medium">flows</h4>
          <BlockErrors location={`${location}.flows`} />
          {FLOWS.map((name) => {
            const flow = scheme.flows.find((entry) => entry.name === name)
            const at = `${location}.flows.${name}`
            return (
              <div key={name} className="flex flex-col gap-2">
                <CheckField label={name} checked={flow !== undefined} location={at} onChange={(checked) => onChange({ ...scheme, flows: toggleFlow(scheme.flows, name, checked) })} />
                {flow && <FlowFields flow={flow} location={at} onChange={(next, key) => onChange({ ...scheme, flows: scheme.flows.map((entry) => (entry.name === name ? next : entry)) }, key)} />}
              </div>
            )
          })}
        </div>
      )}
      {scheme.type === 'openIdConnect' && (
        <TextField
          label="openIdConnectUrl"
          value={scheme.openIdConnectUrl}
          location={`${location}.openIdConnectUrl`}
          onChange={(openIdConnectUrl, key) => onChange({ ...scheme, openIdConnectUrl }, key)}
        />
      )}
      {scoped && <TextListField name="scopes" members={scheme.scopes} location={`${location}.scopes`} onChange={(scopes, key) => onChange({ ...scheme, scopes }, key)} />}
    </div>
  )
}

/** The schemes of `security`, any one of which grants access to the endpoint. */
export function SecurityFields({ draft, onChange }: { draft: SpecDraft; onChange: Change<SpecDraft> }) {
  const { form } = useStrings()
  const row = useNewRow()
  const schemes = draft.security ?? []
  const set = (next: SecurityDraft[], key?: string) => onChange(withSecurity(draft, next), key)
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-medium">security</h3>
        <ActionButton
          onClick={() => {
            row.mark(schemes.length)
            set([...schemes, emptyScheme()])
          }}
        >
          {form.addRow}
        </ActionButton>
      </div>
      <BlockErrors location="security" />
      {schemes.map((scheme, index) => (
        <SchemeFields
          key={index}
          scheme={scheme}
          location={`security[${index}]`}
          idRef={row.ref(index)}
          onChange={(next, key) => set(schemes.map((entry, i) => (i === index ? next : entry)), key)}
          onRemove={() => set(schemes.filter((_, i) => i !== index))}
        />
      ))}
    </div>
  )
}
