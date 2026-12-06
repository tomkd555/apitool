import { CST, type Document, isAlias, isMap, isNode, isScalar, isSeq, Lexer, LineCounter, parseDocument, type Scalar } from 'yaml'
import {
  API_KEY_PLACES,
  emptyFlow,
  emptyResponse,
  emptySchema,
  emptyScheme,
  FLOWS,
  FORMS,
  HTTP_SCHEMES,
  LOCATIONS,
  METHODS,
  PLATFORMS,
  REQUEST_TYPES,
  SCHEME_TYPES,
  STYLES,
  TYPES,
  type DiscriminatorDraft,
  type ExamplesDraft,
  type FlowDraft,
  type FormName,
  type HeaderDraft,
  type ItemDraft,
  type LocationDraft,
  type NamedResponseDraft,
  type PatternDraft,
  type PropertyDraft,
  type ResponseDraft,
  type RuleDraft,
  type SchemaDraft,
  type SecurityDraft,
  type SpecDraft,
  type TypeName,
  type WhenDraft
} from './draft'
import { LANGS } from '../api'
import { NUMBER_TEXT } from './toYaml'

export interface Problem {
  location: string
  line?: number
  message: string
}

export type FromYamlResult =
  | { ok: true; draft: SpecDraft; comments: boolean }
  | { ok: false; problems: Problem[] }

const BAD_VALUE = 'The form cannot show this value.'
const unknownKey = (key: string): string => `The form has no field for the key "${key}".`
const duplicateKey = (key: string): string => `The key "${key}" is written twice.`
const yamlError = (detail: string): string => `Could not read the file as YAML. ${detail}`

const NUMERIC_KEYWORDS = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'enum', 'format', 'const']
const KEYWORDS: Record<TypeName, readonly string[]> = {
  string: ['minLength', 'maxLength', 'enum', 'pattern', 'format', 'const', 'nullable'],
  integer: [...NUMERIC_KEYWORDS, 'nullable'],
  number: [...NUMERIC_KEYWORDS, 'nullable'],
  boolean: ['const', 'nullable'],
  array: ['items', 'minItems', 'maxItems', 'uniqueItems', 'nullable'],
  object: ['properties', 'required', 'additionalProperties', 'patternProperties', 'minProperties', 'maxProperties', 'nullable'],
  any: []
}
/** The keys of every type. */
const COMMON = ['title', 'description', 'default', 'example', 'deprecated', 'readOnly', 'writeOnly']
/** `$ref` of a definition: the name as the form holds it is the part after the prefix. */
const DEFINITION_REF = /^#\/definitions\/([A-Z][A-Za-z0-9]*)$/

const MAX_DEPTH = 100
const MAX_ALIASES = 100

class AliasLimitError extends Error {}

/** Whether JSON can write the value: null, a boolean, a finite number, a string, and lists and maps of those. */
function isJson(value: unknown): boolean {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(isJson)
  return typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype && Object.values(value as object).every(isJson)
}

/** The source text of a number scalar when it is a decimal number, else the decimal form of its value. */
function numberText(scalar: Scalar): string {
  const source = typeof scalar.source === 'string' ? scalar.source : ''
  return NUMBER_TEXT.test(source) ? source : String(scalar.value)
}

function join(location: string, segment: string | number): string {
  if (typeof segment === 'number') return `${location}[${segment}]`
  return location === '' ? segment : `${location}.${segment}`
}

interface Named {
  name: string
  value: unknown
}

class Reader {
  readonly problems: Problem[] = []
  private aliases = 0

  constructor(
    private readonly doc: Document.Parsed,
    private readonly lines: LineCounter,
    private readonly source: string
  ) {}

  private problem(location: string, message: string, node?: unknown): void {
    const range = (node as { range?: [number, number, number] | null } | null | undefined)?.range
    const entry: Problem = { location, message }
    if (range) entry.line = this.lines.linePos(range[0]).line
    this.problems.push(entry)
  }

  private bad(location: string, node: unknown): void {
    this.problem(location, BAD_VALUE, node)
  }

  private res(node: unknown): unknown {
    let current = node
    for (let i = 0; i < MAX_DEPTH && isAlias(current); i++) {
      if (++this.aliases > MAX_ALIASES) throw new AliasLimitError()
      current = current.resolve(this.doc)
    }
    return current
  }

