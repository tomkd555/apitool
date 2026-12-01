import { describe, expect, it } from "vitest";
import type { Schema } from "../../src/core/schema.js";
import * as values from "../../src/core/values.js";

const valid = (kind: string, value: unknown) => ({ kind, value, valid: true });
const invalid = (kind: string, value: unknown, keyword: string) => ({ kind, value, valid: false, keyword });

describe("choices", () => {
  it.each<{ name: string; schema: Schema; expected: unknown[] }>([
    {
      name: "the six boundary values of an integer range",
      schema: { type: "integer", minimum: 18, maximum: 120 },
      expected: [
        invalid("min-1", 17, "minimum"),
        valid("min", 18),
        valid("min+1", 19),
        valid("max-1", 119),
        valid("max", 120),
        invalid("max+1", 121, "maximum"),
        invalid("wrong-type", "x", "type"),
      ],
    },
    {
      name: "an exclusive bound as invalid and equal values once",
      schema: { type: "integer", exclusiveMinimum: 0, maximum: 2 },
      expected: [
        invalid("min-1", -1, "exclusiveMinimum"),
        invalid("min", 0, "exclusiveMinimum"),
        valid("min+1", 1),
        valid("max", 2),
        invalid("max+1", 3, "maximum"),
        invalid("wrong-type", "x", "type"),
      ],
    },
    {
      name: "steps of multipleOf and a not-multiple value for an integer",
      schema: { type: "integer", minimum: 0, maximum: 100, multipleOf: 5 },
      expected: [
        invalid("min-1", -5, "minimum"),
        valid("min", 0),
        valid("min+1", 5),
        valid("max-1", 95),
        valid("max", 100),
        invalid("max+1", 105, "maximum"),
        invalid("not-multiple", 1, "multipleOf"),
        invalid("wrong-type", "x", "type"),
      ],
    },
    {
      name: "neighbouring doubles for a number without multipleOf",
      schema: { type: "number", minimum: 0 },
      expected: [invalid("min-1", -5e-324, "minimum"), valid("min", 0), valid("min+1", 5e-324), invalid("wrong-type", "x", "type")],
    },
    {
      name: "decimal steps and half a step for a number with multipleOf",
      schema: { type: "number", minimum: 0, maximum: 1, multipleOf: 0.1 },
      expected: [
        invalid("min-1", -0.1, "minimum"),
        valid("min", 0),
        valid("min+1", 0.1),
        valid("max-1", 0.9),
        valid("max", 1),
        invalid("max+1", 1.1, "maximum"),
        invalid("not-multiple", 0.05, "multipleOf"),
        invalid("wrong-type", "x", "type"),
      ],
    },
    {
      name: "no value past the integer range",
      schema: { type: "integer", maximum: 9007199254740991 },
      expected: [valid("max-1", 9007199254740990), valid("max", 9007199254740991), invalid("wrong-type", "x", "type")],
    },
    {
      name: "no not-multiple value for multipleOf 1",
      schema: { type: "integer", minimum: 0, multipleOf: 1 },
      expected: [invalid("min-1", -1, "minimum"), valid("min", 0), valid("min+1", 1), invalid("wrong-type", "x", "type")],
    },
    {
      name: "strings of the boundary lengths without a negative length",
      schema: { type: "string", minLength: 0, maxLength: 2 },
      expected: [valid("min", ""), valid("min+1", "a"), valid("max", "aa"), invalid("max+1", "aaa", "maxLength"), invalid("wrong-type", 0, "type")],
    },
    {
      name: "a not-member value that no member equals",
      schema: { type: "string", enum: ["free", "__invalid__"] },
      expected: [valid("member-1", "free"), valid("member-2", "__invalid__"), invalid("not-member", "__invalid___", "enum"), invalid("wrong-type", 0, "type")],
    },
    {
      name: "the two examples of a pattern",
      schema: { type: "string", pattern: "^[A-Z]{3}$", examples: { valid: "ABC", invalid: "abc" } },
      expected: [valid("match", "ABC"), invalid("no-match", "abc", "pattern"), invalid("wrong-type", 0, "type")],
    },
    {
      name: "the base value and the text invalid for a format",
      schema: { type: "string", format: "date" },
      expected: [valid("valid-format", "2000-01-01"), invalid("invalid-format", "invalid", "format"), invalid("wrong-type", 0, "type")],
    },
    {
      name: "both values of a boolean",
      schema: { type: "boolean" },
      expected: [valid("true", true), valid("false", false), invalid("wrong-type", "x", "type")],
    },
    {
      name: "arrays of the boundary sizes",
      schema: { type: "array", minItems: 1, maxItems: 2, items: { type: "integer" } },
      expected: [invalid("min-1", [], "minItems"), valid("min", [0]), valid("min+1", [0, 0]), invalid("max+1", [0, 0, 0], "maxItems"), invalid("wrong-type", "x", "type")],
    },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.choices(schema)).toEqual(expected);
  });
});

describe("baseValue", () => {
  it.each<{ name: string; schema: Schema; expected: unknown }>([
    { name: "the lower bound of an integer", schema: { type: "integer", minimum: 18, maximum: 120 }, expected: 18 },
    { name: "the value above an exclusive lower bound", schema: { type: "integer", exclusiveMinimum: 0 }, expected: 1 },
    { name: "the upper bound without a lower bound", schema: { type: "integer", maximum: 10 }, expected: 10 },
    { name: "0 for a number without bounds", schema: { type: "number" }, expected: 0 },
    { name: "a repeated minLength times", schema: { type: "string", minLength: 3, maxLength: 5 }, expected: "aaa" },
    { name: "a for a string without minLength", schema: { type: "string" }, expected: "a" },
    { name: "the first enum member", schema: { type: "string", enum: ["free", "pro"] }, expected: "free" },
    { name: "the valid example of a pattern", schema: { type: "string", pattern: "^a$", examples: { valid: "a", invalid: "b" } }, expected: "a" },
    { name: "the fixed date", schema: { type: "string", format: "date" }, expected: "2000-01-01" },
    { name: "the fixed date-time", schema: { type: "string", format: "date-time" }, expected: "2000-01-01T00:00:00Z" },
    { name: "the fixed uuid", schema: { type: "string", format: "uuid" }, expected: "00000000-0000-4000-8000-000000000000" },
    { name: "true for a boolean", schema: { type: "boolean" }, expected: true },
    { name: "minItems elements", schema: { type: "array", minItems: 2, items: { type: "string" } }, expected: ["a", "a"] },
    { name: "one element without minItems", schema: { type: "array", items: { type: "string" } }, expected: ["a"] },
    { name: "one element for minItems 0", schema: { type: "array", minItems: 0, items: { type: "string" } }, expected: ["a"] },
    {
      name: "an object of its required properties",
      schema: {
        type: "object",
        properties: [
          { name: "city", schema: { type: "string", minLength: 2 } },
          { name: "zip", schema: { type: "string" } },
        ],
        required: ["city"],
      },
      expected: { city: "aa" },
    },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.baseValue(schema)).toEqual(expected);
  });
});
