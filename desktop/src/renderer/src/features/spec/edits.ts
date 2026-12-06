import {
  emptyFlow,
  emptyScheme,
  emptySchema,
  FORMS,
  type DiscriminatorDraft,
  type ExamplesDraft,
  type FormName,
  type FlowDraft,
  type HeaderDraft,
  type ItemDraft,
  type LocationDraft,
  type NamedResponseDraft,
  type ResponseDraft,
  type RuleDraft,
  type SchemaDraft,
  type SecurityDraft,
  type SpecDraft,
  type TypeName
} from '../../../../shared/spec/draft'
import { NUMBER_TEXT } from '../../../../shared/spec/toYaml'

const WHEN_TYPES: readonly string[] = ['string', 'integer', 'number', 'boolean']

/** `holder` with `value` at the end under `key` when `keep`, else without the key. */
function withKey<T extends object>(holder: T, key: keyof T & string, value: unknown, keep: boolean): T {
  const rest = Object.fromEntries(Object.entries(holder).filter(([name]) => name !== key)) as T
  return keep ? { ...rest, [key]: value } : rest
}

/** `holder` with the list under `key`, and without the key for an empty list. */
function withList<T extends object>(holder: T, key: keyof T & string, list: readonly unknown[]): T {
  return withKey(holder, key, list, list.length > 0)
}

/** `holder` with the mark `deprecated`, and without the key once the mark is taken away. */
function withMark<T extends object>(holder: T, key: keyof T & string, mark: boolean): T {
  return withKey(holder, key, true, mark)
}

/** The draft with `definitions`, and without the key for an empty list. */
export function withDefinitions(draft: SpecDraft, definitions: NonNullable<SpecDraft['definitions']>): SpecDraft {
  return withList(draft, 'definitions', definitions)
}

/** A new definition: no name, with an empty schema. */
export function newDefinition(): NonNullable<SpecDraft['definitions']>[number] {
  return { name: '', schema: emptySchema() }
}

/** The names a `$ref` can choose: the names of the definitions, then `current` where no definition has it. */
export function definitionNames(draft: SpecDraft, current = ''): string[] {
  const names = (draft.definitions ?? []).map((definition) => definition.name).filter((name, i, all) => name !== '' && all.indexOf(name) === i)
  return withHeldName(names, current)
}

/** `names`, then `current` where `names` lacks it and it is not empty. */
export function withHeldName(names: string[], current: string): string[] {
  return current !== '' && !names.includes(current) ? [...names, current] : names
}

/** A new, blank member of an `allOf`, an `anyOf` or a `oneOf`. */
export function addMember(schema: SchemaDraft): SchemaDraft {
  return { ...schema, members: [...schema.members, emptySchema()] }
}

/** Removes the member at `index`. */
export function removeMember(schema: SchemaDraft, index: number): SchemaDraft {
  return { ...schema, members: schema.members.filter((_, i) => i !== index) }
}

/** The schema with one more, empty entry in `patternProperties`. */
export function addPattern(schema: SchemaDraft): SchemaDraft {
  return { ...schema, patternProperties: [...schema.patternProperties, { pattern: '', schema: emptySchema() }] }
}

/** The schema without the `patternProperties` entry at `index`. */
export function removePattern(schema: SchemaDraft, index: number): SchemaDraft {
  return { ...schema, patternProperties: schema.patternProperties.filter((_, i) => i !== index) }
}

/** The `discriminator` is null while it holds no property name and no mapping row, which the file then leaves out. */
function withDiscriminator(schema: SchemaDraft, discriminator: DiscriminatorDraft): SchemaDraft {
  return { ...schema, discriminator: discriminator.propertyName === '' && discriminator.mapping.length === 0 ? null : discriminator }
}

/** The schema with `name` as the `propertyName` of its `discriminator`. */
export function setPropertyName(schema: SchemaDraft, name: string): SchemaDraft {
  return withDiscriminator(schema, { propertyName: name, mapping: schema.discriminator?.mapping ?? [] })
}

