import { hasReplies, hasStyles, type Item, JSON_TYPE, type Location, type Platform, type ResponseDef, type ResponseHeader, responsesOf, type Schema, type Spec } from "../core/schema.js";
import { schemasOf } from "../core/depth.js";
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

const PAIR_TYPE = "type Pair = readonly [name: string, text: string];";

const QUERY_PAIRS = [
  "/** The pairs of the query: from the query text of payload version 2.0, else from the lists of version 1.0. */",
  "function queryPairs(request: LambdaEvent): Pair[] {",
  '  if ("rawQueryString" in request) {',
  "    return Array.from(new URLSearchParams(request.rawQueryString));",
  "  }",
  "  return Object.entries(request.multiValueQueryStringParameters ?? {}).flatMap(([name, texts]) => (texts as string[]).map((text): Pair => [name, text]));",
  "}",
];

const PAIRS_OF = [
  '/** The pairs of form text: a part splits at its first "=", "+" is a space and a percent sequence is read as UTF-8. Throws for a broken percent sequence. */',
  "function pairsOf(text: string): Pair[] {",
  '  const part = (piece: string): string => decodeURIComponent(piece.replaceAll("+", " "));',
  "  return text",
  '    .split("&")',
  '    .filter((piece) => piece !== "")',
  "    .map((piece): Pair => {",
  '      const at = piece.indexOf("=");',
  '      return at < 0 ? [part(piece), ""] : [part(piece.slice(0, at)), part(piece.slice(at + 1))];',
  "    });",
  "}",
];

const FIELDS = [
  "/** How the texts under a place are read: as JSON with `json`, else as received. `items`, `properties` and `other` hold the shapes of the places under an array and an object that are read as JSON or hold such a place. */",
  "interface Shape {",
  "  json?: true;",
  "  items?: Shape;",
  "  properties?: Map<string, Shape>;",
  "  other?: Shape;",
  "}",
  "",
  "/** The shape of a place whose texts are read as received. */",
  "const AS_TEXT: Shape = {};",
  "",
  "/** The places under an array or an object. */",
  "interface Branch {",
  "  array: boolean;",
  "  children: Map<string, Node>;",
  "}",
  "",
  "type Node = Branch | { array: null; text: string };",
  "",
  "/** The steps of a name: `a[b][]` gives `a`, `b` and the empty step. A name outside the bracket form is one step. */",
  "function steps(name: string): string[] {",
  "  const match = /^([^[\\]]+)((?:\\[[^[\\]]*\\])*)$/.exec(name);",
  '  if (match === null || match[2] === "") {',
  "    return [name];",
  "  }",
  '  return [match[1], ...match[2].slice(1, -1).split("][")];',
  "}",
  "",
  "/** Puts `text` at the place that `path` leads to under `root`. Returns false for a place that holds a value already or a value of another kind. */",
  "function place(root: Map<string, Node>, path: string[], text: string): boolean {",
  "  let holder = root;",
  "  let key = path[0];",
  "  for (const step of path.slice(1)) {",
  "    const array = /^(?:0|[1-9][0-9]*)?$/.test(step);",
  "    const next: Node = holder.get(key) ?? { array, children: new Map<string, Node>() };",
  "    if (next.array !== array) {",
  "      return false;",
  "    }",
  "    holder.set(key, next);",
  "    holder = (next as Branch).children;",
  "    // An empty step stands for the next element of the array.",
  '    key = step === "" ? String(holder.size) : step;',
  "  }",
  "  if (holder.has(key)) {",
  "    return false;",
  "  }",
  "  holder.set(key, { array: null, text });",
  "  return true;",
  "}",
  "",
  "/** Whether each array at or under `node` holds its elements under the indices from 0 on. */",
  "function whole(node: Node): boolean {",
  "  if (node.array === null) {",
  "    return true;",
  "  }",
  "  return Array.from(node.children).every(([, child], index) => (node.array === false || node.children.has(String(index))) && whole(child));",
  "}",
  "",
  "/** The value of `node`: a text is read by `shape`, and the places under an array or an object by the shapes that `shape` holds for them. */",
  "function valueOf(node: Node, shape: Shape): unknown {",
  "  if (node.array === null) {",
  "    return shape.json ? read(node.text) : node.text;",
  "  }",
  "  if (node.array) {",
  "    return Array.from(node.children, (_, index) => valueOf(node.children.get(String(index)) as Node, shape.items ?? AS_TEXT));",
  "  }",
  "  return Object.fromEntries(Array.from(node.children, ([name, child]) => [name, valueOf(child, shape.properties?.get(name) ?? shape.other ?? AS_TEXT)]));",
  "}",
  "",
  "/** The value of the fields that `pairs` hold, read by `shape`, or `undefined` when the decoding rule cannot read the pairs. */",
  "function fields(pairs: Pair[], shape: Shape): { [field: string]: unknown } | undefined {",
  "  const root: Branch = { array: false, children: new Map<string, Node>() };",
  "  for (const [name, text] of pairs) {",
  "    if (!place(root.children, steps(name), text)) {",
  "      return undefined;",
  "    }",
  "  }",
  "  return whole(root) ? (valueOf(root, shape) as { [field: string]: unknown }) : undefined;",
  "}",
];

