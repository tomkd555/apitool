import { describe, expect, it } from "vitest";
import * as forms from "../../src/core/forms.js";
import type { Schema } from "../../src/core/schema.js";

describe("formPairs", () => {
  it.each([
    { name: "one pair for a name and a value", text: "a=1", expected: [["a", "1"]] },
    { name: "the pairs in the order of the text", text: "b=2&a=1", expected: [["b", "2"], ["a", "1"]] },
    { name: "a value split at the first equals sign", text: "a=1=2", expected: [["a", "1=2"]] },
    { name: "an empty value for a part without an equals sign", text: "a", expected: [["a", ""]] },
    { name: "an empty value after an equals sign", text: "a=", expected: [["a", ""]] },
    { name: "a space for a plus sign", text: "a+b=c+d", expected: [["a b", "c d"]] },
    { name: "the character of a percent sequence in UTF-8", text: "a=%E3%81%82", expected: [["a", "あ"]] },
    { name: "a plus sign for its percent sequence", text: "a=1%2B2", expected: [["a", "1+2"]] },
    { name: "brackets for their percent sequences in a name", text: "a%5Bb%5D=1", expected: [["a[b]", "1"]] },
    { name: "no pair for an empty part", text: "a=1&&b=2&", expected: [["a", "1"], ["b", "2"]] },
    { name: "no pair for an empty text", text: "", expected: [] },
  ])("returns $name", ({ text, expected }) => {
    expect(forms.formPairs(text)).toEqual(expected);
  });

  it.each([
    { name: "a percent sign without two hexadecimal digits", text: "a=%zz" },
    { name: "a percent sign at the end", text: "a=%" },
    { name: "a percent sequence that is no UTF-8", text: "a=%FF" },
    { name: "a broken percent sequence in a name", text: "%E3=1" },
  ])("returns undefined for $name", ({ text }) => {
    expect(forms.formPairs(text)).toBeUndefined();
  });
});

describe("formSteps", () => {
  it.each([
    { name: "one step for a name without brackets", given: "a", expected: ["a"] },
    { name: "a property after its holder", given: "a[b]", expected: ["a", "b"] },
    { name: "the empty step for empty brackets", given: "a[]", expected: ["a", ""] },
    { name: "each step of a longer name", given: "a[0][b]", expected: ["a", "0", "b"] },
    { name: "one step for a name with an open bracket alone", given: "a[b", expected: ["a[b"] },
    { name: "one step for a name that starts with a bracket", given: "[a]", expected: ["[a]"] },
    { name: "one step for a name with text after the brackets", given: "a[b]c", expected: ["a[b]c"] },
    { name: "one step for the empty name", given: "", expected: [""] },
  ])("returns $name", ({ given, expected }) => {
    expect(forms.formSteps(given)).toEqual(expected);
  });
});

