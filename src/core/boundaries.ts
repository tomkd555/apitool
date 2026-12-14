import { type Dec, decAdd, decCmp, decOf, decSignificantDigits, decSub, decToNumber, MAX_SAFE, nextDouble } from "./decimal.js";
import { numOf } from "./json.js";
import { findViolation } from "./judge.js";
import { INT64_MAX, INT64_MIN, isInt64, type Json, type Num, type NumericSchema, type StringSchema } from "./schema.js";

export function selectable(schema: NumericSchema, value: Dec): boolean {
  if (schema.type === "integer") {
    const [low, high] = isInt64(schema) ? [INT64_MIN, INT64_MAX] : [-BigInt(MAX_SAFE), BigInt(MAX_SAFE)];
    return value.s === 0 && value.m >= low && value.m <= high;
  }
  return decSignificantDigits(value) <= 15;
}

/** The number that the decimal `value` stands for under `schema`. */
export const numberOf = (schema: NumericSchema, value: Dec): Num => (schema.type === "integer" ? numOf(value.m) : decToNumber(value));

function lowerBound(schema: NumericSchema): Num | undefined {
  return schema.minimum ?? schema.exclusiveMinimum;
}

function upperBound(schema: NumericSchema): Num | undefined {
  return schema.maximum ?? schema.exclusiveMaximum;
}

function neighbour(schema: NumericSchema, bound: Num, up: boolean): Num | undefined {
  if (schema.type === "number" && schema.multipleOf === undefined) {
    const next = nextDouble(bound as number, up);
    return Number.isFinite(next) ? next : undefined;
  }
  const step = decOf(schema.multipleOf ?? 1);
  const next = up ? decAdd(decOf(bound), step) : decSub(decOf(bound), step);
  return selectable(schema, next) ? numberOf(schema, next) : undefined;
}

function boundaryValues<Bound extends Num>(
  kindPrefix: "min" | "max",
  bound: Bound | undefined,
  step: (bound: Bound, up: boolean) => Json | undefined,
  at: (bound: Bound) => Json,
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

export function numericRangeValues(schema: NumericSchema): Array<[string, Json]> {
  const step = (bound: Num, up: boolean) => neighbour(schema, bound, up);
  return [
    ...boundaryValues("min", lowerBound(schema), step, (bound) => bound),
    ...boundaryValues("max", upperBound(schema), step, (bound) => bound),
  ];
}

export function sizeValues(min: number | undefined, max: number | undefined, build: (size: number) => Json): Array<[string, Json]> {
  const step = (bound: number, up: boolean) => {
    const size = up ? bound + 1 : bound - 1;
    return size < 0 ? undefined : build(size);
  };
  return [...boundaryValues("min", min, step, build), ...boundaryValues("max", max, step, build)];
}

export function hasLengthConstraint(schema: StringSchema): boolean {
  return schema.minLength !== undefined || schema.maxLength !== undefined;
}

/** A number outside `enum` that meets the other keywords, or one past the largest member where the range leaves none. */
export function nonMember(schema: NumericSchema): Num {
  const members = schema.enum as Num[];
  const open: NumericSchema = { ...schema, enum: undefined };
  const base = numericBase(open) ?? 0;
  const step = schema.multipleOf ?? 1;
  // An integer steps as an exact integer, which reaches past the integers a double holds.
  const moved = (value: Num, by: number): Num => (schema.type === "integer" ? numOf(BigInt(value) + BigInt(by)) : (value as number) + by);
  const near = [...numericRangeValues(open).map(([, value]) => value as Num), base, moved(base, step), moved(base, -step), ...members.flatMap((member) => [moved(member, step), moved(member, -step)])];
  const largest = members.reduce((most, member) => (member > most ? member : most));
  return near.find((value) => !members.includes(value) && findViolation(open, value) === null) ?? moved(largest, step);
}

export function numericBase(schema: NumericSchema): Num | undefined {
  if (schema.const !== undefined) return schema.const;
  if (schema.enum !== undefined) return schema.enum[0];
  const anchor = lowerBound(schema) ?? upperBound(schema);
  if (anchor === undefined) {
    return 0;
  }
  let best: Num | undefined;
  let bestDistance: Dec | undefined;
  for (const [, value] of numericRangeValues(schema)) {
    if (findViolation(schema, value) !== null) {
      continue;
    }
    const diff = decSub(decOf(value as Num), decOf(anchor));
    const distance = diff.m < 0n ? { m: -diff.m, s: diff.s } : diff;
    if (bestDistance === undefined || decCmp(distance, bestDistance) < 0) {
      best = value as Num;
      bestDistance = distance;
    }
  }
  return best;
}
