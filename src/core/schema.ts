export const LOCATIONS = ["path", "query", "header", "cookie", "body"] as const;
export type Location = (typeof LOCATIONS)[number];

export const FORMATS = ["date", "date-time", "uuid"] as const;
export type Format = (typeof FORMATS)[number];

export const METHODS = ["GET", "PUT", "POST", "DELETE", "OPTIONS", "HEAD", "PATCH", "TRACE", "QUERY"] as const;

export const LANGS = ["typescript", "python", "java"] as const;
export type Lang = (typeof LANGS)[number];

export const PLATFORMS = ["aws-lambda", "azure-functions", "google-cloud-functions"] as const;
export type Platform = (typeof PLATFORMS)[number];

/** A number of a JSON text. An integer whose digits the JSON text of a double would change is a bigint; `numOf` in `json.ts` gives that form. */
export type Num = number | bigint;

export type Json = null | boolean | Num | string | Json[] | { [key: string]: Json };

/** Keys that go to the documents. They leave the verdict of a value as it is. */
export interface Annotations {
  title?: string;
  description?: string;
  default?: Json;
  example?: Json;
  deprecated?: boolean;
  readOnly?: boolean;
  writeOnly?: boolean;
}

export const ANNOTATION_KEYS = ["title", "description", "default", "example", "deprecated", "readOnly", "writeOnly"] as const;

/** The keys that a schema of each type takes. */
export interface Common extends Annotations {
  /** Present (true) when `null` is a value of the schema. */
  nullable?: true;
  /** A `format` that no validator reads, such as `email` or `int64`. A string or a numeric schema takes one. */
  formatHint?: string;
  /**
   * The name of the definition that a `$ref` took the schema from. The uses of one definition on one side share
   * the schema object, so the schemas of a definition that refers to itself form a cycle.
   */
  definition?: string;
}

export interface StringSchema extends Common {
  type: "string";
  minLength?: number;
  maxLength?: number;
  enum?: string[];
  pattern?: string;
  format?: Format;
  /** Present on an input schema that has `pattern`. */
  examples?: { valid: string; invalid: string };
  /** The one value of the schema. It meets the other keywords. */
  const?: string;
}

export interface NumericSchema extends Common {
  type: "integer" | "number";
  minimum?: Num;
  maximum?: Num;
  exclusiveMinimum?: Num;
  exclusiveMaximum?: Num;
  multipleOf?: number;
  /** One or more distinct members, each valid under the other keywords. */
  enum?: Num[];
  /** The one value of the schema. It meets the other keywords. */
  const?: Num;
}

export const INT64_MAX = 9223372036854775807n;
export const INT64_MIN = -9223372036854775808n;

/** Whether `schema` is an integer of 64 bits, whose values reach past the integers that a double holds exactly. */
export const isInt64 = (schema: Schema): boolean => schema.type === "integer" && schema.formatHint === "int64";

export interface BooleanSchema extends Common {
  type: "boolean";
  /** The one value of the schema. */
  const?: boolean;
}

export interface ArraySchema extends Common {
  type: "array";
  minItems?: number;
  maxItems?: number;
  /** Present (true) when no two elements may be equal. The elements are strings, numbers or booleans. */
  uniqueItems?: true;
  items: Schema;
}

export interface ObjectSchema extends Common {
  type: "object";
  /** In the order the spec file lists them. */
  properties: Array<{ name: string; schema: Schema }>;
  required: string[];
  /** `false` refuses a property outside `properties`, and a schema judges it. Without the key such a property is ignored. */
  additionalProperties?: false | Schema;
  /**
   * A schema for the properties outside `properties` whose name matches `pattern`, in file order. `sample` is a name
   * that matches, which the test values use. `additionalProperties` covers the names that no pattern matches.
   */
  patternProperties?: Array<{ pattern: string; schema: Schema; sample: string }>;
  /** The fewest and the most properties of a value, counted with the ones outside `properties`. */
  minProperties?: number;
  maxProperties?: number;
  /** The members of a schema written as `allOf`, in file order. `properties` and `required` hold theirs together. */
  allOf?: ObjectSchema[];
}

/**
 * A JSON value of any type, `null` included. It takes the keys for the documents, and `not` for a schema written
 * as `not`: a value that meets that schema is rejected.
 */
export interface AnySchema extends Common {
  type: "any";
  not?: Schema;
}

/**
 * A schema written as `anyOf` or `oneOf`: a value meets one member or more, or exactly one. With `discriminator`,
 * the text of one property of the value selects the member that judges it.
 */
export interface UnionSchema extends Common {
  type: "anyOf" | "oneOf";
  /** In file order. */
  members: Schema[];
  discriminator?: Discriminator;
}

export interface Discriminator {
  propertyName: string;
  /** Each key with the place of its member in `members`, in file order. */
  mapping: Array<{ key: string; member: number }>;
}

export type Schema = StringSchema | NumericSchema | BooleanSchema | ArraySchema | ObjectSchema | AnySchema | UnionSchema;

