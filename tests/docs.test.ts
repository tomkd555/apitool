import { Validator } from "@seriousme/openapi-schema-validator";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { parseSpec } from "../src/core/load.js";
import { buildMatrix } from "../src/core/matrix.js";
import * as docs from "../src/emit/docs.js";
import { fixtureSpec, fixtureText } from "./helpers.js";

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

  it("writes a value that 2 examples hold in full at both places", () => {
    expect(docs.openapiDocument(endpoints)).not.toMatch(/: [&*]a[0-9]+$/m);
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

const listing = (platform: string) => {
  const spec = parseSpec(`endpoint: l.check
method: GET
path: /l
${platform}input:
  query:
    tags:
      required: false
      schema: { type: array, items: { type: string } }
    filter:
      required: false
      schema: { type: object, properties: { a: { type: string } } }
    limit:
      required: false
      schema: { type: integer, minimum: 1 }
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);
  return [{ spec, rows: buildMatrix(spec) }];
};

describe("openapiDocument parameters of a spec with a platform", () => {
  const parameter = (platform: string, index: number) => parse(docs.openapiDocument(listing(platform))).paths["/l"].get.parameters[index];

  it.each([
    { name: "an array parameter as a media type", platform: "platform: aws-lambda\n", index: 0, expected: ["content", "in", "name", "required"] },
    { name: "an object parameter as a media type", platform: "platform: azure-functions\n", index: 1, expected: ["content", "in", "name", "required"] },
    { name: "an integer parameter with its schema", platform: "platform: aws-lambda\n", index: 2, expected: ["examples", "in", "name", "required", "schema"] },
    { name: "an array parameter with its schema for a spec without a platform", platform: "", index: 0, expected: ["examples", "in", "name", "required", "schema"] },
    { name: "an array parameter with its schema for a spec with a language only", platform: "language: python\n", index: 0, expected: ["examples", "in", "name", "required", "schema"] },
  ])("returns the keys of $name", ({ platform, index, expected }) => {
    expect(Object.keys(parameter(platform, index)).sort()).toEqual(expected);
  });

  it.each([
    { name: "the schema and the examples of an array parameter", index: 0, expected: ["examples", "schema"] },
    { name: "the schema and the examples of an object parameter", index: 1, expected: ["examples", "schema"] },
  ])("returns $name in the media type", ({ index, expected }) => {
    expect(Object.keys(parameter("platform: aws-lambda\n", index).content["application/json"]).sort()).toEqual(expected);
  });

  it.each([
    { name: "the array schema inside the media type", index: 0, expected: { type: "array", items: { type: "string" } } },
    { name: "the object schema inside the media type", index: 1, expected: { type: "object", properties: { a: { type: "string" } } } },
  ])("returns $name", ({ index, expected }) => {
    expect(parameter("platform: aws-lambda\n", index).content["application/json"].schema).toMatchObject(expected);
  });

  it.each([
    { name: "a document that passes the OpenAPI 3.1 schema with a platform", platform: "platform: aws-lambda\n" },
    { name: "a document that passes the OpenAPI 3.1 schema without a platform", platform: "" },
  ])("returns $name", async ({ platform }) => {
    const result = await new Validator().validate(parse(docs.openapiDocument(listing(platform))));

    expect(result.valid).toBe(true);
  });
});

const annotated = (() => {
  const spec = parseSpec(`endpoint: n.check
method: POST
path: /n
input:
  query:
    q:
      required: false
      description: aaa
      deprecated: true
      schema: { type: integer, minimum: 1, default: 5, example: 7, description: bbb }
  body:
    b:
      required: true
      description: ccc
      schema: { type: object, properties: { c: { type: string, description: "d|d", readOnly: true, example: eee } }, default: { c: fff } }
    w:
      required: false
      schema: { type: string, writeOnly: true, deprecated: true, pattern: "^g+$" }
      examples: { valid: ggg, invalid: hhh }
    x:
      required: false
      schema: { type: string, pattern: "^g+$", example: gg }
      examples: { valid: gg, invalid: hhh }
    y:
      required: false
      schema: { type: array, items: { type: boolean }, example: [true] }
output:
  accepted: { status: 200, schema: { type: object, description: iii, example: {} } }
  rejected: { status: 422, schema: { type: object } }
`);
  return [{ spec, rows: buildMatrix(spec) }];
})();

describe("openapiDocument annotation keys", () => {
  const BODY = ["paths", "/n", "post", "requestBody", "content", "application/json", "schema", "properties"];

  it.each([
    {
      name: "the description and deprecated of an item on its parameter",
      path: ["paths", "/n", "post", "parameters", 0],
      expected: { name: "q", description: "aaa", deprecated: true },
    },
    {
      name: "the keys of a schema, with example as a member of examples",
      path: ["paths", "/n", "post", "parameters", 0, "schema"],
      expected: { type: "integer", minimum: 1, default: 5, description: "bbb", examples: [7] },
    },
    { name: "the description of a body item on its property", path: [...BODY, "b"], expected: { type: "object", description: "ccc", default: { c: "fff" } } },
    { name: "the keys of a property", path: [...BODY, "b", "properties", "c"], expected: { type: "string", description: "d|d", readOnly: true, examples: ["eee"] } },
    { name: "writeOnly and deprecated beside the example of a pattern", path: [...BODY, "w"], expected: { writeOnly: true, deprecated: true, examples: ["ggg"] } },
    { name: "one member for an example that equals the example of a pattern", path: [...BODY, "x", "examples"], expected: ["gg"] },
    { name: "the example of an array", path: [...BODY, "y"], expected: { type: "array", examples: [[true]] } },
    {
      name: "the keys of an output schema",
      path: ["paths", "/n", "post", "responses", "200", "content", "application/json", "schema"],
      expected: { type: "object", description: "iii", examples: [{}] },
    },
  ])("writes $name", ({ path, expected }) => {
    const document = parse(docs.openapiDocument(annotated));

    expect(path.reduce((node: any, key) => node[key], document)).toEqual(expect.objectContaining(expected));
  });

  it.each([
    { name: "a parameter schema", path: ["paths", "/n", "post", "parameters", 0, "schema"] },
    { name: "an object schema", path: ["paths", "/n", "post", "responses", "200", "content", "application/json", "schema"] },
  ])("leaves the example key out of $name", ({ path }) => {
    const document = parse(docs.openapiDocument(annotated));

    expect(path.reduce((node: any, key) => node[key], document)).not.toHaveProperty("example");
  });

  it.each([{ name: "a document that passes the OpenAPI 3.1 schema", given: annotated }])("returns $name", async ({ given }) => {
    const result = await new Validator().validate(parse(docs.openapiDocument(given)));

    expect(result.valid).toBe(true);
  });
});

describe("markdownDocument annotation keys", () => {
  it.each([
    { name: "the Description header", expected: "| Item | Location | Required | Type | Values | Title | Description |" },
    { name: "the description of an item in place of the one of its schema", expected: "| `q` | query | optional | integer | at least 1, default `5`, example `7`, deprecated |  | aaa |" },
    { name: "the default of an object", expected: '| `b` | body | required | object | default `{"c":"fff"}` |  | ccc |' },
    { name: "an escaped pipe in the description of a property", expected: '| `b.c` | body | optional | string | example `"eee"`, read-only |  | d\\|d |' },
    { name: "write-only and deprecated of a schema", expected: "| `w` | body | optional | string | pattern `^g+$`, write-only, deprecated |  |  |" },
  ])("returns $name", ({ expected }) => {
    expect(docs.markdownDocument(annotated)).toContain(expected);
  });

  it.each([{ name: "no Description header for a spec without a description", given: titled, expected: "| Values | Title |\n" }])("returns $name", ({ given, expected }) => {
    expect(docs.markdownDocument(given)).toContain(expected);
  });
});

const nullable = [{ spec: fixtureSpec("schema.keywords"), rows: buildMatrix(fixtureSpec("schema.keywords")) }];

describe("openapiDocument nullable schemas", () => {
  const BODY = ["paths", "/keywords/{id}", "post", "requestBody", "content", "application/json", "schema", "properties"];

  it.each([
    { name: "null as a second type", path: [...BODY, "name"], expected: { type: ["string", "null"], minLength: 1 } },
    { name: "null as a member of an enum", path: ["paths", "/keywords/{id}", "post", "parameters", 2, "schema"], expected: { type: ["string", "null"], enum: ["fast", "safe", null], description: "The way the request runs" } },
    { name: "a nullable array with nullable elements", path: [...BODY, "flags"], expected: { type: ["array", "null"], items: { type: ["boolean", "null"] }, maxItems: 3 } },
    { name: "a nullable object", path: [...BODY, "owner", "type"], expected: ["object", "null"] },
    { name: "one type for a schema without nullable", path: [...BODY, "note"], expected: { type: "string", maxLength: 10 } },
  ])("writes $name", ({ path, expected }) => {
    const document = parse(docs.openapiDocument(nullable));

    expect(path.reduce((node: any, key) => node[key], document)).toEqual(expected);
  });

  it.each([{ name: "a document that passes the OpenAPI 3.1 schema", given: nullable }])("returns $name", async ({ given }) => {
    const result = await new Validator().validate(parse(docs.openapiDocument(given)));

    expect(result.valid).toBe(true);
  });
});

describe("markdownDocument nullable schemas", () => {
  it.each([
    { name: "nullable among the values of an item", expected: "| `name` | body | optional | string | length at least 1, nullable |  |  |" },
    { name: "nullable before the default", expected: "| `limit` | query | optional | integer | at least 1, at most 100, nullable, default `20`, deprecated |  |  |" },
  ])("returns $name", ({ expected }) => {
    expect(docs.markdownDocument(nullable)).toContain(expected);
  });
});

describe("documents of a closed object", () => {
  it.each([
    {
      name: "additionalProperties false in the OpenAPI schema",
      read: () => parse(docs.openapiDocument(nullable)).paths["/keywords/{id}"].post.requestBody.content["application/json"].schema.properties.address.additionalProperties,
      expected: false,
    },
    {
      name: "no additionalProperties key for an open object",
      read: () => "additionalProperties" in parse(docs.openapiDocument(nullable)).paths["/keywords/{id}"].post.requestBody.content["application/json"].schema.properties.owner,
      expected: false,
    },
    {
      name: "the closed object among the values of the Markdown table",
      read: () => docs.markdownDocument(nullable).includes("| `address` | body | optional | object | no other properties |  |  |"),
      expected: true,
    },
  ])("returns $name", ({ read, expected }) => {
    expect(read()).toBe(expected);
  });
});

describe("documents of the other schema keywords", () => {
  const body = () => parse(docs.openapiDocument(nullable)).paths["/keywords/{id}"].post.requestBody.content["application/json"].schema.properties;

  it.each([
    { name: "a format without a validator under the key format", read: () => body().contact, expected: { type: "string", format: "email", maxLength: 20 } },
    { name: "the members and the format of an integer", read: () => body().size, expected: { type: "integer", enum: [1, 2, 5], format: "int32" } },
    { name: "a schema without a type for the type any", read: () => body().meta, expected: { description: "Data that the server stores as it is" } },
    { name: "the example of a property of the type any", read: () => body().extra.properties.more, expected: { examples: [[1]] } },
    { name: "the lengths beside the pattern of a string", read: () => body().code, expected: { type: "string", minLength: 2, maxLength: 4, pattern: "^[a-z]+$", examples: ["ab"] } },
  ])("writes $name in the OpenAPI schema", ({ read, expected }) => {
    expect(read()).toEqual(expected);
  });

  it.each([
    { name: "a format without a validator as not validated", expected: "| `contact` | body | optional | string | length at most 20, format `email` (not validated) |  |  |" },
    { name: "the members of an integer", expected: "| `size` | body | optional | integer | one of `1`, `2`, `5`, format `int32` (not validated) |  |  |" },
    { name: "the type any", expected: "| `meta` | body | optional | any |  |  | Data that the server stores as it is |" },
    { name: "the lengths beside the format of a string", expected: "| `moment` | body | optional | string | length at least 20, length at most 30, format `date-time` |  |  |" },
  ])("returns $name in the Markdown table", ({ expected }) => {
    expect(docs.markdownDocument(nullable)).toContain(expected);
  });
});

describe("documents of a map", () => {
  const body = () => parse(docs.openapiDocument(nullable)).paths["/keywords/{id}"].post.requestBody.content["application/json"].schema.properties;

  it.each([
    { name: "the schema of the other properties", read: () => body().labels, expected: { type: "object", additionalProperties: { type: "string", minLength: 1, maxLength: 5 } } },
    {
      name: "the schema of the other properties beside declared properties",
      read: () => body().counters.additionalProperties,
      expected: { type: ["integer", "null"], minimum: 0 },
    },
    { name: "the type of the other properties in the Markdown table", read: () => docs.markdownDocument(nullable).includes("| `labels` | body | optional | object | other properties of type string |  |  |"), expected: true },
  ])("returns $name", ({ read, expected }) => {
    expect(read()).toEqual(expected);
  });
});

describe("documents of the other responses", () => {
  const spec = fixtureSpec("responses.select");
  const selected = [{ spec, rows: buildMatrix(spec) }];
  const responses = () => parse(docs.openapiDocument(selected)).paths["/records/{id}"].post.responses;

  it.each([
    { name: "one response for each status", read: () => Object.keys(responses()), expected: ["200", "400", "404", "409", "422"] },
    { name: "the name of another response in its description", read: () => responses()["404"].description, expected: "Response not_found" },
    {
      name: "the schema of another response",
      read: () => responses()["404"].content["application/json"].schema,
      expected: { type: "object", required: ["code"], properties: { code: { type: "string", enum: ["missing", "removed"] } } },
    },
  ])("writes $name in the OpenAPI document", ({ read, expected }) => {
    expect(read()).toEqual(expected);
  });

  it.each([{ name: "a document that passes the OpenAPI 3.1 schema", given: selected }])("returns $name", async ({ given }) => {
    const result = await new Validator().validate(parse(docs.openapiDocument(given)));

    expect(result.valid).toBe(true);
  });

  it.each([
    { name: "the section of another response with an object body", expected: "Response `not_found` (status code 404)" },
    { name: "the section of another response with a text body", expected: "Response `conflict` (status code 409)" },
  ])("returns $name in the Markdown document", ({ expected }) => {
    expect(docs.markdownDocument(selected)).toContain(expected);
  });
});

describe("markdownDocument title of a response", () => {
  const renamed = (from: string, to: string): string => {
    const spec = parseSpec(fixtureText("responses.full").replaceAll(from, to));
    return docs.markdownDocument([{ spec, rows: buildMatrix(spec) }]);
  };

  it.each([
    { name: "the name of a response that the words before it hold", from: "gone", to: "on", expected: "Response `on` (status code 410)" },
    { name: "the id of a rule that the words before it hold", from: "since-for-full", to: "an", expected: "Response for an input that breaks the rule `an` (status code 422)" },
  ])("returns $name as code", ({ from, to, expected }) => {
    expect(renamed(from, to)).toContain(expected);
  });
});

describe("documents of the headers, the content type and the status of a response", () => {
  const spec = fixtureSpec("responses.full");
  const full = [{ spec, rows: buildMatrix(spec) }];
  const responses = () => parse(docs.openapiDocument(full)).paths["/jobs/{id}"].post.responses;

  it.each([
    { name: "the response with the status default after the numbered ones", read: () => Object.keys(responses()), expected: ["201", "202", "400", "409", "410", "422", "default"] },
    {
      name: "a response without a body with its header",
      read: () => responses()["202"],
      expected: { description: "Response queued", headers: { "Retry-After": { required: true, schema: { type: "integer", minimum: 1 } } } },
    },
    { name: "a response without a body and without a header", read: () => responses()["410"], expected: { description: "Response gone" } },
    { name: "the body under the content type of the response", read: () => Object.keys(responses()["400"].content), expected: ["application/problem+json"] },
    { name: "an optional header without the key required", read: () => responses().default.headers, expected: { "X-Trace": { schema: { type: "string", minLength: 1 } } } },
  ])("writes $name in the OpenAPI document", ({ read, expected }) => {
    expect(read()).toEqual(expected);
  });

  it.each([{ name: "a document that passes the OpenAPI 3.1 schema", given: full }])("returns $name", async ({ given }) => {
    const result = await new Validator().validate(parse(docs.openapiDocument(given)));

    expect(result.valid).toBe(true);
  });

  it.each([
    { name: "the words for a response without a body", expected: "Response `gone` (status code 410)\n\nNo body.\n" },
    { name: "the row of a required header", expected: "| `Retry-After` | required | integer | at least 1 |" },
    { name: "the content type of a response", expected: "Response for a rejected input (status code 400)\n\nContent type: `application/problem+json`\n" },
    { name: "the words for the status default", expected: "Response `failure` (status code given by the handler callback)" },
    { name: "the id of a rule as code in the title of its response", expected: "Response for an input that breaks the rule `since-for-full` (status code 422)" },
  ])("returns $name in the Markdown document", ({ expected }) => {
    expect(docs.markdownDocument(full)).toContain(expected);
  });
});

describe("documents of the endpoint metadata and the security schemes", () => {
  const records = ["responses.get", "responses.delete"].map((name) => {
    const spec = fixtureSpec(name);
    return { spec, rows: buildMatrix(spec) };
  });
  const flow = {
    authorizationUrl: "https://auth.example.com/authorize",
    tokenUrl: "https://auth.example.com/token",
    scopes: { "records.read": "Read the records", "records.write": "Change the records" },
  };
  const read = (...path: string[]) => path.reduce((node, key) => node[key], parse(docs.openapiDocument(records)));
  const inline = (id: string, lines: string) => {
    const spec = parseSpec(`endpoint: ${id}
method: GET
path: /${id}
${lines}output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);
    return { spec, rows: buildMatrix(spec) };
  };

  it.each([
    { name: "the summary of the endpoint", path: ["paths", "/records/{id}", "get", "summary"], expected: "Read a record" },
    { name: "the tags of the endpoint", path: ["paths", "/records/{id}", "get", "tags"], expected: ["records"] },
    { name: "the mark deprecated of the endpoint", path: ["paths", "/records/{id}", "delete", "deprecated"], expected: true },
    { name: "no mark deprecated for a spec without the key", path: ["paths", "/records/{id}", "get", "deprecated"], expected: undefined },
    { name: "the description of a response", path: ["paths", "/records/{id}", "get", "responses", "404", "description"], expected: "No record has the id." },
    { name: "each scheme of the endpoint with its scopes", path: ["paths", "/records/{id}", "get", "security"], expected: [{ oauth: ["records.read"] }, { api_key: [] }] },
    { name: "the scopes of a second endpoint", path: ["paths", "/records/{id}", "delete", "security"], expected: [{ oauth: ["records.write"] }, { bearer: [] }] },
    {
      name: "one definition of each scheme of the endpoints",
      path: ["components", "securitySchemes"],
      expected: {
        oauth: { type: "oauth2", flows: { authorizationCode: flow } },
        api_key: { type: "apiKey", in: "header", name: "X-API-Key" },
        bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      },
    },
  ])("writes $name in the OpenAPI document", ({ path, expected }) => {
    expect(read(...path)).toStrictEqual(expected);
  });

  it("writes the description of the endpoint before the pattern table", () => {
    expect(read("paths", "/records/{id}", "get", "description")).toMatch(/^Returns the record that has the id of the path\.\n\nPattern table\n\n\| Row \|/);
  });

  it.each([
    { name: "an HTTP scheme without a bearer format", lines: "security: [{ id: h, type: http, scheme: basic }]\n", expected: { h: { type: "http", scheme: "basic" } } },
    {
      name: "an OpenID Connect scheme",
      lines: 'security: [{ id: c, type: openIdConnect, openIdConnectUrl: "https://a.example/c", scopes: [read] }]\n',
      expected: { c: { type: "openIdConnect", openIdConnectUrl: "https://a.example/c" } },
    },
  ])("writes $name in the OpenAPI document", ({ lines, expected }) => {
    expect(parse(docs.openapiDocument([inline("s.check", lines)])).components.securitySchemes).toStrictEqual(expected);
  });

  it("writes no components for endpoints without a security scheme", () => {
    expect(parse(docs.openapiDocument(endpoints)).components).toBeUndefined();
  });

  it.each([
    { name: "a document that passes the OpenAPI 3.1 schema", given: records },
    {
      name: "a document that passes the OpenAPI 3.1 schema with an OpenID Connect scheme",
      given: [inline("s.check", 'security: [{ id: c, type: openIdConnect, openIdConnectUrl: "https://a.example/c" }, { id: h, type: http, scheme: basic }]\n')],
    },
  ])("returns $name", async ({ given }) => {
    const result = await new Validator().validate(parse(docs.openapiDocument(given)));

    expect(result.valid).toBe(true);
  });

  it("raises two endpoints that define one scheme id in different ways", () => {
    const given = [inline("s.first", "security: [{ id: h, type: http, scheme: basic }]\n"), inline("s.second", "security: [{ id: h, type: http, scheme: bearer }]\n")];

    expect(() => docs.openapiDocument(given)).toThrow(expect.objectContaining({ errors: [expect.objectContaining({ code: "spec_format", location: "security" })] }));
  });

  it.each([
    { name: "the summary, the description and the tags under the method and the path", expected: "`GET /records/{id}`\n\nRead a record\n\nReturns the record that has the id of the path.\n\nTags: `records`\n" },
    { name: "the mark deprecated", expected: "`DELETE /records/{id}`\n\nDeprecated.\n" },
    { name: "the row of an OAuth 2.0 scheme", expected: "| `oauth` | oauth2 | authorizationCode | `records.read` |" },
    { name: "the row of an API key", expected: "| `api_key` | apiKey | `X-API-Key` in header |  |" },
    { name: "the row of an HTTP scheme with a bearer format", expected: "| `bearer` | http | bearer, `JWT` |  |" },
    { name: "the description of a response under its title", expected: "Response `not_found` (status code 404)\n\nNo record has the id.\n" },
  ])("returns $name in the Markdown document", ({ expected }) => {
    expect(docs.markdownDocument(records)).toContain(expected);
  });

  it.each([
    { name: "the row of an HTTP scheme without a bearer format", lines: "security: [{ id: h, type: http, scheme: basic }]\n", expected: "| `h` | http | basic |  |" },
    {
      name: "the row of an OpenID Connect scheme",
      lines: 'security: [{ id: c, type: openIdConnect, openIdConnectUrl: "https://a.example/c", scopes: [read, write] }]\n',
      expected: "| `c` | openIdConnect | `https://a.example/c` | `read`, `write` |",
    },
  ])("returns $name in the Markdown document", ({ lines, expected }) => {
    expect(docs.markdownDocument([inline("s.check", lines)])).toContain(expected);
  });

  it("returns no security section for a spec without a security scheme", () => {
    expect(docs.markdownDocument(endpoints)).not.toContain("### Security");
  });
});