const PARSE_FORM = [
  "/** The fields of the form text `body`; their value is `undefined` when the decoding rule cannot read the pairs. `undefined` for a body that fails to decode. `base64` says that `body` holds Base64 text of UTF-8 text. */",
  "function parseBody(body: string, base64: boolean): { value: unknown } | undefined {",
  "  let pairs: Pair[];",
  "  try {",
  "    pairs = pairsOf(base64 ? decode(body) : body);",
  "  } catch {",
  "    // The body fails to decode as Base64 of UTF-8 text, or a percent sequence is broken.",
  "    return undefined;",
  "  }",
  "  return { value: fields(pairs, BODY) };",
  "}",
];

const PARSE_FORM_BYTES = [
  "/** The fields of the form text that `bytes` hold as UTF-8; their value is `undefined` when the decoding rule cannot read the pairs. `undefined` for bytes that fail to decode. */",
  "function parseBody(bytes: ArrayBuffer): { value: unknown } | undefined {",
  "  let pairs: Pair[];",
  "  try {",
  '    pairs = pairsOf(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));',
  "  } catch {",
  "    // The bytes fail to decode as UTF-8 text, or a percent sequence is broken.",
  "    return undefined;",
  "  }",
  "  return { value: fields(pairs, BODY) };",
  "}",
];

/** The parts of the shape of a value of `schema` beside `json`: the shapes of the places under it that are read as JSON or hold such a place. */
function shapeParts(schema: Schema): string[] {
  const parts: string[] = [];
  if (schema.type === "array") {
    const items = shapeOf(schema.items);
    if (items !== undefined) parts.push(`items: ${items}`);
  }
  if (schema.type === "object") {
    const other = typeof schema.additionalProperties === "object" ? shapeOf(schema.additionalProperties) : undefined;
    const properties = propertyShapes(schema.properties, other !== undefined);
    if (properties !== undefined) parts.push(properties);
    if (other !== undefined) parts.push(`other: ${other}`);
  }
  return parts;
}

/**
 * The entry `properties` of a shape for the named schemas whose texts are read as JSON, or `undefined` when there is
 * none. With `all`, a string has an entry too: the other properties of its object are read as JSON.
 */
function propertyShapes(properties: Array<{ name: string; schema: Schema }>, all = false): string | undefined {
  const shapes = properties.flatMap((property) => {
    const shape = shapeOf(property.schema) ?? (all ? "AS_TEXT" : undefined);
    return shape === undefined ? [] : [`[${quote(property.name)}, ${shape}]`];
  });
  return shapes.length === 0 ? undefined : `properties: new Map([${shapes.join(", ")}])`;
}

/** The shape by which the texts of a value of `schema` are read, or `undefined` for a string, whose text is read as received. */
function shapeOf(schema: Schema): string | undefined {
  if (schema.type === "string") return undefined;
  if (schema.definition !== undefined) return `${schema.definition}Shape`;
  const parts = shapeParts(schema);
  return parts.length === 0 ? "AS_JSON" : `{ json: true, ${parts.join(", ")} }`;
}

