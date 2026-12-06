import { decodedItems, type Json, type Schema, type Spec } from "./schema.js";

/** The definitions on the way from an item down to a schema, each with the times the way holds it. */
export type Way = ReadonlyMap<string, number>;

export const NO_WAY: Way = new Map();

/** The times a way from an item holds one definition, at most. */
export const DEPTH_BOUND = 2;

/** `way` with the definition of `schema`, where it has one. */
export function enter(way: Way, schema: Schema): Way {
  if (schema.definition === undefined) return way;
  return new Map([...way, [schema.definition, (way.get(schema.definition) ?? 0) + 1]]);
}

/** The schemas whose values every value of `schema` holds: the required properties, and the elements under `minItems` of 1 or more. */
function neededParts(schema: Schema): Schema[] {
  if (schema.type === "object") {
    const required = new Set(schema.required);
    return schema.properties.filter((property) => required.has(property.name)).map((property) => property.schema);
  }
  if (schema.type === "array") return (schema.minItems ?? 0) > 0 ? [schema.items] : [];
  return [];
}

/**
 * Whether a value of `schema` other than null stands under `way` with each definition at most `bound` times on a
 * way, through the parts that every such value holds.
 */
export function holds(schema: Schema, way: Way, bound = DEPTH_BOUND): boolean {
  if (schema.definition !== undefined && (way.get(schema.definition) ?? 0) >= bound) return false;
  const here = enter(way, schema);
  // One member with a value is enough for a union.
  if (schema.type === "anyOf" || schema.type === "oneOf") return schema.members.some((member) => fits(member, here, bound));
  return neededParts(schema).every((part) => fits(part, here, bound));
}

/**
 * Whether a value of `schema` stands under `way`: one that `holds` allows, or null where the schema takes it.
 * A part outside the ones every value holds, such as an optional property, is left out where this is false.
 */
export function fits(schema: Schema, way: Way, bound = DEPTH_BOUND): boolean {
  return schema.nullable === true || holds(schema, way, bound);
}

/** The levels of arrays and objects that the value of an item holds at most, where its schema holds a definition that refers to itself. */
export const LEVEL_LIMIT = 100;

/** The levels of arrays and objects in `value`: 0 for a scalar, and 1 for an array or an object without one inside. */
export function levelsOf(value: Json): number {
  let levels = 0;
  let row: Json[] = [value];
  for (;;) {
    const holders = row.filter((entry): entry is Json[] | { [key: string]: Json } => typeof entry === "object" && entry !== null);
    if (holders.length === 0) return levels;
    levels += 1;
    row = holders.flatMap((holder) => Object.values(holder));
  }
}

/** The schemas directly under `schema`: the properties, the ones by pattern, the other properties, the elements, the members and the schema under `not`. */
export function partsOf(schema: Schema): Schema[] {
  if (schema.type === "any") return schema.not === undefined ? [] : [schema.not];
  if (schema.type === "array") return [schema.items];
  if (schema.type === "anyOf" || schema.type === "oneOf") return schema.members;
  if (schema.type !== "object") return [];
  return [
    ...schema.properties.map((property) => property.schema),
    ...(schema.patternProperties ?? []).map((entry) => entry.schema),
    ...(typeof schema.additionalProperties === "object" ? [schema.additionalProperties] : []),
  ];
}

/** Each schema at or under `schema`, once. */
export function schemasOf(schema: Schema): Schema[] {
  const found = new Set<Schema>([schema]);
  for (const next of found) for (const part of partsOf(next)) found.add(part);
  return [...found];
}

/** The schema of each definition, other than a string, that a place read by the decoding rule refers to, in the order of the definitions. */
export function shapedDefinitions(spec: Spec): Schema[] {
  const first = new Map<string, Schema>();
  for (const schema of new Set(decodedItems(spec).flatMap((item) => schemasOf(item.schema)))) {
    if (schema.definition !== undefined && schema.type !== "string" && !first.has(schema.definition)) first.set(schema.definition, schema);
  }
  return (spec.definitions ?? []).flatMap(({ name }) => first.get(name) ?? []);
}

const known = new WeakMap<Schema, boolean>();

/** Whether a schema at or under `schema` stands under itself, as the schema of a definition that refers to itself does. */
export function refersToItself(schema: Schema): boolean {
  let found = known.get(schema);
  if (found === undefined) {
    const open = new Set<Schema>();
    const closed = new Set<Schema>();
    const visit = (at: Schema): boolean => {
      if (open.has(at)) return true;
      if (closed.has(at)) return false;
      open.add(at);
      const back = partsOf(at).some(visit);
      open.delete(at);
      closed.add(at);
      return back;
    };
    found = visit(schema);
    known.set(schema, found);
  }
  return found;
}
