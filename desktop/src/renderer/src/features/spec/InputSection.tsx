import { useId } from 'react'
import { useStrings } from '@/i18n'
import { LOCATIONS, type ItemDraft, type LocationDraft, type Location, type SpecDraft } from '../../../../shared/spec/draft'
import { examplesFor, newItem, withDeprecated, withDescription, withInput, withStyle } from './edits'
import { DefinitionsSection } from './DefinitionsSection'
import { ActionButton, BlockErrors, EmptyText, Section, useNewRow, type Change } from './fields'
import { SchemaHeader, SchemaRow } from './SchemaRows'

function ItemRow({
  item,
  location,
  index,
  onChange,
  onRemove,
  firstField
}: {
  item: ItemDraft
  location: Location
  index: number
  onChange: Change<ItemDraft>
  onRemove: () => void
  firstField: (element: HTMLElement | null) => void
}) {
  const at = `input.${location}.${item.name}`
  return (
    <li className="py-3 first:pt-2 last:pb-0">
      <SchemaRow
        schema={item.schema}
        onChange={(schema, key) =>
          onChange(
            { ...item, schema, examples: schema.type === 'string' ? examplesFor(schema.pattern, item.examples) : null },
            key
          )
        }
        location={`${at}.schema`}
        input
        itemExamples={{
          value: item.examples,
          onChange: (examples, key) => onChange({ ...item, examples }, key),
          location: `${at}.examples`
        }}
        itemNotes={{
          description: item.description,
          deprecated: item.deprecated,
          location: at,
          setDescription: (text, key) => onChange(withDescription(item, text), key),
          setDeprecated: (deprecated) => onChange(withDeprecated(item, deprecated)),
          ...(location === 'query' || item.style !== undefined
            ? { style: { value: item.style ?? '', onChange: (style: string) => onChange(withStyle(item, style as ItemDraft['style'] | '')) } }
            : {})
        }}
        depth={0}
        lead={{
          name: {
            value: item.name,
            location: at,
            coalesceKey: `input.${location}[${index}]`,
            onChange: (name, key) => onChange({ ...item, name }, key)
          },
          required: {
            checked: item.required,
            location: `${at}.required`,
            onChange: (required) => onChange({ ...item, required })
          },
          onRemove,
          firstField
        }}
      />
    </li>
  )
}

/** One location with its items. A location the file leaves out shows without items, and its first item puts it in the file. */
function LocationGroup({
  location,
  group,
  onChange,
  onRemove
}: {
  location: Location
  group: LocationDraft | undefined
  onChange: Change<LocationDraft>
  onRemove: () => void
}) {
  const { form } = useStrings()
  const id = useId()
  const row = useNewRow()
  const items = group?.items ?? []
  // The file names a location while it holds an item: taking its last item away takes the location out of the file.
  const setItems = (next: ItemDraft[], key?: string) => (next.length === 0 ? onRemove() : onChange({ location, items: next }, key))
  const add = () => {
    row.mark(items.length)
    setItems([...items, newItem()])
  }
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="text-base font-medium">
          {form.locations[location]}
        </h3>
        <ActionButton onClick={add}>{form.addItem}</ActionButton>
      </div>
      <BlockErrors location={`input.${location}`} />
      {items.length === 0 ? (
        <EmptyText>{form.noItems}</EmptyText>
      ) : (
        <>
          <SchemaHeader />
          <ul className="flex flex-col divide-y divide-border">
            {items.map((item, index) => (
              <ItemRow
                key={index}
                item={item}
                location={location}
                index={index}
                onChange={(next, key) => setItems(items.map((entry, i) => (i === index ? next : entry)), key)}
                onRemove={() => setItems(items.filter((_, i) => i !== index))}
                firstField={row.ref(index)}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

/** The category Input: the five locations, each with its items, and the definitions that a `$ref` leads to. */
export function InputSection({ draft, onChange }: { draft: SpecDraft; onChange: Change<SpecDraft> }) {
  const { form } = useStrings()
  const setInput = (input: LocationDraft[], key?: string) => onChange(withInput(draft, input), key)
  return (
    <Section title={form.input}>
      <div className="flex flex-col gap-8">
        {LOCATIONS.map((location) => {
          const group = draft.input.find((entry) => entry.location === location)
          return (
            <LocationGroup
              key={location}
              location={location}
              group={group}
              onChange={(next, key) =>
                setInput(group ? draft.input.map((entry) => (entry === group ? next : entry)) : [...draft.input, next], key)
              }
              onRemove={() => setInput(draft.input.filter((entry) => entry !== group))}
            />
          )
        })}
        <DefinitionsSection draft={draft} onChange={onChange} />
      </div>
    </Section>
  )
}