/** The lines that put the value of a query item with a style into `query`; `find` is the expression of its one text. */
function styledLines(item: Item, find: string, missing: string): string[] {
  const target = `query${member(item.name)}`;
  const elements = item.schema.type === "array" ? item.schema.items : item.schema;
  if (item.style === "deepObject") {
    return [
      "    {",
      `      const own = pairs.filter(([name]) => steps(name)[0] === ${quote(item.name)});`,
      "      if (own.length > 0) {",
      `        const held = fields(own, { ${propertyShapes([item]) as string} });`,
      "        // Pairs that the rule cannot read give the first text, which the schema rejects.",
      `        ${target} = held === undefined ? own[0][1] : held${member(item.name)};`,
      "      }",
      "    }",
    ];
  }
  if (item.style === "form") {
    return [
      "    {",
      `      const elements = pairs.filter(([name]) => name === ${quote(item.name)}).map(([, text]) => ${elements.type === "string" ? "text" : "read(text)"});`,
      "      if (elements.length > 0) {",
      `        ${target} = elements;`,
      "      }",
      "    }",
    ];
  }
  return [
    "    {",
    `      const text = ${find};`,
    `      if (text !== ${missing}) {`,
    `        ${target} = text === "" ? [] : text.split(",")${elements.type === "string" ? "" : ".map(read)"};`,
    "      }",
    "    }",
  ];
}

const platformFile =(spec: Spec, platform: Platform, extension: string): string => `${spec.endpoint}.${platform}${extension}`;

const importPath = (spec: Spec, platform: Platform): string => `./${spec.endpoint}.${platform}.js`;

const itemsOf = (spec: Spec, location: Location): Spec["items"] => spec.items.filter((item) => item.location === location);

const tableName = (location: Location): string => `${location}Items`;

/** What the responses of a spec ask of the code that sends a reply. */
interface Features {
  /** A response has no body. */
  bodiless: boolean;
  /** A response declares headers. */
  headers: boolean;
  /** A header has a type other than string. */
  nonText: boolean;
  /** Some headers are required and some are optional, so each header name goes with whether it is required. */
  mixed: boolean;
  /** Every header is required. */
  required: boolean;
  /** Every header is optional and a response has none, so a plan holds header names only where its response has headers. */
  sparse: boolean;
  /** A response has the status `default`, so its reply gives the status. */
  given: boolean;
  /** A response names a content type of its own; the code that sends a response body takes the type then. */
  typed: boolean;
}

function featuresOf(spec: Spec): Features {
  const all = responsesOf(spec);
  const headers = all.flatMap(({ def }) => def.headers ?? []);
  const required = headers.filter((header) => header.required).length;
  return {
    bodiless: all.some(({ def }) => def.schema === undefined),
    headers: headers.length > 0,
    nonText: headers.some((header) => header.schema.type !== "string"),
    mixed: required > 0 && required < headers.length,
    required: required === headers.length,
    sparse: headers.length > 0 && required === 0 && all.some(({ def }) => def.headers === undefined),
    given: all.some(({ status }) => status === "default"),
    typed: all.some(({ def }) => def.contentType !== undefined && def.contentType !== JSON_TYPE),
  };
}

const HEADER_TYPES = { string: "string", integer: "number", number: "number", boolean: "boolean" } as const;