  /** The key as text, or undefined for a key that is a map or a list. */
  private keyOf(key: unknown): string | undefined {
    const node = this.res(key)
    return isScalar(node) ? String(node.value) : undefined
  }

  private keyLabel(key: unknown): string {
    const text = this.keyOf(key)
    if (text !== undefined) return text
    const range = (this.res(key) as { range?: [number, number, number] | null } | null)?.range
    return range ? this.source.slice(range[0], range[1]).trim() : ''
  }

  /** A map whose keys are all keys of the format. */
  private formatMap(node: unknown, location: string, allowed: readonly string[]): Map<string, unknown> {
    const found = new Map<string, unknown>()
    const map = this.res(node)
    if (!isMap(map)) {
      this.bad(location, node)
      return found
    }
    for (const pair of map.items) {
      const key = this.keyOf(pair.key)
      const label = this.keyLabel(pair.key)
      if (key === undefined || !allowed.includes(key)) {
        this.problem(join(location, label), unknownKey(label), pair.key)
      } else if (found.has(key)) {
        this.problem(join(location, key), duplicateKey(key), pair.key)
      } else {
        found.set(key, pair.value)
      }
    }
    return found
  }

  /** A map of the reader's own names: order and duplicates stay. */
  private names(node: unknown, location: string): Named[] {
    const out: Named[] = []
    const map = this.res(node)
    if (!isMap(map)) {
      this.bad(location, node)
      return out
    }
    for (const pair of map.items) {
      const label = this.keyLabel(pair.key)
      if (this.keyOf(pair.key) === undefined) {
        this.problem(join(location, label), unknownKey(label), pair.key)
      } else {
        out.push({ name: label, value: pair.value })
      }
    }
    return out
  }

  private list(node: unknown, location: string): unknown[] {
    const seq = this.res(node)
    if (!isSeq(seq)) {
      this.bad(location, node)
      return []
    }
    return seq.items
  }

  private string(node: unknown, location: string): string | undefined {
    const scalar = this.res(node)
    if (isScalar(scalar) && typeof scalar.value === 'string') return scalar.value
    this.bad(location, node)
    return undefined
  }

  private strings(node: unknown, location: string): string[] {
    const out: string[] = []
    this.list(node, location).forEach((element, index) => {
      const value = this.string(element, join(location, index))
      if (value !== undefined) out.push(value)
    })
    return out
  }

  private select<T extends string>(node: unknown, location: string, options: readonly T[], empty: boolean): T | '' {
    const value = this.string(node, location)
    if (value === undefined) return ''
    if (empty && value === '') return ''
    if ((options as readonly string[]).includes(value)) return value as T
    this.bad(location, node)
    return ''
  }

  /** A number as text; `emptyOk` lets a quoted empty string stand for an empty field, as the form writes an empty status. */
  private number(node: unknown, location: string, emptyOk = false): string {
    const scalar = this.res(node)
    if (isScalar(scalar)) {
      if (typeof scalar.value === 'number' && Number.isFinite(scalar.value)) return numberText(scalar)
      if (typeof scalar.value === 'string' && (scalar.value !== '' || emptyOk) && !NUMBER_TEXT.test(scalar.value)) return scalar.value
    }
    this.bad(location, node)
    return ''
  }

  /** A string that the form writes a key for: a string of at least one character. */
  private filled(node: unknown, location: string): string {
    const value = this.string(node, location)
    if (value === '') this.bad(location, node)
    return value ?? ''
  }

  private flag(node: unknown, location: string): boolean | null {
    const scalar = this.res(node)
    if (isScalar(scalar) && typeof scalar.value === 'boolean') return scalar.value
    this.bad(location, node)
    return null
  }

  /** A value as JSON: its text in the file where that is one line of JSON, else the JSON of what YAML reads. */
  private json(node: unknown, location: string): string | null {
    const value = this.res(node)
    let read: unknown
    try {
      read = isNode(value) ? value.toJS(this.doc, { maxAliasCount: MAX_ALIASES }) : undefined
    } catch {
      read = undefined
    }
    if (!isJson(read)) {
      this.bad(location, node)
      return null
    }
    const written = JSON.stringify(read)
    const range = isNode(value) ? value.range : null
    const source = range ? this.source.slice(range[0], range[1]).trim() : ''
    try {
      if (!source.includes('\n') && JSON.stringify(JSON.parse(source)) === written) return source
    } catch {
      // The text in the file is no JSON.
    }
    return written
  }

