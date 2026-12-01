import {
  type Dec,
  decAdd,
  decCmp,
  decHalf,
  decOf,
  decSignificantDigits,
  decSub,
  decToNumber,
  MAX_SAFE,
  nextDouble,
} from "./decimal.js";
import { findViolation } from "./judge.js";
import type { ArraySchema, Json, NumericSchema, Schema, StringSchema } from "./schema.js";

/** One value a pattern-table row tries for an item. */
export interface Choice {
  /** The value kind, such as `min-1`, `member-2` or `wrong-type`. */
  kind: string;
  value: Json;
  valid: boolean;
  /** The violated constraint of an invalid value. */
  keyword?: string;
}

const WRONG_TYPE_FOR_STRING = 0;
const WRONG_TYPE_FOR_OTHERS = "x";

function selectable(schema: NumericSchema, value: Dec): boolean {
  if (schema.type === "integer") {
    const magnitude = value.m < 0n ? -value.m : value.m;
    return value.s === 0 && magnitude <= BigInt(MAX_SAFE);
  }
  return decSignificantDigits(value) <= 15;
}

function lowerBound(schema: NumericSchema): number | undefined {
  return schema.minimum ?? schema.exclusiveMinimum;
}

function upperBound(schema: NumericSchema): number | undefined {
  return schema.maximum ?? schema.exclusiveMaximum;
}

function neighbour(schema: NumericSchema, bound: number, up: boolean): number | undefined {
  if (schema.type === "number" && schema.multipleOf === undefined) {
    const next = nextDouble(bound, up);
    return Number.isFinite(next) ? next : undefined;
  }
  const step = decOf(schema.multipleOf ?? 1);
  const next = up ? decAdd(decOf(bound), step) : decSub(decOf(bound), step);
  return selectable(schema, next) ? decToNumber(next) : undefined;
}

function boundaryValues(
  kindPrefix: "min" | "max",
  bound: number | undefined,
  step: (bound: number, up: boolean) => Json | undefined,
  at: (bound: number) => Json,
): Array<[string, Json]> {
  if (bound === undefined) {
    return [];
  }
  const out: Array<[string, Json]> = [];
  const below = step(bound, false);
  if (below !== undefined) out.push([`${kindPrefix}-1`, below]);
  out.push([kindPrefix, at(bound)]);
  const above = step(bound, true);
  if (above !== undefined) out.push([`${kindPrefix}+1`, above]);
  return out;
}

function numericRangeValues(schema: NumericSchema): Array<[string, Json]> {
  const step = (bound: number, up: boolean) => neighbour(schema, bound, up);
  return [
    ...boundaryValues("min", lowerBound(schema), step, (bound) => bound),
    ...boundaryValues("max", upperBound(schema), step, (bound) => bound),
  ];
}

function sizeValues(min: number | undefined, max: number | undefined, build: (size: number) => Json): Array<[string, Json]> {
  const step = (bound: number, up: boolean) => {
    const size = up ? bound + 1 : bound - 1;
    return size < 0 ? undefined : build(size);
  };
  return [...boundaryValues("min", min, step, build), ...boundaryValues("max", max, step, build)];
}

function hasLengthConstraint(schema: StringSchema): boolean {
  return schema.minLength !== undefined || schema.maxLength !== undefined;
}

function numericBase(schema: NumericSchema): number | undefined {
  const anchor = lowerBound(schema) ?? upperBound(schema);
  if (anchor === undefined) {
    return 0;
  }
  let best: number | undefined;
  let bestDistance: Dec | undefined;
  for (const [, value] of numericRangeValues(schema)) {
    if (findViolation(schema, value) !== null) {
      continue;
    }
    const diff = decSub(decOf(value as number), decOf(anchor));
    const distance = diff.m < 0n ? { m: -diff.m, s: diff.s } : diff;
    if (bestDistance === undefined || decCmp(distance, bestDistance) < 0) {
      best = value as number;
      bestDistance = distance;
    }
  }
  return best;
}

function arrayOf(schema: ArraySchema, size: number): Json[] {
  const element = baseValue(schema.items);
  return Array.from({ length: size }, () => structuredClone(element));
}