describe("documents of the query styles and of a form body", () => {
  const endpointsOf = (name: string) => {
    const spec = fixtureSpec(name);
    return [{ spec, rows: buildMatrix(spec) }];
  };
  const parameter = (name: string) => parse(docs.openapiDocument(endpointsOf("query.styles"))).paths["/items"].get.parameters.find((entry: { name: string }) => entry.name === name);
  const requestBody = () => parse(docs.openapiDocument(endpointsOf("form.body"))).paths["/charges"].post.requestBody;

  it.each([
    { name: "the style form with explode for the style form", item: "ids", expected: { style: "form", explode: true } },
    { name: "the style form without explode for the style csv", item: "tags", expected: { style: "form", explode: false } },
    { name: "the style deepObject with explode for the style deepObject", item: "filter", expected: { style: "deepObject", explode: true } },
  ])("writes $name in the OpenAPI document", ({ item, expected }) => {
    expect(parameter(item)).toMatchObject(expected);
  });

  it.each([
    { name: "no style for an item without a style", item: "sort", key: "style" },
    { name: "the schema beside the style of an array item", item: "ids", key: "content" },
  ])("writes $name in the OpenAPI document", ({ item, key }) => {
    expect(parameter(item)).not.toHaveProperty(key);
  });

  it.each([
    { name: "the body under the form type", read: () => Object.keys(requestBody().content), expected: ["application/x-www-form-urlencoded"] },
    {
      name: "the fields of a form body that hold an object or an array with the style deepObject",
      read: () => requestBody().content["application/x-www-form-urlencoded"].encoding,
      expected: { metadata: { style: "deepObject", explode: true }, labels: { style: "deepObject", explode: true }, items: { style: "deepObject", explode: true }, lines: { style: "deepObject", explode: true } },
    },
  ])("writes $name in the OpenAPI document", ({ read, expected }) => {
    expect(read()).toEqual(expected);
  });

  it.each([
    { name: "a document with query styles that passes the OpenAPI 3.1 schema", given: "query.styles" },
    { name: "a document with a form body that passes the OpenAPI 3.1 schema", given: "form.body" },
  ])("returns $name", async ({ given }) => {
    const result = await new Validator().validate(parse(docs.openapiDocument(endpointsOf(given))));

    expect(result.valid).toBe(true);
  });

  it.each([
    { name: "the style of an item among its values", given: "query.styles", expected: "| `tags` | query | optional | array | at most 2 items, style `csv` |" },
    { name: "the type of a form body under the method and the path", given: "form.body", expected: "`POST /charges`\n\nRequest body: `application/x-www-form-urlencoded`\n" },
  ])("returns $name in the Markdown document", ({ given, expected }) => {
    expect(docs.markdownDocument(endpointsOf(given))).toContain(expected);
  });
});

