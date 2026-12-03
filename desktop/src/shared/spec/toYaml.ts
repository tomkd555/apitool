import { parseDocument, stringify } from 'yaml'
import {
  emptySchema,
  type ExamplesDraft,
  type ItemDraft,
  type ResponseDraft,
  type RuleDraft,
  type SchemaDraft,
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

function examplesNode(examples: ExamplesDraft): MapNode {
  return { map: [['valid', text(examples.valid)], ['invalid', text(examples.invalid)]] }
}

function schemaNode(schema: SchemaDraft, nested: boolean): MapNode {
  if (schema.type === '') return { map: [] }
  const map: Entry[] = [['type', schema.type]]
  if (schema.title !== '') map.push(['title', text(schema.title)])
  const numeric = (key: 'minLength' | 'maxLength' | 'minimum' | 'maximum' | 'exclusiveMinimum' | 'exclusiveMaximum' | 'multipleOf' | 'minItems' | 'maxItems'): void => {
    if (schema[key] !== '') map.push([key, number(schema[key])])
  }
  switch (schema.type) {
    case 'string':
      numeric('minLength')
      numeric('maxLength')
      if (schema.enum.length > 0) map.push(['enum', { seq: schema.enum.map(text) }])
      if (schema.pattern !== null) map.push(['pattern', text(schema.pattern)])
      if (schema.format !== '') map.push(['format', schema.format])
      if (nested && schema.examples !== null) map.push(['examples', examplesNode(schema.examples)])
      break
    case 'integer':
    case 'number':
      numeric('minimum')
      numeric('maximum')
      numeric('exclusiveMinimum')
      numeric('exclusiveMaximum')
      numeric('multipleOf')
      break
    case 'array':
      map.push(['items', schemaNode(schema.items ?? emptySchema(), true)])
      numeric('minItems')
      numeric('maxItems')
      break
    case 'object':
      if (schema.properties.length > 0) {
        map.push(['properties', { map: schema.properties.map((p): Entry => [p.name, schemaNode(p.schema, true)]) }])
      }
      if (schema.required.length > 0) map.push(['required', { seq: schema.required.map(text) }])
      break
    default:
      break
  }
  return { map }
}

function itemNode(item: ItemDraft): MapNode {
  const map: Entry[] = []
  if (item.required !== null) map.push(['required', item.required ? 'true' : 'false'])
  map.push(['schema', schemaNode(item.schema, false)])
  if (item.examples !== null) map.push(['examples', examplesNode(item.examples)])
  return { map }
}

function responseNode(response: ResponseDraft): MapNode {
  return { map: [['status', number(response.status)], ['schema', schemaNode(response.schema, false)]] }
}

function ruleNode(rule: RuleDraft): MapNode {
  const when: Entry[] = rule.when.map((row): Entry => {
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
  if (draft.combination !== '') root.push(['combination', draft.combination])
  if (draft.language !== undefined) root.push(['language', draft.language])
  if (draft.platform !== undefined) root.push(['platform', draft.platform])
  if (draft.input.length > 0) {
    root.push(['input', { map: draft.input.map((l): Entry => [l.location, { map: l.items.map((i): Entry => [i.name, itemNode(i)]) }]) }])
  }
  if (draft.rules.length > 0) root.push(['rules', { seq: draft.rules.map(ruleNode) }])
  root.push([
    'output',
    { map: [['accepted', responseNode(draft.output.accepted)], ['rejected', responseNode(draft.output.rejected)]] }
  ])
  const out: string[] = []
  emitMap(root, '', out)
  return `${out.join('\n')}\n`
}
