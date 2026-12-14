import { BINARY_TYPE, hasFormBody, hasReplies, hasStyles, type Spec } from "../core/schema.js";
import { CodeWriter, featuresOf, type GeneratedFile } from "./code.js";
import { importPath, platformFile } from "./typescript-handler.js";
import { caseRecording, firstString, hasBytesBody, hasMedia, hasWideBody, replyTests, testPrelude, wideBodyTest, WIDEST } from "./typescript-handler-tests.js";
import { bodyForms } from "./typescript-replies.js";
import { hasInt64, header, quote } from "./typescript.js";

export function lambdaTestFile(spec: Spec, hasAccepted: boolean, marked: boolean): GeneratedFile {
  const w = new CodeWriter();
  const hasBody = spec.locations.includes("body") && hasAccepted;
  const media = hasMedia(spec);
  const bytes = hasBytesBody(spec);
  const base64 = bytes ? "isBase64(testCase)" : "testCase.base64 === true";
  const parse = hasInt64(spec) ? "parseJson" : "JSON.parse";

  w.line(header(spec));
  w.line('import { readFileSync } from "node:fs";');
  w.line(`import type { APIGatewayProxyEvent, APIGatewayProxyEventV2, ${media ? "APIGatewayProxyResult, " : ""}Context } from "aws-lambda";`);
  w.line('import { describe, expect, it } from "vitest";');
  w.line(`import { handler, type LambdaEvent, type Responses } from ${quote(importPath(spec, "aws-lambda"))};`);
  w.line(`import { inputSchema } from ${quote(`./${spec.endpoint}.validator.js`)};`);
  w.line();
  testPrelude(w, spec, "aws-lambda");
  writeLambdaEvents(w, spec);
  if (hasWideBody(spec)) w.block(WIDEST).line();
  w.line('const firsts = ["accepted", "rejected"].map((response) => file.cases.find((testCase) => testCase.response === response));');
  w.line("// The payload versions differ in the path, the query, the headers and a missing body.");
  w.line("const versionCases = file.cases.filter((testCase) => {");
  w.line("  const { path, query, header, body } = testCase.request;");
  w.line("  return Object.keys({ ...path, ...query, ...header }).length > 0 || body === null || firsts.includes(testCase);");
  w.line("});");
  w.line("const shapes = [");
  w.line('  { version: "1.0", build: eventV1, cases: versionCases },');
  w.line('  { version: "2.0", build: eventV2, cases: file.cases },');
  w.line("];");
  w.line();
  w.line('describe("handler", () => {');
  w.line('  describe.each(shapes)("with payload version $version", ({ build, cases }) => {');
  w.line('    it.each(cases)("answers $id with status $status and the $response response", async (testCase) => {');
  w.line(`      const { responses, calls } = ${caseRecording(spec)};`);
  w.line('      const context = { awsRequestId: "aaa" } as Context;');
  w.line(`      const event = build(testCase.request, ${base64});`);
  w.line();
  w.line("      const response = await handler(responses)(event, context);");
  w.line();
  w.line("      expect(response.statusCode).toBe(testCase.status);");
  const sent = hasReplies(spec) ? "sent" : "testCase.response";
  if (hasReplies(spec)) {
    w.line("      const sent = testCase.select ?? testCase.response;");
    w.line("      expect(response.headers).toStrictEqual(headersOf(sent));");
  } else {
    w.line(`      expect(response.headers).toEqual({ "content-type": ${featuresOf(spec).typed ? "contentTypes[testCase.response]" : '"application/json"'} });`);
  }
  if (media) {
    w.line(`      expect(carried(${sent}, response)).toEqual(sampleOf(${sent}));`);
    if (bodyForms(spec).includes("binary")) w.line(`      expect(response.isBase64Encoded).toBe(forms[${sent}] === "binary" ? true : undefined);`);
  } else if (hasReplies(spec)) {
    w.line(`      expect(response.body === "" ? undefined : ${parse}(response.body)).toEqual(file.responses[sent]);`);
  } else {
    w.line(`      expect(${parse}(response.body)).toEqual(file.responses[testCase.response]);`);
  }
  w.line("      expectCall(calls, testCase, event, context);");
  w.line("    });");
  if (hasWideBody(spec)) {
    wideBodyTest(w, spec, "    ", {
      build: ['const context = { awsRequestId: "aaa" } as Context;', `const event = build(testCase.request, ${base64});`],
      call: "handler(responses)(event, context)",
      body: "parseJson(response.body)",
    });
  }
  if (hasReplies(spec)) {
    replyTests(w, spec, hasAccepted, "    ", {
      build: ['const context = { awsRequestId: "aaa" } as Context;', `const event = build(testCase.request, ${base64});`],
      call: "handler(responses)(event, context)",
      status: "response.statusCode",
      headers: "response.headers",
    });
  }
  if (hasBody) {
    writeBase64Tests(w, spec, marked);
  }
  w.line("  });");
  w.line("});");
  return w.file(platformFile(spec, "aws-lambda", ".test.ts"));
}