describe("readFields", () => {
  const schemas: { [field: string]: Schema } = {
    text: { type: "string" },
    count: { type: "integer" },
    flag: { type: "boolean" },
    free: { type: "any" },
    holder: { type: "object", properties: [{ name: "text", schema: { type: "string" } }, { name: "count", schema: { type: "integer" } }], required: [] },
    counts: { type: "array", items: { type: "integer" } },
    rows: { type: "array", items: { type: "object", properties: [{ name: "count", schema: { type: "integer" } }], required: [] } },
    map: { type: "object", properties: [], required: [], additionalProperties: { type: "integer" } },
  };
  const read = (pairs: forms.Pair[]) => forms.readFields(pairs, (field) => schemas[field]);

  it.each([
    { name: "the text of a string field as received", pairs: [["text", "1"]], expected: { text: "1" } },
    { name: "the JSON value of an integer field", pairs: [["count", "1"]], expected: { count: 1 } },
    { name: "the JSON value of a boolean field", pairs: [["flag", "true"]], expected: { flag: true } },
    { name: "the text of an integer field that is no JSON", pairs: [["count", "abc"]], expected: { count: "abc" } },
    { name: "the JSON value of a field of the type any", pairs: [["free", "[1]"]], expected: { free: [1] } },
    { name: "the text of a field outside the schemas as received", pairs: [["other", "1"]], expected: { other: "1" } },
    { name: "the properties of an object by their schemas", pairs: [["holder[text]", "1"], ["holder[count]", "2"]], expected: { holder: { text: "1", count: 2 } } },
    { name: "a property outside the schema of its object as received", pairs: [["holder[other]", "1"]], expected: { holder: { other: "1" } } },
    { name: "a property by the schema of the other properties", pairs: [["map[a]", "1"]], expected: { map: { a: 1 } } },
    { name: "the next element for each pair with empty brackets", pairs: [["counts[]", "1"], ["counts[]", "2"]], expected: { counts: [1, 2] } },
    { name: "the elements by their indices", pairs: [["counts[1]", "2"], ["counts[0]", "1"]], expected: { counts: [1, 2] } },
    { name: "the properties of the elements of an array", pairs: [["rows[0][count]", "1"], ["rows[1][count]", "2"]], expected: { rows: [{ count: 1 }, { count: 2 }] } },
    { name: "two properties of one element", pairs: [["rows[0][count]", "1"], ["rows[0][other]", "a"]], expected: { rows: [{ count: 1, other: "a" }] } },
    { name: "an element for each pair with empty brackets before a property", pairs: [["rows[][count]", "1"], ["rows[][count]", "2"]], expected: { rows: [{ count: 1 }, { count: 2 }] } },
    { name: "a name outside the bracket form as one field", pairs: [["a[b", "1"]], expected: { "a[b": "1" } },
    { name: "an object without a field for no pair", pairs: [], expected: {} },
  ])("returns $name", ({ pairs, expected }) => {
    expect(read(pairs as forms.Pair[])).toEqual({ ok: true, value: expected });
  });

  it.each([
    { name: "a field written twice", pairs: [["text", "1"], ["text", "2"]] },
    { name: "a property written twice", pairs: [["holder[text]", "1"], ["holder[text]", "2"]] },
    { name: "an element written twice", pairs: [["counts[0]", "1"], ["counts[0]", "2"]] },
    { name: "an index after a gap", pairs: [["counts[1]", "1"]] },
    { name: "an index with a leading zero beside empty brackets", pairs: [["counts[]", "1"], ["counts[01]", "2"]] },
    { name: "a field with a value and with a property", pairs: [["holder", "1"], ["holder[text]", "2"]] },
    { name: "a field with a property and with an element", pairs: [["holder[text]", "1"], ["holder[]", "2"]] },
    { name: "empty brackets after an explicit index of the same place", pairs: [["counts[0]", "1"], ["counts[]", "2"], ["counts[1]", "3"]] },
  ])("returns the fact that the rule cannot read $name", ({ pairs }) => {
    expect(read(pairs as forms.Pair[])).toEqual({ ok: false });
  });
});

describe("writePairs", () => {
  it.each([
    { name: "a string as it is", value: "a b", expected: [["x", "a b"]] },
    { name: "an integer as JSON text", value: 5, expected: [["x", "5"]] },
    { name: "a boolean as JSON text", value: false, expected: [["x", "false"]] },
    { name: "a property in brackets", value: { a: "1" }, expected: [["x[a]", "1"]] },
    { name: "a scalar element under empty brackets", value: ["a", 1], expected: [["x[]", "a"], ["x[]", "1"]] },
    { name: "an object element under its index", value: [{ a: 1 }, { a: 2 }], expected: [["x[0][a]", "1"], ["x[1][a]", "2"]] },
    { name: "an array inside an object", value: { a: [true] }, expected: [["x[a][]", "true"]] },
  ])("returns $name", ({ value, expected }) => {
    expect(forms.writePairs("x", value)).toEqual(expected);
  });

  it("returns a scalar element under its index when the elements take their indices", () => {
    expect(forms.writePairs("x", ["a", "b"], true)).toEqual([["x[0]", "a"], ["x[1]", "b"]]);
  });

  it.each([
    { name: "null", value: null },
    { name: "an empty array", value: [] },
    { name: "an empty object", value: {} },
    { name: "null inside an array", value: [null] },
    { name: "a property name with a bracket", value: { "a[": 1 } },
    { name: "a property name that is an index", value: { "0": 1 } },
    { name: "an empty property name", value: { "": 1 } },
  ])("returns undefined for $name", ({ value }) => {
    expect(forms.writePairs("x", value)).toBeUndefined();
  });
});

describe("formText", () => {
  it.each([
    { name: "the pairs joined by ampersands", pairs: [["a", "1"], ["b", "2"]], expected: "a=1&b=2" },
    { name: "percent sequences for brackets, a space and a character outside ASCII", pairs: [["a[b]", "c dあ"]], expected: "a%5Bb%5D=c%20d%E3%81%82" },
    { name: "percent sequences for an ampersand, an equals sign and a plus sign", pairs: [["a", "&=+"]], expected: "a=%26%3D%2B" },
    { name: "the empty text for no pair", pairs: [], expected: "" },
  ])("returns $name", ({ pairs, expected }) => {
    expect(forms.formText(pairs as forms.Pair[])).toBe(expected);
  });

  it.each([{ name: "a text with brackets, a plus sign and a character outside ASCII", pairs: [["a[b]", "1+2 あ&="], ["c", ""]] }])("returns a text that formPairs reads back as the pairs: $name", ({ pairs }) => {
    expect(forms.formPairs(forms.formText(pairs as forms.Pair[]))).toEqual(pairs);
  });
});
