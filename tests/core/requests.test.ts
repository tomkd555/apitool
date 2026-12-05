import { describe, expect, it } from "vitest";
import { parseSpec } from "../../src/core/load.js";
import { buildMatrix } from "../../src/core/matrix.js";
import { buildPatterns, type Pattern } from "../../src/core/patterns.js";
import * as requests from "../../src/core/requests.js";
import type { Json, Platform } from "../../src/core/schema.js";
import { fixtureSpec } from "../helpers.js";

const OUTPUT = `
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 400, schema: { type: object } }
`;

const SAMPLE = parseSpec(`endpoint: sample.request
method: PUT
path: /sample/{id}
input:
  path:
    id: { required: true, schema: { type: string, minLength: 2 } }
  query:
    limit: { required: false, schema: { type: integer, minimum: 1 } }
    flag: { required: false, schema: { type: boolean } }
    tags: { required: false, schema: { type: array, items: { type: string } } }
  header:
    X-Token: { required: false, schema: { type: string, minLength: 3 } }
  body:
    name: { required: true, schema: { type: string } }
    mode: { required: false, schema: { type: string, enum: [a, b] } }
rules:
  - id: mode-a
    when: { mode: a }
    forbid: [limit]
    response: { status: 409, schema: { type: object } }
${OUTPUT}`);

const BODY_ONLY = parseSpec(`endpoint: sample.rules
method: POST
path: /rules
input:
  body:
    plan: { required: true, schema: { type: string, enum: [free, pro] } }
    coupon: { required: false, schema: { type: string } }
    company: { required: false, schema: { type: string } }
rules:
  - id: no-company-for-free
    when: { plan: free }
    forbid: [company]
  - id: no-coupon-for-free
    when: { plan: free }
    forbid: [coupon]
    response: { status: 409, schema: { type: object } }
  - id: company-for-pro
    when: { plan: pro }
    require: [company]
    response: { status: 410, schema: { type: object } }
${OUTPUT.replace("status: 200", "status: 201")}`);

const wire = (parts: Partial<requests.WireRequest>): requests.WireRequest => ({ path: {}, query: {}, header: {}, body: null, ...parts });

describe("decodeRequest", () => {
  it.each<{ name: string; request: requests.WireRequest; expected: Json }>([
    { name: "a string item as received", request: wire({ path: { id: "12" }, body: "{}" }), expected: { path: { id: "12" }, query: {}, header: {}, body: {} } },
    { name: "an integer item read as JSON", request: wire({ query: { limit: "5" } }), expected: { path: {}, query: { limit: 5 }, header: {}, body: {} } },
    { name: "a boolean item read as JSON", request: wire({ query: { flag: "true" } }), expected: { path: {}, query: { flag: true }, header: {}, body: {} } },
    { name: "an array item read as JSON", request: wire({ query: { tags: '["a","b"]' } }), expected: { path: {}, query: { tags: ["a", "b"] }, header: {}, body: {} } },
    { name: "an integer item that is no JSON as a string", request: wire({ query: { limit: "abc" } }), expected: { path: {}, query: { limit: "abc" }, header: {}, body: {} } },
    { name: "an integer item written NaN as a string", request: wire({ query: { limit: "NaN" } }), expected: { path: {}, query: { limit: "NaN" }, header: {}, body: {} } },
    { name: "an integer item written as a JSON string", request: wire({ query: { limit: '"1"' } }), expected: { path: {}, query: { limit: "1" }, header: {}, body: {} } },
    { name: "a header found without regard to case", request: wire({ header: { "x-token": "abc" } }), expected: { path: {}, query: {}, header: { "X-Token": "abc" }, body: {} } },
    { name: "a header found in upper case", request: wire({ header: { "X-TOKEN": "abc" } }), expected: { path: {}, query: {}, header: { "X-Token": "abc" }, body: {} } },
    { name: "a query item looked up by its exact name", request: wire({ query: { LIMIT: "5" } }), expected: { path: {}, query: {}, header: {}, body: {} } },
    { name: "a parameter the spec does not declare left out", request: wire({ query: { other: "1" } }), expected: { path: {}, query: {}, header: {}, body: {} } },
    { name: "an empty object for a request without a body", request: wire({ body: null }), expected: { path: {}, query: {}, header: {}, body: {} } },
    { name: "an empty object for an empty body text", request: wire({ body: "" }), expected: { path: {}, query: {}, header: {}, body: {} } },
    { name: "the JSON value of the body", request: wire({ body: '{"name":"x"}' }), expected: { path: {}, query: {}, header: {}, body: { name: "x" } } },
    { name: "a JSON array as the body value", request: wire({ body: "[]" }), expected: { path: {}, query: {}, header: {}, body: [] } },
    { name: "no body key for a body that is no JSON", request: wire({ body: "{" }), expected: { path: {}, query: {}, header: {} } },
  ])("returns $name", ({ request, expected }) => {
    expect(requests.decodeRequest(SAMPLE, request)).toEqual(expected);
  });

  it.each<{ name: string; request: requests.WireRequest; expected: Json }>([
    { name: "only the body key for a spec that declares the body", request: wire({ query: { limit: "5" }, body: '{"plan":"free"}' }), expected: { body: { plan: "free" } } },
  ])("returns $name", ({ request, expected }) => {
    expect(requests.decodeRequest(BODY_ONLY, request)).toEqual(expected);
  });
});

describe("responseOf", () => {
  it.each<{ name: string; input: Json; expected: { response: string; status: number } }>([
    { name: "accepted for an input that meets the spec", input: { body: { plan: "free" } }, expected: { response: "accepted", status: 201 } },
    { name: "the rule that has a response", input: { body: { plan: "free", coupon: "a" } }, expected: { response: "rule:no-coupon-for-free", status: 409 } },
    { name: "the response of a rule that needs an item", input: { body: { plan: "pro" } }, expected: { response: "rule:company-for-pro", status: 410 } },
    { name: "rejected when the first broken rule has no response", input: { body: { plan: "free", company: "a", coupon: "a" } }, expected: { response: "rejected", status: 400 } },
    { name: "rejected when an item breaks its schema besides a rule", input: { body: { plan: "free", coupon: 1 } }, expected: { response: "rejected", status: 400 } },
    { name: "rejected for a missing required item", input: { body: {} }, expected: { response: "rejected", status: 400 } },
    { name: "rejected for an input without the body", input: {}, expected: { response: "rejected", status: 400 } },
    { name: "rejected for an input that is no object", input: null, expected: { response: "rejected", status: 400 } },
  ])("returns $name", ({ input, expected }) => {
    expect(requests.responseOf(BODY_ONLY, input)).toEqual(expected);
  });
});

const pathItem = (name: string) => `  path:
    ${name}:
      required: true
      schema: { type: string }
`;
const headerItems = (...names: string[]) => `  header:
${names.map((name) => `    ${name}:
      required: false
      schema: { type: string }
`).join("")}`;

/** A spec with the method `method`, the path `template` and the input lines `items`. */
const specOf = (template: string, items: string, method = "POST") => parseSpec(`endpoint: sample.names
method: ${method}
path: ${template}
input:
${items}${OUTPUT}`);

const bodyItem = `  body:
    name: { required: true, schema: { type: string } }
`;