describe("documents of definitions and references", () => {
  const spec = fixtureSpec("definitions.reuse");
  const endpoints = [{ spec, rows: buildMatrix(spec) }];
  const document = () => parse(docs.openapiDocument(endpoints));
  const operation = () => document().paths["/folders"].post;
  const body = () => operation().requestBody.content["application/json"].schema.properties;
  const REF = (name: string) => ({ $ref: `#/components/schemas/${name}` });
  /** A spec with the one definition `Code`, written as `code`. */
  const withCode = (endpoint: string, path: string, code: string) => {
    const other = parseSpec(`endpoint: ${endpoint}\nmethod: GET\npath: ${path}\ndefinitions:\n  Code: ${code}\ninput: {}\noutput:\n  accepted: { status: 200, schema: { $ref: "#/definitions/Code" } }\n  rejected: { status: 400, schema: { type: object } }\n`);
    return { spec: other, rows: buildMatrix(other) };
  };

  it.each([
    { name: "a reference for a query item", read: () => operation().parameters[0].schema, expected: REF("Code") },
    { name: "a reference for a body item", read: () => body().card, expected: REF("Card") },
    { name: "the keys beside a reference", read: () => body().backup, expected: { anyOf: [REF("Card"), { type: "null" }], description: "A second card" } },
    { name: "a reference in a response body", read: () => operation().responses["200"].content["application/json"].schema.properties.folder, expected: REF("Folder") },
    { name: "a definition of a scalar type with its example", read: () => document().components.schemas.Code, expected: { type: "string", pattern: "^[A-Z]{3}$", examples: ["ABC"] } },
    { name: "a reference inside a definition", read: () => document().components.schemas.Card.properties.code, expected: REF("Code") },
    { name: "the reference of a definition to itself", read: () => document().components.schemas.Folder.properties.children.items, expected: REF("Folder") },
    { name: "a nullable reference of a definition to itself", read: () => document().components.schemas.Folder.properties.parent, expected: { anyOf: [REF("Folder"), { type: "null" }] } },
  ])("writes $name in the OpenAPI document", ({ read, expected }) => {
    expect(read()).toEqual(expected);
  });

  it("returns a document that passes the OpenAPI 3.1 schema", async () => {
    const result = await new Validator().validate(parse(docs.openapiDocument(endpoints)));

    expect(result.valid).toBe(true);
  });

  it("writes the definitions in file order in the OpenAPI document", () => {
    expect(Object.keys(document().components.schemas)).toEqual(["Code", "Card", "Folder", "Tree", "Nest"]);
  });

  it("writes one schema for a definition that 2 endpoints write in one way", () => {
    const both = [withCode("sample.a", "/a", "{ type: string, minLength: 3 }"), withCode("sample.b", "/b", "{ type: string, minLength: 3 }")];

    expect(parse(docs.openapiDocument(both)).components.schemas).toEqual({ Code: { type: "string", minLength: 3 } });
  });

  it("raises a definition that 2 endpoints write in different ways", () => {
    const both = [withCode("sample.a", "/a", "{ type: string, minLength: 3 }"), withCode("sample.b", "/b", "{ type: string, minLength: 4 }")];

    expect(() => docs.openapiDocument(both)).toThrow(expect.objectContaining({ errors: [expect.objectContaining({ code: "spec_format", location: "definitions" })] }));
  });

  it("writes no schemas for specs without definitions", () => {
    const plain = fixtureSpec("users.create");

    expect(parse(docs.openapiDocument([{ spec: plain, rows: buildMatrix(plain) }])).components).toBeUndefined();
  });

  it.each([
    { name: "the heading of the definitions", expected: "### Definitions" },
    { name: "the name of a definition", expected: "`Folder`" },
    { name: "a reference in the schema of a definition", expected: '"$ref": "#/components/schemas/Code"' },
  ])("writes $name in the Markdown document", ({ expected }) => {
    expect(docs.markdownDocument(endpoints)).toContain(expected);
  });

  it("writes no heading of definitions for a spec without them", () => {
    const plain = fixtureSpec("users.create");

    expect(docs.markdownDocument([{ spec: plain, rows: buildMatrix(plain) }])).not.toContain("### Definitions");
  });
});