  /** `default` or `example`, in the form the draft holds for the type. */
  private value(node: unknown, location: string, type: TypeName | FormName): string | null {
    if (type === 'string') return this.string(node, location) ?? null
    if (type === 'integer' || type === 'number') {
      const before = this.problems.length
      const text = this.number(node, location)
      return this.problems.length === before ? text : null
    }
    return this.json(node, location)
  }

  /** The `const` of a schema of `type`, in the form the draft holds it; null where the value cannot be shown. */
  private constant(node: unknown, location: string, type: 'string' | 'integer' | 'number' | 'boolean'): string | null {
    if (type !== 'boolean') return this.value(node, location, type)
    const flag = this.flag(node, location)
    return flag === null ? null : String(flag)
  }

  private examples(node: unknown, location: string): ExamplesDraft {
    const before = this.problems.length
    const map = this.formatMap(node, location, ['valid', 'invalid'])
    if (this.problems.length === before && !(map.has('valid') && map.has('invalid'))) this.bad(location, node)
    const read = (key: 'valid' | 'invalid'): string =>
      map.has(key) ? (this.string(map.get(key), join(location, key)) ?? '') : ''
    return { valid: read('valid'), invalid: read('invalid') }
  }

  /** The name of a definition from `"#/definitions/<Name>"`; '' stands for an empty text, as the form writes an unchosen name. */
  private reference(node: unknown, location: string): string {
    const text = this.string(node, location)
    if (text === undefined || text === '') return ''
    const name = DEFINITION_REF.exec(text)?.[1]
    if (name !== undefined) return name
    this.bad(location, node)
    return ''
  }

  private discriminator(node: unknown, location: string): DiscriminatorDraft {
    const map = this.formatMap(node, location, ['propertyName', 'mapping'])
    const mappingAt = join(location, 'mapping')
    return {
      propertyName: map.has('propertyName') ? (this.string(map.get('propertyName'), join(location, 'propertyName')) ?? '') : '',
      mapping: map.has('mapping')
        ? this.names(map.get('mapping'), mappingAt).map((entry) => ({ key: entry.name, ref: this.reference(entry.value, join(mappingAt, entry.name)) }))
        : []
    }
  }

  /** A schema written as `$ref`, `allOf`, `anyOf`, `oneOf` or `not`, with the keys beside it. */
  private form(out: SchemaDraft, form: FormName, node: unknown, location: string, depth: number): SchemaDraft {
    out.type = form
    // A `not` takes no `nullable`: the form shows none beside it.
    const map = this.formatMap(node, location, [form, ...(form === 'oneOf' ? ['discriminator'] : []), ...(form === 'not' ? [] : ['nullable']), ...COMMON])
    const at = (key: string): string => join(location, key)
    if (map.has('title')) out.title = this.filled(map.get('title'), at('title'))
    if (map.has('description')) out.description = this.filled(map.get('description'), at('description'))
    for (const key of ['deprecated', 'readOnly', 'writeOnly', 'nullable'] as const) {
      if (map.has(key)) out[key] = this.flag(map.get(key), at(key))
    }
    for (const key of ['default', 'example'] as const) {
      if (map.has(key)) out[key] = this.value(map.get(key), at(key), form)
    }
    if (form === '$ref') {
      if (map.has('$ref')) out.ref = this.reference(map.get('$ref'), at('$ref'))
    } else if (form === 'not') {
      out.not = this.schema(map.get('not'), at('not'), true, depth + 1)
    } else {
      out.members = this.list(map.get(form), at(form)).map((member, index) => this.schema(member, join(at(form), index), true, depth + 1))
      if (map.has('discriminator')) out.discriminator = this.discriminator(map.get('discriminator'), at('discriminator'))
    }
    return out
  }

