import { bodyForm, hasReplies, headerTypeOf, isInt64, JSON_TYPE, type Platform, type ResponseDef, type ResponseHeader, responsesOf, type Spec } from "../core/schema.js";
import { CodeWriter, type Features } from "./code.js";
import { resultType } from "./typescript-handler.js";
import { key, member, quote } from "./typescript.js";

const HEADER_TYPES = { string: "string", integer: "number", number: "number", boolean: "boolean" } as const;

/** The type of the header values of a reply, such as `{ "X-Count": number; "X-Trace"?: string }`. */
function headersType(headers: ResponseHeader[]): string {
  const fields = headers.map((header) => `${key(header.name)}${header.required ? "" : "?"}: ${isInt64(header.schema) ? "bigint" : HEADER_TYPES[header.schema.type]}`);
  return `{ ${fields.join("; ")} }`;
}

/** The type of the reply of one response: its status where the reply gives it, its body and its header values. */
function replyType(def: ResponseDef, status: number | "default", bodyType: string): string {
  const fields: string[] = [];
  if (status === "default") fields.push("status: number");
  if (def.schema) fields.push(`body: ${bodyType}`);
  if (def.headers) fields.push(`headers${def.headers.some((header) => header.required) ? "" : "?"}: ${headersType(def.headers)}`);
  return fields.length === 0 ? "Record<never, never>" : `{ ${fields.join("; ")} }`;
}

type Form = ReturnType<typeof bodyForm>;

/** The form of the body of each response of `spec` that has a body. */
export const bodyForms = (spec: Spec): Form[] => responsesOf(spec).flatMap(({ def }) => (def.schema ? [bodyForm(def)] : []));

/** The forms of a body that the function `send` tests for: the last form it writes is the one that no test selects. */
function testedForms(forms: Form[], features: Features): Form[] {
  const written: Form[] = [...(forms.includes("binary") ? ["binary" as const] : []), ...(forms.includes("text") ? ["text" as const] : []), ...(forms.includes("json") || features.bodiless ? ["json" as const] : [])];
  return written.slice(0, -1);
}

/** The plan of one response: what the handler writes for it apart from the reply. `tested` holds the forms that the function `send` tests for. */
function plan(def: ResponseDef, status: number | "default", features: Features, tested: Form[]): string {
  const fields: string[] = [];
  if (status !== "default") fields.push(`status: ${status}`);
  if (def.schema) fields.push(`type: ${quote(headerTypeOf(def))}`);
  if (def.schema && tested.includes(bodyForm(def))) fields.push(`form: ${quote(bodyForm(def))}`);
  if (features.headers && (def.headers !== undefined || !features.sparse)) fields.push(`headers: [${(def.headers ?? []).map((header) => (features.mixed ? `[${quote(header.name)}, ${header.required}]` : quote(header.name))).join(", ")}]`);
  return `{ ${fields.join(", ")} }`;
}

/** The reply types of a spec whose callbacks return a reply, with the plan of each response. */
export function replyTypes(w: CodeWriter, spec: Spec, features: Features): void {
  const { accepted, rejected, others } = spec.output;
  const forms = bodyForms(spec);
  const tested = testedForms(forms, features);
  const rules = spec.rules.flatMap((rule) => (rule.response ? [{ id: rule.id, response: rule.response }] : []));
  w.line("/** The reply of each response of `output`, by response name: its body and its header values. */");
  w.line("export interface Replies {");
  w.line(`  accepted: ${replyType(accepted, accepted.status, "Accepted")};`);
  w.line(`  rejected: ${replyType(rejected, rejected.status, "Rejected")};`);
  for (const other of others) w.line(`  ${key(other.name)}: ${replyType(other, other.status, `OtherResponses[${quote(other.name)}]`)};`);
  w.line("}");
  w.line();
  w.line("/** What the callback `accepted` returns: one response of `output`, which `response` names. */");
  w.line("export type Reply = { [Name in keyof Replies]: { response: Name } & Replies[Name] }[keyof Replies];");
  w.line();
  if (rules.length > 0) {
    w.line("/** The reply of each rule that answers a violation with its own response, by rule id. */");
    w.line("export interface RuleReplies {");
    for (const { id, response } of rules) w.line(`  ${key(id)}: ${replyType(response, response.status, `RuleResponses[${quote(id)}]`)};`);
    w.line("}");
    w.line();
  }
  w.line("/** What the handler writes for a response apart from its reply. */");
  w.line("interface Plan {");
  w.line(`  status${features.given ? "?" : ""}: number;`);
  w.line(`  type${features.bodiless ? "?" : ""}: string;`);
  if (tested.length > 0) w.line(`  form?: ${tested.map((form) => quote(form)).join(" | ")};`);
  if (features.headers) w.line(`  headers${features.sparse ? "?" : ""}: ReadonlyArray<${features.mixed ? "readonly [name: string, required: boolean]" : "string"}>;`);
  w.line("}");
  w.line();
  w.line("interface Answer {");
  w.line("  response?: string;");
  if (features.given) w.line("  status?: number;");
  w.line("  body?: unknown;");
  if (features.headers) w.line("  headers?: { [name: string]: unknown };");
  w.line("}");
  w.line();
  w.line("const plans: { [Name in keyof Replies]: Plan } = {");
  w.line(`  accepted: ${plan(accepted, accepted.status, features, tested)},`);
  w.line(`  rejected: ${plan(rejected, rejected.status, features, tested)},`);
  for (const other of others) w.line(`  ${key(other.name)}: ${plan(other, other.status, features, tested)},`);
  w.line("};");
  w.line();
  if (rules.length > 0) {
    w.line("const rulePlans: { [Id in keyof RuleReplies]: Plan } = {");
    for (const { id, response } of rules) w.line(`  ${key(id)}: ${plan(response, response.status, features, tested)},`);
    w.line("};");
    w.line();
  }
}

