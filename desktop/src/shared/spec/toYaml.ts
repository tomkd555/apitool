import { parseDocument, stringify } from 'yaml'
import {
  emptySchema,
  FORMS,
  type ExamplesDraft,
  type FormName,
  type ItemDraft,
  type ResponseDraft,
  type RuleDraft,
  type SchemaDraft,
  type SecurityDraft,
  type SpecDraft
} from './draft'

/** The text that a numeric field writes as a plain scalar. */
export const NUMBER_TEXT = /^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$/

type Entry = [string, Node]
interface MapNode {
  map: Entry[]
}
interface SeqNode {
  seq: Array<string | MapNode>
}
/** A rendered scalar, a map or a sequence. */
type Node = string | MapNode | SeqNode

/** Double-quoted scalar. The characters that JSON leaves raw but YAML may read as line breaks are escaped. */
function quote(value: string): string {
  return JSON.stringify(value).replace(
    new RegExp('[\u0085\u2028\u2029\uFEFF]', 'g'),
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`
  )
}

/** The string as a scalar that YAML reads back as the same string. */
function text(value: string): string {
  const out = stringify(value, { lineWidth: 0 })
  const line = out.endsWith('\n') ? out.slice(0, -1) : out
  return line.includes('\n') || /^["'|>]/.test(line) ? quote(value) : line
}

/** YAML reads a key as an implicit key up to 1024 characters; a longer one takes the explicit `? key` form. */
const IMPLICIT_KEY_LIMIT = 1000

/** A key needs more care than a value: the plain form must still read as one key, and `<<` reads as a merge key under YAML 1.1. */
function keyText(value: string): string {
  if (value === '<<') return quote(value)
  const plain = text(value)
  if (plain.startsWith('"')) return plain
  const probe = value.length > IMPLICIT_KEY_LIMIT ? `? ${plain}
: 0` : `${plain}: 0`
  const read = parseDocument(probe).toJS({ mapAsMap: true }) as unknown
  const keys = read instanceof Map ? [...read.keys()] : []
  return keys.length === 1 && keys[0] === value ? plain : quote(value)
}

function number(value: string): string {
  return NUMBER_TEXT.test(value) ? value : text(value)
}

/** One line of JSON that YAML reads as the same value, or the text as a string. */
function json(value: string): string {
  const line = value.trim()
  try {
    const written = JSON.stringify(JSON.parse(line))
    const read = parseDocument(`a: ${line}`, { uniqueKeys: false })
    if (!/[\r\n]/.test(line) && read.errors.length === 0 && JSON.stringify((read.toJS() as { a: unknown }).a) === written) return line
  } catch {
    // The text is no JSON.
  }
  return text(value)
}

function flag(value: boolean): string {
  return value ? 'true' : 'false'
}

function examplesNode(examples: ExamplesDraft): MapNode {
  return { map: [['valid', text(examples.valid)], ['invalid', text(examples.invalid)]] }
}

/** `"#/definitions/<Name>"`, and the empty text for a name the reader has not chosen. */
function reference(name: string): string {
  return text(name === '' ? '' : `#/definitions/${name}`)
}

/** The marks `deprecated`, `readOnly` and `writeOnly` that close the keys of a schema. */
function pushMarks(schema: SchemaDraft, map: Entry[]): void {
  for (const key of ['deprecated', 'readOnly', 'writeOnly'] as const) {
    const held = schema[key]
    if (held !== null) map.push([key, flag(held)])
  }
}

/** A schema written as `$ref`, `allOf`, `anyOf`, `oneOf` or `not`: that key first, then the keys beside it. */
function formNode(schema: SchemaDraft, form: FormName): MapNode {
  const map: Entry[] = []
  if (form === '$ref') {
    map.push(['$ref', reference(schema.ref)])
  } else if (form === 'not') {
    map.push(['not', schemaNode(schema.not ?? emptySchema(), true)])
  } else {
    map.push([form, { seq: schema.members.map((member) => schemaNode(member, true)) }])
    if (schema.discriminator !== null) {
      const { propertyName, mapping } = schema.discriminator
      map.push(['discriminator', { map: [['propertyName', text(propertyName)], ['mapping', { map: mapping.map((row): Entry => [row.key, reference(row.ref)]) }]] }])
    }
  }
  if (schema.nullable !== null) map.push(['nullable', flag(schema.nullable)])
  if (schema.title !== '') map.push(['title', text(schema.title)])
  if (schema.description !== '') map.push(['description', text(schema.description)])
  if (schema.default !== null) map.push(['default', json(schema.default)])
  if (schema.example !== null) map.push(['example', json(schema.example)])
  pushMarks(schema, map)
  return { map }
}

function schemaNode(schema: SchemaDraft, nested: boolean): MapNode {
  if (schema.type === '') return { map: [] }
  if ((FORMS as readonly string[]).includes(schema.type)) return formNode(schema, schema.type as FormName)
  const map: Entry[] = [['type', schema.type]]
  if (schema.title !== '') map.push(['title', text(schema.title)])
  if (schema.description !== '') map.push(['description', text(schema.description)])
  const members = schema.type === 'string' ? text : number
  const value = schema.type === 'string' ? text : schema.type === 'integer' || schema.type === 'number' ? number : json
  const numeric = (key: 'minLength' | 'maxLength' | 'minimum' | 'maximum' | 'exclusiveMinimum' | 'exclusiveMaximum' | 'multipleOf' | 'minItems' | 'maxItems' | 'minProperties' | 'maxProperties'): void => {
    if (schema[key] !== '') map.push([key, number(schema[key])])
  }
  switch (schema.type) {
    case 'string':
      numeric('minLength')
      numeric('maxLength')
      if (schema.enum.length > 0) map.push(['enum', { seq: schema.enum.map(members) }])
      if (schema.pattern !== null) map.push(['pattern', text(schema.pattern)])
      if (schema.format !== '') map.push(['format', text(schema.format)])
      if (schema.const !== null) map.push(['const', text(schema.const)])
      if (nested && schema.examples !== null) map.push(['examples', examplesNode(schema.examples)])
      break
    case 'integer':
    case 'number':
      numeric('minimum')
      numeric('maximum')
      numeric('exclusiveMinimum')
      numeric('exclusiveMaximum')
      numeric('multipleOf')
      if (schema.enum.length > 0) map.push(['enum', { seq: schema.enum.map(members) }])
      if (schema.format !== '') map.push(['format', text(schema.format)])
      if (schema.const !== null) map.push(['const', number(schema.const)])
      break
    case 'boolean':
      if (schema.const !== null) map.push(['const', schema.const === 'true' || schema.const === 'false' ? schema.const : text(schema.const)])
      break
    case 'array':
      map.push(['items', schemaNode(schema.items ?? emptySchema(), true)])
      numeric('minItems')
      numeric('maxItems')
      if (schema.uniqueItems !== null) map.push(['uniqueItems', flag(schema.uniqueItems)])
      break
    case 'object':
      if (schema.properties.length > 0) {
        map.push(['properties', { map: schema.properties.map((p): Entry => [p.name, schemaNode(p.schema, true)]) }])
      }
      if (schema.required.length > 0) map.push(['required', { seq: schema.required.map(text) }])
      if (schema.additionalProperties !== null) {
        const additional = schema.additionalProperties
        map.push(['additionalProperties', typeof additional === 'boolean' ? flag(additional) : schemaNode(additional, true)])
      }
      if (schema.patternProperties.length > 0) {
        map.push(['patternProperties', { map: schema.patternProperties.map((p): Entry => [p.pattern, schemaNode(p.schema, true)]) }])
      }
      numeric('minProperties')
      numeric('maxProperties')
      break
    default:
      break
  }
  if (schema.nullable !== null) map.push(['nullable', flag(schema.nullable)])
  if (schema.default !== null) map.push(['default', value(schema.default)])
  if (schema.example !== null) map.push(['example', value(schema.example)])
  pushMarks(schema, map)
  return { map }
}

function itemNode(item: ItemDraft): MapNode {
  const map: Entry[] = []
  if (item.required !== null) map.push(['required', flag(item.required)])
  if (item.description !== undefined) map.push(['description', text(item.description)])
  if (item.deprecated !== undefined) map.push(['deprecated', flag(item.deprecated)])
  if (item.style !== undefined) map.push(['style', item.style])
  map.push(['schema', schemaNode(item.schema, false)])
  if (item.examples !== null) map.push(['examples', examplesNode(item.examples)])
  return { map }
}

function responseNode(response: ResponseDraft): MapNode {
  const map: Entry[] = [['status', number(response.status)]]
  if (response.description !== undefined) map.push(['description', text(response.description)])
  if (response.contentType !== undefined) map.push(['contentType', text(response.contentType)])
  if (response.headers !== undefined) {
    const headers = response.headers.map((header): Entry => {
      const entry: Entry[] = []
      if (header.required !== null) entry.push(['required', flag(header.required)])
      entry.push(['schema', schemaNode(header.schema, false)])
      return [header.name, { map: entry }]
    })
    map.push(['headers', { map: headers }])
  }
  // A response whose schema has no type has no body, and the file has no `schema` key for it.
  if (response.schema.type !== '') map.push(['schema', schemaNode(response.schema, false)])
  return { map }
}

function schemeNode(scheme: SecurityDraft): MapNode {
  const map: Entry[] = [['id', text(scheme.id)], ['type', text(scheme.type)]]
  for (const key of ['in', 'name', 'scheme', 'bearerFormat'] as const) {
    if (scheme[key] !== '') map.push([key, text(scheme[key])])
  }
  if (scheme.flows.length > 0) {
    const flows = scheme.flows.map((flow): Entry => {
      const entry: Entry[] = []
      for (const key of ['authorizationUrl', 'tokenUrl', 'refreshUrl'] as const) {
        if (flow[key] !== '') entry.push([key, text(flow[key])])
      }
      entry.push(['scopes', { map: flow.scopes.map((scope): Entry => [scope.name, text(scope.description)]) }])
      return [flow.name, { map: entry }]
    })
    map.push(['flows', { map: flows }])
  }
  if (scheme.openIdConnectUrl !== '') map.push(['openIdConnectUrl', text(scheme.openIdConnectUrl)])
  if (scheme.scopes.length > 0) map.push(['scopes', { seq: scheme.scopes.map(text) }])
  return { map }
}

function ruleNode(rule: RuleDraft): MapNode {
  const when: Entry[] = rule.when.map((row): Entry => {
    if (row.kind === 'present') return [row.item, { map: [['present', row.value === 'true' || row.value === 'false' ? row.value : text(row.value)]] }]
    if (row.kind === 'number') return [row.item, number(row.value)]
    if (row.kind === 'boolean' && (row.value === 'true' || row.value === 'false')) return [row.item, row.value]
    return [row.item, text(row.value)]
  })
  const map: Entry[] = [['id', text(rule.id)], ['when', { map: when }]]
  if (rule.require.length > 0) map.push(['require', { seq: rule.require.map(text) }])
  if (rule.forbid.length > 0) map.push(['forbid', { seq: rule.forbid.map(text) }])
  if (rule.response !== null) map.push(['response', responseNode(rule.response)])
  return { map }
}

function emitMap(entries: Entry[], pad: string, out: string[]): void {
  for (const [key, value] of entries) {
    const explicit = key.length > IMPLICIT_KEY_LIMIT
    if (explicit) out.push(`${pad}? ${keyText(key)}`)
    const head = explicit ? `${pad}:` : `${pad}${keyText(key)}:`
    if (typeof value === 'string') out.push(`${head} ${value}`)
    else if ('map' in value) {
      if (value.map.length === 0) out.push(`${head} {}`)
      else {
        out.push(head)
        emitMap(value.map, `${pad}  `, out)
      }
    } else if (value.seq.length === 0) {
      out.push(`${head} []`)
    } else {
      out.push(head)
      emitSeq(value.seq, `${pad}  `, out)
    }
  }
}

function emitSeq(items: Array<string | MapNode>, pad: string, out: string[]): void {
  for (const item of items) {
    if (typeof item === 'string') out.push(`${pad}- ${item}`)
    else if (item.map.length === 0) out.push(`${pad}- {}`)
    else {
      const start = out.length
      emitMap(item.map, `${pad}  `, out)
      out[start] = `${pad}- ${out[start].slice(pad.length + 2)}`
    }
  }
}

/** Writes a draft as the text of a spec file. */
export function toYaml(draft: SpecDraft): string {
  const root: Entry[] = [
    ['endpoint', text(draft.endpoint)],
    ['method', text(draft.method)],
    ['path', text(draft.path)]
  ]
  if (draft.summary !== undefined) root.push(['summary', text(draft.summary)])
  if (draft.description !== undefined) root.push(['description', text(draft.description)])
  if (draft.tags !== undefined) root.push(['tags', { seq: draft.tags.map(text) }])
  if (draft.deprecated !== undefined) root.push(['deprecated', flag(draft.deprecated)])
  if (draft.security !== undefined) root.push(['security', { seq: draft.security.map(schemeNode) }])
  if (draft.servers !== undefined) root.push(['servers', { seq: draft.servers.map(text) }])
  if (draft.requestContentType !== undefined) root.push(['requestContentType', draft.requestContentType])
  if (draft.combination !== '') root.push(['combination', draft.combination])
  if (draft.language !== undefined) root.push(['language', draft.language])
  if (draft.platform !== undefined) root.push(['platform', draft.platform])
  if (draft.definitions !== undefined) {
    root.push(['definitions', { map: draft.definitions.map((definition): Entry => [definition.name, schemaNode(definition.schema, true)]) }])
  }
  if (draft.input.length > 0) {
    root.push(['input', { map: draft.input.map((l): Entry => [l.location, { map: l.items.map((i): Entry => [i.name, itemNode(i)]) }]) }])
  }
  if (draft.rules.length > 0) root.push(['rules', { seq: draft.rules.map(ruleNode) }])
  root.push([
    'output',
    {
      map: [
        ['accepted', responseNode(draft.output.accepted)],
        ['rejected', responseNode(draft.output.rejected)],
        ...(draft.output.others ?? []).map((other): Entry => [other.name, responseNode(other)])
      ]
    }
  ])
  const out: string[] = []
  emitMap(root, '', out)
  return `${out.join('\n')}\n`
}
