import type { Schema } from "./schema.js";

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
  if (schema.type === "object") return schema.properties.filter((property) => schema.required.includes(property.name)).map((property) => property.schema);
  if (schema.type === "array") return (schema.minItems ?? 0) > 0 ? [schema.items] : [];
  return [];
}

/**
 * Whether a value of `schema` stands under `way` with each definition at most `bound` times on a way, through the
 * parts that every value holds. A part outside them, such as an optional property, is left out where this is false.
 */
export function fits(schema: Schema, way: Way, bound = DEPTH_BOUND): boolean {
  if (schema.definition !== undefined && (way.get(schema.definition) ?? 0) >= bound) return false;
  const here = enter(way, schema);
  return neededParts(schema).every((part) => fits(part, here, bound));
}
