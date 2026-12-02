import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { useStrings } from '@/i18n'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { LOCATIONS, type ItemDraft, type LocationDraft, type Location, type SpecDraft } from '../../../../shared/spec/draft'
import { examplesFor, newItem, withInput } from './edits'
import {
  ActionButton,
  BlockErrors,
  EmptyState,
  RemoveButton,
  SelectField,
  Section,
  TextField,
  useNewRow,
  useRequiredOptions,
  type Change
} from './fields'
import { SchemaEditor } from './SchemaEditor'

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
  const { form } = useStrings()
  const requiredOptions = useRequiredOptions()
  const at = `input.${location}.${item.name}`
  return (
    <li className="flex flex-col gap-4 py-4 first:pt-0 last:pb-0">
      <SchemaEditor
        lead={
          <>
            <TextField
              label={form.itemName}
              value={item.name}
              location={at}
              coalesceKey={`input.${location}[${index}]`}
              onChange={(name, key) => onChange({ ...item, name }, key)}
              className="min-w-36 flex-[2]"
              inputRef={firstField}
            />
            <SelectField
              label={form.required}
              value={item.required === null ? '' : String(item.required)}
              options={requiredOptions}
              location={`${at}.required`}
              onChange={(required) => onChange({ ...item, required: required === '' ? null : required === 'true' })}
              className="min-w-28 flex-1"
            />
          </>
        }
        trail={<RemoveButton name={item.name === '' ? form.itemName : item.name} onClick={onRemove} />}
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
      />
    </li>
  )
}

function LocationGroup({
  group,
  onChange,
  onRemove
}: {
  group: LocationDraft
  onChange: Change<LocationDraft>
  onRemove: () => void
}) {
  const { form } = useStrings()
  const id = useId()
  const row = useNewRow()
  const setItems = (items: ItemDraft[], key?: string) => onChange({ ...group, items }, key)
  const add = () => {
    row.mark(group.items.length)
    setItems([...group.items, newItem()])
  }
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h3 id={id} className="text-base font-medium">
          {group.location}
        </h3>
        <Button type="button" variant="ghost" onClick={onRemove}>
          {form.removeLocation}
        </Button>
      </div>
      <BlockErrors location={`input.${group.location}`} />
      {group.items.length === 0 ? (
        <EmptyState text={form.noItems}>
          <ActionButton onClick={add}>{form.addItem}</ActionButton>
        </EmptyState>
      ) : (
        <>
          <ul className="flex flex-col divide-y divide-border">
            {group.items.map((item, index) => (
              <ItemRow
                key={index}
                item={item}
                location={group.location}
                index={index}
                onChange={(next, key) => setItems(group.items.map((entry, i) => (i === index ? next : entry)), key)}
                onRemove={() => setItems(group.items.filter((_, i) => i !== index))}
                firstField={row.ref(index)}
              />
            ))}
          </ul>
          <ActionButton onClick={add}>{form.addItem}</ActionButton>
        </>
      )}
    </section>
  )
}

function AddLocation({ missing, onAdd }: { missing: Location[]; onAdd: (location: Location) => void }) {
  const { form } = useStrings()
  const items = missing.map((location) => ({ value: location, label: location }))
  return (
    <Select value={null} onValueChange={(next) => next && onAdd(next as Location)} items={items}>
      <SelectTrigger aria-label={form.addLocation} className="w-fit self-start border-border font-medium data-placeholder:text-foreground">
        <SelectValue placeholder={form.addLocation} />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** The group Input: one group per declared location, each with its items. */
export function InputSection({ draft, onChange }: { draft: SpecDraft; onChange: Change<SpecDraft> }) {
  const { form } = useStrings()
  const missing = LOCATIONS.filter((location) => !draft.input.some((group) => group.location === location))
  const setInput = (input: LocationDraft[], key?: string) => onChange(withInput(draft, input), key)
  const add = (location: Location) => setInput([...draft.input, { location, items: [] }])
  return (
    <Section title={form.input}>
      {draft.input.length === 0 ? (
        <EmptyState text={form.noLocations}>
          <AddLocation missing={missing} onAdd={add} />
        </EmptyState>
      ) : (
        <>
          <div className="flex flex-col gap-10">
            {draft.input.map((group, index) => (
              <LocationGroup
                key={group.location}
                group={group}
                onChange={(next, key) => setInput(draft.input.map((entry, i) => (i === index ? next : entry)), key)}
                onRemove={() => setInput(draft.input.filter((_, i) => i !== index))}
              />
            ))}
          </div>
          {missing.length > 0 && <AddLocation missing={missing} onAdd={add} />}
        </>
      )}
    </Section>
  )
}