  schema(node: unknown, location: string, nested: boolean, depth: number): SchemaDraft {
    const out = emptySchema()
    const raw = this.res(node)
    if (depth > MAX_DEPTH || !isMap(raw)) {
      this.bad(location, node)
      return out
    }
    const typePair = raw.items.find((pair) => this.keyOf(pair.key) === 'type')
    const form = typePair ? undefined : FORMS.find((name) => raw.items.some((pair) => this.keyOf(pair.key) === name))
    if (form !== undefined) return this.form(out, form, node, location, depth)
    if (typePair) {
      const type = this.select(typePair.value, join(location, 'type'), TYPES, false)
      if (type === '') return out
      out.type = type
    }
    const allowed = [
      'type',
      ...(out.type === '' ? [] : [...COMMON, ...KEYWORDS[out.type as TypeName]]),
      ...(out.type === 'string' && nested ? ['examples'] : [])
    ]
    const map = this.formatMap(node, location, allowed)
    const at = (key: string): string => join(location, key)
    const numeric = (key: 'minLength' | 'maxLength' | 'minimum' | 'maximum' | 'exclusiveMinimum' | 'exclusiveMaximum' | 'multipleOf' | 'minItems' | 'maxItems' | 'minProperties' | 'maxProperties'): void => {
      if (map.has(key)) out[key] = this.number(map.get(key), at(key))
    }
    // The form writes no key for an empty title, description or format, so a file that holds one cannot be shown.
    if (map.has('title')) out.title = this.filled(map.get('title'), at('title'))
    if (map.has('description')) out.description = this.filled(map.get('description'), at('description'))
    if (map.has('format')) out.format = this.filled(map.get('format'), at('format'))
    for (const key of ['deprecated', 'readOnly', 'writeOnly', 'nullable', 'uniqueItems'] as const) {
      if (map.has(key)) out[key] = this.flag(map.get(key), at(key))
    }
    if (out.type !== '') {
      const type = out.type
      for (const key of ['default', 'example'] as const) {
        if (map.has(key)) out[key] = this.value(map.get(key), at(key), type)
      }
    }
    if (map.has('enum')) {
      const list = this.res(map.get('enum'))
      const members = this.list(list, at('enum'))
      if (isSeq(list) && members.length === 0) this.bad(at('enum'), map.get('enum'))
      members.forEach((member, index) => {
        const value = out.type === 'string' ? this.string(member, join(at('enum'), index)) : this.number(member, join(at('enum'), index))
        // A member that is no string has no text, and a member that is no number reads as the empty text.
        if (value !== undefined && (out.type === 'string' || value !== '')) out.enum.push(value)
      })
    }
    if (map.has('const') && (out.type === 'string' || out.type === 'integer' || out.type === 'number' || out.type === 'boolean')) {
      out.const = this.constant(map.get('const'), at('const'), out.type)
    }
    if (out.type === 'string') {
      numeric('minLength')
      numeric('maxLength')
      if (map.has('pattern')) out.pattern = this.string(map.get('pattern'), at('pattern')) ?? null
      if (map.has('examples')) out.examples = this.examples(map.get('examples'), at('examples'))
    } else if (out.type === 'integer' || out.type === 'number') {
      numeric('minimum')
      numeric('maximum')
      numeric('exclusiveMinimum')
      numeric('exclusiveMaximum')
      numeric('multipleOf')
    } else if (out.type === 'array') {
      out.items = map.has('items') ? this.schema(map.get('items'), at('items'), true, depth + 1) : emptySchema()
      numeric('minItems')
      numeric('maxItems')
    } else if (out.type === 'object') {
      if (map.has('additionalProperties')) {
        const additional = this.res(map.get('additionalProperties'))
        out.additionalProperties = isMap(additional)
          ? this.schema(additional, at('additionalProperties'), true, depth + 1)
          : this.flag(additional, at('additionalProperties'))
      }
      if (map.has('patternProperties')) {
        const patternsAt = at('patternProperties')
        // The form writes no key for an empty list, so a file that holds one cannot be shown.
        if (this.isEmpty(map.get('patternProperties'))) this.bad(patternsAt, map.get('patternProperties'))
        out.patternProperties = this.names(map.get('patternProperties'), patternsAt).map(
          (entry): PatternDraft => ({
            pattern: entry.name,
            schema: this.schema(entry.value, join(patternsAt, entry.name), true, depth + 1)
          })
        )
      }
      numeric('minProperties')
      numeric('maxProperties')
      if (map.has('properties')) {
        const propertiesAt = at('properties')
        out.properties = this.names(map.get('properties'), propertiesAt).map(
          (entry): PropertyDraft => ({
            name: entry.name,
            schema: this.schema(entry.value, join(propertiesAt, entry.name), true, depth + 1)
          })
        )
      }
      if (map.has('required')) {
        const requiredAt = at('required')
        this.list(map.get('required'), requiredAt).forEach((element, index) => {
          const name = this.string(element, join(requiredAt, index))
          if (name === undefined) return
          if (!out.properties.some((p) => p.name === name) || out.required.includes(name)) {
            this.bad(join(requiredAt, index), element)
          } else {
            out.required.push(name)
          }
        })
      }
    }
    return out
  }

