

export const ASCII_LOWER = "const asciiLower = (text: string): string => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());";

export const SOURCE_TYPE = "type Source = { [name: string]: string | undefined } | null | undefined;";

export const LOOKUP = [
  "/** The text of the item `name` in `source`, or `undefined` when `source` has none. */",
  "function lookup(source: Source, name: string): string | undefined {",
  "  return source != null && Object.hasOwn(source, name) ? source[name] : undefined;",
  "}",
];

export const LOOKUP_PARAMS = [
  "/** The text of the path parameter `name` in `params`, or `undefined` when `params` has none. */",
  "function lookup(params: { [name: string]: string }, name: string): string | undefined {",
  "  return new Map(Object.entries(params)).get(name);",
  "}",
];

export const PATH_TEXTS = [
  "/** The text of each path item in the raw path `path`, percent-decoded as UTF-8 text; none where the path fails to match the template or a text fails to decode. */",
  "function pathTexts(path: string): Map<string, string> {",
  "  const groups = PATH.exec(path)?.groups ?? {};",
  "  try {",
  "    return new Map(Object.entries(groups).map(([name, text]): [string, string] => [name, decodeURIComponent(text)]));",
  "  } catch {",
  '    // A "%" without two hexadecimal digits, or bytes that are no UTF-8 text.',
  "    return new Map();",
  "  }",
  "}",
];

