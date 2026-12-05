export const LOCATIONS = ["path", "query", "header", "body"] as const;
export type Location = (typeof LOCATIONS)[number];

export const FORMATS = ["date", "date-time", "uuid"] as const;
export type Format = (typeof FORMATS)[number];

export const METHODS = ["GET", "PUT", "POST", "DELETE", "OPTIONS", "HEAD", "PATCH", "TRACE"] as const;

export const LANGS = ["typescript", "python", "java"] as const;
export type Lang = (typeof LANGS)[number];

export const PLATFORMS = ["aws-lambda", "azure-functions"] as const;
export type Platform = (typeof PLATFORMS)[number];

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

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
}

export interface NumericSchema extends Common {
  type: "integer" | "number";
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  multipleOf?: number;
  /** One or more distinct members, each valid under the other keywords. */
  enum?: number[];
}

export interface BooleanSchema extends Common {
  type: "boolean";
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
}

/** A JSON value of any type, `null` included. It takes the keys for the documents alone. */
export interface AnySchema extends Common {
  type: "any";
}

export type Schema = StringSchema | NumericSchema | BooleanSchema | ArraySchema | ObjectSchema | AnySchema;

export interface Item {
  name: string;
  location: Location;
  required: boolean;
  schema: Schema;
  description?: string;
  deprecated?: boolean;
}

export type Scalar = string | number | boolean;

export interface Rule {
  id: string;
  when: Array<{ item: string; value: Scalar }>;
  require: string[];
  forbid: string[];
  response?: OutputDef;
}

export interface OutputDef {
  status: number;
  schema: Schema;
}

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
  output: { accepted: OutputDef; rejected: OutputDef };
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