  private header(entry: Named, location: string): HeaderDraft {
    const out: HeaderDraft = { name: entry.name, required: null, schema: emptySchema() }
    const map = this.formatMap(entry.value, location, ['required', 'schema'])
    if (map.has('required')) out.required = this.flag(map.get('required'), join(location, 'required'))
    if (map.has('schema')) out.schema = this.schema(map.get('schema'), join(location, 'schema'), false, 0)
    return out
  }

  private response(node: unknown, location: string): ResponseDraft {
    const out = emptyResponse()
    const map = this.formatMap(node, location, ['status', 'description', 'contentType', 'headers', 'schema'])
    if (map.has('status')) out.status = this.number(map.get('status'), join(location, 'status'), true)
    if (map.has('description')) out.description = this.filled(map.get('description'), join(location, 'description'))
    // The form writes no key for an empty content type or for a schema without a type, so a file that holds one cannot be shown.
    if (map.has('contentType')) out.contentType = this.filled(map.get('contentType'), join(location, 'contentType'))
    if (map.has('headers')) {
      const at = join(location, 'headers')
      const headers = this.names(map.get('headers'), at).map((entry) => this.header(entry, join(at, entry.name)))
      if (headers.length === 0) this.bad(at, map.get('headers'))
      else out.headers = headers
    }
    if (map.has('schema')) {
      out.schema = this.schema(map.get('schema'), join(location, 'schema'), false, 0)
      if (out.schema.type === '' && this.problems.every((problem) => !problem.location.startsWith(join(location, 'schema')))) {
        this.bad(join(location, 'schema'), map.get('schema'))
      }
    }
    return out
  }

  private item(entry: Named, location: string): ItemDraft {
    const out: ItemDraft = { name: entry.name, required: null, schema: emptySchema(), examples: null }
    const map = this.formatMap(entry.value, location, ['required', 'description', 'deprecated', 'style', 'schema', 'examples'])
    if (map.has('required')) {
      const scalar = this.res(map.get('required'))
      if (isScalar(scalar) && typeof scalar.value === 'boolean') out.required = scalar.value
      else this.bad(join(location, 'required'), map.get('required'))
    }
    if (map.has('description')) out.description = this.filled(map.get('description'), join(location, 'description'))
    if (map.has('deprecated')) {
      const deprecated = this.flag(map.get('deprecated'), join(location, 'deprecated'))
      if (deprecated !== null) out.deprecated = deprecated
    }
    if (map.has('style')) {
      const style = this.select(map.get('style'), join(location, 'style'), STYLES, false)
      if (style !== '') out.style = style
    }
    if (map.has('schema')) out.schema = this.schema(map.get('schema'), join(location, 'schema'), false, 0)
    if (map.has('examples')) out.examples = this.examples(map.get('examples'), join(location, 'examples'))
    return out
  }

  private when(node: unknown, location: string): WhenDraft[] {
    return this.names(node, location).flatMap((entry): WhenDraft[] => {
      const scalar = this.res(entry.value)
      const at = join(location, entry.name)
      const before = this.problems.length
      if (isScalar(scalar)) {
        if (typeof scalar.value === 'string') return [{ item: entry.name, value: scalar.value, kind: 'string' }]
        if (typeof scalar.value === 'number' && Number.isFinite(scalar.value)) {
          const value = numberText(scalar)
          return [{ item: entry.name, value, kind: NUMBER_TEXT.test(value) ? 'number' : 'string' }]
        }
        if (typeof scalar.value === 'boolean') return [{ item: entry.name, value: String(scalar.value), kind: 'boolean' }]
      } else if (isMap(scalar)) {
        const present = this.formatMap(scalar, at, ['present'])
        if (present.has('present')) {
          const held = this.flag(present.get('present'), join(at, 'present'))
          return held === null ? [] : [{ item: entry.name, value: String(held), kind: 'present' }]
        }
        if (this.problems.length === before) this.bad(at, entry.value)
        return []
      }
      this.bad(at, entry.value)
      return []
    })
  }

