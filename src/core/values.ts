import { decAdd, decOf, decSub } from "./decimal.js";
import { findViolation } from "./judge.js";
import { compilePattern } from "./regex.js";
import { toText } from "./json.js";
import { type ArraySchema, BINARY_SAMPLE, type Discriminator, type Json, type Num, type NumericSchema, type ObjectSchema, type Schema, type StringSchema, type UnionSchema } from "./schema.js";
import { enter, fits, holds, levelsOf, NO_WAY, type Way } from "./depth.js";
import { nonMember, numberOf, numericBase, selectable } from "./boundaries.js";
import { choices, notValues, validValues } from "./choices.js";
export { choices } from "./choices.js";

/** A value other than `const` that meets the other keywords, or one that differs from `const` alone where the test values hold none. */
export function otherThanConst(schema: StringSchema | NumericSchema): string | Num {
  if (schema.type !== "string") return nonMember({ ...schema, const: undefined, enum: [schema.const as Num] });
  const open: StringSchema = { ...schema, const: undefined };
  const near = [baseValue(open), ...choices(open).map((choice) => choice.value)];
  return (near.find((value) => value !== schema.const && findViolation(open, value) === null) as string | undefined) ?? `${schema.const}_`;
}

/** A date-time of `length` characters, for the lengths 20 and 22 to 35: a fraction of 1 to 9 digits, then an offset in place of `Z`. */
export function dateTimeOf(length: number): string | undefined {
  const digits = "123456789";
  if (length === 20) return "2000-01-01T00:00:00Z";
  if (length >= 22 && length <= 30) return `2000-01-01T00:00:00.${digits.slice(0, length - 21)}Z`;
  if (length >= 31 && length <= 35) return `2000-01-01T00:00:00.${digits.slice(0, length - 26)}+00:00`;
  return undefined;
}

const DATE_TIME_LENGTHS = [20, ...Array.from({ length: 14 }, (_, index) => 22 + index)];

/** Up to `count` valid values of `schema`, no two of them equal. */
function distinctValues(schema: Schema, count: number): Json[] {
  const out: Json[] = [];
  const seen = new Set<string>();
  const add = (value: Json): void => {
    const key = toText(value);
    if (out.length < count && !seen.has(key) && findViolation(schema, value) === null) {
      seen.add(key);
      out.push(value);
    }
  };
  add(baseValue(schema));
  for (const value of validValues(schema)) add(value);
  if (schema.type === "string") {
    for (const letter of "abcdefghijklmnopqrstuvwxyz") add(letter.repeat(Math.max(schema.minLength ?? 1, 1)));
  }
  if (schema.type === "integer" || schema.type === "number") {
    const step = decOf(schema.multipleOf ?? 1);
    let above = decOf(baseValue(schema) as Num);
    let below = above;
    for (let tries = 0; tries < count && out.length < count; tries += 1) {
      above = decAdd(above, step);
      below = decSub(below, step);
      if (selectable(schema, above)) add(numberOf(schema, above));
      if (selectable(schema, below)) add(numberOf(schema, below));
    }
  }
  return out;
}

/** An array of `size` elements. Under `uniqueItems` the elements differ, and the array is shorter where the items have fewer values. */
export function arrayOf(schema: ArraySchema, size: number, way: Way = NO_WAY): Json[] {
  if (schema.uniqueItems) return distinctValues(schema.items, size);
  const element = baseValue(schema.items, way);
  return Array.from({ length: size }, () => structuredClone(element));
}

/** The base value of `schema` with `head` as its first element. Under `uniqueItems` the other elements differ from `head`. */
export function withHead(schema: ArraySchema, head: Json): Json[] {
  const base = baseValue(schema) as Json[];
  if (!schema.uniqueItems) {
    base[0] = head;
    return base;
  }
  const others = distinctValues(schema.items, base.length + 1).filter((value) => toText(value) !== toText(head));
  return [head, ...others.slice(0, Math.max(base.length - 1, 0))];
}

/** An array of distinct elements with its first element once more at the end, or `undefined` when `maxItems` leaves no room for it. */
export function duplicated(schema: ArraySchema): Json[] | undefined {
  const head = arrayOf(schema, Math.max(schema.minItems ?? 0, 2) - 1);
  const value = [...head, head[0] as Json];
  return schema.maxItems !== undefined && value.length > schema.maxItems ? undefined : value;
}

/**
 * A numeric schema whose bounds leave no valid value among its chosen values
 * has no base value; the spec loader rejects such a schema, so callers after
 * loading always receive a value.
 */
