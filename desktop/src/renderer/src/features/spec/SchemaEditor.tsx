import { useId, type ReactNode } from 'react'
import { useStrings } from '@/i18n'
import { emptySchema, FORMATS, TYPES, type ExamplesDraft, type SchemaDraft } from '../../../../shared/spec/draft'
import {
  addProperty,
  changeType,
  examplesFor,
  removeProperty,
  renameProperty,
  setPropertyRequired
} from './edits'
import {
  ActionButton,
  BlockErrors,
  EmptyState,
  RemoveButton,
  SelectField,
  TextField,
  useNewRow,
  useRequiredOptions,
  type Change
} from './fields'

type NumericKey =
  | 'minLength'
  | 'maxLength'
  | 'minimum'
  | 'maximum'
  | 'exclusiveMinimum'
  | 'exclusiveMaximum'
  | 'multipleOf'
  | 'minItems'
  | 'maxItems'

const TYPE_OPTIONS = TYPES.map((type) => ({ value: type, label: type }))
const FORMAT_OPTIONS = FORMATS.map((format) => ({ value: format, label: format }))

const ROW = 'flex flex-wrap items-end gap-2'
const NESTED = 'flex flex-col gap-4 border-l border-border pl-4'

/** The `examples` beside a `pattern`: the pair `valid` and `invalid`. */
function ExamplesFields({
  value,
  onChange,
  location
}: {
  value: ExamplesDraft
  onChange: Change<ExamplesDraft>
  location: string
}) {
  const id = useId()
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-2">
      <p id={id} className="text-sm font-medium">
        examples
      </p>
      <BlockErrors location={location} />
      <div className={ROW}>
        <TextField
          label="valid"
          value={value.valid}
          location={`${location}.valid`}
          onChange={(valid, key) => onChange({ ...value, valid }, key)}
          className="min-w-36 flex-1"
        />
        <TextField
          label="invalid"
          value={value.invalid}
          location={`${location}.invalid`}
          onChange={(invalid, key) => onChange({ ...value, invalid }, key)}
          className="min-w-36 flex-1"
        />
      </div>
    </div>
  )
}