/** The function that writes the response of a plan from a reply. */
export function sendFunction(w: CodeWriter, platform: Platform, features: Features, forms: Form[], wide: boolean): void {
  const lambda = platform === "aws-lambda";
  const google = platform === "google-cloud-functions";
  // A bigint has no JSON text for `JSON.stringify`, and the platform of Azure Functions writes `jsonBody` with it.
  const written = wide && forms.includes("json");
  const stringify = written ? "toText" : "JSON.stringify";
  w.line("/** The response of `plan` with the body and the header values of `answer`. */");
  w.line(`function send(plan: Plan, answer: Answer): ${resultType(platform)} {`);
  if (features.given) {
    w.line("  const status = plan.status ?? answer.status ?? NaN;");
    w.line("  if (!Number.isInteger(status) || status < 100 || status > 599) {");
    w.line("    throw new Error(`The reply has the status ${status}. Give an integer from 100 to 599.`);");
    w.line("  }");
  }
  if (features.bodiless) {
    w.line("  const headers: { [name: string]: string } = {};");
    w.line("  if (plan.type !== undefined) {");
    w.line('    headers["content-type"] = plan.type;');
    w.line("  }");
  } else {
    w.line('  const headers: { [name: string]: string } = { "content-type": plan.type };');
  }
  if (features.headers) {
    const text = features.nonText && !wide ? 'typeof value === "string" ? value : JSON.stringify(value)' : "String(value)";
    const lines = ["const values = answer.headers ?? {};", `for (const ${features.mixed ? "[name, required]" : "name"} of plan.headers) {`, "  const value = values[name];"];
    if (features.mixed) {
      lines.push("  if (value != null) {", `    headers[name] = ${text};`, "  } else if (required) {", "    throw new Error(`The reply lacks the header ${name}.`);", "  }");
    } else if (features.required) {
      lines.push("  if (value == null) {", "    throw new Error(`The reply lacks the header ${name}.`);", "  }", `  headers[name] = ${text};`);
    } else {
      lines.push("  if (value != null) {", `    headers[name] = ${text};`, "  }");
    }
    lines.push("}");
    if (features.sparse) w.line("  if (plan.headers !== undefined) {");
    for (const line of lines) w.line(`${features.sparse ? "    " : "  "}${line}`);
    if (features.sparse) w.line("  }");
  }
  const status = features.given ? "status" : "plan.status";
  if (forms.some((form) => form !== "json")) {
    const sent = lambda ? `statusCode: ${status}` : `status${features.given ? "" : ": plan.status"}`;
    const json = lambda
      ? `{ ${sent}, headers, body: ${forms.includes("json") ? (features.bodiless ? `plan.type === undefined ? "" : ${stringify}(answer.body)` : `${stringify}(answer.body)`) : '""'} }`
      : written || google
        ? `{ ${sent}, headers, body: ${stringify}(answer.body) }`
        : `{ ${sent}, headers, jsonBody: answer.body }`;
    const choices: Array<[Form, string]> = [];
    if (forms.includes("binary")) {
      choices.push(["binary", lambda ? `{ ${sent}, headers, body: Buffer.from(answer.body as Uint8Array).toString("base64"), isBase64Encoded: true }` : `{ ${sent}, headers, body: answer.body as Uint8Array }`]);
    }
    if (forms.includes("text")) choices.push(["text", `{ ${sent}, headers, body: answer.body as string }`]);
    if (forms.includes("json") || features.bodiless) choices.push(["json", json]);
    const last = choices.pop() as [Form, string];
    for (const [form, value] of choices) {
      w.line(`  if (plan.form === ${quote(form)}) {`);
      w.line(`    return ${value};`);
      w.line("  }");
    }
    w.line(`  return ${last[1]};`);
  } else if (lambda) {
    const body = features.bodiless ? `plan.type === undefined ? "" : ${stringify}(answer.body)` : `${stringify}(answer.body)`;
    w.line(`  return { statusCode: ${status}, headers, body: ${body} };`);
  } else {
    // A reply without a body has no `body`: the platform of Azure Functions writes no body for an undefined `jsonBody`, and `JSON.stringify` gives undefined for it.
    w.line(`  return { status${features.given ? "" : ": plan.status"}, headers, ${written || google ? `body: ${stringify}(answer.body)` : "jsonBody: answer.body"} };`);
  }
  w.line("}");
  w.line();
}