describe("documents of a schema written as allOf", () => {
  const spec = fixtureSpec("composition.forms");
  const endpoints = [{ spec, rows: buildMatrix(spec) }];
  const document = () => parse(docs.openapiDocument(endpoints));
  const REF = (name: string) => ({ $ref: `#/components/schemas/${name}` });
  const named = { type: "object", required: ["name"], properties: { name: { type: "string", minLength: 1, maxLength: 20 }, owner: { anyOf: [REF("Dog"), { type: "null" }] } } };
  const indoor = { type: "object", properties: { indoor: { type: "boolean" } } };

  it.each([
    { name: "the members of a definition in file order", read: () => document().components.schemas.Dog, expected: { allOf: [REF("Animal"), named] } },
    {
      name: "null as a choice beside the members, with the keys for the documents",
      read: () => document().paths["/pets"].post.requestBody.content["application/json"].schema.properties.cat,
      expected: { anyOf: [{ allOf: [REF("Animal"), indoor] }, { type: "null" }], description: "A cat" },
    },
  ])("writes $name in the OpenAPI document", ({ read, expected }) => {
    expect(read()).toEqual(expected);
  });

  it("returns a document that passes the OpenAPI 3.1 schema", async () => {
    const result = await new Validator().validate(parse(docs.openapiDocument(endpoints)));

    expect(result.valid).toBe(true);
  });
});

