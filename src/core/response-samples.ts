import { enter, holds, NO_WAY, type Way } from "./depth.js";
import { findViolation } from "./judge.js";
import { outputRows, validBase } from "./output-rows.js";
import { BINARY_SAMPLE, bodyForm, type Json, responsesOf, type Schema, type Spec } from "./schema.js";
import { lonePatterns, undeclaredName } from "./values.js";

function typeSample(schema: Schema): Json {
  switch (schema.type) {
    case "any":
    case "string":
      return "";
    case "integer":
    case "number":
      return 0;
    case "boolean":
      return false;
    case "array":
      return [];
    case "object":
      return {};
    case "anyOf":
    case "oneOf":
      return typeSample(schema.members[0] as Schema);
  }
}

/** Whether a handler writes a value of `schema` in a form of its own: null under a required key, or the keys of a map or of a pattern. */
function hasWrittenForm(schema: Schema, required = false, seen: ReadonlySet<Schema> = new Set()): boolean {
  if (required && (schema.nullable === true || schema.type === "any")) return true;
  // A schema above itself adds no form to the ones its first visit finds.
  if (seen.has(schema)) return false;
  const here = new Set([...seen, schema]);
  if (schema.type === "array") return hasWrittenForm(schema.items, false, here);
  if (schema.type !== "object") return false;
  if ((schema.additionalProperties !== undefined && schema.additionalProperties !== false) || schema.patternProperties !== undefined) return true;
  return schema.properties.some((property) => hasWrittenForm(property.schema, schema.required.includes(property.name), here));
}

/**
 * A value of `schema` that shows each written form: null under a required nullable key and one key in a map.
 * `undefined` when a part has no valid value.
 */
function writtenSample(schema: Schema, required = false, way: Way = NO_WAY): Json | undefined {
  if (required && (schema.nullable === true || schema.type === "any")) return null;
  const here = enter(way, schema);
  if (schema.type === "array" && hasWrittenForm(schema.items) && holds(schema.items, here)) {
    const element = writtenSample(schema.items, false, here);
    return element === undefined ? undefined : [element];
  }
  if (schema.type !== "object") return validBase(schema, way);
  const value: { [key: string]: Json } = {};
  for (const property of schema.properties) {
    const needed = schema.required.includes(property.name);
    if (!needed && !(hasWrittenForm(property.schema) && holds(property.schema, here))) continue;
    const inner = writtenSample(property.schema, needed, here);
    if (inner === undefined) return undefined;
    value[property.name] = inner;
  }
  const judged = schema.additionalProperties;
  const keyed = [
    ...lonePatterns(schema).map((entry): [string, Schema] => [entry.sample, entry.schema]),
    ...(judged === undefined || judged === false ? [] : [[undeclaredName(schema), judged] as [string, Schema]]),
  ];
  for (const [name, judging] of keyed) {
    if (!holds(judging, here)) continue;
    const inner = writtenSample(judging, false, here);
    if (inner === undefined) return undefined;
    value[name] = inner;
  }
  return value;
}

/** One sample body for each response the spec defines with a body: a JSON value, the text of a text response, or the Base64 text of the bytes of a binary one. */
export function sampleResponses(spec: Spec): { [name: string]: Json } {
  const rows = outputRows(spec);
  const out: { [name: string]: Json } = {};
  for (const { target, def } of responsesOf(spec)) {
    const schema = def.schema;
    if (schema === undefined) continue;
    if (bodyForm(def) === "binary") {
      out[target] = BINARY_SAMPLE;
      continue;
    }
    const written = hasWrittenForm(schema) ? writtenSample(schema) : undefined;
    const first = rows.find((row) => row.target === target && row.expected === "accept")?.value;
    out[target] = written !== undefined && findViolation(schema, written) === null ? written : (first ?? typeSample(schema));
  }
  return out;
}

/** One sample value for each header of each response that declares headers, as the callback gives it. */
export function sampleHeaders(spec: Spec): { [name: string]: { [header: string]: Json } } {
  const out: { [name: string]: { [header: string]: Json } } = {};
  for (const { target, def } of responsesOf(spec)) {
    if (def.headers === undefined) continue;
    out[target] = Object.fromEntries(def.headers.map((header) => [header.name, validBase(header.schema) ?? typeSample(header.schema)]));
  }
  return out;
}
