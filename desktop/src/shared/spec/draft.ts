import type { Lang } from '../api'

/**
 * The form's model of one spec file.
 *
 * A draft holds what the reader typed, valid or not: numbers stay text, and a key the reader left
 * empty is an empty string. `toYaml` writes a draft as a spec file and `fromYaml` reads one back.
 */

export const TYPES = ['string', 'integer', 'number', 'boolean', 'array', 'object', 'any'] as const
export type TypeName = (typeof TYPES)[number]

/** The keys that write a schema in place of `type`: a reference, the three compositions and `not`. */
export const FORMS = ['$ref', 'allOf', 'anyOf', 'oneOf', 'not'] as const
export type FormName = (typeof FORMS)[number]

export const LOCATIONS = ['path', 'query', 'header', 'cookie', 'body'] as const
export type Location = (typeof LOCATIONS)[number]

export const PLATFORMS = ['aws-lambda', 'azure-functions', 'google-cloud-functions'] as const
export type Platform = (typeof PLATFORMS)[number]

export const METHODS = ['GET', 'PUT', 'POST', 'DELETE', 'OPTIONS', 'HEAD', 'PATCH', 'TRACE', 'QUERY'] as const
export const FORMATS = ['date', 'date-time', 'uuid'] as const

/** `valid` and `invalid` of the `examples` beside a `pattern`. */
export interface ExamplesDraft {
  valid: string
  invalid: string
}

/** `discriminator` beside a `oneOf`: the property that selects the member, and `mapping` from a text to a definition name. */
export interface DiscriminatorDraft {
  propertyName: string
  mapping: Array<{ key: string; ref: string }>
}

export interface PropertyDraft {
  name: string
  schema: SchemaDraft
}

/** One entry of `patternProperties`: the pattern and the schema of the properties whose name matches it. */
export interface PatternDraft {
  pattern: string
  schema: SchemaDraft
}

/**
 * One schema. `type` is '' until the reader chooses one; it also names the key that writes the schema in place of
 * `type`: `$ref`, `allOf`, `anyOf`, `oneOf` or `not`. Every keyword is text as typed, and '' stands for a keyword the file
 * leaves out. A schema holds the keywords of its `type` alone: a change of `type` starts from `emptySchema()`.
 */
export interface SchemaDraft {
  type: TypeName | FormName | ''
  /** The logical name; '' stands for no `title`. */
  title: string
  /** '' stands for no `description`. */
  description: string
  /**
   * `default` and `example` as text, and null for no key. A string schema holds the string itself and a numeric schema
   * the number as typed. Every other type holds the value as JSON; a text that is no JSON is written as a string.
   */
  default: string | null
  example: string | null
  /** A flag is null where the file has no key for it. */
  deprecated: boolean | null
  readOnly: boolean | null
  writeOnly: boolean | null
  nullable: boolean | null
  minLength: string
  maxLength: string
  /** The `const` of a string, numeric or boolean schema as text, a number as typed and a boolean as 'true' or 'false'; null stands for no key. */
  const: string | null
  /** The members of a string or a numeric schema in order, a number as typed; an empty list stands for no `enum`. */
  enum: string[]
  /** null stands for no `pattern`; '' is the empty pattern. */
  pattern: string | null
  /** Any format name of a string or a numeric schema; the names of `FORMATS` are the ones a validator checks. */
  format: string
  /** Inside the schema of a property or an array element under `input`; null where the file has none. */
  examples: ExamplesDraft | null
  minimum: string
  maximum: string
  exclusiveMinimum: string
  exclusiveMaximum: string
  multipleOf: string
  minItems: string
  maxItems: string
  uniqueItems: boolean | null
  minProperties: string
  maxProperties: string
  /** The element schema of an `array`, and null for every other type. */
  items: SchemaDraft | null
  properties: PropertyDraft[]
  /** The names under `required` of an `object`, in the file's order. */
  required: string[]
  /** true, false or the schema of the other properties of an `object`; null stands for no key. */
  additionalProperties: SchemaDraft | boolean | null
  /** The entries of `patternProperties` in the file's order; an empty list stands for no key. */
  patternProperties: PatternDraft[]
  /** The definition name of a `$ref`; '' stands for none. */
  ref: string
  /** The list of an `allOf`, an `anyOf` or a `oneOf`. */
  members: SchemaDraft[]
  /** The schema under a `not`, and null for every other type. */
  not: SchemaDraft | null
  /** Beside the list of a `oneOf`; null stands for no `discriminator`. */
  discriminator: DiscriminatorDraft | null
}

export interface ItemDraft {
  name: string
  /** null stands for no `required` key. */
  required: boolean | null
  schema: SchemaDraft
  /** Beside `schema`, for an item directly under a location; null where the file has none. */
  examples: ExamplesDraft | null
  /** Beside `schema`; absent where the file has no `description` key. */
  description?: string
  /** Beside `schema`; absent where the file has no `deprecated` key. */
  deprecated?: boolean
  /** Beside `schema`, for an item under `query`; absent where the file has no `style` key. */
  style?: (typeof STYLES)[number]
}

