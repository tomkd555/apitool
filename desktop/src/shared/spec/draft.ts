import type { Lang } from '../api'

/**
 * The form's model of one spec file.
 *
 * A draft holds what the reader typed, valid or not: numbers stay text, and a key the reader left
 * empty is an empty string. `toYaml` writes a draft as a spec file and `fromYaml` reads one back.
 */

export const TYPES = ['string', 'integer', 'number', 'boolean', 'array', 'object'] as const
export type TypeName = (typeof TYPES)[number]

export const LOCATIONS = ['path', 'query', 'header', 'body'] as const
export type Location = (typeof LOCATIONS)[number]

export const PLATFORMS = ['aws-lambda', 'azure-functions'] as const
export type Platform = (typeof PLATFORMS)[number]

export const METHODS = ['GET', 'PUT', 'POST', 'DELETE', 'OPTIONS', 'HEAD', 'PATCH', 'TRACE'] as const
export const FORMATS = ['date', 'date-time', 'uuid'] as const

/** `valid` and `invalid` of the `examples` beside a `pattern`. */
export interface ExamplesDraft {
  valid: string
  invalid: string
}

export interface PropertyDraft {
  name: string
  schema: SchemaDraft
}

/**
 * One schema. `type` is '' until the reader chooses one. Every keyword is text as typed, and ''
 * stands for a keyword the file leaves out. A schema holds the keywords of its `type` alone: a
 * change of `type` starts from `emptySchema()`.
 */
export interface SchemaDraft {
  type: TypeName | ''
  /** The logical name; '' stands for no `title`. */
  title: string
  minLength: string
  maxLength: string
  /** The members in order; an empty list stands for no `enum`. */
  enum: string[]
  /** null stands for no `pattern`; '' is the empty pattern. */
  pattern: string | null
  format: (typeof FORMATS)[number] | ''
  /** Inside the schema of a property or an array element under `input`; null where the file has none. */
  examples: ExamplesDraft | null
  minimum: string
  maximum: string
  exclusiveMinimum: string
  exclusiveMaximum: string
  multipleOf: string
  minItems: string
  maxItems: string
  /** The element schema of an `array`, and null for every other type. */
  items: SchemaDraft | null
  properties: PropertyDraft[]
  /** The names under `required` of an `object`, in the file's order. */
  required: string[]
}

export interface ItemDraft {
  name: string
  /** null stands for no `required` key. */
  required: boolean | null
  schema: SchemaDraft
  /** Beside `schema`, for an item directly under a location; null where the file has none. */
  examples: ExamplesDraft | null
}

export interface LocationDraft {
  location: Location
  items: ItemDraft[]
}

export interface ResponseDraft {
  status: string
  schema: SchemaDraft
}

/**
 * One row of `when`. `kind` is the YAML type the value is written in: `number` holds a decimal
 * number as typed, `boolean` holds 'true' or 'false', and `string` holds any text.
 */
export interface WhenDraft {
  item: string
  value: string
  kind: 'string' | 'number' | 'boolean'
}

export interface RuleDraft {
  id: string
  when: WhenDraft[]
  require: string[]
  forbid: string[]
  /** null where the rule has no `response` key. */
  response: ResponseDraft | null
}

export interface SpecDraft {
  endpoint: string
  method: (typeof METHODS)[number] | ''
  path: string
  /** '' stands for no `combination` key. */
  combination: '2' | '3' | ''
  /** Absent where the file has no `language` key. */
  language?: Lang
  /** Absent where the file has no `platform` key. */
  platform?: Platform
  /** The declared locations in the file's order. */
  input: LocationDraft[]
  rules: RuleDraft[]
  output: { accepted: ResponseDraft; rejected: ResponseDraft }
}

export function emptySchema(): SchemaDraft {
  return {
    type: '',
    title: '',
    minLength: '',
    maxLength: '',
    enum: [],
    pattern: null,
    format: '',
    examples: null,
    minimum: '',
    maximum: '',
    exclusiveMinimum: '',
    exclusiveMaximum: '',
    multipleOf: '',
    minItems: '',
    maxItems: '',
    items: null,
    properties: [],
    required: []
  }
}

export function emptyResponse(): ResponseDraft {
  return { status: '', schema: emptySchema() }
}

/** The draft of a new, blank spec. */
export function emptyDraft(): SpecDraft {
  return {
    endpoint: '',
    method: '',
    path: '',
    combination: '',
    input: [],
    rules: [],
    output: { accepted: emptyResponse(), rejected: emptyResponse() }
  }
}
