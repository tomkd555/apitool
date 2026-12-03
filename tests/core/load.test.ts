import { describe, expect, it } from "vitest";
import * as load from "../../src/core/load.js";
import type { ArraySchema, ObjectSchema, Spec } from "../../src/core/schema.js";
import { fixtureText } from "../helpers.js";

const OUTPUT = `
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`;

/** A spec whose body holds `items`, written as the lines under `body:`. */
function specWith(items: string, extra = ""): string {
  const body = items
    .trim()
    .split("\n")
    .map((line) => `    ${line}`)
    .join("\n");
  return `endpoint: sample.check\nmethod: POST\npath: /sample\ninput:\n  body:\n${body}\n${extra}${OUTPUT}`;
}

function schemaOf(schema: string, more = ""): string {
  return specWith(`target:\n  required: false\n  schema: ${schema}\n${more}`);
}

const RULE_ITEMS = `
plan:
  required: true
  schema: { type: string, enum: [free, pro] }
tags:
  required: false
  schema: { type: array, items: { type: string } }
coupon:
  required: false
  schema: { type: string }
`;

function ruleWith(rule: string): string {
  return specWith(RULE_ITEMS, `rules:\n  - ${rule.trim().split("\n").join("\n    ")}\n`);
}

const formatError = (location: string) => expect.objectContaining({ errors: [expect.objectContaining({ code: "spec_format", location })] });

const titleError = (location: string) =>
  expect.objectContaining({ errors: [expect.objectContaining({ code: "spec_format", location, message: expect.stringMatching(/^Write "title" as a string/) })] });

