import { BINARY_TYPE, MULTIPART_TYPE, type Platform, rootItem, type Spec } from "../core/schema.js";
import { stylesOf } from "./code.js";
import { decodingBlocks, QUERY_PAIRS } from "./python-forms.js";
import { hasByteBody, trimmedRead } from "./python-handler.js";
import { hasTable, itemTables, multipartLines, pickLines, queryLines, readerOf, readLines, readNamed, readsJson, styledLines, UTF8 } from "./python-reading.js";
import { Imports, quote } from "./python.js";

/** The blocks of the validator module that read the event of AWS Lambda into the input object: the tables, the readers and `_input`. */
export function lambdaRequest(spec: Spec): string[][] {
  const hasBody = spec.locations.includes("body");
  const bytes = hasByteBody(spec);
  const { paired } = stylesOf(spec);
  const { parameter } = readerOf(spec);
  const read = readLines(spec);
  const blocks: string[][] = [itemTables(spec), read].filter((block) => block.length > 0);
  if (hasTable(spec, "path") || hasTable(spec, "query") || hasTable(spec, "cookie")) blocks.push(pickLines(spec));
  if (spec.locations.includes("header") || spec.locations.includes("cookie")) blocks.push(['_LOWER = str.maketrans("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz")']);
  if (spec.locations.includes("header")) {
    blocks.push([
      "def _headers(received: dict[str, str]) -> dict[str, Any]:",
      '    """Return the declared headers that ``received`` holds.',
      "",
      "    Each is the first header whose name equals the item name, ignoring ASCII case.",
      '    """',
      "    found: dict[str, Any] = {}",
      readsJson(spec) ? "    for name in HEADER_ITEMS:" : `    for name, ${parameter} in HEADER_ITEMS:`,
      "        for key, text in received.items():",
      "            if key.translate(_LOWER) == name.translate(_LOWER):",
      readsJson(spec) ? `                found[name] = ${readNamed(spec, "text")}` : `                found[name] = _item(text, ${parameter})`,
      "                break",
      "    return found",
    ]);
  }
  if (spec.locations.includes("cookie")) blocks.push(LAMBDA_COOKIES);
  if (bytes) {
    blocks.push(LAMBDA_BYTES);
    if (spec.requestContentType === MULTIPART_TYPE) blocks.push(UTF8, multipartLines(spec));
  } else if (hasBody) {
    blocks.push(LAMBDA_DECODE);
  }
  if (paired) blocks.push(QUERY_PAIRS);
  blocks.push(...decodingBlocks(spec));
  blocks.push(lambdaInput(spec));
  return trimmedRead(blocks, read);
}

function lambdaInput(spec: Spec): string[] {
  const hasBody = spec.locations.includes("body");
  const root = rootItem(spec) !== undefined;
  const required = spec.items.some((item) => item.location === "body" && item.required);
  const bytes = hasByteBody(spec);
  const { items: styled, form } = stylesOf(spec);
  const input = ["def _input(event: dict[str, Any]) -> dict[str, Any]:", '    """Return the validator input that the fields of ``event`` carry."""', "    value: dict[str, Any] = {}"];
  if (spec.locations.includes("path")) input.push(`    value["path"] = _pick(event.get("pathParameters") or {}, PATH_ITEMS)`);
  if (spec.locations.includes("query")) {
    if (styled.length === 0) input.push(`    value["query"] = _pick(event.get("queryStringParameters") or {}, QUERY_ITEMS)`);
    else input.push(...queryLines(spec, 'event.get("queryStringParameters") or {}', "_pairs(event)"));
  }
  if (spec.locations.includes("header")) input.push(`    value["header"] = _headers(event.get("headers") or {})`);
  if (spec.locations.includes("cookie")) input.push('    value["cookie"] = _pick(_cookies(event), COOKIE_ITEMS)');
  if (hasBody) {
    input.push(
      ...(bytes
        ? spec.requestContentType === BINARY_TYPE
          ? ['    if event.get("body"):', "        raw = _bytes(event)", "        if raw is not None:", '            value["body"] = base64.b64encode(raw).decode()']
          : [
              '    raw = _bytes(event) if event.get("body") else None',
              '    content_type = next((text for key, text in (event.get("headers") or {}).items() if key.lower() == "content-type"), None)',
              "    fields = None if raw is None or content_type is None else _multipart(raw, content_type)",
              "    if fields is not None:",
              '        value["body"] = fields',
            ]
        : form
        ? [
            "    # A missing body is the empty text, which holds no field.",
            '    text = event.get("body") or str()',
            '    decoded = _decode(text) if event.get("isBase64Encoded") is True else text',
            "    fields = None if decoded is None else _form(decoded)",
            "    if fields is not None:",
            '        value["body"] = fields',
          ]
        : root || required
          ? [
              // The empty text is no JSON, so a missing body takes its way and stays out of the input.
              '    text = event.get("body") or str()',
              '    decoded = _decode(text) if event.get("isBase64Encoded") is True else text',
              "    parsed = _NOT_JSON if decoded is None else _read(decoded)",
              "    if parsed is not _NOT_JSON:",
              '        value["body"] = parsed',
            ]
          : [
            '    text = event.get("body")',
            "    if not text:",
            '        value["body"] = {}',
            "    else:",
            '        decoded = _decode(text) if event.get("isBase64Encoded") is True else text',
            "        parsed = _NOT_JSON if decoded is None else _read(decoded)",
            "        if parsed is not _NOT_JSON:",
            '            value["body"] = parsed',
          ]),
    );
  }
  input.push("    return value");
  return input;
}