describe("handlerProblems", () => {
  const problem = (location: string, name: string) => ({ code: "spec_format", location, message: expect.stringContaining(name) });

  it.each<{ name: string; platform: Platform; method?: string; template: string; items: string; expected: unknown[] }>([
    { name: "a path item with a hyphen", platform: "aws-lambda", template: "/s/{a-b}", items: pathItem("a-b"), expected: [problem("input.path.a-b", "a-b")] },
    { name: "a path item that starts with a digit", platform: "aws-lambda", template: "/s/{1a}", items: pathItem("1a"), expected: [problem("input.path.1a", "1a")] },
    { name: "a header name with an at sign", platform: "aws-lambda", template: "/s", items: headerItems("X@Y"), expected: [problem("input.header.X@Y", "X@Y")] },
    { name: "the later of two header names that differ in case", platform: "aws-lambda", template: "/s", items: headerItems("X-Id", "x-id"), expected: [problem("input.header.x-id", "x-id")] },
    { name: "a path item with a hyphen for Azure Functions", platform: "azure-functions", template: "/s/{a-b}", items: pathItem("a-b"), expected: [problem("input.path.a-b", "a-b")] },
    { name: "the method TRACE for Azure Functions", platform: "azure-functions", method: "TRACE", template: "/s", items: headerItems("X-Id"), expected: [problem("method", "other than TRACE")] },
    { name: "a body of a GET endpoint for Azure Functions", platform: "azure-functions", method: "GET", template: "/s", items: bodyItem, expected: [problem("input.body", "GET or HEAD")] },
    { name: "a body of a HEAD endpoint for Azure Functions", platform: "azure-functions", method: "HEAD", template: "/s", items: bodyItem, expected: [problem("input.body", "GET or HEAD")] },
  ])("returns the problem of $name", ({ platform, method, template, items, expected }) => {
    expect(requests.handlerProblems(specOf(template, items, method), platform)).toEqual(expected);
  });

  it.each<{ name: string; platform: Platform; method?: string; template: string; items: string }>([
    { name: "a path item of letters, digits and an underscore", platform: "aws-lambda", template: "/s/{a_1}", items: pathItem("a_1") },
    { name: "a path item that starts with an underscore", platform: "aws-lambda", template: "/s/{_a}", items: pathItem("_a") },
    { name: "a header name of token characters", platform: "aws-lambda", template: "/s", items: headerItems("X-Id!") },
    { name: "two header names that differ", platform: "aws-lambda", template: "/s", items: headerItems("X-Ids", "X-Id") },
    { name: "the method TRACE for AWS Lambda", platform: "aws-lambda", method: "TRACE", template: "/s", items: headerItems("X-Id") },
    { name: "a body of a GET endpoint for AWS Lambda", platform: "aws-lambda", method: "GET", template: "/s", items: bodyItem },
    { name: "a body of a HEAD endpoint for AWS Lambda", platform: "aws-lambda", method: "HEAD", template: "/s", items: bodyItem },
    { name: "a GET endpoint without a body for Azure Functions", platform: "azure-functions", method: "GET", template: "/s", items: headerItems("X-Id") },
    { name: "a body of a POST endpoint for Azure Functions", platform: "azure-functions", template: "/s", items: bodyItem },
    { name: "the method OPTIONS for Azure Functions", platform: "azure-functions", method: "OPTIONS", template: "/s", items: headerItems("X-Id") },
  ])("returns no problem for $name", ({ platform, method, template, items }) => {
    expect(requests.handlerProblems(specOf(template, items, method), platform)).toEqual([]);
  });
});

const pattern = (input: Json, expected: "accept" | "reject" = "reject"): Pattern => ({ id: "sample.request/P", row: "aaa", input, expected, response: { status: 0 } });
const inputOf = (parts: { [location: string]: Json }): Json => ({ path: { id: "ab" }, query: {}, header: {}, body: { name: "x" }, ...parts });

const BASE = inputOf({});
const PATTERNS: Pattern[] = [
  pattern(BASE, "accept"),
  pattern(inputOf({ header: { "X-Token": "ab" } })),
  pattern(inputOf({ query: { limit: 1 }, body: { name: "x", mode: "a" } })),
  pattern(inputOf({ query: { limit: "z" } })),
  pattern(inputOf({ header: { "X-Token": " abc" } })),
  pattern(null),
  pattern(inputOf({ path: null })),
  pattern(BASE, "accept"),
];
const BODY = '{"name":"x"}';

describe("requestCases", () => {
  it.each([
    {
      name: "the request and the input of the accepted pattern",
      index: 0,
      expected: {
        id: "sample.request/R1",
        request: { path: { id: "ab" }, query: {}, header: {}, body: BODY },
        status: 200,
        response: "accepted",
        input: { path: { id: "ab" }, query: {}, header: {}, body: { name: "x" } },
      },
    },
    { name: "the rule response of a pattern that breaks the rule", index: 2, expected: { request: { query: { limit: "1" }, body: '{"name":"x","mode":"a"}' }, status: 409, response: "rule:mode-a" } },
    { name: "a string value of an integer item as a JSON string", index: 3, expected: { request: { query: { limit: '"z"' } }, status: 400, response: "rejected" } },
    { name: "a header name in upper case", index: 4, expected: { request: { header: { "X-TOKEN": "ab" } }, status: 400, response: "rejected" } },
    { name: "a header name in lower case", index: 5, expected: { request: { header: { "x-token": "ab" } }, status: 400, response: "rejected" } },
    { name: "an integer item with text that is no JSON", index: 6, expected: { request: { query: { limit: "abc" } }, status: 400, response: "rejected" } },
    { name: "an integer item with a JSON string", index: 7, expected: { request: { query: { limit: '"1"' } }, status: 400, response: "rejected" } },
    { name: "a string item with text that is also JSON", index: 8, expected: { request: { path: { id: "1" } }, status: 400, response: "rejected" } },
    { name: "an unknown query parameter", index: 9, expected: { request: { query: { apitool_unknown: "abc" } }, status: 200, response: "accepted" } },
    { name: "an unknown header", index: 10, expected: { request: { header: { "X-Apitool-Unknown": "abc" } }, status: 200, response: "accepted" } },
    { name: "a request without a body", index: 11, expected: { request: { body: null }, status: 400, response: "rejected" } },
    { name: "a request with an empty body text", index: 12, expected: { request: { body: "" }, status: 400, response: "rejected" } },
    { name: "a body that is no JSON", index: 13, expected: { request: { body: "{" }, status: 400, response: "rejected" } },
    { name: "a body that is a JSON array", index: 14, expected: { request: { body: "[]" }, status: 400, response: "rejected" } },
    { name: "the base body marked Base64", index: 15, expected: { request: { body: BODY }, base64: true, status: 200, response: "accepted" } },
    {
      name: "the rule pattern without its first required item",
      index: 16,
      expected: { request: { path: {}, query: { limit: "1" }, body: '{"name":"x","mode":"a"}' }, status: 400, response: "rejected" },
    },
    { name: "the rejected header text under a header name of the same length that no spec item has", index: 17, expected: { request: { header: { "X-Tokex": "ab" } }, status: 200, response: "accepted" } },
    {
      name: "the rule pattern with a header text that breaks the schema of its item",
      index: 18,
      expected: { request: { path: { id: "ab" }, query: { limit: "1" }, header: { "X-Token": "ab" }, body: '{"name":"x","mode":"a"}' }, status: 400, response: "rejected" },
    },
    { name: "the base body after a byte order mark", index: 19, expected: { request: { body: `﻿${BODY}` }, status: 400, response: "rejected" } },
  ])("returns $name", ({ index, expected }) => {
    expect(requests.requestCases(SAMPLE, PATTERNS)[index]).toMatchObject(expected);
  });

  it.each([
    { name: "the patterns that can be sent and the wire cases, in order", expected: 20 },
  ])("returns $name", ({ expected }) => {
    expect(requests.requestCases(SAMPLE, PATTERNS).map((entry) => entry.id)).toEqual(Array.from({ length: expected }, (_, index) => `sample.request/R${index + 1}`));
  });

  it.each([
    { name: "no response key for a rejected case", index: 1, key: "input", expected: false },
    { name: "no base64 key for a case that is not marked", index: 0, key: "base64", expected: false },
    { name: "the base64 key of the marked case", index: 15, key: "base64", expected: true },
  ])("returns $name", ({ index, key, expected }) => {
    expect(key in (requests.requestCases(SAMPLE, PATTERNS)[index] as object)).toBe(expected);
  });

  it.each([
    { name: "a header text with a leading space", input: inputOf({ header: { "X-Token": " abc" } }), expected: 0 },
    { name: "a header text with a trailing space", input: inputOf({ header: { "X-Token": "abc " } }), expected: 0 },
    { name: "an empty header text", input: inputOf({ header: { "X-Token": "" } }), expected: 0 },
    { name: "a header text with a character past ASCII", input: inputOf({ header: { "X-Token": "あああ" } }), expected: 0 },
    { name: "a header text with an inner space", input: inputOf({ header: { "X-Token": "a b" }, body: {} }), expected: 1 },
    { name: "a path text with a lone surrogate", input: inputOf({ path: { id: "\ud800" } }), expected: 0 },
    { name: "a path location that is no object", input: inputOf({ path: null }), expected: 0 },
    { name: "an input that is no object", input: "abc", expected: 0 },
  ])("sends $name as $expected cases", ({ input, expected }) => {
    expect(requests.requestCases(SAMPLE, [pattern(input)])).toHaveLength(expected);
  });

  it.each([
    { name: "a string value of a string item as it is", input: inputOf({ header: { "X-Token": "abc" }, body: {} }), expected: wire({ path: { id: "ab" }, header: { "X-Token": "abc" }, body: "{}" }) },
    { name: "a number value of an integer item as JSON", input: inputOf({ query: { limit: 5 }, body: {} }), expected: wire({ path: { id: "ab" }, query: { limit: "5" }, body: "{}" }) },
    { name: "an array value of an array item as JSON", input: inputOf({ query: { tags: ["a"] }, body: {} }), expected: wire({ path: { id: "ab" }, query: { tags: '["a"]' }, body: "{}" }) },
    { name: "a number value of a string item as JSON", input: inputOf({ path: { id: 12 }, body: {} }), expected: wire({ path: { id: "12" }, body: "{}" }) },
    { name: "no body for an input without the body key", input: { path: { id: "ab" }, query: {}, header: {} }, expected: wire({ path: { id: "ab" }, body: null }) },
    { name: "a null body as the text null", input: inputOf({ body: null }), expected: wire({ path: { id: "ab" }, body: "null" }) },
  ])("sends $name", ({ input, expected }) => {
    expect(requests.requestCases(SAMPLE, [pattern(input)])[0]?.request).toEqual(expected);
  });

  it.each([
    { name: "one case for two rejected patterns with the same request", patterns: [pattern(inputOf({ body: {} })), pattern(inputOf({ body: {} }))], expected: 1 },
    { name: "no case for no pattern", patterns: [], expected: 0 },
  ])("returns $name", ({ patterns, expected }) => {
    expect(requests.requestCases(SAMPLE, patterns)).toHaveLength(expected);
  });
});

