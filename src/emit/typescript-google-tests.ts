import { hasFormBody, hasReplies, hasStyles, type Spec } from "../core/schema.js";
import { CodeWriter, featuresOf, type GeneratedFile } from "./code.js";
import { importPath, itemsOf, platformFile } from "./typescript-handler.js";
import { caseRecording, hasBytesBody, hasMedia, hasWideBody, replyTests, testPrelude, wideBodyTest, WIDEST, writeUtf8Cases } from "./typescript-handler-tests.js";
import { bodyForms } from "./typescript-replies.js";
import { hasInt64, header, quote } from "./typescript.js";

export function googleTestFile(spec: Spec, hasAccepted: boolean): GeneratedFile {
  const w = new CodeWriter();
  const media = hasMedia(spec);
  const bytes = hasBytesBody(spec);
  const replies = hasReplies(spec);
  const features = featuresOf(spec);
  const names = itemsOf(spec, "path").map((item) => item.name);
  const rejected = spec.output.rejected.status;

  w.line(header(spec));
  w.line('import { readFileSync } from "node:fs";');
  w.line('import type { Request, Response } from "@google-cloud/functions-framework";');
  w.line('import { describe, expect, it } from "vitest";');
  w.line(`import { handler, type Responses } from ${quote(importPath(spec, "google-cloud-functions"))};`);
  w.line(`import { inputSchema } from ${quote(`./${spec.endpoint}.validator.js`)};`);
  w.line();
  testPrelude(w, spec, "google-cloud-functions");
  writeGoogleHelpers(w, spec);
  if (hasWideBody(spec)) w.block(WIDEST).line();
  const sent = replies ? "sent" : "testCase.response";
  const carriedOf = (target: string): string => `carried(${media ? `${target}, ` : ""}response.body)`;
  w.line('describe("handler", () => {');
  w.line('  it.each(file.cases)("answers $id with status $status and the $response response", async (testCase) => {');
  w.line(`    const { responses, calls } = ${caseRecording(spec)};`);
  w.line("    const request = build(testCase.request);");
  w.line();
  w.line("    const response = await answer(responses, request);");
  w.line();
  if (replies) w.line("    const sent = testCase.select ?? testCase.response;");
  w.line("    expect(response.statusCode).toBe(testCase.status);");
  w.line(`    expect(response.headers).toStrictEqual(${replies ? "headersOf(sent)" : `{ "content-type": ${features.typed ? "contentTypes[testCase.response]" : '"application/json"'} }`});`);
  w.line(`    expect(${carriedOf(sent)}).toEqual(${media ? `sampleOf(${sent})` : `file.responses[${sent}]`});`);
  w.line("    expectCall(calls, testCase, request);");
  w.line("  });");
  const run = { build: ["const request = build(testCase.request);"], call: "answer(responses, request)" };
  if (hasWideBody(spec)) wideBodyTest(w, spec, "  ", { ...run, body: carriedOf('"accepted"') });
  if (replies) replyTests(w, spec, hasAccepted, "  ", { ...run, status: "response.statusCode", headers: "response.headers" });
  if (spec.locations.includes("body") && hasAccepted && !bytes) {
    w.line();
  writeUtf8Cases(w, hasFormBody(spec));
    w.line('  ])("answers the rejected response for $name", async ({ encode }) => {');
    w.line('    const base = file.cases.find((testCase) => testCase.response === "accepted") as RequestCase;');
    w.line("    const { responses, calls } = recording();");
    w.line('    const request = build(base.request, encode(Buffer.from(base.request.body ?? "{}", "utf8")));');
    w.line();
    w.line("    const response = await answer(responses, request);");
    w.line();
    w.line(`    expect(response.statusCode).toBe(${rejected});`);
    w.line('    expectCall(calls, { ...base, response: "rejected" }, request);');
    w.line("  });");
  }
  if (names.length > 0 && hasAccepted) {
    const template = (text: string): string => quote(spec.path.replace(`{${names[0] as string}}`, text));
    w.line();
    w.line("  it.each([");
    w.line('    { name: "a path with one more segment", path: (texts: Wire["path"]) => `${pathOf(texts)}/a` },');
    w.line('    { name: "a path whose literal part differs", path: (texts: Wire["path"]) => `/a${pathOf(texts)}` },');
    w.line(`    { name: "a path item text with a malformed escape", path: (texts: Wire["path"]) => pathOf(texts, ${template("%ZZ")}) },`);
    w.line(`    { name: "a path item text with bytes that are no UTF-8", path: (texts: Wire["path"]) => pathOf(texts, ${template("%FF")}) },`);
    w.line('  ])("answers the rejected response for $name", async ({ path }) => {');
    w.line('    const base = file.cases.find((testCase) => testCase.response === "accepted") as RequestCase;');
    w.line("    const { responses, calls } = recording();");
    w.line("    const request = build(base.request, undefined, path(base.request.path));");
    w.line();
    w.line("    const response = await answer(responses, request);");
    w.line();
    w.line(`    expect(response.statusCode).toBe(${rejected});`);
    w.line('    expectCall(calls, { ...base, response: "rejected" }, request);');
    w.line("  });");
  }
  w.line("});");
  return w.file(platformFile(spec, "google-cloud-functions", ".test.ts"));
}

