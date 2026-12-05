import { useContext, useId, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useStrings } from '@/i18n'
import { cn } from '@/lib/utils'
import { emptySchema, FORMATS, STYLES, type ExamplesDraft, type SchemaDraft } from '../../../../shared/spec/draft'
import {
  addMapping,
  addMember,
  addPattern,
  addProperty,
  changeKind,
  digitsOf,
  examplesFor,
  kindOf,
  KINDS,
  removeMapping,
  removeMember,
  removePattern,
  removeProperty,
  renameProperty,
  setFractionDigits,
  setMapping,
  setPropertyName,
  setPropertyRequired,
  setWholeDigits,
  withHeldName,
  type Kind
} from './edits'
import {
  ActionButton,
  BlockErrors,
  CheckField,
  DefinitionNames,
  DerivedField,
  EmptyText,
  LABEL_HIDDEN,
  optionsOf,
  RemoveButton,
  SelectField,
  TextAreaField,
  TextField,
  useNewRow,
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
  | 'minProperties'
  | 'maxProperties'

const KIND_OPTIONS = optionsOf(KINDS)
const ADDITIONAL_OPTIONS = optionsOf(['true', 'false', 'schema'])
const STYLE_OPTIONS = optionsOf(STYLES)
const BOOLEAN_OPTIONS = optionsOf(['true', 'false'])
type Mark = 'nullable' | 'deprecated' | 'readOnly' | 'writeOnly' | 'uniqueItems'

/**
 * One row of the table: a single column while the form is narrow, the first four columns and the buttons on one line
 * from 42rem, and every column on one line from 64rem.
 */
const ROW =
  'grid grid-cols-1 items-start gap-2 @2xl/form:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8.5rem_4.5rem_10rem] @5xl/form:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8.5rem_4.5rem_8rem_13rem_10rem]'
/** The label of a field that its column names once the header row shows. */
const NAMED_BY_COLUMN = '@2xl/form:[&>label]:sr-only'
const DEPTH = ['', 'pl-4', 'pl-8', 'pl-12', 'pl-16', 'pl-20', 'pl-24']
const indent = (depth: number): string => DEPTH[Math.min(depth, DEPTH.length - 1)]
const TILDE = <span aria-hidden="true" className="h-8 text-sm leading-8 text-muted-foreground">~</span>

/** The header of the table, shown from the width at which a row holds its first four columns on one line. */
export function SchemaHeader() {
  const { form } = useStrings()
  return (
    <div aria-hidden="true" className={cn(ROW, 'hidden border-b border-border pb-2 text-sm font-medium text-muted-foreground @2xl/form:grid')}>
      <span>{form.logicalName}</span>
      <span>{form.physicalName}</span>
      <span>{form.type}</span>
      <span className="text-center">{form.required}</span>
      <span className="hidden @5xl/form:block">{form.digits}</span>
      <span className="hidden @5xl/form:block">{form.range}</span>
    </div>
  )
}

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
      <div className="flex flex-wrap items-start gap-2">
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

/** The names a select of definitions offers: the names of the open draft, and the held name where no definition has it. */
function useDefinitionOptions(current: string) {
  return optionsOf(withHeldName(useContext(DefinitionNames), current))
}

/** The `$ref` select of a row of the kind `$ref`; only such a row builds the options of the definitions. */
function RefSelect({ value, location, onChange }: { value: string; location: string; onChange: (ref: string) => void }) {
  return <SelectField label="$ref" value={value} options={useDefinitionOptions(value)} location={location} onChange={onChange} className="w-56" />
}

/** One row of the `mapping` of a `discriminator`: the key text and the definition it leads to. */
function MappingRow({
  row,
  index,
  onChange,
  onRemove,
  location,
  fieldRef
}: {
  row: { key: string; ref: string }
  index: number
  onChange: Change<{ key: string; ref: string }>
  onRemove: () => void
  location: string
  fieldRef: (element: HTMLElement | null) => void
}) {
  const options = useDefinitionOptions(row.ref)
  const at = `${location}.${row.key}`
  return (
    <div className="flex items-start gap-1">
      <TextField
        label={`mapping ${index + 1}`}
        value={row.key}
        location={`${at}#key`}
        coalesceKey={`${location}[${index}]`}
        onChange={(key, coalesceKey) => onChange({ ...row, key }, coalesceKey)}
        className={cn(LABEL_HIDDEN, 'w-36')}
        inputRef={fieldRef}
      />
      <SelectField
        label={`mapping ${index + 1} $ref`}
        value={row.ref}
        options={options}
        location={at}
        onChange={(ref) => onChange({ ...row, ref })}
        className={cn(LABEL_HIDDEN, 'w-48')}
      />
      <RemoveButton name={row.key === '' ? `mapping ${index + 1}` : row.key} onClick={onRemove} />
    </div>
  )
}

/** The `discriminator` beside a `oneOf`: `propertyName` and the rows of `mapping`. */
function DiscriminatorFields({ schema, onChange, location }: { schema: SchemaDraft; onChange: Change<SchemaDraft>; location: string }) {
  const { form } = useStrings()
  const id = useId()
  const row = useNewRow()
  const held = schema.discriminator
  const at = `${location}.discriminator`
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-2">
      <p id={id} className="text-sm font-medium">
        discriminator
      </p>
      <BlockErrors location={at} />
      <TextField
        label="propertyName"
        value={held?.propertyName ?? ''}
        location={`${at}.propertyName`}
        onChange={(name, key) => onChange(setPropertyName(schema, name), key)}
        className="w-56"
      />
      <p className="text-sm font-medium">mapping</p>
      <BlockErrors location={`${at}.mapping`} />
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        {(held?.mapping ?? []).map((entry, index) => (
          <MappingRow
            key={index}
            row={entry}
            index={index}
            location={`${at}.mapping`}
            onChange={(next, key) => onChange(setMapping(schema, index, next), key)}
            onRemove={() => onChange(removeMapping(schema, index))}
            fieldRef={row.ref(index)}
          />
        ))}
        <ActionButton
          onClick={() => {
            row.mark(held?.mapping.length ?? 0)
            onChange(addMapping(schema))
          }}
        >
          {form.addRow}
        </ActionButton>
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
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        {members.map((member, index) => (
          <div key={index} className="flex items-start gap-1">
            <TextField
              label={`enum ${index + 1}`}
              value={member}
              location={`${location}.enum[${index}]`}
              onChange={(next, key) => onChange(members.map((entry, i) => (i === index ? next : entry)), key)}
              className={cn(LABEL_HIDDEN, 'w-36')}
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
    </div>
  )
}

/** Whether a keyword of the detail holds a value, which opens the detail at start. The data type shows a format a validator checks. */
function detailFilled(schema: SchemaDraft): boolean {
  return (
    schema.enum.length > 0 ||
    schema.const !== null ||
    schema.pattern !== null ||
    schema.exclusiveMinimum !== '' ||
    schema.exclusiveMaximum !== '' ||
    schema.minItems !== '' ||
    schema.maxItems !== '' ||
    schema.minProperties !== '' ||
    schema.maxProperties !== '' ||
    (schema.multipleOf !== '' && (schema.type === 'integer' || digitsOf(schema).fraction === '')) ||
    (schema.format !== '' && !(FORMATS as readonly string[]).includes(schema.format)) ||
    schema.description !== '' ||
    schema.default !== null ||
    schema.example !== null ||
    schema.deprecated !== null ||
    schema.readOnly !== null ||
    schema.writeOnly !== null ||
    schema.nullable !== null ||
    schema.uniqueItems !== null ||
    schema.additionalProperties !== null ||
    schema.discriminator !== null
  )
}

/** The `description` and the mark `deprecated` that an item directly under a location holds beside its schema. */
export interface ItemNotes {
  description: string | undefined
  deprecated: boolean | undefined
  location: string
  setDescription: (text: string, key: string) => void
  setDeprecated: (deprecated: boolean) => void
  /** Present for an item under `query`: its `style`, '' for no key. */
  style?: { value: string; onChange: (style: string) => void }
}

/** What a row shows before its data type: an item and a property have a name and a required mark, an element and a response body neither. */
export interface RowLead {
  name?: { value: string; location: string; coalesceKey: string; onChange: (name: string, key: string) => void }
  /** The words in the place of the name, for a row without one. */
  fixedName?: string
  required?: { checked: boolean | null; location: string; onChange: (required: boolean) => void }
  onRemove?: () => void
  /** Takes the first field of the row, which gets the focus when the row is added. */
  firstField?: (element: HTMLElement | null) => void
}

/**
 * One schema as a row: the logical name, the physical name, the data type, the required mark, the digits and the range,
 * then its detail, the properties of an object and the element of an array as rows of their own, one level deeper.
 * `input` decides whether `examples` shows beside a `pattern`. An item directly under a location keeps its `examples`
 * beside the schema: `itemExamples` carries them. `itemNotes` carries its `description` and its mark `deprecated`; the
 * detail then names the ones inside the schema `schema.description` and `schema.deprecated`, and shows them while the
 * schema holds them.
 */
export function SchemaRow({
  schema,
  onChange,
  location,
  input,
  itemExamples,
  itemNotes,
  depth,
  lead
}: {
  schema: SchemaDraft
  onChange: Change<SchemaDraft>
  location: string
  input: boolean
  itemExamples?: { value: ExamplesDraft | null; onChange: Change<ExamplesDraft | null>; location: string }
  itemNotes?: ItemNotes
  depth: number
  lead: RowLead
}) {
  const { form } = useStrings()
  const detailId = useId()
  const digitsId = useId()
  const rangeId = useId()
  const propertyRow = useNewRow()
  const memberRow = useNewRow()
  const patternRow = useNewRow()
  const [toggled, setToggled] = useState<boolean | null>(null)
  const kind = kindOf(schema)
  const isText = schema.type === 'string'
  const isNumeric = kind === 'integer' || kind === 'decimal'
  const isComposite = kind === 'allOf' || kind === 'anyOf' || kind === 'oneOf'
  const notesFilled = itemNotes !== undefined && (itemNotes.description !== undefined || itemNotes.deprecated !== undefined || (itemNotes.style?.value ?? '') !== '')
  const open = kind !== '' && (toggled ?? (notesFilled || detailFilled(schema)))
  const set = (patch: Partial<SchemaDraft>, key?: string) => onChange({ ...schema, ...patch }, key)
  const additional = schema.additionalProperties
  const mark = (key: Mark, label: string = key, className?: string) => (
    <CheckField
      key={key}
      label={label}
      checked={schema[key] === true}
      location={`${location}.${key}`}
      onChange={(checked) => set({ [key]: checked ? true : null })}
      className={className}
    />
  )
  const value = (key: 'default' | 'example') => (
    <TextField
      key={key}
      label={key}
      value={schema[key] ?? ''}
      location={`${location}.${key}`}
      onChange={(next, k) => set({ [key]: next === '' ? null : next }, k)}
      className="min-w-36 flex-1"
    />
  )
  const numeric = (key: NumericKey, label: string, className: string) => (
    <TextField
      key={key}
      label={label}
      value={schema[key]}
      location={`${location}.${key}`}
      onChange={(value, k) => set({ [key]: value }, k)}
      className={className}
      inputMode={key === 'minLength' || key === 'maxLength' || key === 'minItems' || key === 'maxItems' || key === 'minProperties' || key === 'maxProperties' ? 'numeric' : 'decimal'}
    />
  )
  const cell = cn(LABEL_HIDDEN, 'w-20 min-w-0 @5xl/form:w-auto @5xl/form:flex-1')
  const keyword = (key: NumericKey) => numeric(key, key, 'w-40')
  const setPattern = (text: string, key: string) => {
    const pattern = text === '' ? null : text
    set(!itemExamples && input ? { pattern, examples: examplesFor(pattern, schema.examples) } : { pattern }, key)
  }
  const addOne = () => {
    propertyRow.mark(schema.properties.length)
    onChange(addProperty(schema))
  }
  const examples = itemExamples ? itemExamples.value : schema.examples
  const digits = digitsOf(schema)
  const hasDigits = isText || isNumeric
  const hasRange = isNumeric
  const group = 'flex items-start gap-2 @5xl/form:row-start-1'
  const groupCaption = 'h-8 text-sm leading-8 text-muted-foreground @5xl/form:sr-only'
  const removeName = lead.name ? (lead.name.value === '' ? form.physicalName : lead.name.value) : (lead.fixedName ?? '')

  return (
    <div className="flex flex-col gap-2">
      <div className={ROW}>
        <TextField
          label={form.logicalName}
          value={schema.title}
          location={`${location}.title`}
          onChange={(title, key) => set({ title }, key)}
          className={cn(NAMED_BY_COLUMN, indent(depth))}
          inputRef={lead.firstField}
        />
        {lead.name ? (
          <TextField
            label={form.physicalName}
            value={lead.name.value}
            location={lead.name.location}
            coalesceKey={lead.name.coalesceKey}
            onChange={lead.name.onChange}
            className={NAMED_BY_COLUMN}
          />
        ) : (
          <p className="h-8 truncate text-sm leading-8 text-muted-foreground">{lead.fixedName}</p>
        )}
        <SelectField
          label={form.type}
          value={kind}
          options={KIND_OPTIONS}
          location={`${location}.type`}
          onChange={(next) => onChange(changeKind(schema, next as Kind | ''))}
          className={NAMED_BY_COLUMN}
        />
        {lead.required ? (
          <CheckField
            label={form.required}
            checked={lead.required.checked}
            location={lead.required.location}
            onChange={lead.required.onChange}
            className="@2xl/form:items-center"
            labelClassName="@2xl/form:sr-only"
          />
        ) : (
          <span className="hidden @2xl/form:block" />
        )}
        {(hasDigits || hasRange) && (
          <div className={cn('flex flex-wrap gap-x-6 gap-y-2 @2xl/form:col-span-full @2xl/form:row-start-2 @5xl/form:contents', indent(depth))}>
            {hasDigits && (
              <div role="group" aria-labelledby={digitsId} className={cn(group, '@5xl/form:col-start-5')}>
                <span id={digitsId} className={groupCaption}>
                  {form.digits}
                </span>
                {isText && (
                  <>
                    {numeric('minLength', form.minDigits, cell)}
                    {TILDE}
                    {numeric('maxLength', form.maxDigits, cell)}
                  </>
                )}
                {kind === 'integer' && (
                  <DerivedField
                    label={form.wholeDigits}
                    value={digits.whole}
                    onChange={(text) => onChange(setWholeDigits(schema, text))}
                    className={cell}
                  />
                )}
                {kind === 'decimal' && (
                  <>
                    <DerivedField
                      label={form.wholeDigits}
                      value={digits.whole}
                      onChange={(text) => onChange(setWholeDigits(schema, text))}
                      className={cell}
                    />
                    <span aria-hidden="true" className="h-8 text-sm leading-8 text-muted-foreground">
                      .
                    </span>
                    <DerivedField
                      label={form.fractionDigits}
                      value={digits.fraction}
                      onChange={(text) => onChange(setFractionDigits(schema, text))}
                      className={cell}
                    />
                  </>
                )}
              </div>
            )}
            {hasRange && (
              <div role="group" aria-labelledby={rangeId} className={cn(group, '@5xl/form:col-start-6')}>
                <span id={rangeId} className={groupCaption}>
                  {form.range}
                </span>
                {numeric('minimum', form.minValue, cn(LABEL_HIDDEN, 'w-28 min-w-0 @5xl/form:w-auto @5xl/form:flex-1'))}
                {TILDE}
                {numeric('maximum', form.maxValue, cn(LABEL_HIDDEN, 'w-28 min-w-0 @5xl/form:w-auto @5xl/form:flex-1'))}
              </div>
            )}
          </div>
        )}
        {kind === '$ref' && (
          <div className={cn('@2xl/form:col-span-full @2xl/form:row-start-2', indent(depth))}>
            <RefSelect value={schema.ref} location={`${location}.$ref`} onChange={(ref) => set({ ref })} />
          </div>
        )}
        <div className="flex justify-end gap-1 @2xl/form:col-start-5 @2xl/form:row-start-1 @5xl/form:col-start-7">
          {kind !== '' && (
            <Button type="button" variant="ghost" aria-expanded={open} aria-controls={open ? detailId : undefined} onClick={() => setToggled(!open)}>
              {form.detail}
              {open ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
            </Button>
          )}
          {lead.onRemove && <RemoveButton name={removeName} onClick={lead.onRemove} />}
        </div>
      </div>
      <BlockErrors location={location} />
      {open && (
        <div id={detailId} className={cn('flex flex-col gap-3 border-l-2 border-border pl-4', depth > 0 ? 'ml-8' : 'ml-4')}>
          {isText && (
            <>
              <EnumField members={schema.enum} onChange={(members, key) => set({ enum: members }, key)} location={location} />
              <TextField
                label="pattern"
                value={schema.pattern ?? ''}
                location={`${location}.pattern`}
                onChange={setPattern}
                className="max-w-xl"
              />
              {input && schema.pattern !== null && (
                <ExamplesFields
                  value={examples ?? { valid: '', invalid: '' }}
                  onChange={(next, key) => (itemExamples ? itemExamples.onChange(next, key) : set({ examples: next }, key))}
                  location={itemExamples ? itemExamples.location : `${location}.examples`}
                />
              )}
            </>
          )}
          {isNumeric && (
            <>
              <div className="flex flex-wrap items-start gap-2">
                {keyword('exclusiveMinimum')}
                {keyword('exclusiveMaximum')}
                {keyword('multipleOf')}
              </div>
              <EnumField members={schema.enum} onChange={(members, key) => set({ enum: members }, key)} location={location} />
            </>
          )}
          {kind === 'array' && (
            <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
              {keyword('minItems')}
              {keyword('maxItems')}
              {mark('uniqueItems', 'uniqueItems', 'self-end')}
            </div>
          )}
          {kind === 'object' && (
            <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
              {keyword('minProperties')}
              {keyword('maxProperties')}
            </div>
          )}
          {kind === 'object' && (
            <SelectField
              label="additionalProperties"
              value={additional === null ? '' : typeof additional === 'boolean' ? String(additional) : 'schema'}
              options={ADDITIONAL_OPTIONS}
              location={`${location}.additionalProperties`}
              onChange={(choice) =>
                set({
                  additionalProperties:
                    choice === '' ? null : choice === 'schema' ? (typeof additional === 'object' && additional !== null ? additional : emptySchema()) : choice === 'true'
                })
              }
              className="w-56"
            />
          )}
          {kind === 'oneOf' && <DiscriminatorFields schema={schema} onChange={onChange} location={location} />}
          {(isText || isNumeric) && (
            <TextField
              label="const"
              value={schema.const ?? ''}
              location={`${location}.const`}
              onChange={(next, key) => set({ const: next === '' ? null : next }, key)}
              inputMode={isNumeric ? 'decimal' : undefined}
              className="w-56"
            />
          )}
          {kind === 'boolean' && (
            <SelectField
              label="const"
              value={schema.const ?? ''}
              options={BOOLEAN_OPTIONS}
              location={`${location}.const`}
              onChange={(next) => set({ const: next === '' ? null : next })}
              className="w-56"
            />
          )}
          {(isText || isNumeric) && (
            <TextField
              label="format"
              value={schema.format}
              location={`${location}.format`}
              onChange={(format, key) => set({ format }, key)}
              className="w-56"
            />
          )}
          {itemNotes?.style && (kind === 'array' || kind === 'object' || itemNotes.style.value !== '') && (
            <SelectField
              label="style"
              value={itemNotes.style.value}
              options={STYLE_OPTIONS}
              location={`${itemNotes.location}.style`}
              onChange={itemNotes.style.onChange}
              className="w-48"
            />
          )}
          {itemNotes && (
            <TextAreaField
              label="description"
              value={itemNotes.description ?? ''}
              location={`${itemNotes.location}.description`}
              onChange={itemNotes.setDescription}
              className="max-w-xl"
            />
          )}
          {(!itemNotes || schema.description !== '') && (
            <TextAreaField
              label={itemNotes ? 'schema.description' : 'description'}
              value={schema.description}
              location={`${location}.description`}
              onChange={(description, key) => set({ description }, key)}
              className="max-w-xl"
            />
          )}
          <div className="flex max-w-xl flex-wrap items-start gap-2">
            {value('default')}
            {value('example')}
          </div>
          <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
            {kind !== 'any' && kind !== 'not' && mark('nullable')}
            {itemNotes && (
              <CheckField
                label="deprecated"
                checked={itemNotes.deprecated === true}
                location={`${itemNotes.location}.deprecated`}
                onChange={itemNotes.setDeprecated}
              />
            )}
            {(!itemNotes || schema.deprecated !== null) && mark('deprecated', itemNotes ? 'schema.deprecated' : 'deprecated')}
            {mark('readOnly')}
            {mark('writeOnly')}
          </div>
        </div>
      )}
      {kind === 'array' && (
        <SchemaRow
          schema={schema.items ?? emptySchema()}
          onChange={(items, key) => set({ items }, key)}
          location={`${location}.items`}
          input={input}
          depth={depth + 1}
          lead={{ fixedName: form.element }}
        />
      )}
      {kind === 'not' && (
        <SchemaRow
          schema={schema.not ?? emptySchema()}
          onChange={(next, key) => set({ not: next }, key)}
          location={`${location}.not`}
          input={input}
          depth={depth + 1}
          lead={{ fixedName: 'not' }}
        />
      )}
      {isComposite && (
        <>
          {schema.members.map((member, index) => (
            <SchemaRow
              key={index}
              schema={member}
              onChange={(next, key) => set({ members: schema.members.map((m, i) => (i === index ? next : m)) }, key)}
              location={`${location}.${kind}[${index}]`}
              input={input}
              depth={depth + 1}
              lead={{
                fixedName: `${kind}[${index}]`,
                onRemove: () => onChange(removeMember(schema, index)),
                firstField: memberRow.ref(index)
              }}
            />
          ))}
          <div className={cn('flex flex-wrap items-center gap-3', indent(depth + 1))}>
            <ActionButton
              onClick={() => {
                memberRow.mark(schema.members.length)
                onChange(addMember(schema))
              }}
            >
              {form.addRow}
            </ActionButton>
          </div>
        </>
      )}
      {kind === 'object' && (
        <>
          {schema.properties.map((property, index) => {
            const at = `${location}.properties.${property.name}`
            return (
              <SchemaRow
                key={index}
                schema={property.schema}
                onChange={(next, key) =>
                  set({ properties: schema.properties.map((p, i) => (i === index ? { ...p, schema: next } : p)) }, key)
                }
                location={at}
                input={input}
                depth={depth + 1}
                lead={{
                  name: {
                    value: property.name,
                    location: `${at}#name`,
                    coalesceKey: `${location}.properties[${index}]`,
                    onChange: (name, key) => onChange(renameProperty(schema, index, name), key)
                  },
                  required: {
                    checked: schema.required.includes(property.name),
                    location: `${at}#required`,
                    onChange: (required) => onChange(setPropertyRequired(schema, index, required))
                  },
                  onRemove: () => onChange(removeProperty(schema, index)),
                  firstField: propertyRow.ref(index)
                }}
              />
            )
          })}
          <div className={cn('flex flex-wrap items-center gap-3', indent(depth + 1))}>
            {schema.properties.length === 0 && <EmptyText>{form.noProperties}</EmptyText>}
            <ActionButton onClick={addOne}>{form.addProperty}</ActionButton>
          </div>
          {schema.patternProperties.map((entry, index) => {
            const at = `${location}.patternProperties.${entry.pattern}`
            return (
              <SchemaRow
                key={index}
                schema={entry.schema}
                onChange={(next, key) =>
                  set({ patternProperties: schema.patternProperties.map((p, i) => (i === index ? { ...p, schema: next } : p)) }, key)
                }
                location={at}
                input={input}
                depth={depth + 1}
                lead={{
                  name: {
                    value: entry.pattern,
                    location: `${at}#name`,
                    coalesceKey: `${location}.patternProperties[${index}]`,
                    onChange: (pattern, key) =>
                      set({ patternProperties: schema.patternProperties.map((p, i) => (i === index ? { ...p, pattern } : p)) }, key)
                  },
                  onRemove: () => onChange(removePattern(schema, index)),
                  firstField: patternRow.ref(index)
                }}
              />
            )
          })}
          <div className={cn('flex flex-wrap items-center gap-3', indent(depth + 1))}>
            <ActionButton
              onClick={() => {
                patternRow.mark(schema.patternProperties.length)
                onChange(addPattern(schema))
              }}
            >
              {form.addRow}
            </ActionButton>
          </div>
          {typeof additional === 'object' && additional !== null && (
            <SchemaRow
              schema={additional}
              onChange={(next, key) => set({ additionalProperties: next }, key)}
              location={`${location}.additionalProperties`}
              input={input}
              depth={depth + 1}
              lead={{ fixedName: 'additionalProperties' }}
            />
          )}
        </>
      )}
    </div>
  )
}