const SAMPLED = parseSpec(`endpoint: sample.bodies
method: POST
path: /bodies
input:
  body:
    a: { required: true, schema: { type: string } }
    b: { required: false, schema: { type: string } }
rules:
  - id: mode-a
    when: { a: x }
    forbid: [b]
    response: { status: 409, schema: { type: string, enum: [y] } }
output:
  accepted: { status: 200, schema: { type: string, enum: [x] } }
  rejected: { status: 400, schema: { type: object } }
`);

describe("requestsJson", () => {
  it.each([
    { name: "the sample of each response the spec defines", spec: SAMPLED, expected: { accepted: "x", rejected: {}, "rule:mode-a": "y" } },
    { name: "no rule key for a spec without a rule response", spec: BODY_ONLY, expected: { accepted: {}, rejected: {}, "rule:no-coupon-for-free": {}, "rule:company-for-pro": {} } },
  ])("returns $name", ({ spec, expected }) => {
    expect(JSON.parse(requests.requestsJson(spec, [])).responses).toEqual(expected);
  });

  it.each([
    { name: "the cases of the patterns after the responses", expected: ["responses", "cases"] },
  ])("returns $name", ({ expected }) => {
    expect(Object.keys(JSON.parse(requests.requestsJson(SAMPLE, PATTERNS)))).toEqual(expected);
  });

  it.each([
    { name: "a final newline", expected: true },
  ])("writes $name", ({ expected }) => {
    expect(requests.requestsJson(SAMPLE, PATTERNS).endsWith("}\n")).toBe(expected);
  });
});

const TYPED = parseSpec(`endpoint: sample.typed
method: GET
path: /typed/{id}
input:
  path:
    id: { required: true, schema: { type: integer } }
  query:
    count: { required: false, schema: { type: integer } }
    code: { required: false, schema: { type: string, enum: [a, b] } }
    note: { required: false, schema: { type: string } }
${OUTPUT}`);

const TYPED_PATTERNS: Pattern[] = [pattern({ path: { id: 1 }, query: { code: "a", note: "x" } }, "accept")];

describe("requestCases for the items that a reader of JSON would change", () => {
  const typedCases = requests.requestCases(TYPED, TYPED_PATTERNS);
  const queryCase = (name: string, text: string) => typedCases.find((entry) => entry.request.query[name] === text);

  it.each([
    { name: "an optional integer item with text that is no JSON, after a required first integer item", item: "count", text: "abc", response: "rejected" },
    { name: "a string item with the JSON string of its accepted value", item: "code", text: '"a"', response: "rejected" },
    { name: "a string item with text that is also JSON and that its schema rejects", item: "code", text: "1", response: "rejected" },
    { name: "a string item with text that is also JSON and that its schema accepts", item: "note", text: "1", response: "accepted" },
  ])("returns a case for $name", ({ item, text, response }) => {
    expect(queryCase(item, text)).toMatchObject({ response, status: response === "accepted" ? 200 : 400 });
  });

  it.each([
    { name: "a string item that takes the JSON string of its value as text", item: "note", text: '"x"' },
  ])("returns no case for $name", ({ item, text }) => {
    expect(queryCase(item, text)).toBeUndefined();
  });
});

const responseOf = (schema: string) =>
  parseSpec(`endpoint: sample.written
method: GET
path: /written
output:
  accepted: { status: 200, schema: ${schema} }
  rejected: { status: 400, schema: { type: object } }
`);

describe("requestsJson response samples", () => {
  it.each([
    {
      name: "null under a required nullable property",
      schema: "{ type: object, required: [a, b], properties: { a: { type: string, nullable: true }, b: { type: integer, minimum: 2 }, c: { type: string, nullable: true } } }",
      expected: { a: null, b: 2 },
    },
    { name: "null under a required property of the type any", schema: "{ type: object, required: [a], properties: { a: { type: any } } }", expected: { a: null } },
    { name: "one key in a map", schema: "{ type: object, additionalProperties: { type: integer, minimum: 3 } }", expected: { additional: 3 } },
    {
      name: "one key in a map under an optional property",
      schema: "{ type: object, properties: { m: { type: object, additionalProperties: { type: boolean } }, n: { type: string } } }",
      expected: { m: { additional: true } },
    },
    {
      name: "a map key beside the declared name additional",
      schema: "{ type: object, required: [additional], properties: { additional: { type: string } }, additionalProperties: { type: boolean } }",
      expected: { additional: "a", additional_: true },
    },
    {
      name: "the written forms inside an array element",
      schema: "{ type: array, items: { type: object, required: [a], properties: { a: { type: number, nullable: true } } } }",
      expected: [{ a: null }],
    },
    { name: "the base value for a schema without a written form", schema: "{ type: object, required: [a], properties: { a: { type: string } } }", expected: { a: "a" } },
  ])("returns $name", ({ schema, expected }) => {
    expect(JSON.parse(requests.requestsJson(responseOf(schema), [])).responses.accepted).toEqual(expected);
  });
});