function writeGoogleHelpers(w: CodeWriter, spec: Spec): void {
  const media = hasMedia(spec);
  const bytes = hasBytesBody(spec);
  const features = featuresOf(spec);
  const forms = bodyForms(spec);
  const names = itemsOf(spec, "path").map((item) => item.name);
  if (names.length > 0) {
    w.line(`const PATH_TEMPLATE = ${quote(spec.path)};`);
    w.line();
    w.line("function segment(text: string): string {");
    w.line('  return Array.from(Buffer.from(text, "utf8"), (byte) => (/[A-Za-z0-9._~-]/.test(String.fromCharCode(byte)) ? String.fromCharCode(byte) : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`)).join("");');
    w.line("}");
    w.line();
    w.line("function pathOf(texts: { [name: string]: string }, template = PATH_TEMPLATE): string {");
    w.line("  // A slash in place of a missing text keeps the path from matching the template, as no text of a path item holds one.");
    w.line('  return template.replace(/\\{(\\w+)\\}/g, (_whole, name: string) => (Object.hasOwn(texts, name) ? segment(texts[name] as string) : "/"));');
    w.line("}");
    w.line();
  }
  w.line(`function build(request: Wire, body?: Uint8Array, path = ${names.length > 0 ? "pathOf(request.path)" : quote(spec.path)}): Request {`);
  w.line(`  const query = new URLSearchParams(${hasStyles(spec) ? "queryPairs(request)" : "request.query"}).toString();`);
  w.line("  return {");
  w.line("    url: query === \"\" ? path : `${path}?${query}`,");
  w.line("    // Node.js gives the header names in lower case.");
  w.line("    headers: Object.fromEntries(Object.entries(request.header).map(([name, text]) => [name.toLowerCase(), text])),");
  w.line(`    ...(body !== undefined ? { rawBody: Buffer.from(body) } : request.body === null ? {} : { rawBody: Buffer.from(request.body, ${bytes ? 'request.bytes ? "base64" : "utf8"' : '"utf8"'}) }),`);
  // aislop-ignore-next-line ai-slop/double-type-assertion -- emitted text: the generated file needs this cast
  w.line("  } as unknown as Request;");
  w.line("}");
  w.line();
  w.line("class FakeResponse {");
  w.line("  statusCode = 0;");
  w.line("  headers: { [name: string]: string } = {};");
  w.line("  body: Buffer | undefined;");
  w.line();
  w.line("  setHeader(name: string, value: string): void {");
  w.line("    this.headers[name] = value;");
  w.line("  }");
  w.line();
  w.line("  end(body?: string | Uint8Array): void {");
  w.line('    this.body = body === undefined ? undefined : typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.from(body);');
  w.line("  }");
  w.line("}");
  w.line();
  w.line("async function answer(responses: Responses, request: Request): Promise<FakeResponse> {");
  w.line("  const response = new FakeResponse();");
  // aislop-ignore-next-line ai-slop/double-type-assertion -- emitted text: the generated file needs this cast
  w.line("  await handler(responses)(request, response as unknown as Response);");
  w.line("  return response;");
  w.line("}");
  w.line();
  const parse = hasInt64(spec) ? "parseJson" : "JSON.parse";
  w.line(`function carried(${media ? "target: string, " : ""}body: Buffer | undefined): unknown {`);
  if (features.bodiless) {
    w.line("  if (body === undefined) {");
    w.line("    return undefined;");
    w.line("  }");
  }
  if (forms.includes("binary")) {
    w.line('  if (forms[target] === "binary") {');
    w.line("    return new Uint8Array(body as Buffer);");
    w.line("  }");
  }
  if (forms.includes("text")) {
    w.line('  if (forms[target] === "text") {');
    w.line('    return (body as Buffer).toString("utf8");');
    w.line("  }");
  }
  w.line(`  return ${parse}((body as Buffer).toString("utf8"));`);
  w.line("}");
  w.line();
}
