import { decOf, decQuotient, MAX_SAFE, nextDouble } from "./decimal.js";
import { type ItemNode, itemNode } from "./item-nodes.js";
import { numOf } from "./json.js";
import { INT64_MAX, INT64_MIN, isInt64, type Item, type Json, type Num, type NumericSchema, type ObjectSchema, propertySuffix, type Rule, type Schema, type Spec } from "./schema.js";
import { ANY_VALUES, baseValue, duplicated, keyOf, lonePatterns, objectOf, otherThanConst, padded, selects, undeclaredName } from "./values.js";
import { choices, validValues } from "./choices.js";
import { nonMember } from "./boundaries.js";
import { enter, fits, holds, NO_WAY, type Way } from "./depth.js";

/**
 * A language-neutral description of a random value generator. Each target
 * language renders it with its own property-based testing tools.
 */
export type Gen =
  /** `k` * `times` + `r`, with integers `k` in [min, max] and `r` in `plus` (0 without it). */
  | { g: "int"; min: Num; max: Num; times: number; plus?: [number, number] }
  /** A double in the range, bounds included. A missing bound is the largest finite magnitude. */
  | { g: "double"; min?: number; max?: number }
  /** `k` * mantissa * 10^-scale, with integer `k` in [min, max]; with `odd`, 2`k`+1 takes the place of `k`. */
  | { g: "decimal"; min: number; max: number; mantissa: number; scale: number; odd?: boolean }
  /** Any text with a length in code points in the range. A missing maximum is the library default. */
  | { g: "string"; minLength: number; maxLength?: number }
  /** Any text that is none of `members`. */
  | { g: "notIn"; members: string[] }
  | { g: "const"; value: Json }
  | { g: "oneOf"; values: Json[] }
  | { g: "date" }
  | { g: "dateTime" }
  | { g: "uuid" }
  | { g: "bool" }
  /** An array of `item`. With `head`, the first element comes from `head` and the lengths count the rest. With `unique`, no two elements are equal. */
  | { g: "array"; item: Gen; minLength: number; maxLength?: number; head?: Gen; unique?: true }
  /** An object. A field that is not required is present in some values and absent in others. */
  | { g: "object"; fields: Array<{ name: string; gen: Gen; required: boolean }> };

export interface Violation {
  /** The item directly under a location that the test replaces or removes. */
  item: Item;
  /** The name of the item, property or element whose constraint is violated. */
  node: string;
  keyword: string;
  /** The generator of the replacement value. `null` removes the item. */
  gen: Gen | null;
}

export interface RuleViolation {
  rule: Rule;
  /** Each way to break the rule once its `when` values are set. */
  options: Array<{ kind: "remove" | "add"; item: Item }>;
}

export interface TestPlan {
  /** A generator of valid values for each item directly under a location. */
  items: Array<{ item: Item; gen: Gen }>;
  violations: Violation[];
  rules: RuleViolation[];
}

const DECIMAL_LIMIT = 10n ** 15n - 1n;
const SPREAD = 1000;

function floorDiv(a: bigint, b: bigint): bigint {
  const q = a / b;
  return a % b !== 0n && a < 0n !== b < 0n ? q - 1n : q;
}

function ceilDiv(a: bigint, b: bigint): bigint {
  return -floorDiv(-a, b);
}

function clamp(value: bigint, low: bigint, high: bigint): bigint {
  return value < low ? low : value > high ? high : value;
}

/** The multiples of `multipleOf` an integer schema allows, as a range of the multiplier. */
function integerRange(schema: NumericSchema): { min: bigint; max: bigint; step: bigint } {
  const step = BigInt(schema.multipleOf ?? 1);
  const low =
    schema.minimum !== undefined
      ? BigInt(schema.minimum)
      : schema.exclusiveMinimum !== undefined
        ? BigInt(schema.exclusiveMinimum) + 1n
        : isInt64(schema)
          ? INT64_MIN
          : -BigInt(MAX_SAFE);
  const high =
    schema.maximum !== undefined
      ? BigInt(schema.maximum)
      : schema.exclusiveMaximum !== undefined
        ? BigInt(schema.exclusiveMaximum) - 1n
        : isInt64(schema)
          ? INT64_MAX
          : BigInt(MAX_SAFE);
  return { min: ceilDiv(low, step), max: floorDiv(high, step), step };
}