describe("parseSpec", () => {
  it.each([
    { name: "the endpoint of the users.create fixture", text: fixtureText("users.create"), expected: "users.create" },
    { name: "the endpoint of a spec with every kind of constraint", text: fixtureText("orders.update"), expected: "orders.update" },
    { name: "the endpoint of the conformance spec", text: fixtureText("conformance.cases"), expected: "conformance.cases" },
  ])("returns $name", ({ text, expected }) => {
    expect(load.parseSpec(text).endpoint).toBe(expected);
  });

  it.each([
    { name: "combination 2 when the key is left out", text: specWith("a:\n  required: true\n  schema: { type: boolean }"), expected: 2 },
  ])("returns $name", ({ text, expected }) => {
    expect(load.parseSpec(text).combination).toBe(expected);
  });

  it.each([
    { name: "an unknown top-level key", text: `${specWith("a:\n  required: true\n  schema: { type: boolean }")}extra: 1\n`, error: formatError("extra") },
    { name: "an unknown schema keyword", text: schemaOf("{ type: array, items: { type: string }, uniqueItems: true }"), error: formatError("input.body.target.schema.uniqueItems") },
    { name: "an endpoint with an upper-case letter", text: specWith("a:\n  required: true\n  schema: { type: boolean }").replace("sample.check", "Sample.check"), error: formatError("endpoint") },
    { name: "an endpoint with two dots in a row", text: specWith("a:\n  required: true\n  schema: { type: boolean }").replace("sample.check", "sample..check"), error: formatError("endpoint") },
    { name: "an endpoint that ends with a dot", text: specWith("a:\n  required: true\n  schema: { type: boolean }").replace("sample.check", "sample."), error: formatError("endpoint") },
    { name: "an unknown data type", text: schemaOf("{ type: date }"), error: formatError("input.body.target.schema.type") },
    { name: "a fractional bound of an integer", text: schemaOf("{ type: integer, minimum: 1.5 }"), error: formatError("input.body.target.schema.minimum") },
    { name: "an integer bound past the range", text: schemaOf("{ type: integer, maximum: 9007199254740992 }"), error: formatError("input.body.target.schema.maximum") },
    { name: "a number bound of 16 significant digits", text: schemaOf("{ type: number, minimum: 0.1234567890123456 }"), error: formatError("input.body.target.schema.minimum") },
    { name: "multipleOf 0", text: schemaOf("{ type: integer, multipleOf: 0 }"), error: formatError("input.body.target.schema.multipleOf") },
    { name: "a fractional multipleOf of an integer", text: schemaOf("{ type: integer, multipleOf: 0.5 }"), error: formatError("input.body.target.schema.multipleOf") },
    { name: "a number multipleOf of 7 decimal places", text: schemaOf("{ type: number, multipleOf: 0.0000001 }"), error: formatError("input.body.target.schema.multipleOf") },
    { name: "a bound that is no multiple of multipleOf", text: schemaOf("{ type: integer, minimum: 1, multipleOf: 5 }"), error: formatError("input.body.target.schema.minimum") },
    { name: "a length and an enum on one item", text: schemaOf("{ type: string, minLength: 1, enum: [a] }"), error: formatError("input.body.target.schema") },
    { name: "a pattern without examples", text: schemaOf('{ type: string, pattern: "^a$" }'), error: formatError("input.body.target.examples") },
    { name: "a property pattern without examples", text: schemaOf('{ type: object, properties: { code: { type: string, pattern: "^a$" } } }'), error: formatError("input.body.target.schema.properties.code.examples") },
    { name: "a valid example that the pattern rejects", text: schemaOf('{ type: string, pattern: "^a$" }', "  examples: { valid: b, invalid: c }"), error: formatError("input.body.target.examples.valid") },
    { name: "an invalid example that the pattern matches", text: schemaOf('{ type: string, pattern: "^a$" }', "  examples: { valid: a, invalid: a }"), error: formatError("input.body.target.examples.invalid") },
    { name: "a pattern outside the syntax table", text: schemaOf('{ type: string, pattern: "^\\\\d+$" }', "  examples: { valid: \"1\", invalid: a }"), error: formatError("input.body.target.schema.pattern") },
    { name: "an unknown format", text: schemaOf("{ type: string, format: email }"), error: formatError("input.body.target.schema.format") },
    { name: "an array without items", text: schemaOf("{ type: array }"), error: formatError("input.body.target.schema") },
    { name: "a required name that is no property", text: schemaOf("{ type: object, properties: { a: { type: string } }, required: [b] }"), error: formatError("input.body.target.schema.required[0]") },
    { name: "an item name with a dot", text: specWith("a.b:\n  required: true\n  schema: { type: boolean }"), error: formatError("input.body.a.b") },
    { name: "a property name with a colon", text: schemaOf('{ type: object, properties: { "a:b": { type: string } } }'), error: formatError("input.body.target.schema.properties.a:b") },
    { name: "combination 4", text: `${specWith("a:\n  required: true\n  schema: { type: boolean }")}combination: 4\n`, error: formatError("combination") },
    { name: "a when item that the input lacks", text: ruleWith("id: r\nwhen: { missing: free }\nforbid: [coupon]"), error: formatError("rules[0].when.missing") },
    { name: "a when item of type array", text: ruleWith("id: r\nwhen: { tags: a }\nforbid: [coupon]"), error: formatError("rules[0].when.tags") },
    { name: "a when value outside the enum", text: ruleWith("id: r\nwhen: { plan: team }\nforbid: [coupon]"), error: formatError("rules[0].when.plan") },
    { name: "a required item in require", text: ruleWith("id: r\nwhen: { coupon: a }\nrequire: [plan]"), error: formatError("rules[0].require[0]") },
    { name: "one item in when and forbid", text: ruleWith("id: r\nwhen: { coupon: a }\nforbid: [coupon]"), error: formatError("rules[0].forbid[0]") },
    { name: "a rule with no item in require", text: ruleWith("id: r\nwhen: { plan: free }\nrequire: []"), error: formatError("rules[0]") },
    { name: "an item named __proto__", text: specWith("__proto__:\n  required: true\n  schema: { type: string }"), error: formatError("input.body.__proto__") },
    { name: "an item named toString", text: specWith("toString:\n  required: false\n  schema: { type: string }"), error: formatError("input.body.toString") },
    { name: "combination null", text: `${specWith("a:\n  required: true\n  schema: { type: boolean }")}combination: null\n`, error: formatError("combination") },
    { name: "a number bound written with 17 significant digits", text: schemaOf("{ type: number, minimum: 0.10000000000000001 }"), error: formatError("input.body.target.schema.minimum") },
    { name: "a bound written in hexadecimal", text: schemaOf("{ type: number, maximum: 0x10 }"), error: formatError("input.body.target.schema.maximum") },
    { name: "a repetition of 12000 characters", text: schemaOf('{ type: string, pattern: "^.{12000}$" }', "  examples: { valid: a, invalid: b }"), error: formatError("input.body.target.schema.pattern") },
    { name: "an enum member with a lone surrogate", text: schemaOf('{ type: string, enum: ["\\ud800"] }'), error: formatError("input.body.target.schema.enum[0]") },
    { name: "a valid example with a lone surrogate", text: schemaOf('{ type: string, pattern: "^.$" }', '  examples: { valid: "\\ud800", invalid: ab }'), error: formatError("input.body.target.examples.valid") },
    { name: "a rule id with a lone surrogate", text: ruleWith('id: "r\\ud800"\nwhen: { plan: free }\nforbid: [coupon]'), error: formatError("rules[0].id") },
    { name: "a number bound that underflows to 0", text: schemaOf("{ type: number, minimum: 1e-400 }"), error: formatError("input.body.target.schema.minimum") },
    { name: "an integer bound written with a fraction past the 17th digit", text: schemaOf("{ type: integer, maximum: 10.00000000000000001 }"), error: formatError("input.body.target.schema.maximum") },
    { name: "groups nested 300 deep", text: schemaOf(`{ type: string, pattern: "${"(".repeat(300)}a${")".repeat(300)}" }`, "  examples: { valid: a, invalid: b }"), error: formatError("input.body.target.schema.pattern") },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });

  it.each([
    { name: "a string", schema: "{ type: string, title: aaa }", read: (s: Spec) => s.items[0]?.schema },
    { name: "an integer", schema: "{ type: integer, title: aaa }", read: (s: Spec) => s.items[0]?.schema },
    { name: "a number", schema: "{ type: number, title: aaa }", read: (s: Spec) => s.items[0]?.schema },
    { name: "a boolean", schema: "{ type: boolean, title: aaa }", read: (s: Spec) => s.items[0]?.schema },
    { name: "an array", schema: "{ type: array, title: aaa, items: { type: string } }", read: (s: Spec) => s.items[0]?.schema },
    { name: "an object", schema: "{ type: object, title: aaa }", read: (s: Spec) => s.items[0]?.schema },
    {
      name: "an array element",
      schema: "{ type: array, items: { type: string, title: aaa } }",
      read: (s: Spec) => (s.items[0]?.schema as ArraySchema).items,
    },
    {
      name: "a property",
      schema: "{ type: object, properties: { code: { type: string, title: aaa } } }",
      read: (s: Spec) => (s.items[0]?.schema as ObjectSchema).properties[0]?.schema,
    },
  ])("keeps the title of $name", ({ schema, read }) => {
    expect(read(load.parseSpec(schemaOf(schema)))?.title).toBe("aaa");
  });

  it.each([
    { name: "an input item without a title", text: schemaOf("{ type: string }"), expected: false },
    { name: "an input item with a title", text: schemaOf("{ type: string, title: aaa }"), expected: true },
  ])("sets the title key only for $name", ({ text, expected }) => {
    expect("title" in (load.parseSpec(text).items[0]?.schema as object)).toBe(expected);
  });

  it.each([
    {
      name: "an output schema",
      text: specWith("a:\n  required: true\n  schema: { type: boolean }").replace("accepted: { status: 200, schema: { type: object } }", "accepted: { status: 200, schema: { type: object, title: aaa } }"),
      read: (s: Spec) => s.output.accepted.schema.title,
    },
    {
      name: "a rule response schema",
      text: ruleWith("id: r\nwhen: { plan: free }\nforbid: [coupon]\nresponse: { status: 409, schema: { type: object, title: aaa } }"),
      read: (s: Spec) => s.rules[0]?.response?.schema.title,
    },
  ])("keeps the title of $name", ({ text, read }) => {
    expect(read(load.parseSpec(text))).toBe("aaa");
  });

  it.each([
    { name: "an empty title", text: schemaOf('{ type: string, title: "" }'), error: titleError("input.body.target.schema.title") },
    { name: "a number as title", text: schemaOf("{ type: integer, title: 1 }"), error: titleError("input.body.target.schema.title") },
    { name: "a boolean as title", text: schemaOf("{ type: boolean, title: true }"), error: titleError("input.body.target.schema.title") },
    { name: "a list as title", text: schemaOf("{ type: array, title: [a], items: { type: string } }"), error: titleError("input.body.target.schema.title") },
    { name: "a mapping as title", text: schemaOf("{ type: object, title: { a: b } }"), error: titleError("input.body.target.schema.title") },
    { name: "a null title", text: schemaOf("{ type: string, title: }"), error: titleError("input.body.target.schema.title") },
    {
      name: "an empty property title",
      text: schemaOf('{ type: object, properties: { code: { type: string, title: "" } } }'),
      error: titleError("input.body.target.schema.properties.code.title"),
    },
    {
      name: "an empty output title",
      text: specWith("a:\n  required: true\n  schema: { type: boolean }").replace("accepted: { status: 200, schema: { type: object } }", 'accepted: { status: 200, schema: { type: object, title: "" } }'),
      error: titleError("output.accepted.schema.title"),
    },
    {
      name: "a numeric rule response title",
      text: ruleWith("id: r\nwhen: { plan: free }\nforbid: [coupon]\nresponse: { status: 409, schema: { type: object, title: 1 } }"),
      error: titleError("rules[0].response.schema.title"),
    },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });

  it.each([
    {
      name: "one item name in two locations",
      text: `endpoint: sample.check\nmethod: GET\npath: /sample\ninput:\n  query:\n    a:\n      required: true\n      schema: { type: boolean }\n  header:\n    a:\n      required: true\n      schema: { type: boolean }\n${OUTPUT}`,
      error: formatError("input.header.a"),
    },
    {
      name: "the line of the finding",
      text: "endpoint: sample.check\nmethod: POST\npath: /sample\ninput:\n  body:\n    a:\n      required: true\n      schema: { type: text }\n" + OUTPUT,
      error: expect.objectContaining({ errors: [expect.objectContaining({ location: "input.body.a.schema.type", line: 8 })] }),
    },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

const BASIC = specWith("a:\n  required: true\n  schema: { type: boolean }");

/** A spec that declares `platform` and holds the path item `pathName` and the header items `headers`. */
function platformSpec(pathName: string, headers: string[]): string {
  const header = headers.map((name) => `    ${name}:\n      required: false\n      schema: { type: string }\n`).join("");
  return `endpoint: sample.check\nmethod: POST\npath: /sample/{${pathName}}\nplatform: aws-lambda\ninput:\n  path:\n    ${pathName}:\n      required: true\n      schema: { type: string }\n  header:\n${header}${OUTPUT}`;
}

const QUERY = "  query:\n    a:\n      required: true\n      schema: { type: boolean }\n";
const BODY = "  body:\n    a:\n      required: true\n      schema: { type: boolean }\n";

/** A spec that declares the platform azure-functions, the method `method` and the input lines `items`. */
function azureSpec(method: string, items: string): string {
  return `endpoint: sample.check\nmethod: ${method}\npath: /sample\nplatform: azure-functions\ninput:\n${items}${OUTPUT}`;
}

describe("parseSpec language and platform", () => {
  it.each([
    { name: "language typescript", text: `${BASIC}language: typescript\n`, read: (s: Spec) => s.language, expected: "typescript" },
    { name: "language python", text: `${BASIC}language: python\n`, read: (s: Spec) => s.language, expected: "python" },
    { name: "language java", text: `${BASIC}language: java\n`, read: (s: Spec) => s.language, expected: "java" },
    { name: "platform aws-lambda", text: `${BASIC}platform: aws-lambda\n`, read: (s: Spec) => s.platform, expected: "aws-lambda" },
    { name: "platform azure-functions", text: `${BASIC}platform: azure-functions\n`, read: (s: Spec) => s.platform, expected: "azure-functions" },
  ])("returns $name", ({ text, read, expected }) => {
    expect(read(load.parseSpec(text))).toBe(expected);
  });

  it.each([
    { name: "language", key: "language" },
    { name: "platform", key: "platform" },
  ])("leaves the $name key out of a spec without it", ({ key }) => {
    expect(Object.hasOwn(load.parseSpec(BASIC), key)).toBe(false);
  });

  it.each([
    { name: "a language outside the list", text: `${BASIC}language: ruby\n`, error: formatError("language") },
    { name: "a language in upper case", text: `${BASIC}language: Python\n`, error: formatError("language") },
    { name: "a null language", text: `${BASIC}language: null\n`, error: formatError("language") },
    { name: "a number as language", text: `${BASIC}language: 1\n`, error: formatError("language") },
    { name: "a platform outside the list", text: `${BASIC}platform: gcp\n`, error: formatError("platform") },
    { name: "a null platform", text: `${BASIC}platform: null\n`, error: formatError("platform") },
    { name: "a list as platform", text: `${BASIC}platform: [aws-lambda]\n`, error: formatError("platform") },
    { name: "a path item with a hyphen under a platform", text: platformSpec("a-b", ["X-Id"]), error: formatError("input.path.a-b") },
    { name: "a header name with an at sign under a platform", text: platformSpec("a", ["X@Y"]), error: formatError("input.header.X@Y") },
    { name: "two header names that differ in case under a platform", text: platformSpec("a", ["X-Id", "x-id"]), error: formatError("input.header.x-id") },
    { name: "the method TRACE under azure-functions", text: azureSpec("TRACE", QUERY), error: formatError("method") },
    { name: "a body of a GET endpoint under azure-functions", text: azureSpec("GET", BODY), error: formatError("input.body") },
    { name: "a body of a HEAD endpoint under azure-functions", text: azureSpec("HEAD", BODY), error: formatError("input.body") },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });

  it.each([
    { name: "the line of a header name that a handler cannot use", text: platformSpec("a", ["X-Id", "x-id"]), error: expect.objectContaining({ errors: [expect.objectContaining({ location: "input.header.x-id", line: 14 })] }) },
    { name: "the line of the method TRACE under azure-functions", text: azureSpec("TRACE", QUERY), error: expect.objectContaining({ errors: [expect.objectContaining({ location: "method", line: 2 })] }) },
    { name: "the line of a language outside the list", text: `${BASIC}language: ruby\n`, error: expect.objectContaining({ errors: [expect.objectContaining({ location: "language", line: 13 })] }) },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });

  it.each([
    { name: "a path item with a hyphen without a platform", text: platformSpec("a-b", ["X-Id"]).replace("platform: aws-lambda\n", "") },
    { name: "a header name with an at sign without a platform", text: platformSpec("a", ["X@Y"]).replace("platform: aws-lambda\n", "") },
    { name: "the method TRACE under aws-lambda", text: azureSpec("TRACE", QUERY).replace("azure-functions", "aws-lambda") },
    { name: "a body of a GET endpoint under aws-lambda", text: azureSpec("GET", BODY).replace("azure-functions", "aws-lambda") },
    { name: "the method TRACE without a platform", text: azureSpec("TRACE", QUERY).replace("platform: azure-functions\n", "") },
  ])("returns the spec for $name", ({ text }) => {
    expect(load.parseSpec(text).endpoint).toBe("sample.check");
  });
});