/** The type of the header values of a reply, such as `{ "X-Count": number; "X-Trace"?: string }`. */
function headersType(headers: ResponseHeader[]): string {
  const fields = headers.map((header) => `${key(header.name)}${header.required ? "" : "?"}: ${HEADER_TYPES[header.schema.type]}`);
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

/** The plan of one response: what the handler writes for it apart from the reply. */
function plan(def: ResponseDef, status: number | "default", features: Features): string {
  const fields: string[] = [];
  if (status !== "default") fields.push(`status: ${status}`);
  if (def.schema) fields.push(`type: ${quote(def.contentType ?? JSON_TYPE)}`);
  if (features.headers && (def.headers !== undefined || !features.sparse)) fields.push(`headers: [${(def.headers ?? []).map((header) => (features.mixed ? `[${quote(header.name)}, ${header.required}]` : quote(header.name))).join(", ")}]`);
  return `{ ${fields.join(", ")} }`;
}

/** The reply types of a spec whose callbacks return a reply, with the plan of each response. */
function replyTypes(w: CodeWriter, spec: Spec, features: Features): void {
  const { accepted, rejected, others } = spec.output;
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
  w.line(`  accepted: ${plan(accepted, accepted.status, features)},`);
  w.line(`  rejected: ${plan(rejected, rejected.status, features)},`);
  for (const other of others) w.line(`  ${key(other.name)}: ${plan(other, other.status, features)},`);
  w.line("};");
  w.line();
  if (rules.length > 0) {
    w.line("const rulePlans: { [Id in keyof RuleReplies]: Plan } = {");
    for (const { id, response } of rules) w.line(`  ${key(id)}: ${plan(response, response.status, features)},`);
    w.line("};");
    w.line();
  }
}

/** The function that writes the response of a plan from a reply. */
function sendFunction(w: CodeWriter, lambda: boolean, features: Features): void {
  w.line("/** The response of `plan` with the body and the header values of `answer`. */");
  w.line(`function send(plan: Plan, answer: Answer): ${lambda ? "APIGatewayProxyResult" : "HttpResponseInit"} {`);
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
    const text = features.nonText ? 'typeof value === "string" ? value : JSON.stringify(value)' : "String(value)";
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
  if (lambda) {
    const body = features.bodiless ? 'plan.type === undefined ? "" : JSON.stringify(answer.body)' : "JSON.stringify(answer.body)";
    w.line(`  return { statusCode: ${status}, headers, body: ${body} };`);
  } else {
    // A reply without a body has no `body`, and the platform writes no body for an undefined `jsonBody`.
    w.line(`  return { status${features.given ? "" : ": plan.status"}, headers, jsonBody: answer.body };`);
  }
  w.line("}");
  w.line();
}

/** The Responses interface, which both platforms share apart from the request and context types. */
function responsesInterface(w: CodeWriter, spec: Spec, requestType: string, contextType: string): void {
  const withResponse = spec.rules.some((rule) => rule.response);
  const replies = hasReplies(spec);
  const tail = `(request: ${requestType}, context: ${contextType})`;
  const [accepted, rejected, rule, ruleKeys] = replies ? ["Reply", 'Replies["rejected"]', "RuleReplies[Id]", "RuleReplies"] : ["Accepted", "Rejected", "RuleResponses[Id]", "RuleResponses"];
  w.line("/** The callbacks of the handler: one for each response of the spec. */");
  w.line("export interface Responses {");
  w.line(`  accepted(input: Input, request: ${requestType}, context: ${contextType}): ${accepted} | Promise<${accepted}>;`);
  w.line(`  rejected${tail}: ${rejected} | Promise<${rejected}>;`);
  if (withResponse) {
    w.line("  rules: {");
    w.line(`    [Id in keyof ${ruleKeys}]: ${tail} => ${rule} | Promise<${rule}>;`);
    w.line("  };");
  }
  w.line("}");
  w.line();
}

/** The third argument of `reply` for a response with a content type of its own, and nothing for the others. */
const ownType = (def: ResponseDef): string => (def.contentType !== undefined && def.contentType !== JSON_TYPE ? `, ${quote(def.contentType)}` : "");

/** The lines that choose the response for the rejected input; `reply` or `send` writes the answer. */
function rejection(w: CodeWriter, spec: Spec, args: string): void {
  const withResponse = spec.rules.filter((rule) => rule.response);
  const replies = hasReplies(spec);
  if (withResponse.length > 0) {
    w.line("    // Zod reports the issues of the items before those of the rules, so a rule as the first issue shows that every item meets its schema.");
    w.line("    const [first] = result.error.issues.map((issue) => issue.message);");
    for (const rule of withResponse) {
      const response = rule.response as NonNullable<typeof rule.response>;
      const call = `await responses.rules${member(rule.id)}(${args})`;
      w.line(`    if (first === ${quote(`rule:${rule.id}`)}) {`);
      w.line(replies ? `      return send(rulePlans${member(rule.id)}, ${call});` : `      return reply(${response.status}, ${call}${ownType(response)});`);
      w.line("    }");
    }
  }
  const call = `await responses.rejected(${args})`;
  w.line(replies ? `    return send(plans.rejected, ${call});` : `    return reply(${spec.output.rejected.status}, ${call}${ownType(spec.output.rejected)});`);
}

function handlerFile(spec: Spec, platform: Platform): GeneratedFile {
  const w = new CodeWriter();
  const lambda = platform === "aws-lambda";
  const hasBody = spec.locations.includes("body");
  const plain = (location: Location): Spec["items"] => itemsOf(spec, location).filter((item) => item.style === undefined);
  const filled = (["path", "query", "header"] as const).filter((location) => spec.locations.includes(location) && plain(location).length > 0);
  const styled = itemsOf(spec, "query").filter((item) => item.style !== undefined);
  // The pairs of the query serve the styles form and deepObject; the style csv reads the one text of its item.
  const paired = styled.some((item) => item.style !== "csv");
  const deep = styled.some((item) => item.style === "deepObject");
  const form = hasBody && spec.requestContentType !== undefined;
  const reads = filled.length > 0 || deep || form || styled.some((item) => item.schema.type === "array" && item.schema.items.type !== "string");
  const withRules = spec.rules.some((rule) => rule.response);
  const requestType = lambda ? "LambdaEvent" : "HttpRequest";
  const contextType = lambda ? "Context" : "InvocationContext";

  w.line(header(spec));
  if (lambda) {
    w.line('import type { APIGatewayProxyEvent, APIGatewayProxyEventV2, APIGatewayProxyResult, Context } from "aws-lambda";');
  } else {
    w.line('import type { HttpFunctionOptions, HttpHandler, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";');
  }
  const replies = hasReplies(spec);
  const features = featuresOf(spec);
  const imported = [
    ...(spec.output.accepted.schema ? ["type Accepted"] : []),
    "type Input",
    "inputSchema",
    ...(spec.output.others.some((other) => other.schema) ? ["type OtherResponses"] : []),
    ...(spec.output.rejected.schema ? ["type Rejected"] : []),
    ...(spec.rules.some((rule) => rule.response?.schema) ? ["type RuleResponses"] : []),
  ];
  w.line(`import { ${imported.join(", ")} } from ${quote(`./${spec.endpoint}.validator.js`)};`);
  w.line();

  if (lambda) {
    w.line("/** The request of the three front ends of Lambda: REST API, HTTP API and function URL. */");
    w.line("export type LambdaEvent = APIGatewayProxyEvent | APIGatewayProxyEventV2;");
    w.line();
  }
  if (replies) replyTypes(w, spec, features);
  responsesInterface(w, spec, requestType, contextType);

  if (filled.length > 0) {
    w.line("type Item = readonly [name: string, isText: boolean];");
    w.line();
    for (const location of filled) {
      const entries = plain(location).map((item) => `[${quote(item.name)}, ${item.schema.type === "string"}]`);
      w.line(`const ${tableName(location)}: Item[] = [${entries.join(", ")}];`);
    }
    w.line();
  }
  if (lambda && (filled.length > 0 || styled.some((item) => item.style === "csv"))) {
    if (filled.includes("header")) w.line(ASCII_LOWER).line();
    w.line(SOURCE_TYPE).line();
    w.block(LOOKUP).line();
    if (filled.includes("header")) w.block(LOOKUP_HEADER).line();
  } else if (filled.includes("path")) {
    w.block(LOOKUP_PARAMS).line();
  }
  if (reads) w.block(READ).line();
  if (filled.length > 0) w.block(COLLECT).line();
  if (paired || form) w.line(PAIR_TYPE).line();
  if (lambda && paired) w.block(QUERY_PAIRS).line();
  if (deep || form) w.block(FIELDS).line();
  const decoded = spec.items.filter((item) => item.style === "deepObject" || (form && item.location === "body"));
  // A definition has one shape, which the places that refer to it hold. It takes its places once every shape has its name.
  const read = decoded.flatMap((item) => schemasOf(item.schema));
  const shaped = (spec.definitions ?? []).flatMap(({ name }) => read.find((schema) => schema.definition === name && schema.type !== "string") ?? []);
  if ([propertyShapes(decoded), ...shaped.flatMap(shapeParts)].some((text) => text?.includes("AS_JSON"))) {
    w.line("/** The shape of a place whose text is read as JSON. */");
    w.line("const AS_JSON: Shape = { json: true };").line();
  }
  for (const schema of shaped) w.line(`const ${schema.definition}Shape: Shape = { json: true };`);
  for (const schema of shaped) {
    const parts = shapeParts(schema);
    if (parts.length > 0) w.line(`Object.assign(${schema.definition}Shape, { ${parts.join(", ")} });`);
  }
  if (shaped.length > 0) w.line();
  if (form) {
    const shapes = propertyShapes(itemsOf(spec, "body"));
    w.line("/** The shape of the fields of the body. */");
    w.line(`const BODY: Shape = {${shapes === undefined ? "" : ` ${shapes} `}};`).line();
    w.block(PAIRS_OF).line();
    w.block(lambda ? PARSE_FORM : PARSE_FORM_BYTES).line();
    if (lambda) w.block(DECODE).line();
  } else if (hasBody) {
    w.block(lambda ? PARSE_BODY : PARSE_BODY_BYTES).line();
    if (lambda) w.block(DECODE).line();
  }

  if (replies) {
    sendFunction(w, lambda, features);
  } else {
    if (lambda && features.typed) {
      w.line(`function reply(statusCode: number, value: unknown, type = ${quote(JSON_TYPE)}): APIGatewayProxyResult {`);
      w.line('  return { statusCode, headers: { "content-type": type }, body: JSON.stringify(value) };');
    } else if (lambda) {
      w.line("function reply(statusCode: number, value: unknown): APIGatewayProxyResult {");
      w.line('  return { statusCode, headers: { "content-type": "application/json" }, body: JSON.stringify(value) };');
    } else if (features.typed) {
      w.line(`function reply(status: number, value: unknown, type = ${quote(JSON_TYPE)}): HttpResponseInit {`);
      w.line('  return { status, headers: { "content-type": type }, jsonBody: value };');
    } else {
      w.line("function reply(status: number, value: unknown): HttpResponseInit {");
      w.line("  return { status, jsonBody: value };");
    }
    w.line("}");
    w.line();
  }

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
    const collected = filled.includes(location) ? `collect(${tableName(location)}, ${find[location]})` : "{}";
    if (location !== "query" || styled.length === 0) {
      w.line(`    input.${location} = ${collected};`);
      continue;
    }
    w.line(`    const query: { [name: string]: unknown } = ${collected};`);
    if (paired) w.line(`    const pairs${lambda ? " = queryPairs(request)" : ": Pair[] = Array.from(request.query)"};`);
    for (const item of styled) {
      const one = lambda ? `lookup(request.queryStringParameters, ${quote(item.name)})` : `request.query.get(${quote(item.name)})`;
      w.block(styledLines(item, one, lambda ? "undefined" : "null"));
    }
    w.line("    input.query = query;");
  }
  if (form) {
    // Form text without a pair holds no field, so a request without a body takes the way of the others.
    w.line(lambda ? '    const parsed = parseBody(request.body ?? "", request.isBase64Encoded === true);' : "    const parsed = parseBody(await request.arrayBuffer());");
    w.line("    if (parsed !== undefined) {");
    w.line("      input.body = parsed.value;");
    w.line("    }");
  } else if (hasBody) {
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
  if (replies) {
    w.line(`      const answer = await responses.accepted(result.data, ${args});`);
    w.line("      return send(plans[answer.response], answer);");
  } else {
    w.line(`      return reply(${spec.output.accepted.status}, await responses.accepted(result.data, ${args})${ownType(spec.output.accepted)});`);
  }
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

/** `styles` says that a query name may have a list of texts, which a spec with a styled query item needs. */
const wireType = (styles: boolean): string[] => [
  styles ? "/** The text that a request carries, by location. A query name that the request repeats has a list of texts. */" : "/** The text that a request carries, by location. */",
  "interface Wire {",
  "  path: { [name: string]: string };",
  `  query: { [name: string]: string${styles ? " | string[]" : ""} };`,
  "  header: { [name: string]: string };",
  "  body: string | null;",
  "}",
  "",
  ...(styles
    ? [
        "/** Each name of the query with each of its texts, in order. */",
        "function queryPairs(request: Wire): Array<[string, string]> {",
        '  return Object.entries(request.query).flatMap(([name, texts]) => (typeof texts === "string" ? [texts] : texts).map((text): [string, string] => [name, text]));',
        "}",
        "",
      ]
    : []),
];

/** The shared part of both handler tests: the case file, the recording callbacks and the checks of one call. */
function testPrelude(w: CodeWriter, spec: Spec, platform: Platform): void {
  const requestType = platform === "aws-lambda" ? "LambdaEvent" : "HttpRequest";
  const contextType = platform === "aws-lambda" ? "Context" : "InvocationContext";
  const rules = spec.rules.filter((rule) => rule.response);
  const replies = hasReplies(spec);
  const features = featuresOf(spec);

  w.block(wireType(hasStyles(spec)));
  w.block(requestFileTypes(replies)).line();
  w.line("interface Call {");
  w.line("  target: string;");
  w.line("  args: unknown[];");
  w.line("}");
  w.line();
  w.line(`const file = JSON.parse(readFileSync(new URL(${quote(`./${spec.endpoint}.requests.json`)}, import.meta.url), "utf8")) as {`);
  w.line("  responses: { [target: string]: unknown };");
  if (replies) w.line("  headers?: { [target: string]: { [name: string]: unknown } };");
  w.line("  cases: RequestCase[];");
  w.line("};");
  w.line();
  if (replies || features.typed) {
    const types = responsesOf(spec).flatMap(({ target, def }) => (def.schema ? [`${key(target)}: ${quote(def.contentType ?? JSON_TYPE)}`] : []));
    w.line("/** The content type of each response with a body. */");
    w.line(`const contentTypes: { [target: string]: string } = { ${types.join(", ")} };`);
    w.line();
  }
  if (replies) {
    const given = spec.output.others.find((other) => other.status === "default");
    w.line("const sampleHeaders = file.headers ?? {};");
    w.line();
    w.line(`/** The reply that the callback of the response \`target\` returns: its sample body and its sample header values${given ? ", with `status` where the reply gives the status" : ""}. */`);
    w.line(`function replyOf(target: string${given ? ", status = 0" : ""}): { [field: string]: unknown } {`);
    w.line("  return {");
    if (given) w.line(`    ...(target === ${quote(given.name)} ? { status } : {}),`);
    w.line("    ...(target in file.responses ? { body: file.responses[target] } : {}),");
    w.line("    ...(target in sampleHeaders ? { headers: sampleHeaders[target] } : {}),");
    w.line("  };");
    w.line("}");
    w.line();
    w.line("/** The headers that the handler writes for the response `target`: the content type of its body, and each sample header value as text. */");
    w.line("function headersOf(target: string): { [name: string]: string } {");
    w.line('  const values = Object.entries(sampleHeaders[target] ?? {}).map(([name, value]) => [name, typeof value === "string" ? value : JSON.stringify(value)]);');
    w.line('  return { ...(target in contentTypes ? { "content-type": contentTypes[target] } : {}), ...Object.fromEntries(values) };');
    w.line("}");
    w.line();
    w.line("/** Responses whose callbacks record their calls and return the reply that `reply` gives for their response. `accepted` returns the response `select`. */");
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
  const headers = responsesOf(spec).flatMap(({ target, def }) => (def.headers ?? []).map((header) => ({ target, header })));
  if (headers.length > 0) {
    w.line("/** Each header of each response, with the first case that the handler answers with that response. */");
    w.line("const headerCases = [");
    for (const { target, header } of headers) w.line(`  { target: ${quote(target)}, name: ${quote(header.name)}, required: ${header.required} },`);
    w.line("].flatMap((row) => {");
    w.line("  const testCase = file.cases.find((entry) => (entry.select ?? entry.response) === row.target);");
    w.line("  return testCase === undefined ? [] : [{ ...row, testCase }];");
    w.line("});");
    w.line();
    w.line("/** The replies of `replyOf` for the status `status`, with the header `name` left out of the reply of `target`. */");
    w.line("function without(target: string, name: string, status: number): (other: string) => unknown {");
    w.line("  return (other) => {");
    w.line(`    const reply = replyOf(other${spec.output.others.some((other) => other.status === "default") ? ", status" : ""});`);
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

/** The tests of the header values and of the status that a reply gives. `call` runs the handler for `testCase` and `status` reads the status of its response. */
function replyTests(w: CodeWriter, spec: Spec, hasAccepted: boolean, pad: string, run: { build: string[]; call: string; status: string; headers: string }): void {
  const headers = responsesOf(spec).flatMap(({ def }) => def.headers ?? []);
  const given = spec.output.others.find((other) => other.status === "default");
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
function caseRecording(spec: Spec): string {
  if (!hasReplies(spec)) return "recording()";
  return featuresOf(spec).given ? "recording(testCase.select, (target) => replyOf(target, testCase.status))" : "recording(testCase.select)";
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
  const styles = hasStyles(spec);
  const form = spec.requestContentType !== undefined;
  w.line(`const isEmpty = (items: { [name: string]: ${styles ? "unknown" : "string"} }): boolean => Object.keys(items).length === 0;`);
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
  w.line("  } as unknown as APIGatewayProxyEvent;");
  w.line("}");
  w.line();
  w.line("/** The event of an HTTP API or a function URL (payload version 2.0): empty items are absent and header names are lower case. */");
  w.line("function eventV2(request: Wire, base64: boolean): APIGatewayProxyEventV2 {");
  w.line("  const body = bodyOf(request, base64);");
  w.line("  return {");
  w.line("    ...(isEmpty(request.path) ? {} : { pathParameters: request.path }),");
  if (styles) {
    w.line("    // An HTTP API joins the texts of a repeated name with commas and keeps the query text.");
    w.line('    ...(isEmpty(request.query) ? {} : { queryStringParameters: Object.fromEntries(Object.entries(request.query).map(([name, texts]) => [name, typeof texts === "string" ? texts : texts.join(",")])) }),');
    w.line("    rawQueryString: new URLSearchParams(queryPairs(request)).toString(),");
  } else {
    w.line("    ...(isEmpty(request.query) ? {} : { queryStringParameters: request.query }),");
  }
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
  w.line(`      const { responses, calls } = ${caseRecording(spec)};`);
  w.line('      const context = { awsRequestId: "aaa" } as Context;');
  w.line("      const event = build(testCase.request, testCase.base64 === true);");
  w.line();
  w.line("      const response = await handler(responses)(event, context);");
  w.line();
  w.line("      expect(response.statusCode).toBe(testCase.status);");
  if (hasReplies(spec)) {
    w.line("      const sent = testCase.select ?? testCase.response;");
    w.line("      expect(response.headers).toStrictEqual(headersOf(sent));");
    w.line('      expect(response.body === "" ? undefined : JSON.parse(response.body)).toEqual(file.responses[sent]);');
  } else {
    w.line(`      expect(response.headers).toEqual({ "content-type": ${featuresOf(spec).typed ? "contentTypes[testCase.response]" : '"application/json"'} });`);
    w.line("      expect(JSON.parse(response.body)).toEqual(file.responses[testCase.response]);");
  }
  w.line("      expectCall(calls, testCase, event, context);");
  w.line("    });");
  if (hasReplies(spec)) {
    replyTests(w, spec, hasAccepted, "    ", {
      build: ['const context = { awsRequestId: "aaa" } as Context;', "const event = build(testCase.request, testCase.base64 === true);"],
      call: "handler(responses)(event, context)",
      status: "response.statusCode",
      headers: "response.headers",
    });
  }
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
    if (form) {
      w.line('      { name: "bytes that fail to decode as UTF-8 in a field after the base body", encode: (body: Buffer) => Buffer.concat([body, Buffer.from("&apitool_extra="), Buffer.from([0xff])]).toString("base64") },');
    } else {
      w.line('      { name: "a byte order mark before the JSON text", encode: (body: Buffer) => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]).toString("base64") },');
      w.line("      {");
      w.line('        name: "bytes that fail to decode as UTF-8 inside a JSON string after the base body",');
      w.line("        encode: (body: Buffer) => {");
      w.line('          const [head, tail] = JSON.stringify({ ...JSON.parse(body.toString("utf8")), apitool_extra: "|" }).split("|");');
      w.line('          return Buffer.concat([Buffer.from(head as string), Buffer.from([0xff]), Buffer.from(tail as string)]).toString("base64");');
      w.line("        },");
      w.line("      },");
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
    if (!form) {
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
  w.line("    ...(body !== undefined ? { body: { bytes: body } } : request.body === null ? {} : { body: { string: request.body } }),");
  w.line("  });");
  w.line("}");
  w.line();
  w.line('describe("handler", () => {');
  w.line('  it.each(file.cases)("answers $id with status $status and the $response response", async (testCase) => {');
  w.line(`    const { responses, calls } = ${caseRecording(spec)};`);
  w.line("    const context = new InvocationContext();");
  w.line("    const request = build(testCase.request);");
  w.line();
  w.line("    const response = (await handler(responses)(request, context)) as HttpResponseInit;");
  w.line();
  if (hasReplies(spec)) {
    w.line("    const sent = testCase.select ?? testCase.response;");
    w.line("    expect(response).toStrictEqual({ status: testCase.status, headers: headersOf(sent), jsonBody: file.responses[sent] });");
    w.line('    expect(new HttpResponse(response).headers.get("content-type")).toBe(contentTypes[sent] ?? null);');
  } else if (featuresOf(spec).typed) {
    w.line('    expect(response).toEqual({ status: testCase.status, headers: { "content-type": contentTypes[testCase.response] }, jsonBody: file.responses[testCase.response] });');
    w.line('    expect(new HttpResponse(response).headers.get("content-type")).toBe(contentTypes[testCase.response]);');
  } else {
    w.line("    expect(response).toEqual({ status: testCase.status, jsonBody: file.responses[testCase.response] });");
    w.line('    expect(new HttpResponse(response).headers.get("content-type")).toBe("application/json");');
  }
  w.line("    expectCall(calls, testCase, request, context);");
  w.line("  });");
  if (hasReplies(spec)) {
    replyTests(w, spec, hasAccepted, "  ", {
      build: ["const context = new InvocationContext();", "const request = build(testCase.request);"],
      call: "handler(responses)(request, context)",
      status: "(response as HttpResponseInit).status",
      headers: "(response as HttpResponseInit).headers",
    });
  }
  if (spec.locations.includes("body") && hasAccepted) {
    const rejected = spec.output.rejected.status;
    w.line();
    w.line("  it.each([");
    if (spec.requestContentType !== undefined) {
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
    }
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
