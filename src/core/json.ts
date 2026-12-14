import type { Json } from "./schema.js";

/** The value that stands for the integer `value`: a number where the JSON text of that number is the integer, else a bigint. */
export const numOf = (value: bigint): number | bigint => (String(Number(value)) === String(value) ? Number(value) : value);

const INTEGER = /^-?[0-9]+$/;

/** The JSON value of `text`. An integer above the integers that a double holds exactly is read by `numOf`. Throws for text that is no JSON. */
export function fromText(text: string): Json {
  // The third argument of a reviver holds the source text of a primitive value.
  const revive = (_key: string, value: unknown, context?: { source?: string }): unknown =>
    typeof value === "number" && !Number.isSafeInteger(value) && context?.source !== undefined && INTEGER.test(context.source) ? numOf(BigInt(context.source)) : value;
  return JSON.parse(text, revive as (key: string, value: unknown) => unknown) as Json;
}

// aislop-ignore-next-line ai-slop/double-type-assertion -- rawJSON is missing from the TypeScript lib typings
const raw = (JSON as unknown as { rawJSON: (text: string) => unknown }).rawJSON;

/** The JSON text of `value`, with a bigint written as an integer. */
export function toText(value: unknown, indent?: number): string {
  return JSON.stringify(value, (_key, inner: unknown) => (typeof inner === "bigint" ? raw(String(inner)) : inner), indent);
}