/** The schema with `change` applied to the `mapping` of its `discriminator`, which starts empty where the schema has none. */
function withMapping(schema: SchemaDraft, change: (mapping: DiscriminatorDraft['mapping']) => DiscriminatorDraft['mapping']): SchemaDraft {
  const held = schema.discriminator ?? { propertyName: '', mapping: [] }
  return withDiscriminator(schema, { ...held, mapping: change(held.mapping) })
}

/** The schema with one more, empty row in the `mapping` of its `discriminator`. */
export function addMapping(schema: SchemaDraft): SchemaDraft {
  return withMapping(schema, (mapping) => [...mapping, { key: '', ref: '' }])
}

/** The schema with the `mapping` row at `index` replaced. */
export function setMapping(schema: SchemaDraft, index: number, row: { key: string; ref: string }): SchemaDraft {
  return withMapping(schema, (mapping) => mapping.map((entry, i) => (i === index ? row : entry)))
}

/** The schema without the `mapping` row at `index`. */
export function removeMapping(schema: SchemaDraft, index: number): SchemaDraft {
  return withMapping(schema, (mapping) => mapping.filter((_, i) => i !== index))
}

/** A new item: required, with an empty schema. */
export function newItem(): ItemDraft {
  return { name: '', required: true, schema: emptySchema(), examples: null }
}

/** The item with `text` as its `description`, and without the key for an empty text. */
export function withDescription(item: ItemDraft, text: string): ItemDraft {
  const { description: _earlier, ...rest } = item
  return text === '' ? rest : { ...rest, description: text }
}

/** The item with the mark `deprecated`, and without the key once the mark is taken away. */
export function withDeprecated(item: ItemDraft, deprecated: boolean): ItemDraft {
  return withMark(item, 'deprecated', deprecated)
}

/** `holder` with `text` under `key`, and without the key for an empty text. */
export function withText<T extends object>(holder: T, key: keyof T & string, text: string): T {
  const rest = Object.fromEntries(Object.entries(holder).filter(([name]) => name !== key)) as T
  return text === '' ? rest : { ...rest, [key]: text }
}

/** The item with `style`, and without the key for the empty choice. */
export function withStyle(item: ItemDraft, style: ItemDraft['style'] | ''): ItemDraft {
  const { style: _earlier, ...rest } = item
  return style === '' || style === undefined ? rest : { ...rest, style }
}

/** The draft with `type` as the form of its request body, and without the key for the empty choice. */
export function withRequestType(draft: SpecDraft, type: SpecDraft['requestContentType'] | ''): SpecDraft {
  const { requestContentType: _earlier, ...rest } = draft
  return type === '' || type === undefined ? rest : { ...rest, requestContentType: type }
}

/** The draft with `tags`, and without the key for an empty list. */
export function withTags(draft: SpecDraft, tags: string[]): SpecDraft {
  return withList(draft, 'tags', tags)
}

/** The draft with `servers`, and without the key for an empty list. */
export function withServers(draft: SpecDraft, servers: string[]): SpecDraft {
  return withList(draft, 'servers', servers)
}

/** The draft with the mark `deprecated`, and without the key once the mark is taken away. */
export function withEndpointDeprecated(draft: SpecDraft, deprecated: boolean): SpecDraft {
  return withMark(draft, 'deprecated', deprecated)
}

/** The draft with `security` as its schemes, and without the key for an empty list. */
export function withSecurity(draft: SpecDraft, security: SecurityDraft[]): SpecDraft {
  return withList(draft, 'security', security)
}

/** The scheme with `type`: its `id` stays, and the keys of the earlier type go. */
export function changeSchemeType(scheme: SecurityDraft, type: SecurityDraft['type']): SecurityDraft {
  return { ...emptyScheme(), id: scheme.id, type }
}

/** `flows` with the flow `name` at the end when `checked`, else without it. */
export function toggleFlow(flows: FlowDraft[], name: FlowDraft['name'], checked: boolean): FlowDraft[] {
  const rest = flows.filter((flow) => flow.name !== name)
  if (!checked) return rest
  return flows.length === rest.length ? [...flows, emptyFlow(name)] : flows
}

/** The draft with `others` as the responses beside `accepted` and `rejected`, and without the key for an empty list. */
export function withOthers(draft: SpecDraft, others: NamedResponseDraft[]): SpecDraft {
  const { accepted, rejected } = draft.output
  return { ...draft, output: others.length === 0 ? { accepted, rejected } : { accepted, rejected, others } }
}

