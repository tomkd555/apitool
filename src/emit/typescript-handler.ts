import type { Location, Platform, Spec } from "../core/schema.js";
import { CodeWriter, type GeneratedFile } from "./code.js";
import { header, key, member, quote } from "./typescript.js";

const ASCII_LOWER = "const asciiLower = (text: string): string => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());";

const SOURCE_TYPE = "type Source = { [name: string]: string | undefined } | null | undefined;";

const LOOKUP = [
  "/** The text of the item `name` in `source`, or `undefined` when `source` has none. */",
  "function lookup(source: Source, name: string): string | undefined {",
  "  return source != null && Object.hasOwn(source, name) ? source[name] : undefined;",
  "}",
];

const LOOKUP_PARAMS = [
  "/** The text of the path parameter `name` in `params`, or `undefined` when `params` has none. */",
  "function lookup(params: { [name: string]: string }, name: string): string | undefined {",
  "  return new Map(Object.entries(params)).get(name);",
  "}",
];

const LOOKUP_HEADER = [
  "/** The text of the first header whose name equals `name` without regard to ASCII case. */",
  "function lookupHeader(headers: Source, name: string): string | undefined {",
  "  const wanted = asciiLower(name);",
  "  return Object.entries(headers ?? {}).find(([candidate]) => asciiLower(candidate) === wanted)?.[1];",
  "}",
];

const READ = [
  "/** The text read as JSON; text that fails to parse as JSON stays text. */",
  "function read(text: string): unknown {",
  "  try {",
  "    return JSON.parse(text);",
  "  } catch {",
  "    return text;",
  "  }",
  "}",
];

const COLLECT = [
  "/** The items of one location that `find` returns text for. A string item keeps the text as received. */",
  "function collect(items: Item[], find: (name: string) => string | undefined): { [name: string]: unknown } {",
  "  const entries: Array<[string, unknown]> = [];",
  "  for (const [name, isText] of items) {",
  "    const text = find(name);",
  "    if (text !== undefined) {",
  "      entries.push([name, isText ? text : read(text)]);",
  "    }",
  "  }",
  "  return Object.fromEntries(entries);",
  "}",
];

const PARSE_BODY = [
  "/** The JSON value of the body text `body`, or `undefined` when `body` fails to parse as JSON. `base64` says that `body` holds Base64 text of UTF-8 text. */",
  "function parseBody(body: string, base64: boolean): { value: unknown } | undefined {",
  "  try {",
  "    return { value: JSON.parse(base64 ? decode(body) : body) };",
  "  } catch {",
  "    // The body fails to decode as Base64 of UTF-8 text or to parse as JSON.",
  "  }",
  "  return undefined;",
  "}",
];

const PARSE_BODY_BYTES = [
  "/** The JSON value of the UTF-8 text that `bytes` holds with a leading byte order mark kept, or `undefined` when `bytes` fails to decode as UTF-8 text or to parse as JSON. */",
  "function parseBody(bytes: ArrayBuffer): { value: unknown } | undefined {",
  "  try {",
  '    return { value: JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)) };',
  "  } catch {",
  "    // The bytes fail to decode as UTF-8 text or to parse as JSON.",
  "  }",
  "  return undefined;",
  "}",
];

const DECODE = [
  "/** The UTF-8 text that the Base64 text `text` holds. Throws when `text` fails to decode as Base64 of UTF-8 text. */",
  "function decode(text: string): string {",
  "  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) {",
  "    throw new Error();",
  "  }",
  '  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.from(text, "base64"));',
  "}",
];

const platformFile =(spec: Spec, platform: Platform, extension: string): string => `${spec.endpoint}.${platform}${extension}`;

const importPath = (spec: Spec, platform: Platform): string => `./${spec.endpoint}.${platform}.js`;

const itemsOf = (spec: Spec, location: Location): Spec["items"] => spec.items.filter((item) => item.location === location);