describe("requestCases for a spec with other responses", () => {
  const spec = parseSpec(`endpoint: sample.others
method: POST
path: /others
input:
  body:
    a: { required: true, schema: { type: boolean } }
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 400, schema: { type: object } }
  not_found: { status: 404, schema: { type: string, enum: [abc] } }
  gone: { status: 410, schema: { type: integer, minimum: 5, maximum: 5 } }
`);
  const accepted: Pattern = { id: "sample.others/P1", row: "base", input: { body: { a: true } }, expected: "accept", response: { status: 200 } };
  const rejected: Pattern = { id: "sample.others/P2", row: "value:a:wrong-type", input: { body: { a: 1 } }, expected: "reject", reason: "type:a", response: { status: 400 } };
  const selecting = (patterns: Pattern[]) => requests.requestCases(spec, patterns).filter((entry) => entry.select !== undefined);

  it.each([
    {
      name: "one case of the first accepted request for rejected and for each other response",
      patterns: [rejected, accepted],
      expected: [
        { request: wire({ body: '{"a":true}' }), status: 400, response: "accepted", select: "rejected", input: { body: { a: true } } },
        { request: wire({ body: '{"a":true}' }), status: 404, response: "accepted", select: "not_found", input: { body: { a: true } } },
        { request: wire({ body: '{"a":true}' }), status: 410, response: "accepted", select: "gone", input: { body: { a: true } } },
      ],
    },
    { name: "no case that selects a response without an accepted request", patterns: [rejected], expected: [] },
  ])("returns $name", ({ patterns, expected }) => {
    expect(selecting(patterns).map(({ id: _id, ...rest }) => rest)).toEqual(expected);
  });

  it("numbers the cases that select a response after every other case", () => {
    const cases = requests.requestCases(spec, [accepted]);

    expect(cases.slice(-3).map((entry) => [entry.id, entry.select])).toEqual([
      [`sample.others/R${cases.length - 2}`, "rejected"],
      [`sample.others/R${cases.length - 1}`, "not_found"],
      [`sample.others/R${cases.length}`, "gone"],
    ]);
  });

  it("returns the sample body of each other response after those of the other responses", () => {
    expect(JSON.parse(requests.requestsJson(spec, [])).responses).toEqual({ accepted: {}, rejected: {}, not_found: "abc", gone: 5 });
  });
});

describe("requestsJson for a spec with response headers, a response without a body and the status default", () => {
  const spec = parseSpec(`endpoint: sample.replies
method: POST
path: /replies
input:
  body:
    a: { required: true, schema: { type: boolean } }
output:
  accepted:
    status: 200
    headers:
      X-Count: { required: true, schema: { type: integer, minimum: 5, maximum: 5 } }
      X-Name: { required: false, schema: { type: string, enum: [abc] } }
    schema: { type: object }
  rejected: { status: 500, schema: { type: object } }
  gone: { status: 501 }
  failure: { status: default, schema: { type: string, enum: [def] } }
`);
  const accepted: Pattern = { id: "sample.replies/P1", row: "base", input: { body: { a: true } }, expected: "accept", response: { status: 200 } };
  const file = () => JSON.parse(requests.requestsJson(spec, [accepted]));

  it.each([
    { name: "the keys with the headers between the responses and the cases", read: () => Object.keys(file()), expected: ["responses", "headers", "cases"] },
    { name: "no sample body for the response without a body", read: () => file().responses, expected: { accepted: {}, rejected: {}, failure: "def" } },
    { name: "one sample value for each header of a response with headers", read: () => file().headers, expected: { accepted: { "X-Count": 5, "X-Name": "abc" } } },
    {
      name: "the first status from 500 that no response has for the response with the status default",
      read: () => file().cases.filter((entry: requests.RequestCase) => entry.select !== undefined).map((entry: requests.RequestCase) => [entry.select, entry.status]),
      expected: [
        ["rejected", 500],
        ["gone", 501],
        ["failure", 502],
      ],
    },
  ])("returns $name", ({ read, expected }) => {
    expect(read()).toEqual(expected);
  });
});

describe("requestCases for a spec without another response", () => {
  it.each([
    { name: "a spec whose callbacks return a body", spec: SAMPLE },
    { name: "a spec with rule responses", spec: BODY_ONLY },
  ])("returns no case that selects a response for $name", ({ spec }) => {
    expect(requests.requestCases(spec, PATTERNS).filter((entry) => entry.select !== undefined)).toEqual([]);
  });
});

const STYLED = parseSpec(`endpoint: sample.styles
method: GET
path: /styles
input:
  query:
    ids: { required: false, style: form, schema: { type: array, items: { type: integer } } }
    tags: { required: false, style: csv, schema: { type: array, items: { type: string } } }
    filter: { required: false, style: deepObject, schema: { type: object, properties: { status: { type: string }, limit: { type: integer } } } }
    expand: { required: false, style: deepObject, schema: { type: array, nullable: true, items: { type: string } } }
    page: { required: false, schema: { type: integer } }
${OUTPUT}`);

describe("decodeRequest for query items with a style", () => {
  const query = (pairs: requests.WireRequest["query"]): requests.WireRequest => wire({ query: pairs });

  it.each<{ name: string; request: requests.WireRequest; expected: Json }>([
    { name: "one element for each text of a form item", request: query({ ids: ["1", "2"] }), expected: { ids: [1, 2] } },
    { name: "one element for a form item with one text", request: query({ ids: "1" }), expected: { ids: [1] } },
    { name: "the text of an element that is no JSON", request: query({ ids: ["a"] }), expected: { ids: ["a"] } },
    { name: "the elements of a csv item between its commas", request: query({ tags: "a,b" }), expected: { tags: ["a", "b"] } },
    { name: "an empty array for the empty text of a csv item", request: query({ tags: "" }), expected: { tags: [] } },
    { name: "a string element of a csv item as received", request: query({ tags: "1" }), expected: { tags: ["1"] } },
    { name: "the properties of a deepObject item by their schemas", request: query({ "filter[status]": "1", "filter[limit]": "2" }), expected: { filter: { status: "1", limit: 2 } } },
    { name: "the elements of a deepObject array", request: query({ "expand[]": ["a", "b"] }), expected: { expand: ["a", "b"] } },
    { name: "the first text for a deepObject item that the rule cannot read", request: query({ "filter[status]": ["a", "b"] }), expected: { filter: "a" } },
    { name: "an item without a style beside the styled ones as JSON", request: query({ page: "3", ids: ["1"] }), expected: { ids: [1], page: 3 } },
    { name: "no item for a query without its text", request: query({ other: "1" }), expected: {} },
  ])("returns $name", ({ request, expected }) => {
    expect(requests.decodeRequest(STYLED, request)).toEqual({ query: expected });
  });
});

const FORM = parseSpec(`endpoint: sample.form
method: POST
path: /form
requestContentType: application/x-www-form-urlencoded
input:
  body:
    name: { required: true, schema: { type: string } }
    count: { required: false, schema: { type: integer } }
    holder: { required: false, schema: { type: object, properties: { text: { type: string } } } }
    rows: { required: false, schema: { type: array, items: { type: integer } } }
${OUTPUT}`);

