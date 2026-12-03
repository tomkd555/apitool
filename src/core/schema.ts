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

export interface StringSchema {
  type: "string";
  title?: string;
  minLength?: number;
  maxLength?: number;
  enum?: string[];
  pattern?: string;
  format?: Format;
  /** Present on an input schema that has `pattern`. */
  examples?: { valid: string; invalid: string };
}

export interface NumericSchema {
  type: "integer" | "number";
  title?: string;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  multipleOf?: number;
}

export interface BooleanSchema {
  type: "boolean";
  title?: string;
}

export interface ArraySchema {
  type: "array";
  title?: string;
  minItems?: number;
  maxItems?: number;
  items: Schema;
}

export interface ObjectSchema {
  type: "object";
  title?: string;
  /** In the order the spec file lists them. */
  properties: Array<{ name: string; schema: Schema }>;
  required: string[];
}

export type Schema = StringSchema | NumericSchema | BooleanSchema | ArraySchema | ObjectSchema;

export interface Item {
  name: string;
  location: Location;
  required: boolean;
  schema: Schema;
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
