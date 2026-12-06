import { describe, expect, it } from "vitest";
import type { ObjectSchema, Schema } from "../../src/core/schema.js";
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

describe("choices of a nullable schema", () => {
  it.each<{ name: string; schema: Schema; expected: unknown[] }>([
    {
      name: "null as a valid value before the value of another type",
      schema: { type: "integer", minimum: 1, nullable: true },
      expected: [invalid("min-1", 0, "minimum"), valid("min", 1), valid("min+1", 2), valid("null", null), invalid("wrong-type", "x", "type")],
    },
    {
      name: "null as a valid value of a nullable object",
      schema: { type: "object", properties: [], required: [], nullable: true },
      expected: [valid("null", null), invalid("wrong-type", "x", "type")],
    },
    {
      name: "null as a valid value of a nullable enum",
      schema: { type: "string", enum: ["a"], nullable: true },
      expected: [valid("member-1", "a"), invalid("not-member", "__invalid__", "enum"), valid("null", null), invalid("wrong-type", 0, "type")],
    },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.choices(schema)).toEqual(expected);
  });
});

describe("choices of a closed object", () => {
  it.each<{ name: string; schema: Schema; expected: unknown[] }>([
    {
      name: "the base value with one undeclared property",
      schema: { type: "object", properties: [{ name: "a", schema: { type: "boolean" } }], required: ["a"], additionalProperties: false },
      expected: [invalid("additional-property", { a: true, additional: "x" }, "additionalProperties"), invalid("wrong-type", "x", "type")],
    },
    {
      name: "an undeclared name that differs from the declared ones",
      schema: { type: "object", properties: [{ name: "additional", schema: { type: "boolean" } }], required: [], additionalProperties: false },
      expected: [invalid("additional-property", { additional_: "x" }, "additionalProperties"), invalid("wrong-type", "x", "type")],
    },
    {
      name: "the wrong type alone for an open object",
      schema: { type: "object", properties: [], required: [] },
      expected: [invalid("wrong-type", "x", "type")],
    },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.choices(schema)).toEqual(expected);
  });
});

describe("baseValue of a format beside a length", () => {
  it.each<{ name: string; schema: Schema; expected: string }>([
    { name: "the date-time of 20 characters without a length", schema: { type: "string", format: "date-time" }, expected: "2000-01-01T00:00:00Z" },
    { name: "the date-time of 22 characters for minLength 21", schema: { type: "string", format: "date-time", minLength: 21 }, expected: "2000-01-01T00:00:00.1Z" },
    { name: "the date-time of 26 characters for minLength 26", schema: { type: "string", format: "date-time", minLength: 26 }, expected: "2000-01-01T00:00:00.12345Z" },
    { name: "the date-time of 31 characters for minLength 31", schema: { type: "string", format: "date-time", minLength: 31, maxLength: 35 }, expected: "2000-01-01T00:00:00.12345+00:00" },
    { name: "the date-time of 20 characters where the lengths allow none", schema: { type: "string", format: "date-time", minLength: 21, maxLength: 21 }, expected: "2000-01-01T00:00:00Z" },
    { name: "the date-time of 20 characters for maxLength 20", schema: { type: "string", format: "date-time", maxLength: 20 }, expected: "2000-01-01T00:00:00Z" },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.baseValue(schema)).toBe(expected);
  });
});

describe("choices of the added schema keywords", () => {
  it.each<{ name: string; schema: Schema; expected: unknown[] }>([
    {
      name: "each member and a number outside the members for an integer enum",
      schema: { type: "integer", enum: [1, 2, 5] },
      expected: [valid("member-1", 1), valid("member-2", 2), valid("member-3", 5), invalid("not-member", 0, "enum"), invalid("wrong-type", "x", "type")],
    },
    {
      name: "a number outside the members that meets the bounds",
      schema: { type: "integer", minimum: 1, maximum: 3, enum: [1, 3] },
      expected: [valid("member-1", 1), valid("member-2", 3), invalid("not-member", 2, "enum"), invalid("wrong-type", "x", "type")],
    },
    {
      name: "a number past the largest member when the bounds leave no other number",
      schema: { type: "integer", minimum: 1, maximum: 2, enum: [1, 2] },
      expected: [valid("member-1", 1), valid("member-2", 2), invalid("not-member", 3, "maximum"), invalid("wrong-type", "x", "type")],
    },
    {
      name: "one value of each JSON type for the type any",
      schema: { type: "any" },
      expected: [valid("string", "a"), valid("number", 0), valid("boolean", true), valid("null", null), valid("array", []), valid("object", {})],
    },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.choices(schema)).toEqual(expected);
  });
});

