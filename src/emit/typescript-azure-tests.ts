import { hasFormBody, hasReplies, hasStyles, type Spec } from "../core/schema.js";
import { CodeWriter, featuresOf, type GeneratedFile } from "./code.js";
import { importPath, platformFile } from "./typescript-handler.js";
import { caseRecording, hasBytesBody, hasMedia, hasWideBody, replyTests, testPrelude, wideBodyTest, WIDEST, writeUtf8Cases } from "./typescript-handler-tests.js";
import { bodyForms } from "./typescript-replies.js";
import { hasInt64, header, quote } from "./typescript.js";

export function azureTestFile(spec: Spec, hasAccepted: boolean): GeneratedFile {
  const w = new CodeWriter();
  const bytes = hasBytesBody(spec);
  // The handler writes a JSON body as text then, as `jsonBody` has no text for a bigint.
  const written = hasInt64(spec) && bodyForms(spec).includes("json");

  w.line(header(spec));
  w.line('import { readFileSync } from "node:fs";');
  w.line('import { HttpRequest, HttpResponse, type HttpResponseInit, InvocationContext } from "@azure/functions";');
  w.line('import { describe, expect, it } from "vitest";');
  w.line(`import { handler, options, type Responses } from ${quote(importPath(spec, "azure-functions"))};`);
  w.line(`import { inputSchema } from ${quote(`./${spec.endpoint}.validator.js`)};`);
  w.line();
  testPrelude(w, spec, "azure-functions");
  writeAzureBuild(w, spec, written);
  if (hasWideBody(spec)) w.block(WIDEST).line();
  w.line('describe("handler", () => {');
  w.line('  it.each(file.cases)("answers $id with status $status and the $response response", async (testCase) => {');
  w.line(`    const { responses, calls } = ${caseRecording(spec)};`);
  w.line("    const context = new InvocationContext();");
  w.line("    const request = build(testCase.request);");
  w.line();
  w.line("    const response = (await handler(responses)(request, context)) as HttpResponseInit;");
  w.line();
  writeAzureExpectations(w, spec, written);
  w.line("    expectCall(calls, testCase, request, context);");
  w.line("  });");
  if (hasWideBody(spec)) {
    wideBodyTest(w, spec, "  ", {
      build: ["const context = new InvocationContext();", "const request = build(testCase.request);"],
      call: "handler(responses)(request, context)",
      body: 'carried("accepted", response as HttpResponseInit)',
    });
  }
  if (hasReplies(spec)) {
    replyTests(w, spec, hasAccepted, "  ", {
      build: ["const context = new InvocationContext();", "const request = build(testCase.request);"],
      call: "handler(responses)(request, context)",
      status: "(response as HttpResponseInit).status",
      headers: "(response as HttpResponseInit).headers",
    });
  }
  if (spec.locations.includes("body") && hasAccepted && !bytes) {
    const rejected = spec.output.rejected.status;
    w.line();
  writeUtf8Cases(w, hasFormBody(spec));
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
  writeOptionsTests(w, spec);
  return w.file(platformFile(spec, "azure-functions", ".test.ts"));
}

function writeAzureBuild(w: CodeWriter, spec: Spec, written: boolean): void {
  const media = hasMedia(spec);
  const bytes = hasBytesBody(spec);
  if (written) {
    w.line("function carried(target: string, response: HttpResponseInit): unknown {");
    w.line(`  return typeof response.body === "string"${media ? " && forms[target] === undefined" : ""} ? parseJson(response.body) : response.body;`);
    w.line("}");
    w.line();
  } else if (media) {
    w.line("function bodyField(target: string): { [field: string]: unknown } {");
    w.line('  return { [forms[target] === undefined ? "jsonBody" : "body"]: sampleOf(target) };');
    w.line("}");
    w.line();
  }
  w.line(bytes ? "function build(request: Wire): HttpRequest {" : "function build(request: Wire, body?: Uint8Array): HttpRequest {");
  w.line("  return new HttpRequest({");
  w.line(`    method: ${quote(spec.method)},`);
  if (hasStyles(spec)) {
    w.line("    // The request takes its query from the URL, which keeps every text of a repeated name.");
    w.line("    url: `http://localhost/api/aaa?${new URLSearchParams(queryPairs(request)).toString()}`,");
    w.line("    headers: request.header,");
  } else {
    w.line('    url: "http://localhost/api/aaa",');
    w.line("    headers: request.header,");
    w.line("    query: request.query,");
  }
  w.line("    params: request.path,");
  if (bytes) {
    w.line('    ...(request.body === null ? {} : { body: request.bytes ? { bytes: Buffer.from(request.body, "base64") } : { string: request.body } }),');
  } else {
    w.line("    ...(body !== undefined ? { body: { bytes: body } } : request.body === null ? {} : { body: { string: request.body } }),");
  }
  w.line("  });");
  w.line("}");
  w.line();
}

function writeAzureExpectations(w: CodeWriter, spec: Spec, written: boolean): void {
  const media = hasMedia(spec);
  if (written) {
    const [sent, headers] = hasReplies(spec)
      ? ["sent", "headersOf(sent)"]
      : ["testCase.response", featuresOf(spec).typed ? "{ \"content-type\": contentTypes[testCase.response] }" : '{ "content-type": "application/json" }'];
    if (hasReplies(spec)) w.line("    const sent = testCase.select ?? testCase.response;");
    w.line(`    expect({ ...response, body: undefined }).toStrictEqual({ status: testCase.status, headers: ${headers}, body: undefined });`);
    w.line(`    expect(carried(${sent}, response)).toEqual(${media ? `sampleOf(${sent})` : `file.responses[${sent}]`});`);
    w.line(`    expect(new HttpResponse(response).headers.get("content-type")).toBe(${hasReplies(spec) ? "contentTypes[sent] ?? null" : featuresOf(spec).typed ? "contentTypes[testCase.response]" : '"application/json"'});`);
  } else if (hasReplies(spec)) {
    w.line("    const sent = testCase.select ?? testCase.response;");
    w.line(`    expect(response).toStrictEqual({ status: testCase.status, headers: headersOf(sent), ${media ? "...bodyField(sent)" : "jsonBody: file.responses[sent]"} });`);
    w.line('    expect(new HttpResponse(response).headers.get("content-type")).toBe(contentTypes[sent] ?? null);');
  } else if (featuresOf(spec).typed) {
    w.line(`    expect(response).toEqual({ status: testCase.status, headers: { "content-type": contentTypes[testCase.response] }, ${media ? "...bodyField(testCase.response)" : "jsonBody: file.responses[testCase.response]"} });`);
    w.line('    expect(new HttpResponse(response).headers.get("content-type")).toBe(contentTypes[testCase.response]);');
  } else {
    w.line("    expect(response).toEqual({ status: testCase.status, jsonBody: file.responses[testCase.response] });");
    w.line('    expect(new HttpResponse(response).headers.get("content-type")).toBe("application/json");');
  }
}

function writeOptionsTests(w: CodeWriter, spec: Spec): void {
  const route = spec.path.replace(/^\//, "");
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
}
