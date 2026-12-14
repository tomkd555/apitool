import { schemasOf } from "../core/depth.js";
import { fromText } from "../core/json.js";
import { decodeRequest, responseOf, type WireRequest } from "../core/requests.js";
import { BINARY_TYPE, bodyForm, defaultResponse, hasFormBody, hasReplies, hasStyles, headerTypeOf, isInt64, MULTIPART_TYPE, type Platform, responsesOf, type Spec } from "../core/schema.js";
import { CodeWriter, featuresOf } from "./code.js";
import { bodyForms } from "./typescript-replies.js";
import { hasInt64, key, PARSE_JSON, quote } from "./typescript.js";

/** Whether the requests of the case file can carry the bytes of a body as Base64 text: the body is a multipart body or a body of bytes. */
export const hasBytesBody = (spec: Spec): boolean => spec.locations.includes("body") && (spec.requestContentType === MULTIPART_TYPE || spec.requestContentType === BINARY_TYPE);

/** Whether a response of `spec` writes its body as text or as bytes. */
export const hasMedia = (spec: Spec): boolean => bodyForms(spec).some((form) => form !== "json");

const requestFileTypes = (replies: boolean): string[] => [
  "interface RequestCase {",
  "  id: string;",
  "  request: Wire;",
  "  base64?: true;",
  "  status: number;",
  "  response: string;",
  ...(replies ? ["  select?: string;"] : []),
  "  input?: unknown;",
  "}",
];

/** `styles` says that a query name may have a list of texts, which a spec with a styled query item needs. `bytes` says that a request may carry the bytes of its body as Base64 text. */
const wireType = (styles: boolean, bytes: boolean): string[] => [
  "interface Wire {",
  "  path: { [name: string]: string };",
  `  query: { [name: string]: string${styles ? " | string[]" : ""} };`,
  "  header: { [name: string]: string };",
  "  body: string | null;",
  ...(bytes ? ["  bytes?: true;"] : []),
  "}",
  "",
  ...(styles
    ? [
        "function queryPairs(request: Wire): Array<[string, string]> {",
        '  return Object.entries(request.query).flatMap(([name, texts]) => (typeof texts === "string" ? [texts] : texts).map((text): [string, string] => [name, text]));',
        "}",
        "",
      ]
    : []),
];

/** The shared part of the handler tests: the case file, the recording callbacks and the checks of one call. */
export function testPrelude(w: CodeWriter, spec: Spec, platform: Platform): void {
  const google = platform === "google-cloud-functions";
  const requestType = platform === "aws-lambda" ? "LambdaEvent" : google ? "Request" : "HttpRequest";
  const contextType = platform === "aws-lambda" ? "Context" : "InvocationContext";
  const replies = hasReplies(spec);
  const features = featuresOf(spec);

  w.block(wireType(hasStyles(spec), hasBytesBody(spec)));
  w.block(requestFileTypes(replies)).line();
  w.line("interface Call {");
  w.line("  target: string;");
  w.line("  args: unknown[];");
  w.line("}");
  w.line();
  const wide = hasInt64(spec);
  if (wide) w.block(PARSE_JSON.slice(1)).line();
  w.line(`const file = ${wide ? "parseJson" : "JSON.parse"}(readFileSync(new URL(${quote(`./${spec.endpoint}.requests.json`)}, import.meta.url), "utf8")) as {`);
  w.line("  responses: { [target: string]: unknown };");
  if (replies) w.line("  headers?: { [target: string]: { [name: string]: unknown } };");
  w.line("  cases: RequestCase[];");
  w.line("};");
  w.line();
  if (replies || features.typed) {
    const types = responsesOf(spec).flatMap(({ target, def }) => (def.schema ? [`${key(target)}: ${quote(headerTypeOf(def))}`] : []));
    w.line(`const contentTypes: { [target: string]: string } = { ${types.join(", ")} };`);
    w.line();
  }
  const media = hasMedia(spec);
  if (media) {
    const written = responsesOf(spec).flatMap(({ target, def }) => (def.schema && bodyForm(def) !== "json" ? [`${key(target)}: ${quote(bodyForm(def))}`] : []));
    w.line(`const forms: { [target: string]: string } = { ${written.join(", ")} };`);
    w.line();
    w.line("function sampleOf(target: string): unknown {");
    w.line('  return forms[target] === "binary" ? new Uint8Array(Buffer.from(file.responses[target] as string, "base64")) : file.responses[target];');
    w.line("}");
    w.line();
  }
  const sample = (target: string): string => (media ? `sampleOf(${target})` : `file.responses[${target}]`);
  writeRecording(w, spec, sample);
  w.line(`function expectCall(calls: Call[], testCase: RequestCase, request: ${requestType}${google ? "" : `, context: ${contextType}`}): void {`);
  w.line("  expect(calls.map((call) => call.target)).toEqual([testCase.response]);");
  w.line("  const args = (calls[0] as Call).args;");
  w.line('  if (testCase.response === "accepted") {');
  w.line("    expect(args[0]).toStrictEqual(inputSchema.parse(testCase.input));");
  w.line("  }");
  w.line('  const passed = testCase.response === "accepted" ? args.slice(1) : args;');
  w.line(`  expect(passed).toHaveLength(${google ? 1 : 2});`);
  w.line("  expect(passed[0]).toBe(request);");
  if (!google) w.line("  expect(passed[1]).toBe(context);");
  w.line("}");
  w.line();
  writeHeaderCases(w, spec);
}