/** The response with `text` as its content type, and without the key for an empty text. */
export function withContentType<T extends ResponseDraft>(response: T, text: string): T {
  return withText(response, 'contentType', text)
}

/** The response with `headers`, and without the key for an empty list. */
export function withHeaders<T extends ResponseDraft>(response: T, headers: HeaderDraft[]): T {
  return withList(response, 'headers', headers)
}

/** A new rule: one empty row under `when`, which a rule needs at least one of. */
export function newRule(): RuleDraft {
  return { id: '', when: [{ item: '', value: '', kind: 'string' }], require: [], forbid: [], response: null }
}

/** The choices of the data type pull-down: a `type`, or a `format` of a string. `decimal` stands for the type `number`. */
export const KINDS = ['integer', 'decimal', 'string', 'date', 'datetime', 'boolean', 'uuid', 'array', 'object', 'any', ...FORMS] as const
export type Kind = (typeof KINDS)[number]

const KIND_TYPE: Record<Kind, TypeName | FormName> = {
  integer: 'integer',
  decimal: 'number',
  string: 'string',
  date: 'string',
  datetime: 'string',
  boolean: 'boolean',
  uuid: 'string',
  array: 'array',
  object: 'object',
  any: 'any',
  $ref: '$ref',
  allOf: 'allOf',
  anyOf: 'anyOf',
  oneOf: 'oneOf',
  not: 'not'
}
const KIND_FORMAT: Record<Kind, SchemaDraft['format']> = {
  integer: '',
  decimal: '',
  string: '',
  date: 'date',
  datetime: 'date-time',
  boolean: '',
  uuid: 'uuid',
  array: '',
  object: '',
  any: '',
  $ref: '',
  allOf: '',
  anyOf: '',
  oneOf: '',
  not: ''
}

/** The choice of the data type pull-down that shows a schema, and '' for a schema without a type. */
export function kindOf(schema: SchemaDraft): Kind | '' {
  if (schema.type === '') return ''
  if (schema.type === 'number') return 'decimal'
  if (schema.type !== 'string') return schema.type
  if (schema.format === 'date-time') return 'datetime'
  return schema.format === 'date' || schema.format === 'uuid' ? schema.format : 'string'
}

/**
 * The schema of a changed data type. The title, the description and the marks `deprecated`, `readOnly` and `writeOnly`
 * stay, every other keyword starts empty, and a format choice sets `format`.
 */
export function changeKind(schema: SchemaDraft, kind: Kind | ''): SchemaDraft {
  if (kindOf(schema) === kind) return schema
  const { title, description, deprecated, readOnly, writeOnly } = schema
  const kept = { ...emptySchema(), title, description, deprecated, readOnly, writeOnly }
  if (kind === '') return kept
  const type = KIND_TYPE[kind]
  const members = type === 'allOf' || type === 'anyOf' || type === 'oneOf' ? [emptySchema(), emptySchema()] : []
  return { ...kept, type, format: KIND_FORMAT[kind], items: type === 'array' ? emptySchema() : null, members, not: type === 'not' ? emptySchema() : null }
}

/** The most digits a number holds in all, which is the limit of the significant digits of a bound. */
const MAX_DIGITS = 15
/** The most digits after the decimal point that `multipleOf` holds. */
const MAX_FRACTION_DIGITS = 6
const PLAIN_BOUND = /^([0-9]+)(\.[0-9]+)?$/
const ALL_NINES = /^9+(\.9+)?$/
const POWER_OF_TEN = /^(1|0\.(0*)1)$/

function nines(whole: number, fraction: number): string {
  return '9'.repeat(whole) + (fraction > 0 ? `.${'9'.repeat(fraction)}` : '')
}

function count(text: string, least: number, most: number): number | null {
  if (!/^[0-9]+$/.test(text)) return null
  const value = Number(text)
  return value >= least && value <= most ? value : null
}

/**
 * The digits a numeric schema shows: `whole` counts the digits before the decimal point of `maximum`, and `fraction`
 * the digits after the point that a `multipleOf` of 1, 0.1, 0.01 and so on allows. Each is '' where the schema gives none.
 */