/** The regular expression literal of the raw paths of the template `path`: the literal text as it is, and a named group of the text of each path item. */
export function pathPattern(path: string): string {
  const parts = path.split(/\{([^{}]*)\}/).map((part, index) => (index % 2 === 1 ? `(?<${part}>[^/]*)` : part.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")));
  return `/^${parts.join("")}$/`;
}

/** The lines that write what the Google Cloud Run functions handler answers to the response of the Functions Framework. */
export const WRITTEN = [
  "/** The status, the headers and the body of a response. */",
  "interface Written {",
  "  status: number;",
  "  headers: { [name: string]: string };",
  "  body?: string | Uint8Array;",
  "}",
  "",
  "/** Writes `written` to `response`. The headers go out as given, so the content type is the one of the spec. */",
  "function write(response: Response, written: Written): void {",
  "  response.statusCode = written.status;",
  "  for (const [name, value] of Object.entries(written.headers)) {",
  "    response.setHeader(name, value);",
  "  }",
  "  response.end(written.body);",
  "}",
];

export const LOOKUP_HEADER = [
  "/** The text of the first header whose name equals `name` without regard to ASCII case. */",
  "function lookupHeader(headers: Source, name: string): string | undefined {",
  "  const wanted = asciiLower(name);",
  "  return Object.entries(headers ?? {}).find(([candidate]) => asciiLower(candidate) === wanted)?.[1];",
  "}",
];

export const COOKIES = [
  "/** The text of each cookie that the text of a `Cookie` header holds, by name. A name written twice has its last text. */",
  "function cookiesOf(text: string | null | undefined): Map<string, string> {",
  "  return new Map(",
  "    text?.split(\";\").flatMap((part): Array<[string, string]> => {",
  '      const [name, text] = part.replace(/^[ \\t]+|[ \\t]+$/g, "").split(/=(.*)/s);',
  "      return text === undefined ? [] : [[name, text]];",
  "    }),",
  "  );",
  "}",
];

export const TO_TEXT = [
  "/** The JSON text of `value`, with a bigint written with every digit. */",
  "function toText(value: unknown): string {",
  // aislop-ignore-next-line ai-slop/double-type-assertion -- emitted text: the generated file needs this cast
  "  const raw = (JSON as unknown as { rawJSON: (text: string) => unknown }).rawJSON;",
  '  return JSON.stringify(value, (_key, inner: unknown) => (typeof inner === "bigint" ? raw(String(inner)) : inner));',
  "}",
];

/** `lines` with the reader of JSON text that keeps every digit of an integer in place of `JSON.parse`. */
export const parsing = (lines: string[], wide: boolean): string[] => (wide ? lines.map((line) => line.replaceAll("JSON.parse(", "parseJson(")) : lines);

export const READ = [
  "/** The text read as JSON; text that fails to parse as JSON stays text. */",
  "function read(text: string): unknown {",
  "  try {",
  "    return JSON.parse(text);",
  "  } catch {",
  "    return text;",
  "  }",
  "}",
];

/**
 * The function `collect`, which reads the items of one location. `typed` says that an item is read as JSON, and `sparse` that an item may be
 * missing. Where no item may be missing, a missing item has the value `undefined`, which the schema rejects as it rejects a missing item.
 */
export function collectLines(typed: boolean, sparse: boolean): string[] {
  const doc = `/** The items of one location${sparse ? " that `find` returns text for" : ""}.${typed ? " A string item keeps the text as received." : ""} */`;
  const table = typed ? "items: Item[]" : "names: string[]";
  const head = `function collect(${table}, find: (name: string) => string | undefined): { [name: string]: unknown } {`;
  if (!sparse) {
    return typed
      ? [doc, head, "  return Object.fromEntries(items.map(([name, isText]) => [name, isText ? find(name) : read(find(name) as string)]));", "}"]
      : [doc, head, "  return Object.fromEntries(names.map((name) => [name, find(name)]));", "}"];
  }
  return [
    doc,
    head,
    "  const entries: Array<[string, unknown]> = [];",
    `  for (const ${typed ? "[name, isText]" : "name"} of ${typed ? "items" : "names"}) {`,
    "    const text = find(name);",
    "    if (text !== undefined) {",
    `      entries.push([name, ${typed ? "isText ? text : read(text)" : "text"}]);`,
    "    }",
    "  }",
    "  return Object.fromEntries(entries);",
    "}",
  ];
}

export const PARSE_BODY = [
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

export const PARSE_BODY_BYTES = [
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

export const DECODE = [
  "/** The UTF-8 text that the Base64 text `text` holds. Throws when `text` fails to decode as Base64 of UTF-8 text. */",
  "function decode(text: string): string {",
  "  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) {",
  "    throw new Error();",
  "  }",
  '  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.from(text, "base64"));',
  "}",
];

export const BYTES_OF = [
  "/** The bytes of the body text `body`: the bytes that its Base64 text holds where `base64` is set, else its UTF-8 bytes. `undefined` for a Base64 text that fails to decode. */",
  "function bytesOf(body: string, base64: boolean): Buffer | undefined {",
  "  if (!base64) {",
  "    return Buffer.from(body);",
  "  }",
  "  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(body) || body.length % 4 !== 0) {",
  "    return undefined;",
  "  }",
  '  return Buffer.from(body, "base64");',
  "}",
];

/** The reading of the parts of a multipart body, which works on texts with one character for each byte. */
export const MULTIPART = [
  '/** `text` without the spaces and tabs around it. */',
  'const trimmed = (text: string): string => text.replace(/^[ \\t]+|[ \\t]+$/g, "");',
  "",
  "/** The text that the bytes `bytes`, one character each, hold in UTF-8, or `undefined` for bytes that are no UTF-8 text. */",
  "function utf8(bytes: string): string | undefined {",
  "  try {",
  '    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.from(bytes, "latin1"));',
  "  } catch {",
  "    // The bytes are no UTF-8 text.",
  "  }",
  "  return undefined;",
  "}",
  "",
  "/** The boundary of a multipart body, from the text of the header `Content-Type`; `undefined` where the text names another type or no boundary. */",
  "function boundaryOf(type: string): string | undefined {",
  '  const [media, ...parameters] = type.split(";").map(trimmed);',
  '  if (asciiLower(media) !== "multipart/form-data") {',
  "    return undefined;",
  "  }",
  '  const found = parameters.find((parameter) => asciiLower(parameter).startsWith("boundary="));',
  "  if (found === undefined) {",
  "    return undefined;",
  "  }",
  '  const text = found.slice("boundary=".length);',
  "  const boundary = /^\"(.*)\"$/s.exec(text)?.[1] ?? text;",
  '  return boundary === "" ? undefined : boundary;',
  "}",
  "",
  "/** The name of a part, from the lines of its headers: the parameter `name` of the first header `Content-Disposition`, which names `form-data`. */",
  "function partName(head: string): string | undefined {",
  '  for (const line of head.split("\\r\\n")) {',
  '    const [field, ...rest] = line.split(":");',
  '    if (asciiLower(field) !== "content-disposition" || rest.length === 0) {',
  "      continue;",
  "    }",
  '    const [kind, ...parameters] = rest.join(":").split(";").map(trimmed);',
  '    if (asciiLower(kind) !== "form-data") {',
  "      return undefined;",
  "    }",
  "    const named = parameters.find((parameter) => parameter.length > 'name=\"'.length && parameter.startsWith('name=\"') && parameter.endsWith('\"'));",
  "    return named === undefined ? undefined : utf8(named.slice('name=\"'.length, -1));",
  "  }",
  "  return undefined;",
  "}",
  "",
  "/**",
  ' * The parts of the multipart body `body`: a part starts after a line that holds "--" and the boundary, its headers end at the first',
  ' * empty line, and its content ends before the next such line. The text before the first of these lines is left out, and so is the',
  ' * text after the line that ends with "--". `undefined` for a body without that last line, and for a part without a name.',
  " */",
  "function partsOf(body: string, boundary: string): Array<{ name: string; content: string }> | undefined {",
  "  const parts: Array<{ name: string; content: string }> = [];",
  '  for (const piece of `\\r\\n${body}`.split(`\\r\\n--${Buffer.from(boundary).toString("latin1")}`).slice(1)) {',
  '    if (piece.startsWith("--")) {',
  "      return parts;",
  "    }",
  '    const [head, ...content] = piece.split("\\r\\n\\r\\n");',
  '    const name = head.startsWith("\\r\\n") && content.length > 0 ? partName(head.slice(2)) : undefined;',
  "    if (name === undefined) {",
  "      return undefined;",
  "    }",
  '    parts.push({ name, content: content.join("\\r\\n\\r\\n") });',
  "  }",
  "  return undefined;",
  "}",
];

export const PAIR_TYPE = "type Pair = readonly [name: string, text: string];";

export const QUERY_PAIRS = [
  "/** The pairs of the query: from the query text of payload version 2.0, else from the lists of version 1.0. */",
  "function queryPairs(request: LambdaEvent): Pair[] {",
  '  if ("rawQueryString" in request) {',
  "    return Array.from(new URLSearchParams(request.rawQueryString));",
  "  }",
  "  return Object.entries(request.multiValueQueryStringParameters ?? {}).flatMap(([name, texts]) => (texts as string[]).map((text): Pair => [name, text]));",
  "}",
];

export const PAIRS_OF = [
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

export const FIELDS = [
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

export const PARSE_FORM = [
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

export const PARSE_FORM_BYTES = [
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