const tableName = (location: Location): string => `${location}Items`;

/** The Responses interface, which both platforms share apart from the request and context types. */
function responsesInterface(w: CodeWriter, spec: Spec, requestType: string, contextType: string): void {
  const withResponse = spec.rules.some((rule) => rule.response);
  const tail = `(request: ${requestType}, context: ${contextType})`;
  w.line("/** The callbacks of the handler: one for each response of the spec. */");
  w.line("export interface Responses {");
  w.line(`  accepted(input: Input, request: ${requestType}, context: ${contextType}): Accepted | Promise<Accepted>;`);
  w.line(`  rejected${tail}: Rejected | Promise<Rejected>;`);
  if (withResponse) {
    w.line("  rules: {");
    w.line(`    [Id in keyof RuleResponses]: ${tail} => RuleResponses[Id] | Promise<RuleResponses[Id]>;`);
    w.line("  };");
  }
  w.line("}");
  w.line();
}

/** The lines that choose the response for the rejected input; `reply` writes the answer. */
function rejection(w: CodeWriter, spec: Spec, args: string): void {
  const withResponse = spec.rules.filter((rule) => rule.response);
  if (withResponse.length > 0) {
    w.line("    // Zod reports the issues of the items before those of the rules, so a rule as the first issue shows that every item meets its schema.");
    w.line("    const [first] = result.error.issues.map((issue) => issue.message);");
    for (const rule of withResponse) {
      const response = rule.response as NonNullable<typeof rule.response>;
      w.line(`    if (first === ${quote(`rule:${rule.id}`)}) {`);
      w.line(`      return reply(${response.status}, await responses.rules${member(rule.id)}(${args}));`);
      w.line("    }");
    }
  }
  w.line(`    return reply(${spec.output.rejected.status}, await responses.rejected(${args}));`);
}