export function digitsOf(schema: SchemaDraft): { whole: string; fraction: string } {
  const bound = PLAIN_BOUND.exec(schema.maximum)
  const step = POWER_OF_TEN.exec(schema.multipleOf)
  return {
    whole: bound ? String(bound[1].replace(/^0+(?=[0-9])/, '').length) : '',
    fraction: step ? String(step[2] === undefined ? 0 : step[2].length + 1) : ''
  }
}

/**
 * The schema with `text` digits before the decimal point: `maximum` becomes that many nines, with the nines of the
 * fraction digits after them, and an absent lower bound becomes 0. An empty `text` removes `maximum`; a text that is
 * no count from 1 to the digits a number can hold changes nothing.
 */
export function setWholeDigits(schema: SchemaDraft, text: string): SchemaDraft {
  if (text === '') return { ...schema, maximum: '' }
  const fraction = Number(digitsOf(schema).fraction)
  const whole = count(text, 1, MAX_DIGITS - fraction)
  if (whole === null) return schema
  const open = schema.minimum === '' && schema.exclusiveMinimum === ''
  return { ...schema, maximum: nines(whole, fraction), exclusiveMaximum: '', minimum: open ? '0' : schema.minimum }
}

/**
 * The schema of a decimal with `text` digits after the decimal point: `multipleOf` becomes 1, 0.1, 0.01 and so on, and
 * a `maximum` made of nines alone takes that many nines after its point. An empty `text` removes `multipleOf`.
 */
export function setFractionDigits(schema: SchemaDraft, text: string): SchemaDraft {
  const whole = ALL_NINES.test(schema.maximum) ? schema.maximum.split('.')[0].length : null
  const fraction = text === '' ? 0 : count(text, 0, Math.min(MAX_FRACTION_DIGITS, MAX_DIGITS - (whole ?? 0)))
  if (fraction === null) return schema
  const multipleOf = text === '' ? '' : fraction === 0 ? '1' : `0.${'0'.repeat(fraction - 1)}1`
  return { ...schema, multipleOf, maximum: whole === null ? schema.maximum : nines(whole, fraction) }
}

/** The schema of a changed `type`: every keyword starts empty, and an `array` gets an empty element schema. */
export function changeType(schema: SchemaDraft, type: TypeName | ''): SchemaDraft {
  if (schema.type === type) return schema
  return { ...emptySchema(), type, items: type === 'array' ? emptySchema() : null }
}

/** The `examples` that go with a `pattern`: none without one, and the current pair or an empty pair with one. */
export function examplesFor(pattern: string | null, current: ExamplesDraft | null): ExamplesDraft | null {
  return pattern === null ? null : (current ?? { valid: '', invalid: '' })
}

/**
 * An object schema with one more property, with an empty schema. The property is required, unless a property
 * without a name exists already: the two then share one entry of `required`, and the earlier one keeps its choice.
 */
export function addProperty(schema: SchemaDraft): SchemaDraft {
  const unnamed = schema.properties.some((property) => property.name === '')
  return {
    ...schema,
    properties: [...schema.properties, { name: '', schema: emptySchema() }],
    required: unnamed || schema.required.includes('') ? schema.required : [...schema.required, '']
  }
}

/** Renames the property at `index` and its entry in `required`; an entry another property still holds stays, and the new name joins it. */
export function renameProperty(schema: SchemaDraft, index: number, name: string): SchemaDraft {
  const old = schema.properties[index].name
  const properties = schema.properties.map((p, i) => (i === index ? { ...p, name } : p))
  if (!schema.required.includes(old)) return { ...schema, properties }
  const shared = schema.properties.some((p, i) => i !== index && p.name === old)
  const renamed = shared ? [...schema.required, name] : schema.required.map((entry) => (entry === old ? name : entry))
  return { ...schema, properties, required: renamed.filter((entry, i) => renamed.indexOf(entry) === i) }
}