/** One value of each JSON type, which a schema of type `any` accepts alike. */
export const ANY_VALUES: Array<[string, Json]> = [
  ["string", "a"],
  ["number", 0],
  ["boolean", true],
  ["null", null],
  ["array", []],
  ["object", {}],
];

/** `way` holds the definitions above `schema`: the value ends where it would hold one of them once more. */
export function baseValue(schema: Schema, way: Way = NO_WAY): Json {
  if (schema.nullable && !holds(schema, way, 1)) return null;
  const here = enter(way, schema);
  switch (schema.type) {
    case "any":
      // The first test value that fails the schema under `not`.
      return schema.not === undefined ? "a" : (notValues(schema, schema.not, way).find(([, value]) => findViolation(schema, value) === null)?.[1] ?? "a");
    case "integer":
    case "number":
      return numericBase(schema) as Num;
    case "string":
      if (schema.const !== undefined) return schema.const;
      if (schema.enum !== undefined) return schema.enum[0] as string;
      if (schema.pattern !== undefined) return schema.examples?.valid ?? "";
      if (schema.format === "date") return "2000-01-01";
      if (schema.format === "date-time") {
        // The shortest date-time that the lengths of the schema allow, and the one of 20 characters where they allow none.
        const length = DATE_TIME_LENGTHS.find((size) => size >= (schema.minLength ?? 0) && size <= (schema.maxLength ?? size));
        return dateTimeOf(length ?? 20) as string;
      }
      if (schema.format === "uuid") return "00000000-0000-4000-8000-000000000000";
      // A request carries bytes, which a handler gives as Base64 text.
      if (schema.formatHint === "binary" && schema.minLength === undefined && schema.maxLength === undefined) return BINARY_SAMPLE;
      return "a".repeat(schema.minLength ?? 1);
    case "boolean":
      return schema.const ?? true;
    case "array":
      if (!fits(schema.items, here, 1)) return [];
      return arrayOf(schema, schema.minItems === undefined || schema.minItems === 0 ? 1 : schema.minItems, here);
    case "object": {
      const needed = schema.required.length;
      return objectOf(schema, Math.max(needed, schema.minProperties ?? 0), way) ?? (objectOf(schema, needed, way) as { [key: string]: Json });
    }
    case "anyOf":
    case "oneOf": {
      if (schema.discriminator === undefined) {
        // The base value of a member is the base value of the union where the union accepts it.
        for (const member of schema.members) {
          const own = holds(member, here, 1) ? baseValue(member, here) : undefined;
          if (own !== undefined && findViolation(schema, own) === null) return own;
        }
        return memberValues(schema, way, 1).standing[0]?.[1] ?? null;
      }
      const first = schema.discriminator.mapping[0];
      return first === undefined ? null : { ...(baseValue(schema.members[first.member] as Schema, here) as object), [schema.discriminator.propertyName]: first.key };
    }
  }
}

/**
 * `value` with properties of `schema` added until it holds `size` of them: the optional ones in file order, then
 * properties outside `properties`. The value keeps its size where the schema has no further property to add.
 */
function grown(schema: ObjectSchema, value: { [key: string]: Json }, size: number, way: Way): { [key: string]: Json } {
  const here = enter(way, schema);
  const out = { ...value };
  const count = (): number => Object.keys(out).length;
  for (const property of schema.properties) {
    if (count() >= size) return out;
    if (!Object.hasOwn(out, property.name) && !schema.required.includes(property.name) && fits(property.schema, here, 1)) out[property.name] = baseValue(property.schema, here);
  }
  const judged = schema.additionalProperties;
  if (judged === false || (judged !== undefined && !fits(judged, here, 1))) return out;
  const first = undeclaredName(schema);
  // A schema whose patterns match the numbered names has no further property to add.
  for (let n = 1; count() < size && n <= size + schema.properties.length + NUMBERED_TRIES; n += 1) {
    const name = n === 1 ? first : `${first}${n}`;
    if (!isNamed(schema, name)) out[name] = judged === undefined ? "a" : baseValue(judged, here);
  }
  return out;
}

/**
 * An object of `size` properties: the required ones of `schema` in file order, the first of them where `size` is
 * below their count, then the properties that `grown` adds. `undefined` where the schema has no object of that size.
 */