/**
 * A numeric schema whose bounds leave no valid value among its chosen values
 * has no base value; the spec loader rejects such a schema, so callers after
 * loading always receive a value.
 */
export function baseValue(schema: Schema): Json {
  switch (schema.type) {
    case "integer":
    case "number":
      return numericBase(schema) as number;
    case "string":
      if (schema.enum !== undefined) return schema.enum[0] as string;
      if (schema.pattern !== undefined) return schema.examples?.valid ?? "";
      if (schema.format === "date") return "2000-01-01";
      if (schema.format === "date-time") return "2000-01-01T00:00:00Z";
      if (schema.format === "uuid") return "00000000-0000-4000-8000-000000000000";
      return "a".repeat(schema.minLength ?? 1);
    case "boolean":
      return true;
    case "array":
      return arrayOf(schema, schema.minItems === undefined || schema.minItems === 0 ? 1 : schema.minItems);
    case "object": {
      const value: { [key: string]: Json } = {};
      for (const { name, schema: property } of schema.properties) {
        if (schema.required.includes(name)) value[name] = baseValue(property);
      }
      return value;
    }
  }
}

export function hasValidBase(schema: Schema): boolean {
  if ((schema.type === "integer" || schema.type === "number") && numericBase(schema) === undefined) {
    return false;
  }
  return findViolation(schema, baseValue(schema)) === null;
}

function notMultiple(schema: NumericSchema): Array<[string, Json]> {
  if (schema.multipleOf === undefined || (schema.type === "integer" && schema.multipleOf === 1)) {
    return [];
  }
  const base = decOf(baseValue(schema) as number);
  const candidate = decAdd(base, schema.type === "integer" ? { m: 1n, s: 0 } : decHalf(decOf(schema.multipleOf)));
  if (!selectable(schema, candidate)) {
    return [];
  }
  const value = decToNumber(candidate);
  return findViolation({ ...schema, multipleOf: undefined }, value) === null ? [["not-multiple", value]] : [];
}

function candidateValues(schema: Schema): Array<[string, Json]> {
  switch (schema.type) {
    case "integer":
    case "number":
      return [...numericRangeValues(schema), ...notMultiple(schema), ["wrong-type", WRONG_TYPE_FOR_OTHERS]];
    case "string": {
      const out: Array<[string, Json]> = [];
      if (hasLengthConstraint(schema)) {
        out.push(...sizeValues(schema.minLength, schema.maxLength, (size) => "a".repeat(size)));
      }
      if (schema.enum !== undefined) {
        schema.enum.forEach((member, index) => out.push([`member-${index + 1}`, member]));
        let outsider = "__invalid__";
        while (schema.enum.includes(outsider)) outsider += "_";
        out.push(["not-member", outsider]);
      }
      if (schema.pattern !== undefined && schema.examples !== undefined) {
        out.push(["match", schema.examples.valid], ["no-match", schema.examples.invalid]);
      }
      if (schema.format !== undefined) {
        out.push(["valid-format", baseValue(schema)], ["invalid-format", "invalid"]);
      }
      out.push(["wrong-type", WRONG_TYPE_FOR_STRING]);
      return out;
    }
    case "boolean":
      return [
        ["true", true],
        ["false", false],
        ["wrong-type", WRONG_TYPE_FOR_OTHERS],
      ];
    case "array":
      return [
        ...sizeValues(schema.minItems, schema.maxItems, (size) => arrayOf(schema, size)),
        ["wrong-type", WRONG_TYPE_FOR_OTHERS],
      ];
    case "object":
      return [["wrong-type", WRONG_TYPE_FOR_OTHERS]];
  }
}

/** Without duplicates: the first kind keeps a value that a later kind repeats. */
export function choices(schema: Schema): Choice[] {
  const seen = new Set<string>();
  const out: Choice[] = [];
  for (const [kind, value] of candidateValues(schema)) {
    const key = JSON.stringify(value);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const violation = findViolation(schema, value);
    out.push(violation ? { kind, value, valid: false, keyword: violation.keyword } : { kind, value, valid: true });
  }
  return out;
}

export function validValues(schema: Schema): Json[] {
  return choices(schema)
    .filter((choice) => choice.valid)
    .map((choice) => choice.value);
}
