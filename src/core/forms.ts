import { fromText, toText } from "./json.js";
import type { Json, Schema } from "./schema.js";

/** A name and a value of a query or of a form body, after decoding. */
export type Pair = [name: string, value: string];

/** The value that a form text holds, or the fact that the decoding rule cannot read the text. */
export type Read = { ok: true; value: Json } | { ok: false };

/** The pairs of form text, or `undefined` for a broken percent sequence. An empty part between two `&` is left out. */
export function formPairs(text: string): Pair[] | undefined {
  const decode = (piece: string): string => decodeURIComponent(piece.replaceAll("+", " "));
  const pairs: Pair[] = [];
  try {
    for (const part of text.split("&")) {
      if (part === "") continue;
      const at = part.indexOf("=");
      pairs.push(at < 0 ? [decode(part), ""] : [decode(part.slice(0, at)), decode(part.slice(at + 1))]);
    }
  } catch {
    return undefined;
  }
  return pairs;
}

const BRACKETED = /^([^[\]]+)((?:\[[^[\]]*\])*)$/;
/** A step that stands for an array element: an index without a leading zero, or the empty step. */
export const INDEX = /^(?:0|[1-9][0-9]*)?$/;

/** The steps of a name: `a[b][]` gives `a`, `b` and the empty step. A name outside the bracket form is one step. */
export function formSteps(name: string): string[] {
  const match = BRACKETED.exec(name);
  if (!match) return [name];
  return [match[1] as string, ...[...(match[2] as string).matchAll(/\[([^[\]]*)\]/g)].map((step) => step[1] as string)];
}

type Node = { kind: "text"; text: string } | { kind: "object" | "array"; children: Map<string, Node> };

/** Puts `text` at `steps` under `holder`. Returns false when the place holds a value already or holds another kind of value. */
function place(holder: Map<string, Node>, inArray: boolean, steps: string[], text: string): boolean {
  const step = steps[0] as string;
  const key = inArray && step === "" ? String(holder.size) : step;
  const found = holder.get(key);
  if (steps.length === 1) {
    if (found) return false;
    holder.set(key, { kind: "text", text });
    return true;
  }
  const kind = INDEX.test(steps[1] as string) ? "array" : "object";
  const next = found ?? { kind, children: new Map<string, Node>() };
  if (next.kind !== kind) return false;
  holder.set(key, next);
  return place(next.children, kind === "array", steps.slice(1), text);
}

/** The text read by `schema`: as it is for a string and without a schema, else as JSON, and text that fails to parse as JSON stays text. */
export function readText(text: string, schema: Schema | undefined): Json {
  if (schema === undefined || schema.type === "string") return text;
  try {
    return fromText(text) as Json;
  } catch {
    return text;
  }
}

/** The schema of the property `name` of a value of `schema`, where the schema states one. */
function propertySchema(schema: Schema | undefined, name: string): Schema | undefined {
  if (schema?.type !== "object") return undefined;
  const declared = schema.properties.find((property) => property.name === name);
  if (declared) return declared.schema;
  return typeof schema.additionalProperties === "object" ? schema.additionalProperties : undefined;
}

/** The JSON value of a node, read by `schema`, or `undefined` when the indices of an array leave a gap. */
function valueOf(node: Node, schema: Schema | undefined): { value: Json } | undefined {
  if (node.kind === "text") return { value: readText(node.text, schema) };
  if (node.kind === "array") {
    const elements: Json[] = [];
    for (let index = 0; index < node.children.size; index += 1) {
      const child = node.children.get(String(index));
      const element = child && valueOf(child, schema?.type === "array" ? schema.items : undefined);
      if (!element) return undefined;
      elements.push(element.value);
    }
    return { value: elements };
  }
  const entries: Array<[string, Json]> = [];
  for (const [name, child] of node.children) {
    const property = valueOf(child, propertySchema(schema, name));
    if (!property) return undefined;
    entries.push([name, property.value]);
  }
  return { value: Object.fromEntries(entries) };
}

/**
 * The fields that `pairs` hold, by the decoding rule of a form body: `a[b]` is the property `b` of the object `a`,
 * `a[]` is the next element of the array `a`, and `a[0]` is its element 0. `schemaOf` gives the schema of a field,
 * by which its texts are read. The rule cannot read a place written twice, a place of two kinds and indices with a gap.
 */
export function readFields(pairs: Pair[], schemaOf: (field: string) => Schema | undefined): Read {
  const fields = new Map<string, Node>();
  for (const [name, text] of pairs) {
    if (!place(fields, false, formSteps(name), text)) return { ok: false };
  }
  const entries: Array<[string, Json]> = [];
  for (const [name, node] of fields) {
    const field = valueOf(node, schemaOf(name));
    if (!field) return { ok: false };
    entries.push([name, field.value]);
  }
  return { ok: true, value: Object.fromEntries(entries) };
}

/** The text of an element or a field: a string as it is, another value as JSON text. */
export const fieldText = (value: Json): string => (typeof value === "string" ? value : toText(value));

/**
 * The pairs that write `value` under the name `name`, or `undefined` for a value without a form text: null, an
 * empty array, an empty object, and a property name that is empty, an index or holds "[" or "]". A string is
 * written as it is and another scalar as JSON text. With `indexed`, every array element takes its index;
 * otherwise a scalar element takes `[]`.
 */
export function writePairs(name: string, value: Json, indexed = false): Pair[] | undefined {
  if (value === null) return undefined;
  if (typeof value !== "object") return [[name, fieldText(value)]];
  const steps: Array<[string, Json]> = Array.isArray(value)
    ? value.map((element, index): [string, Json] => [indexed || (typeof element === "object" && element !== null) ? String(index) : "", element])
    : Object.entries(value);
  if (steps.length === 0) return undefined;
  const pairs: Pair[] = [];
  for (const [step, inner] of steps) {
    if (!Array.isArray(value) && (INDEX.test(step) || /[[\]]/.test(step))) return undefined;
    const written = writePairs(`${name}[${step}]`, inner, indexed);
    if (!written) return undefined;
    pairs.push(...written);
  }
  return pairs;
}

/** The form text of `pairs`. */
export function formText(pairs: Pair[]): string {
  return pairs.map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`).join("&");
}