describe("decodeRequest for a form body", () => {
  it.each<{ name: string; body: string | null; expected: Json }>([
    { name: "a string field as received and an integer field as JSON", body: "name=1&count=2", expected: { body: { name: "1", count: 2 } } },
    { name: "a space for a plus sign and a character for its percent sequence", body: "name=a+b%E3%81%82", expected: { body: { name: "a b\u3042" } } },
    { name: "a property of an object field", body: "name=a&holder%5Btext%5D=1", expected: { body: { name: "a", holder: { text: "1" } } } },
    { name: "the elements of an array field", body: "name=a&rows[]=1&rows[]=2", expected: { body: { name: "a", rows: [1, 2] } } },
    { name: "an empty object for an empty body", body: "", expected: { body: {} } },
    { name: "an empty object for a request without a body", body: null, expected: { body: {} } },
    { name: "no body for a broken percent sequence", body: "name=%zz", expected: {} },
    { name: "no body for a field written twice", body: "name=a&name=b", expected: {} },
    { name: "no body for an index after a gap", body: "name=a&rows[1]=1", expected: {} },
  ])("returns $name", ({ body, expected }) => {
    expect(requests.decodeRequest(FORM, wire({ body }))).toEqual(expected);
  });
});

describe("requestCases for query items with a style", () => {
  const accepted: Pattern = { id: "sample.styles/P1", row: "base", input: { query: { ids: [1, 2], tags: ["a", "b"], filter: { status: "open", limit: 5 }, expand: ["x"], page: 3 } }, expected: "accept", response: { status: 200 } };
  const cases = (patterns: Pattern[]) => requests.requestCases(STYLED, patterns);

  it("writes each item of a pattern in its style", () => {
    expect(cases([accepted])[0]?.request.query).toEqual({ ids: ["1", "2"], tags: "a,b", "filter[status]": "open", "filter[limit]": "5", "expand[]": "x", page: "3" });
  });

  it.each([
    { name: "an empty array under the style form", input: { query: { ids: [] } } },
    { name: "an element with a comma under the style csv", input: { query: { tags: ["a,b"] } } },
    { name: "an empty object under the style deepObject", input: { query: { filter: {} } } },
  ])("returns no case for a pattern with $name", ({ input }) => {
    expect(cases([{ ...accepted, input }])).toEqual([]);
  });

  it.each([
    { name: "the empty text of a csv item", holds: (query: requests.WireRequest["query"]) => query.tags === "", expected: { tags: [] } },
    { name: "a place of a deepObject item written twice", holds: (query: requests.WireRequest["query"]) => Object.hasOwn(query, "filter[apitool_x]"), expected: { filter: "open" } },
    { name: "the text null for a nullable deepObject item", holds: (query: requests.WireRequest["query"]) => query.expand === "null", expected: { expand: null } },
  ])("returns a case with $name", ({ holds, expected }) => {
    const found = cases([accepted]).find((entry) => holds(entry.request.query));

    expect(requests.decodeRequest(STYLED, found?.request ?? wire({}))).toMatchObject({ query: expected });
  });

  const whole = { status: "a", limit: 0 };

  it.each([
    { name: "a name with a bracket before the form", key: "apitool]filter[status]", expected: { filter: whole } },
    { name: "a name with text after the form", key: "filter[status]apitool", expected: { filter: whole } },
    { name: "a property under a place that holds a text", key: "filter[status][apitool_x]", expected: { filter: "a" } },
    { name: "the index 1 under an object", key: "filter[1]", expected: { filter: "a" } },
    { name: "a step with a leading zero under an object", key: "filter[01]", expected: { filter: { ...whole, "01": "1" } } },
    { name: "an object at a place outside the schemas", key: "filter[apitool_u][apitool_v]", expected: { filter: { ...whole, apitool_u: { apitool_v: "1" } } } },
    { name: "an array at a place outside the schemas", key: "filter[apitool_u][]", expected: { filter: { ...whole, apitool_u: ["1"] } } },
    { name: "an index after a gap", key: "expand[99]", expected: { expand: "a" } },
  ])("returns a case with $name", ({ key, expected }) => {
    const found = cases([accepted]).find((entry) => Object.hasOwn(entry.request.query, key));

    expect(requests.decodeRequest(STYLED, found?.request ?? wire({}))).toMatchObject({ query: expected });
  });

  const expandKeys = (query: requests.WireRequest["query"]): string => Object.keys(query).filter((key) => key.startsWith("expand")).join();

  it.each([
    { name: "the whole value as one JSON text", holds: (query: requests.WireRequest["query"]) => query.filter === '{"status":"a","limit":0}', expected: { filter: whole } },
    { name: "a property under an array", holds: (query: requests.WireRequest["query"]) => query["expand[apitool_x]"] === "1", expected: { expand: "a" } },
    { name: "the elements under their indices in reverse order", holds: (query: requests.WireRequest["query"]) => expandKeys(query) === "expand[1],expand[0]", expected: { expand: ["a", "a"] } },
    { name: "the last element under empty brackets after an index", holds: (query: requests.WireRequest["query"]) => expandKeys(query) === "expand[0],expand[]", expected: { expand: ["a", "a"] } },
  ])("returns a case with $name", ({ holds, expected }) => {
    const found = cases([accepted]).find((entry) => holds(entry.request.query));

    expect(requests.decodeRequest(STYLED, found?.request ?? wire({}))).toMatchObject({ query: expected });
  });
});