export interface LocationDraft {
  location: Location
  items: ItemDraft[]
}

/** A header of a response: its name, its `required` and a schema of a scalar type. */
export interface HeaderDraft {
  name: string
  /** null stands for no `required` key. */
  required: boolean | null
  schema: SchemaDraft
}

/**
 * One response. A `schema` without a type stands for a response without a body: the file then has no `schema` key.
 * `status` holds a number as typed or the word `default`.
 */
export interface ResponseDraft {
  status: string
  schema: SchemaDraft
  /** Absent where the file has no `description` key. */
  description?: string
  /** Absent where the file has no `contentType` key. */
  contentType?: string
  /** The headers in the file's order; absent where the file has none. */
  headers?: HeaderDraft[]
}

/** A response of `output` beside `accepted` and `rejected`, under the name the reader gave it. */
export interface NamedResponseDraft extends ResponseDraft {
  name: string
}

/**
 * One row of `when`. `kind` is the YAML type the value is written in: `number` holds a decimal
 * number as typed, `boolean` holds 'true' or 'false', `string` holds any text, and `present` holds 'true' or 'false'
 * for the entry `{ present: <value> }`.
 */
export interface WhenDraft {
  item: string
  value: string
  kind: 'string' | 'number' | 'boolean' | 'present'
}

export interface RuleDraft {
  id: string
  when: WhenDraft[]
  require: string[]
  forbid: string[]
  /** null where the rule has no `response` key. */
  response: ResponseDraft | null
}

export const STYLES = ['json', 'form', 'csv', 'deepObject'] as const
export const REQUEST_TYPES = ['application/json', 'application/x-www-form-urlencoded', 'multipart/form-data', 'application/octet-stream'] as const
export const SCHEME_TYPES = ['apiKey', 'http', 'oauth2', 'openIdConnect'] as const
export const API_KEY_PLACES = ['header', 'query', 'cookie'] as const
export const HTTP_SCHEMES = ['basic', 'bearer'] as const
export const FLOWS = ['implicit', 'password', 'clientCredentials', 'authorizationCode'] as const

/** A scope that a flow offers, with its description. */
export interface ScopeDraft {
  name: string
  description: string
}

/** One flow of an `oauth2` scheme. '' stands for a URL the file leaves out. */
export interface FlowDraft {
  name: (typeof FLOWS)[number]
  authorizationUrl: string
  tokenUrl: string
  refreshUrl: string
  scopes: ScopeDraft[]
}

/**
 * One scheme of `security`. '' and an empty list stand for a key the file leaves out. A scheme
 * holds the keys of its `type` alone: a change of `type` starts from `emptyScheme()`.
 */
export interface SecurityDraft {
  id: string
  type: (typeof SCHEME_TYPES)[number] | ''
  in: (typeof API_KEY_PLACES)[number] | ''
  name: string
  scheme: (typeof HTTP_SCHEMES)[number] | ''
  bearerFormat: string
  flows: FlowDraft[]
  openIdConnectUrl: string
  /** The scopes that the endpoint requires. */
  scopes: string[]
}

export interface SpecDraft {
  endpoint: string
  method: (typeof METHODS)[number] | ''
  path: string
  /** Each of the next seven is absent where the file has no such key. */
  summary?: string
  description?: string
  tags?: string[]
  servers?: string[]
  deprecated?: boolean
  security?: SecurityDraft[]
  requestContentType?: (typeof REQUEST_TYPES)[number]
  /** '' stands for no `combination` key. */
  combination: '2' | '3' | ''
  /** Absent where the file has no `language` key. */
  language?: Lang
  /** Absent where the file has no `platform` key. */
  platform?: Platform
  /** The definitions in the file's order; absent where the file has no `definitions` key. */
  definitions?: Array<{ name: string; schema: SchemaDraft }>
  /** The declared locations in the file's order. */
  input: LocationDraft[]
  rules: RuleDraft[]
  /** `others` holds the responses beside `accepted` and `rejected` in the file's order; absent where the file has none. */
  output: { accepted: ResponseDraft; rejected: ResponseDraft; others?: NamedResponseDraft[] }
}

export function emptySchema(): SchemaDraft {
  return {
    type: '',
    title: '',
    description: '',
    default: null,
    example: null,
    deprecated: null,
    readOnly: null,
    writeOnly: null,
    nullable: null,
    minLength: '',
    maxLength: '',
    const: null,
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
    uniqueItems: null,
    minProperties: '',
    maxProperties: '',
    items: null,
    properties: [],
    required: [],
    additionalProperties: null,
    patternProperties: [],
    ref: '',
    members: [],
    not: null,
    discriminator: null
  }
}

export function emptyScheme(): SecurityDraft {
  return { id: '', type: '', in: '', name: '', scheme: '', bearerFormat: '', flows: [], openIdConnectUrl: '', scopes: [] }
}

export function emptyFlow(name: FlowDraft['name']): FlowDraft {
  return { name, authorizationUrl: '', tokenUrl: '', refreshUrl: '', scopes: [] }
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
