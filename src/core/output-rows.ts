import { choices } from "./choices.js";
import { enter, fits, holds, NO_WAY, type Way } from "./depth.js";
import { edgeChoices } from "./edges.js";
import { ABSENT, type ItemNode, itemNode, memberNodeValues, type PathSegment, type Slot } from "./item-nodes.js";
import { toText } from "./json.js";
import { findViolation } from "./judge.js";
import { bodyForm, type Json, responsesOf, type Schema, type Spec } from "./schema.js";
import { baseValue, hasValidBase, padded, selected, selects } from "./values.js";

/** One value that a test gives to an Output data type. */
export interface OutputRow {
  /** Such as `users.create/O1`. */
  id: string;
  /** The Output data type: `accepted`, `rejected`, `rule:<id>` for the response of a rule, or the name of another response. */
  target: string;
  /** The kind and place of the value, such as `base`, `missing:accepted.id` or `edge:accepted.id:group-1-short`. */
  row: string;
  value: Json;
  expected: "accept" | "reject";
  /** The violated constraint and its place, such as `format:accepted.id`. */
  reason?: string;
}

/** Whether `schema` is a numeric schema that no value meets. Only an Output schema can be one, and it has no choices: they are steps from a valid value. */
function withoutNumber(schema: Schema): boolean {
  return (schema.type === "integer" || schema.type === "number") && !hasValidBase(schema);
}

/** A value `schema` accepts: its base value where that is valid, else built from the first accepted choice of each part. */
export function validBase(schema: Schema, way: Way = NO_WAY): Json | undefined {
  if (schema.nullable && !holds(schema, way, 1)) return null;
  const here = enter(way, schema);
  if (schema.type === "object") {
    const value: { [key: string]: Json } = {};
    for (const { name, schema: property } of schema.properties) {
      if (!schema.required.includes(name)) continue;
      const inner = validBase(property, here);
      if (inner === undefined) return undefined;
      value[name] = inner;
    }
    return padded(schema, value, way);
  }
  if (schema.type === "array") {
    const size = schema.minItems || (schema.maxItems === 0 ? 0 : 1);
    const element = fits(schema.items, here, 1) ? validBase(schema.items, here) : undefined;
    if (element !== undefined) return Array.from({ length: size }, () => structuredClone(element));
    return (schema.minItems ?? 0) === 0 ? [] : undefined;
  }
  if (withoutNumber(schema)) return undefined;
  const base = baseValue(schema);
  if (findViolation(schema, base) === null) return base;
  return [...choices(schema), ...edgeChoices(schema)].find((choice) => choice.valid)?.value;
}

function isJson(value: unknown): value is Json {
  return value !== undefined && (typeof value !== "object" || value === null || Object.values(value).every(isJson));
}

/** `value`, a valid value of `schema`, with the node at `path` set to `leaf` or left out. `undefined` when a part on the way has no valid value. */
function placed(schema: Schema, value: Json, path: PathSegment[], leaf: Slot): Slot | undefined {
  const [head, ...rest] = path;
  if (head === undefined) return leaf;
  if ("property" in head && schema.type === "object") {
    const property = schema.properties.find((candidate) => candidate.name === head.property)?.schema as Schema;
    const own = { ...(value as { [key: string]: Json }) };
    const current = Object.hasOwn(own, head.property) ? (own[head.property] as Json) : validBase(property);
    const inner = rest.length === 0 ? leaf : current === undefined ? undefined : placed(property, current, rest, leaf);
    if (inner === undefined) return undefined;
    if (inner === ABSENT) delete own[head.property];
    else own[head.property] = inner;
    return own;
  }
  if ("element" in head && schema.type === "array") {
    if (schema.maxItems === 0) return undefined;
    const own = [...(value as Json[])];
    const current = own.length > 0 ? (own[0] as Json) : validBase(schema.items);
    const inner = rest.length === 0 ? leaf : current === undefined ? undefined : placed(schema.items, current, rest, leaf);
    if (inner === undefined) return undefined;
    own[0] = inner as Json;
    return own;
  }
  if ("member" in head && selects(schema)) {
    const member = schema.members[head.member] as Schema;
    const base = validBase(member);
    if (base === undefined) return undefined;
    return placed(member, selected(schema, head.member, base as { [key: string]: Json }), rest, leaf);
  }
  throw new Error("path does not match schema");
}

/**
 * The values the generated tests give to each Output data type: a valid base value, then for
 * each property and element the value without a required property, with an optional property,
 * and with each choice and edge value in place. The result of each value is what the schema
 * says of the whole value. A data type gets no row when it has no valid base value or asks for
 * a value too large to build.
 */
export function outputRows(spec: Spec): OutputRow[] {
  const out: OutputRow[] = [];
  // The body of a binary response is bytes, which no JSON value stands for.
  const targets = responsesOf(spec).flatMap(({ target, def }): Array<[string, Schema]> => (def.schema && bodyForm(def) !== "binary" ? [[target, def.schema]] : []));
  for (const [target, schema] of targets) {
    const rows: Array<Omit<OutputRow, "id">> = [];
    try {
      const base = validBase(schema);
      if (base === undefined || findViolation(schema, base) !== null) continue;
      const seen = new Set<string>();
      const add = (row: string, value: Slot | undefined): void => {
        if (value === ABSENT || !isJson(value)) return;
        const key = toText(value);
        if (seen.has(key)) return;
        seen.add(key);
        const violation = findViolation(schema, value);
        const entry: Omit<OutputRow, "id"> = { target, row, value, expected: violation === null ? "accept" : "reject" };
        if (violation !== null) entry.reason = `${violation.keyword}:${target}${violation.at}`;
        rows.push(entry);
      };
      add("base", base);
      const walk = (node: ItemNode): void => {
        if (node.required === true) add(`missing:${node.name}`, placed(schema, base, node.path, ABSENT));
        if (node.required === false) {
          const present = validBase(node.schema);
          if (present !== undefined) add(`optional:${node.name}`, placed(schema, base, node.path, present));
        }
        if (!withoutNumber(node.schema)) {
          // The choices of an array hold the base value of its items, which an Output schema may refuse.
          const element = node.schema.type === "array" ? validBase(node.schema.items) : undefined;
          const filled = (value: Json): Json => (Array.isArray(value) && element !== undefined ? value.map(() => structuredClone(element)) : value);
          for (const choice of choices(node.schema)) add(`value:${node.name}:${choice.kind}`, placed(schema, base, node.path, filled(choice.value)));
          for (const choice of edgeChoices(node.schema)) add(`edge:${node.name}:${choice.kind}`, placed(schema, base, node.path, choice.value));
          for (const [kind, value] of memberNodeValues(node.schema)) add(`value:${node.name}:${kind}`, placed(schema, base, node.path, value));
        }
        node.children.forEach(walk);
      };
      walk(itemNode({ name: target.startsWith("rule:") ? "response" : target, location: "body", required: true, schema }));
    } catch (error) {
      // A length or a size beyond what a string or an array can hold.
      if (!(error instanceof RangeError)) throw error;
      continue;
    }
    for (const row of rows) out.push({ id: `${spec.endpoint}/O${out.length + 1}`, ...row });
  }
  return out;
}