  private rule(node: unknown, location: string): RuleDraft {
    const map = this.formatMap(node, location, ['id', 'when', 'require', 'forbid', 'response'])
    return {
      id: map.has('id') ? (this.string(map.get('id'), join(location, 'id')) ?? '') : '',
      when: map.has('when') ? this.when(map.get('when'), join(location, 'when')) : [],
      require: map.has('require') ? this.strings(map.get('require'), join(location, 'require')) : [],
      forbid: map.has('forbid') ? this.strings(map.get('forbid'), join(location, 'forbid')) : [],
      response: map.has('response') ? this.response(map.get('response'), join(location, 'response')) : null
    }
  }

  /** Whether the node is a list or a map without an entry: the form writes no key for one, so a file that holds one cannot be shown. */
  private isEmpty(node: unknown): boolean {
    const value = this.res(node)
    return (isSeq(value) || isMap(value)) && value.items.length === 0
  }

  private flow(name: FlowDraft['name'], node: unknown, location: string): FlowDraft {
    const out = emptyFlow(name)
    const map = this.formatMap(node, location, ['authorizationUrl', 'tokenUrl', 'refreshUrl', 'scopes'])
    for (const key of ['authorizationUrl', 'tokenUrl', 'refreshUrl'] as const) {
      if (map.has(key)) out[key] = this.filled(map.get(key), join(location, key))
    }
    // The form writes `scopes` for every flow, so a flow without the key cannot be shown.
    if (!map.has('scopes')) {
      this.bad(location, node)
    } else {
      const at = join(location, 'scopes')
      out.scopes = this.names(map.get('scopes'), at).map((entry) => ({
        name: entry.name,
        description: this.string(entry.value, join(at, entry.name)) ?? ''
      }))
    }
    return out
  }

  private scheme(node: unknown, location: string): SecurityDraft {
    const out = emptyScheme()
    const map = this.formatMap(node, location, ['id', 'type', 'in', 'name', 'scheme', 'bearerFormat', 'flows', 'openIdConnectUrl', 'scopes'])
    if (map.has('id')) out.id = this.string(map.get('id'), join(location, 'id')) ?? ''
    if (map.has('type')) out.type = this.select(map.get('type'), join(location, 'type'), SCHEME_TYPES, true)
    if (map.has('in')) out.in = this.select(map.get('in'), join(location, 'in'), API_KEY_PLACES, false)
    if (map.has('scheme')) out.scheme = this.select(map.get('scheme'), join(location, 'scheme'), HTTP_SCHEMES, false)
    // The form writes no key for an empty text, so a file that holds one cannot be shown.
    for (const key of ['name', 'bearerFormat', 'openIdConnectUrl'] as const) {
      if (map.has(key)) out[key] = this.filled(map.get(key), join(location, key))
    }
    if (map.has('flows')) {
      const at = join(location, 'flows')
      const flows = this.formatMap(map.get('flows'), at, FLOWS)
      if (this.isEmpty(map.get('flows'))) this.bad(at, map.get('flows'))
      for (const [name, value] of flows) out.flows.push(this.flow(name as FlowDraft['name'], value, join(at, name)))
    }
    if (map.has('scopes')) {
      out.scopes = this.strings(map.get('scopes'), join(location, 'scopes'))
      if (this.isEmpty(map.get('scopes'))) this.bad(join(location, 'scopes'), map.get('scopes'))
    }
    return out
  }

