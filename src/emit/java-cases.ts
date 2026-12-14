import { fromText, toText } from "../core/json.js";
import { findViolation } from "../core/judge.js";
import { outputRows } from "../core/output-rows.js";
import { compilePattern } from "../core/regex.js";
import { INT64_MAX, INT64_MIN, isInt64, type Json, type Schema, type Spec, type UnionSchema } from "../core/schema.js";
import type { Gen } from "../core/testplan.js";
import { type Defined, int } from "./java-annotations.js";
import { Types } from "./java-types.js";
import { declareTypes, double, long, quote } from "./java.js";

/** The expression of a `Gen` of the test class for `gen`. Lines after the first are indented from `indent`. */
export function generator(gen: Gen, indent: string): string {
  switch (gen.g) {
    case "int":
      return gen.plus
        ? `integers(${long(gen.min)}, ${long(gen.max)}, ${long(gen.times)}, ${long(gen.plus[0])}, ${long(gen.plus[1])})`
        : `integers(${long(gen.min)}, ${long(gen.max)}, ${long(gen.times)})`;
    case "double":
      return `doubles(${gen.min === undefined ? "-Double.MAX_VALUE" : double(gen.min)}, ${gen.max === undefined ? "Double.MAX_VALUE" : double(gen.max)})`;
    case "decimal":
      return `decimals(${long(gen.min)}, ${long(gen.max)}, ${long(gen.mantissa)}, ${gen.scale}, ${gen.odd === true})`;
    case "string":
      return `strings(${int(gen.minLength)}, ${int(gen.maxLength ?? gen.minLength + 10)})`;
    case "notIn":
      return `notIn(${gen.members.map(quote).join(", ")})`;
    case "const":
      return `constant(${quote(toText(gen.value))})`;
    case "oneOf":
      return `oneOf(${gen.values.map((value: Json) => quote(toText(value))).join(", ")})`;
    case "date":
      return "dates()";
    case "dateTime":
      return "dateTimes()";
    case "uuid":
      return "uuids()";
    case "bool":
      return "booleans()";
    case "array": {
      const sizes = `${int(gen.minLength)}, ${int(gen.maxLength ?? gen.minLength + 5)}`;
      const item = generator(gen.item, indent);
      if (gen.unique) return `uniqueArrays(${item}, ${sizes})`;
      return gen.head ? `arrays(${generator(gen.head, indent)}, ${item}, ${sizes})` : `arrays(${item}, ${sizes})`;
    }
    case "object": {
      if (gen.fields.length === 0) return "objects()";
      const fields = gen.fields.map((field) => `${indent}    field(${quote(field.name)}, ${generator(field.gen, `${indent}    `)}, ${field.required})`);
      return `objects(\n${fields.join(",\n")})`;
    }
  }
}

/**
 * The Java expression that builds `value`, a value of `schema` whose records are declared under `path`. A schema of a
 * definition builds the record of the definition, unless `top` says that `path` is the record of a response.
 */
function construct(value: Json, schema: Schema, path: string[], types: Types, owner: string, top = false): string {
  const record = (recordPath: string[]): string => `${owner}.${types.byPath.get(JSON.stringify(recordPath)) as string}`;
  const mismatch = (): Error => new Error(`value ${toText(value)} does not fit the ${schema.type} schema`);
  if (value === null && schema.nullable) return "null";
  if (schema.definition !== undefined && !top) {
    const { name, wrapped } = types.defined.get(schema.definition) as Defined;
    const inside = ["#", schema.definition];
    if (!wrapped) return construct(value, schema, inside, types, owner, true);
    return `new ${owner}.${name}(${construct(value, schema, [...inside, "value"], types, owner, true)})`;
  }
  switch (schema.type) {
    case "any":
      return `json(${quote(toText(value))})`;
    case "string":
      if (typeof value !== "string") throw mismatch();
      return quote(value);
    case "integer":
      if (typeof value !== "number" && typeof value !== "bigint") throw mismatch();
      // The exact value of the double: `String` would round a value above 2^53 to its shortest digits.
      return `${BigInt(value)}L`;
    case "number":
      if (typeof value !== "number") throw mismatch();
      return double(value);
    case "boolean":
      if (typeof value !== "boolean") throw mismatch();
      return String(value);
    case "array": {
      if (!Array.isArray(value)) throw mismatch();
      const items = value.map((item) => construct(item, schema.items, [...path, "item"], types, owner));
      // `List.of` refuses a null element.
      if (!items.includes("null")) return `List.of(${items.join(", ")})`;
      return items.length === 1 ? "java.util.Collections.singletonList(null)" : `java.util.Arrays.asList(${items.join(", ")})`;
    }
    case "object": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) throw mismatch();
      const own = value as { [key: string]: Json };
      const components = schema.properties.map((property) =>
        Object.hasOwn(own, property.name) ? construct(own[property.name] as Json, property.schema, [...path, property.name], types, owner) : "null",
      );
      const judged = schema.additionalProperties;
      if (schema.patternProperties) {
        const others = Object.keys(own).filter((key) => !schema.properties.some((property) => property.name === key));
        components.push(`java.util.Map.of(${others.map((key) => `${quote(key)}, json(${quote(toText(own[key]))})`).join(", ")})`);
      } else if (judged) {
        const others = Object.keys(own).filter((key) => !schema.properties.some((property) => property.name === key));
        const pairs = others.map((key) => `${quote(key)}, ${construct(own[key] as Json, judged, [...path, "additional"], types, owner)}`);
        // `Map.of` refuses a null value, and the rows give an object one undeclared property.
        components.push(pairs.length === 1 ? `java.util.Collections.singletonMap(${pairs[0] as string})` : `java.util.Map.of(${pairs.join(", ")})`);
      }
      return `new ${record(path)}(${components.join(", ")})`;
    }
    case "anyOf":
    case "oneOf": {
      const index = memberFor(value, schema) as number;
      const member = schema.members[index] as Schema;
      const memberPath = [...path, `member${index + 1}`];
      // A reference to an object definition is the record of the definition, and an object written in place is a record of the interface.
      if (member.type === "object") return construct(value, member, memberPath, types, owner);
      return `new ${record(memberPath)}(${construct(value, member, [...memberPath, "value"], types, owner)})`;
    }
  }
}

