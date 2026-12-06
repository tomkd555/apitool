import { describe, expect, it } from "vitest";
import * as json from "../../src/core/json.js";

describe("numOf", () => {
  it.each([
    { name: "a number for an integer that a double holds exactly", value: 5n, expected: 5 },
    { name: "a number for the first integer above the exact range, whose text is that integer", value: 9007199254740992n, expected: 9007199254740992 },
    { name: "a bigint for an integer between two doubles", value: 9007199254740993n, expected: 9007199254740993n },
    { name: "a bigint for an integer whose number has another text", value: -9223372036854775808n, expected: -9223372036854775808n },
  ])("returns $name", ({ value, expected }) => {
    expect(json.numOf(value)).toBe(expected);
  });
});

describe("fromText", () => {
  it.each([
    { name: "a number for an integer in the exact range", text: "5", expected: 5 },
    { name: "a bigint for an integer between two doubles", text: "9007199254740993", expected: 9007199254740993n },
    { name: "a bigint inside an object and an array", text: '{"a":[-9223372036854775808]}', expected: { a: [-9223372036854775808n] } },
    { name: "a number for a large number written with an exponent", text: "1e300", expected: 1e300 },
    { name: "a number for a large number written with a fraction", text: "9007199254740993.0", expected: 9007199254740992 },
    { name: "the sign of a negative zero", text: "-0", expected: -0 },
    { name: "a string of digits as a string", text: '"9007199254740993"', expected: "9007199254740993" },
  ])("returns $name", ({ text, expected }) => {
    expect(json.fromText(text)).toStrictEqual(expected);
  });

  it("raises for a text that is no JSON", () => {
    expect(() => json.fromText("{")).toThrow(SyntaxError);
  });
});

describe("toText", () => {
  it.each([
    { name: "every digit of a bigint", value: { a: 9223372036854775807n }, indent: undefined, expected: '{"a":9223372036854775807}' },
    { name: "a number as JSON writes it", value: [1.5, "a", null], indent: undefined, expected: '[1.5,"a",null]' },
    { name: "the lines of an indented text", value: { a: [1n] }, indent: 2, expected: '{\n  "a": [\n    1\n  ]\n}' },
  ])("returns $name", ({ value, indent, expected }) => {
    expect(json.toText(value, indent)).toBe(expected);
  });
});
