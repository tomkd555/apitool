import { describe, expect, it } from "vitest";
import { parseSpec } from "../../src/core/load.js";
import * as testplan from "../../src/core/testplan.js";
import { fixtureSpec } from "../helpers.js";

describe("testPlan of a definition that refers to itself", () => {
  const spec = () =>
    parseSpec(`endpoint: sample.check\nmethod: POST\npath: /sample\ndefinitions:
  Folder:
    type: object
    required: [name]
    properties:
      name: { type: string }
      children: { type: array, items: { $ref: "#/definitions/Folder" } }
      parent: { $ref: "#/definitions/Folder" }
input:
  body:
    folder:
      required: false
      schema: { $ref: "#/definitions/Folder" }
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);
  const name = { name: "name", gen: { g: "string", minLength: 0 }, required: true };
  const second = { g: "object", fields: [name, { name: "children", gen: { g: "const", value: [] }, required: false }] };

  it("returns a generator that leaves out the third folder on a way", () => {
    expect(testplan.testPlan(spec()).items[0]?.gen).toEqual({
      g: "object",
      fields: [name, { name: "children", gen: { g: "array", item: second, minLength: 0 }, required: false }, { name: "parent", gen: second, required: false }],
    });
  });

  it("returns the violation of a property of the second folder inside the first", () => {
    expect(testplan.testPlan(spec()).violations.find((violation) => violation.node === "folder.parent.name" && violation.keyword === "type")?.gen).toEqual({
      g: "object",
      fields: [
        name,
        { name: "children", gen: { g: "array", item: second, minLength: 0 }, required: false },
        { name: "parent", gen: { g: "object", fields: [{ name: "name", gen: { g: "const", value: 0 }, required: true }, { name: "children", gen: { g: "const", value: [] }, required: false }] }, required: true },
      ],
    });
  });
});

describe("testPlan of a map and an array that hold their own definitions", () => {
  const spec = (definition: string) =>
    parseSpec(`endpoint: sample.check
method: POST
path: /sample
definitions:
  Tree: ${definition}
input:
  body:
    tree:
      required: false
      schema: { $ref: "#/definitions/Tree" }
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);
  const violation = (definition: string, node: string, keyword: string) => testplan.testPlan(spec(definition)).violations.find((entry) => entry.node === node && entry.keyword === keyword)?.gen;

  it("returns the violation of the type of the second tree under an undeclared key", () => {
    expect(violation('{ type: object, additionalProperties: { $ref: "#/definitions/Tree" } }', "tree.additional", "type")).toEqual({
      g: "object",
      fields: [{ name: "additional", gen: { g: "const", value: "x" }, required: true }],
    });
  });

  it("returns the violation of maxItems with elements of the second tree", () => {
    expect(violation('{ type: array, maxItems: 1, items: { $ref: "#/definitions/Tree" } }', "tree", "maxItems")).toEqual({
      g: "array",
      item: { g: "const", value: [] },
      minLength: 2,
      maxLength: 4,
    });
  });
});