describe("choices of a distinct array", () => {
  it.each<{ name: string; schema: Schema; expected: unknown[] }>([
    {
      name: "distinct elements at each size and one element twice",
      schema: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 2, uniqueItems: true },
      expected: [
        invalid("min-1", [], "minItems"),
        valid("min", ["a"]),
        valid("min+1", ["a", "b"]),
        invalid("max+1", ["a", "b", "c"], "maxItems"),
        invalid("duplicate", ["a", "a"], "uniqueItems"),
        invalid("wrong-type", "x", "type"),
      ],
    },
    {
      name: "the members of an enum as the distinct elements",
      schema: { type: "array", items: { type: "integer", enum: [1, 2] }, minItems: 2, uniqueItems: true },
      expected: [invalid("min-1", [1], "minItems"), valid("min", [1, 2]), invalid("duplicate", [1, 1], "uniqueItems"), invalid("wrong-type", "x", "type")],
    },
    {
      name: "no duplicate when maxItems is 1",
      schema: { type: "array", items: { type: "boolean" }, maxItems: 1, uniqueItems: true },
      expected: [valid("max-1", []), valid("max", [true]), invalid("max+1", [true, false], "maxItems"), invalid("wrong-type", "x", "type")],
    },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.choices(schema)).toEqual(expected);
  });
});

describe("withHead", () => {
  it.each<{ name: string; schema: Schema; head: unknown; expected: unknown[] }>([
    { name: "the head in place of the first base element", schema: { type: "array", items: { type: "string" }, minItems: 2 }, head: "x", expected: ["x", "a"] },
    { name: "other elements that differ from the head", schema: { type: "array", items: { type: "integer", enum: [1, 2, 5] }, minItems: 2, uniqueItems: true }, head: 2, expected: [2, 1] },
    { name: "the head alone for a base value of one element", schema: { type: "array", items: { type: "boolean" }, uniqueItems: true }, head: false, expected: [false] },
  ])("returns $name", ({ schema, head, expected }) => {
    expect(values.withHead(schema as never, head as never)).toEqual(expected);
  });
});

describe("choices of a map", () => {
  it.each<{ name: string; schema: Schema; expected: unknown[] }>([
    {
      name: "each choice of the value schema under an undeclared key, then a refused value under __proto__",
      schema: { type: "object", properties: [], required: [], additionalProperties: { type: "boolean" } },
      expected: [
        valid("additional:true", { additional: true }),
        valid("additional:false", { additional: false }),
        { ...invalid("additional:wrong-type", { additional: "x" }, "type"), at: ".additional" },
        valid("additional:proto", { ["__proto__"]: "x" }),
        invalid("wrong-type", "x", "type"),
      ],
    },
    {
      name: "the declared required property beside the undeclared key",
      schema: { type: "object", properties: [{ name: "additional", schema: { type: "integer", minimum: 1 } }], required: ["additional"], additionalProperties: { type: "any" } },
      expected: [
        valid("additional:string", { additional: 1, additional_: "a" }),
        valid("additional:number", { additional: 1, additional_: 0 }),
        valid("additional:boolean", { additional: 1, additional_: true }),
        valid("additional:null", { additional: 1, additional_: null }),
        valid("additional:array", { additional: 1, additional_: [] }),
        valid("additional:object", { additional: 1, additional_: {} }),
        invalid("wrong-type", "x", "type"),
      ],
    },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.choices(schema)).toEqual(expected);
  });
});

describe("choices of a date-time beside a length", () => {
  it.each<{ name: string; schema: Schema; expected: unknown[] }>([
    {
      name: "date-times at the length bounds after the texts of the letter a",
      schema: { type: "string", format: "date-time", minLength: 23, maxLength: 24 },
      expected: [
        invalid("min-1", "a".repeat(22), "minLength"),
        invalid("min", "a".repeat(23), "format"),
        invalid("min+1", "a".repeat(24), "format"),
        invalid("max+1", "a".repeat(25), "maxLength"),
        valid("valid-format", "2000-01-01T00:00:00.12Z"),
        invalid("invalid-format", "invalid", "minLength"),
        invalid("format-min-1", "2000-01-01T00:00:00.1Z", "minLength"),
        valid("format-min+1", "2000-01-01T00:00:00.123Z"),
        invalid("format-max+1", "2000-01-01T00:00:00.1234Z", "maxLength"),
        invalid("wrong-type", 0, "type"),
      ],
    },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.choices(schema)).toEqual(expected);
  });
});