function writeRecording(w: CodeWriter, spec: Spec, sample: (target: string) => string): void {
  const rules = spec.rules.filter((rule) => rule.response);
  const replies = hasReplies(spec);
  const wide = hasInt64(spec);
  if (replies) {
    const given = defaultResponse(spec);
    w.line("const sampleHeaders = file.headers ?? {};");
    w.line();
    w.line(`function replyOf(target: string${given ? ", status = 0" : ""}): { [field: string]: unknown } {`);
    w.line("  return {");
    if (given) w.line(`    ...(target === ${quote(given.name)} ? { status } : {}),`);
    w.line(`    ...(target in file.responses ? { body: ${sample("target")} } : {}),`);
    w.line("    ...(target in sampleHeaders ? { headers: sampleHeaders[target] } : {}),");
    w.line("  };");
    w.line("}");
    w.line();
    w.line("function headersOf(target: string): { [name: string]: string } {");
    w.line(`  const values = Object.entries(sampleHeaders[target] ?? {}).map(([name, value]) => [name, ${wide ? "String(value)" : 'typeof value === "string" ? value : JSON.stringify(value)'}]);`);
    w.line('  return { ...(target in contentTypes ? { "content-type": contentTypes[target] } : {}), ...Object.fromEntries(values) };');
    w.line("}");
    w.line();
    w.line('function recording(select = "accepted", reply: (target: string) => unknown = replyOf): { responses: Responses; calls: Call[] } {');
    w.line("  const calls: Call[] = [];");
    w.line("  const answer = (target: string, value: unknown) => (...args: unknown[]): never => {");
    w.line("    calls.push({ target, args });");
    w.line("    return value as never;");
    w.line("  };");
    w.line("  const responses: Responses = {");
    w.line('    accepted: answer("accepted", { response: select, ...(reply(select) as object) }),');
    w.line('    rejected: answer("rejected", reply("rejected")),');
    if (rules.length > 0) {
      w.line("    rules: {");
      for (const rule of rules) w.line(`      ${key(rule.id)}: answer(${quote(`rule:${rule.id}`)}, reply(${quote(`rule:${rule.id}`)})),`);
      w.line("    },");
    }
  } else {
    w.line("function recording(): { responses: Responses; calls: Call[] } {");
    w.line("  const calls: Call[] = [];");
    w.line("  const answer = (target: string) => (...args: unknown[]): never => {");
    w.line("    calls.push({ target, args });");
    w.line(`    return ${sample("target")} as never;`);
    w.line("  };");
    w.line("  const responses: Responses = {");
    w.line('    accepted: answer("accepted"),');
    w.line('    rejected: answer("rejected"),');
    if (rules.length > 0) {
      w.line("    rules: {");
      for (const rule of rules) w.line(`      ${key(rule.id)}: answer(${quote(`rule:${rule.id}`)}),`);
      w.line("    },");
    }
  }
  w.line("  };");
  w.line("  return { responses, calls };");
  w.line("}");
  w.line();
}

function writeHeaderCases(w: CodeWriter, spec: Spec): void {
  const headers = responsesOf(spec).flatMap(({ target, def }) => (def.headers ?? []).map((header) => ({ target, header })));
  if (headers.length > 0) {
    w.line("const headerCases = [");
    for (const { target, header } of headers) w.line(`  { target: ${quote(target)}, name: ${quote(header.name)}, required: ${header.required} },`);
    w.line("].flatMap((row) => {");
    w.line("  const testCase = file.cases.find((entry) => (entry.select ?? entry.response) === row.target);");
    w.line("  return testCase === undefined ? [] : [{ ...row, testCase }];");
    w.line("});");
    w.line();
    w.line("function without(target: string, name: string, status: number): (other: string) => unknown {");
    w.line("  return (other) => {");
    w.line(`    const reply = replyOf(other${defaultResponse(spec) !== undefined ? ", status" : ""});`);
    w.line("    if (other !== target) {");
    w.line("      return reply;");
    w.line("    }");
    w.line("    const { [name]: _left, ...kept } = reply.headers as { [header: string]: unknown };");
    w.line("    return { ...reply, headers: kept };");
    w.line("  };");
    w.line("}");
    w.line();
  }
}