const LAMBDA_COOKIES = [
  "def _cookies(event: dict[str, Any]) -> dict[str, str]:",
  '    """Return the text of each cookie that ``event`` holds, by name.',
  "",
  "    Payload format 2.0 lists the parts of the header in ``cookies``, and format 1.0 holds the header.",
  '    """',
  '    header = next((text for key, text in (event.get("headers") or {}).items() if key.translate(_LOWER) == "cookie"), None)',
  "    texts: dict[str, str] = {}",
  '    for part in event.get("cookies") or ([] if header is None else header.split(";")):',
  '        name, equals, text = part.strip(" \\t").partition("=")',
  "        if equals:",
  "            texts[name] = text",
  "    return texts",
];

const LAMBDA_BYTES = [
  "def _bytes(event: dict[str, Any]) -> bytes | None:",
  '    """Return the bytes of the body of ``event``, or None for a Base64 body that cannot be decoded."""',
  '    text = event["body"]',
  '    if event.get("isBase64Encoded") is not True:',
  "        return text.encode()",
  "    try:",
  "        return base64.b64decode(text, validate=True)",
  "    except ValueError:",
  "        return None",
];

const LAMBDA_DECODE = [
  "def _decode(text: str) -> str | None:",
  '    """Return the UTF-8 text that the Base64 ``text`` holds, else None."""',
  "    try:",
  "        return base64.b64decode(text, validate=True).decode()",
  "    except ValueError:",
  "        return None",
];

