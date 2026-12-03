import { LANGS } from '../../../../shared/api'
import { METHODS, PLATFORMS, type SpecDraft } from '../../../../shared/spec/draft'
import { useStrings } from '@/i18n'
import { LANG_LABELS } from '@/lib/lang-labels'
import { Section, SelectField, TextField, type Change } from './fields'

const METHOD_OPTIONS = METHODS.map((method) => ({ value: method, label: method }))
const PLATFORM_LABELS: Record<(typeof PLATFORMS)[number], string> = { 'aws-lambda': 'AWS Lambda', 'azure-functions': 'Azure Functions' }
const COMBINATION_OPTIONS = [
  { value: '2', label: '2' },
  { value: '3', label: '3' }
]
const LANGUAGE_OPTIONS = LANGS.map((lang) => ({ value: lang, label: LANG_LABELS[lang] }))
const PLATFORM_OPTIONS = PLATFORMS.map((platform) => ({ value: platform, label: PLATFORM_LABELS[platform] }))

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

/** The category of the endpoint itself: `endpoint`, `method`, `path`, `combination`, `language` and `platform`. */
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
    </Section>
  )
}