function EnumField({
  members,
  onChange,
  location
}: {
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
        enum
      </p>
      <BlockErrors location={`${location}.enum`} />
      {members.map((member, index) => (
        <div key={index} className={ROW}>
          <TextField
            label={`enum ${index + 1}`}
            value={member}
            location={`${location}.enum[${index}]`}
            onChange={(next, key) => onChange(members.map((entry, i) => (i === index ? next : entry)), key)}
            className="min-w-36 flex-1"
            inputRef={row.ref(index)}
          />
          <RemoveButton
            name={member === '' ? `enum ${index + 1}` : member}
            onClick={() => onChange(members.filter((_, i) => i !== index))}
          />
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
  )
}

/**
 * Edits one schema: its type and the keywords of that type, the properties of an object and the element schema of
 * an array, each nested schema by this component again. `input` decides whether `examples` shows beside a `pattern`.
 * An item directly under a location keeps its `examples` beside the schema: `itemExamples` carries them.
 */
export function SchemaEditor({
  schema,
  onChange,
  location,
  input,
  itemExamples,
  lead,
  trail
}: {
  schema: SchemaDraft
  onChange: Change<SchemaDraft>
  location: string
  input: boolean
  itemExamples?: { value: ExamplesDraft | null; onChange: Change<ExamplesDraft | null>; location: string }
  /** Fields that share the type's row, before it. */
  lead?: ReactNode
  /** Controls that share the type's row, after it. */
  trail?: ReactNode
}) {
  const { form } = useStrings()
  const requiredOptions = useRequiredOptions()
  const itemsId = useId()
  const propertyRow = useNewRow()
  const set = (patch: Partial<SchemaDraft>, key?: string) => onChange({ ...schema, ...patch }, key)
  const numeric = (key: NumericKey) => (
    <TextField
      key={key}
      label={key}
      value={schema[key]}
      location={`${location}.${key}`}
      onChange={(value, k) => set({ [key]: value }, k)}
      className="min-w-36 flex-1"
    />
  )
  const setPattern = (text: string, key: string) => {
    const pattern = text === '' ? null : text
    set(!itemExamples && input ? { pattern, examples: examplesFor(pattern, schema.examples) } : { pattern }, key)
  }
  const addOne = () => {
    propertyRow.mark(schema.properties.length)
    onChange(addProperty(schema))
  }
  const examples = itemExamples ? itemExamples.value : schema.examples

  return (
    <div className="flex flex-col gap-4">
      <BlockErrors location={location} />
      <div className={ROW}>
        {lead}
        <SelectField
          label={form.type}
          value={schema.type}
          options={TYPE_OPTIONS}
          location={`${location}.type`}
          onChange={(type) => onChange(changeType(schema, type as SchemaDraft['type']))}
          className="min-w-36 flex-1"
        />
        {trail}
      </div>
      {schema.type === 'string' && (
        <>
          <div className={ROW}>
            {numeric('minLength')}
            {numeric('maxLength')}
            <SelectField
              label="format"
              value={schema.format}
              options={FORMAT_OPTIONS}
              location={`${location}.format`}
              onChange={(format) => set({ format: format as SchemaDraft['format'] })}
              className="min-w-36 flex-1"
            />
          </div>
          <EnumField members={schema.enum} onChange={(members, key) => set({ enum: members }, key)} location={location} />
          <div className={ROW}>
            <TextField
              label="pattern"
              value={schema.pattern ?? ''}
              location={`${location}.pattern`}
              onChange={setPattern}
              className="min-w-36 flex-1"
            />
          </div>
          {input && schema.pattern !== null && (
            <ExamplesFields
              value={examples ?? { valid: '', invalid: '' }}
              onChange={(next, key) => (itemExamples ? itemExamples.onChange(next, key) : set({ examples: next }, key))}
              location={itemExamples ? itemExamples.location : `${location}.examples`}
            />
          )}
        </>
      )}
      {(schema.type === 'integer' || schema.type === 'number') && (
        <div className={ROW}>
          {numeric('minimum')}
          {numeric('maximum')}
          {numeric('exclusiveMinimum')}
          {numeric('exclusiveMaximum')}
          {numeric('multipleOf')}
        </div>
      )}
      {schema.type === 'array' && (
        <>
          <div className={ROW}>
            {numeric('minItems')}
            {numeric('maxItems')}
          </div>
          <div role="group" aria-labelledby={itemsId} className="flex flex-col gap-2">
            <p id={itemsId} className="text-sm font-medium">
              items
            </p>
            <div className={NESTED}>
              <SchemaEditor
                schema={schema.items ?? emptySchema()}
                onChange={(items, key) => set({ items }, key)}
                location={`${location}.items`}
                input={input}
              />
            </div>
          </div>
        </>
      )}
      {schema.type === 'object' && (
        <div className="flex flex-col gap-4">
          {schema.properties.length === 0 ? (
            <EmptyState text={form.noProperties}>
              <ActionButton onClick={addOne}>{form.addProperty}</ActionButton>
            </EmptyState>
          ) : (
            <>
              <ul className="flex flex-col divide-y divide-border border-l border-border pl-4">
                {schema.properties.map((property, index) => {
                  const at = `${location}.properties.${property.name}`
                  return (
                    <li key={index} className="flex flex-col gap-4 py-4 first:pt-0 last:pb-0">
                      <SchemaEditor
                        lead={
                          <>
                            <TextField
                              label={form.propertyName}
                              value={property.name}
                              location={`${at}#name`}
                              coalesceKey={`${location}.properties[${index}]`}
                              onChange={(name, key) => onChange(renameProperty(schema, index, name), key)}
                              className="min-w-36 flex-[2]"
                              inputRef={propertyRow.ref(index)}
                            />
                            <SelectField
                              label={form.required}
                              value={schema.required.includes(property.name) ? 'true' : 'false'}
                              options={requiredOptions}
                              location={`${at}#required`}
                              onChange={(required) => onChange(setPropertyRequired(schema, index, required === 'true'))}
                              className="min-w-28 flex-1"
                            />
                          </>
                        }
                        trail={
                          <RemoveButton
                            name={property.name === '' ? form.propertyName : property.name}
                            onClick={() => onChange(removeProperty(schema, index))}
                          />
                        }
                        schema={property.schema}
                        onChange={(next, key) =>
                          set({ properties: schema.properties.map((p, i) => (i === index ? { ...p, schema: next } : p)) }, key)
                        }
                        location={at}
                        input={input}
                      />
                    </li>
                  )
                })}
              </ul>
              <ActionButton onClick={addOne}>{form.addProperty}</ActionButton>
            </>
          )}
        </div>
      )}
    </div>
  )
}