/**
 * The place of the member whose record holds `value`: the one that gives the verdict of the union. Where the union rejects
 * `value`, a member that rejects it and whose Java types hold it. `undefined` where no record of one member can give the
 * verdict, as for a value that 2 members of a `oneOf` accept.
 */
function memberFor(value: Json, schema: UnionSchema): number | undefined {
  const places = schema.members.map((_, index) => index);
  const accepts = (index: number): boolean => findViolation(schema.members[index] as Schema, value) === null;
  const holds = (index: number): boolean => fits(value, schema.members[index] as Schema);
  const chosen =
    findViolation(schema, value) !== null
      ? places.find((index) => !accepts(index) && holds(index))
      : schema.discriminator === undefined
        ? places.find(accepts)
        : schema.discriminator.mapping.find(({ key }) => key === (value as { [key: string]: Json })[schema.discriminator?.propertyName as string])?.member;
  return chosen !== undefined && (findViolation(schema, value) !== null || holds(chosen)) ? chosen : undefined;
}

/** Whether a generator draws from a range of 2^63 values or more. */
export function isWide(gen: Gen): boolean {
  if (gen.g === "int") return BigInt(gen.max) - BigInt(gen.min) >= INT64_MAX;
  if (gen.g === "array") return isWide(gen.item) || (gen.head !== undefined && isWide(gen.head));
  if (gen.g === "object") return gen.fields.some((field) => isWide(field.gen));
  return false;
}

export function usesUnique(gen: Gen): boolean {
  if (gen.g === "array") return gen.unique === true || usesUnique(gen.item);
  if (gen.g === "object") return gen.fields.some((field) => usesUnique(field.gen));
  return false;
}

const MAX_LONG = 9223372036854775807n;

/** Whether the Java types of a record can hold `value` as a value of `schema`: `construct` then writes it as it is. */
function fits(value: Json, schema: Schema): boolean {
  if (value === null && schema.nullable) return true;
  switch (schema.type) {
    case "any":
      // The node of a response is not judged by the schema under `not`, so only a value that meets it is held.
      return schema.not === undefined || findViolation(schema, value) === null;
    case "string":
      return typeof value === "string";
    case "integer":
      if (isInt64(schema)) return (typeof value === "bigint" || (typeof value === "number" && Number.isInteger(value))) && BigInt(value) <= INT64_MAX && BigInt(value) >= INT64_MIN;
      return typeof value === "number" && Number.isInteger(value) && BigInt(value) <= MAX_LONG && BigInt(value) >= -MAX_LONG;
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "array":
      return Array.isArray(value) && value.every((item) => fits(item, schema.items));
    case "object": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
      const own = value as { [key: string]: Json };
      // A record holds null for a missing component, which a required nullable property cannot tell from the value null.
      if (schema.properties.some((property) => property.schema.nullable && schema.required.includes(property.name) && !Object.hasOwn(own, property.name))) return false;
      // A record neither counts properties nor judges the properties of a pattern, so only a value that meets them is held.
      const counted = schema.patternProperties !== undefined || schema.minProperties !== undefined || schema.maxProperties !== undefined;
      if (counted && findViolation(schema, value) !== null) return false;
      const judged = schema.additionalProperties;
      return Object.keys(own).every((key) => {
        const property = schema.properties.find((candidate) => candidate.name === key);
        if (property !== undefined) return fits(own[key] as Json, property.schema);
        // A record that a mapper fills holds the key `__proto__` as it holds the other keys.
        if (key === "__proto__") return false;
        if (schema.patternProperties?.some(({ pattern }) => compilePattern(pattern).test(key))) return true;
        if (judged === undefined || judged === false) return false;
        return schema.patternProperties !== undefined || fits(own[key] as Json, judged);
      });
    }
    case "anyOf":
    case "oneOf":
      return memberFor(value, schema) !== undefined;
  }
}