describe("documents of anyOf, oneOf and discriminator", () => {
  const spec = fixtureSpec("composition.forms");
  const operation = () => parse(docs.openapiDocument([{ spec, rows: buildMatrix(spec) }])).paths["/pets"].post;
  const body = () => operation().requestBody.content["application/json"].schema.properties;
  const REF = (name: string) => ({ $ref: `#/components/schemas/${name}` });
  const TARGET = (name: string) => `#/components/schemas/${name}`;
  /** The schema of the body item `a` of a spec, written as `schema`, in the OpenAPI document. */
  const written = (schema: string) => {
    const other = parseSpec(`endpoint: sample.check\nmethod: POST\npath: /sample\ninput:\n  body:\n    a: { required: false, schema: ${schema} }\noutput:\n  accepted: { status: 200, schema: { type: object } }\n  rejected: { status: 400, schema: { type: object } }\n`);
    return parse(docs.openapiDocument([{ spec: other, rows: buildMatrix(other) }])).paths["/sample"].post.requestBody.content["application/json"].schema.properties.a;
  };

  it.each([
    { name: "the members of anyOf for a query item", read: () => operation().parameters[0].schema, expected: { anyOf: [{ type: "integer", minimum: 1 }, { type: "string", minLength: 2 }] } },
    {
      name: "the members of oneOf with the discriminator and the place of each definition",
      read: () => body().source,
      expected: { oneOf: [REF("Card"), REF("Bank")], discriminator: { propertyName: "kind", mapping: { card: TARGET("Card"), credit: TARGET("Card"), bank: TARGET("Bank") } } },
    },
    { name: "null as one more member of a nullable anyOf", read: () => body().contact, expected: { anyOf: [{ type: "string", minLength: 3 }, { type: "integer", minimum: 1 }, REF("Animal"), { type: "null" }] } },
    {
      name: "null beside a nullable oneOf, outside its list",
      read: () => written("{ oneOf: [{ type: string }, { type: integer }], nullable: true, description: aaa }"),
      expected: { anyOf: [{ oneOf: [{ type: "string" }, { type: "integer" }] }, { type: "null" }], description: "aaa" },
    },
  ])("writes $name in the OpenAPI document", ({ read, expected }) => {
    expect(read()).toEqual(expected);
  });
});

