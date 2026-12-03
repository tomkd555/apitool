import { Validator } from "@seriousme/openapi-schema-validator";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { parseSpec } from "../src/core/load.js";
import { buildMatrix } from "../src/core/matrix.js";
import * as docs from "../src/emit/docs.js";
import { fixtureSpec } from "./helpers.js";

const endpoints = ["conformance.cases", "edge.cases", "orders.update", "users.create"].map((name) => {
  const spec = fixtureSpec(name);
  return { spec, rows: buildMatrix(spec) };
});

describe("openapiDocument", () => {
  it.each([
    { name: "a document that passes the OpenAPI 3.1 schema", given: endpoints, expected: { valid: true, version: "3.1" } },
  ])("returns $name", async ({ given, expected }) => {
    const validator = new Validator();

    const result = await validator.validate(parse(docs.openapiDocument(given)));

    expect({ valid: result.valid, version: validator.version }).toEqual(expected);
  });

  it.each([
    {
      name: "the input, output and request examples of users.create",
      path: ["paths", "/users", "post"],
      expected: {
        operationId: "users.create",
        requestBody: {
          content: {
            "application/json": {
              schema: { properties: { age: { type: "integer", minimum: 18, maximum: 120 } }, required: ["age", "plan"] },
              examples: { P33: { summary: "rule:coupon-not-for-free:violated:coupon", value: { age: 18, plan: "free", coupon: "a" } } },
            },
          },
        },
        responses: { "201": { content: { "application/json": { schema: { required: ["id"] } } } }, "422": {} },
      },
    },
    {
      name: "the parameters and the rule response of orders.update",
      path: ["paths", "/orders/{order_id}", "put"],
      expected: {
        operationId: "orders.update",
        parameters: [{ name: "order_id", in: "path", required: true }, { name: "dry_run", in: "query" }, { name: "limit", in: "query" }, { name: "X-Request-Date", in: "header" }],
        responses: { "200": {}, "400": {}, "409": { content: { "application/json": { schema: { required: ["message"] } } } } },
      },
    },
    {
      name: "a pattern in the form the validators decide",
      path: ["paths", "/conformance", "post", "requestBody", "content", "application/json", "schema", "properties", "any_char"],
      expected: { type: "string", pattern: "^[^\\n]$" },
    },
    { name: "the operation of conformance.cases", path: ["paths", "/conformance", "post"], expected: { operationId: "conformance.cases" } },
  ])("returns $name", ({ path, expected }) => {
    const document = parse(docs.openapiDocument(endpoints));

    expect(path.reduce((node, key) => node[key], document)).toMatchObject(expected);
  });

  it.each([
    { name: "the base row in the description", expected: '| P1 | `base` | `{"body":{"age":18,"plan":"free"}}` | Accepted | 201 |' },
    {
      name: "a rule row in the description",
      expected: '| P36 | `rule:company-for-team:violated:company` | `{"body":{"age":18,"plan":"team"}}` | Rejected (`rule:company-for-team`) | 422 |',
    },
  ])("returns $name", ({ expected }) => {
    const document = parse(docs.openapiDocument(endpoints));

    expect(document.paths["/users"].post.description).toContain(expected);
  });
});

const titled = (() => {
  const spec = parseSpec(`endpoint: t.check
method: POST
path: /t
input:
  query:
    q:
      required: true
      schema: { type: string, title: aaa }
  body:
    b:
      required: true
      schema: { type: object, title: bbb, properties: { c: { type: integer, title: "c|c", minimum: 1 } }, required: [c] }
    n:
      required: true
      schema: { type: integer, minimum: 1 }
    t:
      required: false
      schema: { type: array, items: { type: boolean, title: ddd } }
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);
  return [{ spec, rows: buildMatrix(spec) }];
})();

describe("openapiDocument titles", () => {
  it.each([
    { name: "an item under query", path: ["paths", "/t", "post", "parameters", 0, "schema"], expected: { type: "string", title: "aaa" } },
    { name: "an item of the body", path: ["paths", "/t", "post", "requestBody", "content", "application/json", "schema", "properties", "b"], expected: { type: "object", title: "bbb" } },
    {
      name: "a property of a body item",
      path: ["paths", "/t", "post", "requestBody", "content", "application/json", "schema", "properties", "b", "properties", "c"],
      expected: { type: "integer", title: "c|c", minimum: 1 },
    },
    {
      name: "an array element",
      path: ["paths", "/t", "post", "requestBody", "content", "application/json", "schema", "properties", "t", "items"],
      expected: { type: "boolean", title: "ddd" },
    },
  ])("writes the title of $name", ({ path, expected }) => {
    const document = parse(docs.openapiDocument(titled));

    expect(path.reduce((node: any, key) => node[key], document)).toMatchObject(expected);
  });

  it.each([
    { name: "a body item without a title", path: ["paths", "/t", "post", "requestBody", "content", "application/json", "schema", "properties", "n"] },
  ])("leaves out the title of $name", ({ path }) => {
    const document = parse(docs.openapiDocument(titled));

    expect(path.reduce((node: any, key) => node[key], document)).not.toHaveProperty("title");
  });
});

describe("markdownDocument", () => {
  it.each([
    { name: "a title as the last cell of an item", expected: "| `q` | query | required | string |  | `aaa` |" },
    { name: "a title as the last cell of an object item", expected: "| `b` | body | required | object |  | `bbb` |" },
    { name: "an escaped pipe in the title of a property", expected: "| `b.c` | body | required | integer | at least 1 | `c\\|c` |" },
    { name: "the title of an array element", expected: "| `t[]` | body |  | boolean |  | `ddd` |" },
    { name: "an empty last cell for an item without a title", expected: "| `n` | body | required | integer | at least 1 |  |" },
    { name: "the Title header", expected: "| Item | Location | Required | Type | Values | Title |" },
  ])("returns $name", ({ expected }) => {
    expect(docs.markdownDocument(titled)).toContain(expected);
  });

  it.each([
    { name: "a heading per endpoint", expected: "## orders.update" },
    { name: "an item with its values and whether it is required", expected: "| `age` | body | required | integer | at least 18, at most 120 |" },
    { name: "a property as an item of its own", expected: "| `address.city` | body | required | string | length at least 1 |" },
    { name: "a rule with its condition and items", expected: '| `coupon-not-for-free` | `plan` is `"free"` |  | `coupon` | 422 |' },
    { name: "a row of the pattern table", expected: '| P2 | `missing:age` | `{"body":{"plan":"free"}}` | Rejected (`required:age`) | 422 |' },
  ])("returns $name", ({ expected }) => {
    expect(docs.markdownDocument(endpoints)).toContain(expected);
  });
});