describe("dateTimeOf", () => {
  it.each([
    { name: "the date-time without a fraction for 20", length: 20, expected: "2000-01-01T00:00:00Z" },
    { name: "no date-time for 21", length: 21, expected: undefined },
    { name: "a fraction of 1 digit for 22", length: 22, expected: "2000-01-01T00:00:00.1Z" },
    { name: "a fraction of 9 digits for 30", length: 30, expected: "2000-01-01T00:00:00.123456789Z" },
    { name: "a fraction of 5 digits and an offset for 31", length: 31, expected: "2000-01-01T00:00:00.12345+00:00" },
    { name: "a fraction of 9 digits and an offset for 35", length: 35, expected: "2000-01-01T00:00:00.123456789+00:00" },
    { name: "no date-time for 36", length: 36, expected: undefined },
  ])("returns $name", ({ length, expected }) => {
    expect(values.dateTimeOf(length)).toBe(expected);
  });
});

describe("baseValue of a definition that refers to itself", () => {
  /** The schema of the definition `name`, whose properties `build` gives from the schema itself. */
  const recursive = (name: string, required: string[], build: (self: Schema) => Array<{ name: string; schema: Schema }>): Schema => {
    const self: Extract<Schema, { type: "object" }> = { type: "object", definition: name, required, properties: [] };
    self.properties.push(...build(self));
    return self;
  };
  const text: Schema = { type: "string" };

  it.each<{ name: string; schema: Schema; expected: unknown }>([
    {
      name: "no optional property that holds the definition",
      schema: recursive("Folder", ["name"], (self) => [{ name: "name", schema: text }, { name: "children", schema: { type: "array", items: self } }]),
      expected: { name: "a" },
    },
    {
      name: "an empty array where an element would hold the definition",
      schema: recursive("Folder", ["name", "children"], (self) => [{ name: "name", schema: text }, { name: "children", schema: { type: "array", items: self } }]),
      expected: { name: "a", children: [] },
    },
    {
      name: "an empty array where a required property of an element would hold the definition",
      schema: recursive("Tree", ["kids"], (self) => [{ name: "kids", schema: { type: "array", items: { type: "object", required: ["node"], properties: [{ name: "node", schema: self }] } } }]),
      expected: { kids: [] },
    },
    {
      name: "an element of another definition whose property back is optional",
      schema: recursive("Tree", ["list"], (self) => [{ name: "list", schema: { type: "array", items: { type: "object", definition: "Leaf", required: [], properties: [{ name: "tree", schema: self }] } } }]),
      expected: { list: [{}] },
    },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.baseValue(schema)).toEqual(expected);
  });
});

describe("levelValue", () => {
  const folder: Extract<Schema, { type: "object" }> = { type: "object", definition: "Folder", required: ["name"], properties: [{ name: "name", schema: { type: "string" } }] };
  folder.properties.push({ name: "children", schema: { type: "array", items: folder } });
  const pair: Schema = { type: "array", minItems: 2, items: { type: "array", items: { type: "integer" } } };

  it.each<{ name: string; schema: Schema; levels: number; expected: unknown }>([
    { name: "the base value of a scalar for 0 levels", schema: { type: "integer" }, levels: 0, expected: 0 },
    { name: "no value of a scalar for 1 level", schema: { type: "integer" }, levels: 1, expected: undefined },
    { name: "no value of an object for 0 levels", schema: folder, levels: 0, expected: undefined },
    { name: "the base value of an object for 1 level", schema: folder, levels: 1, expected: { name: "a" } },
    { name: "an empty array a level down for 2 levels", schema: folder, levels: 2, expected: { name: "a", children: [] } },
    { name: "an element a level down for 3 levels", schema: folder, levels: 3, expected: { name: "a", children: [{ name: "a" }] } },
    { name: "each element under minItems a level down", schema: pair, levels: 2, expected: [[], []] },
    { name: "no value above the levels of the schema", schema: pair, levels: 3, expected: undefined },
    { name: "the key of a map a level down", schema: { type: "object", properties: [], required: [], additionalProperties: { type: "array", items: { type: "integer" } } }, levels: 2, expected: { additional: [] } },
  ])("returns $name", ({ schema, levels, expected }) => {
    expect(values.levelValue(schema, levels)).toEqual(expected);
  });
});