const small = (() => {
  const spec = fixtureSpec("small.keywords");
  return [{ spec, rows: buildMatrix(spec) }];
})();

describe("documents of a schema with const", () => {
  const operation = () => parse(docs.openapiDocument(small)).paths["/small"].post;
  const parameter = (name: string) => operation().parameters.find((entry: { name: string }) => entry.name === name);
  const body = () => operation().requestBody.content["application/json"].schema.properties;
  const row = (item: string) => docs.markdownDocument(small).split("\n").find((line) => line.startsWith(`| \`${item}\` |`));

  it.each([
    { name: "the const of a string", read: () => body().kind, expected: { type: "string", const: "aaa" } },
    { name: "the const of a number beside its other keywords", read: () => body().ratio, expected: { type: "number", minimum: 0, multipleOf: 0.5, const: 0.5 } },
    { name: "the const of a boolean", read: () => parameter("dry").schema, expected: { type: "boolean", const: true } },
    {
      name: "a nullable const as a list of the value and null",
      read: () => body().code,
      expected: { type: ["string", "null"], minLength: 2, pattern: "^[a-z]+$", enum: ["ab", null], examples: ["ab"] },
    },
  ])("writes $name in the OpenAPI schema", ({ read, expected }) => {
    expect(read()).toEqual(expected);
  });

  it.each([
    { name: "the const of a string", item: "kind", expected: '`"aaa"`' },
    { name: "the const of an integer", item: "version", expected: "`2`" },
    { name: "the const of a boolean", item: "dry", expected: "`true`" },
  ])("returns $name in the Markdown table", ({ item, expected }) => {
    expect(row(item)).toContain(expected);
  });
});