function writeLambdaEvents(w: CodeWriter, spec: Spec): void {
  const media = hasMedia(spec);
  const bytes = hasBytesBody(spec);
  const parse = hasInt64(spec) ? "parseJson" : "JSON.parse";
  const styles = hasStyles(spec);
  w.line(`const isEmpty = (items: { [name: string]: ${styles ? "unknown" : "string"} }): boolean => Object.keys(items).length === 0;`);
  w.line();
  if (bytes) {
    w.line("const isBase64 = (testCase: RequestCase): boolean => testCase.base64 === true || testCase.request.bytes === true;");
    w.line();
  }
  if (media) {
    w.line("function carried(target: string, response: APIGatewayProxyResult): unknown {");
    w.line('  if (forms[target] === "binary") {');
    w.line('    return new Uint8Array(Buffer.from(response.body, "base64"));');
    w.line("  }");
    w.line('  if (forms[target] === "text") {');
    w.line("    return response.body;");
    w.line("  }");
    w.line(hasReplies(spec) ? `  return response.body === "" ? undefined : ${parse}(response.body);` : `  return ${parse}(response.body);`);
    w.line("}");
    w.line();
  }
  w.line("function bodyOf(request: Wire, base64: boolean): string | null {");
  w.line(bytes ? '  return request.body !== null && base64 && request.bytes !== true ? Buffer.from(request.body, "utf8").toString("base64") : request.body;' : '  return request.body !== null && base64 ? Buffer.from(request.body, "utf8").toString("base64") : request.body;');
  w.line("}");
  w.line();
  w.line("// A REST API (payload version 1.0) gives null for empty items and keeps the header names as written.");
  w.line("function eventV1(request: Wire, base64: boolean): APIGatewayProxyEvent {");
  w.line("  return {");
  w.line("    pathParameters: isEmpty(request.path) ? null : request.path,");
  if (styles) {
    w.line("    // A REST API gives the last text of a repeated name, beside the list of every text of each name.");
    w.line("    queryStringParameters: isEmpty(request.query) ? null : Object.fromEntries(queryPairs(request)),");
    w.line('    multiValueQueryStringParameters: isEmpty(request.query) ? null : Object.fromEntries(Object.entries(request.query).map(([name, texts]) => [name, typeof texts === "string" ? [texts] : texts])),');
  } else {
    w.line("    queryStringParameters: isEmpty(request.query) ? null : request.query,");
  }
  w.line("    headers: { ...request.header },");
  w.line("    body: bodyOf(request, base64),");
  w.line("    isBase64Encoded: base64,");
  // aislop-ignore-next-line ai-slop/double-type-assertion -- emitted text: the generated file needs this cast
  w.line("  } as unknown as APIGatewayProxyEvent;");
  w.line("}");
  w.line();
  w.line("// An HTTP API and a function URL (payload version 2.0) leave empty items out and give the header names in lower case.");
  w.line("function eventV2(request: Wire, base64: boolean): APIGatewayProxyEventV2 {");
  w.line("  const body = bodyOf(request, base64);");
  const cookied = spec.locations.includes("cookie");
  if (cookied) {
    w.line("  // An HTTP API gives the parts of the Cookie header as `cookies` and leaves the header out.");
    w.line("  const { cookie, ...headers } = Object.fromEntries(Object.entries(request.header).map(([name, text]) => [name.toLowerCase(), text]));");
  }
  w.line("  return {");
  w.line("    ...(isEmpty(request.path) ? {} : { pathParameters: request.path }),");
  if (styles) {
    w.line("    // An HTTP API joins the texts of a repeated name with commas and keeps the query text.");
    w.line('    ...(isEmpty(request.query) ? {} : { queryStringParameters: Object.fromEntries(Object.entries(request.query).map(([name, texts]) => [name, typeof texts === "string" ? texts : texts.join(",")])) }),');
    w.line("    rawQueryString: new URLSearchParams(queryPairs(request)).toString(),");
  } else {
    w.line("    ...(isEmpty(request.query) ? {} : { queryStringParameters: request.query }),");
  }
  if (cookied) {
    w.line("    headers,");
    w.line('    ...(cookie === undefined ? {} : { cookies: cookie.split(";") }),');
  } else {
    w.line("    headers: Object.fromEntries(Object.entries(request.header).map(([name, text]) => [name.toLowerCase(), text])),");
  }
  w.line("    ...(body === null ? {} : { body }),");
  w.line("    isBase64Encoded: base64,");
  // aislop-ignore-next-line ai-slop/double-type-assertion -- emitted text: the generated file needs this cast
  w.line("  } as unknown as APIGatewayProxyEventV2;");
  w.line("}");
  w.line();
}

