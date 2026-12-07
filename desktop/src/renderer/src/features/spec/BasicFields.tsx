import { LANGS } from '../../../../shared/api'
import { METHODS, PLATFORMS, REQUEST_TYPES, type SpecDraft } from '../../../../shared/spec/draft'
import { useStrings } from '@/i18n'
import { LANG_LABELS } from '@/lib/lang-labels'
import { withEndpointDeprecated, withRequestType, withServers, withTags, withText } from './edits'
import { CheckField, optionsOf, Section, SelectField, TextAreaField, TextField, type Change } from './fields'
import { SecurityFields, TextListField } from './SecurityFields'

const METHOD_OPTIONS = optionsOf(METHODS)
const PLATFORM_LABELS: Record<(typeof PLATFORMS)[number], string> = {
  'aws-lambda': 'AWS Lambda',
  'azure-functions': 'Azure Functions',
  'google-cloud-functions': 'Google Cloud Run functions'
}
const COMBINATION_OPTIONS = [
  { value: '2', label: '2' },
  { value: '3', label: '3' }
]
const LANGUAGE_OPTIONS = LANGS.map((lang) => ({ value: lang, label: LANG_LABELS[lang] }))
const PLATFORM_OPTIONS = PLATFORMS.map((platform) => ({ value: platform, label: PLATFORM_LABELS[platform] }))
const REQUEST_TYPE_OPTIONS = optionsOf(REQUEST_TYPES)

/** The draft with `language` set, or without the key when the select is back at "not selected". */
function withLanguage(draft: SpecDraft, language: SpecDraft['language'] | ''): SpecDraft {
  const { language: _before, ...rest } = draft
  return language === '' || language === undefined ? rest : { ...rest, language }
}

/** The same for `platform`. */
function withPlatform(draft: SpecDraft, platform: SpecDraft['platform'] | ''): SpecDraft {
  const { platform: _before, ...rest } = draft
  return platform === '' || platform === undefined ? rest : { ...rest, platform }
}

/** The category of the endpoint itself: its identifier, method and path, the keys for the documents (`tags`, `servers`), `combination`, `language`, `platform` and `security`. */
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
      <div className="flex flex-wrap gap-4">
        <SelectField
          label={form.language}
          value={draft.language ?? ''}
          options={LANGUAGE_OPTIONS}
          location="language"
          onChange={(language) => onChange(withLanguage(draft, language as SpecDraft['language'] | ''))}
          className="min-w-36 flex-1"
        />
        <SelectField
          label={form.platform}
          value={draft.platform ?? ''}
          options={PLATFORM_OPTIONS}
          location="platform"
          onChange={(platform) => onChange(withPlatform(draft, platform as SpecDraft['platform'] | ''))}
          className="min-w-36 flex-1"
        />
      </div>
      <TextField label="summary" value={draft.summary ?? ''} location="summary" onChange={(summary, key) => onChange(withText(draft, 'summary', summary), key)} />
      <TextAreaField
        label="description"
        value={draft.description ?? ''}
        location="description"
        onChange={(description, key) => onChange(withText(draft, 'description', description), key)}
      />
      <TextListField name="tags" members={draft.tags ?? []} location="tags" onChange={(tags, key) => onChange(withTags(draft, tags), key)} />
      <TextListField name="servers" members={draft.servers ?? []} location="servers" onChange={(servers, key) => onChange(withServers(draft, servers), key)} />
      <CheckField label="deprecated" checked={draft.deprecated === true} location="deprecated" onChange={(deprecated) => onChange(withEndpointDeprecated(draft, deprecated))} />
      <SelectField
        label="requestContentType"
        value={draft.requestContentType ?? ''}
        options={REQUEST_TYPE_OPTIONS}
        location="requestContentType"
        onChange={(type) => onChange(withRequestType(draft, type as SpecDraft['requestContentType'] | ''))}
        className="max-w-md"
      />
      <SecurityFields draft={draft} onChange={onChange} />
    </Section>
  )
}