/**
 * The multiples of `multipleOf` a number schema allows, as a range of the
 * multiplier. `limit` keeps a product within 15 significant digits, which a
 * double holds exactly.
 */
function decimalRange(schema: NumericSchema): { min: bigint; max: bigint; mantissa: bigint; scale: number; limit: bigint } {
  const unit = decOf(schema.multipleOf as number);
  const limit = DECIMAL_LIMIT / unit.m;
  const quotient = (bound: Num): bigint => decQuotient(decOf(bound), unit);
  const min =
    schema.minimum !== undefined ? quotient(schema.minimum) : schema.exclusiveMinimum !== undefined ? quotient(schema.exclusiveMinimum) + 1n : -limit;
  const max =
    schema.maximum !== undefined ? quotient(schema.maximum) : schema.exclusiveMaximum !== undefined ? quotient(schema.exclusiveMaximum) - 1n : limit;
  return { min, max, mantissa: unit.m, scale: unit.s, limit };
}

function intGen(min: bigint, max: bigint, times: bigint, plus?: [number, number]): Gen | null {
  if (min > max) return null;
  const gen: Gen = { g: "int", min: numOf(min), max: numOf(max), times: Number(times) };
  if (plus) gen.plus = plus;
  return gen;
}

function decimalGen(min: bigint, max: bigint, mantissa: bigint, scale: number, limit: bigint, odd = false): Gen | null {
  const low = clamp(min, -limit, limit);
  const high = clamp(max, -limit, limit);
  if (min > limit || max < -limit || low > high) return null;
  const gen: Gen = { g: "decimal", min: Number(low), max: Number(high), mantissa: Number(mantissa), scale };
  if (odd) gen.odd = true;
  return gen;
}

function validNumeric(schema: NumericSchema): Gen {
  if (schema.const !== undefined) return { g: "const", value: schema.const };
  if (schema.enum !== undefined) return { g: "oneOf", values: schema.enum };
  if (schema.type === "integer") {
    const { min, max, step } = integerRange(schema);
    return intGen(min, max, step) as Gen;
  }
  if (schema.multipleOf === undefined) {
    // An exclusive bound becomes the neighbouring double, so that -0 never stands in for a value below 0.
    const gen: Gen = { g: "double" };
    if (schema.minimum !== undefined) gen.min = schema.minimum as number;
    if (schema.exclusiveMinimum !== undefined) gen.min = nextDouble(schema.exclusiveMinimum as number, true);
    if (schema.maximum !== undefined) gen.max = schema.maximum as number;
    if (schema.exclusiveMaximum !== undefined) gen.max = nextDouble(schema.exclusiveMaximum as number, false);
    return gen;
  }
  const { min, max, mantissa, scale, limit } = decimalRange(schema);
  return decimalGen(min, max, mantissa, scale, limit) ?? { g: "const", value: baseValue(schema) };
}