describe("choices of a map that holds its own definition", () => {
  const tree: Extract<Schema, { type: "object" }> = { type: "object", definition: "Tree", properties: [], required: [] };
  tree.additionalProperties = tree;

  it("returns the choices of the second tree under an undeclared key, and none of a third tree", () => {
    expect(values.choices(tree)).toEqual([
      { ...invalid("additional:wrong-type", { additional: "x" }, "type"), at: ".additional" },
      valid("additional:proto", { ["__proto__"]: "x" }),
      invalid("wrong-type", "x", "type"),
    ]);
  });
});

describe("baseValue of a definition that holds itself under a required nullable place", () => {
  const node: Extract<Schema, { type: "object" }> = { type: "object", definition: "Node", required: ["next"], properties: [] };
  node.properties.push({ name: "next", schema: { ...node, nullable: true } });
  const list: Extract<Schema, { type: "object" }> = { type: "object", definition: "List", required: ["rows"], properties: [] };
  list.properties.push({ name: "rows", schema: { type: "array", minItems: 2, items: { ...list, nullable: true } } });

  it.each<{ name: string; schema: Schema; expected: unknown }>([
    { name: "null under the property", schema: node, expected: { next: null } },
    { name: "null for each element under minItems", schema: list, expected: { rows: [null, null] } },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.baseValue(schema)).toEqual(expected);
  });
});

describe("choices of anyOf, oneOf and discriminator", () => {
  const card: Schema = { type: "object", definition: "Card", required: ["kind", "number"], properties: [{ name: "kind", schema: { type: "string" } }, { name: "number", schema: { type: "string" } }] };
  const bank: Schema = { type: "object", definition: "Bank", required: ["kind"], properties: [{ name: "kind", schema: { type: "string" } }] };
  it.each<{ name: string; schema: Schema; expected: unknown[] }>([
    {
      name: "the value of each member, a value that no member accepts and their further values",
      schema: { type: "anyOf", members: [{ type: "boolean" }, { type: "integer", minimum: 5 }] },
      expected: [
        valid("member-1", true),
        valid("member-2", 5),
        invalid("no-member", "x", "anyOf"),
        valid("member-1:false", false),
        invalid("member-2:min-1", 4, "anyOf"),
        valid("member-2:min+1", 6),
      ],
    },
    {
      name: "a value of 2 members of oneOf under the kind two-members",
      schema: { type: "oneOf", members: [{ type: "string", maxLength: 2 }, { type: "string", minLength: 2, maxLength: 3 }] },
      expected: [
        valid("member-1", "a"),
        valid("member-2", "aaa"),
        invalid("no-member", 0, "oneOf"),
        invalid("two-members", "aa", "oneOf"),
        invalid("member-2:max+1", "aaaa", "oneOf"),
      ],
    },
    {
      name: "the base value of the member of each key, and for each member a text outside mapping and a value without the property",
      schema: { type: "oneOf", members: [card, bank], discriminator: { propertyName: "kind", mapping: [{ key: "card", member: 0 }, { key: "bank", member: 1 }, { key: "__invalid__", member: 1 }] } },
      expected: [
        valid("mapped-card", { kind: "card", number: "a" }),
        valid("mapped-bank", { kind: "bank" }),
        valid("mapped-__invalid__", { kind: "__invalid__" }),
        invalid("not-mapped", { kind: "__invalid___", number: "a" }, "discriminator"),
        invalid("not-mapped:member-2", { kind: "__invalid___" }, "discriminator"),
        invalid("no-property", { number: "a" }, "discriminator"),
        invalid("no-property:member-2", {}, "discriminator"),
      ],
    },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.choices(schema)).toEqual(expected);
  });

  it("returns a text outside mapping without the underscore that a key of mapping would call for", () => {
    const schema: Schema = { type: "oneOf", members: [card, bank], discriminator: { propertyName: "kind", mapping: [{ key: "card", member: 0 }, { key: "bank", member: 1 }] } };

    expect(values.choices(schema).filter((choice) => !choice.valid)[0]).toEqual(invalid("not-mapped", { kind: "__invalid__", number: "a" }, "discriminator"));
  });

  it.each<{ name: string; schema: Schema; expected: unknown }>([
    { name: "the value of the first member of anyOf", schema: { type: "anyOf", members: [{ type: "boolean" }, { type: "integer" }] }, expected: true },
    { name: "the base value of the first member of oneOf whose base value no other member accepts", schema: { type: "oneOf", members: [{ type: "string", minLength: 2, maxLength: 3 }, { type: "string", maxLength: 2 }] }, expected: "a" },
    { name: "a further value of a member of oneOf where 2 members accept each base value", schema: { type: "oneOf", members: [{ type: "string", minLength: 1, maxLength: 3 }, { type: "string", maxLength: 1 }] }, expected: "aa" },
    { name: "the value of the first key of mapping", schema: { type: "oneOf", members: [card, bank], discriminator: { propertyName: "kind", mapping: [{ key: "bank", member: 1 }, { key: "card", member: 0 }] } }, expected: { kind: "bank" } },
  ])("baseValue returns $name", ({ schema, expected }) => {
    expect(values.baseValue(schema)).toEqual(expected);
  });
});