  spec(): SpecDraft {
    const out: SpecDraft = {
      endpoint: '',
      method: '',
      path: '',
      combination: '',
      input: [],
      rules: [],
      output: { accepted: emptyResponse(), rejected: emptyResponse() }
    }
    const root = this.formatMap(this.doc.contents, '', [
      'endpoint',
      'method',
      'path',
      'summary',
      'description',
      'tags',
      'deprecated',
      'security',
      'servers',
      'requestContentType',
      'combination',
      'language',
      'platform',
      'definitions',
      'input',
      'rules',
      'output'
    ])
    if (root.has('endpoint')) out.endpoint = this.string(root.get('endpoint'), 'endpoint') ?? ''
    if (root.has('method')) out.method = this.select(root.get('method'), 'method', METHODS, true)
    if (root.has('path')) out.path = this.string(root.get('path'), 'path') ?? ''
    // The form writes no key for an empty text, so a file that holds one cannot be shown.
    if (root.has('summary')) out.summary = this.filled(root.get('summary'), 'summary')
    if (root.has('description')) out.description = this.filled(root.get('description'), 'description')
    if (root.has('tags')) {
      out.tags = this.strings(root.get('tags'), 'tags')
      if (this.isEmpty(root.get('tags'))) this.bad('tags', root.get('tags'))
    }
    if (root.has('deprecated')) {
      const deprecated = this.flag(root.get('deprecated'), 'deprecated')
      if (deprecated !== null) out.deprecated = deprecated
    }
    if (root.has('security')) {
      const schemes = this.list(root.get('security'), 'security')
      if (this.isEmpty(root.get('security'))) this.bad('security', root.get('security'))
      out.security = schemes.map((scheme, index) => this.scheme(scheme, join('security', index)))
    }
    if (root.has('servers')) {
      out.servers = this.strings(root.get('servers'), 'servers')
      if (this.isEmpty(root.get('servers'))) this.bad('servers', root.get('servers'))
    }
    if (root.has('requestContentType')) {
      const type = this.select(root.get('requestContentType'), 'requestContentType', REQUEST_TYPES, false)
      if (type !== '') out.requestContentType = type
    }
    if (root.has('combination')) {
      const scalar = this.res(root.get('combination'))
      if (isScalar(scalar) && (scalar.value === 2 || scalar.value === 3)) out.combination = scalar.value === 2 ? '2' : '3'
      else this.bad('combination', root.get('combination'))
    }
    if (root.has('language')) {
      const language = this.select(root.get('language'), 'language', LANGS, false)
      if (language !== '') out.language = language
    }
    if (root.has('platform')) {
      const platform = this.select(root.get('platform'), 'platform', PLATFORMS, false)
      if (platform !== '') out.platform = platform
    }
    if (root.has('definitions')) {
      // The form writes no key for an empty list, so a file that holds one cannot be shown.
      if (this.isEmpty(root.get('definitions'))) this.bad('definitions', root.get('definitions'))
      out.definitions = this.names(root.get('definitions'), 'definitions').map((entry) => ({
        name: entry.name,
        schema: this.schema(entry.value, join('definitions', entry.name), true, 0)
      }))
    }
    if (root.has('input')) {
      const locations = this.formatMap(root.get('input'), 'input', LOCATIONS)
      for (const [location, value] of locations) {
        const at = join('input', location)
        out.input.push({
          location: location as LocationDraft['location'],
          items: this.names(value, at).map((entry) => this.item(entry, join(at, entry.name)))
        })
      }
    }
    if (root.has('rules')) {
      out.rules = this.list(root.get('rules'), 'rules').map((rule, index) => this.rule(rule, join('rules', index)))
    }
    if (root.has('output')) {
      const seen = new Set<string>()
      const others: NamedResponseDraft[] = []
      for (const entry of this.names(root.get('output'), 'output')) {
        const at = join('output', entry.name)
        if (entry.name !== 'accepted' && entry.name !== 'rejected') {
          others.push({ name: entry.name, ...this.response(entry.value, at) })
        } else if (seen.has(entry.name)) {
          this.problem(at, duplicateKey(entry.name), entry.value)
        } else {
          seen.add(entry.name)
          out.output[entry.name] = this.response(entry.value, at)
        }
      }
      if (others.length > 0) out.output.others = others
    }
    return out
  }
}

function hasComment(text: string): boolean {
  for (const token of new Lexer().lex(text)) {
    if (CST.tokenType(token) === 'comment') return true
  }
  return false
}

/** Reads the text of a spec file into a draft, or lists every place the draft cannot hold. */
export function fromYaml(text: string): FromYamlResult {
  const lines = new LineCounter()
  const doc = parseDocument(text, { uniqueKeys: false, lineCounter: lines })
  if (doc.errors.length > 0) {
    return {
      ok: false,
      problems: doc.errors.map((error) => {
        const problem: Problem = { location: '', message: yamlError(error.message) }
        const line = error.linePos?.[0].line
        if (line !== undefined) problem.line = line
        return problem
      })
    }
  }
  const reader = new Reader(doc, lines, text)
  let draft: SpecDraft
  try {
    draft = reader.spec()
  } catch (error) {
    if (!(error instanceof AliasLimitError)) throw error
    return { ok: false, problems: [{ location: '', message: yamlError(`The file resolves more than ${MAX_ALIASES} aliases.`) }] }
  }
  if (reader.problems.length > 0) {
    return { ok: false, problems: reader.problems.sort((a, b) => (a.line ?? 0) - (b.line ?? 0)) }
  }
  return { ok: true, draft, comments: hasComment(text) }
}