/** `way` holds the definitions above `schema`. A part that would hold one of them a third time is left out. */
export function validGen(schema: Schema, way: Way = NO_WAY): Gen {
  if (schema.nullable && !holds(schema, way)) return { g: "const", value: null };
  const here = enter(way, schema);
  switch (schema.type) {
    case "any":
      return { g: "oneOf", values: schema.not === undefined ? ANY_VALUES.map(([, value]) => value) : validValues(schema) };
    case "integer":
    case "number":
      return validNumeric(schema);
    case "string": {
      if (schema.const !== undefined) return { g: "const", value: schema.const };
      if (schema.enum !== undefined) return { g: "oneOf", values: schema.enum };
      if (schema.pattern !== undefined) return { g: "const", value: schema.examples?.valid ?? "" };
      // The format generators give texts of many lengths, so a format beside a length takes its base value.
      if (schema.format !== undefined && (schema.minLength !== undefined || schema.maxLength !== undefined)) return { g: "const", value: baseValue(schema) };
      if (schema.format === "date") return { g: "date" };
      if (schema.format === "date-time") return { g: "dateTime" };
      if (schema.format === "uuid") return { g: "uuid" };
      const gen: Gen = { g: "string", minLength: schema.minLength ?? 0 };
      if (schema.maxLength !== undefined) gen.maxLength = schema.maxLength;
      return gen;
    }
    case "boolean":
      return schema.const === undefined ? { g: "bool" } : { g: "const", value: schema.const };
    case "array": {
      if (!fits(schema.items, here)) return { g: "const", value: [] };
      const gen: Gen = { g: "array", item: validGen(schema.items, here), minLength: schema.minItems ?? 0 };
      if (schema.maxItems !== undefined) gen.maxLength = schema.maxItems;
      if (schema.uniqueItems) gen.unique = true;
      return gen;
    }
    case "object": {
      if (counted(schema)) return { g: "object", fields: fixedFields(schema, baseValue(schema, way) as { [key: string]: Json }, here) };
      const fields = schema.properties
        .filter((property) => fits(property.schema, here))
        .map((property) => ({
          name: property.name,
          gen: validGen(property.schema, here),
          required: schema.required.includes(property.name),
        }));
      for (const entry of lonePatterns(schema)) {
        if (fits(entry.schema, here)) fields.push({ name: entry.sample, gen: validGen(entry.schema, here), required: false });
      }
      const judged = schema.additionalProperties;
      if (judged !== undefined && judged !== false && fits(judged, here)) fields.push({ name: undeclaredName(schema), gen: validGen(judged, here), required: false });
      return { g: "object", fields };
    }
    case "anyOf":
      // A value of the first member with a value under the way is a value of the union.
      return validGen(schema.members.find((member) => fits(member, here)) as Schema, here);
    case "oneOf":
      // The generator of a member may give a value that a second member accepts, so the values come from the test values.
      return { g: "oneOf", values: validValues(schema) };
  }
}

/** Whether `schema` bounds the count of the properties of a value. */
const counted = (schema: ObjectSchema): boolean => schema.minProperties !== undefined || schema.maxProperties !== undefined;

/**
 * The properties of `sample` as fields that every value holds, so that the values keep the count of `sample`. A
 * property of the schema takes its generator from `own` or its valid values, and another one keeps its value.
 */
function fixedFields(schema: ObjectSchema, sample: { [key: string]: Json }, here: Way, own: { [name: string]: Gen } = {}): Array<{ name: string; gen: Gen; required: boolean }> {
  return Object.entries(sample).map(([name, value]) => {
    const declared = schema.properties.find((property) => property.name === name)?.schema;
    return { name, gen: own[name] ?? (declared === undefined ? { g: "const", value } : validGen(declared, here)), required: true };
  });
}

/** A generator of values that violate `keyword` of a numeric schema and no other constraint where the range allows. */
function numericViolation(schema: NumericSchema, keyword: string): Gen | null {
  const below = keyword === "minimum" || keyword === "exclusiveMinimum";
  const inclusive = keyword === "exclusiveMinimum" || keyword === "exclusiveMaximum";
  if (schema.type === "integer") {
    const { min, max, step } = integerRange(schema);
    const edge = (isInt64(schema) ? INT64_MAX : BigInt(MAX_SAFE)) / step;
    if (keyword === "multipleOf") {
      if (step === 1n) return null;
      return intGen(clamp(min, -edge, edge), clamp(max, -edge, edge) - 1n, step, [1, Number(step) - 1]);
    }
    // An exclusive bound is itself a multiple, and `min` and `max` already step past it.
    return below
      ? intGen(clamp(min - BigInt(SPREAD), -edge, edge), min - 1n, step)
      : intGen(max + 1n, clamp(max + BigInt(SPREAD), -edge, edge), step);
  }
  if (schema.multipleOf === undefined) {
    const bound = schema[keyword as "minimum"] as number;
    if (Math.abs(bound) === Number.MAX_VALUE) return null;
    if (below) return { g: "double", max: inclusive ? bound : nextDouble(bound, false) };
    return { g: "double", min: inclusive ? bound : nextDouble(bound, true) };
  }
  const { min, max, mantissa, scale, limit } = decimalRange(schema);
  if (keyword === "multipleOf") {
    // Half-way between two neighbouring multiples: (2k + 1) * mantissa * 5 * 10^-(scale + 1).
    const half = mantissa * 5n;
    const oddLimit = (DECIMAL_LIMIT / half - 1n) / 2n;
    return decimalGen(clamp(min, -limit, limit), clamp(max, -limit, limit) - 1n, half, scale + 1, oddLimit, true);
  }
  return below
    ? decimalGen(min - BigInt(SPREAD), min - 1n, mantissa, scale, limit)
    : decimalGen(max + 1n, max + BigInt(SPREAD), mantissa, scale, limit);
}