describe("requestCases for a form body", () => {
  const accepted: Pattern = { id: "sample.form/P1", row: "base", input: { body: { name: "x", count: 2, holder: { text: "y" }, rows: [1, 2] } }, expected: "accept", response: { status: 200 } };
  const bodies = (patterns: Pattern[]) => requests.requestCases(FORM, patterns).map((entry) => entry.request.body);
  const base = "name=x&count=2&holder%5Btext%5D=y&rows%5B%5D=1&rows%5B%5D=2";

  it("writes the body of a pattern as form text", () => {
    expect(bodies([accepted])[0]).toBe(base);
  });

  it.each([
    { name: "every array element under its index", expected: "name=x&count=2&holder%5Btext%5D=y&rows%5B0%5D=1&rows%5B1%5D=2" },
    { name: "a space as a plus sign beside a percent sequence", expected: "name=a+b%C3%A9&count=2&holder%5Btext%5D=y&rows%5B%5D=1&rows%5B%5D=2" },
    { name: "a broken percent sequence", expected: `${base}&apitool_x=%zz` },
    { name: "a field written twice", expected: `${base}&apitool_x=1&apitool_x=2` },
    { name: "an index after a gap", expected: `${base}&apitool_x[1]=a` },
    { name: "a field of two kinds", expected: `${base}&apitool_x[a]=1&apitool_x[]=2` },
  ])("returns a case with $name", ({ expected }) => {
    expect(bodies([accepted])).toContain(expected);
  });

  it.each([
    { name: "null", input: { body: { name: "x", count: null } } },
    { name: "an empty array", input: { body: { name: "x", rows: [] } } },
    { name: "an empty object", input: { body: { name: "x", holder: {} } } },
    { name: "a property name with a bracket", input: { body: { name: "x", holder: { "a[": "y" } } } },
  ])("returns no case for a pattern whose body has $name", ({ input }) => {
    expect(bodies([{ ...accepted, input }])).toEqual([]);
  });

  it.each([
    { name: "the rejected response for a body that the rule cannot read", body: `${base}&apitool_x=%zz`, expected: 400 },
    { name: "the accepted response for a body with every element under its index", body: "name=x&count=2&holder%5Btext%5D=y&rows%5B0%5D=1&rows%5B1%5D=2", expected: 200 },
  ])("returns $name", ({ body, expected }) => {
    expect(requests.requestCases(FORM, [accepted]).find((entry) => entry.request.body === body)?.status).toBe(expected);
  });

  const full = "name=a&count=0&holder%5Btext%5D=a&rows%5B%5D=0&rows%5B%5D=0";
  const indexed = "name=a&count=0&holder%5Btext%5D=a&rows%5B0%5D=0&rows%5B1%5D=0";

  it.each([
    { name: "accepted for a body with each place of the items", body: full, expected: 200 },
    { name: "accepted for the pairs in reverse order", body: "rows%5B1%5D=0&rows%5B0%5D=0&holder%5Btext%5D=a&count=0&name=a", expected: 200 },
    { name: "accepted for a name with a bracket before the form", body: `${full}&apitool%5Dholder%5Btext%5D=1`, expected: 200 },
    { name: "accepted for a name with text after the form", body: `${full}&holder%5Btext%5Dapitool=1`, expected: 200 },
    { name: "rejected for a property under a place that holds a text", body: `${indexed}&name%5Bapitool_x%5D=1`, expected: 400 },
    { name: "rejected for a property 2 steps under a place that holds a text", body: `${indexed}&name%5Bapitool_x%5D%5Bapitool_y%5D=1`, expected: 400 },
    { name: "rejected for a place written twice", body: `${indexed}&name=a`, expected: 400 },
    { name: "rejected for the index 1 under an object", body: `${full}&holder%5B1%5D=1`, expected: 400 },
    { name: "rejected for the index 10 under an object", body: `${full}&holder%5B10%5D=1`, expected: 400 },
    { name: "accepted for a step with a leading zero under an object", body: `${full}&holder%5B01%5D=1`, expected: 200 },
    { name: "accepted for a step of a digit and a letter under an object", body: `${full}&holder%5B1a%5D=1`, expected: 200 },
    { name: "accepted for an object at a place outside the schemas", body: `${full}&holder%5Bapitool_u%5D%5Bapitool_v%5D=1`, expected: 200 },
    { name: "accepted for an array at a place outside the schemas", body: `${full}&holder%5Bapitool_u%5D%5B%5D=1`, expected: 200 },
    { name: "accepted for an object field as one JSON text", body: "name=a&count=0&rows%5B0%5D=0&rows%5B1%5D=0&holder=%7B%22text%22%3A%22a%22%7D", expected: 200 },
    { name: "accepted for an array field as one JSON text", body: "name=a&count=0&holder%5Btext%5D=a&rows=%5B0%2C0%5D", expected: 200 },
    { name: "rejected for a property under an array", body: `${full}&rows%5Bapitool_x%5D=1`, expected: 400 },
    { name: "rejected for an index after a gap in an array of the items", body: `${full}&rows%5B99%5D=1`, expected: 400 },
    { name: "accepted for the last element under empty brackets after an index", body: "name=a&count=0&holder%5Btext%5D=a&rows%5B0%5D=0&rows%5B%5D=0", expected: 200 },
    { name: "accepted for a field with an empty name", body: `${full}&=1`, expected: 200 },
    { name: "rejected for 2 fields with an empty name", body: `${full}&=1&=2`, expected: 400 },
    { name: "accepted for 2 empty parts between pairs", body: full.replace("&", "&&&"), expected: 200 },
    { name: "accepted for a part without an equals sign", body: "count=0&holder%5Btext%5D=a&rows%5B%5D=0&rows%5B%5D=0&name", expected: 200 },
  ])("returns a case $name", ({ body, expected }) => {
    expect(requests.requestCases(FORM, [accepted]).find((entry) => entry.request.body === body)?.status).toBe(expected);
  });

  it("returns the empty text for a field written without an equals sign", () => {
    expect(requests.decodeRequest(FORM, wire({ body: "count=0&name" }))).toMatchObject({ body: { name: "", count: 0 } });
  });
});

describe("requestsJson of a response with a definition that refers to itself", () => {
  const recursive = (folder: string) =>
    parseSpec(`endpoint: sample.check\nmethod: GET\npath: /sample\ndefinitions:\n  Folder: ${folder}\ninput: {}\noutput:\n  accepted: { status: 200, schema: { $ref: "#/definitions/Folder" } }\n  rejected: { status: 422, schema: { type: object } }\n`);
  const SELF = '{ $ref: "#/definitions/Folder" }';

  it.each([
    {
      name: "the written form down to the second folder",
      folder: `{ type: object, required: [note], properties: { note: { type: string, nullable: true }, children: { type: array, items: ${SELF} } } }`,
      expected: { note: null, children: [{ note: null, children: [] }] },
    },
    {
      name: "the base value for a definition without a written form",
      folder: `{ type: object, required: [name], properties: { name: { type: string }, children: { type: array, items: ${SELF} } } }`,
      expected: { name: "a" },
    },
  ])("returns $name", ({ folder, expected }) => {
    expect(JSON.parse(requests.requestsJson(recursive(folder), [])).responses.accepted).toEqual(expected);
  });
});

describe("requestCases for a form body with a definition that refers to itself", () => {
  const spec = parseSpec(`endpoint: sample.form
method: POST
path: /sample
requestContentType: application/x-www-form-urlencoded
definitions:
  Folder: { type: object, properties: { name: { type: string }, children: { type: array, items: { $ref: "#/definitions/Folder" } } } }
input:
  body:
    folder: { required: true, schema: { $ref: "#/definitions/Folder" } }
${OUTPUT}`);
  const accepted: Pattern = { id: "sample.form/P1", row: "base", input: { body: { folder: { name: "x" } } }, expected: "accept", response: { status: 200 } };

  it("returns a case with each place of the definition down to the second folder", () => {
    const body = "folder%5Bname%5D=a&folder%5Bchildren%5D%5B0%5D%5Bname%5D=a&folder%5Bchildren%5D%5B1%5D%5Bname%5D=a";
    expect(requests.requestCases(spec, [accepted]).find((entry) => entry.request.body === body)?.status).toBe(200);
  });
});

describe("requestsJson for a response with patternProperties", () => {
  it("returns a sample body with one key under the sample name of the pattern", () => {
    const spec = parseSpec(`endpoint: sample.check
method: GET
path: /sample
output:
  accepted: { status: 200, schema: { type: object, patternProperties: { "^x-": { type: integer, minimum: 3 } } } }
  rejected: { status: 422, schema: { type: object } }
`);

    expect(JSON.parse(requests.requestsJson(spec, [])).responses.accepted).toEqual({ "x-": 3 });
  });
});