describe("choices of a union that holds itself in the elements of a member", () => {
  const value: Extract<Schema, { type: "anyOf" }> = { type: "anyOf", definition: "Value", members: [{ type: "string", minLength: 2 }] };
  value.members.push({ type: "array", maxItems: 2, items: value });

  it("returns the values of the array member with elements of the first member", () => {
    expect(values.choices(value)).toEqual([
      valid("member-1", "aa"),
      valid("member-2", []),
      invalid("no-member", "x", "anyOf"),
      invalid("member-1:min-1", "a", "anyOf"),
      valid("member-1:min+1", "aaa"),
      invalid("member-1:wrong-type", 0, "anyOf"),
      valid("member-2:max-1", ["aa"]),
      valid("member-2:max", ["aa", "aa"]),
      invalid("member-2:max+1", ["aa", "aa", "aa"], "anyOf"),
    ]);
  });
});

describe("choices of a schema with const", () => {
  it.each<{ name: string; schema: Schema; expected: unknown[] }>([
    {
      name: "the value and another string for a string const",
      schema: { type: "string", const: "aaa" },
      expected: [valid("const", "aaa"), invalid("not-const", "a", "const"), invalid("wrong-type", 0, "type")],
    },
    {
      name: "the value with one more character when the other test values hold the const alone",
      schema: { type: "string", const: "a" },
      expected: [valid("const", "a"), invalid("not-const", "a_", "const"), invalid("wrong-type", 0, "type")],
    },
    {
      name: "the value and another integer for an integer const",
      schema: { type: "integer", const: 2 },
      expected: [valid("const", 2), invalid("not-const", 0, "const"), invalid("wrong-type", "x", "type")],
    },
    {
      name: "the values at a bound before the value of a const beside the bound",
      schema: { type: "integer", minimum: 1, const: 2 },
      expected: [invalid("min-1", 0, "minimum"), invalid("min", 1, "const"), valid("min+1", 2), invalid("wrong-type", "x", "type")],
    },
    {
      name: "the other boolean as a violation of a boolean const",
      schema: { type: "boolean", const: false },
      expected: [invalid("true", true, "const"), valid("false", false), invalid("wrong-type", "x", "type")],
    },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.choices(schema)).toEqual(expected);
  });
});

describe("baseValue of a schema with const", () => {
  it.each<{ name: string; schema: Schema; expected: unknown }>([
    { name: "the const of a string", schema: { type: "string", minLength: 1, const: "aaa" }, expected: "aaa" },
    { name: "the const of a number", schema: { type: "number", minimum: 0, const: 0.5 }, expected: 0.5 },
    { name: "the const false of a boolean", schema: { type: "boolean", const: false }, expected: false },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.baseValue(schema)).toBe(expected);
  });
});