export const STYLES = ["json", "form", "csv", "deepObject"] as const;
/** A written form of a query array or object other than JSON text. */
export type Style = Exclude<(typeof STYLES)[number], "json">;

export const FORM_TYPE = "application/x-www-form-urlencoded";

export interface Item {
  name: string;
  location: Location;
  required: boolean;
  schema: Schema;
  description?: string;
  deprecated?: boolean;
  /** Present for a query item that the spec file gives a style other than `json`. */
  style?: Style;
}

/** The name of the item under `body` whose schema judges the whole body. It is the one item of its location. */
export const ROOT = "$root";

/** The item whose value is the whole body, where the spec has one. */
export const rootItem = (spec: Spec): Item | undefined => spec.items.find((item) => item.location === "body" && item.name === ROOT);

export type Scalar = string | Num | boolean;

/** One condition of a rule: the item has `value`, or the input holds the item (`present` true) or lacks it (false). */
export type When = { item: string; value: Scalar; present?: undefined } | { item: string; present: boolean; value?: undefined };

export interface Rule {
  id: string;
  when: When[];
  require: string[];
  forbid: string[];
  response?: OutputDef;
}

/** A header of a response. Its schema has a scalar type. */
export interface ResponseHeader {
  name: string;
  required: boolean;
  schema: StringSchema | NumericSchema | BooleanSchema;
}

/** What a response carries, apart from its status. */
export interface ResponseDef {
  /** The words of the documents for the response. Present only when the spec file has the key. */
  description?: string;
  /** Absent for a response without a body. */
  schema?: Schema;
  /** Present when the response declares headers, in file order. */
  headers?: ResponseHeader[];
  /** Present only when the spec file has the key. */
  contentType?: string;
}

export interface OutputDef extends ResponseDef {
  status: number;
}

/**
 * A response of `output` beside `accepted` and `rejected`, which the callback `accepted` selects by `name`.
 * With the status `default`, the callback gives the status code.
 */
export interface NamedOutput extends ResponseDef {
  name: string;
  status: number | "default";
}

/** The content type of a response body where the response names none. */
export const JSON_TYPE = "application/json";

export interface Spec {
  endpoint: string;
  method: string;
  path: string;
  combination: 2 | 3;
  /** Present only when the spec file has the key. */
  language?: Lang;
  /** Present only when the spec file has the key. */
  platform?: Platform;
  /** Locations the spec declares, in file order. */
  locations: Location[];
  /** Items directly under a location, in file order. */
  items: Item[];
  rules: Rule[];
  /** `others` holds the responses beside `accepted` and `rejected`, in file order. */
  output: { accepted: OutputDef; rejected: OutputDef; others: NamedOutput[] };
  /** The words of the documents for the endpoint. Each is present only when the spec file has the key. */
  summary?: string;
  description?: string;
  tags?: string[];
  deprecated?: boolean;
  /** The security schemes that grant access to the endpoint, any one of them, in file order. */
  security?: SecurityScheme[];
  /** The URLs of the servers that offer the endpoint, in file order. Present only when the spec file has the key. */
  servers?: string[];
  /** Present for a spec whose body is form text in place of JSON. */
  requestContentType?: typeof FORM_TYPE | typeof MULTIPART_TYPE | typeof BINARY_TYPE;
  /** The definitions of the spec file, in file order, each with its schema on the sides that refer to it. */
  definitions?: Definition[];
}

/** A definition has one schema for the items of `input` and one for the bodies of `output`: `examples` differ between them. */
export interface Definition {
  name: string;
  input?: Schema;
  output?: Schema;
}

/** The schema that the code and the documents of a definition are written from: the one of `input`, which holds the `examples`, where the definition has both. */
export const definitionSchema = (definition: Definition): Schema => (definition.input ?? definition.output) as Schema;

/** Whether the handlers of the spec read a query item by a style. */
export const hasStyles = (spec: Spec): boolean => spec.items.some((item) => item.style !== undefined);

/** The schema of one text of a query item with a style: the elements of an array, else the schema of the item. */
export const styleElement = (item: Item): Schema => (item.schema.type === "array" ? item.schema.items : item.schema);

/** Whether the body of a request is form text. */
export const hasFormBody = (spec: Spec): boolean => spec.locations.includes("body") && spec.requestContentType === FORM_TYPE;

/** Whether a value of `schema` is the Base64 text of bytes, where the schema stands for a part of a multipart body or for a body of bytes. */
export const isBinary = (schema: Schema): boolean => schema.type === "string" && schema.formatHint === "binary";

/** The schema of one part of the item of a multipart body: the elements of an array, else the schema of the item. */
export const partSchema = (item: Item): Schema => (item.schema.type === "array" ? item.schema.items : item.schema);

/** The items whose value the decoding rule builds from pairs of a name and a text: the items of the style deepObject and the fields of a form body. */
export function decodedItems(spec: Spec): Item[] {
  const form = hasFormBody(spec);
  return spec.items.filter((item) => item.style === "deepObject" || (form && item.location === "body"));
}