export function objectOf(schema: ObjectSchema, size: number, way: Way = NO_WAY): { [key: string]: Json } | undefined {
  const here = enter(way, schema);
  const required = schema.properties.filter((property) => schema.required.includes(property.name)).slice(0, size);
  const value = grown(schema, Object.fromEntries(required.map((property) => [property.name, baseValue(property.schema, here)])), size, way);
  return Object.keys(value).length === size ? value : undefined;
}

/** `value` with the properties that `minProperties` of `schema` asks for beyond its own. */
export function padded(schema: ObjectSchema, value: { [key: string]: Json }, way: Way = NO_WAY): { [key: string]: Json } {
  return schema.minProperties === undefined ? value : grown(schema, value, schema.minProperties, way);
}

/**
 * The test values of the members of a union. `standing` holds the value that stands for each member: a value of its
 * own that the union accepts, under the kind `member-<n>`. `further` holds each other test value of a member under
 * `member-<n>:<kind>`. With `discriminator`, `standing` holds the base value of each member under each of its keys,
 * as `mapped-<key>`.
 */
function memberValues(schema: UnionSchema, way: Way, bound?: number): { standing: Array<[string, Json]>; further: Array<[string, Json]> } {
  const here = enter(way, schema);
  if (schema.discriminator !== undefined) {
    const { propertyName, mapping } = schema.discriminator;
    const mapped = mapping.map(({ key, member }): [string, Json] => [`mapped-${key}`, { ...(baseValue(schema.members[member] as Schema, here) as object), [propertyName]: key }]);
    return { standing: mapped, further: [] };
  }
  const standing: Array<[string, Json]> = [];
  const further: Array<[string, Json]> = [];
  schema.members.forEach((member, index) => {
    if (!holds(member, here, bound)) return;
    const own: Array<[string, Json]> = [["", baseValue(member, here)], ...choices(member, here).map((choice): [string, Json] => [choice.kind, choice.value])];
    // The value that stands for the member is one that the union accepts through it.
    const first = own.findIndex(([, value]) => findViolation(member, value) === null && findViolation(schema, value) === null);
    if (first >= 0) standing.push([`member-${index + 1}`, (own[first] as [string, Json])[1]]);
    own.forEach(([kind, value], at) => {
      if (at !== first && kind !== "") further.push([`member-${index + 1}:${kind}`, value]);
    });
  });
  return { standing, further };
}

/** The first key of `mapping` that selects the member at `member` of a union with `discriminator`. */
export function keyOf(schema: UnionSchema & { discriminator: Discriminator }, member: number): string {
  return (schema.discriminator.mapping.find((entry) => entry.member === member) as { key: string }).key;
}

/** Whether a property of the value selects the member of `schema` that judges it. */
export function selects(schema: Schema): schema is UnionSchema & { discriminator: Discriminator } {
  return (schema.type === "anyOf" || schema.type === "oneOf") && schema.discriminator !== undefined;
}

/** `value` of the member at `member`, with the property that selects the member under its first key. */
export function selected(schema: UnionSchema & { discriminator: Discriminator }, member: number, value: { [key: string]: Json }): { [key: string]: Json } {
  return { ...value, [schema.discriminator.propertyName]: keyOf(schema, member) };
}

/**
 * The test values of a union. The values that stand for the members come first and the value that no member accepts
 * next: a later kind gives way where two kinds hold one value.
 */
export function unionValues(schema: UnionSchema, way: Way): Array<[string, Json]> {
  const { standing, further } = memberValues(schema, way);
  if (schema.discriminator !== undefined) {
    const { propertyName, mapping } = schema.discriminator;
    let outsider = "__invalid__";
    while (mapping.some(({ key }) => key === outsider)) outsider += "_";
    // The base value of each member shows that the property decides, whatever the member holds beside it.
    const bases = schema.members.map((member, index): [string, { [key: string]: Json }] => [index === 0 ? "" : `:member-${index + 1}`, baseValue(member, enter(way, schema)) as { [key: string]: Json }]);
    const outside = bases.map(([suffix, base]): [string, Json] => [`not-mapped${suffix}`, { ...base, [propertyName]: outsider }]);
    const without = bases.map(([suffix, { [propertyName]: _selected, ...rest }]): [string, Json] => [`no-property${suffix}`, rest]);
    return [...standing, ...outside, ...without];
  }
  const accepting = (value: Json): number => schema.members.filter((member) => findViolation(member, value) === null).length;
  const twice = schema.type === "oneOf" ? further.findIndex(([, value]) => accepting(value) >= 2) : -1;
  const named = further.map(([kind, value], index): [string, Json] => [index === twice ? "two-members" : kind, value]);
  const refused = (["x", 0, true, [], {}] as Json[]).find((value) => accepting(value) === 0);
  return [...standing, ...(refused === undefined ? [] : [["no-member", refused] as [string, Json]]), ...named];
}

