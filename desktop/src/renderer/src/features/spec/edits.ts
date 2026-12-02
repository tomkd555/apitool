import {
  emptySchema,
  type ExamplesDraft,
  type ItemDraft,
  type LocationDraft,
  type RuleDraft,
  type SchemaDraft,
  type SpecDraft,
  type TypeName
} from '../../../../shared/spec/draft'
import { NUMBER_TEXT } from '../../../../shared/spec/toYaml'

const WHEN_TYPES: readonly string[] = ['string', 'integer', 'number', 'boolean']

/** A new item: required, with an empty schema. */
export function newItem(): ItemDraft {
  return { name: '', required: true, schema: emptySchema(), examples: null }
}

export function newRule(): RuleDraft {
  return { id: '', when: [], require: [], forbid: [], response: null }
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
export function whenKind(type: TypeName | '', value: string): 'string' | 'number' | 'boolean' {
  if (type === 'boolean' && (value === 'true' || value === 'false')) return 'boolean'
  if ((type === 'integer' || type === 'number') && NUMBER_TEXT.test(value)) return 'number'
  return 'string'
}

/** The draft with `input`, and with each `when` row of an item whose type changed written in the kind of its new type. */
export function withInput(draft: SpecDraft, input: LocationDraft[]): SpecDraft {
  // An item is the same item when it keeps its place and its name: a rename or a row added above changes no type.
  const changed = new Map<string, TypeName | ''>()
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
    when: rule.when.map((row) => (changed.has(row.item) ? { ...row, kind: whenKind(changed.get(row.item) as TypeName | '', row.value) } : row))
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

/** The names a `when` row can choose: items of type string, integer, number or boolean, and the row's own item. */
export function whenItemNames(draft: SpecDraft, current: string): string[] {
  const names = itemsOf(draft)
    .filter((item) => item.name !== '' && WHEN_TYPES.includes(item.schema.type))
    .map((item) => item.name)
  const unique = names.filter((name, i) => names.indexOf(name) === i)
  return current !== '' && !unique.includes(current) ? [...unique, current] : unique
}

/** The names the checkboxes of Required items and Forbidden items list: the optional items, then each name the list already holds. */
export function checklistNames(draft: SpecDraft, held: string[]): string[] {
  const names = itemsOf(draft)
    .filter((item) => item.required === false && item.name !== '')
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