describe("choices of an object with minProperties and maxProperties", () => {
  const named = (names: string[], value: unknown) => Object.fromEntries(names.map((name) => [name, value]));

  it.each<{ name: string; schema: Schema; expected: unknown[] }>([
    {
      name: "the sizes at both bounds with made-up properties for an object without properties",
      schema: { type: "object", properties: [], required: [], minProperties: 1, maxProperties: 2 },
      expected: [
        invalid("min-1", {}, "minProperties"),
        valid("min", named(["additional"], "a")),
        valid("min+1", named(["additional", "additional2"], "a")),
        invalid("max+1", named(["additional", "additional2", "additional3"], "a"), "maxProperties"),
        invalid("wrong-type", "x", "type"),
      ],
    },
    {
      name: "one optional property, then two, then one outside properties alone for a closed object of one property",
      schema: {
        type: "object",
        properties: [
          { name: "a", schema: { type: "string" } },
          { name: "b", schema: { type: "integer" } },
        ],
        required: [],
        additionalProperties: false,
        minProperties: 1,
        maxProperties: 1,
      },
      expected: [
        invalid("min-1", {}, "minProperties"),
        valid("min", { a: "a" }),
        invalid("min+1", { a: "a", b: 0 }, "maxProperties"),
        invalid("additional-property", { additional: "x" }, "additionalProperties"),
        invalid("wrong-type", "x", "type"),
      ],
    },
    {
      name: "no size above the properties that a closed object declares",
      schema: { type: "object", properties: [{ name: "a", schema: { type: "string" } }], required: [], additionalProperties: false, maxProperties: 1 },
      expected: [valid("max-1", {}), valid("max", { a: "a" }), invalid("additional-property", { additional: "x" }, "additionalProperties"), invalid("wrong-type", "x", "type")],
    },
    {
      name: "the first required property alone below minProperties",
      schema: {
        type: "object",
        properties: [
          { name: "a", schema: { type: "string" } },
          { name: "b", schema: { type: "integer" } },
        ],
        required: ["a", "b"],
        minProperties: 2,
      },
      expected: [invalid("min-1", { a: "a" }, "minProperties"), valid("min", { a: "a", b: 0 }), valid("min+1", { a: "a", b: 0, additional: "a" }), invalid("wrong-type", "x", "type")],
    },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.choices(schema)).toEqual(expected);
  });
});

describe("baseValue of an object with minProperties", () => {
  it.each<{ name: string; schema: Schema; expected: unknown }>([
    {
      name: "an optional property beside the required one",
      schema: {
        type: "object",
        properties: [
          { name: "note", schema: { type: "string" } },
          { name: "id", schema: { type: "integer" } },
        ],
        required: ["id"],
        minProperties: 2,
      },
      expected: { id: 0, note: "a" },
    },
    { name: "a made-up property for an object without properties", schema: { type: "object", properties: [], required: [], minProperties: 1 }, expected: { additional: "a" } },
    {
      name: "made-up properties with the base value of the schema for the other properties",
      schema: { type: "object", properties: [], required: [], additionalProperties: { type: "integer", minimum: 5 }, minProperties: 2 },
      expected: { additional: 5, additional2: 5 },
    },
    {
      name: "the required properties alone under a minProperties below their count",
      schema: { type: "object", properties: [{ name: "id", schema: { type: "integer" } }, { name: "note", schema: { type: "string" } }], required: ["id"], minProperties: 1 },
      expected: { id: 0 },
    },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.baseValue(schema)).toEqual(expected);
  });
});

describe("choices of an object with patternProperties", () => {
  const under = (at: string, choice: object) => ({ ...choice, at });

  it.each<{ name: string; schema: Schema; expected: unknown[] }>([
    {
      name: "the base value and each choice of the pattern schema under the sample name",
      schema: { type: "object", properties: [], required: [], patternProperties: [{ pattern: "^x-", schema: { type: "string", minLength: 1 }, sample: "x-" }] },
      expected: [
        valid("pattern-1:base", { "x-": "a" }),
        under(".x-", invalid("pattern-1:min-1", { "x-": "" }, "minLength")),
        valid("pattern-1:min+1", { "x-": "aa" }),
        under(".x-", invalid("pattern-1:wrong-type", { "x-": 0 }, "type")),
        invalid("wrong-type", "x", "type"),
      ],
    },
    {
      name: "a refused value under __proto__ as an accepted value for a pattern that matches the key",
      schema: { type: "object", properties: [], required: [], patternProperties: [{ pattern: "^_", schema: { type: "boolean" }, sample: "_" }] },
      expected: [
        valid("pattern-1:base", { _: true }),
        valid("pattern-1:false", { _: false }),
        under("._", invalid("pattern-1:wrong-type", { _: "x" }, "type")),
        valid("pattern-1:proto", { ["__proto__"]: "x" }),
        invalid("wrong-type", "x", "type"),
      ],
    },
    {
      name: "the choices of each pattern before the property outside the patterns of a closed object",
      schema: {
        type: "object",
        properties: [],
        required: [],
        additionalProperties: false,
        patternProperties: [
          { pattern: "^a", schema: { type: "boolean", const: true }, sample: "a" },
          { pattern: "^b", schema: { type: "integer", const: 1 }, sample: "b" },
        ],
      },
      expected: [
        valid("pattern-1:base", { a: true }),
        under(".a", invalid("pattern-1:false", { a: false }, "const")),
        under(".a", invalid("pattern-1:wrong-type", { a: "x" }, "type")),
        valid("pattern-2:base", { b: 1 }),
        under(".b", invalid("pattern-2:not-const", { b: 0 }, "const")),
        under(".b", invalid("pattern-2:wrong-type", { b: "x" }, "type")),
        invalid("additional-property", { "0": "x" }, "additionalProperties"),
        invalid("wrong-type", "x", "type"),
      ],
    },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.choices(schema)).toEqual(expected);
  });
});

