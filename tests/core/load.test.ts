import { describe, expect, it } from "vitest";
import * as load from "../../src/core/load.js";
import { type ArraySchema, bodyForm, hasReplies, headerTypeOf, type ObjectSchema, type Spec } from "../../src/core/schema.js";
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
    { name: "an unknown schema keyword", text: schemaOf("{ type: array, items: { type: string }, aaa: true }"), error: formatError("input.body.target.schema.aaa") },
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
    { name: "an enum member shorter than minLength", text: schemaOf("{ type: string, minLength: 2, enum: [a] }"), error: formatError("input.body.target.schema.enum[0]") },
    { name: "a pattern without examples", text: schemaOf('{ type: string, pattern: "^a$" }'), error: formatError("input.body.target.examples") },
    { name: "a property pattern without examples", text: schemaOf('{ type: object, properties: { code: { type: string, pattern: "^a$" } } }'), error: formatError("input.body.target.schema.properties.code.examples") },
    { name: "a valid example that the pattern rejects", text: schemaOf('{ type: string, pattern: "^a$" }', "  examples: { valid: b, invalid: c }"), error: formatError("input.body.target.examples.valid") },
    { name: "an invalid example that the pattern matches", text: schemaOf('{ type: string, pattern: "^a$" }', "  examples: { valid: a, invalid: a }"), error: formatError("input.body.target.examples.invalid") },
    { name: "a pattern outside the syntax table", text: schemaOf('{ type: string, pattern: "^\\\\d+$" }', "  examples: { valid: \"1\", invalid: a }"), error: formatError("input.body.target.schema.pattern") },
    { name: "a format that is no string", text: schemaOf("{ type: string, format: 1 }"), error: formatError("input.body.target.schema.format") },
    { name: "an array without items", text: schemaOf("{ type: array }"), error: formatError("input.body.target.schema") },
    { name: "a required name that is no property", text: schemaOf("{ type: object, properties: { a: { type: string } }, required: [b] }"), error: formatError("input.body.target.schema.required[0]") },
    { name: "an item name with a dot", text: specWith("a.b:\n  required: true\n  schema: { type: boolean }"), error: formatError("input.body.a.b") },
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

const QUERY_ITEM = (lines: string) => `endpoint: sample.check\nmethod: GET\npath: /sample\ninput:\n  query:\n    a:\n      required: true\n${lines}${OUTPUT}`;