describe("testPlan of a definition that holds itself under a required nullable property", () => {
  const spec = parseSpec(`endpoint: sample.check
method: POST
path: /sample
definitions:
  Node: { type: object, required: [next], properties: { next: { $ref: "#/definitions/Node", nullable: true } } }
input:
  body:
    node: { required: false, schema: { $ref: "#/definitions/Node" } }
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);
  const ending = { g: "object", fields: [{ name: "next", gen: { g: "const", value: null }, required: true }] };

  it("returns a generator that gives null where a third node would stand", () => {
    expect(testplan.testPlan(spec).items[0]?.gen).toEqual({ g: "object", fields: [{ name: "next", gen: ending, required: true }] });
  });
});

describe("testPlan of a union", () => {
  const spec = parseSpec(`endpoint: sample.check
method: POST
path: /sample
definitions:
  Card: { type: object, required: [kind, number], properties: { kind: { type: string }, number: { type: string, minLength: 3 } } }
  Bank: { type: object, required: [kind], properties: { kind: { type: string } } }
input:
  body:
    any: { required: false, schema: { anyOf: [{ type: boolean }, { type: integer, minimum: 5 }] } }
    one: { required: false, schema: { oneOf: [{ type: string, maxLength: 2 }, { type: string, minLength: 2, maxLength: 3 }] } }
    source:
      required: false
      schema:
        oneOf: [{ $ref: "#/definitions/Card" }, { $ref: "#/definitions/Bank" }]
        discriminator: { propertyName: kind, mapping: { card: "#/definitions/Card", bank: "#/definitions/Bank" } }
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);
  const plan = testplan.testPlan(spec);
  const valid = (name: string) => plan.items.find((entry) => entry.item.name === name)?.gen;
  const violation = (node: string, keyword: string) => plan.violations.find((entry) => entry.node === node && entry.keyword === keyword)?.gen;

  it.each([
    { name: "the generator of the first member for anyOf", item: "any", expected: { g: "bool" } },
    { name: "the valid test values for oneOf", item: "one", expected: { g: "oneOf", values: ["a", "aaa"] } },
    { name: "the valid test values for a discriminator", item: "source", expected: { g: "oneOf", values: [{ kind: "card", number: "aaa" }, { kind: "bank" }] } },
  ])("returns $name as the valid values", ({ item, expected }) => {
    expect(valid(item)).toEqual(expected);
  });

  it.each([
    { name: "the value that no member accepts for anyOf", node: "any", keyword: "anyOf", expected: { g: "const", value: "x" } },
    { name: "the value that no member accepts for oneOf", node: "one", keyword: "oneOf", expected: { g: "const", value: 0 } },
    { name: "the text outside mapping for a discriminator", node: "source", keyword: "discriminator", expected: { g: "const", value: { kind: "__invalid__", number: "aaa" } } },
    {
      name: "a property of a member under the key of that member",
      node: "source.number",
      keyword: "minLength",
      expected: { g: "object", fields: [{ name: "number", gen: { g: "string", minLength: 0, maxLength: 2 }, required: true }, { name: "kind", gen: { g: "const", value: "card" }, required: true }] },
    },
  ])("returns $name as a violation", ({ node, keyword, expected }) => {
    expect(violation(node, keyword)).toEqual(expected);
  });

  it("returns no violation of a type for a union", () => {
    expect(plan.violations.filter((entry) => entry.node === "any").map((entry) => entry.keyword)).toEqual(["anyOf"]);
  });
});

describe("testPlan of a schema with const", () => {
  const plan = testplan.testPlan(fixtureSpec("small.keywords"));
  const valid = (name: string) => plan.items.find((entry) => entry.item.name === name)?.gen;
  const violation = (node: string, keyword: string) => plan.violations.find((entry) => entry.node === node && entry.keyword === keyword)?.gen;

  it.each([
    { name: "the const of a string", item: "kind", expected: { g: "const", value: "aaa" } },
    { name: "the const of an integer", item: "version", expected: { g: "const", value: 2 } },
    { name: "the const of a boolean", item: "dry", expected: { g: "const", value: true } },
  ])("returns $name as the valid values", ({ item, expected }) => {
    expect(valid(item)).toEqual(expected);
  });

  it.each([
    { name: "another string for a string const", node: "kind", expected: { g: "const", value: "a" } },
    { name: "another integer for an integer const", node: "version", expected: { g: "const", value: 0 } },
    { name: "the other boolean for a boolean const", node: "dry", expected: { g: "const", value: false } },
  ])("returns $name as the violation of const", ({ node, expected }) => {
    expect(violation(node, "const")).toEqual(expected);
  });
});