/** Removes the property at `index` and its entry in `required`, unless another property holds the same name. */
export function removeProperty(schema: SchemaDraft, index: number): SchemaDraft {
  const old = schema.properties[index].name
  const properties = schema.properties.filter((_, i) => i !== index)
  const shared = properties.some((p) => p.name === old)
  return { ...schema, properties, required: shared ? schema.required : schema.required.filter((entry) => entry !== old) }
}

/** Marks the property at `index` as required or optional. */
export function setPropertyRequired(schema: SchemaDraft, index: number, required: boolean): SchemaDraft {
  const name = schema.properties[index].name
  const has = schema.required.includes(name)
  if (required === has) return schema
  return { ...schema, required: required ? [...schema.required, name] : schema.required.filter((entry) => entry !== name) }
}

/** The kind a `when` row writes its value in, from the type of its item. */
export function whenKind(type: TypeName | FormName | '', value: string): 'string' | 'number' | 'boolean' {
  if (type === 'boolean' && (value === 'true' || value === 'false')) return 'boolean'
  if ((type === 'integer' || type === 'number') && NUMBER_TEXT.test(value)) return 'number'
  return 'string'
}

/** The draft with `input`, and with each `when` row of an item whose type changed written in the kind of its new type. */
export function withInput(draft: SpecDraft, input: LocationDraft[]): SpecDraft {
  // An item is the same item when it keeps its place and its name: a rename or a row added above changes no type.
  const changed = new Map<string, TypeName | FormName | ''>()
  for (const group of input) {
    const before = draft.input.find((earlier) => earlier.location === group.location)?.items ?? []
    group.items.forEach((item, index) => {
      const old = before[index]
      if (old !== undefined && old.name === item.name && old.schema.type !== item.schema.type) changed.set(item.name, item.schema.type)
    })
  }
  if (changed.size === 0) return { ...draft, input }
  const rules = draft.rules.map((rule) => ({
    ...rule,
    when: rule.when.map((row) => (changed.has(row.item) && row.kind !== 'present' ? { ...row, kind: whenKind(changed.get(row.item) as TypeName | FormName | '', row.value) } : row))
  }))
  return { ...draft, input, rules }
}

function itemsOf(draft: SpecDraft): ItemDraft[] {
  return draft.input.flatMap((location) => location.items)
}

/** The schema of the first item directly under a location with this name. */
export function itemSchemaOf(draft: SpecDraft, name: string): SchemaDraft | undefined {
  return itemsOf(draft).find((item) => item.name === name)?.schema
}

/** The logical name of the first item directly under a location with this name, and '' where it has none. */
export function itemTitleOf(draft: SpecDraft, name: string): string {
  return itemSchemaOf(draft, name)?.title ?? ''
}

/** The names a `when` row can choose: items of type string, integer, number or boolean, and the row's own item. A `present` row takes an item of any type. */
export function whenItemNames(draft: SpecDraft, current: string, present = false): string[] {
  const names = itemsOf(draft)
    .filter((item) => item.name !== '' && (present || WHEN_TYPES.includes(item.schema.type)))
    .map((item) => item.name)
  const unique = names.filter((name, i) => names.indexOf(name) === i)
  return current !== '' && !unique.includes(current) ? [...unique, current] : unique
}

/**
 * The names the checkboxes of Required items and Forbidden items list: the optional items a rule can name, then each
 * name the list already holds. A rule names no nullable item.
 */
export function checklistNames(draft: SpecDraft, held: string[]): string[] {
  const names = itemsOf(draft)
    .filter((item) => item.required === false && item.name !== '' && item.schema.nullable !== true)
    .map((item) => item.name)
  const unique = names.filter((name, i) => names.indexOf(name) === i)
  return [...unique, ...held.filter((name, i) => !unique.includes(name) && held.indexOf(name) === i)]
}

/** The list after ticking appends `name` and unticking removes it. */
export function toggleName(list: string[], name: string, checked: boolean): string[] {
  if (checked) return list.includes(name) ? list : [...list, name]
  return list.filter((entry) => entry !== name)
}

/** The file name a save of an unnamed document suggests: `<endpoint>.yaml`, or null where the document has a name or `endpoint` is empty. */
export function suggestedFileName(endpoint: string, documentName: string | null): string | null {
  return documentName === null && endpoint !== '' ? `${endpoint}.yaml` : null
}