const COOKIED = parseSpec(`endpoint: sample.check
method: GET
path: /sample
input:
  cookie:
    count: { required: false, schema: { type: integer } }
    name: { required: false, schema: { type: string } }
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);

describe("decodeRequest for the location cookie", () => {
  const cookie = (text: string, header = "Cookie"): requests.WireRequest => ({ path: {}, query: {}, header: { [header]: text }, body: null });

  it.each<{ name: string; request: requests.WireRequest; expected: Json }>([
    { name: "an integer cookie read as JSON and a string cookie as received", request: cookie("count=1; name=1"), expected: { count: 1, name: "1" } },
    { name: "no item for a request without the header", request: { path: {}, query: {}, header: {}, body: null }, expected: {} },
    { name: "the cookies of a header named in lower case", request: cookie("count=1", "cookie"), expected: { count: 1 } },
    { name: "the cookies between semicolons without spaces", request: cookie("count=1;name=a"), expected: { count: 1, name: "a" } },
    { name: "the cookies without the spaces and tabs around them", request: cookie(" count=1 ;\tname=a\t"), expected: { count: 1, name: "a" } },
    { name: "a space inside a text as received", request: cookie("name=a b"), expected: { name: "a b" } },
    { name: "the last text of a name written twice", request: cookie("count=1; count=2"), expected: { count: 2 } },
    { name: "no item for a part without an equals sign", request: cookie("count; name"), expected: {} },
    { name: "the empty text for a part that ends with its equals sign", request: cookie("name="), expected: { name: "" } },
    { name: "the text after the first equals sign", request: cookie("name=a=b"), expected: { name: "a=b" } },
    { name: "the quotes around a text as received", request: cookie('name="a"'), expected: { name: '"a"' } },
    { name: "a percent sequence as received", request: cookie("name=%41"), expected: { name: "%41" } },
    { name: "no item for a name in another case", request: cookie("COUNT=1; Name=a"), expected: {} },
    { name: "an integer cookie that is no JSON as a string", request: cookie("count=abc"), expected: { count: "abc" } },
  ])("returns $name", ({ request, expected }) => {
    expect(requests.decodeRequest(COOKIED, request)).toEqual({ cookie: expected });
  });
});

describe("requestCases for the location cookie", () => {
  const spec = parseSpec(`endpoint: sample.check
method: GET
path: /sample
input:
  cookie:
    a: { required: true, schema: { type: string, minLength: 1 } }
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);
  const base: Pattern = { id: "sample.check/P1", row: "base", input: { cookie: { a: "a" } }, expected: "accept", response: { status: 200 } };
  const cases = () => requests.requestCases(spec, [base]);

  it("returns the cookies of a pattern as one Cookie header", () => {
    const [first] = requests.requestCases(spec, [{ ...base, input: { cookie: { a: "a", b: 1 } } }]);

    expect(first?.request.header).toEqual({ Cookie: "a=a; b=1" });
  });

  it.each([
    { name: "a text with a semicolon", value: "a;b" },
    { name: "a text that starts with a space", value: " a" },
    { name: "a text with a character outside ASCII", value: "\u3042" },
  ])("returns no case for a pattern with $name in a cookie", ({ value }) => {
    expect(requests.requestCases(spec, [{ ...base, input: { cookie: { a: value } } }])).toEqual([]);
  });

  it.each([
    { name: "spaces and tabs around the part", header: { Cookie: " a=a\t" }, status: 200 },
    { name: "empty parts around the cookie", header: { Cookie: ";a=a;" }, status: 200 },
    { name: "a part without an equals sign after the cookie", header: { Cookie: "a=a; apitool" }, status: 200 },
    { name: "the name alone", header: { Cookie: "a" }, status: 422 },
    { name: "another text before the text of the cookie", header: { Cookie: "a=apitool_x; a=a" }, status: 200 },
    { name: "another text after the text of the cookie", header: { Cookie: "a=a; a=apitool_x" }, status: 200 },
    { name: "an equals sign at the end of the text", header: { Cookie: "a=a=" }, status: 200 },
    { name: "quotes around the text", header: { Cookie: 'a="a"' }, status: 200 },
    { name: "a percent sequence after the text", header: { Cookie: "a=a%41" }, status: 200 },
    { name: "the name in upper case", header: { Cookie: "A=a" }, status: 422 },
    { name: "the header named in lower case", header: { cookie: "a=a" }, status: 200 },
    { name: "the empty header", header: { Cookie: "" }, status: 422 },
    { name: "no header", header: {}, status: 422 },
  ])("returns a case with $name", ({ header, status }) => {
    expect(cases().find((entry) => JSON.stringify(entry.request.header) === JSON.stringify(header))?.status).toBe(status);
  });
});

describe("decodeRequest for the item $root", () => {
  const spec = parseSpec(`endpoint: sample.check
method: POST
path: /sample
input:
  body:
    $root: { required: true, schema: { type: array, items: { type: integer } } }
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);

  it.each<{ name: string; body: string | null; expected: Json }>([
    { name: "the JSON value of the body as the value of the location", body: "[1]", expected: { body: [1] } },
    { name: "an object as the value of the location", body: '{"a":1}', expected: { body: { a: 1 } } },
    { name: "no body for a request without a body", body: null, expected: {} },
    { name: "no body for an empty body text", body: "", expected: {} },
    { name: "no body for a text that is no JSON", body: "[", expected: {} },
  ])("returns $name", ({ body, expected }) => {
    expect(requests.decodeRequest(spec, { path: {}, query: {}, header: {}, body })).toEqual(expected);
  });
});

describe("requestsJson for responses with text and bytes", () => {
  it.each([
    { name: "the Base64 text of the sample bytes for a response of bytes and a text for a text response", fixture: "response.media", expected: { accepted: "AP9h", rejected: "a" } },
    { name: "a sample of each kind in the order of the responses", fixture: "response.mixed", expected: { accepted: { id: 0 }, rejected: "a", "rule:no-note-for-raw": "a", table: "a", archive: "AP9h" } },
  ])("returns $name", ({ fixture, expected }) => {
    expect(JSON.parse(requests.requestsJson(fixtureSpec(fixture), [])).responses).toEqual(expected);
  });
});

describe("boundaryOf", () => {
  it.each([
    { name: "the boundary of a multipart type", type: "multipart/form-data; boundary=abc", expected: "abc" },
    { name: "the boundary without its quotes", type: 'multipart/form-data; boundary="a b"', expected: "a b" },
    { name: "the boundary among other parameters, without the spaces and tabs around it", type: "multipart/form-data;charset=utf-8 ;\tboundary=abc ; x=y", expected: "abc" },
    { name: "the boundary for a type and a parameter name in another case", type: "Multipart/Form-Data; BOUNDARY=aBc", expected: "aBc" },
    { name: "one quote as a boundary", type: 'multipart/form-data; boundary="', expected: '"' },
    { name: "undefined for a type without a boundary", type: "multipart/form-data", expected: undefined },
    { name: "undefined for an empty boundary", type: "multipart/form-data; boundary=", expected: undefined },
    { name: "undefined for an empty boundary in quotes", type: 'multipart/form-data; boundary=""', expected: undefined },
    { name: "undefined for a parameter whose name ends in boundary", type: "multipart/form-data; xboundary=abc", expected: undefined },
    { name: "undefined for another type", type: "multipart/mixed; boundary=abc", expected: undefined },
    { name: "undefined for a longer type name", type: "multipart/form-datax; boundary=abc", expected: undefined },
  ])("returns $name", ({ type, expected }) => {
    expect(requests.boundaryOf(type)).toBe(expected);
  });
});

describe("decodeRequest for a multipart body", () => {
  const spec = parseSpec(`endpoint: sample.check
method: POST
path: /sample
requestContentType: multipart/form-data
input:
  body:
    file: { required: false, schema: { type: string, format: binary } }
    title: { required: false, schema: { type: string } }
    size: { required: false, schema: { type: integer } }
    tags: { required: false, schema: { type: array, items: { type: integer } } }
    files: { required: false, schema: { type: array, items: { type: string, format: binary } } }
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);
  const part = (name: string, content: string, head = `Content-Disposition: form-data; name="${name}"`): string => `--b\r\n${head}\r\n\r\n${content}\r\n`;
  const END = "--b--\r\n";
  const sent = (body: string | null, more: Partial<requests.WireRequest> = {}): requests.WireRequest => ({ path: {}, query: {}, header: { "Content-Type": "multipart/form-data; boundary=b" }, body, ...more });

  it.each<{ name: string; request: requests.WireRequest; expected: Json }>([
    { name: "the text of a string part", request: sent(part("title", "1") + END), expected: { title: "1" } },
    { name: "the JSON value of a part of another type", request: sent(part("size", "5") + END), expected: { size: 5 } },
    { name: "the text of a part of another type that is no JSON", request: sent(part("size", "abc") + END), expected: { size: "abc" } },
    { name: "the Base64 text of the bytes of a part of bytes", request: sent(part("file", "aaa") + END), expected: { file: "YWFh" } },
    { name: "one element for each part of an array item", request: sent(part("tags", "1") + part("tags", "2") + END), expected: { tags: [1, 2] } },
    { name: "an array of one element for one part of an array item", request: sent(part("tags", "1") + END), expected: { tags: [1] } },
    { name: "the Base64 text of each part of an array of bytes", request: sent(part("files", "a") + part("files", "b") + END), expected: { files: ["YQ==", "Yg=="] } },
    { name: "no field for a part of another name", request: sent(part("other", "a") + part("title", "a") + END), expected: { title: "a" } },
    { name: "no field for a body without a part", request: sent(END), expected: {} },
    { name: "the content with the line end before a line that starts with two hyphens", request: sent(part("title", "a\r\n--x") + END), expected: { title: "a\r\n--x" } },
    { name: "the parts after the text before the first boundary line", request: sent(`aaa\r\n${part("title", "a")}${END}aaa`), expected: { title: "a" } },
    { name: "the part under the first header Content-Disposition, in any case", request: sent(part("", "a", 'X: y\r\ncontent-disposition: Form-Data; filename="x"; name="title"\r\nContent-Disposition: form-data; name="size"') + END), expected: { title: "a" } },
    { name: "the bytes of a body given as Base64 text", request: sent(btoa(part("file", "\u00ff") + END), { bytes: true }), expected: { file: "/w==" } },
    { name: "the header of the content type found without regard to case", request: sent(part("title", "a") + END, { header: { "CONTENT-TYPE": "multipart/form-data; boundary=b" } }), expected: { title: "a" } },
  ])("returns $name", ({ request, expected }) => {
    expect(requests.decodeRequest(spec, request)).toEqual({ body: expected });
  });

  it.each<{ name: string; request: requests.WireRequest }>([
    { name: "a request without a body", request: sent(null) },
    { name: "an empty body", request: sent("") },
    { name: "a second part of an item that is no array", request: sent(part("title", "a") + part("title", "b") + END) },
    { name: "a part of text whose bytes are no UTF-8 text", request: sent(btoa(part("title", "\u00ff") + END), { bytes: true }) },
    { name: "a request without the header of the content type", request: sent(part("title", "a") + END, { header: {} }) },
    { name: "a body with another boundary", request: sent((part("title", "a") + END).replaceAll("--b", "--c")) },
    { name: "a body without the last boundary line", request: sent(part("title", "a")) },
    { name: "a boundary line with a space after the boundary", request: sent(part("title", "a").replace("--b\r\n", "--b \r\n") + END) },
    { name: "line ends of one character", request: sent((part("title", "a") + END).replaceAll("\r\n", "\n")) },
    { name: "a part without headers", request: sent(part("", "a", "") + END) },
    { name: "a part without the header Content-Disposition", request: sent(part("", "a", "Content-Type: text/plain") + END) },
    { name: "a part of another disposition than form-data", request: sent(part("", "a", 'Content-Disposition: attachment; name="title"') + END) },
    { name: "a part without a name", request: sent(part("", "a", "Content-Disposition: form-data") + END) },
    { name: "a part with a name outside quotes", request: sent(part("", "a", "Content-Disposition: form-data; name=title") + END) },
    { name: "a part with a name of one quote", request: sent(part("", "a", 'Content-Disposition: form-data; name="') + END) },
    { name: "a part whose name is no UTF-8 text", request: sent(btoa(part("\u00ff", "a") + END), { bytes: true }) },
  ])("returns no body for $name", ({ request }) => {
    expect(requests.decodeRequest(spec, request)).toEqual({});
  });
});