describe("documents of an object with minProperties and maxProperties", () => {
  const counted = (() => {
    const spec = parseSpec(`endpoint: sample.check
method: POST
path: /sample
input:
  body:
    target: { required: false, schema: { type: object, minProperties: 37, maxProperties: 41 } }
output:
  accepted: { status: 200, schema: { type: object, maxProperties: 43 } }
  rejected: { status: 422, schema: { type: object } }
`);
    return [{ spec, rows: buildMatrix(spec) }];
  })();
  const operation = () => parse(docs.openapiDocument(counted)).paths["/sample"].post;

  it.each([
    { name: "both bounds of an item", read: () => operation().requestBody.content["application/json"].schema.properties.target, expected: { type: "object", minProperties: 37, maxProperties: 41 } },
    { name: "the upper bound of a response body", read: () => operation().responses["200"].content["application/json"].schema, expected: { type: "object", maxProperties: 43 } },
  ])("writes $name in the OpenAPI schema", ({ read, expected }) => {
    expect(read()).toEqual(expected);
  });

  it.each([
    { name: "minProperties", expected: "37" },
    { name: "maxProperties", expected: "41" },
  ])("returns $name in the Values cell of the Markdown table", ({ expected }) => {
    const row = docs.markdownDocument(counted).split("\n").find((line) => line.startsWith("| `target` |")) as string;

    expect(row.split(" | ")[4]).toContain(expected);
  });
});

describe("documents of an object with patternProperties", () => {
  const operation = () => parse(docs.openapiDocument(small)).paths["/small"].post;
  const row = (item: string) => docs.markdownDocument(small).split("\n").find((line) => line.startsWith(`| \`${item}\` |`));

  it.each([
    {
      name: "each pattern with its schema for an item",
      read: () => operation().requestBody.content["application/json"].schema.properties.headers,
      expected: { type: "object", patternProperties: { "^x-": { type: "string", minLength: 1 }, "^_": { type: "integer", minimum: 0 } } },
    },
    {
      name: "the pattern beside additionalProperties false",
      read: () => operation().requestBody.content["application/json"].schema.properties.strict.patternProperties,
      expected: { "^[a-z]+_at$": { type: "string", format: "date" } },
    },
    {
      name: "the pattern of a property of a response body",
      read: () => operation().responses["200"].content["application/json"].schema.properties.extra,
      expected: { type: "object", patternProperties: { "^x-": { type: "string" } } },
    },
  ])("writes $name in the OpenAPI schema", ({ read, expected }) => {
    expect(read()).toEqual(expected);
  });

  it.each([
    { name: "the first pattern", item: "headers", expected: "`^x-`" },
    { name: "the second pattern", item: "headers", expected: "`^_`" },
  ])("returns $name in the Markdown table", ({ item, expected }) => {
    expect(row(item)).toContain(expected);
  });
});

describe("documents of a schema written as not", () => {
  const operation = () => parse(docs.openapiDocument(small)).paths["/small"].post;
  const body = () => operation().requestBody.content["application/json"].schema.properties;

  it.each([
    { name: "the schema under not", read: () => body().other, expected: { not: { type: "string" } } },
    { name: "the keys for the documents beside not", read: () => body().unlisted, expected: { not: { type: "string", enum: ["aaa", "bbb"] }, description: "A value other than the 2 texts" } },
    { name: "not in the schema of a parameter", read: () => operation().parameters.find((entry: { name: string }) => entry.name === "marker").schema, expected: { not: { type: "integer", minimum: 0 } } },
  ])("writes $name in the OpenAPI schema", ({ read, expected }) => {
    expect(read()).toEqual(expected);
  });

  it("returns the schema under not in the Markdown table", () => {
    const row = docs.markdownDocument(small).split("\n").find((line) => line.startsWith("| `unlisted` |"));

    expect(row).toContain('"enum":["aaa","bbb"]');
  });
});