/** The Output rows that Java types can hold, each with the expression that builds its record. */
/** javac refuses a string constant over 65535 bytes and a method over 64 KB: a longer expression is left out. */
const MAX_EXPRESSION = 8000;
/** The number of Output cases one method of the test class lists, for the same limit. */
export const CASES_PER_METHOD = 500;

export function outputCases(spec: Spec, owner: string, declared: ReturnType<typeof declareTypes>): Array<{ id: string; accepted: boolean; expression: string }> {
  const { types, outputs } = declared;
  const cases: Array<{ id: string; accepted: boolean; expression: string }> = [];
  for (const row of outputRows(spec)) {
    const { name, schema } = outputs.get(row.target) as { name: string; schema: Schema };
    if (!fits(row.value, schema)) continue;
    const expression =
      schema.type === "object"
        ? construct(row.value, schema, [name], types, owner, true)
        : `new ${owner}.${name}(${construct(row.value, schema, [name, "value"], types, owner)})`;
    if (expression.length <= MAX_EXPRESSION) cases.push({ id: row.id, accepted: row.expected === "accept", expression });
  }
  return cases;
}

/** The places of `value` that its readers give a value: each path with the kind of the value there, and the member of a union that holds it. */
function placesOf(value: Json, schema: Schema, path: string): string[] {
  if (value === null && schema.nullable) return [`${path}:null`];
  switch (schema.type) {
    case "object": {
      const own = value as { [key: string]: Json };
      return Object.keys(own).flatMap((key) => {
        const property = schema.properties.find((candidate) => candidate.name === key);
        const judged = property?.schema ?? (typeof schema.additionalProperties === "object" ? schema.additionalProperties : undefined);
        return [`${path}.${property === undefined ? "*" : key}`, ...(judged === undefined ? [] : placesOf(own[key] as Json, judged, `${path}.${property === undefined ? "*" : key}`))];
      });
    }
    case "array":
      return [`${path}[]`, ...(value as Json[]).flatMap((item) => placesOf(item, schema.items, `${path}[]`))];
    case "anyOf":
    case "oneOf": {
      const index = memberFor(value, schema) as number;
      return [`${path}:member${index}`, ...placesOf(value, schema.members[index] as Schema, `${path}:member${index}`)];
    }
    default:
      return [`${path}:${typeof value}`];
  }
}

/** `value` without the properties of an object that no schema judges: the reading leaves them out of the record. */
function declaredOnly(value: Json, schema: Schema): Json {
  if (schema.type === "array" && Array.isArray(value)) return value.map((item) => declaredOnly(item, schema.items));
  if (schema.type !== "object" || typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const judged = schema.additionalProperties !== undefined || schema.patternProperties !== undefined;
  const own = value as { [key: string]: Json };
  const kept: { [key: string]: Json } = {};
  for (const key of Object.keys(own)) {
    const property = schema.properties.find((candidate) => candidate.name === key);
    if (property !== undefined) kept[key] = declaredOnly(own[key] as Json, property.schema);
    else if (judged) kept[key] = own[key] as Json;
  }
  return kept;
}

/**
 * The accepted patterns that the Input record can hold, each with the expression that builds the record the reading must
 * give. A pattern is kept when it holds a place that no earlier one holds. The expected record comes from the pattern,
 * so that a reader which drops or alters a value gives another record.
 */
export function inputCases(spec: Spec, patterns: string, owner: string, declared: ReturnType<typeof declareTypes>): Array<{ id: string; text: string; expression: string }> {
  const { types, inputSchema } = declared;
  const covered = new Set<string>();
  const cases: Array<{ id: string; text: string; expression: string }> = [];
  for (const pattern of fromText(patterns) as Array<{ id: string; input: Json; expected: string }>) {
    const input = declaredOnly(pattern.input, inputSchema) as { [key: string]: Json };
    if (pattern.expected !== "accept" || !spec.locations.every((location) => Object.hasOwn(input, location)) || !fits(input, inputSchema)) continue;
    const places = placesOf(input, inputSchema, "");
    if (places.every((place) => covered.has(place))) continue;
    const expression = construct(input, inputSchema, ["Input"], types, owner, true);
    const text = toText(pattern.input);
    if (expression.length + text.length > MAX_EXPRESSION) continue;
    for (const place of places) covered.add(place);
    cases.push({ id: pattern.id, text, expression });
  }
  return cases;
}