function handlerFile(spec: Spec, platform: Platform): GeneratedFile {
  const w = new CodeWriter();
  const lambda = platform === "aws-lambda";
  const hasBody = spec.locations.includes("body");
  const filled = (["path", "query", "header"] as const).filter((location) => spec.locations.includes(location) && itemsOf(spec, location).length > 0);
  const withRules = spec.rules.some((rule) => rule.response);
  const requestType = lambda ? "LambdaEvent" : "HttpRequest";
  const contextType = lambda ? "Context" : "InvocationContext";

  w.line(header(spec));
  if (lambda) {
    w.line('import type { APIGatewayProxyEvent, APIGatewayProxyEventV2, APIGatewayProxyResult, Context } from "aws-lambda";');
  } else {
    w.line('import type { HttpFunctionOptions, HttpHandler, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";');
  }
  const imported = ["type Accepted", "type Input", "inputSchema", "type Rejected", ...(withRules ? ["type RuleResponses"] : [])];
  w.line(`import { ${imported.join(", ")} } from ${quote(`./${spec.endpoint}.validator.js`)};`);
  w.line();

  if (lambda) {
    w.line("/** The request of the three front ends of Lambda: REST API, HTTP API and function URL. */");
    w.line("export type LambdaEvent = APIGatewayProxyEvent | APIGatewayProxyEventV2;");
    w.line();
  }
  responsesInterface(w, spec, requestType, contextType);

  if (filled.length > 0) {
    w.line("type Item = readonly [name: string, isText: boolean];");
    w.line();
    for (const location of filled) {
      const entries = itemsOf(spec, location).map((item) => `[${quote(item.name)}, ${item.schema.type === "string"}]`);
      w.line(`const ${tableName(location)}: Item[] = [${entries.join(", ")}];`);
    }
    w.line();
  }
  if (lambda && filled.length > 0) {
    if (filled.includes("header")) w.line(ASCII_LOWER).line();
    w.line(SOURCE_TYPE).line();
    w.block(LOOKUP).line();
    if (filled.includes("header")) w.block(LOOKUP_HEADER).line();
  } else if (filled.includes("path")) {
    w.block(LOOKUP_PARAMS).line();
  }
  if (filled.length > 0) {
    w.block(READ).line();
    w.block(COLLECT).line();
  }
  if (hasBody) {
    w.block(lambda ? PARSE_BODY : PARSE_BODY_BYTES).line();
    if (lambda) w.block(DECODE).line();
  }

  if (lambda) {
    w.line("function reply(statusCode: number, value: unknown): APIGatewayProxyResult {");
    w.line('  return { statusCode, headers: { "content-type": "application/json" }, body: JSON.stringify(value) };');
  } else {
    w.line("function reply(status: number, value: unknown): HttpResponseInit {");
    w.line("  return { status, jsonBody: value };");
  }
  w.line("}");
  w.line();

  const find: Record<string, string> = lambda
    ? {
        path: "(name) => lookup(request.pathParameters, name)",
        query: "(name) => lookup(request.queryStringParameters, name)",
        header: "(name) => lookupHeader(request.headers, name)",
      }
    : {
        path: "(name) => lookup(request.params, name)",
        query: "(name) => request.query.get(name) ?? undefined",
        header: "(name) => request.headers.get(name) ?? undefined",
      };
  const args = "request, context";
  w.line(`/** Returns the handler of the endpoint. It builds the validator input from the request, validates it and answers with a callback of \`responses\`. */`);
  if (lambda) {
    w.line("export function handler(responses: Responses): (request: LambdaEvent, context: Context) => Promise<APIGatewayProxyResult> {");
  } else {
    w.line("export function handler(responses: Responses): HttpHandler {");
  }
  w.line("  return async (request, context) => {");
  w.line("    const input: { [location: string]: unknown } = {};");
  for (const location of spec.locations) {
    if (location === "body") continue;
    if (filled.includes(location)) {
      w.line(`    input.${location} = collect(${tableName(location)}, ${find[location]});`);
    } else {
      w.line(`    input.${location} = {};`);
    }
  }
  if (hasBody) {
    if (lambda) {
      w.line('    if (request.body == null || request.body === "") {');
      w.line("      input.body = {};");
      w.line("    } else {");
      w.line("      const parsed = parseBody(request.body, request.isBase64Encoded === true);");
      w.line("      if (parsed !== undefined) {");
      w.line("        input.body = parsed.value;");
      w.line("      }");
      w.line("    }");
    } else {
      w.line("    const bytes = await request.arrayBuffer();");
      w.line("    if (bytes.byteLength === 0) {");
      w.line("      input.body = {};");
      w.line("    } else {");
      w.line("      const parsed = parseBody(bytes);");
      w.line("      if (parsed !== undefined) {");
      w.line("        input.body = parsed.value;");
      w.line("      }");
      w.line("    }");
    }
  }
  w.line("    const result = inputSchema.safeParse(input);");
  w.line("    if (result.success) {");
  w.line(`      return reply(${spec.output.accepted.status}, await responses.accepted(result.data, ${args}));`);
  w.line("    }");
  rejection(w, spec, args);
  w.line("  };");
  w.line("}");

  if (!lambda) {
    const route = spec.path.replace(/^\//, "");
    w.line();
    w.line("/** Returns the registration of the endpoint, to pass to `app.http` with the name of the function. */");
    w.line("export function options(responses: Responses): HttpFunctionOptions {");
    w.line(`  return { methods: [${quote(spec.method)}], route: ${quote(route)}, handler: handler(responses) };`);
    w.line("}");
  }
  return w.file(platformFile(spec, platform, ".ts"));
}

const REQUEST_FILE_TYPES = [
  "interface RequestCase {",
  "  id: string;",
  "  request: Wire;",
  "  base64?: true;",
  "  status: number;",
  "  response: string;",
  "  input?: unknown;",
  "}",
];

const WIRE_TYPE = [
  "/** The text that a request carries, by location. */",
  "interface Wire {",
  "  path: { [name: string]: string };",
  "  query: { [name: string]: string };",
  "  header: { [name: string]: string };",
  "  body: string | null;",
  "}",
  "",
];

/** The shared part of both handler tests: the case file, the recording callbacks and the checks of one call. */
function testPrelude(w: CodeWriter, spec: Spec, platform: Platform): void {
  const requestType = platform === "aws-lambda" ? "LambdaEvent" : "HttpRequest";
  const contextType = platform === "aws-lambda" ? "Context" : "InvocationContext";
  const rules = spec.rules.filter((rule) => rule.response);

  w.block(WIRE_TYPE);
  w.block(REQUEST_FILE_TYPES).line();
  w.line("interface Call {");
  w.line("  target: string;");
  w.line("  args: unknown[];");
  w.line("}");
  w.line();
  w.line(`const file = JSON.parse(readFileSync(new URL(${quote(`./${spec.endpoint}.requests.json`)}, import.meta.url), "utf8")) as {`);
  w.line("  responses: { [target: string]: unknown };");
  w.line("  cases: RequestCase[];");
  w.line("};");
  w.line();
  w.line("/** Responses whose callbacks record their calls and return the sample body of their response. */");
  w.line("function recording(): { responses: Responses; calls: Call[] } {");
  w.line("  const calls: Call[] = [];");
  w.line("  const answer = (target: string) => (...args: unknown[]): never => {");
  w.line("    calls.push({ target, args });");
  w.line("    return file.responses[target] as never;");
  w.line("  };");
  w.line("  const responses: Responses = {");
  w.line('    accepted: answer("accepted"),');
  w.line('    rejected: answer("rejected"),');
  if (rules.length > 0) {
    w.line("    rules: {");
    for (const rule of rules) w.line(`      ${key(rule.id)}: answer(${quote(`rule:${rule.id}`)}),`);
    w.line("    },");
  }
  w.line("  };");
  w.line("  return { responses, calls };");
  w.line("}");
  w.line();
  w.line("/** Checks that exactly the callback of the case was called, with the typed input where the case is accepted, and the request and context passed in. */");
  w.line(`function expectCall(calls: Call[], testCase: RequestCase, request: ${requestType}, context: ${contextType}): void {`);
  w.line("  expect(calls.map((call) => call.target)).toEqual([testCase.response]);");
  w.line("  const args = (calls[0] as Call).args;");
  w.line('  if (testCase.response === "accepted") {');
  w.line("    expect(args[0]).toStrictEqual(inputSchema.parse(testCase.input));");
  w.line("  }");
  w.line('  const passed = testCase.response === "accepted" ? args.slice(1) : args;');
  w.line("  expect(passed).toHaveLength(2);");
  w.line("  expect(passed[0]).toBe(request);");
  w.line("  expect(passed[1]).toBe(context);");
  w.line("}");
  w.line();
}

function lambdaTestFile(spec: Spec, hasAccepted: boolean): GeneratedFile {
  const w = new CodeWriter();
  const hasBody = spec.locations.includes("body") && hasAccepted;

  w.line(header(spec));
  w.line('import { readFileSync } from "node:fs";');
  w.line('import type { APIGatewayProxyEvent, APIGatewayProxyEventV2, Context } from "aws-lambda";');
  w.line('import { describe, expect, it } from "vitest";');
  w.line(`import { handler, type LambdaEvent, type Responses } from ${quote(importPath(spec, "aws-lambda"))};`);
  w.line(`import { inputSchema } from ${quote(`./${spec.endpoint}.validator.js`)};`);
  w.line();
  testPrelude(w, spec, "aws-lambda");
  w.line("const isEmpty = (items: { [name: string]: string }): boolean => Object.keys(items).length === 0;");
  w.line();
  w.line("/** The body text of `request`, as Base64 text where `base64` is set. */");
  w.line("function bodyOf(request: Wire, base64: boolean): string | null {");
  w.line('  return request.body !== null && base64 ? Buffer.from(request.body, "utf8").toString("base64") : request.body;');
  w.line("}");
  w.line();
  w.line("/** The event of a REST API (payload version 1.0): empty items are null and header names stay as written. */");
  w.line("function eventV1(request: Wire, base64: boolean): APIGatewayProxyEvent {");
  w.line("  return {");
  w.line("    pathParameters: isEmpty(request.path) ? null : request.path,");
  w.line("    queryStringParameters: isEmpty(request.query) ? null : request.query,");
  w.line("    headers: { ...request.header },");
  w.line("    body: bodyOf(request, base64),");
  w.line("    isBase64Encoded: base64,");
  w.line("  } as unknown as APIGatewayProxyEvent;");
  w.line("}");
  w.line();
  w.line("/** The event of an HTTP API or a function URL (payload version 2.0): empty items are absent and header names are lower case. */");
  w.line("function eventV2(request: Wire, base64: boolean): APIGatewayProxyEventV2 {");
  w.line("  const body = bodyOf(request, base64);");
  w.line("  return {");
  w.line("    ...(isEmpty(request.path) ? {} : { pathParameters: request.path }),");
  w.line("    ...(isEmpty(request.query) ? {} : { queryStringParameters: request.query }),");
  w.line("    headers: Object.fromEntries(Object.entries(request.header).map(([name, text]) => [name.toLowerCase(), text])),");
  w.line("    ...(body === null ? {} : { body }),");
  w.line("    isBase64Encoded: base64,");
  w.line("  } as unknown as APIGatewayProxyEventV2;");
  w.line("}");
  w.line();
  w.line("const shapes = [");
  w.line('  { version: "1.0", build: eventV1 },');
  w.line('  { version: "2.0", build: eventV2 },');
  w.line("];");
  w.line();
  w.line('describe("handler", () => {');
  w.line('  describe.each(shapes)("with payload version $version", ({ build }) => {');
  w.line('    it.each(file.cases)("answers $id with status $status and the $response response", async (testCase) => {');
  w.line("      const { responses, calls } = recording();");
  w.line('      const context = { awsRequestId: "aaa" } as Context;');
  w.line("      const event = build(testCase.request, testCase.base64 === true);");
  w.line();
  w.line("      const response = await handler(responses)(event, context);");
  w.line();
  w.line("      expect(response.statusCode).toBe(testCase.status);");
  w.line('      expect(response.headers).toEqual({ "content-type": "application/json" });');
  w.line("      expect(JSON.parse(response.body)).toEqual(file.responses[testCase.response]);");
  w.line("      expectCall(calls, testCase, event, context);");
  w.line("    });");
  if (hasBody) {
    const rejected = spec.output.rejected.status;
    w.line();
    w.line("    /** The base body of the first accepted case, as bytes. */");
    w.line("    const baseBody = (): Buffer => Buffer.from((file.cases.find((testCase) => testCase.response === \"accepted\") as RequestCase).request.body ?? \"{}\", \"utf8\");");
    w.line();
    w.line("    it.each([");
    w.line('      { name: "Base64 text outside the alphabet", encode: () => "*" },');
    w.line('      { name: "Base64 text of the byte 0xFF", encode: () => "/w==" },');
    w.line('      { name: "valid Base64 text followed by a character outside the alphabet", encode: (body: Buffer) => `${body.toString("base64")}*` },');
    w.line('      { name: "valid Base64 text followed by four characters outside the alphabet", encode: (body: Buffer) => `${body.toString("base64")}****` },');
    w.line('      { name: "valid Base64 text preceded by four characters outside the alphabet", encode: (body: Buffer) => `****${body.toString("base64")}` },');
    w.line('      { name: "valid Base64 text with an extra padding character", encode: (body: Buffer) => `${body.toString("base64")}=` },');
    w.line('      { name: "a byte order mark before the JSON text", encode: (body: Buffer) => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]).toString("base64") },');
    w.line("      {");
    w.line('        name: "bytes that fail to decode as UTF-8 inside a JSON string after the base body",');
    w.line("        encode: (body: Buffer) => {");
    w.line('          const [head, tail] = JSON.stringify({ ...JSON.parse(body.toString("utf8")), apitool_extra: "|" }).split("|");');
    w.line('          return Buffer.concat([Buffer.from(head as string), Buffer.from([0xff]), Buffer.from(tail as string)]).toString("base64");');
    w.line("        },");
    w.line("      },");
    w.line('    ])("answers the rejected response for $name", async ({ encode }) => {');
    w.line('      const base = file.cases.find((testCase) => testCase.response === "accepted") as RequestCase;');
    w.line("      const { responses, calls } = recording();");
    w.line('      const context = { awsRequestId: "aaa" } as Context;');
    w.line("      const event = { ...build({ ...base.request, body: encode(baseBody()) }, false), isBase64Encoded: true };");
    w.line();
    w.line("      const response = await handler(responses)(event, context);");
    w.line();
    w.line(`      expect(response.statusCode).toBe(${rejected});`);
    w.line("      expectCall(calls, { ...base, response: \"rejected\" }, event, context);");
    w.line("    });");
    w.line();
    w.line("    it.each([0, 1, 2])(\"answers the accepted response for the base body followed by %i spaces in Base64 text\", async (spaces) => {");
    w.line('      const base = file.cases.find((testCase) => testCase.response === "accepted") as RequestCase;');
    w.line("      const { responses, calls } = recording();");
    w.line('      const context = { awsRequestId: "aaa" } as Context;');
    w.line('      const event = { ...build({ ...base.request, body: Buffer.concat([baseBody(), Buffer.from(" ".repeat(spaces))]).toString("base64") }, false), isBase64Encoded: true };');
    w.line();
    w.line("      const response = await handler(responses)(event, context);");
    w.line();
    w.line("      expect(response.statusCode).toBe(base.status);");
    w.line("      expectCall(calls, base, event, context);");
    w.line("    });");
  }
  w.line("  });");
  w.line("});");
  return w.file(platformFile(spec, "aws-lambda", ".test.ts"));
}

function azureTestFile(spec: Spec, hasAccepted: boolean): GeneratedFile {
  const w = new CodeWriter();
  const route = spec.path.replace(/^\//, "");

  w.line(header(spec));
  w.line('import { readFileSync } from "node:fs";');
  w.line('import { HttpRequest, HttpResponse, type HttpResponseInit, InvocationContext } from "@azure/functions";');
  w.line('import { describe, expect, it } from "vitest";');
  w.line(`import { handler, options, type Responses } from ${quote(importPath(spec, "azure-functions"))};`);
  w.line(`import { inputSchema } from ${quote(`./${spec.endpoint}.validator.js`)};`);
  w.line();
  testPrelude(w, spec, "azure-functions");
  w.line("function build(request: Wire, body?: Uint8Array): HttpRequest {");
  w.line("  return new HttpRequest({");
  w.line(`    method: ${quote(spec.method)},`);
  w.line('    url: "http://localhost/api/aaa",');
  w.line("    headers: request.header,");
  w.line("    query: request.query,");
  w.line("    params: request.path,");
  w.line("    ...(body !== undefined ? { body: { bytes: body } } : request.body === null ? {} : { body: { string: request.body } }),");
  w.line("  });");
  w.line("}");
  w.line();
  w.line('describe("handler", () => {');
  w.line('  it.each(file.cases)("answers $id with status $status and the $response response", async (testCase) => {');
  w.line("    const { responses, calls } = recording();");
  w.line("    const context = new InvocationContext();");
  w.line("    const request = build(testCase.request);");
  w.line();
  w.line("    const response = (await handler(responses)(request, context)) as HttpResponseInit;");
  w.line();
  w.line("    expect(response).toEqual({ status: testCase.status, jsonBody: file.responses[testCase.response] });");
  w.line('    expect(new HttpResponse(response).headers.get("content-type")).toBe("application/json");');
  w.line("    expectCall(calls, testCase, request, context);");
  w.line("  });");
  if (spec.locations.includes("body") && hasAccepted) {
    const rejected = spec.output.rejected.status;
    w.line();
    w.line("  it.each([");
    w.line("    { name: \"bytes that fail to decode as UTF-8 inside a JSON string\", encode: () => Buffer.concat([Buffer.from('{\\\"a\\\":\\\"'), Buffer.from([0xff]), Buffer.from('\\\"}')]) },");
    w.line('    { name: "a byte order mark before the JSON text", encode: (body: Buffer) => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]) },');
    w.line("    {");
    w.line('      name: "bytes that fail to decode as UTF-8 inside a JSON string after the base body",');
    w.line("      encode: (body: Buffer) => {");
    w.line('        const [head, tail] = JSON.stringify({ ...JSON.parse(body.toString("utf8")), apitool_extra: "|" }).split("|");');
    w.line('        return Buffer.concat([Buffer.from(head as string), Buffer.from([0xff]), Buffer.from(tail as string)]);');
    w.line("      },");
    w.line("    },");
    w.line('  ])("answers the rejected response for $name", async ({ encode }) => {');
    w.line('    const base = file.cases.find((testCase) => testCase.response === "accepted") as RequestCase;');
    w.line('    const bytes = encode(Buffer.from(base.request.body ?? "{}", "utf8"));');
    w.line("    const { responses, calls } = recording();");
    w.line("    const context = new InvocationContext();");
    w.line("    const request = build(base.request, bytes);");
    w.line();
    w.line("    const response = (await handler(responses)(request, context)) as HttpResponseInit;");
    w.line();
    w.line(`    expect(response.status).toBe(${rejected});`);
    w.line('    expectCall(calls, { ...base, response: "rejected" }, request, context);');
    w.line("  });");
  }
  w.line("});");
  w.line();
  w.line('describe("options", () => {');
  w.line("  it(\"registers the method and the route of the spec\", () => {");
  w.line("    const { responses } = recording();");
  w.line();
  w.line("    expect(options(responses)).toEqual({");
  w.line(`      methods: [${quote(spec.method)}],`);
  w.line(`      route: ${quote(route)},`);
  w.line("      handler: expect.any(Function),");
  w.line("    });");
  w.line("  });");
  w.line();
  w.line('  it.skipIf(file.cases.length === 0)("answers with the callbacks of the responses it was given", async () => {');
  w.line("    const { responses, calls } = recording();");
  w.line("    const testCase = file.cases[0] as RequestCase;");
  w.line("    const context = new InvocationContext();");
  w.line("    const request = build(testCase.request);");
  w.line();
  w.line("    await options(responses).handler(request, context);");
  w.line();
  w.line("    expectCall(calls, testCase, request, context);");
  w.line("  });");
  w.line("});");
  return w.file(platformFile(spec, "azure-functions", ".test.ts"));
}

/** The handler of `platform` for the validator of `spec`. */
export function handlerFiles(spec: Spec, platform: Platform): GeneratedFile[] {
  return [handlerFile(spec, platform)];
}

/** The tests of the handler of `platform`, and the request case file that `requests` holds. */
export function handlerTestFiles(spec: Spec, platform: Platform, requests: string): GeneratedFile[] {
  const cases = (JSON.parse(requests) as { cases: Array<{ response: string }> }).cases;
  const hasAccepted = cases.some((testCase) => testCase.response === "accepted");
  return [platform === "aws-lambda" ? lambdaTestFile(spec, hasAccepted) : azureTestFile(spec, hasAccepted), { path: `${spec.endpoint}.requests.json`, content: requests }];
}
