import { toText } from "../core/json.js";
import { translatePattern } from "../core/regex.js";
import { type Definition, definitionSchema, type Json, type Schema, type Spec } from "../core/schema.js";

export type JsonObject = { [key: string]: Json };

/** `out` with the distinct values of `samples` under `examples`, the keyword of JSON Schema 2020-12. */
function withExamples(out: JsonObject, samples: Array<Json | undefined>): JsonObject {
  const texts = samples.map((sample) => toText(sample));
  const distinct = samples.filter((sample, index) => sample !== undefined && texts.indexOf(texts[index] as string) === index) as Json[];
  if (distinct.length > 0) out.examples = distinct;
  return out;
}

/** The JSON Schema of `schema`. A schema taken from one of `definitions` is a reference to that definition. */
export function jsonSchema(schema: Schema, definitions: Definition[] = []): JsonObject {
  const found = schema.definition === undefined ? undefined : definitions.find((definition) => definition.name === schema.definition);
  return found === undefined ? writtenSchema(schema, definitions) : reference(schema, definitionSchema(found));
}

/** Writes the keys for the documents that `schema` holds into `out`. */
function writeDocumentKeys(schema: Schema, out: JsonObject): void {
  for (const key of DOCUMENT_KEYS) {
    if (schema[key] !== undefined) out[key] = schema[key] as Json;
  }
}

/** A reference to the definition of `schema`, with the keys that `schema` holds beside the ones of `target`, its definition. */
function reference(schema: Schema, target: Schema): JsonObject {
  const ref = { $ref: `#/components/schemas/${schema.definition}` };
  const out: JsonObject = schema.nullable && !target.nullable ? { anyOf: [ref, { type: "null" }] } : ref;
  for (const key of DOCUMENT_KEYS) {
    if (schema[key] !== undefined && toText(schema[key]) !== toText(target[key])) out[key] = schema[key] as Json;
  }
  return schema.example !== undefined && toText(schema.example) !== toText(target.example) ? withExamples(out, [schema.example]) : out;
}

/** The JSON Schema of `schema` with its own keys, as a definition holds it. */
function writtenSchema(schema: Schema, definitions: Definition[]): JsonObject {
  const out = typedSchema(schema, definitions);
  delete out.definition;
  if (schema.formatHint !== undefined) {
    delete out.formatHint;
    out.format = schema.formatHint;
  }
  if (!schema.nullable) return out;
  delete out.nullable;
  if (schema.type === "object" && schema.allOf !== undefined) {
    // Without a type of its own, the schema takes null as one more choice beside its members.
    const { allOf, ...beside } = out;
    return { anyOf: [{ allOf: allOf as Json }, { type: "null" }], ...beside };
  }
  if (schema.type === "anyOf") return { ...out, anyOf: [...(out.anyOf as Json[]), { type: "null" }] };
  if (schema.type === "oneOf") {
    // Null is judged before the members, so it stands outside the list that takes exactly one of them.
    const { oneOf, discriminator, ...beside } = out;
    return { anyOf: [{ oneOf: oneOf as Json, ...(discriminator === undefined ? {} : { discriminator }) }, { type: "null" }], ...beside };
  }
  // OpenAPI 3.1 writes a nullable value as a second type, and a closed list of values names null itself.
  out.type = [schema.type, "null"];
  if (Array.isArray(out.enum)) out.enum = [...out.enum, null];
  if (out.const !== undefined) {
    out.enum = [out.const, null];
    delete out.const;
  }
  return out;
}

const DOCUMENT_KEYS = ["title", "description", "default", "deprecated", "readOnly", "writeOnly"] as const;

function typedSchema(schema: Schema, definitions: Definition[]): JsonObject {
  switch (schema.type) {
    case "any": {
      // A schema without a type accepts a value of any type.
      const out: JsonObject = schema.not === undefined ? {} : { not: jsonSchema(schema.not, definitions) };
      writeDocumentKeys(schema, out);
      return withExamples(out, [schema.example]);
    }
    case "string": {
      const { examples, example, ...rest } = schema;
      const out = withExamples({ ...rest }, [example, examples?.valid]);
      // The JavaScript form matches what the validators decide: a `.` of the spec takes every character but a line feed.
      if (schema.pattern !== undefined) out.pattern = translatePattern(schema.pattern, "js");
      return out;
    }
    case "integer":
    case "number":
    case "boolean": {
      const { example, ...rest } = schema;
      return withExamples({ ...rest }, [example]);
    }
    case "array": {
      const { items, example, ...rest } = schema;
      return withExamples({ ...rest, items: jsonSchema(items, definitions) }, [example]);
    }
    case "object": {
      const out: JsonObject = schema.allOf === undefined ? { type: "object" } : { allOf: schema.allOf.map((member) => jsonSchema(member, definitions)) };
      writeDocumentKeys(schema, out);
      withExamples(out, [schema.example]);
      // The members hold the properties of a schema written as `allOf`.
      if (schema.allOf !== undefined) return out;
      if (schema.properties.length > 0) {
        out.properties = Object.fromEntries(schema.properties.map((property) => [property.name, jsonSchema(property.schema, definitions)]));
      }
      if (schema.required.length > 0) out.required = schema.required;
      if (schema.additionalProperties === false) out.additionalProperties = false;
      else if (schema.additionalProperties !== undefined) out.additionalProperties = jsonSchema(schema.additionalProperties, definitions);
      if (schema.patternProperties !== undefined) {
        // The JavaScript form, as the `pattern` of a string has it.
        out.patternProperties = Object.fromEntries(schema.patternProperties.map((entry) => [translatePattern(entry.pattern, "js"), jsonSchema(entry.schema, definitions)]));
      }
      if (schema.minProperties !== undefined) out.minProperties = schema.minProperties;
      if (schema.maxProperties !== undefined) out.maxProperties = schema.maxProperties;
      return out;
    }
    case "anyOf":
    case "oneOf": {
      const out: JsonObject = { [schema.type]: schema.members.map((member) => jsonSchema(member, definitions)) };
      if (schema.discriminator !== undefined) {
        const { propertyName, mapping } = schema.discriminator;
        const target = (member: number): string => `#/components/schemas/${(schema.members[member] as Schema).definition}`;
        out.discriminator = { propertyName, mapping: Object.fromEntries(mapping.map(({ key, member }) => [key, target(member)])) };
      }
      writeDocumentKeys(schema, out);
      return withExamples(out, [schema.example]);
    }
  }
}

/** The JSON Schema of each definition of `spec` by name. A definition of both sides is written as `input` holds it, with its `examples`. */
export function definitionSchemas(spec: Spec): Array<[string, JsonObject]> {
  const definitions = spec.definitions ?? [];
  return definitions.map((definition) => [definition.name, writtenSchema(definitionSchema(definition), definitions)]);
}
