import { hasLengthConstraint, nonMember, numberOf, numericRangeValues, selectable, sizeValues } from "./boundaries.js";
import { decAdd, decHalf, decOf } from "./decimal.js";
import { enter, holds, NO_WAY, type Way } from "./depth.js";
import { toText } from "./json.js";
import { findViolation } from "./judge.js";
import { compilePattern } from "./regex.js";
import type { Json, Num, NumericSchema, Schema } from "./schema.js";
import { ANY_VALUES, arrayOf, baseValue, dateTimeOf, duplicated, objectOf, otherThanConst, undeclaredName, unionValues, withProperty } from "./values.js";

/** One value a pattern-table row tries for an item. */
export interface Choice {
  /** The value kind, such as `min-1`, `member-2` or `wrong-type`. */
  kind: string;
  value: Json;
  valid: boolean;
  /** The violated constraint of an invalid value. */
  keyword?: string;
  /** The place of the violation inside the value, such as `.additional`; absent for the value itself. */
  at?: string;
}

const WRONG_TYPE_FOR_STRING = 0;
const WRONG_TYPE_FOR_OTHERS = "x";

function notMultiple(schema: NumericSchema): Array<[string, Json]> {
  if (schema.multipleOf === undefined || (schema.type === "integer" && schema.multipleOf === 1)) {
    return [];
  }
  const base = decOf(baseValue(schema) as Num);
  const candidate = decAdd(base, schema.type === "integer" ? { m: 1n, s: 0 } : decHalf(decOf(schema.multipleOf)));
  if (!selectable(schema, candidate)) {
    return [];
  }
  const value = numberOf(schema, candidate);
  return findViolation({ ...schema, multipleOf: undefined, const: undefined }, value) === null ? [["not-multiple", value]] : [];
}

function candidateValues(schema: Schema, way: Way): Array<[string, Json]> {
  const own = typedValues(schema, way);
  // `null` stands before the value of another type, which stays the last choice.
  return schema.nullable ? [...own.slice(0, -1), ["null", null], ...own.slice(-1)] : own;
}

/** The test values of a schema written as `not`: one value of each JSON type, then each choice of the schema under `not`. */
export function notValues(schema: Schema, inner: Schema, way: Way): Array<[string, Json]> {
  const here = enter(way, schema);
  return [...ANY_VALUES, ...(holds(inner, here) ? choices(inner, here) : []).map((choice): [string, Json] => [`not:${choice.kind}`, choice.value])];
}

function typedValues(schema: Schema, way: Way): Array<[string, Json]> {
  switch (schema.type) {
    case "any":
      return schema.not === undefined ? ANY_VALUES : notValues(schema, schema.not, way);
    case "integer":
    case "number":
      if (schema.enum !== undefined) {
        return [...schema.enum.map((member, index) => [`member-${index + 1}`, member] as [string, Json]), ["not-member", nonMember(schema)], ["wrong-type", WRONG_TYPE_FOR_OTHERS]];
      }
      if (schema.const !== undefined) {
        return [...numericRangeValues(schema), ...notMultiple(schema), ["const", schema.const], ["not-const", otherThanConst(schema)], ["wrong-type", WRONG_TYPE_FOR_OTHERS]];
      }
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
      if (schema.format === "date-time" && hasLengthConstraint(schema)) {
        // Date-times at the length bounds: a text of the letter `a` at a bound breaks the format before it shows the bound.
        out.push(...sizeValues(schema.minLength, schema.maxLength, (size) => dateTimeOf(size) ?? null).flatMap(([kind, value]): Array<[string, Json]> => (value === null ? [] : [[`format-${kind}`, value]])));
      }
      if (schema.const !== undefined) out.push(["const", schema.const], ["not-const", otherThanConst(schema)]);
      out.push(["wrong-type", WRONG_TYPE_FOR_STRING]);
      return out;
    }
    case "boolean":
      return [
        ["true", true],
        ["false", false],
        ["wrong-type", WRONG_TYPE_FOR_OTHERS],
      ];
    case "array": {
      const twice = schema.uniqueItems ? duplicated(schema) : undefined;
      return [
        ...sizeValues(schema.minItems, schema.maxItems, (size) => arrayOf(schema, size, enter(way, schema))),
        ...(twice === undefined ? [] : [["duplicate", twice] as [string, Json]]),
        ["wrong-type", WRONG_TYPE_FOR_OTHERS],
      ];
    }
    case "object": {
      const put = (name: string, value: Json): Json => withProperty(schema, name, value);
      const with_ = (value: Json): Json => put(undeclaredName(schema), value);
      const judged = schema.additionalProperties;
      const here = enter(way, schema);
      // The sizes that the schema has no object for are left out.
      const sized = sizeValues(schema.minProperties, schema.maxProperties, (size) => objectOf(schema, size, way) ?? null).filter(([, value]) => value !== null);
      const matched = (schema.patternProperties ?? []).flatMap((entry, index): Array<[string, Json]> => {
        if (!holds(entry.schema, here)) return [];
        const inner = choices(entry.schema, here);
        const rows: Array<[string, Json]> = [[`pattern-${index + 1}:base`, put(entry.sample, baseValue(entry.schema, here))]];
        for (const choice of inner) rows.push([`pattern-${index + 1}:${choice.kind}`, put(entry.sample, choice.value)]);
        // The key `__proto__` matches no pattern, so a value that the schema rejects is judged as a property outside the patterns.
        const refused = inner.find((choice) => !choice.valid);
        if (refused && compilePattern(entry.pattern).test("__proto__")) rows.push([`pattern-${index + 1}:proto`, put("__proto__", refused.value)]);
        return rows;
      });
      sized.push(...matched);
      if (judged === undefined) return [...sized, ["wrong-type", WRONG_TYPE_FOR_OTHERS]];
      if (judged === false) return [...sized, ["additional-property", with_(WRONG_TYPE_FOR_OTHERS)], ["wrong-type", WRONG_TYPE_FOR_OTHERS]];
      // The values of a property that would hold a definition above the bound are left out.
      const inner = holds(judged, here) ? choices(judged, here) : [];
      const extra = inner.map((choice): [string, Json] => [`additional:${choice.kind}`, with_(choice.value)]);
      // The key `__proto__` is left out of the judged properties, so a value that the schema rejects is accepted under it.
      const refused = inner.find((choice) => !choice.valid);
      if (refused) extra.push(["additional:proto", { ...(baseValue(schema) as object), ["__proto__"]: refused.value }]);
      return [...sized, ...extra, ["wrong-type", WRONG_TYPE_FOR_OTHERS]];
    }
    case "anyOf":
    case "oneOf":
      return unionValues(schema, way);
  }
}

/** Without duplicates: the first kind keeps a value that a later kind repeats. `way` holds the definitions above `schema`. */
export function choices(schema: Schema, way: Way = NO_WAY): Choice[] {
  const seen = new Set<string>();
  const out: Choice[] = [];
  for (const [kind, value] of candidateValues(schema, way)) {
    const key = toText(value);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const violation = findViolation(schema, value);
    const at = violation !== null && violation.at !== "" ? { at: violation.at } : {};
    out.push(violation ? { kind, value, valid: false, keyword: violation.keyword, ...at } : { kind, value, valid: true });
  }
  return out;
}

const validKnown = new WeakMap<Schema, Json[]>();

export function validValues(schema: Schema): Json[] {
  let values = validKnown.get(schema);
  if (values === undefined) {
    values = choices(schema)
      .filter((choice) => choice.valid)
      .map((choice) => choice.value);
    validKnown.set(schema, values);
  }
  return [...values];
}