function writeBase64Tests(w: CodeWriter, spec: Spec, marked: boolean): void {
  const bytes = hasBytesBody(spec);
  const binaryBody = spec.requestContentType === BINARY_TYPE;
  const form = hasFormBody(spec);
  const rejected = spec.output.rejected.status;
  // Both payload versions carry a Base64 body in `body` and `isBase64Encoded`, so one version shows how the handler reads it.
  w.line("  });");
  w.line();
  w.line('  describe("with a Base64 body in payload version 2.0", () => {');
  w.line("    const build = eventV2;");
  w.line();
  if (bytes) {
    w.line('    const baseBody = (): Buffer => {');
    w.line('      const { body, bytes } = (file.cases.find((testCase) => testCase.response === "accepted") as RequestCase).request;');
    w.line('      return Buffer.from(body ?? "", bytes ? "base64" : "utf8");');
    w.line("    };");
  } else {
    w.line("    const baseBody = (): Buffer => Buffer.from((file.cases.find((testCase) => testCase.response === \"accepted\") as RequestCase).request.body ?? \"{}\", \"utf8\");");
  }
  w.line();
  w.line("    it.each([");
  w.line('      { name: "Base64 text outside the alphabet", encode: () => "*" },');
  if (!binaryBody) w.line('      { name: "Base64 text of the byte 0xFF", encode: () => "/w==" },');
  w.line('      { name: "valid Base64 text followed by a character outside the alphabet", encode: (body: Buffer) => `${body.toString("base64")}*` },');
  w.line('      { name: "valid Base64 text followed by four characters outside the alphabet", encode: (body: Buffer) => `${body.toString("base64")}****` },');
  w.line('      { name: "valid Base64 text preceded by four characters outside the alphabet", encode: (body: Buffer) => `****${body.toString("base64")}` },');
  w.line('      { name: "valid Base64 text with an extra padding character", encode: (body: Buffer) => `${body.toString("base64")}=` },');
  if (!bytes && form) {
    w.line('      { name: "bytes that fail to decode as UTF-8 in a field after the base body", encode: (body: Buffer) => Buffer.concat([body, Buffer.from("&apitool_extra="), Buffer.from([0xff])]).toString("base64") },');
    // The mark stays in the name of the first field, which the core rule shows to leave a required item missing.
    if (marked) w.line('      { name: "a byte order mark before the first field", encode: (body: Buffer) => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]).toString("base64") },');
  } else if (!bytes) {
    w.line('      { name: "a byte order mark before the JSON text", encode: (body: Buffer) => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]).toString("base64") },');
    w.line("      {");
    w.line('        name: "bytes that fail to decode as UTF-8 inside a JSON string after the base body",');
    w.line("        encode: (body: Buffer) => {");
    w.line('          const [head, tail] = JSON.stringify({ ...JSON.parse(body.toString("utf8")), apitool_extra: "|" }).split("|");');
    w.line('          return Buffer.concat([Buffer.from(head as string), Buffer.from([0xff]), Buffer.from(tail as string)]).toString("base64");');
    w.line("        },");
    w.line("      },");
    w.block(firstString("      ", ".toString(\"base64\")"));
  }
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
  if (!binaryBody) writePaddingTests(w, form, rejected);
}

function writePaddingTests(w: CodeWriter, form: boolean, rejected: number): void {
  // Spaces after JSON and empty parts after form fields change no value, and give the Base64 text each length of padding.
  const [pad, unit] = form ? ["&", "ampersands"] : [" ", "spaces"];
  const padded = (count: string, extra: string): string =>
    `      const event = { ...build({ ...base.request, body: Buffer.concat([baseBody(), Buffer.from(${quote(pad)}.repeat(${count}))]).toString("base64")${extra} }, false), isBase64Encoded: true };`;
  w.line();
  w.line(`    it.each([0, 1, 2])("answers the accepted response for the base body followed by %i ${unit} in Base64 text", async (count) => {`);
  w.line('      const base = file.cases.find((testCase) => testCase.response === "accepted") as RequestCase;');
  w.line("      const { responses, calls } = recording();");
  w.line('      const context = { awsRequestId: "aaa" } as Context;');
  w.line(padded("count", ""));
  w.line();
  w.line("      const response = await handler(responses)(event, context);");
  w.line();
  w.line("      expect(response.statusCode).toBe(base.status);");
  w.line("      expectCall(calls, base, event, context);");
  w.line("    });");
  w.line();
  w.line(`    it.each([0, 1, 2])("answers the rejected response for the base body followed by %i ${unit} in Base64 text and an extra padding character", async (count) => {`);
  w.line('      const base = file.cases.find((testCase) => testCase.response === "accepted") as RequestCase;');
  w.line("      const { responses, calls } = recording();");
  w.line('      const context = { awsRequestId: "aaa" } as Context;');
  w.line(padded("count", " + \"=\""));
  w.line();
  w.line("      const response = await handler(responses)(event, context);");
  w.line();
  w.line(`      expect(response.statusCode).toBe(${rejected});`);
  w.line('      expectCall(calls, { ...base, response: "rejected" }, event, context);');
  w.line("    });");
}