/** The Responses interface, which the platforms share apart from the request type and the context type, which Google Cloud Run functions lack. */
export function responsesInterface(w: CodeWriter, spec: Spec, requestType: string, contextType: string | undefined): void {
  const withResponse = spec.rules.some((rule) => rule.response);
  const replies = hasReplies(spec);
  const params = `request: ${requestType}${contextType === undefined ? "" : `, context: ${contextType}`}`;
  const tail = `(${params})`;
  const [accepted, rejected, rule, ruleKeys] = replies ? ["Reply", 'Replies["rejected"]', "RuleReplies[Id]", "RuleReplies"] : ["Accepted", "Rejected", "RuleResponses[Id]", "RuleResponses"];
  w.line("/** The callbacks of the handler: one for each response of the spec. */");
  w.line("export interface Responses {");
  w.line(`  accepted(input: Input, ${params}): ${accepted} | Promise<${accepted}>;`);
  w.line(`  rejected${tail}: ${rejected} | Promise<${rejected}>;`);
  if (withResponse) {
    w.line("  rules: {");
    w.line(`    [Id in keyof ${ruleKeys}]: ${tail} => ${rule} | Promise<${rule}>;`);
    w.line("  };");
  }
  w.line("}");
  w.line();
}

/** The third argument of `reply` for a JSON response with a content type of its own, and nothing for the others. */
export const ownType = (def: ResponseDef): string => (bodyForm(def) === "json" && def.contentType !== undefined && def.contentType !== JSON_TYPE ? `, ${quote(def.contentType)}` : "");

const REPLY_NAMES = { json: "reply", text: "replyText", binary: "replyBytes" } as const;

/** The call that writes the response `def` with the status `status` and the body `call`, where the callbacks return a body. */
export const replyCall = (def: ResponseDef, status: number, call: string): string => `${REPLY_NAMES[bodyForm(def)]}(${status}, ${call}${ownType(def)})`;

/** The lines that choose the response for the rejected input; `reply` or `send` writes the answer. */
export function rejection(w: CodeWriter, spec: Spec, args: string): void {
  const withResponse = spec.rules.filter((rule) => rule.response);
  const replies = hasReplies(spec);
  if (withResponse.length > 0) {
    w.line("    // Zod reports the issues of the items before those of the rules, so a rule as the first issue shows that every item meets its schema.");
    w.line("    const [first] = result.error.issues.map((issue) => issue.message);");
    for (const rule of withResponse) {
      const response = rule.response as NonNullable<typeof rule.response>;
      const call = `await responses.rules${member(rule.id)}(${args})`;
      w.line(`    if (first === ${quote(`rule:${rule.id}`)}) {`);
      w.line(replies ? `      return send(rulePlans${member(rule.id)}, ${call});` : `      return ${replyCall(response, response.status, call)};`);
      w.line("    }");
    }
  }
  const call = `await responses.rejected(${args})`;
  w.line(replies ? `    return send(plans.rejected, ${call});` : `    return ${replyCall(spec.output.rejected, spec.output.rejected.status, call)};`);
}