/** Whether the accepted response of `spec` writes a JSON body with an integer of the format int64, which a test then fills with a bigint. */
export const hasWideBody = (spec: Spec): boolean => {
  const { accepted } = spec.output;
  return accepted.schema !== undefined && bodyForm(accepted) === "json" && schemasOf(accepted.schema).some(isInt64);
};

export const WIDEST = [
  "function widest(value: unknown): unknown {",
  '  if (typeof value === "number" && Number.isInteger(value)) {',
  "    return 9223372036854775807n;",
  "  }",
  "  if (Array.isArray(value)) {",
  "    return value.map(widest);",
  "  }",
  '  if (typeof value === "object" && value !== null) {',
  "    return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, widest(inner)]));",
  "  }",
  "  return value;",
  "}",
];

/** The test that the accepted body of a reply holds its integers with every digit. `pad` indents the test, `build` and `call` run the handler for `testCase`, and `body` is the expression of the body value of the response. */
export function wideBodyTest(w: CodeWriter, spec: Spec, pad: string, run: { build: string[]; call: string; body: string }): void {
  w.line();
  w.line(`${pad}it("writes an integer of the accepted body with every digit", async () => {`);
  w.line(`${pad}  const testCase = file.cases.find((entry) => entry.response === "accepted"${hasReplies(spec) ? ' && (entry.select ?? "accepted") === "accepted"' : ""}) as RequestCase;`);
  w.line(`${pad}  const sample = file.responses.accepted;`);
  w.line(`${pad}  file.responses.accepted = widest(sample);`);
  w.line(`${pad}  try {`);
  w.line(`${pad}    const { responses } = ${caseRecording(spec)};`);
  w.block(run.build.map((line) => `${pad}    ${line}`));
  w.line();
  w.line(`${pad}    const response = await ${run.call};`);
  w.line();
  w.line(`${pad}    expect(${run.body}).toEqual(file.responses.accepted);`);
  w.line(`${pad}  } finally {`);
  w.line(`${pad}    file.responses.accepted = sample;`);
  w.line(`${pad}  }`);
  w.line(`${pad}});`);
}

/** The row of a test table whose bytes fail to decode as UTF-8 inside the first string value of the base body, where a decoder that replaces them reads a string that the schema may accept. `suffix` ends the expression of the bytes. */
export function firstString(pad: string, suffix: string): string[] {
  return [
    `${pad}{`,
    `${pad}  name: "bytes that fail to decode as UTF-8 inside the first string value of the base body",`,
    `${pad}  encode: (body: Buffer) => {`,
    `${pad}    let marked = false;`,
    `${pad}    const text = JSON.stringify(JSON.parse(body.toString("utf8")), (_key, value: unknown) => {`,
    `${pad}      if (typeof value !== "string" || marked) {`,
    `${pad}        return value;`,
    `${pad}      }`,
    `${pad}      marked = true;`,
    `${pad}      return \`\${value}|\`;`,
    `${pad}    });`,
    `${pad}    const [head, tail = ""] = text.split("|");`,
    `${pad}    return Buffer.concat([Buffer.from(head as string), Buffer.from([0xff]), Buffer.from(tail)])${suffix};`,
    `${pad}  },`,
    `${pad}},`,
  ];
}