describe("decodeRequest for a body of bytes", () => {
  const spec = fixtureSpec("request.binary");
  const sent = (body: string | null, bytes = false): requests.WireRequest => ({ path: { name: "a" }, query: {}, header: {}, body, ...(bytes ? { bytes: true as const } : {}) });

  it.each<{ name: string; request: requests.WireRequest; expected: Json }>([
    { name: "the Base64 text of the bytes of a text body in UTF-8", request: sent("a\u00e9"), expected: { body: "YcOp" } },
    { name: "the Base64 text of a body given as bytes", request: sent("AP9h", true), expected: { body: "AP9h" } },
    { name: "no body for a request without a body", request: sent(null), expected: {} },
    { name: "no body for an empty body", request: sent(""), expected: {} },
  ])("returns $name", ({ request, expected }) => {
    expect(requests.decodeRequest(spec, request)).toEqual({ path: { name: "a" }, header: {}, ...(expected as object) });
  });
});

describe("requestCases for bodies of parts and of bytes", () => {
  const casesOf = async (name: string): Promise<requests.RequestCase[]> => {
    const spec = fixtureSpec(name);
    return requests.requestCases(spec, await buildPatterns(spec, buildMatrix(spec)));
  };

  it.each([
    { name: "the first request as bytes for a body of bytes", fixture: "request.binary", read: (cases: requests.RequestCase[]) => [cases[0]?.request.body, cases[0]?.request.bytes], expected: ["AP9h", true] },
    {
      name: "an accepted text body with the mark base64 for a body of bytes",
      fixture: "request.binary",
      read: (cases: requests.RequestCase[]) => cases.filter((entry) => entry.base64).map((entry) => [entry.request.body, entry.response, (entry.input as { body: Json }).body]),
      expected: [["a\u00e9", "accepted", "YcOp"]],
    },
    { name: "the first request as bytes for a part of bytes", fixture: "request.multipart", read: (cases: requests.RequestCase[]) => cases[0]?.request.bytes, expected: true },
    {
      name: "an accepted and a rejected text body with the mark base64 for a multipart body",
      fixture: "request.multipart",
      read: (cases: requests.RequestCase[]) => cases.filter((entry) => entry.base64).map((entry) => entry.response),
      expected: ["accepted", "rejected"],
    },
    { name: "no request of bytes with the mark base64", fixture: "request.multipart", read: (cases: requests.RequestCase[]) => cases.filter((entry) => entry.base64 && entry.request.bytes), expected: [] },
    {
      name: "the content type with the boundary on a built multipart request",
      fixture: "request.multipart",
      read: (cases: requests.RequestCase[]) => cases[0]?.request.header,
      expected: { "Content-Type": "multipart/form-data; boundary=apitool" },
    },
  ])("returns $name", async ({ fixture, read, expected }) => {
    expect(read(await casesOf(fixture))).toEqual(expected);
  });
});

describe("decodeRequest and requestsJson for integers with the format int64", () => {
  const spec = fixtureSpec("numbers.int64");
  const sent = (after: string, body: string): requests.WireRequest => ({ path: { account: "1" }, query: { after }, header: {}, body });

  it.each<{ name: string; request: requests.WireRequest; expected: Json }>([
    { name: "every digit of an integer in the text of a query item", request: sent("9223372036854775807", "{}"), expected: { path: { account: 1 }, query: { after: 9223372036854775807n }, body: {} } },
    { name: "every digit of an integer in a JSON body", request: sent("0", '{"amount":9007199254740993}'), expected: { path: { account: 1 }, query: { after: 0 }, body: { amount: 9007199254740993n } } },
  ])("returns $name", ({ request, expected }) => {
    expect(requests.decodeRequest(spec, request)).toEqual(expected);
  });

  it("writes every digit of the integers into the request case file", async () => {
    const text = requests.requestsJson(spec, await buildPatterns(spec, buildMatrix(spec)));

    expect(text).toContain('"amount": -9223372036854775808');
  });
});

describe("requestCases for a number item beside an integer with the format int64", () => {
  it("returns an accepted case whose number item carries an integer that no double holds", async () => {
    const spec = fixtureSpec("numbers.int64");
    const cases = requests.requestCases(spec, await buildPatterns(spec, buildMatrix(spec)));

    expect(cases.filter((entry) => entry.request.query.ratio === "9007199254740993").map((entry) => [entry.response, (entry.input as { query: { ratio: unknown } }).query.ratio])).toEqual([["accepted", 9007199254740993n]]);
  });
});