describe("outsideName", () => {
  const patterned = (pattern: string, properties: string[] = []): ObjectSchema => ({
    type: "object",
    properties: properties.map((name) => ({ name, schema: { type: "any" } })),
    required: [],
    patternProperties: [{ pattern, schema: { type: "any" }, sample: "a" }],
  });

  it.each([
    { name: "additional for a pattern that leaves the name out", schema: patterned("^x-"), expected: "additional" },
    { name: "the name with an underscore for a pattern that matches lower-case letters alone", schema: patterned("^[a-z]+$"), expected: "additional_" },
    { name: "the name with 2 underscores when properties holds the name with one", schema: patterned("^[a-z]+$", ["additional_"]), expected: "additional__" },
    { name: "a digit for a pattern that matches letters and underscores", schema: patterned("^[a-z_]+$"), expected: "0" },
    { name: "undefined for a pattern that matches every name", schema: patterned(".*"), expected: undefined },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.outsideName(schema)).toBe(expected);
  });
});

describe("choices of a schema written as not", () => {
  it.each<{ name: string; schema: Schema; expected: unknown[] }>([
    {
      name: "one value of each JSON type, then the choices of the schema under not with the opposite verdict",
      schema: { type: "any", not: { type: "boolean" } },
      expected: [
        valid("string", "a"),
        valid("number", 0),
        invalid("boolean", true, "not"),
        valid("null", null),
        valid("array", []),
        valid("object", {}),
        invalid("not:false", false, "not"),
        valid("not:wrong-type", "x"),
      ],
    },
    {
      name: "the values at the bound of the schema under not",
      schema: { type: "any", not: { type: "integer", minimum: 0 } },
      expected: [
        valid("string", "a"),
        invalid("number", 0, "not"),
        valid("boolean", true),
        valid("null", null),
        valid("array", []),
        valid("object", {}),
        valid("not:min-1", -1),
        invalid("not:min+1", 1, "not"),
        valid("not:wrong-type", "x"),
      ],
    },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.choices(schema)).toEqual(expected);
  });
});

describe("baseValue of a schema written as not", () => {
  it.each<{ name: string; schema: Schema; expected: unknown }>([
    { name: "the text a where the schema under not rejects it", schema: { type: "any", not: { type: "integer" } }, expected: "a" },
    { name: "the number 0 where the schema under not takes the text", schema: { type: "any", not: { type: "string" } }, expected: 0 },
    { name: "a choice of the schema under not that it rejects, where it takes one value of each type", schema: { type: "any", not: { type: "anyOf", members: [{ type: "any", not: { type: "integer" } }, { type: "integer", minimum: 0 }] } }, expected: -1 },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.baseValue(schema)).toBe(expected);
  });
});

describe("baseValue of a string with the format binary", () => {
  it.each<{ name: string; schema: Schema; expected: string }>([
    { name: "the Base64 text of the sample bytes", schema: { type: "string", formatHint: "binary" }, expected: "AP9h" },
    { name: "a text of the least length for a schema with a length", schema: { type: "string", formatHint: "binary", minLength: 2 }, expected: "aa" },
    { name: "the letter a for another format", schema: { type: "string", formatHint: "byte" }, expected: "a" },
  ])("returns $name", ({ schema, expected }) => {
    expect(values.baseValue(schema)).toBe(expected);
  });
});