describe("documents of the method QUERY and of servers", () => {
  const endpoint = (name: string, method: string, servers: string) => {
    const spec = parseSpec(`endpoint: ${name}
method: ${method}
path: /${name.replace(".", "/")}
${servers}output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);
    return { spec, rows: buildMatrix(spec) };
  };
  const posting = [endpoint("aaa.bbb", "POST", "servers: [https://bbb.example/v1, https://aaa.example]\n"), endpoint("aaa.ccc", "POST", "servers: [https://aaa.example, https://ccc.example]\n"), endpoint("aaa.ddd", "POST", "")];
  const querying = [endpoint("aaa.bbb", "QUERY", ""), endpoint("aaa.ccc", "POST", "")];

  it.each([
    { name: "the version 3.1.0 for endpoints without the method QUERY", read: () => parse(docs.openapiDocument(posting)).openapi, expected: "3.1.0" },
    { name: "the version 3.2.0 for a document with the method QUERY", read: () => parse(docs.openapiDocument(querying)).openapi, expected: "3.2.0" },
    { name: "the operation of the method QUERY under the key query of its path", read: () => parse(docs.openapiDocument(querying)).paths["/aaa/bbb"].query.operationId, expected: "aaa.bbb" },
    {
      name: "each URL of the endpoints once, in the order of its first endpoint",
      read: () => parse(docs.openapiDocument(posting)).servers,
      expected: [{ url: "https://bbb.example/v1" }, { url: "https://aaa.example" }, { url: "https://ccc.example" }],
    },
    { name: "no servers for endpoints without the key", read: () => Object.hasOwn(parse(docs.openapiDocument(querying)), "servers"), expected: false },
  ])("writes $name in the OpenAPI document", ({ read, expected }) => {
    expect(read()).toEqual(expected);
  });

  it.each([
    { name: "a document of the version 3.2.0 with the method QUERY", given: querying },
    { name: "a document with servers", given: posting },
  ])("writes $name that the OpenAPI schema accepts", async ({ given }) => {
    const result = await new Validator().validate(parse(docs.openapiDocument(given)));

    expect(result).toMatchObject({ valid: true });
  });

  it.each([
    { name: "the first URL of an endpoint", expected: "`https://bbb.example/v1`" },
    { name: "the last URL of an endpoint", expected: "`https://ccc.example`" },
  ])("returns $name in the Markdown document", ({ expected }) => {
    expect(docs.markdownDocument(posting)).toContain(expected);
  });
});

describe("openapiDocument for the location cookie", () => {
  it("writes a cookie item as a parameter in cookie", () => {
    const spec = fixtureSpec("request.cookies");
    const parameters = parse(docs.openapiDocument([{ spec, rows: [] }])).paths["/cookies"].get.parameters;

    expect(parameters.find((entry: { name: string }) => entry.name === "visits")).toEqual({ name: "visits", in: "cookie", required: false, schema: { type: "integer", minimum: 0 }, examples: {} });
  });
});

describe("openapiDocument for the item $root", () => {
  const spec = fixtureSpec("root.body");
  const requestBody = () => parse(docs.openapiDocument([{ spec, rows: buildMatrix(spec) }])).paths["/things/{group}"].post.requestBody;
  const content = () => requestBody().content["application/json"];

  it.each([
    { name: "the schema of the item as the schema of the body", read: () => ({ type: content().schema.type, description: content().schema.description, minItems: content().schema.minItems }), expected: { type: "array", description: "The things to create", minItems: 1 } },
    { name: "a required body", read: () => requestBody().required, expected: true },
    { name: "the value of the item as the example of a row", read: () => content().examples.P1.value, expected: [{ name: "a" }] },
    { name: "no example for the row without the item", read: () => Object.hasOwn(content().examples, "P3"), expected: false },
  ])("writes $name", ({ read, expected }) => {
    expect(read()).toEqual(expected);
  });
});

describe("markdownDocument for a rule with present in when", () => {
  const spec = fixtureSpec("request.cookies");
  const row = (id: string) => docs.markdownDocument([{ spec, rows: [] }]).split("\n").find((line) => line.startsWith(`| \`${id}\` |`)) as string;

  it.each([
    { name: "the item of present false", id: "limit-for-visits", expected: "`limit`" },
    { name: "the item of present true", id: "theme-with-visits", expected: "`visits`" },
    { name: "the value of the entry beside present", id: "theme-with-visits", expected: "`false`" },
  ])("returns $name in the row of the rule", ({ id, expected }) => {
    expect(row(id).split(" | ")[1]).toContain(expected);
  });

  it("returns other words for present true than for present false", () => {
    const words = (id: string, item: string) => (row(id).split(" | ")[1] as string).split(", ").find((part) => part.startsWith(`\`${item}\``))?.replace(`\`${item}\``, "");

    expect(words("theme-with-visits", "visits")).not.toBe(words("limit-for-visits", "limit"));
  });
});

describe("openapiDocument for responses with text and bytes", () => {
  const spec = fixtureSpec("response.mixed");
  const responses = () => parse(docs.openapiDocument([{ spec, rows: buildMatrix(spec) }])).paths["/exports"].post.responses;

  it.each([
    { name: "the text schema under text/plain", status: "201", expected: { "text/plain": { schema: { type: "string" } } } },
    { name: "the schema of bytes under application/octet-stream", status: "202", expected: { "application/octet-stream": { schema: { type: "string" } } } },
    { name: "the JSON schema under application/json", status: "200", expected: { "application/json": { schema: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] } } } },
  ])("writes $name", ({ status, expected }) => {
    expect(responses()[status].content).toEqual(expected);
  });
});

describe("openapiDocument for bodies of parts and of bytes", () => {
  const body = (name: string, path: string, method: string) => {
    const spec = fixtureSpec(name);
    return parse(docs.openapiDocument([{ spec, rows: buildMatrix(spec) }])).paths[path][method].requestBody.content;
  };

  it.each([
    { name: "the parts as the properties of an object under multipart/form-data", read: () => Object.keys(body("request.multipart", "/uploads/{folder}", "post")["multipart/form-data"].schema.properties), expected: ["file", "title", "size", "tags", "thumbnails", "meta"] },
    { name: "a part of bytes with the format binary", read: () => body("request.multipart", "/uploads/{folder}", "post")["multipart/form-data"].schema.properties.file, expected: { type: "string", format: "binary" } },
    { name: "no examples for a body with a part of bytes", read: () => Object.keys(body("request.multipart", "/uploads/{folder}", "post")["multipart/form-data"]), expected: ["schema"] },
    { name: "the schema of bytes alone under application/octet-stream", read: () => body("request.binary", "/blobs/{name}", "put"), expected: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } },
  ])("writes $name", ({ read, expected }) => {
    expect(read()).toEqual(expected);
  });
});