describe("testPlan of an object with minProperties and maxProperties", () => {
  const plan = testplan.testPlan(fixtureSpec("small.keywords"));
  const valid = (name: string) => plan.items.find((entry) => entry.item.name === name)?.gen;
  const violation = (node: string, keyword: string) => plan.violations.find((entry) => entry.node === node && entry.keyword === keyword)?.gen;
  const text = { g: "string", minLength: 0 };
  const whole = { g: "int", min: -9007199254740991, max: 9007199254740991, times: 1 };

  it.each([
    { name: "the first optional property in every value under minProperties 1", item: "patch", expected: { g: "object", fields: [{ name: "name", gen: text, required: true }] } },
    { name: "a made-up property in every value of an object without properties", item: "bag", expected: { g: "object", fields: [{ name: "additional", gen: { g: "const", value: "a" }, required: true }] } },
    {
      name: "the required property and the optional one in every value under minProperties 2",
      item: "counted",
      expected: { g: "object", fields: [{ name: "id", gen: whole, required: true }, { name: "note", gen: text, required: true }] },
    },
  ])("returns $name as the valid values", ({ item, expected }) => {
    expect(valid(item)).toEqual(expected);
  });

  it.each([
    { name: "the object without properties below minProperties 1", node: "patch", keyword: "minProperties", expected: { g: "const", value: {} } },
    { name: "the required property alone below minProperties 2", node: "counted", keyword: "minProperties", expected: { g: "const", value: { id: 0 } } },
    { name: "3 made-up properties above maxProperties 2", node: "bag", keyword: "maxProperties", expected: { g: "const", value: { additional: "a", additional2: "a", additional3: "a" } } },
    { name: "both properties of a closed object above maxProperties 1", node: "choice", keyword: "maxProperties", expected: { g: "const", value: { a: "a", b: 0 } } },
    {
      name: "the other properties up to minProperties without the required one",
      node: "counted.id",
      keyword: "required",
      expected: { g: "object", fields: [{ name: "note", gen: text, required: true }, { name: "additional", gen: { g: "const", value: 0 }, required: true }] },
    },
    { name: "the property on the way alone under minProperties 1", node: "patch.size", keyword: "type", expected: { g: "object", fields: [{ name: "size", gen: { g: "const", value: "x" }, required: true }] } },
  ])("returns $name as a violation", ({ node, keyword, expected }) => {
    expect(violation(node, keyword)).toEqual(expected);
  });
});

describe("testPlan of an object with patternProperties", () => {
  const plan = testplan.testPlan(fixtureSpec("small.keywords"));
  const valid = (name: string) => plan.items.find((entry) => entry.item.name === name)?.gen;
  const violation = (node: string, keyword: string) => plan.violations.find((entry) => entry.node === node && entry.keyword === keyword)?.gen;
  const first = { name: "x-", gen: { g: "string", minLength: 1 }, required: false };
  const second = { name: "_", gen: { g: "int", min: 0, max: 9007199254740991, times: 1 }, required: false };

  it("returns an optional field under the sample name of each pattern as the valid values", () => {
    expect(valid("headers")).toEqual({ g: "object", fields: [first, second] });
  });

  it.each([
    {
      name: "the violation of the first pattern schema under its sample name",
      node: "headers.x-",
      keyword: "minLength",
      expected: { g: "object", fields: [second, { name: "x-", gen: { g: "string", minLength: 0, maxLength: 0 }, required: true }] },
    },
    {
      name: "the violation of the second pattern schema under its sample name",
      node: "headers._",
      keyword: "type",
      expected: { g: "object", fields: [first, { name: "_", gen: { g: "const", value: "x" }, required: true }] },
    },
  ])("returns $name", ({ node, keyword, expected }) => {
    expect(violation(node, keyword)).toEqual(expected);
  });

  it("returns no field under a sample name that a second pattern matches as the valid values", () => {
    expect(valid("shared")).toEqual({ g: "object", fields: [first] });
  });

  it("returns no violation under a sample name that a second pattern matches", () => {
    expect(plan.violations.filter((entry) => entry.node.startsWith("shared.")).map((entry) => entry.node)).toEqual(["shared.x-", "shared.x-"]);
  });
});

describe("testPlan of a schema written as not", () => {
  const plan = testplan.testPlan(fixtureSpec("small.keywords"));

  it("returns the valid test values as the valid values", () => {
    expect(plan.items.find((entry) => entry.item.name === "other")?.gen).toEqual({ g: "oneOf", values: [0, true, null, [], {}] });
  });

  it("returns the first test value that meets the schema under not as the violation of not", () => {
    expect(plan.violations.find((entry) => entry.node === "other" && entry.keyword === "not")?.gen).toEqual({ g: "const", value: "a" });
  });
});