/** Whether the type of `schema` is string, integer, number or boolean. */
export function isScalarSchema(schema: Schema): schema is StringSchema | NumericSchema | BooleanSchema {
  return schema.type === "string" || schema.type === "integer" || schema.type === "number" || schema.type === "boolean";
}

/** The characters that an item name is written without, and that a property name is quoted for. */
export const NAME_FORBIDDEN = /[.[\]:]/;

/**
 * How a property name follows the name of its holder in a node name and a reason: `.city`,
 * or `["a.b"]` for a name that holds ".", "[", "]" or ":".
 */
export function propertySuffix(name: string): string {
  return NAME_FORBIDDEN.test(name) ? `[${JSON.stringify(name)}]` : `.${name}`;
}

export const API_KEY_PLACES = ["header", "query", "cookie"] as const;
export const HTTP_SCHEMES = ["basic", "bearer"] as const;
export const OAUTH_FLOWS = ["implicit", "password", "clientCredentials", "authorizationCode"] as const;

/** One flow of an `oauth2` scheme, as OpenAPI writes it. */
export interface OAuthFlow {
  authorizationUrl?: string;
  tokenUrl?: string;
  refreshUrl?: string;
  /** Each scope the flow offers, with its description. */
  scopes: { [scope: string]: string };
}

/** `id` names the scheme in the documents. `scopes` holds the scopes that the endpoint requires. */
export type SecurityScheme =
  | { id: string; type: "apiKey"; in: (typeof API_KEY_PLACES)[number]; name: string }
  | { id: string; type: "http"; scheme: (typeof HTTP_SCHEMES)[number]; bearerFormat?: string }
  | { id: string; type: "oauth2"; flows: { [Flow in (typeof OAUTH_FLOWS)[number]]?: OAuthFlow }; scopes: string[] }
  | { id: string; type: "openIdConnect"; openIdConnectUrl: string; scopes: string[] };

/** The responses a spec defines with the name the generated code and the request case file use for each, in the order accepted, rejected, rules, others. */
export function responsesOf(spec: Spec): Array<{ target: string; def: ResponseDef; status: number | "default" }> {
  const { accepted, rejected, others } = spec.output;
  return [
    { target: "accepted", def: accepted, status: accepted.status },
    { target: "rejected", def: rejected, status: rejected.status },
    ...spec.rules.flatMap((rule) => (rule.response ? [{ target: `rule:${rule.id}`, def: rule.response, status: rule.response.status }] : [])),
    ...others.map((other) => ({ target: other.name, def: other, status: other.status })),
  ];
}

/** What a name of `responsesOf` stands for: the kind of the response, with the id of the rule or the name of the response for `rule` and `other`. */
export function targetParts(target: string): { kind: "accepted" | "rejected" | "rule" | "other"; name: string } {
  if (target === "accepted" || target === "rejected") return { kind: target, name: target };
  return target.startsWith("rule:") ? { kind: "rule", name: target.slice("rule:".length) } : { kind: "other", name: target };
}

/** The content type that a response with a body is written with. */
export const contentTypeOf = (def: ResponseDef): string => def.contentType ?? JSON_TYPE;

export const MULTIPART_TYPE = "multipart/form-data";
export const TEXT_TYPE = "text/plain";
export const BINARY_TYPE = "application/octet-stream";

/** How a handler writes the body of a response: its value as JSON, the text itself, or bytes. */
export function bodyForm(def: ResponseDef): "json" | "text" | "binary" {
  return def.contentType === TEXT_TYPE ? "text" : def.contentType === BINARY_TYPE ? "binary" : "json";
}

/** The value of the header `content-type` of a response with a body. A text is written as UTF-8, and the header says so. */
export const headerTypeOf = (def: ResponseDef): string => (bodyForm(def) === "text" ? `${TEXT_TYPE}; charset=utf-8` : contentTypeOf(def));

/** The sample of bytes in the test values and in the request case file: the Base64 text of the bytes 00 FF 61, which are no UTF-8 text. */
export const BINARY_SAMPLE = "AP9h";

/** The response of the status `default`, where the spec has one. */
export const defaultResponse = (spec: Spec): NamedOutput | undefined => spec.output.others.find((other) => other.status === "default");

/**
 * Whether the callbacks of a handler return a reply in place of a response body. A reply names a response, or carries
 * header values, or stands for a response without a body.
 */
export function hasReplies(spec: Spec): boolean {
  return spec.output.others.length > 0 || responsesOf(spec).some(({ def }) => def.schema === undefined || def.headers !== undefined);
}

/** `name` in upper camel case: `not_found` gives `NotFound`. */
export function camelName(name: string): string {
  return name
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

export function snakeName(endpoint: string): string {
  return endpoint.replaceAll(".", "_");
}

export function className(endpoint: string): string {
  return endpoint
    .split(".")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

export const ENDPOINT_ID = /^[a-z][a-z0-9]*(\.[a-z0-9]+)*$/;