/** The route of the endpoint: its path without the leading slash. */
export const routeOf = (spec: Spec): string => spec.path.replace(/^\//, "");

/**
 * The lines of `_input` that read the headers, the cookies and the body of the request held by the variable `req`. `raw`
 * is the Python expression of the body bytes, which may be None, and `whole` the expression of the body bytes, which is
 * never None.
 */
function headerToBodyLines(spec: Spec, req: string, raw: string, whole: string): string[] {
  const root = rootItem(spec) !== undefined;
  const required = spec.items.some((item) => item.location === "body" && item.required);
  const lines: string[] = [];
  if (spec.locations.includes("header")) {
    lines.push(
      '    value["header"] = {',
      readsJson(spec) ? `        name: ${readNamed(spec, "text")}` : `        name: _item(text, ${readerOf(spec).parameter})`,
      readsJson(spec) ? "        for name in HEADER_ITEMS" : `        for name, ${readerOf(spec).parameter} in HEADER_ITEMS`,
      `        if (text := ${req}.headers.get(name)) is not None`,
      "    }",
    );
  }
  if (spec.locations.includes("cookie")) {
    lines.push(
      `    header = ${req}.headers.get("cookie")`,
      "    texts: dict[str, str] = {}",
      '    for part in [] if header is None else header.split(";"):',
      '        name, equals, text = part.strip(" \\t").partition("=")',
      "        if equals:",
      "            texts[name] = text",
      '    value["cookie"] = _pick(texts, COOKIE_ITEMS)',
    );
  }
  if (!spec.locations.includes("body")) return lines;
  lines.push(
    ...(hasByteBody(spec)
      ? spec.requestContentType === BINARY_TYPE
        ? [`    raw = ${raw}`, "    if raw:", '        value["body"] = base64.b64encode(raw).decode()']
        : [
            `    raw = ${raw}`,
            `    content_type = ${req}.headers.get("content-type")`,
            "    fields = None if not raw or content_type is None else _multipart(raw, content_type)",
            "    if fields is not None:",
            '        value["body"] = fields',
          ]
      : stylesOf(spec).form
        ? [
            "    # A missing body is the empty text, which holds no field.",
            `    decoded = _utf8(${whole})`,
            "    fields = None if decoded is None else _form(decoded)",
            "    if fields is not None:",
            '        value["body"] = fields',
          ]
        : root || required
          ? [
              // The empty text is no JSON, so the body stays out of the input as it does for a missing body.
              `    decoded = _utf8(${whole})`,
              "    parsed = _NOT_JSON if decoded is None else _read(decoded)",
              "    if parsed is not _NOT_JSON:",
              '        value["body"] = parsed',
            ]
          : [
              `    raw = ${raw}`,
              "    if not raw:",
              '        value["body"] = {}',
              "    else:",
              "        decoded = _utf8(raw)",
              "        parsed = _NOT_JSON if decoded is None else _read(decoded)",
              "        if parsed is not _NOT_JSON:",
              '            value["body"] = parsed',
            ]),
  );
  return lines;
}

/** The blocks of the validator module that read the request of Azure Functions into the input object. */
export function azureRequest(spec: Spec): string[][] {
  const hasBody = spec.locations.includes("body");
  const { items: styled } = stylesOf(spec);
  const read = readLines(spec);
  const blocks: string[][] = [itemTables(spec), read].filter((block) => block.length > 0);
  if (hasTable(spec, "path") || hasTable(spec, "query") || hasTable(spec, "cookie")) blocks.push(pickLines(spec));
  if (hasBody && spec.requestContentType !== BINARY_TYPE) blocks.push(UTF8);
  if (spec.requestContentType === MULTIPART_TYPE) blocks.push(multipartLines(spec));
  blocks.push(...decodingBlocks(spec));
  const input = ["def _input(req: func.HttpRequest) -> dict[str, Any]:", '    """Return the validator input that ``req`` carries."""', "    value: dict[str, Any] = {}"];
  if (spec.locations.includes("path")) input.push(`    value["path"] = _pick(req.route_params, PATH_ITEMS)`);
  if (spec.locations.includes("query")) {
    if (styled.length === 0) input.push(`    value["query"] = _pick(req.params, QUERY_ITEMS)`);
    else input.push(...queryLines(spec, "req.params", "urllib.parse.parse_qsl(urllib.parse.urlsplit(req.url).query, keep_blank_values=True)"));
  }
  input.push(...headerToBodyLines(spec, "req", "req.get_body()", "req.get_body() or bytes()"));
  input.push("    return value");
  blocks.push(input);
  return trimmedRead(blocks, read);
}

/** The pattern `{name}` of a path item in the path of a spec. */
export const PATH_PARAMETER = /\{([^{}]*)\}/g;

/**
 * The Python regular expression that matches a raw path of the template `spec.path`: the literal text escaped, and for
 * each `{name}` a text without "/" in the group `name`.
 */
function templatePattern(spec: Spec): string {
  const escape = (text: string): string => text.replace(/[.^$*+?{}[\]\\|()]/g, "\\$&");
  let pattern = "";
  let last = 0;
  for (const match of spec.path.matchAll(PATH_PARAMETER)) {
    pattern += `${escape(spec.path.slice(last, match.index))}(?P<${match[1] as string}>[^/]*)`;
    last = match.index + match[0].length;
  }
  return pattern + escape(spec.path.slice(last));
}

const PATH_LINES = [
  "def _unescape(text: str) -> str | None:",
  '    """Return the text that the percent sequences of ``text`` stand for in UTF-8, else None."""',
  "    if _BROKEN_PERCENT.search(text):",
  "        return None",
  "    # The WSGI servers give each byte of the path as one character.",
  "    return _utf8(urllib.parse.unquote_to_bytes(bytes(map(ord, text))))",
  "",
  "",
  "def _path(request: flask.Request) -> dict[str, Any]:",
  '    """Return the path items that the path of ``request`` holds.',
  "",
  "    A path that the template of the spec does not match, or a text that fails to decode, holds none, and the",
  "    validator rejects the request for its missing path items.",
  '    """',
  "    # Gunicorn and the Werkzeug development server, which the Functions Framework runs, keep the target as received in",
  "    # RAW_URI. PATH_INFO holds the path percent-decoded, which hides an encoded slash.",
  '    match = _TEMPLATE.fullmatch(request.environ["RAW_URI"].partition("?")[0])',
  "    texts = {} if match is None else {name: _unescape(text) for name, text in match.groupdict().items()}",
  "    return {} if None in texts.values() else _pick(texts, PATH_ITEMS)",
];

/** The blocks of the validator module that read the request of Google Cloud Run functions into the input object. */
export function googleRequest(spec: Spec): string[][] {
  const hasBody = spec.locations.includes("body");
  const path = spec.locations.includes("path");
  const query = spec.locations.includes("query");
  const { items: styled, form } = stylesOf(spec);
  const read = readLines(spec);
  const blocks: string[][] = [itemTables(spec), read].filter((block) => block.length > 0);
  if (hasTable(spec, "path") || hasTable(spec, "query") || hasTable(spec, "cookie")) blocks.push(pickLines(spec));
  if ((hasBody && spec.requestContentType !== BINARY_TYPE) || path) blocks.push(UTF8);
  if (spec.requestContentType === MULTIPART_TYPE) blocks.push(multipartLines(spec));
  if (path) {
    // The form reader declares `_BROKEN_PERCENT` where the spec has a form body.
    blocks.push([...(form ? [] : ['_BROKEN_PERCENT = re.compile(r"%(?![0-9A-Fa-f]{2})")']), `_TEMPLATE = re.compile(${quote(templatePattern(spec))})`], PATH_LINES);
  }
  blocks.push(...decodingBlocks(spec));
  const input = ["def _input(request: flask.Request) -> dict[str, Any]:", '    """Return the validator input that ``request`` carries."""', "    value: dict[str, Any] = {}"];
  if (path) input.push('    value["path"] = _path(request)');
  if (query) {
    // The query arrives as bytes, and a byte outside ASCII has no UTF-8 reading of its own: each byte becomes one character, as in the WSGI environ.
    const pairs = 'urllib.parse.parse_qsl("".join(map(chr, request.query_string)), keep_blank_values=True)';
    if (styled.length === 0) {
      input.push("    # A name that the query repeats takes its last text.", `    value["query"] = _pick(dict(${pairs}), QUERY_ITEMS)`);
    } else {
      const received = hasTable(spec, "query") || styled.some((item) => item.style === "csv");
      input.push(
        `    pairs = ${pairs}`,
        ...(received ? ["    # A name that the query repeats takes its last text.", "    received = dict(pairs)"] : []),
        hasTable(spec, "query") ? "    query = _pick(received, QUERY_ITEMS)" : "    query: dict[str, Any] = {}",
        ...styled.flatMap((item) => styledLines(item, "received")),
        '    value["query"] = query',
      );
    }
  }
  input.push(...headerToBodyLines(spec, "request", "request.get_data()", "request.get_data()"));
  input.push("    return value");
  blocks.push(input);
  return trimmedRead(blocks, read);
}

/** Adds to `imports` the modules that `lines` call: a name followed by "." or the decorator `@dataclass`. */
export function importsOf(lines: string[], imports: Imports): void {
  const text = lines.join("\n");
  const calls = (name: string): boolean => new RegExp(`(^|[^\\w.])${name.replaceAll(".", "\\.")}\\.`, "m").test(text);
  for (const name of ["base64", "json", "re", "urllib.parse"]) if (calls(name)) imports.module("std", name);
  if (text.includes("@dataclass")) imports.from("std", "dataclasses", "dataclass");
  if (calls("func")) imports.module("third", "azure.functions as func");
  if (calls("flask")) imports.module("third", "flask");
}

/** The parameter of `validate` and `_input` on each platform. */
export const REQUEST_PARAMETER: { [platform in Platform]: string } = { "aws-lambda": "event: dict[str, Any]", "azure-functions": "req: func.HttpRequest", "google-cloud-functions": "request: flask.Request" };