/** The tests of the header values and of the status that a reply gives. `call` runs the handler for `testCase` and `status` reads the status of its response. */
export function replyTests(w: CodeWriter, spec: Spec, hasAccepted: boolean, pad: string, run: { build: string[]; call: string; status: string; headers: string }): void {
  const headers = responsesOf(spec).flatMap(({ def }) => def.headers ?? []);
  const given = defaultResponse(spec);
  const arrange = (recording: string): void => {
    w.line(`${pad}  const { responses } = ${recording};`);
    w.block(run.build.map((line) => `${pad}  ${line}`));
  };
  if (headers.some((header) => header.required)) {
    w.line();
    w.line(`${pad}it.each(headerCases.filter((row) => row.required))("throws for the $target reply without the header $name", async ({ target, name, testCase }) => {`);
    arrange("recording(testCase.select, without(target, name, testCase.status))");
    w.line();
    w.line(`${pad}  await expect(${run.call}).rejects.toThrow(name);`);
    w.line(`${pad}});`);
  }
  if (headers.some((header) => !header.required)) {
    w.line();
    w.line(`${pad}it.each(headerCases.filter((row) => !row.required))("answers the $target response without the header $name that its reply leaves out", async ({ target, name, testCase }) => {`);
    arrange("recording(testCase.select, without(target, name, testCase.status))");
    w.line();
    w.line(`${pad}  const response = await ${run.call};`);
    w.line();
    w.line(`${pad}  const { [name]: _left, ...expected } = headersOf(target);`);
    w.line(`${pad}  expect(${run.headers}).toStrictEqual(expected);`);
    w.line(`${pad}});`);
  }
  if (given && hasAccepted) {
    const find = `${pad}  const testCase = file.cases.find((entry) => entry.select === ${quote(given.name)}) as RequestCase;`;
    w.line();
    w.line(`${pad}it.each([100, 599])("answers the ${given.name} response with the status %d that its reply gives", async (status) => {`);
    w.line(find);
    arrange(`recording(testCase.select, (target) => replyOf(target, status))`);
    w.line();
    w.line(`${pad}  const response = await ${run.call};`);
    w.line();
    w.line(`${pad}  expect(${run.status}).toBe(status);`);
    w.line(`${pad}});`);
    w.line();
    w.line(`${pad}it.each([99, 600, 200.5])("throws for the ${given.name} reply with the status %d", async (status) => {`);
    w.line(find);
    arrange(`recording(testCase.select, (target) => replyOf(target, status))`);
    w.line();
    w.line(`${pad}  await expect(${run.call}).rejects.toThrow(String(status));`);
    w.line(`${pad}});`);
  }
}

/** The recording callbacks of one case: where the callbacks return a reply, `accepted` returns the response the case selects. */
export function caseRecording(spec: Spec): string {
  if (!hasReplies(spec)) return "recording()";
  return featuresOf(spec).given ? "recording(testCase.select, (target) => replyOf(target, testCase.status))" : "recording(testCase.select)";
}

/**
 * Whether the mark U+FEFF before the body of the first accepted case of a form body gives the rejected response by the rule of the core:
 * the mark joins the name of the first field, so that a required item goes missing.
 */
export function markRejects(spec: Spec, requests: string): boolean {
  if (!hasFormBody(spec)) return false;
  // aislop-ignore-next-line ai-slop/double-type-assertion -- a JSON parse result has no static type; the case file is written by this tool
  const base = (fromText(requests) as unknown as { cases: Array<{ request: WireRequest; response: string }> }).cases.find((testCase) => testCase.response === "accepted");
  if (base === undefined || typeof base.request.body !== "string") return false;
  const marked: WireRequest = { ...base.request, body: `﻿${base.request.body}` };
  return responseOf(spec, decodeRequest(spec, marked)).response === "rejected";
}

export function writeUtf8Cases(w: CodeWriter, form: boolean): void {
  w.line("  it.each([");
  if (form) {
    w.line('    { name: "bytes that fail to decode as UTF-8 in a field", encode: () => Buffer.concat([Buffer.from("a="), Buffer.from([0xff])]) },');
    w.line('    { name: "bytes that fail to decode as UTF-8 in a field after the base body", encode: (body: Buffer) => Buffer.concat([body, Buffer.from("&apitool_extra="), Buffer.from([0xff])]) },');
  } else {
    w.line("    { name: \"bytes that fail to decode as UTF-8 inside a JSON string\", encode: () => Buffer.concat([Buffer.from('{\\\"a\\\":\\\"'), Buffer.from([0xff]), Buffer.from('\\\"}')]) },");
    w.line('    { name: "a byte order mark before the JSON text", encode: (body: Buffer) => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]) },');
    w.line("    {");
    w.line('      name: "bytes that fail to decode as UTF-8 inside a JSON string after the base body",');
    w.line("      encode: (body: Buffer) => {");
    w.line('        const [head, tail] = JSON.stringify({ ...JSON.parse(body.toString("utf8")), apitool_extra: "|" }).split("|");');
    w.line('        return Buffer.concat([Buffer.from(head as string), Buffer.from([0xff]), Buffer.from(tail as string)]);');
    w.line("      },");
    w.line("    },");
    w.block(firstString("    ", ""));
  }
}
