import { useId } from 'react'
import { useStrings } from '@/i18n'
import { type SpecDraft } from '../../../../shared/spec/draft'
import { newDefinition, withDefinitions } from './edits'
import { ActionButton, BlockErrors, useNewRow, type Change } from './fields'
import { SchemaHeader, SchemaRow } from './SchemaRows'

/** The schemas of `definitions` of the category Input, each under its name, which a `$ref` of any schema of the file leads to. */
export function DefinitionsSection({ draft, onChange }: { draft: SpecDraft; onChange: Change<SpecDraft> }) {
  const { form } = useStrings()
  const id = useId()
  const row = useNewRow()
  const definitions = draft.definitions ?? []
  const set = (next: typeof definitions, key?: string) => onChange(withDefinitions(draft, next), key)
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="text-base font-medium">
          definitions
        </h3>
        <ActionButton
          onClick={() => {
            row.mark(definitions.length)
            set([...definitions, newDefinition()])
          }}
        >
          {form.addRow}
        </ActionButton>
      </div>
      <BlockErrors location="definitions" />
      {definitions.length > 0 && <SchemaHeader />}
      <ul className="flex flex-col divide-y divide-border">
        {definitions.map((definition, index) => {
          const at = `definitions.${definition.name}`
          return (
            <li key={index} className="py-3 first:pt-2 last:pb-0">
              <SchemaRow
                schema={definition.schema}
                onChange={(schema, key) => set(definitions.map((entry, i) => (i === index ? { ...entry, schema } : entry)), key)}
                location={at}
                input
                depth={0}
                lead={{
                  name: {
                    value: definition.name,
                    location: at,
                    coalesceKey: `definitions[${index}]`,
                    onChange: (name, key) => set(definitions.map((entry, i) => (i === index ? { ...entry, name } : entry)), key)
                  },
                  onRemove: () => set(definitions.filter((_, i) => i !== index)),
                  firstField: row.ref(index)
                }}
              />
            </li>
          )
        })}
      </ul>
    </section>
  )
}
