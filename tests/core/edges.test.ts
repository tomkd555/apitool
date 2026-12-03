import { describe, expect, it } from "vitest";
import * as edges from "../../src/core/edges.js";
import type { Schema } from "../../src/core/schema.js";

const valid = (kind: string, value: unknown) => ({ kind, value, valid: true });
const invalid = (kind: string, value: unknown, keyword: string) => ({ kind, value, valid: false, keyword });

describe("edgeChoices", () => {
  it.each<{ name: string; schema: Schema; expected: unknown[] }>([
    {
      name: "the values of another data type for a boolean",
      schema: { type: "boolean" },
      expected: [invalid("number", 1, "type"), invalid("null", null, "type")],
    },
    {
      name: "the integers at and beyond the largest magnitude when no bound excludes them",
      schema: { type: "integer" },
      expected: [
        invalid("boolean", true, "type"),
        invalid("fraction", 0.5, "type"),
        valid("largest-integer", 9007199254740991),
        invalid("above-largest-integer", 9007199254740992, "type"),
        valid("smallest-integer", -9007199254740991),
        invalid("below-smallest-integer", -9007199254740992, "type"),
        invalid("power-of-ten", 1e300, "type"),
        invalid("null", null, "type"),
      ],
    },
    {
      name: "no value that violates a bound of the integer",
      schema: { type: "integer", minimum: 18, maximum: 120 },
      expected: [
        invalid("boolean", true, "type"),
        invalid("fraction", 18.5, "type"),
        invalid("above-largest-integer", 9007199254740992, "type"),
        invalid("below-smallest-integer", -9007199254740992, "type"),
        invalid("power-of-ten", 1e300, "type"),
        invalid("null", null, "type"),
      ],
    },
    {
      name: "one surrogate pair alone for a string of at most 1 code point",
      schema: { type: "string", maxLength: 1 },
      expected: [valid("max-length-with-surrogate-pair", "\u{1F600}"), invalid("null", null, "type")],
    },
    {
      name: "no value that the choices of the schema already hold",
      schema: { type: "array", items: { type: "boolean" } },
      expected: [invalid("object", {}, "type"), invalid("null", null, "type")],
    },
    {
      name: "null alone for an enumeration",
      schema: { type: "string", enum: ["free", "pro"] },
      expected: [invalid("null", null, "type")],
    },
  ])("returns $name", ({ schema, expected }) => {
    expect(edges.edgeChoices(schema)).toEqual(expected);
  });

  it.each<{ name: string; schema: Schema; expected: unknown }>([
    { name: "29 February of a year divisible by 4", schema: { type: "string", format: "date" }, expected: valid("leap-day", "2024-02-29") },
    { name: "29 February 1900", schema: { type: "string", format: "date" }, expected: invalid("leap-day-in-1900", "1900-02-29", "format") },
    { name: "29 February 2000", schema: { type: "string", format: "date" }, expected: valid("leap-day-in-2000", "2000-02-29") },
    { name: "30 April", schema: { type: "string", format: "date" }, expected: valid("month-04-last-day", "2023-04-30") },
    { name: "31 April", schema: { type: "string", format: "date" }, expected: invalid("month-04-day-after-last", "2023-04-31", "format") },
    { name: "month 13", schema: { type: "string", format: "date" }, expected: invalid("month-13", "2023-13-10", "format") },
    { name: "a date before a line feed", schema: { type: "string", format: "date" }, expected: invalid("trailing-newline", "2023-01-01\n", "format") },
    { name: "23:59:59", schema: { type: "string", format: "date-time" }, expected: valid("last-second", "2023-01-01T23:59:59Z") },
    { name: "hour 24", schema: { type: "string", format: "date-time" }, expected: invalid("hour-24", "2023-01-01T24:00:00Z", "format") },
    { name: "a fraction of 9 digits", schema: { type: "string", format: "date-time" }, expected: valid("fraction-of-9-digits", "2023-01-01T00:00:00.123456789Z") },
    { name: "a fraction of 10 digits", schema: { type: "string", format: "date-time" }, expected: invalid("fraction-of-10-digits", "2023-01-01T00:00:00.1234567890Z", "format") },
    { name: "the offset +23:59", schema: { type: "string", format: "date-time" }, expected: valid("offset-plus-23-59", "2023-01-01T00:00:00+23:59") },
    { name: "the offset +24:00", schema: { type: "string", format: "date-time" }, expected: invalid("offset-hour-24", "2023-01-01T00:00:00+24:00", "format") },
    { name: "midnight of 29 February 1900", schema: { type: "string", format: "date-time" }, expected: invalid("date-leap-day-in-1900", "1900-02-29T00:00:00Z", "format") },
    { name: "a UUID in both letter cases", schema: { type: "string", format: "uuid" }, expected: valid("every-case", "01234567-89ab-cdef-ABCD-EF0123456789") },
    { name: "a UUID whose first group has 7 digits", schema: { type: "string", format: "uuid" }, expected: invalid("group-1-short", "1234567-89ab-cdef-ABCD-EF0123456789", "format") },
    { name: "a UUID with the letter after f", schema: { type: "string", format: "uuid" }, expected: invalid("character-after-f", "01234567-89ab-cdef-ABCD-gF0123456789", "format") },
    { name: "a surrogate pair", schema: { type: "string", maxLength: 3 }, expected: valid("surrogate-pair", "a\u{1F600}") },
    { name: "a high surrogate at the end", schema: { type: "string", maxLength: 3 }, expected: invalid("high-surrogate-at-end", "a\uD83D", "type") },
    { name: "a surrogate value as long as minLength asks", schema: { type: "string", minLength: 4 }, expected: invalid("first-surrogate", "aaa\uD800", "type") },
    { name: "the character after the surrogates", schema: { type: "string" }, expected: valid("character-after-surrogates", "a") },
    { name: "20 code points in 21 UTF-16 units at maxLength 20", schema: { type: "string", maxLength: 20 }, expected: valid("max-length-with-surrogate-pair", `${"a".repeat(19)}\u{1F600}`) },
    { name: "3 code points in 4 UTF-16 units below minLength 4", schema: { type: "string", minLength: 4 }, expected: invalid("below-min-length-with-surrogate-pair", "aa\u{1F600}", "minLength") },
    { name: "a fixed fraction where the base value has no half", schema: { type: "integer", minimum: 4503599627370497 }, expected: invalid("fraction", 0.5, "type") },
    { name: "a whole number for a number", schema: { type: "number", minimum: 0.5 }, expected: valid("whole-number", 1) },
    { name: "one in the last place of multipleOf", schema: { type: "number", multipleOf: 0.5 }, expected: invalid("one-in-the-last-place", 0.1, "multipleOf") },
    { name: "a multiple written with an exponent", schema: { type: "number", multipleOf: 0.1 }, expected: valid("exponent-21", 1e21) },
  ])("returns $name", ({ schema, expected }) => {
    expect(edges.edgeChoices(schema)).toContainEqual(expected);
  });

  it.each<{ name: string; pattern: string; expected: Array<[string, boolean]> }>([
    {
      name: "strings at the bounds of each repetition and character range of a pattern",
      pattern: "^[A-Z]{3}-[0-9]+$",
      expected: [
        ["AAA-0", true],
        ["AA-0", false],
        ["AAAA-0", false],
        ["@@@-0", false],
        ["ZZZ-0", true],
        ["[[[-0", false],
        ["AAA-", false],
        ["AAA-00", true],
        ["AAA-9", true],
        ["AAA-:", false],
        ["AAA0", false],
        ["xAAA-0", false],
        ["AAA-0x", false],
        ["AAA-0\n", false],
      ],
    },
    {
      name: "strings at the bounds inside an optional group",
      pattern: "^x([0-9]{2})?$",
      expected: [
        ["x", true],
        ["x00", true],
        ["x0", false],
        ["x000", false],
        ["x99", true],
        ["x::", false],
        ["x0000", false],
      ],
    },
    {
      name: "each branch of an alternation that may repeat 0 times",
      pattern: "^(ab|cd)*$",
      expected: [
        ["", true],
        ["ab", true],
        ["cd", true],
        ["ac", false],
      ],
    },
    {
      name: "a match inside other text for a pattern without anchors",
      pattern: "abc",
      expected: [
        ["abc", true],
        ["xabcx", true],
        ["ab", false],
        ["abd", false],
        ["", false],
      ],
    },
    {
      name: "each branch of an alternation",
      pattern: "^(cat|dog)$",
      expected: [
        ["cat", true],
        ["dog", true],
        ["dat", false],
      ],
    },
  ])("returns $name", ({ pattern, expected }) => {
    const found = new Map(edges.edgeChoices({ type: "string", pattern }).map((choice) => [choice.value, choice.valid]));

    expect(expected.map(([text]) => [text, found.get(text)])).toEqual(expected);
  });
});
