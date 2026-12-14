import { decIsMultiple, decOf, MAX_SAFE } from "./decimal.js";
import { compilePattern } from "./regex.js";
import { numOf, toText } from "./json.js";
import { INT64_MAX, INT64_MIN, isInt64, type Json, type Num, type NumericSchema, type ObjectSchema, propertySuffix, rootItem, type Rule, type Schema, type Spec } from "./schema.js";
import { LEVEL_LIMIT, levelsOf, refersToItself } from "./depth.js";

/** A violated constraint. `at` is the suffix after the item name: ``, `.city`, `["a.b"]` or `[]`. */
export interface Violation {
  keyword: string;
  at: string;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function isCalendarDate(year: string, month: string, day: string): boolean {
  const m = Number(month);
  const d = Number(day);
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(Number(year), m);
}

export function isDate(text: string): boolean {
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(text);
  return match !== null && isCalendarDate(match[1] as string, match[2] as string, match[3] as string);
}

export function isDateTime(text: string): boolean {
  const match =
    /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.[0-9]{1,9})?(?:Z|[+-]([0-9]{2}):([0-9]{2}))$/.exec(
      text,
    );
  if (match === null || !isCalendarDate(match[1] as string, match[2] as string, match[3] as string)) {
    return false;
  }
  const [hour, minute, second] = [Number(match[4]), Number(match[5]), Number(match[6])];
  const [offsetHour, offsetMinute] = [Number(match[7] ?? "0"), Number(match[8] ?? "0")];
  return hour <= 23 && minute <= 59 && second <= 59 && offsetHour <= 23 && offsetMinute <= 59;
}

export function isUuid(text: string): boolean {
  return /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(text);
}

/** Whether `text` holds no surrogate outside a pair. Pydantic refuses such a string, so every validator does. */
export function isWellFormed(text: string): boolean {
  return !/\p{Cs}/u.test(text);
}

export function codePointLength(text: string): number {
  let count = 0;
  for (const _ of text) {
    count += 1;
  }
  return count;
}

function isPlainObject(value: Json | undefined): value is { [key: string]: Json } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The keyword of a numeric schema that `value`, a number of the type of the schema, breaks. A bigint and a number compare by their exact values. */
function numericViolation(schema: NumericSchema, value: Num, here: (keyword: string) => Violation): Violation | null {
  if (schema.minimum !== undefined && value < schema.minimum) return here("minimum");
  if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) return here("exclusiveMinimum");
  if (schema.maximum !== undefined && value > schema.maximum) return here("maximum");
  if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) return here("exclusiveMaximum");
  if (schema.multipleOf !== undefined && !decIsMultiple(decOf(value), decOf(schema.multipleOf))) return here("multipleOf");
  if (schema.enum !== undefined && !schema.enum.includes(value)) return here("enum");
  if (schema.const !== undefined && value !== schema.const) return here("const");
  return null;
}

function objectViolation(schema: ObjectSchema, value: Json, here: (keyword: string) => Violation): Violation | null {
  if (!isPlainObject(value)) return here("type");
  const count = Object.keys(value).length;
  if (schema.minProperties !== undefined && count < schema.minProperties) return here("minProperties");
  if (schema.maxProperties !== undefined && count > schema.maxProperties) return here("maxProperties");
  for (const { name, schema: property } of schema.properties) {
    if (!Object.hasOwn(value, name)) {
      if (schema.required.includes(name)) return { keyword: "required", at: propertySuffix(name) };
      continue;
    }
    const inner = findViolation(property, value[name] as Json);
    if (inner) return { keyword: inner.keyword, at: `${propertySuffix(name)}${inner.at}` };
  }
  if (schema.additionalProperties !== undefined || schema.patternProperties !== undefined) {
    for (const key of Object.keys(value)) {
      if (schema.properties.some((property) => property.name === key)) continue;
      // Zod leaves the key `__proto__` out of the properties it judges by a schema, so every validator does.
      const judging = key === "__proto__" ? [] : (schema.patternProperties ?? []).filter(({ pattern }) => compilePattern(pattern).test(key)).map((entry) => entry.schema);
      if (judging.length === 0) {
        if (schema.additionalProperties === false) return here("additionalProperties");
        if (schema.additionalProperties !== undefined && key !== "__proto__") judging.push(schema.additionalProperties);
      }
      for (const judged of judging) {
        const inner = findViolation(judged, value[key] as Json);
        if (inner) return { keyword: inner.keyword, at: `${propertySuffix(key)}${inner.at}` };
      }
    }
  }
  return null;
}