/**
 * `at` is the place of the violation inside the value, such as `.additional`; absent for the value itself.
 * `way` holds the definitions above `schema`. A part that would hold one of them a third time has no violation.
 */
function ownViolations(schema: Schema, way: Way = NO_WAY): Array<{ keyword: string; gen: Gen; at?: string }> {
  const here = enter(way, schema);
  const out: Array<{ keyword: string; gen: Gen; at?: string }> = [];
  const add = (keyword: string, gen: Gen | null): void => {
    if (gen) out.push({ keyword, gen });
  };
  if (schema.type === "anyOf" || schema.type === "oneOf") {
    for (const choice of choices(schema)) {
      if (!choice.valid && !out.some((known) => known.keyword === choice.keyword)) add(choice.keyword as string, { g: "const", value: choice.value });
    }
    return out;
  }
  if (schema.type !== "any") add("type", { g: "const", value: schema.type === "string" ? 0 : "x" });
  switch (schema.type) {
    case "any": {
      const refused = schema.not === undefined ? undefined : choices(schema, way).find((choice) => !choice.valid);
      if (refused) add("not", { g: "const", value: refused.value });
      break;
    }
    case "integer":
    case "number":
      for (const keyword of ["minimum", "exclusiveMinimum", "maximum", "exclusiveMaximum", "multipleOf"] as const) {
        if (schema[keyword] !== undefined) add(keyword, numericViolation(schema, keyword));
      }
      if (schema.enum !== undefined) add("enum", { g: "const", value: nonMember(schema) });
      if (schema.const !== undefined) add("const", { g: "const", value: otherThanConst(schema) });
      break;
    case "string":
      if (schema.minLength !== undefined && schema.minLength > 0) {
        add("minLength", { g: "string", minLength: 0, maxLength: schema.minLength - 1 });
      }
      if (schema.maxLength !== undefined) {
        add("maxLength", { g: "string", minLength: schema.maxLength + 1, maxLength: schema.maxLength + 10 });
      }
      if (schema.enum !== undefined) add("enum", { g: "notIn", members: schema.enum });
      if (schema.pattern !== undefined) add("pattern", { g: "const", value: schema.examples?.invalid ?? "" });
      if (schema.format !== undefined) add("format", { g: "const", value: "invalid" });
      if (schema.const !== undefined) add("const", { g: "const", value: otherThanConst(schema) });
      break;
    case "boolean":
      if (schema.const !== undefined) add("const", { g: "const", value: !schema.const });
      break;
    case "array": {
      if (!fits(schema.items, here)) break;
      const item = validGen(schema.items, here);
      if (schema.minItems !== undefined && schema.minItems > 0) {
        add("minItems", { g: "array", item, minLength: 0, maxLength: schema.minItems - 1 });
      }
      if (schema.maxItems !== undefined) {
        add("maxItems", { g: "array", item, minLength: schema.maxItems + 1, maxLength: schema.maxItems + 3 });
      }
      if (schema.uniqueItems) {
        const twice = duplicated(schema);
        if (twice !== undefined) add("uniqueItems", { g: "const", value: twice });
      }
      break;
    }
    case "object": {
      const below = schema.minProperties === undefined || schema.minProperties === 0 ? undefined : objectOf(schema, schema.minProperties - 1, way);
      const above = schema.maxProperties === undefined ? undefined : objectOf(schema, schema.maxProperties + 1, way);
      if (below !== undefined) add("minProperties", { g: "const", value: below });
      if (above !== undefined) add("maxProperties", { g: "const", value: above });
      /** The valid values of the schema with the property `name` from `gen` in each of them. */
      const withField = (name: string, gen: Gen): Gen => {
        const others = (validGen(schema, way) as Extract<Gen, { g: "object" }>).fields.filter((field) => field.name !== name);
        return { g: "object", fields: [...others, { name, gen, required: true }] };
      };
      const under = (name: string, judging: Schema): void => {
        for (const inner of ownViolations(judging, here)) out.push({ keyword: inner.keyword, gen: withField(name, inner.gen), at: `${propertySuffix(name)}${inner.at ?? ""}` });
      };
      for (const entry of lonePatterns(schema)) {
        if (holds(entry.schema, here)) under(entry.sample, entry.schema);
      }
      const judged = schema.additionalProperties;
      if (judged === undefined) break;
      const name = undeclaredName(schema);
      if (judged === false) add("additionalProperties", withField(name, { g: "const", value: "x" }));
      else if (holds(judged, here)) under(name, judged);
      break;
    }
    default:
      break;
  }
  return out;
}

