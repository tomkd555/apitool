import { useId, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useStrings } from '@/i18n'
import { cn } from '@/lib/utils'
import { emptySchema, type ExamplesDraft, type SchemaDraft } from '../../../../shared/spec/draft'
import {
  addProperty,
  changeKind,
  digitsOf,
  examplesFor,
  kindOf,
  KINDS,
  removeProperty,
  renameProperty,
  setFractionDigits,
  setPropertyRequired,
  setWholeDigits,
  type Kind
} from './edits'
import {
  ActionButton,
  BlockErrors,
  CheckField,
  DerivedField,
  EmptyText,
  LABEL_HIDDEN,
  RemoveButton,
  SelectField,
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

const KIND_OPTIONS = KINDS.map((kind) => ({ value: kind, label: kind }))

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

/** Whether the data type has keywords that the row leaves to its detail. */
function hasDetail(kind: Kind | ''): boolean {
  return kind === 'string' || kind === 'integer' || kind === 'decimal' || kind === 'array'
}

/** Whether a keyword of the detail holds a value, which opens the detail at start. */
function detailFilled(schema: SchemaDraft): boolean {
  return (
    schema.enum.length > 0 ||
    schema.pattern !== null ||
    schema.exclusiveMinimum !== '' ||
    schema.exclusiveMaximum !== '' ||
    schema.minItems !== '' ||
    schema.maxItems !== '' ||
    (schema.multipleOf !== '' && (schema.type === 'integer' || digitsOf(schema).fraction === ''))
  )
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
 * beside the schema: `itemExamples` carries them.
 */
export function SchemaRow({
  schema,
  onChange,
  location,
  input,
  itemExamples,
  depth,
  lead
}: {
  schema: SchemaDraft
  onChange: Change<SchemaDraft>
  location: string
  input: boolean
  itemExamples?: { value: ExamplesDraft | null; onChange: Change<ExamplesDraft | null>; location: string }
  depth: number
  lead: RowLead
}) {
  const { form } = useStrings()
  const detailId = useId()
  const digitsId = useId()
  const rangeId = useId()
  const propertyRow = useNewRow()
  const [toggled, setToggled] = useState<boolean | null>(null)
  const kind = kindOf(schema)
  const open = hasDetail(kind) && (toggled ?? detailFilled(schema))
  const set = (patch: Partial<SchemaDraft>, key?: string) => onChange({ ...schema, ...patch }, key)
  const numeric = (key: NumericKey, label: string, className: string) => (
    <TextField
      key={key}
      label={label}
      value={schema[key]}
      location={`${location}.${key}`}
      onChange={(value, k) => set({ [key]: value }, k)}
      className={className}
      inputMode={key === 'minLength' || key === 'maxLength' || key === 'minItems' || key === 'maxItems' ? 'numeric' : 'decimal'}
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
  const hasDigits = kind === 'string' || kind === 'integer' || kind === 'decimal'
  const hasRange = kind === 'integer' || kind === 'decimal'
  const group = 'flex items-start gap-2 @5xl/form:row-start-1'
  const groupCaption = 'h-8 text-sm leading-8 text-muted-foreground @5xl/form:sr-only'
  const removeName = lead.name ? (lead.name.value === '' ? form.physicalName : lead.name.value) : ''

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
                {kind === 'string' && (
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
        <div className="flex justify-end gap-1 @2xl/form:col-start-5 @2xl/form:row-start-1 @5xl/form:col-start-7">
          {hasDetail(kind) && (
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
          {kind === 'string' && (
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
          {(kind === 'integer' || kind === 'decimal') && (
            <div className="flex flex-wrap items-start gap-2">
              {keyword('exclusiveMinimum')}
              {keyword('exclusiveMaximum')}
              {keyword('multipleOf')}
            </div>
          )}
          {kind === 'array' && (
            <div className="flex flex-wrap items-start gap-2">
              {keyword('minItems')}
              {keyword('maxItems')}
            </div>
          )}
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
        </>
      )}
    </div>
  )
}