export function hasValidBase(schema: Schema): boolean {
  if ((schema.type === "integer" || schema.type === "number") && numericBase(schema) === undefined) {
    return false;
  }
  return findViolation(schema, baseValue(schema)) === null;
}

/**
 * The patterns of `schema` whose sample name no second pattern matches. A value of the schema of one of these stands under its
 * sample name, and a value under a name that 2 patterns match has to meet both schemas.
 */
export function lonePatterns(schema: ObjectSchema): NonNullable<ObjectSchema["patternProperties"]> {
  const patterns = schema.patternProperties ?? [];
  return patterns.filter((entry) => !patterns.some((other) => other !== entry && compilePattern(other.pattern).test(entry.sample)));
}

/** The base value of `schema` with the property `name` set to `value`. */
export function withProperty(schema: ObjectSchema, name: string, value: Json): Json {
  const own = baseValue(schema) as { [key: string]: Json };
  // Under `maxProperties`, the last properties outside `required` make room for the one that the value adds.
  for (const held of Object.keys(own).reverse()) {
    if (schema.maxProperties === undefined || Object.keys(own).length < schema.maxProperties) break;
    if (!schema.required.includes(held)) delete own[held];
  }
  return { ...own, [name]: value };
}

/** Whether `schema` judges a property of this name by `properties` or by a pattern. */
function isNamed(schema: ObjectSchema, name: string): boolean {
  return schema.properties.some((property) => property.name === name) || (schema.patternProperties ?? []).some(({ pattern }) => compilePattern(pattern).test(name));
}

const NUMBERED_TRIES = 20;
const OUTSIDE_NAMES = ["0", "A", "-", "x y", "#", "@", "~"];

/** A property name that `schema` leaves out of `properties` and that no pattern matches, or `undefined` where each name tried has a schema. */
export function outsideName(schema: ObjectSchema): string | undefined {
  const lengthened = Array.from({ length: schema.properties.length + 4 }, (_, extra) => `additional${"_".repeat(extra)}`);
  return [...lengthened, ...OUTSIDE_NAMES].find((name) => !isNamed(schema, name));
}

/** A property name that `schema` leaves out of `properties` and that no pattern matches. The loader refuses a schema without one. */
export function undeclaredName(schema: ObjectSchema): string {
  return outsideName(schema) ?? "additional";
}

/**
 * A valid value of `schema` with `levels` levels of arrays and objects, or `undefined` where the search finds none.
 * The value is the base value with one property, or with each element, taken a level down.
 */
export function levelValue(schema: Schema, levels: number): Json | undefined {
  const found = new Map<Schema, Map<number, Json | undefined>>();
  const fitting = (part: Schema, left: number, candidates: Array<Json | undefined>): Json | undefined =>
    candidates.find((value) => value !== undefined && levelsOf(value) === left && findViolation(part, value) === null);
  const search = (part: Schema, left: number): Json | undefined => {
    if (part.type === "array" && left > 0) {
      const element = at(part.items, left - 1);
      return fitting(part, left, [[], element === undefined ? undefined : Array.from({ length: Math.max(1, part.minItems ?? 0) }, () => element)]);
    }
    const base = baseValue(part);
    if (part.type === "object" && left > 0) {
      const judged = part.additionalProperties;
      const holders = [
        ...part.properties,
        ...(part.patternProperties ?? []).map((entry) => ({ name: entry.sample, schema: entry.schema })),
        ...(typeof judged === "object" ? [{ name: undeclaredName(part), schema: judged }] : []),
      ];
      const deeper = (holder: { name: string; schema: Schema }): Json | undefined => {
        const inner = at(holder.schema, left - 1);
        return inner === undefined ? undefined : { ...(base as { [key: string]: Json }), [holder.name]: inner };
      };
      const own = fitting(part, left, [base]);
      if (own !== undefined) return own;
      for (const holder of holders) {
        const value = deeper(holder);
        if (fitting(part, left, [value]) !== undefined) return value;
      }
      return undefined;
    }
    return fitting(part, left, [base]);
  };
  const at = (part: Schema, left: number): Json | undefined => {
    const own = found.get(part) ?? new Map<number, Json | undefined>();
    found.set(part, own);
    if (!own.has(left)) own.set(left, search(part, left));
    return own.get(left);
  };
  return at(schema, levels);
}