export function findViolation(schema: Schema, value: Json): Violation | null {
  const here = (keyword: string): Violation => ({ keyword, at: "" });
  if (value === null && schema.nullable) return null;
  switch (schema.type) {
    case "any":
      return schema.not !== undefined && findViolation(schema.not, value) === null ? here("not") : null;
    case "string": {
      if (typeof value !== "string" || !isWellFormed(value)) return here("type");
      const length = codePointLength(value);
      if (schema.minLength !== undefined && length < schema.minLength) return here("minLength");
      if (schema.maxLength !== undefined && length > schema.maxLength) return here("maxLength");
      if (schema.enum !== undefined && !schema.enum.includes(value)) return here("enum");
      if (schema.pattern !== undefined && !compilePattern(schema.pattern).test(value)) return here("pattern");
      if (schema.format !== undefined) {
        const ok = schema.format === "date" ? isDate(value) : schema.format === "date-time" ? isDateTime(value) : isUuid(value);
        if (!ok) return here("format");
      }
      if (schema.const !== undefined && value !== schema.const) return here("const");
      return null;
    }
    case "integer":
    case "number": {
      if (typeof value !== "number" && typeof value !== "bigint") return here("type");
      if (typeof value === "number" && !Number.isFinite(value)) return here("type");
      if (schema.type === "integer") {
        if (typeof value === "number" && !Number.isInteger(value)) return here("type");
        const exact = BigInt(value);
        const limit = isInt64(schema) ? [INT64_MIN, INT64_MAX] : [-BigInt(MAX_SAFE), BigInt(MAX_SAFE)];
        if (exact < (limit[0] as bigint) || exact > (limit[1] as bigint)) return here("type");
      }
      return numericViolation(schema, schema.type === "number" ? Number(value) : numOf(BigInt(value)), here);
    }
    case "boolean":
      if (typeof value !== "boolean") return here("type");
      return schema.const !== undefined && value !== schema.const ? here("const") : null;
    case "array": {
      if (!Array.isArray(value)) return here("type");
      if (schema.minItems !== undefined && value.length < schema.minItems) return here("minItems");
      if (schema.maxItems !== undefined && value.length > schema.maxItems) return here("maxItems");
      for (const element of value) {
        const inner = findViolation(schema.items, element);
        if (inner) return { keyword: inner.keyword, at: `[]${inner.at}` };
      }
      // The JSON text of a scalar tells equal values: 1 and 1.0 have one text, and so have 0 and -0.
      if (schema.uniqueItems && new Set(value.map((element) => toText(element))).size !== value.length) return here("uniqueItems");
      return null;
    }
    case "object":
      return objectViolation(schema, value, here);
    case "anyOf":
    case "oneOf": {
      if (schema.discriminator !== undefined) {
        const { propertyName, mapping } = schema.discriminator;
        const text = isPlainObject(value) && Object.hasOwn(value, propertyName) ? value[propertyName] : undefined;
        const selected = mapping.find(({ key }) => key === text);
        return selected === undefined ? here("discriminator") : findViolation(schema.members[selected.member] as Schema, value);
      }
      let accepting = 0;
      for (const member of schema.members) {
        if (findViolation(member, value) !== null) continue;
        // The first member that accepts settles `anyOf`, and the second settles `oneOf`.
        if (schema.type === "anyOf") return null;
        accepting += 1;
        if (accepting === 2) break;
      }
      return accepting === 1 ? null : here(schema.type);
    }
  }
}

/** The value of each specified item, keyed by item name. */
export type State = Map<string, Json>;

export function ruleHolds(rule: Rule, state: State): boolean {
  return rule.when.every((entry) => (entry.present === undefined ? state.has(entry.item) && state.get(entry.item) === entry.value : state.has(entry.item) === entry.present));
}

export function ruleSatisfied(rule: Rule, state: State): boolean {
  if (!ruleHolds(rule, state)) {
    return true;
  }
  return rule.require.every((item) => state.has(item)) && rule.forbid.every((item) => !state.has(item));
}

export function stateToInput(spec: Spec, state: State): { [location: string]: { [item: string]: Json } } {
  const input: { [location: string]: { [item: string]: Json } } = {};
  const root = rootItem(spec);
  for (const location of spec.locations) {
    if (location !== root?.location) input[location] = {};
  }
  for (const item of spec.items) {
    if (!state.has(item.name)) continue;
    // The value of the item `$root` stands in the place of the items of its location.
    if (item === root) (input as { [location: string]: Json })[item.location] = state.get(item.name) as Json;
    else (input[item.location] as { [item: string]: Json })[item.name] = state.get(item.name) as Json;
  }
  return input;
}

/** Every reason the spec rejects `input` for, in the notation of a pattern's `reason`. Empty for an accepted input. */
export function judgeInput(spec: Spec, input: Json): string[] {
  const reasons: string[] = [];
  const state: State = new Map();
  if (!isPlainObject(input)) {
    return ["type:input"];
  }
  const root = rootItem(spec);
  for (const location of spec.locations) {
    if (location !== root?.location && !isPlainObject(input[location])) {
      reasons.push(`type:${location}`);
    }
  }
  for (const item of spec.items) {
    // The input holds the value of the item `$root` under its location, and the other items inside the object of theirs.
    const container = item === root ? input : input[item.location];
    const key = item === root ? item.location : item.name;
    if (!isPlainObject(container)) {
      continue;
    }
    if (!Object.hasOwn(container, key)) {
      if (item.required) reasons.push(`required:${item.name}`);
      continue;
    }
    const value = container[key] as Json;
    state.set(item.name, value);
    if (refersToItself(item.schema) && levelsOf(value) > LEVEL_LIMIT) {
      reasons.push(`depth:${item.name}`);
      continue;
    }
    const violation = findViolation(item.schema, value);
    if (violation) reasons.push(`${violation.keyword}:${item.name}${violation.at}`);
  }
  for (const rule of spec.rules) {
    if (!ruleSatisfied(rule, state)) reasons.push(`rule:${rule.id}`);
  }
  return reasons;
}