describe("parseSpec annotation keys", () => {
  it.each([
    { name: "a description", schema: "{ type: string, description: aaa }", expected: { description: "aaa" } },
    { name: "a default of an integer", schema: "{ type: integer, minimum: 1, default: 1 }", expected: { default: 1 } },
    { name: "a default of an object", schema: "{ type: object, properties: { b: { type: integer } }, default: { b: 1 } }", expected: { default: { b: 1 } } },
    { name: "an example of an array", schema: "{ type: array, items: { type: string }, example: [aaa] }", expected: { example: ["aaa"] } },
    { name: "deprecated true", schema: "{ type: boolean, deprecated: true }", expected: { deprecated: true } },
    { name: "deprecated false", schema: "{ type: boolean, deprecated: false }", expected: { deprecated: false } },
    { name: "readOnly true", schema: "{ type: number, readOnly: true }", expected: { readOnly: true } },
    { name: "writeOnly true", schema: "{ type: string, writeOnly: true }", expected: { writeOnly: true } },
    { name: "readOnly true beside writeOnly false", schema: "{ type: string, readOnly: true, writeOnly: false }", expected: { readOnly: true, writeOnly: false } },
  ])("keeps $name of a schema", ({ schema, expected }) => {
    expect(load.parseSpec(schemaOf(schema)).items[0]?.schema).toMatchObject(expected);
  });

  it.each([
    { name: "description", text: specWith("a:\n  required: true\n  description: aaa\n  schema: { type: boolean }"), expected: { description: "aaa" } },
    { name: "deprecated", text: specWith("a:\n  required: true\n  deprecated: true\n  schema: { type: boolean }"), expected: { deprecated: true } },
    {
      name: "description beside the description of the schema under query",
      text: QUERY_ITEM("      description: aaa\n      schema: { type: boolean, description: bbb }\n"),
      expected: { description: "aaa", schema: { description: "bbb" } },
    },
  ])("keeps $name of an item", ({ text, expected }) => {
    expect(load.parseSpec(text).items[0]).toMatchObject(expected);
  });

  it.each([
    { name: "a schema", read: (s: Spec) => s.items[0]?.schema as object, keys: ["type"] },
    { name: "an item", read: (s: Spec) => s.items[0] as object, keys: ["name", "location", "required", "schema"] },
  ])("sets no annotation key for $name without one", ({ read, keys }) => {
    expect(Object.keys(read(load.parseSpec(schemaOf("{ type: boolean }"))))).toEqual(keys);
  });

  it.each([
    { name: "a number as description", text: schemaOf("{ type: string, description: 1 }"), error: formatError("input.body.target.schema.description") },
    { name: "an empty description", text: schemaOf('{ type: string, description: "" }'), error: formatError("input.body.target.schema.description") },
    { name: "a number as deprecated", text: schemaOf("{ type: string, deprecated: 1 }"), error: formatError("input.body.target.schema.deprecated") },
    { name: "a string as readOnly", text: schemaOf('{ type: string, readOnly: "true" }'), error: formatError("input.body.target.schema.readOnly") },
    { name: "a null writeOnly", text: schemaOf("{ type: string, writeOnly: }"), error: formatError("input.body.target.schema.writeOnly") },
    { name: "readOnly and writeOnly that are both true", text: schemaOf("{ type: string, readOnly: true, writeOnly: true }"), error: formatError("input.body.target.schema.writeOnly") },
    { name: "a default below minimum", text: schemaOf("{ type: integer, minimum: 1, default: 0 }"), error: formatError("input.body.target.schema.default") },
    { name: "a default of another type", text: schemaOf('{ type: integer, default: "1" }'), error: formatError("input.body.target.schema.default") },
    { name: "a null default", text: schemaOf("{ type: string, default: }"), error: formatError("input.body.target.schema.default") },
    { name: "an example longer than maxLength", text: schemaOf("{ type: string, maxLength: 1, example: aa }"), error: formatError("input.body.target.schema.example") },
    {
      name: "an example of an object without a required property",
      text: schemaOf("{ type: object, properties: { b: { type: integer } }, required: [b], example: {} }"),
      error: formatError("input.body.target.schema.example"),
    },
    {
      name: "a default of a property that the property rejects",
      text: schemaOf("{ type: object, properties: { b: { type: boolean, default: 1 } } }"),
      error: formatError("input.body.target.schema.properties.b.default"),
    },
    {
      name: "an empty description of an output schema",
      text: BASIC.replace("accepted: { status: 200, schema: { type: object } }", 'accepted: { status: 200, schema: { type: object, description: "" } }'),
      error: formatError("output.accepted.schema.description"),
    },
    { name: "a number as description of an item", text: specWith("a:\n  required: true\n  description: 1\n  schema: { type: boolean }"), error: formatError("input.body.a.description") },
    { name: "an empty description of an item", text: specWith('a:\n  required: true\n  description: ""\n  schema: { type: boolean }'), error: formatError("input.body.a.description") },
    { name: "a string as deprecated of an item", text: specWith("a:\n  required: true\n  deprecated: yes\n  schema: { type: boolean }"), error: formatError("input.body.a.deprecated") },
    {
      name: "description on a body item and on its schema",
      text: specWith("a:\n  required: true\n  description: aaa\n  schema: { type: boolean, description: bbb }"),
      error: formatError("input.body.a.description"),
    },
    {
      name: "deprecated on a body item and on its schema",
      text: specWith("a:\n  required: true\n  deprecated: true\n  schema: { type: boolean, deprecated: true }"),
      error: formatError("input.body.a.deprecated"),
    },
    { name: "readOnly on an item", text: specWith("a:\n  required: true\n  readOnly: true\n  schema: { type: boolean }"), error: formatError("input.body.a.readOnly") },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec nullable", () => {
  it.each([
    { name: "true for nullable true", schema: "{ type: string, nullable: true }", expected: true },
    { name: "undefined for nullable false", schema: "{ type: string, nullable: false }", expected: undefined },
    { name: "undefined for a schema without the key", schema: "{ type: string }", expected: undefined },
    { name: "true for a nullable array", schema: "{ type: array, items: { type: string }, nullable: true }", expected: true },
    { name: "true for a nullable object", schema: "{ type: object, nullable: true }", expected: true },
  ])("returns $name", ({ schema, expected }) => {
    expect(load.parseSpec(schemaOf(schema)).items[0]?.schema.nullable).toBe(expected);
  });

  it.each([
    { name: "a null default of a nullable schema", schema: "{ type: integer, nullable: true, default: }", expected: { default: null } },
    { name: "a null example of a nullable schema", schema: "{ type: string, nullable: true, example: null }", expected: { example: null } },
    { name: "a nullable element", schema: "{ type: array, items: { type: boolean, nullable: true } }", expected: { items: { nullable: true } } },
  ])("keeps $name", ({ schema, expected }) => {
    expect(load.parseSpec(schemaOf(schema)).items[0]?.schema).toMatchObject(expected);
  });

  it.each([
    { name: "a nullable item in when", text: ruleWith("id: r\nwhen: { coupon: a }\nforbid: [tags]").replace("schema: { type: string }", "schema: { type: string, nullable: true }") },
  ])("returns the spec for $name", ({ text }) => {
    expect(load.parseSpec(text).rules).toHaveLength(1);
  });

  const nullableCoupon = (rule: string) => ruleWith(rule).replace("schema: { type: string }", "schema: { type: string, nullable: true }");

  it.each([
    { name: "a number as nullable", text: schemaOf("{ type: string, nullable: 1 }"), error: formatError("input.body.target.schema.nullable") },
    { name: "a string as nullable", text: schemaOf('{ type: string, nullable: "true" }'), error: formatError("input.body.target.schema.nullable") },
    { name: "an enum with a null member", text: schemaOf("{ type: string, enum: [a, null] }"), error: formatError("input.body.target.schema.enum") },
    { name: "a nullable item in require", text: nullableCoupon("id: r\nwhen: { plan: free }\nrequire: [coupon]"), error: formatError("rules[0].require[0]") },
    { name: "a nullable item in forbid", text: nullableCoupon("id: r\nwhen: { plan: free }\nforbid: [coupon]"), error: formatError("rules[0].forbid[0]") },
    { name: "null in when of a nullable item", text: nullableCoupon("id: r\nwhen: { coupon: null }\nforbid: [tags]"), error: formatError("rules[0].when.coupon") },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec additionalProperties", () => {
  it.each([
    { name: "false for additionalProperties false", schema: "{ type: object, additionalProperties: false }", expected: false },
    { name: "undefined for additionalProperties true", schema: "{ type: object, additionalProperties: true }", expected: undefined },
    { name: "undefined for an object without the key", schema: "{ type: object }", expected: undefined },
  ])("returns $name", ({ schema, expected }) => {
    expect((load.parseSpec(schemaOf(schema)).items[0]?.schema as ObjectSchema).additionalProperties).toBe(expected);
  });

  it.each([
    { name: "a number as additionalProperties", text: schemaOf("{ type: object, additionalProperties: 0 }"), error: formatError("input.body.target.schema.additionalProperties") },
    { name: "a null additionalProperties", text: schemaOf("{ type: object, additionalProperties: }"), error: formatError("input.body.target.schema.additionalProperties") },
    { name: "additionalProperties on an array", text: schemaOf("{ type: array, items: { type: string }, additionalProperties: false }"), error: formatError("input.body.target.schema.additionalProperties") },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec several constraints on one string", () => {
  it.each([
    { name: "a length beside an enum", schema: "{ type: string, minLength: 1, maxLength: 2, enum: [a, bb] }", more: "", expected: { minLength: 1, maxLength: 2, enum: ["a", "bb"] } },
    {
      name: "a length beside a pattern",
      schema: '{ type: string, minLength: 2, maxLength: 3, pattern: "^a+$" }',
      more: "  examples: { valid: aa, invalid: b }",
      expected: { minLength: 2, maxLength: 3, pattern: "^a+$", examples: { valid: "aa", invalid: "b" } },
    },
    { name: "a length beside a format", schema: "{ type: string, maxLength: 10, format: date }", more: "", expected: { maxLength: 10, format: "date" } },
    {
      name: "a pattern beside a format",
      schema: '{ type: string, pattern: "^2", format: date }',
      more: "  examples: { valid: 2000-01-01, invalid: 1999-01-01 }",
      expected: { pattern: "^2", format: "date" },
    },
    { name: "an enum beside a format", schema: "{ type: string, enum: [2000-01-01], format: date }", more: "", expected: { enum: ["2000-01-01"], format: "date" } },
  ])("keeps $name", ({ schema, more, expected }) => {
    expect(load.parseSpec(schemaOf(schema, more)).items[0]?.schema).toMatchObject(expected);
  });

  it.each([
    { name: "an enum member longer than maxLength", text: schemaOf("{ type: string, maxLength: 1, enum: [a, bb] }"), error: formatError("input.body.target.schema.enum[1]") },
    {
      name: "an enum member that the pattern rejects",
      text: schemaOf('{ type: string, enum: [b], pattern: "^a$" }', "  examples: { valid: a, invalid: b }"),
      error: formatError("input.body.target.schema.enum[0]"),
    },
    { name: "an enum member outside the format", text: schemaOf("{ type: string, enum: [a], format: date }"), error: formatError("input.body.target.schema.enum[0]") },
    {
      name: "a valid example shorter than minLength",
      text: schemaOf('{ type: string, minLength: 2, pattern: "^a+$" }', "  examples: { valid: a, invalid: b }"),
      error: formatError("input.body.target.examples.valid"),
    },
    {
      name: "a valid example outside the format",
      text: schemaOf('{ type: string, pattern: "^a$", format: date }', "  examples: { valid: a, invalid: b }"),
      error: formatError("input.body.target.examples.valid"),
    },
    { name: "a date shorter than its 10 characters", text: schemaOf("{ type: string, maxLength: 9, format: date }"), error: formatError("input.body.target.schema") },
    { name: "a uuid longer than its 36 characters", text: schemaOf("{ type: string, minLength: 37, format: uuid }"), error: formatError("input.body.target.schema") },
    { name: "a date-time longer than 35 characters", text: schemaOf("{ type: string, minLength: 36, format: date-time }"), error: formatError("input.body.target.schema") },
    { name: "a date-time of 21 characters", text: schemaOf("{ type: string, minLength: 21, maxLength: 21, format: date-time }"), error: formatError("input.body.target.schema") },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });

  it.each([
    { name: "an output schema whose format and length leave no string", schema: "{ type: string, maxLength: 9, format: date }" },
  ])("returns the spec for $name", ({ schema }) => {
    expect(load.parseSpec(BASIC.replace("accepted: { status: 200, schema: { type: object } }", `accepted: { status: 200, schema: ${schema} }`)).endpoint).toBe("sample.check");
  });
});

describe("parseSpec format without a validator", () => {
  it.each([
    { name: "email as a note of a string", schema: "{ type: string, format: email }", expected: { formatHint: "email" } },
    { name: "int64 as a note of an integer", schema: "{ type: integer, format: int64 }", expected: { formatHint: "int64" } },
    { name: "double as a note of a number", schema: "{ type: number, format: double, minimum: 0 }", expected: { formatHint: "double", minimum: 0 } },
    { name: "a note beside a length", schema: "{ type: string, format: uri, maxLength: 5 }", expected: { formatHint: "uri", maxLength: 5 } },
  ])("keeps $name", ({ schema, expected }) => {
    expect(load.parseSpec(schemaOf(schema)).items[0]?.schema).toMatchObject(expected);
  });

  it.each([
    { name: "a validated format", schema: "{ type: string, format: date }", key: "formatHint" },
    { name: "a format without a validator", schema: "{ type: string, format: email }", key: "format" },
  ])("leaves the other key out for $name", ({ schema, key }) => {
    expect(key in (load.parseSpec(schemaOf(schema)).items[0]?.schema as object)).toBe(false);
  });

  it.each([
    { name: "an empty format", text: schemaOf('{ type: string, format: "" }'), error: formatError("input.body.target.schema.format") },
    { name: "a number as format of an integer", text: schemaOf("{ type: integer, format: 64 }"), error: formatError("input.body.target.schema.format") },
    { name: "a format on a boolean", text: schemaOf("{ type: boolean, format: flag }"), error: formatError("input.body.target.schema.format") },
    { name: "a format on an array", text: schemaOf("{ type: array, items: { type: string }, format: csv }"), error: formatError("input.body.target.schema.format") },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec enum of numbers", () => {
  it.each([
    { name: "the members of an integer", schema: "{ type: integer, enum: [1, 2, 5] }", expected: { enum: [1, 2, 5] } },
    { name: "the members of a number", schema: "{ type: number, enum: [0.5, 1], minimum: 0 }", expected: { enum: [0.5, 1], minimum: 0 } },
  ])("keeps $name", ({ schema, expected }) => {
    expect(load.parseSpec(schemaOf(schema)).items[0]?.schema).toMatchObject(expected);
  });

  it.each([
    { name: "an empty enum of an integer", text: schemaOf("{ type: integer, enum: [] }"), error: formatError("input.body.target.schema.enum") },
    { name: "a string member of an integer", text: schemaOf('{ type: integer, enum: [1, "2"] }'), error: formatError("input.body.target.schema.enum") },
    { name: "a null member of a number", text: schemaOf("{ type: number, enum: [1, null] }"), error: formatError("input.body.target.schema.enum") },
    { name: "two members of one value", text: schemaOf("{ type: number, enum: [1, 1.0] }"), error: formatError("input.body.target.schema.enum") },
    { name: "a member with a fraction in an integer", text: schemaOf("{ type: integer, enum: [1, 1.5] }"), error: formatError("input.body.target.schema.enum[1]") },
    { name: "a member below minimum", text: schemaOf("{ type: integer, minimum: 1, enum: [0, 1] }"), error: formatError("input.body.target.schema.enum[0]") },
    { name: "a member that is no multiple of multipleOf", text: schemaOf("{ type: number, multipleOf: 0.5, enum: [0.25] }"), error: formatError("input.body.target.schema.enum[0]") },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec type any", () => {
  it.each([
    { name: "the type alone", schema: "{ type: any }", expected: { type: "any" } },
    { name: "the keys for the documents", schema: "{ type: any, title: aaa, description: bbb, example: [1], default: }", expected: { type: "any", title: "aaa", description: "bbb", example: [1], default: null } },
  ])("keeps $name", ({ schema, expected }) => {
    expect(load.parseSpec(schemaOf(schema)).items[0]?.schema).toEqual(expected);
  });

  it.each([
    { name: "nullable on the type any", text: schemaOf("{ type: any, nullable: true }"), error: formatError("input.body.target.schema.nullable") },
    { name: "minLength on the type any", text: schemaOf("{ type: any, minLength: 1 }"), error: formatError("input.body.target.schema.minLength") },
    { name: "examples beside an item of the type any", text: schemaOf("{ type: any }", "  examples: { valid: a, invalid: b }"), error: formatError("input.body.target.examples") },
    {
      name: "an item of the type any in when",
      text: ruleWith("id: r\nwhen: { coupon: a }\nforbid: [tags]").replace("schema: { type: string }", "schema: { type: any }"),
      error: formatError("rules[0].when.coupon"),
    },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec uniqueItems", () => {
  it.each([
    { name: "true for an array of strings", schema: "{ type: array, items: { type: string }, uniqueItems: true }", expected: true },
    { name: "true for an array of nullable numbers", schema: "{ type: array, items: { type: number, nullable: true }, uniqueItems: true }", expected: true },
    { name: "undefined for uniqueItems false", schema: "{ type: array, items: { type: string }, uniqueItems: false }", expected: undefined },
    { name: "true for two booleans at least", schema: "{ type: array, items: { type: boolean }, uniqueItems: true, minItems: 2 }", expected: true },
  ])("returns $name", ({ schema, expected }) => {
    expect((load.parseSpec(schemaOf(schema)).items[0]?.schema as ArraySchema).uniqueItems).toBe(expected);
  });

  it.each([
    { name: "a number as uniqueItems", text: schemaOf("{ type: array, items: { type: string }, uniqueItems: 1 }"), error: formatError("input.body.target.schema.uniqueItems") },
    { name: "uniqueItems on an array of objects", text: schemaOf("{ type: array, items: { type: object }, uniqueItems: true }"), error: formatError("input.body.target.schema.uniqueItems") },
    { name: "uniqueItems on an array of arrays", text: schemaOf("{ type: array, items: { type: array, items: { type: string } }, uniqueItems: true }"), error: formatError("input.body.target.schema.uniqueItems") },
    { name: "uniqueItems on an array of any type", text: schemaOf("{ type: array, items: { type: any }, uniqueItems: true }"), error: formatError("input.body.target.schema.uniqueItems") },
    { name: "three distinct booleans at least", text: schemaOf("{ type: array, items: { type: boolean }, uniqueItems: true, minItems: 3 }"), error: formatError("input.body.target.schema") },
    { name: "more distinct members at least than the enum holds", text: schemaOf("{ type: array, items: { type: string, enum: [a, b] }, uniqueItems: true, minItems: 3 }"), error: formatError("input.body.target.schema") },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec additionalProperties with a schema", () => {
  it.each([
    { name: "the schema of the other properties", schema: "{ type: object, additionalProperties: { type: string, maxLength: 5 } }", expected: { type: "string", maxLength: 5 } },
    {
      name: "a schema beside declared properties",
      schema: "{ type: object, properties: { a: { type: boolean } }, required: [a], additionalProperties: { type: integer, nullable: true } }",
      expected: { type: "integer", nullable: true },
    },
    { name: "a nested map", schema: "{ type: object, additionalProperties: { type: object, additionalProperties: { type: boolean } } }", expected: { type: "object", additionalProperties: { type: "boolean" } } },
  ])("keeps $name", ({ schema, expected }) => {
    expect((load.parseSpec(schemaOf(schema)).items[0]?.schema as ObjectSchema).additionalProperties).toMatchObject(expected);
  });

  it.each([
    { name: "a string as additionalProperties", text: schemaOf("{ type: object, additionalProperties: string }"), error: formatError("input.body.target.schema.additionalProperties") },
    { name: "a list as additionalProperties", text: schemaOf("{ type: object, additionalProperties: [] }"), error: formatError("input.body.target.schema.additionalProperties") },
    { name: "an unknown type in the schema of the other properties", text: schemaOf("{ type: object, additionalProperties: { type: text } }"), error: formatError("input.body.target.schema.additionalProperties.type") },
    {
      name: "a pattern without examples in the schema of the other properties",
      text: schemaOf('{ type: object, additionalProperties: { type: string, pattern: "^a$" } }'),
      error: formatError("input.body.target.schema.additionalProperties.examples"),
    },
    {
      name: "a bound above the other in the schema of the other properties",
      text: schemaOf("{ type: object, additionalProperties: { type: integer, minimum: 2, maximum: 1 } }"),
      error: formatError("input.body.target.schema.additionalProperties"),
    },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec with other responses of output", () => {
  const other = (lines: string): string => `${BASIC}${lines}\n`;
  const text = (name: string, status: number): string => `  ${name}: { status: ${status}, schema: { type: string } }`;

  it.each([
    {
      name: "the other responses in file order",
      given: other(`${text("not_found", 404)}\n  conflict_2: { status: 409, schema: { type: boolean } }`),
      expected: [
        { name: "not_found", status: 404, schema: { type: "string" } },
        { name: "conflict_2", status: 409, schema: { type: "boolean" } },
      ],
    },
    { name: "no other response for accepted and rejected alone", given: BASIC, expected: [] },
  ])("returns $name", ({ given, expected }) => {
    expect(load.parseSpec(given).output.others).toEqual(expected);
  });

  it.each([
    { name: "a response name with an upper-case letter", lines: text("notFound", 404), error: formatError("output.notFound") },
    { name: "a response name that starts with a digit", lines: text("4xx", 404), error: formatError("output.4xx") },
    { name: "a response name that differs from accepted by an underscore", lines: text("accept_ed", 404), error: formatError("output.accept_ed") },
    { name: "two response names that differ by an underscore", lines: `${text("not_found", 404)}\n${text("notfound", 410)}`, error: formatError("output.notfound") },
    { name: "the status of accepted on another response", lines: text("again", 200), error: formatError("output.again.status") },
    { name: "the status of rejected on another response", lines: text("again", 422), error: formatError("output.again.status") },
    { name: "one status on two other responses", lines: `${text("first", 404)}\n${text("second", 404)}`, error: formatError("output.second.status") },
    { name: "another response without a status", lines: "  first: { schema: { type: string } }", error: formatError("output.first") },
  ])("raises $name", ({ lines, error }) => {
    expect(() => load.parseSpec(other(lines))).toThrow(error);
  });
});

describe("parseSpec with the keys of a response", () => {
  const other = (lines: string): string => `${BASIC}${lines}\n`;
  const count = "X-Count: { required: true, schema: { type: integer } }";

  it.each([
    { name: "a response without a body", lines: "  gone: { status: 410 }", expected: [{ name: "gone", status: 410 }] },
    {
      name: "the headers of a response in file order",
      lines: `  made: { status: 201, headers: { ${count}, X-Trace: { required: false, schema: { type: string } } } }`,
      expected: [
        {
          name: "made",
          status: 201,
          headers: [
            { name: "X-Count", required: true, schema: { type: "integer" } },
            { name: "X-Trace", required: false, schema: { type: "string" } },
          ],
        },
      ],
    },
    { name: "no headers for an empty map of headers", lines: "  made: { status: 201, headers: {} }", expected: [{ name: "made", status: 201 }] },
    {
      name: "a content type that ends in +json",
      lines: "  failed: { status: 500, contentType: application/problem+json, schema: { type: string } }",
      expected: [{ name: "failed", status: 500, contentType: "application/problem+json", schema: { type: "string" } }],
    },
    {
      name: "the content type application/json",
      lines: "  failed: { status: 500, contentType: application/json, schema: { type: string } }",
      expected: [{ name: "failed", status: 500, contentType: "application/json", schema: { type: "string" } }],
    },
    {
      name: "the status default",
      lines: "  failure: { status: default, schema: { type: string } }",
      expected: [{ name: "failure", status: "default", schema: { type: "string" } }],
    },
  ])("returns $name", ({ lines, expected }) => {
    expect(load.parseSpec(other(lines)).output.others).toStrictEqual(expected);
  });

  it.each([
    { name: "accepted without a body", from: "accepted: { status: 200, schema: { type: object } }", to: "accepted: { status: 204 }", read: (spec: Spec) => spec.output.accepted, expected: { status: 204 } },
    {
      name: "rejected with a header",
      from: "rejected: { status: 422, schema: { type: object } }",
      to: `rejected: { status: 422, headers: { ${count} } }`,
      read: (spec: Spec) => spec.output.rejected,
      expected: { status: 422, headers: [{ name: "X-Count", required: true, schema: { type: "integer" } }] },
    },
  ])("returns $name", ({ from, to, read, expected }) => {
    expect(read(load.parseSpec(BASIC.replace(from, to)))).toStrictEqual(expected);
  });

  it.each([
    { name: "a header name with a space", lines: '  made: { status: 201, headers: { "X Count": { required: true, schema: { type: integer } } } }', error: formatError("output.made.headers.X Count") },
    { name: "the header content-type", lines: "  made: { status: 201, headers: { Content-Type: { required: true, schema: { type: string } } } }", error: formatError("output.made.headers.Content-Type") },
    {
      name: "two header names that differ by case",
      lines: `  made: { status: 201, headers: { ${count}, x-count: { required: true, schema: { type: integer } } } }`,
      error: formatError("output.made.headers.x-count"),
    },
    { name: "a header of the type array", lines: "  made: { status: 201, headers: { X-Tags: { required: true, schema: { type: array, items: { type: string } } } } }", error: formatError("output.made.headers.X-Tags.schema.type") },
    { name: "a header without required", lines: "  made: { status: 201, headers: { X-Count: { schema: { type: integer } } } }", error: formatError("output.made.headers.X-Count.required") },
    { name: "a header without a schema", lines: "  made: { status: 201, headers: { X-Count: { required: true } } }", error: formatError("output.made.headers.X-Count") },
    { name: "a content type outside JSON", lines: "  failed: { status: 500, contentType: text/html, schema: { type: string } }", error: formatError("output.failed.contentType") },
    { name: "a content type for a response without a body", lines: "  failed: { status: 500, contentType: application/json }", error: formatError("output.failed.contentType") },
    { name: "the status default on two responses", lines: "  first: { status: default }\n  second: { status: default }", error: formatError("output.second.status") },
    { name: "a status range", lines: "  first: { status: 4XX }", error: formatError("output.first.status") },
    { name: "a status below 100 on another response", lines: "  first: { status: 99 }", error: formatError("output.first.status") },
    { name: "a status above 599 on another response", lines: "  first: { status: 600 }", error: formatError("output.first.status") },
    { name: "a key outside the format in a response", lines: "  first: { status: 404, extra: 1 }", error: formatError("output.first.extra") },
  ])("raises $name", ({ lines, error }) => {
    expect(() => load.parseSpec(other(lines))).toThrow(error);
  });

  it("raises the status default on accepted", () => {
    expect(() => load.parseSpec(BASIC.replace("status: 200", "status: default"))).toThrow(formatError("output.accepted.status"));
  });
});

describe("hasReplies", () => {
  const withRule = (response: string): string => ruleWith(`id: r\nwhen: { plan: free }\nforbid: [coupon]\nresponse: ${response}`);

  it.each([
    { name: "false for accepted and rejected with bodies", text: BASIC, expected: false },
    { name: "false for a content type alone", text: BASIC.replace("status: 422,", "status: 422, contentType: application/problem+json,"), expected: false },
    { name: "false for a rule response with a body", text: withRule("{ status: 409, schema: { type: object } }"), expected: false },
    { name: "true for another response", text: `${BASIC}  gone: { status: 410, schema: { type: string } }\n`, expected: true },
    { name: "true for accepted without a body", text: BASIC.replace("accepted: { status: 200, schema: { type: object } }", "accepted: { status: 204 }"), expected: true },
    { name: "true for a header on rejected", text: BASIC.replace("status: 422,", "status: 422, headers: { X-Count: { required: true, schema: { type: integer } } },"), expected: true },
    { name: "true for a rule response without a body", text: withRule("{ status: 409 }"), expected: true },
  ])("returns $name", ({ text, expected }) => {
    expect(hasReplies(load.parseSpec(text))).toBe(expected);
  });
});

describe("parseSpec with the words of the documents", () => {
  const top = (lines: string): string => `${BASIC}${lines}\n`;

  it.each([
    { name: "a summary", lines: "summary: aaa", read: (spec: Spec) => spec.summary, expected: "aaa" },
    { name: "a summary of one character", lines: "summary: a", read: (spec: Spec) => spec.summary, expected: "a" },
    { name: "a description", lines: "description: bbb", read: (spec: Spec) => spec.description, expected: "bbb" },
    { name: "the tags in file order", lines: "tags: [ccc, aaa]", read: (spec: Spec) => spec.tags, expected: ["ccc", "aaa"] },
    { name: "one tag", lines: "tags: [ccc]", read: (spec: Spec) => spec.tags, expected: ["ccc"] },
    { name: "deprecated true", lines: "deprecated: true", read: (spec: Spec) => spec.deprecated, expected: true },
    { name: "deprecated false", lines: "deprecated: false", read: (spec: Spec) => spec.deprecated, expected: false },
    { name: "no summary for a spec without the key", lines: "deprecated: true", read: (spec: Spec) => spec.summary, expected: undefined },
    { name: "the description of another response", lines: "  gone: { status: 410, description: ddd }", read: (spec: Spec) => spec.output.others, expected: [{ name: "gone", status: 410, description: "ddd" }] },
  ])("returns $name", ({ lines, read, expected }) => {
    expect(read(load.parseSpec(top(lines)))).toStrictEqual(expected);
  });

  it.each([
    {
      name: "the description of accepted",
      text: BASIC.replace("accepted: { status: 200,", "accepted: { status: 200, description: eee,"),
      read: (spec: Spec) => spec.output.accepted.description,
      expected: "eee",
    },
    {
      name: "the description of the response of a rule",
      text: ruleWith("id: r\nwhen: { plan: free }\nforbid: [coupon]\nresponse: { status: 409, description: fff, schema: { type: object } }"),
      read: (spec: Spec) => spec.rules[0]?.response?.description,
      expected: "fff",
    },
  ])("returns $name", ({ text, read, expected }) => {
    expect(read(load.parseSpec(text))).toBe(expected);
  });

  it.each([
    { name: "an empty summary", lines: 'summary: ""', error: formatError("summary") },
    { name: "a number as the summary", lines: "summary: 5", error: formatError("summary") },
    { name: "an empty description", lines: 'description: ""', error: formatError("description") },
    { name: "a list as the description", lines: "description: [aaa]", error: formatError("description") },
    { name: "a string as the tags", lines: "tags: aaa", error: formatError("tags") },
    { name: "an empty list of tags", lines: "tags: []", error: formatError("tags") },
    { name: "two equal tags", lines: "tags: [aaa, aaa]", error: formatError("tags") },
    { name: "an empty tag", lines: 'tags: [aaa, ""]', error: formatError("tags") },
    { name: "a number as a tag", lines: "tags: [aaa, 5]", error: formatError("tags") },
    { name: "a string as deprecated", lines: "deprecated: aaa", error: formatError("deprecated") },
    { name: "an empty description of a response", lines: '  gone: { status: 410, description: "" }', error: formatError("output.gone.description") },
    { name: "a number as the description of a response", lines: "  gone: { status: 410, description: 5 }", error: formatError("output.gone.description") },
  ])("raises $name", ({ lines, error }) => {
    expect(() => load.parseSpec(top(lines))).toThrow(error);
  });
});

describe("parseSpec security", () => {
  const secured = (schemes: string): string => `${BASIC}security: [${schemes}]\n`;
  const flowsOf = (flows: string, more = ""): string => secured(`{ id: o, type: oauth2, flows: { ${flows} }${more} }`);
  const scopes = "scopes: { read: aaa, write: bbb }";
  const offered = { read: "aaa", write: "bbb" };

  it.each([
    { name: "an API key in a header", schemes: "{ id: k, type: apiKey, in: header, name: X-Key }", expected: [{ id: "k", type: "apiKey", in: "header", name: "X-Key" }] },
    { name: "an API key in the query", schemes: "{ id: k, type: apiKey, in: query, name: key }", expected: [{ id: "k", type: "apiKey", in: "query", name: "key" }] },
    { name: "an API key in a cookie", schemes: "{ id: k, type: apiKey, in: cookie, name: key }", expected: [{ id: "k", type: "apiKey", in: "cookie", name: "key" }] },
    { name: "the HTTP scheme basic", schemes: "{ id: h, type: http, scheme: basic }", expected: [{ id: "h", type: "http", scheme: "basic" }] },
    { name: "the HTTP scheme bearer", schemes: "{ id: h, type: http, scheme: bearer }", expected: [{ id: "h", type: "http", scheme: "bearer" }] },
    { name: "a bearer format", schemes: "{ id: h, type: http, scheme: bearer, bearerFormat: JWT }", expected: [{ id: "h", type: "http", scheme: "bearer", bearerFormat: "JWT" }] },
    {
      name: "an OpenID Connect scheme with the scopes of the endpoint",
      schemes: '{ id: c, type: openIdConnect, openIdConnectUrl: "https://a.example/c", scopes: [read] }',
      expected: [{ id: "c", type: "openIdConnect", openIdConnectUrl: "https://a.example/c", scopes: ["read"] }],
    },
    {
      name: "no scopes for an OpenID Connect scheme without the key",
      schemes: '{ id: c, type: openIdConnect, openIdConnectUrl: "https://a.example/c" }',
      expected: [{ id: "c", type: "openIdConnect", openIdConnectUrl: "https://a.example/c", scopes: [] }],
    },
    {
      name: "two schemes in file order",
      schemes: "{ id: h.b-1_x, type: http, scheme: basic }, { id: k, type: apiKey, in: header, name: X-Key }",
      expected: [
        { id: "h.b-1_x", type: "http", scheme: "basic" },
        { id: "k", type: "apiKey", in: "header", name: "X-Key" },
      ],
    },
  ])("returns $name", ({ schemes, expected }) => {
    expect(load.parseSpec(secured(schemes)).security).toStrictEqual(expected);
  });

  it.each([
    { name: "the flow implicit", flows: `implicit: { authorizationUrl: "https://a.example/a", ${scopes} }`, expected: { implicit: { authorizationUrl: "https://a.example/a", scopes: offered } } },
    { name: "the flow password", flows: `password: { tokenUrl: "https://a.example/t", ${scopes} }`, expected: { password: { tokenUrl: "https://a.example/t", scopes: offered } } },
    { name: "the flow clientCredentials", flows: `clientCredentials: { tokenUrl: "https://a.example/t", ${scopes} }`, expected: { clientCredentials: { tokenUrl: "https://a.example/t", scopes: offered } } },
    {
      name: "the flow authorizationCode with a refresh URL",
      flows: `authorizationCode: { authorizationUrl: "https://a.example/a", tokenUrl: "https://a.example/t", refreshUrl: "https://a.example/r", ${scopes} }`,
      expected: { authorizationCode: { authorizationUrl: "https://a.example/a", tokenUrl: "https://a.example/t", refreshUrl: "https://a.example/r", scopes: offered } },
    },
    { name: "a flow that offers no scope", flows: 'password: { tokenUrl: "https://a.example/t", scopes: {} }', expected: { password: { tokenUrl: "https://a.example/t", scopes: {} } } },
  ])("returns $name of an OAuth 2.0 scheme", ({ flows, expected }) => {
    expect(load.parseSpec(flowsOf(flows)).security).toStrictEqual([{ id: "o", type: "oauth2", flows: expected, scopes: [] }]);
  });

  it.each([
    { name: "a scope that one flow offers", more: ", scopes: [write]", expected: ["write"] },
    { name: "two scopes in file order", more: ", scopes: [write, read]", expected: ["write", "read"] },
  ])("returns $name as the scopes of the endpoint", ({ more, expected }) => {
    const [scheme] = load.parseSpec(flowsOf(`password: { tokenUrl: "https://a.example/t", ${scopes} }`, more)).security ?? [];

    expect(scheme).toMatchObject({ scopes: expected });
  });

  it("returns no security for a spec without the key", () => {
    expect(load.parseSpec(BASIC).security).toBeUndefined();
  });

  it.each([
    { name: "a string as security", text: `${BASIC}security: aaa\n`, error: formatError("security") },
    { name: "an empty list of schemes", text: secured(""), error: formatError("security") },
    { name: "a string as a scheme", text: secured("aaa"), error: formatError("security[0]") },
    { name: "a scheme without an id", text: secured("{ type: http, scheme: basic }"), error: formatError("security[0].id") },
    { name: "an id with a space", text: secured('{ id: "a b", type: http, scheme: basic }'), error: formatError("security[0].id") },
    { name: "an empty id", text: secured('{ id: "", type: http, scheme: basic }'), error: formatError("security[0].id") },
    { name: "an id on two schemes", text: secured("{ id: h, type: http, scheme: basic }, { id: h, type: http, scheme: bearer }"), error: formatError("security[1].id") },
    { name: "a scheme without a type", text: secured("{ id: h, scheme: basic }"), error: formatError("security[0].type") },
    { name: "a type outside the list", text: secured("{ id: h, type: mutualTLS }"), error: formatError("security[0].type") },
    { name: "an API key in the body", text: secured("{ id: k, type: apiKey, in: body, name: key }"), error: formatError("security[0].in") },
    { name: "an API key without a place", text: secured("{ id: k, type: apiKey, name: key }"), error: formatError("security[0].in") },
    { name: "an API key without a name", text: secured("{ id: k, type: apiKey, in: header }"), error: formatError("security[0]") },
    { name: "an API key with an empty name", text: secured('{ id: k, type: apiKey, in: header, name: "" }'), error: formatError("security[0].name") },
    { name: "a key of another type on an API key", text: secured("{ id: k, type: apiKey, in: header, name: key, scheme: basic }"), error: formatError("security[0].scheme") },
    { name: "the HTTP scheme digest", text: secured("{ id: h, type: http, scheme: digest }"), error: formatError("security[0].scheme") },
    { name: "a bearer format with the scheme basic", text: secured("{ id: h, type: http, scheme: basic, bearerFormat: JWT }"), error: formatError("security[0].bearerFormat") },
    { name: "an empty bearer format", text: secured('{ id: h, type: http, scheme: bearer, bearerFormat: "" }'), error: formatError("security[0].bearerFormat") },
    { name: "scopes on an HTTP scheme", text: secured("{ id: h, type: http, scheme: bearer, scopes: [read] }"), error: formatError("security[0].scopes") },
    { name: "an OAuth 2.0 scheme without flows", text: secured("{ id: o, type: oauth2 }"), error: formatError("security[0]") },
    { name: "an empty map of flows", text: flowsOf(""), error: formatError("security[0].flows") },
    { name: "a flow outside the list", text: flowsOf(`device: { tokenUrl: "https://a.example/t", ${scopes} }`), error: formatError("security[0].flows.device") },
    { name: "the flow implicit without an authorization URL", text: flowsOf(`implicit: { ${scopes} }`), error: formatError("security[0].flows.implicit") },
    {
      name: "the flow authorizationCode without a token URL",
      text: flowsOf(`authorizationCode: { authorizationUrl: "https://a.example/a", ${scopes} }`),
      error: formatError("security[0].flows.authorizationCode"),
    },
    {
      name: "a token URL on the flow implicit",
      text: flowsOf(`implicit: { authorizationUrl: "https://a.example/a", tokenUrl: "https://a.example/t", ${scopes} }`),
      error: formatError("security[0].flows.implicit.tokenUrl"),
    },
    { name: "an empty refresh URL", text: flowsOf(`password: { tokenUrl: "https://a.example/t", refreshUrl: "", ${scopes} }`), error: formatError("security[0].flows.password.refreshUrl") },
    { name: "a flow without scopes", text: flowsOf('password: { tokenUrl: "https://a.example/t" }'), error: formatError("security[0].flows.password") },
    { name: "a list as the scopes of a flow", text: flowsOf('password: { tokenUrl: "https://a.example/t", scopes: [read] }'), error: formatError("security[0].flows.password.scopes") },
    { name: "a number as the description of a scope", text: flowsOf('password: { tokenUrl: "https://a.example/t", scopes: { read: 5 } }'), error: formatError("security[0].flows.password.scopes.read") },
    { name: "a scope that no flow offers", text: flowsOf(`password: { tokenUrl: "https://a.example/t", ${scopes} }`, ", scopes: [admin]"), error: formatError("security[0].scopes") },
    { name: "two equal scopes of the endpoint", text: flowsOf(`password: { tokenUrl: "https://a.example/t", ${scopes} }`, ", scopes: [read, read]"), error: formatError("security[0].scopes") },
    { name: "an OpenID Connect scheme without a URL", text: secured("{ id: c, type: openIdConnect }"), error: formatError("security[0]") },
    { name: "a string as the scopes of an OpenID Connect scheme", text: secured('{ id: c, type: openIdConnect, openIdConnectUrl: "https://a.example/c", scopes: read }'), error: formatError("security[0].scopes") },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec with names that hold separators", () => {
  const named = (name: string): string => schemaOf(`{ type: object, properties: { ${JSON.stringify(name)}: { type: string } } }`);
  const item = (name: string): string => specWith(`${JSON.stringify(name)}:\n  required: true\n  schema: { type: boolean }`);

  it.each([
    { name: "a property name with a dot", property: "a.b" },
    { name: "a property name with a colon", property: "a:b" },
    { name: "a property name with an opening bracket", property: "a[" },
    { name: "a property name with a closing bracket", property: "a]" },
    { name: "a property name of one separator", property: "." },
  ])("returns $name under input", ({ property }) => {
    const schema = load.parseSpec(named(property)).items[0]?.schema as ObjectSchema;

    expect(schema.properties.map((entry) => entry.name)).toEqual([property]);
  });

  it.each([
    { name: "an empty property name under input", text: named(""), error: formatError("input.body.target.schema.properties.") },
    { name: "an item name with a colon", text: item("a:b"), error: formatError("input.body.a:b") },
    { name: "an item name with an opening bracket", text: item("a["), error: formatError("input.body.a[") },
    { name: "an item name with a closing bracket", text: item("a]"), error: formatError("input.body.a]") },
    { name: "an empty item name", text: item(""), error: formatError("input.body.") },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec style of a query item", () => {
  const styled = (schema: string, style?: string, location = "query"): string =>
    `endpoint: sample.check\nmethod: POST\npath: /sample\ninput:\n  ${location}:\n    a:\n      required: false\n${style === undefined ? "" : `      style: ${style}\n`}      schema: ${schema}\n${OUTPUT}`;
  const array = (items: string): string => `{ type: array, items: ${items} }`;

  it.each([
    { name: "form for an array of strings", text: styled(array("{ type: string }"), "form"), expected: "form" },
    { name: "form for an array of integers", text: styled(array("{ type: integer }"), "form"), expected: "form" },
    { name: "form for an array of numbers", text: styled(array("{ type: number }"), "form"), expected: "form" },
    { name: "form for an array of booleans", text: styled(array("{ type: boolean }"), "form"), expected: "form" },
    { name: "csv for an array of strings", text: styled(array("{ type: string }"), "csv"), expected: "csv" },
    { name: "deepObject for an object", text: styled("{ type: object }", "deepObject"), expected: "deepObject" },
    { name: "deepObject for an array of objects", text: styled(array("{ type: object }"), "deepObject"), expected: "deepObject" },
    { name: "no style for the style json", text: styled(array("{ type: string }"), "json"), expected: undefined },
    { name: "no style for an item without the key", text: styled(array("{ type: string }")), expected: undefined },
  ])("returns $name", ({ text, expected }) => {
    expect(load.parseSpec(text).items[0]?.style).toBe(expected);
  });

  it.each([
    { name: "a style outside the list", text: styled(array("{ type: string }"), "pipeDelimited"), error: formatError("input.query.a.style") },
    { name: "a style on an item under body", text: styled(array("{ type: string }"), "form", "body"), error: formatError("input.body.a.style") },
    { name: "a style on an item under header", text: styled(array("{ type: string }"), "csv", "header"), error: formatError("input.header.a.style") },
    { name: "form for a string", text: styled("{ type: string }", "form"), error: formatError("input.query.a.style") },
    { name: "form for an array of objects", text: styled(array("{ type: object }"), "form"), error: formatError("input.query.a.style") },
    { name: "csv for an array of arrays", text: styled(array(array("{ type: string }")), "csv"), error: formatError("input.query.a.style") },
    { name: "csv for an object", text: styled("{ type: object }", "csv"), error: formatError("input.query.a.style") },
    { name: "deepObject for an integer", text: styled("{ type: integer }", "deepObject"), error: formatError("input.query.a.style") },
    {
      name: "deepObject for an object with anyOf under a property",
      text: styled("{ type: object, properties: { b: { anyOf: [{ type: integer }, { type: boolean }] } } }", "deepObject"),
      error: formatError("input.query.a.schema"),
    },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec requestContentType", () => {
  const typed = (type: string): string => `${BASIC}requestContentType: ${type}\n`;

  it.each([
    { name: "the form type for a spec with a body", text: typed("application/x-www-form-urlencoded"), expected: "application/x-www-form-urlencoded" },
    { name: "no type for application/json", text: typed("application/json"), expected: undefined },
    { name: "no type for a spec without the key", text: BASIC, expected: undefined },
  ])("returns $name", ({ text, expected }) => {
    expect(load.parseSpec(text).requestContentType).toBe(expected);
  });

  it.each([
    { name: "a type outside the list", text: typed("text/xml"), error: formatError("requestContentType") },
    {
      name: "the form type for a spec without a body",
      text: `endpoint: sample.check\nmethod: GET\npath: /sample\nrequestContentType: application/x-www-form-urlencoded\n${OUTPUT}`,
      error: formatError("requestContentType"),
    },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec definitions and $ref", () => {
  const CARD = "  Card:\n    type: object\n    required: [number]\n    properties:\n      number: { type: string, minLength: 12 }\n";
  const FOLDER = "  Folder:\n    type: object\n    required: [name]\n    properties:\n      name: { type: string }\n      children:\n        type: array\n        items: { $ref: \"#/definitions/Folder\" }\n";
  /** A spec with `definitions`, the body items `a` and `b` and the body of the accepted response. */
  const using = (definitions: string, a: string, b = "{ type: boolean }", accepted = "{ type: object }"): string =>
    `endpoint: sample.check\nmethod: POST\npath: /sample\ndefinitions:\n${definitions}input:\n  body:\n    a:\n      required: false\n      schema: ${a}\n    b:\n      required: false\n      schema: ${b}\n` +
    `output:\n  accepted: { status: 200, schema: ${accepted} }\n  rejected: { status: 422, schema: { type: object } }\n`;
  const REF = '{ $ref: "#/definitions/Card" }';
  const schemaOfItem = (text: string, index = 0) => load.parseSpec(text).items[index]?.schema;

  it("returns the schema of the definition with its name", () => {
    expect(schemaOfItem(using(CARD, REF))).toEqual({
      type: "object",
      definition: "Card",
      required: ["number"],
      properties: [{ name: "number", schema: { type: "string", minLength: 12 } }],
    });
  });

  it("returns one schema object for two references on one side", () => {
    const { items } = load.parseSpec(using(CARD, REF, REF));

    expect(items[1]?.schema).toBe(items[0]?.schema);
  });

  it("returns the schema of a definition as the target of its reference to itself", () => {
    const folder = schemaOfItem(using(FOLDER, '{ $ref: "#/definitions/Folder" }')) as ObjectSchema;

    expect((folder.properties[1]?.schema as ArraySchema).items).toBe(folder);
  });

  it.each([
    { name: "nullable", beside: "nullable: true", expected: { nullable: true } },
    { name: "description", beside: "description: aaa", expected: { description: "aaa" } },
    { name: "a default that the definition accepts", beside: 'default: { number: "123456789012" }', expected: { default: { number: "123456789012" } } },
  ])("returns a copy of the definition with $name beside the reference", ({ beside, expected }) => {
    const text = using(CARD, `{ $ref: "#/definitions/Card", ${beside} }`, REF);

    expect(schemaOfItem(text, 0)).toEqual({ ...schemaOfItem(text, 1), ...expected });
  });

  it("returns a nullable element of a definition that refers to itself", () => {
    const nullable = FOLDER.replace('{ $ref: "#/definitions/Folder" }', '{ $ref: "#/definitions/Folder", nullable: true }');
    const folder = schemaOfItem(using(nullable, '{ $ref: "#/definitions/Folder" }')) as ObjectSchema;

    expect((folder.properties[1]?.schema as ArraySchema).items).toEqual({ ...folder, nullable: true });
  });

  it.each([
    { name: "the input side for a reference under input", text: using(CARD, REF), expected: ["input"] },
    { name: "the output side for a reference under output", text: using(CARD, "{ type: boolean }", "{ type: boolean }", REF), expected: ["output"] },
    { name: "both sides for a reference under each", text: using(CARD, REF, "{ type: boolean }", REF), expected: ["input", "output"] },
    { name: "the output side for a definition without a reference", text: using(CARD, "{ type: boolean }"), expected: ["output"] },
  ])("returns the definition with $name", ({ text, expected }) => {
    const [definition] = load.parseSpec(text).definitions ?? [];

    expect([definition?.name, Object.keys(definition ?? {}).filter((key) => key !== "name")]).toEqual(["Card", expected]);
  });

  it("returns no definitions for a spec without the key", () => {
    expect(load.parseSpec(BASIC).definitions).toBeUndefined();
  });

  it("returns a pattern without examples in a definition that output alone refers to", () => {
    const code = "  Code:\n    type: string\n    pattern: ^a+$\n";

    expect(load.parseSpec(using(code, "{ type: boolean }", "{ type: boolean }", '{ $ref: "#/definitions/Code" }')).output.accepted.schema).toEqual({ type: "string", pattern: "^a+$", definition: "Code" });
  });

  it.each([
    { name: "a reference to a name that definitions lacks", text: using(CARD, '{ $ref: "#/definitions/Bank" }'), error: formatError("input.body.a.schema.$ref") },
    { name: "a reference in another form", text: using(CARD, '{ $ref: "#/components/schemas/Card" }'), error: formatError("input.body.a.schema.$ref") },
    { name: "a reference that is no string", text: using(CARD, "{ $ref: 1 }"), error: formatError("input.body.a.schema.$ref") },
    { name: "a schema keyword beside a reference", text: using(CARD, '{ $ref: "#/definitions/Card", type: object }'), error: formatError("input.body.a.schema.type") },
    { name: "a default beside a reference that the definition rejects", text: using(CARD, '{ $ref: "#/definitions/Card", default: { number: "1" } }'), error: formatError("input.body.a.schema.default") },
    { name: "a definition name that starts with a lower-case letter", text: using(CARD.replace("Card", "card"), "{ type: boolean }"), error: formatError("definitions.card") },
    { name: "a definition name with a separator", text: using(CARD.replace("Card", "Card_a"), "{ type: boolean }"), error: formatError("definitions.Card_a") },
    { name: "definitions that are no mapping", text: using("  - a\n", "{ type: boolean }"), error: formatError("definitions") },
    { name: "an error in a definition without a reference", text: using("  Card:\n    type: text\n", "{ type: boolean }"), error: formatError("definitions.Card.type") },
    {
      name: "an error in a definition once for references on both sides",
      text: using("  Card:\n    type: text\n", REF, "{ type: boolean }", REF),
      error: formatError("definitions.Card.type"),
    },
    {
      name: "a pattern without examples in a definition that input refers to",
      text: using("  Code:\n    type: string\n    pattern: ^a+$\n", '{ $ref: "#/definitions/Code" }'),
      error: formatError("definitions.Code.examples"),
    },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec of a definition that refers to itself", () => {
  /** A spec whose body item `a` refers to the first of `definitions`, written as one flow mapping each. */
  const cyclic = (definitions: { [name: string]: string }): string =>
    `endpoint: sample.check\nmethod: POST\npath: /sample\ndefinitions:\n${Object.entries(definitions)
      .map(([name, schema]) => `  ${name}: ${schema}\n`)
      .join("")}input:\n  body:\n    a:\n      required: false\n      schema: { $ref: "#/definitions/${Object.keys(definitions)[0]}" }\n${OUTPUT}`;
  const NODE = '{ $ref: "#/definitions/Node" }';

  it.each([
    { name: "an optional property", definitions: { Node: `{ type: object, properties: { next: ${NODE} } }` } },
    { name: "a required array without minItems", definitions: { Node: `{ type: object, required: [list], properties: { list: { type: array, items: ${NODE} } } }` } },
    { name: "a required array with minItems 0", definitions: { Node: `{ type: object, required: [list], properties: { list: { type: array, minItems: 0, items: ${NODE} } } }` } },
    { name: "a required nullable property", definitions: { Node: '{ type: object, required: [next], properties: { next: { $ref: "#/definitions/Node", nullable: true } } }' } },
    { name: "an array with minItems 1 of nullable elements", definitions: { Node: '{ type: object, required: [list], properties: { list: { type: array, minItems: 1, items: { $ref: "#/definitions/Node", nullable: true } } } }' } },
    {
      name: "a second definition whose property back is optional",
      definitions: { Node: '{ type: object, required: [b], properties: { b: { $ref: "#/definitions/Leaf" } } }', Leaf: `{ type: object, properties: { a: ${NODE} } }` },
    },
  ])("returns a definition that reaches itself through $name", ({ definitions }) => {
    expect(load.parseSpec(cyclic(definitions)).definitions?.map((definition) => definition.name)).toEqual(Object.keys(definitions));
  });

  it.each([
    { name: "a required property", definitions: { Node: `{ type: object, required: [next], properties: { next: ${NODE} } }` } },
    { name: "an array with minItems 1", definitions: { Node: `{ type: object, required: [list], properties: { list: { type: array, minItems: 1, items: ${NODE} } } }` } },
    { name: "a required property with a key for the documents beside the reference", definitions: { Node: '{ type: object, required: [next], properties: { next: { $ref: "#/definitions/Node", description: aaa } } }' } },
  ])("raises a definition that holds itself in every value through $name", ({ definitions }) => {
    expect(() => load.parseSpec(cyclic(definitions))).toThrow(formatError("definitions.Node"));
  });

  it("raises each of 2 definitions that hold each other in every value", () => {
    const text = cyclic({ Node: '{ type: object, required: [b], properties: { b: { $ref: "#/definitions/Leaf" } } }', Leaf: `{ type: object, required: [a], properties: { a: ${NODE} } }` });

    expect(() => load.parseSpec(text)).toThrow(
      expect.objectContaining({ errors: [expect.objectContaining({ location: "definitions.Node" }), expect.objectContaining({ location: "definitions.Leaf" })] }),
    );
  });
});

describe("parseSpec allOf", () => {
  /** A spec with the definitions `Base` and `Closed` and the body item `a`. */
  const using = (a: string, more = ""): string =>
    `endpoint: sample.check\nmethod: POST\npath: /sample\ndefinitions:\n  Base: { type: object, required: [id], properties: { id: { type: integer } } }\n  Closed: { type: object, additionalProperties: false, properties: { x: { type: string } } }\n${more}` +
    `input:\n  body:\n    a:\n      required: false\n      schema: ${a}\n${OUTPUT}`;
  const BASE = '{ $ref: "#/definitions/Base" }';
  const NAMED = "{ type: object, required: [name], properties: { name: { type: string }, note: { type: string } } }";
  const schemaOfItem = (text: string) => load.parseSpec(text).items[0]?.schema as ObjectSchema;
  const id = { name: "id", schema: { type: "integer" } };
  const name = { name: "name", schema: { type: "string" } };
  const note = { name: "note", schema: { type: "string" } };

  it("returns one object schema with the properties and the required names of the members in file order", () => {
    expect(schemaOfItem(using(`{ allOf: [${BASE}, ${NAMED}] }`))).toMatchObject({ type: "object", properties: [id, name, note], required: ["id", "name"] });
  });

  it("returns the members in file order", () => {
    expect(schemaOfItem(using(`{ allOf: [${BASE}, ${NAMED}] }`)).allOf).toEqual([
      { type: "object", definition: "Base", properties: [id], required: ["id"] },
      { type: "object", properties: [name, note], required: ["name"] },
    ]);
  });

  it("returns nullable and the keys for the documents beside the list", () => {
    expect(schemaOfItem(using(`{ allOf: [${BASE}, ${NAMED}], nullable: true, description: aaa }`))).toMatchObject({ nullable: true, description: "aaa", properties: [id, name, note] });
  });

  it("returns the properties of a member that is written as allOf itself", () => {
    expect(schemaOfItem(using(`{ allOf: [{ allOf: [${BASE}, ${NAMED}] }, { type: object, properties: { more: { type: boolean } } }] }`)).properties.map((property) => property.name)).toEqual(["id", "name", "note", "more"]);
  });

  it("returns the properties of a member that refers to a definition written below the one that holds the list", () => {
    const text = using('{ $ref: "#/definitions/Dog" }', `  Dog: { allOf: [{ $ref: "#/definitions/Tail" }, ${NAMED}] }\n  Tail: { type: object, properties: { owner: { $ref: "#/definitions/Dog" } } }\n`);

    expect(schemaOfItem(text).properties.map((property) => property.name)).toEqual(["owner", "name", "note"]);
  });

  it.each([
    { name: "a list of 1 member", a: `{ allOf: [${BASE}] }`, location: "input.body.a.schema.allOf" },
    { name: "a value that is no list", a: `{ allOf: ${BASE} }`, location: "input.body.a.schema.allOf" },
    { name: "a member of a scalar type", a: `{ allOf: [${BASE}, { type: string }] }`, location: "input.body.a.schema.allOf[1]" },
    { name: "a member with nullable", a: `{ allOf: [${BASE}, { type: object, nullable: true }] }`, location: "input.body.a.schema.allOf[1]" },
    { name: "a member that refuses other properties", a: `{ allOf: [${BASE}, { $ref: "#/definitions/Closed" }] }`, location: "input.body.a.schema.allOf[1]" },
    { name: "a member with a schema for its other properties", a: `{ allOf: [${BASE}, { type: object, additionalProperties: { type: string } }] }`, location: "input.body.a.schema.allOf[1]" },
    { name: "2 members with one property name", a: `{ allOf: [${BASE}, { type: object, properties: { id: { type: string } } }] }`, location: "input.body.a.schema.allOf" },
    { name: "a type beside the list", a: `{ allOf: [${BASE}, ${NAMED}], type: object }`, location: "input.body.a.schema.type" },
    { name: "a default that a member rejects", a: `{ allOf: [${BASE}, ${NAMED}], default: { id: 1 } }`, location: "input.body.a.schema.default" },
    { name: "an error inside a member", a: `{ allOf: [${BASE}, { type: object, properties: { name: { type: text } } }] }`, location: "input.body.a.schema.allOf[1].properties.name.type" },
  ])("raises $name", ({ a, location }) => {
    expect(() => load.parseSpec(using(a))).toThrow(formatError(location));
  });
});

describe("parseSpec anyOf, oneOf and discriminator", () => {
  const DEFINITIONS =
    "  Card: { type: object, required: [kind, number], properties: { kind: { type: string, enum: [card, credit] }, number: { type: string } } }\n" +
    "  Bank: { type: object, required: [kind], properties: { kind: { type: string }, branch: { type: integer } } }\n" +
    "  Loose: { type: object, properties: { kind: { type: string } } }\n" +
    "  Count: { type: object, required: [kind], properties: { kind: { type: integer } } }\n";
  /** A spec with the definitions above, more of them in `more`, and the body item `a`. */
  const using = (a: string, more = "", head = ""): string =>
    `endpoint: sample.check\nmethod: POST\npath: /sample\n${head}definitions:\n${DEFINITIONS}${more}input:\n  body:\n    a:\n      required: false\n      schema: ${a}\n${OUTPUT}`;
  const CARD = '{ $ref: "#/definitions/Card" }';
  const BANK = '{ $ref: "#/definitions/Bank" }';
  const mapped = (members: string, mapping: string) => `{ oneOf: [${members}], discriminator: { propertyName: kind, mapping: ${mapping} } }`;
  const schemaOfItem = (text: string) => load.parseSpec(text).items[0]?.schema;

  it.each([
    { name: "anyOf with its members in file order", a: "{ anyOf: [{ type: string }, { type: integer }] }", expected: { type: "anyOf", members: [{ type: "string" }, { type: "integer" }] } },
    { name: "oneOf with its members in file order", a: "{ oneOf: [{ type: string }, { type: integer }] }", expected: { type: "oneOf", members: [{ type: "string" }, { type: "integer" }] } },
    {
      name: "nullable and a key for the documents beside the list",
      a: "{ anyOf: [{ type: string }, { type: integer }], nullable: true, description: aaa }",
      expected: { type: "anyOf", members: [{ type: "string" }, { type: "integer" }], nullable: true, description: "aaa" },
    },
  ])("returns $name", ({ a, expected }) => {
    expect(schemaOfItem(using(a))).toEqual(expected);
  });

  it("returns each key of mapping with the place of its member", () => {
    const schema = schemaOfItem(using(mapped(`${CARD}, ${BANK}`, '{ card: "#/definitions/Card", bank: "#/definitions/Bank", credit: "#/definitions/Card" }')));

    expect(schema).toMatchObject({ type: "oneOf", discriminator: { propertyName: "kind", mapping: [{ key: "card", member: 0 }, { key: "bank", member: 1 }, { key: "credit", member: 0 }] } });
  });

  it("returns a definition that holds itself in one member of 2", () => {
    const text = using('{ $ref: "#/definitions/Expr" }', '  Expr: { anyOf: [{ type: array, minItems: 1, items: { $ref: "#/definitions/Expr" } }, { type: integer }] }\n');

    expect(load.parseSpec(text).definitions?.map((definition) => definition.name)).toContain("Expr");
  });

  it.each([
    { name: "a list of 1 member", a: "{ anyOf: [{ type: string }] }", location: "input.body.a.schema.anyOf" },
    { name: "a value that is no list", a: "{ oneOf: { type: string } }", location: "input.body.a.schema.oneOf" },
    { name: "a type beside the list", a: "{ anyOf: [{ type: string }, { type: integer }], type: string }", location: "input.body.a.schema.type" },
    { name: "a discriminator beside anyOf", a: `{ anyOf: [${CARD}, ${BANK}], discriminator: { propertyName: kind, mapping: {} } }`, location: "input.body.a.schema.discriminator" },
    { name: "an error inside a member", a: "{ anyOf: [{ type: string }, { type: text }] }", location: "input.body.a.schema.anyOf[1].type" },
    { name: "a member of oneOf whose values all meet another member", a: "{ oneOf: [{ type: string, minLength: 2 }, { type: string }] }", location: "input.body.a.schema.oneOf[0]" },
    { name: "a default that no member accepts", a: "{ anyOf: [{ type: string }, { type: integer }], default: true }", location: "input.body.a.schema.default" },
    { name: "a mapping that leaves a member out", a: mapped(`${CARD}, ${BANK}`, '{ card: "#/definitions/Card" }'), location: "input.body.a.schema.discriminator.mapping" },
    { name: "a mapping to a definition outside the list", a: mapped(`${CARD}, ${BANK}`, '{ card: "#/definitions/Card", bank: "#/definitions/Bank", loose: "#/definitions/Loose" }'), location: "input.body.a.schema.discriminator.mapping.loose" },
    { name: "a discriminator without mapping", a: `{ oneOf: [${CARD}, ${BANK}], discriminator: { propertyName: kind } }`, location: "input.body.a.schema.discriminator" },
    { name: "a discriminator without propertyName", a: `{ oneOf: [${CARD}, ${BANK}], discriminator: { mapping: { card: "#/definitions/Card", bank: "#/definitions/Bank" } } }`, location: "input.body.a.schema.discriminator.propertyName" },
    {
      name: "a member under a discriminator that is written in place",
      a: mapped(`${CARD}, { type: object, required: [kind], properties: { kind: { type: string } } }`, '{ card: "#/definitions/Card" }'),
      location: "input.body.a.schema.discriminator.mapping",
    },
    { name: "a member whose property is optional", a: mapped(`${CARD}, { $ref: "#/definitions/Loose" }`, '{ card: "#/definitions/Card", loose: "#/definitions/Loose" }'), location: "input.body.a.schema.oneOf[1]" },
    { name: "a member whose property is no string", a: mapped(`${CARD}, { $ref: "#/definitions/Count" }`, '{ card: "#/definitions/Card", count: "#/definitions/Count" }'), location: "input.body.a.schema.oneOf[1]" },
    { name: "a member whose property rejects its key", a: mapped(`${CARD}, ${BANK}`, '{ debit: "#/definitions/Card", bank: "#/definitions/Bank" }'), location: "input.body.a.schema.oneOf[0]" },
    {
      name: "a definition that holds itself in each member",
      a: '{ $ref: "#/definitions/Expr" }',
      more: '  Expr: { anyOf: [{ type: array, minItems: 1, items: { $ref: "#/definitions/Expr" } }, { type: object, required: [of], properties: { of: { $ref: "#/definitions/Expr" } } }] }\n',
      location: "definitions.Expr",
    },
    { name: "a union under a form field", a: "{ type: object, properties: { b: { anyOf: [{ type: string }, { type: integer }] } } }", head: "requestContentType: application/x-www-form-urlencoded\n", location: "input.body.a.schema" },
  ])("raises $name", ({ a, more, head, location }) => {
    expect(() => load.parseSpec(using(a, more, head))).toThrow(formatError(location));
  });

  it("raises a union in the when of a rule", () => {
    const text = `${using("{ anyOf: [{ type: string }, { type: integer }] }")}rules:\n  - id: r\n    when: { a: x }\n    require: [a]\n`;

    expect(() => load.parseSpec(text)).toThrow(formatError("rules[0].when.a"));
  });
});

describe("parseSpec const", () => {
  it.each([
    { name: "the value of a string", schema: "{ type: string, const: aaa }", expected: { type: "string", const: "aaa" } },
    { name: "the value of an integer beside a bound", schema: "{ type: integer, minimum: 1, const: 2 }", expected: { type: "integer", minimum: 1, const: 2 } },
    { name: "the value of a number", schema: "{ type: number, const: 0.5 }", expected: { type: "number", const: 0.5 } },
    { name: "the value false of a boolean", schema: "{ type: boolean, const: false }", expected: { type: "boolean", const: false } },
  ])("keeps $name", ({ schema, expected }) => {
    expect(load.parseSpec(schemaOf(schema)).items[0]?.schema).toEqual(expected);
  });

  it.each([
    { name: "a number as the const of a string", text: schemaOf("{ type: string, const: 1 }"), error: formatError("input.body.target.schema.const") },
    { name: "null as the const of a nullable string", text: schemaOf("{ type: string, nullable: true, const: }"), error: formatError("input.body.target.schema.const") },
    { name: "a string as the const of an integer", text: schemaOf('{ type: integer, const: "1" }'), error: formatError("input.body.target.schema.const") },
    { name: "a fraction as the const of an integer", text: schemaOf("{ type: integer, const: 1.5 }"), error: formatError("input.body.target.schema.const") },
    { name: "9007199254740992 as the const of an integer", text: schemaOf("{ type: integer, const: 9007199254740992 }"), error: formatError("input.body.target.schema.const") },
    { name: "a string as the const of a boolean", text: schemaOf('{ type: boolean, const: "true" }'), error: formatError("input.body.target.schema.const") },
    { name: "const beside the enum of a string", text: schemaOf("{ type: string, enum: [aaa, bbb], const: aaa }"), error: formatError("input.body.target.schema.const") },
    { name: "const beside the enum of a number", text: schemaOf("{ type: number, enum: [1, 2], const: 1 }"), error: formatError("input.body.target.schema.const") },
    { name: "a const longer than maxLength", text: schemaOf("{ type: string, maxLength: 2, const: aaa }"), error: formatError("input.body.target.schema.const") },
    { name: "a const below minimum", text: schemaOf("{ type: integer, minimum: 1, const: 0 }"), error: formatError("input.body.target.schema.const") },
    { name: "a const that is no multiple of multipleOf", text: schemaOf("{ type: number, multipleOf: 0.5, const: 0.25 }"), error: formatError("input.body.target.schema.const") },
    { name: "const on an array", text: schemaOf("{ type: array, items: { type: string }, const: [] }"), error: formatError("input.body.target.schema.const") },
    { name: "const on an object", text: schemaOf("{ type: object, const: {} }"), error: formatError("input.body.target.schema.const") },
    {
      name: "a valid example other than the const",
      text: schemaOf('{ type: string, pattern: "^[a-z]+$", const: ab }', "  examples: { valid: abc, invalid: A1 }"),
      error: formatError("input.body.target.examples.valid"),
    },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec minProperties and maxProperties", () => {
  const AB = "properties: { a: { type: string }, b: { type: string } }";

  it.each([
    { name: "both bounds of an object without properties", schema: "{ type: object, minProperties: 1, maxProperties: 2 }", expected: { minProperties: 1, maxProperties: 2 } },
    { name: "minProperties 0", schema: "{ type: object, minProperties: 0 }", expected: { minProperties: 0 } },
    { name: "maxProperties at the number of required properties", schema: `{ type: object, required: [a, b], ${AB}, maxProperties: 2 }`, expected: { maxProperties: 2 } },
    { name: "maxProperties one above the number of required properties beside an optional one", schema: `{ type: object, required: [a], ${AB}, maxProperties: 2 }`, expected: { maxProperties: 2 } },
    { name: "minProperties at the number of properties of a closed object", schema: `{ type: object, additionalProperties: false, ${AB}, minProperties: 2 }`, expected: { minProperties: 2 } },
  ])("keeps $name", ({ schema, expected }) => {
    expect(load.parseSpec(schemaOf(schema)).items[0]?.schema).toMatchObject(expected);
  });

  it.each([
    { name: "a fraction as minProperties", text: schemaOf("{ type: object, minProperties: 1.5 }"), error: formatError("input.body.target.schema.minProperties") },
    { name: "a string as minProperties", text: schemaOf('{ type: object, minProperties: "1" }'), error: formatError("input.body.target.schema.minProperties") },
    { name: "maxProperties -1", text: schemaOf("{ type: object, maxProperties: -1 }"), error: formatError("input.body.target.schema.maxProperties") },
    { name: "minProperties above maxProperties", text: schemaOf("{ type: object, minProperties: 2, maxProperties: 1 }"), error: formatError("input.body.target.schema.maxProperties") },
    { name: "maxProperties below the number of required properties", text: schemaOf(`{ type: object, required: [a, b], ${AB}, maxProperties: 1 }`), error: formatError("input.body.target.schema.maxProperties") },
    { name: "maxProperties without room for an optional property", text: schemaOf(`{ type: object, required: [a], ${AB}, maxProperties: 1 }`), error: formatError("input.body.target.schema.maxProperties") },
    { name: "minProperties above the number of properties of a closed object", text: schemaOf(`{ type: object, additionalProperties: false, ${AB}, minProperties: 3 }`), error: formatError("input.body.target.schema") },
    { name: "minProperties on an array", text: schemaOf("{ type: array, items: { type: string }, minProperties: 1 }"), error: formatError("input.body.target.schema.minProperties") },
    { name: "minProperties in a member of allOf", text: schemaOf("{ allOf: [{ type: object, minProperties: 1 }, { type: object }] }"), error: formatError("input.body.target.schema.allOf[0]") },
    { name: "maxProperties in a member of allOf", text: schemaOf("{ allOf: [{ type: object }, { type: object, maxProperties: 1 }] }"), error: formatError("input.body.target.schema.allOf[1]") },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec patternProperties", () => {
  const under = (patterns: string, more = ""): string => schemaOf(`{ type: object, ${more}patternProperties: ${patterns} }`);
  const decoded = (lines: string): string => `endpoint: sample.check\nmethod: POST\npath: /sample\n${lines}\n      schema: { type: object, patternProperties: { "^x-": { type: string } } }\n${OUTPUT}`;

  it.each([
    { name: "one pattern with its schema", text: under('{ "^x-": { type: string } }'), expected: [{ pattern: "^x-", schema: { type: "string" }, sample: expect.stringMatching(/^x-/) }] },
    {
      name: "the patterns in file order",
      text: under('{ "^b": { type: integer }, "^a": { type: boolean } }'),
      expected: [
        { pattern: "^b", schema: { type: "integer" }, sample: expect.stringMatching(/^b/) },
        { pattern: "^a", schema: { type: "boolean" }, sample: expect.stringMatching(/^a/) },
      ],
    },
    {
      name: "a name of one or more characters for a pattern that the empty name matches too",
      text: under('{ "^[0-9]*$": { type: integer } }'),
      expected: [{ pattern: "^[0-9]*$", schema: { type: "integer" }, sample: expect.stringMatching(/^[0-9]+$/) }],
    },
  ])("keeps $name", ({ text, expected }) => {
    expect((load.parseSpec(text).items[0]?.schema as ObjectSchema).patternProperties).toEqual(expected);
  });

  it.each([
    { name: "a list as patternProperties", text: under("[]"), error: formatError("input.body.target.schema.patternProperties") },
    { name: "patternProperties without a pattern", text: under("{}"), error: formatError("input.body.target.schema.patternProperties") },
    { name: "a pattern outside the supported subset", text: under('{ "(?=a)": { type: string } }'), error: formatError("input.body.target.schema.patternProperties.(?=a)") },
    { name: "a schema with an unknown type under a pattern", text: under('{ "^x-": { type: text } }'), error: formatError("input.body.target.schema.patternProperties.^x-.type") },
    {
      name: "a string pattern without examples under a pattern",
      text: under('{ "^x-": { type: string, pattern: "^a$" } }'),
      error: formatError("input.body.target.schema.patternProperties.^x-.examples"),
    },
    {
      name: "a pattern that matches a name of properties",
      text: under('{ "^x-": { type: string } }', "properties: { x-id: { type: string } }, "),
      error: formatError("input.body.target.schema.patternProperties.^x-"),
    },
    { name: "a pattern that the empty name alone matches", text: under('{ "^$": { type: string } }'), error: formatError("input.body.target.schema.patternProperties.^$") },
    { name: "a pattern that matches every name", text: under('{ ".*": { type: string } }'), error: formatError("input.body.target.schema.patternProperties") },
    { name: "patternProperties on an array", text: schemaOf('{ type: array, items: { type: string }, patternProperties: { "^x-": { type: string } } }'), error: formatError("input.body.target.schema.patternProperties") },
    {
      name: "patternProperties in a member of allOf",
      text: schemaOf('{ allOf: [{ type: object, patternProperties: { "^x-": { type: string } } }, { type: object }] }'),
      error: formatError("input.body.target.schema.allOf[0]"),
    },
    { name: "patternProperties under an item of the style deepObject", text: decoded("input:\n  query:\n    a:\n      required: false\n      style: deepObject"), error: formatError("input.query.a.schema") },
    {
      name: "patternProperties in a form field",
      text: decoded("requestContentType: application/x-www-form-urlencoded\ninput:\n  body:\n    a:\n      required: false"),
      error: formatError("input.body.a.schema"),
    },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec not", () => {
  const referring = (definition: string): string =>
    `endpoint: sample.check\nmethod: POST\npath: /sample\ndefinitions:\n  A: ${definition}\ninput:\n  body:\n    target: { required: false, schema: { $ref: "#/definitions/A" } }\n${OUTPUT}`;
  const decoded = (lines: string): string => `endpoint: sample.check\nmethod: POST\npath: /sample\n${lines}\n      schema: { type: object, properties: { b: { not: { type: string } } } }\n${OUTPUT}`;

  it.each([
    { name: "the schema under not", schema: "{ not: { type: string } }", expected: { type: "any", not: { type: "string" } } },
    { name: "the keys for the documents beside not", schema: "{ not: { type: integer, minimum: 0 }, description: aaa }", expected: { type: "any", not: { type: "integer", minimum: 0 }, description: "aaa" } },
    { name: "a definition under not that refers to itself outside not", schema: "{ not: { type: array, items: { not: { type: boolean } } } }", expected: { type: "any", not: { type: "array", items: { type: "any", not: { type: "boolean" } } } } },
  ])("keeps $name", ({ schema, expected }) => {
    expect(load.parseSpec(schemaOf(schema)).items[0]?.schema).toEqual(expected);
  });

  it.each([
    { name: "nullable beside not", text: schemaOf("{ not: { type: string }, nullable: true }"), error: formatError("input.body.target.schema.nullable") },
    { name: "type beside not", text: schemaOf("{ type: object, not: { type: string } }"), error: formatError("input.body.target.schema.type") },
    { name: "a list under not", text: schemaOf("{ not: [{ type: string }] }"), error: formatError("input.body.target.schema.not") },
    { name: "an unknown type under not", text: schemaOf("{ not: { type: text } }"), error: formatError("input.body.target.schema.not.type") },
    { name: "examples beside an item written as not", text: schemaOf("{ not: { type: string } }", "  examples: { valid: a, invalid: b }"), error: formatError("input.body.target.examples") },
    { name: "a schema under not that each value meets", text: schemaOf("{ not: { type: any } }"), error: formatError("input.body.target.schema") },
    { name: "a definition that is its own schema under not", text: referring('{ not: { $ref: "#/definitions/A" } }'), error: formatError("definitions.A") },
    {
      name: "a definition that leads back to itself under the not of a property",
      text: referring('{ type: object, properties: { a: { not: { $ref: "#/definitions/A" } } } }'),
      error: formatError("definitions.A"),
    },
    { name: "not under an item of the style deepObject", text: decoded("input:\n  query:\n    a:\n      required: false\n      style: deepObject"), error: formatError("input.query.a.schema") },
    { name: "not in a form field", text: decoded("requestContentType: application/x-www-form-urlencoded\ninput:\n  body:\n    a:\n      required: false"), error: formatError("input.body.a.schema") },
    {
      name: "an item written as not in when",
      text: ruleWith("id: r\nwhen: { coupon: a }\nforbid: [tags]").replace("schema: { type: string }", "schema: { not: { type: integer } }"),
      error: formatError("rules[0].when.coupon"),
    },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec method QUERY", () => {
  const querying = (more = ""): string => `endpoint: sample.check\nmethod: QUERY\npath: /sample\n${more}input:\n  body:\n    a:\n      required: true\n      schema: { type: boolean }\n${OUTPUT}`;

  it.each([
    { name: "QUERY without a platform", text: querying() },
    { name: "QUERY under aws-lambda", text: querying("language: typescript\nplatform: aws-lambda\n") },
  ])("returns the method of $name", ({ text }) => {
    expect(load.parseSpec(text).method).toBe("QUERY");
  });

  it("raises the method QUERY under azure-functions", () => {
    expect(() => load.parseSpec(querying("language: typescript\nplatform: azure-functions\n"))).toThrow(formatError("method"));
  });
});

describe("parseSpec servers", () => {
  const serving = (servers: string): string => specWith("a:\n  required: true\n  schema: { type: boolean }", `servers: ${servers}\n`);

  it.each([
    { name: "the URLs in file order", text: serving("[https://bbb.example/v1, https://aaa.example]"), expected: ["https://bbb.example/v1", "https://aaa.example"] },
    { name: "a URL that is a path", text: serving("[/v1]"), expected: ["/v1"] },
    { name: "undefined for a spec without the key", text: specWith("a:\n  required: true\n  schema: { type: boolean }"), expected: undefined },
  ])("returns $name", ({ text, expected }) => {
    expect(load.parseSpec(text).servers).toEqual(expected);
  });

  it.each([
    { name: "a string as servers", text: serving("https://aaa.example"), error: formatError("servers") },
    { name: "servers without a URL", text: serving("[]"), error: formatError("servers") },
    { name: "a URL written twice", text: serving("[https://aaa.example, https://aaa.example]"), error: formatError("servers") },
    { name: "a number among the URLs", text: serving("[https://aaa.example, 1]"), error: formatError("servers") },
    { name: "an empty URL", text: serving('[""]'), error: formatError("servers") },
    { name: "a mapping as a URL", text: serving("[{ url: https://aaa.example }]"), error: formatError("servers") },
    { name: "a URL with a space", text: serving('["https://aaa.example/a b"]'), error: formatError("servers[0]") },
    { name: "a URL with a variable in braces", text: serving('[https://aaa.example, "https://{region}.aaa.example"]'), error: formatError("servers[1]") },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec cookie", () => {
  const cookied = (item: string, more = ""): string => `endpoint: sample.check\nmethod: GET\npath: /sample\n${more}input:\n  cookie:\n    ${item}\n${OUTPUT}`;

  it.each([
    { name: "a string item", text: cookied("a: { required: true, schema: { type: string } }"), expected: { name: "a", location: "cookie", required: true, schema: { type: "string" } } },
    { name: "a nullable boolean item", text: cookied("a: { required: false, schema: { type: boolean, nullable: true } }"), expected: { name: "a", location: "cookie", required: false, schema: { type: "boolean", nullable: true } } },
    { name: "an item whose name holds a space, without a platform", text: cookied('"a b": { required: false, schema: { type: integer } }'), expected: { name: "a b", location: "cookie", required: false, schema: { type: "integer" } } },
  ])("returns $name under the location cookie", ({ text, expected }) => {
    const spec = load.parseSpec(text);

    expect({ locations: spec.locations, item: spec.items[0] }).toEqual({ locations: ["cookie"], item: expected });
  });

  it.each([
    { name: "an array item under cookie", text: cookied("a: { required: false, schema: { type: array, items: { type: string } } }"), error: formatError("input.cookie.a.schema") },
    { name: "an object item under cookie", text: cookied("a: { required: false, schema: { type: object } }"), error: formatError("input.cookie.a.schema") },
    { name: "an item of the type any under cookie", text: cookied("a: { required: false, schema: { type: any } }"), error: formatError("input.cookie.a.schema") },
    {
      name: "a header item named Cookie beside the location cookie",
      text: cookied("a: { required: false, schema: { type: string } }\n  header:\n    Cookie: { required: false, schema: { type: string } }"),
      error: formatError("input.header.Cookie"),
    },
    {
      name: "an item whose name holds a space, for a handler",
      text: cookied('"a b": { required: false, schema: { type: integer } }', "language: typescript\nplatform: aws-lambda\n"),
      error: formatError("input.cookie.a b"),
    },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec of the item $root", () => {
  const bodied = (items: string, more = ""): string => `endpoint: sample.check\nmethod: POST\npath: /sample\n${more}input:\n${items}\n${OUTPUT}`;
  const ROOT = "    $root: { required: true, schema: { type: array, items: { type: string } } }";

  it("returns the item $root under body", () => {
    expect(load.parseSpec(bodied(`  body:\n${ROOT}`)).items).toEqual([{ name: "$root", location: "body", required: true, schema: { type: "array", items: { type: "string" } } }]);
  });

  it.each([
    { name: "the item $root with required false", text: bodied("  body:\n    $root: { required: false, schema: { type: object } }"), error: formatError("input.body.$root.required") },
    { name: "the item $root under query", text: bodied("  query:\n    $root: { required: true, schema: { type: string } }"), error: formatError("input.query.$root") },
    { name: "an item beside the item $root", text: bodied(`  body:\n${ROOT}\n    a: { required: false, schema: { type: string } }`), error: formatError("input.body.a") },
    { name: "the item $root in a form body", text: bodied(`  body:\n${ROOT}`, "requestContentType: application/x-www-form-urlencoded\n"), error: formatError("input.body.$root") },
    {
      name: "the item $root in the when of a rule",
      text: bodied("  query:\n    q: { required: false, schema: { type: string } }\n  body:\n    $root: { required: true, schema: { type: string } }", "rules:\n  - id: r\n    when: { $root: a }\n    require: [q]\n"),
      error: formatError("rules[0].when.$root"),
    },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec present in when", () => {
  const coupon = (schema: string, rule: string): string => ruleWith(rule).replace("schema: { type: string }", `schema: ${schema}`);

  it.each([
    { name: "an item that the input holds", rule: "id: r\nwhen: { coupon: { present: true } }\nforbid: [tags]", expected: [{ item: "coupon", present: true }] },
    { name: "an item that the input lacks", rule: "id: r\nwhen: { coupon: { present: false } }\nrequire: [tags]", expected: [{ item: "coupon", present: false }] },
    { name: "an array item", rule: "id: r\nwhen: { tags: { present: true } }\nforbid: [coupon]", expected: [{ item: "tags", present: true }] },
    { name: "a value and a presence in file order", rule: "id: r\nwhen: { coupon: { present: false }, plan: pro }\nrequire: [tags]", expected: [{ item: "coupon", present: false }, { item: "plan", value: "pro" }] },
  ])("returns $name as an entry of when", ({ rule, expected }) => {
    expect(load.parseSpec(ruleWith(rule)).rules[0]?.when).toEqual(expected);
  });

  it.each([
    { name: "a number as present", text: ruleWith("id: r\nwhen: { coupon: { present: 1 } }\nforbid: [tags]"), error: formatError("rules[0].when.coupon.present") },
    { name: "a mapping without present", text: ruleWith("id: r\nwhen: { coupon: {} }\nforbid: [tags]"), error: formatError("rules[0].when.coupon.present") },
    { name: "a key beside present", text: ruleWith("id: r\nwhen: { coupon: { present: true, value: a } }\nforbid: [tags]"), error: formatError("rules[0].when.coupon.value") },
    { name: "present for a required item", text: ruleWith("id: r\nwhen: { plan: { present: true } }\nforbid: [tags]"), error: formatError("rules[0].when.plan") },
    { name: "present for a nullable item", text: coupon("{ type: string, nullable: true }", "id: r\nwhen: { coupon: { present: true } }\nforbid: [tags]"), error: formatError("rules[0].when.coupon") },
    { name: "present for an item of the type any", text: coupon("{ type: any }", "id: r\nwhen: { coupon: { present: false } }\nforbid: [tags]"), error: formatError("rules[0].when.coupon") },
    { name: "present for an item that is also forbidden", text: ruleWith("id: r\nwhen: { coupon: { present: true } }\nforbid: [coupon]"), error: formatError("rules[0].forbid[0]") },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec of an item that takes null in require and forbid", () => {
  const coupon = (schema: string, key: string): string => ruleWith(`id: r\nwhen: { plan: pro }\n${key}: [coupon]`).replace("schema: { type: string }", `schema: ${schema}`);

  it("returns the rule for an item written as not whose schema rejects null", () => {
    expect(load.parseSpec(coupon("{ not: { type: string, nullable: true } }", "forbid")).rules[0]?.forbid).toEqual(["coupon"]);
  });

  it.each([
    { name: "an item of the type any in forbid", text: coupon("{ type: any }", "forbid"), error: formatError("rules[0].forbid[0]") },
    { name: "an item of the type any in require", text: coupon("{ type: any }", "require"), error: formatError("rules[0].require[0]") },
    { name: "an item written as not that leaves null valid in forbid", text: coupon("{ not: { type: string } }", "forbid"), error: formatError("rules[0].forbid[0]") },
    { name: "a union with a nullable member in require", text: coupon("{ anyOf: [{ type: string }, { type: integer, nullable: true }] }", "require"), error: formatError("rules[0].require[0]") },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec with a content type of text or bytes", () => {
  const other = (lines: string): string => `${BASIC}${lines}\n`;
  const failed = (type: string, schema: string): string => other(`  failed: { status: 500, contentType: ${type}, schema: ${schema} }`);

  it.each([
    { name: "text/plain with a string schema", text: failed("text/plain", "{ type: string }"), expected: { contentType: "text/plain", schema: { type: "string" } } },
    { name: "text/plain with a keyword on the string", text: failed("text/plain", "{ type: string, minLength: 1 }"), expected: { contentType: "text/plain", schema: { type: "string", minLength: 1 } } },
    { name: "application/octet-stream with a string schema", text: failed("application/octet-stream", "{ type: string }"), expected: { contentType: "application/octet-stream", schema: { type: "string" } } },
    {
      name: "application/octet-stream with the format binary",
      text: failed("application/octet-stream", "{ type: string, format: binary }"),
      expected: { contentType: "application/octet-stream", schema: { type: "string", formatHint: "binary" } },
    },
  ])("returns $name", ({ text, expected }) => {
    expect(load.parseSpec(text).output.others).toStrictEqual([{ name: "failed", status: 500, ...expected }]);
  });

  it.each([
    { name: "text/plain with an integer schema", text: failed("text/plain", "{ type: integer }"), error: formatError("output.failed.schema") },
    { name: "text/plain with a nullable string", text: failed("text/plain", "{ type: string, nullable: true }"), error: formatError("output.failed.schema") },
    { name: "application/octet-stream with an object schema", text: failed("application/octet-stream", "{ type: object }"), error: formatError("output.failed.schema") },
    { name: "application/octet-stream with a nullable string", text: failed("application/octet-stream", "{ type: string, nullable: true }"), error: formatError("output.failed.schema") },
    { name: "application/octet-stream with a length", text: failed("application/octet-stream", "{ type: string, maxLength: 0 }"), error: formatError("output.failed.schema") },
    { name: "application/octet-stream with a validated format", text: failed("application/octet-stream", "{ type: string, format: uuid }"), error: formatError("output.failed.schema") },
    { name: "application/octet-stream with another format", text: failed("application/octet-stream", "{ type: string, format: byte }"), error: formatError("output.failed.schema") },
    { name: "text/plain with parameters", text: failed('"text/plain; charset=utf-8"', "{ type: string }"), error: formatError("output.failed.contentType") },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("bodyForm and headerTypeOf", () => {
  const schema = { type: "string" } as const;

  it.each([
    { name: "json and application/json for a response without a content type", def: { schema }, expected: ["json", "application/json"] },
    { name: "json and the type as written for a type that ends in +json", def: { schema, contentType: "application/problem+json" }, expected: ["json", "application/problem+json"] },
    { name: "text and the type with the charset utf-8 for text/plain", def: { schema, contentType: "text/plain" }, expected: ["text", "text/plain; charset=utf-8"] },
    { name: "binary and the type as written for application/octet-stream", def: { schema, contentType: "application/octet-stream" }, expected: ["binary", "application/octet-stream"] },
  ])("return $name", ({ def, expected }) => {
    expect([bodyForm(def), headerTypeOf(def)]).toEqual(expected);
  });
});

describe("parseSpec with a body of parts or of bytes", () => {
  const spec = (type: string, body: string, header = ""): string => `endpoint: sample.check\nmethod: POST\npath: /sample\nrequestContentType: ${type}\ninput:\n${header}  body:\n${body}\n${OUTPUT}`;
  const FILE = "    a: { required: true, schema: { type: string, format: binary } }";
  const ROOT = "    $root: { required: true, schema: { type: string, format: binary } }";
  const root = (schema: string): string => spec("application/octet-stream", `    $root: { required: true, schema: ${schema} }`);
  const part = (schema: string): string => spec("multipart/form-data", `    a: { required: false, schema: ${schema} }`);

  it.each([
    { name: "multipart/form-data for a spec with body items", text: spec("multipart/form-data", FILE), expected: "multipart/form-data" },
    { name: "multipart/form-data for an array of bytes", text: part("{ type: array, items: { type: string, format: binary } }"), expected: "multipart/form-data" },
    { name: "multipart/form-data for a part with an object", text: part("{ type: object, properties: { b: { type: string, format: binary, minLength: 1 } } }"), expected: "multipart/form-data" },
    { name: "application/octet-stream for the item $root of bytes", text: spec("application/octet-stream", ROOT), expected: "application/octet-stream" },
  ])("returns $name", ({ text, expected }) => {
    expect(load.parseSpec(text).requestContentType).toBe(expected);
  });

  it.each([
    { name: "the item $root in a multipart body", text: spec("multipart/form-data", ROOT), error: formatError("input.body.$root") },
    { name: "a multipart body beside the header item Content-Type", text: spec("multipart/form-data", FILE, "  header:\n    content-type: { required: false, schema: { type: string } }\n"), error: formatError("input.header.content-type") },
    { name: "a part of bytes with a length", text: part("{ type: string, format: binary, maxLength: 4 }"), error: formatError("input.body.a.schema") },
    { name: "a nullable part of bytes", text: part("{ type: string, format: binary, nullable: true }"), error: formatError("input.body.a.schema") },
    { name: "an array of bytes with an enum", text: part("{ type: array, items: { type: string, format: binary, enum: [a] } }"), error: formatError("input.body.a.schema") },
    { name: "application/octet-stream for a body of items", text: spec("application/octet-stream", FILE), error: formatError("requestContentType") },
    { name: "application/octet-stream for a root string without the format binary", text: root("{ type: string }"), error: formatError("input.body.$root.schema") },
    { name: "application/octet-stream for a root object", text: root("{ type: object }"), error: formatError("input.body.$root.schema") },
    {
      name: "application/octet-stream for root bytes with a pattern",
      text: spec("application/octet-stream", '    $root: { required: true, examples: { valid: a, invalid: b }, schema: { type: string, format: binary, pattern: "^a" } }'),
      error: formatError("input.body.$root.schema"),
    },
    {
      name: "multipart/form-data for a spec without a body",
      text: `endpoint: sample.check\nmethod: GET\npath: /sample\nrequestContentType: multipart/form-data\n${OUTPUT}`,
      error: formatError("requestContentType"),
    },
  ])("raises $name", ({ text, error }) => {
    expect(() => load.parseSpec(text)).toThrow(error);
  });
});

describe("parseSpec of an integer with the format int64", () => {
  const numeric = (schema: string) => load.parseSpec(schemaOf(schema)).items[0]?.schema;

  it.each([
    { name: "the largest bound as a bigint", schema: "{ type: integer, format: int64, maximum: 9223372036854775807 }", expected: { type: "integer", formatHint: "int64", maximum: 9223372036854775807n } },
    { name: "the smallest bound as a bigint", schema: "{ type: integer, format: int64, minimum: -9223372036854775808 }", expected: { type: "integer", formatHint: "int64", minimum: -9223372036854775808n } },
    { name: "the integer that the file writes where the nearest double is another one", schema: "{ type: integer, format: int64, exclusiveMinimum: 9007199254740993 }", expected: { type: "integer", formatHint: "int64", exclusiveMinimum: 9007199254740993n } },
    { name: "a bound that a double holds as a number", schema: "{ type: integer, format: int64, minimum: 9007199254740992 }", expected: { type: "integer", formatHint: "int64", minimum: 9007199254740992 } },
    { name: "a const above the integers of a double", schema: "{ type: integer, format: int64, const: 9007199254740993 }", expected: { type: "integer", formatHint: "int64", const: 9007199254740993n } },
    { name: "the members of an enum as the integers written", schema: "{ type: integer, format: int64, enum: [1, 9007199254740993, 9007199254740992] }", expected: { type: "integer", formatHint: "int64", enum: [1, 9007199254740993n, 9007199254740992] } },
  ])("returns $name", ({ schema, expected }) => {
    expect(numeric(schema)).toStrictEqual(expected);
  });

  it.each([
    { name: "a bound above the largest integer of 64 bits", schema: "{ type: integer, format: int64, maximum: 9223372036854775808 }", error: formatError("input.body.target.schema.maximum") },
    { name: "a bound below the smallest integer of 64 bits", schema: "{ type: integer, format: int64, minimum: -9223372036854775809 }", error: formatError("input.body.target.schema.minimum") },
    { name: "a fractional bound", schema: "{ type: integer, format: int64, minimum: 1.5 }", error: formatError("input.body.target.schema.minimum") },
    { name: "a multipleOf above the integers of a double", schema: "{ type: integer, format: int64, multipleOf: 9007199254740992 }", error: formatError("input.body.target.schema.multipleOf") },
    { name: "two members that are one integer", schema: "{ type: integer, format: int64, enum: [9007199254740993, 9007199254740993] }", error: formatError("input.body.target.schema.enum") },
    { name: "a member above the largest integer of 64 bits", schema: "{ type: integer, format: int64, enum: [1, 9223372036854775808] }", error: formatError("input.body.target.schema.enum[1]") },
    { name: "a bound above the integers of a double under another format", schema: "{ type: integer, format: int32, maximum: 9007199254740992 }", error: formatError("input.body.target.schema.maximum") },
    { name: "a lower bound above the upper bound past the integers of a double", schema: "{ type: integer, format: int64, minimum: 9007199254740994, maximum: 9007199254740993 }", error: formatError("input.body.target.schema") },
  ])("raises $name", ({ schema, error }) => {
    expect(() => load.parseSpec(schemaOf(schema))).toThrow(error);
  });

  it("returns two members whose nearest doubles are one number", () => {
    expect(numeric("{ type: integer, format: int64, enum: [9007199254740993, 9007199254740992] }")).toHaveProperty("enum", [9007199254740993n, 9007199254740992]);
  });
});

describe("parseSpec of a when value for an integer with the format int64", () => {
  const ruled = (value: string): string =>
    `endpoint: sample.check\nmethod: POST\npath: /sample\ninput:\n  body:\n    a: { required: false, schema: { type: integer, format: int64 } }\n    b: { required: false, schema: { type: string } }\nrules:\n  - id: r\n    when: { a: ${value} }\n    forbid: [b]\n${OUTPUT}`;

  it.each([
    { name: "the integer that the file writes where the nearest double is another one", value: "9007199254740993", expected: 9007199254740993n },
    { name: "a number for an integer that a double holds", value: "5", expected: 5 },
  ])("returns $name", ({ value, expected }) => {
    expect(load.parseSpec(ruled(value)).rules[0]?.when).toStrictEqual([{ item: "a", value: expected }]);
  });

  it.each([
    { name: "a value above the largest integer of 64 bits", value: "9223372036854775808" },
    { name: "a value with a fraction", value: "1.5" },
  ])("raises $name", ({ value }) => {
    expect(() => load.parseSpec(ruled(value))).toThrow(formatError("rules[0].when.a"));
  });
});