/**
 * A generator for `schema` in which the node at `path` comes from `leaf`, or is
 * left out when `leaf` is `null`. Every property on the way is present, and an
 * element is the first of its array.
 */
function genWith(schema: Schema, path: ItemNode["path"], leaf: Gen | null, way: Way = NO_WAY): Gen {
  const [head, ...rest] = path;
  if (head === undefined) {
    return leaf as Gen;
  }
  const here = enter(way, schema);
  if ("property" in head && schema.type === "object" && counted(schema)) {
    // The required properties and the one on the way, with the ones that fill the object up to `minProperties`.
    const kept = schema.properties.filter((property) => (property.name === head.property ? rest.length > 0 || leaf !== null : schema.required.includes(property.name)));
    const sample = padded(schema, Object.fromEntries(kept.map((property) => [property.name, null])), way);
    const target = kept.find((property) => property.name === head.property);
    return { g: "object", fields: fixedFields(schema, sample, here, target === undefined ? {} : { [target.name]: genWith(target.schema, rest, leaf, here) }) };
  }
  if ("property" in head && schema.type === "object") {
    const fields: Array<{ name: string; gen: Gen; required: boolean }> = [];
    for (const property of schema.properties) {
      if (property.name !== head.property) {
        if (fits(property.schema, here)) fields.push({ name: property.name, gen: validGen(property.schema, here), required: schema.required.includes(property.name) });
      } else if (rest.length > 0 || leaf !== null) {
        fields.push({ name: property.name, gen: genWith(property.schema, rest, leaf, here), required: true });
      }
    }
    return { g: "object", fields };
  }
  if ("element" in head && schema.type === "array") {
    const gen: Gen = {
      g: "array",
      item: validGen(schema.items, here),
      minLength: Math.max((schema.minItems ?? 0) - 1, 0),
      head: genWith(schema.items, rest, leaf, here),
    };
    if (schema.maxItems !== undefined) gen.maxLength = schema.maxItems - 1;
    return gen;
  }
  if ("member" in head && selects(schema)) {
    const { propertyName } = schema.discriminator;
    const inner = genWith(schema.members[head.member] as Schema, rest, leaf, here) as Extract<Gen, { g: "object" }>;
    const selecting = { name: propertyName, gen: { g: "const" as const, value: keyOf(schema, head.member) }, required: true };
    return { g: "object", fields: [...inner.fields.filter((field) => field.name !== propertyName), selecting] };
  }
  throw new Error("path does not match schema");
}

export function testPlan(spec: Spec): TestPlan {
  const violations: Violation[] = [];
  for (const item of spec.items) {
    const walk = (node: ItemNode): void => {
      if (node.required === true) {
        violations.push({
          item,
          node: node.name,
          keyword: "required",
          gen: node.path.length === 0 ? null : genWith(item.schema, node.path, null),
        });
      }
      for (const { keyword, gen, at } of ownViolations(node.schema)) {
        violations.push({ item, node: `${node.name}${at ?? ""}`, keyword, gen: genWith(item.schema, node.path, gen) });
      }
      node.children.forEach(walk);
    };
    walk(itemNode(item));
  }
  const byName = new Map(spec.items.map((item) => [item.name, item]));
  return {
    items: spec.items.map((item) => ({ item, gen: validGen(item.schema) })),
    violations,
    rules: spec.rules.map((rule) => ({
      rule,
      options: [
        ...rule.require.map((name) => ({ kind: "remove" as const, item: byName.get(name) as Item })),
        ...rule.forbid.map((name) => ({ kind: "add" as const, item: byName.get(name) as Item })),
      ],
    })),
  };
}
