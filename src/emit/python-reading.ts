import { schemasOf } from "../core/depth.js";
import { isBinary, type Item, type Location, partSchema, type Schema, type Spec, styleElement } from "../core/schema.js";
import { stylesOf } from "./code.js";
import { bool, hasJsonBody, ITEMS_NAME } from "./python-handler.js";
import { quote } from "./python.js";

/**
 * Whether the JSON that the handler reads can hold NaN or an infinity where the validator takes no notice of it: a JSON
 * body, a free value, or an object, whose keys outside its properties are left out.
 */
const readsConstants = (spec: Spec): boolean =>
  hasJsonBody(spec) || spec.items.some((item) => schemasOf(item.schema).some((schema) => schema.type === "any" || (schema.type === "object" && schema.additionalProperties === undefined)));

const readLinesOf = (refuse: boolean): string[] => [
  "_NOT_JSON = object()",
  "",
  "",
  ...(refuse ? ["def _refuse_constant(name: str) -> Any:", '    """Raise ValueError for NaN and the infinities, which JSON cannot hold."""', "    raise ValueError", "", ""] : []),
  "def _read(text: str) -> Any:",
  '    """Return the JSON value of ``text``, or ``_NOT_JSON``.',
  "",
  "    ``_NOT_JSON`` stands for text that fails to parse as JSON or nests too deeply.",
  '    """',
  "    try:",
  refuse ? "        return json.loads(text, parse_constant=_refuse_constant)" : "        return json.loads(text)",
  "    except (ValueError, RecursionError):",
  "        return _NOT_JSON",
  "",
  "",
];

/** The name of the parameter that tells `_item` how to read a text, and the type of the entries of the item tables: whether the item is a string, or for a spec with a union item the mode of the item. */
export const readerOf = (spec: Spec): { parameter: string; entry: string } => (hasUnionItem(spec) ? { parameter: "mode", entry: "tuple[str, str]" } : { parameter: "is_string", entry: "tuple[str, bool]" });

/** How the handler reads the texts of the items without a style: every one as JSON or as received, so that the tables hold the names alone, else by the table of each item. */
const readsOf = (spec: Spec): "json" | "text" | "table" => {
  if (hasUnionItem(spec)) return "table";
  const kinds = new Set(spec.items.filter((item) => item.location !== "body" && item.style === undefined).map((item) => item.schema.type === "string"));
  return kinds.size === 2 ? "table" : kinds.has(true) ? "text" : "json";
};
export const readsJson = (spec: Spec): boolean => readsOf(spec) !== "table";
/** The Python expression that reads `text` for a spec whose tables hold the names alone. */
export const readNamed = (spec: Spec, text: string): string => (readsOf(spec) === "json" ? `_read(${text})` : text);

export const pickLines = (spec: Spec): string[] => {
  const { parameter, entry } = readerOf(spec);
  if (readsJson(spec)) {
    return ["def _pick(received: Any, items: list[str]) -> dict[str, Any]:", '    """Return the declared ``items`` that ``received`` holds."""', `    return {name: ${readNamed(spec, "received[name]")} for name in items if name in received}`];
  }
  return [
    `def _pick(received: Any, items: list[${entry}]) -> dict[str, Any]:`,
    '    """Return the declared ``items`` that ``received`` holds."""',
    `    return {name: _item(received[name], ${parameter}) for name, ${parameter} in items if name in received}`,
  ];
};

/** The items of `location` that the handler reads without a style. */
const plainItems = (spec: Spec, location: Location): Item[] => spec.items.filter((item) => item.location === location && item.style === undefined);

/** Whether the handler of `spec` reads a table of the items of `location`: the location has an item without a style, or has no item. */
export const hasTable = (spec: Spec, location: Location): boolean => spec.locations.includes(location) && (plainItems(spec, location).length > 0 || !spec.items.some((item) => item.location === location));

/** Whether the text of a value of `schema` stays text where it is not JSON: a union takes it for a member, and the type `any` takes any value. */
const readsEither = (schema: Schema): boolean => schema.type === "anyOf" || schema.type === "oneOf" || schema.type === "any";

/** Whether an item that the handler reads without a style has a union or the type `any` for its schema. */
const hasUnionItem = (spec: Spec): boolean => spec.items.some((item) => item.location !== "body" && item.style === undefined && readsEither(item.schema));

/** How the handler reads the text of an item without a style: `text` as received, `json` as JSON, `either` as JSON where the text parses and as received otherwise. */
const modeOf = (item: Item): "text" | "json" | "either" => (item.schema.type === "string" ? "text" : readsEither(item.schema) ? "either" : "json");

/** The lines of `readLinesOf` and `_item`; for a spec with a union item, `_item` takes the mode of the item in place of whether it is a string, with the branches that the modes of the items need. */
export function readLines(spec: Spec): string[] {
  if (!hasUnionItem(spec)) {
    return [
      ...readLinesOf(readsConstants(spec)),
      "def _item(text: str, is_string: bool) -> Any:",
      '    """Return ``text`` for a string item, else its JSON value.',
      "",
      "    Text that is not JSON gives ``_NOT_JSON``, which the validator rejects for the type of the item.",
      '    """',
      "    return text if is_string else _read(text)",
    ];
  }
  const modes = new Set(spec.items.filter((item) => item.location !== "body" && item.style === undefined).map(modeOf));
  return [
    ...readLinesOf(readsConstants(spec)),
    "def _item(text: str, mode: str) -> Any:",
    '    """Return the value that the text of an item holds, as the ``mode`` of the item reads it.',
    "",
    "    A text is read as received for ``text``, as JSON for ``json`` and as JSON for ``either`` where it parses. Text that is",
    "    not JSON gives ``_NOT_JSON`` for ``json``, which the validator rejects for the type of the item.",
    '    """',
    ...(modes.has("text") ? ['    if mode == "text":', "        return text"] : []),
    "    value = _read(text)",
    modes.has("json") ? '    return text if mode == "either" and value is _NOT_JSON else value' : "    return text if value is _NOT_JSON else value",
  ];
}

/**
 * The lines that put the value of a query item with a style into `query`. `received` is the Python expression of the
 * mapping that holds the one text of an item, and `pairs` the variable that holds the pairs of the query.
 */
export function styledLines(item: Item, received: string): string[] {
  const name = quote(item.name);
  const elements = styleElement(item);
  if (item.style === "deepObject") {
    return [
      `    own = [pair for pair in pairs if _steps(pair[0])[0] == ${name}]`,
      "    if own:",
      "        fields = _fields(own, DEEP)",
      "        # Pairs that the rule cannot read give a value that the schema rejects.",
      `        query[${name}] = _NOT_JSON if fields is None else fields[${name}]`,
    ];
  }
  if (item.style === "form") {
    return [`    texts = [text for pair_name, text in pairs if pair_name == ${name}]`, "    if texts:", `        query[${name}] = ${elements.type === "string" ? "texts" : "[_read(text) for text in texts]"}`];
  }
  return [
    `    if ${name} in ${received}:`,
    `        text = ${received}[${name}]`,
    `        query[${name}] = [] if text == "" else ${elements.type === "string" ? 'text.split(",")' : '[_read(part) for part in text.split(",")]'}`,
  ];
}

/** The lines of `_input` that read the query of a spec with a styled item: `source` holds the received texts of the items, `pairs` the expression of the pairs of the query. */
export function queryLines(spec: Spec, source: string, pairs: string): string[] {
  const styled = stylesOf(spec).items;
  const csv = styled.some((item) => item.style === "csv");
  return [
    ...(csv ? [`    received = ${source}`] : []),
    hasTable(spec, "query") ? `    query = _pick(${csv ? "received" : source}, QUERY_ITEMS)` : "    query: dict[str, Any] = {}",
    ...(styled.some((item) => item.style !== "csv") ? [`    pairs = ${pairs}`] : []),
    ...styled.flatMap((item) => styledLines(item, "received")),
    '    value["query"] = query',
  ];
}

/** The tables of the declared items of each location that the request parsing reads. */
export function itemTables(spec: Spec): string[] {
  const union = hasUnionItem(spec);
  const lines = [`# The declared items of each location: the name the spec writes${readsJson(spec) ? "" : ` and ${union ? "how its text is read: text, json or either" : "whether the schema type is string"}`}.`];
  const isText = (item: Item): string => (union ? quote(modeOf(item)) : bool(item.schema.type === "string"));
  for (const location of ["path", "query", "header", "cookie"] as const) {
    if (!hasTable(spec, location)) continue;
    const items = plainItems(spec, location);
    if (readsJson(spec)) lines.push(`${ITEMS_NAME[location]}: list[str] = [${items.map((item) => quote(item.name)).join(", ")}]`);
    else lines.push(`${ITEMS_NAME[location]}: list[${readerOf(spec).entry}] = [${items.map((item) => `(${quote(item.name)}, ${isText(item)})`).join(", ")}]`);
  }
  return lines.length > 1 ? lines : [];
}

export const UTF8 = [
  "def _utf8(raw: bytes) -> str | None:",
  '    """Return the UTF-8 text that ``raw`` holds, else None."""',
  "    try:",
  "        return raw.decode()",
  "    except UnicodeDecodeError:",
  "        return None",
];

/** The table of the body items of a multipart body and the functions that read its parts. */
export function multipartLines(spec: Spec): string[] {
  const items = spec.items.filter((item) => item.location === "body");
  const mode = (item: Item): string => (isBinary(partSchema(item)) ? "bytes" : modeOf({ ...item, schema: partSchema(item) }));
  const modes = new Set(items.map(mode));
  const arrays = items.some((item) => item.schema.type === "array");
  const entry = (item: Item): string => (arrays ? `(${quote(mode(item))}, ${bool(item.schema.type === "array")})` : quote(mode(item)));
  const readings = { text: ["value = text"], json: ["value = _read(text)"], either: ["value = _read(text)", "if value is _NOT_JSON:", "    value = text"] };
  const used = (["text", "json", "either"] as const).filter((name) => modes.has(name));
  const decoded = used.length > 0;
  const read = used.flatMap((name, index) => (index === used.length - 1 ? (used.length === 1 ? readings[name] : ["else:", ...readings[name].map((line) => `    ${line}`)]) : [`${index === 0 ? "if" : "elif"} mode == ${quote(name)}:`, ...readings[name].map((line) => `    ${line}`)]));
  const textLines = ["text = _utf8(content)", "if text is None:", "    return None", ...read];
  const reading = modes.has("bytes")
    ? ['if mode == "bytes":', "    value = base64.b64encode(content).decode()", ...(decoded ? ["else:", ...textLines.map((line) => `    ${line}`)] : [])]
    : textLines;
  return [
    `# The body items: how the content of a part is read${arrays ? " and whether the item is an array" : ""}.`,
    `PARTS: dict[str, ${arrays ? "tuple[str, bool]" : "str"}] = {${items.map((item) => `${quote(item.name)}: ${entry(item)}`).join(", ")}}`,
    "",
    "",
    "def _boundary(content_type: str) -> bytes | None:",
    '    """Return the boundary that the text ``content_type`` of the header Content-Type gives a multipart body, else None."""',
    '    media, *parameters = [piece.strip(" \\t") for piece in content_type.split(";")]',
    '    if media.lower() != "multipart/form-data":',
    "        return None",
    '    found = next((piece for piece in parameters if piece.lower().startswith("boundary=")), None)',
    "    if found is None:",
    "        return None",
    '    boundary = found[len("boundary=") :]',
    "    if len(boundary) >= 2 and boundary[0] == boundary[-1] == '\"':",
    "        boundary = boundary[1:-1]",
    "    return boundary.encode() or None",
    "",
    "",
    "def _name(head: bytes) -> str | None:",
    '    """Return the name that the header lines ``head`` of a part give it, else None."""',
    '    for line in head.split(b"\\r\\n"):',
    '        key, colon, value = line.partition(b":")',
    '        if colon and key.lower() == b"content-disposition":',
    '            kind, *parameters = [piece.strip(b" \\t") for piece in value.split(b";")]',
    '            if kind.lower() != b"form-data":',
    "                return None",
    "            named = next((piece for piece in parameters if len(piece) > 6 and piece.startswith(b'name=\"') and piece.endswith(b'\"')), None)",
    "            return None if named is None else _utf8(named[6:-1])",
    "    return None",
    "",
    "",
    "def _parts(body: bytes, boundary: bytes) -> list[tuple[str, bytes]] | None:",
    '    """Return the name and the content of each part of ``body``, or None for a body that cannot be read."""',
    "    parts: list[tuple[str, bytes]] = []",
    '    for piece in (b"\\r\\n" + body).split(b"\\r\\n--" + boundary)[1:]:',
    '        if piece.startswith(b"--"):',
    "            return parts",
    '        head, blank, content = piece.partition(b"\\r\\n\\r\\n")',
    '        name = _name(head[2:]) if blank and head.startswith(b"\\r\\n") else None',
    "        if name is None:",
    "            return None",
    "        parts.append((name, content))",
    "    return None",
    "",
    "",
    "def _multipart(body: bytes, content_type: str) -> dict[str, Any] | None:",
    '    """Return the value of each body item that the multipart ``body`` holds, or None for a body that cannot be read."""',
    "    boundary = _boundary(content_type)",
    "    parts = None if boundary is None else _parts(body, boundary)",
    "    if parts is None:",
    "        return None",
    "    fields: dict[str, Any] = {}",
    "    for name, content in parts:",
    "        if name not in PARTS:",
    "            continue",
    `        ${arrays ? "mode, array" : "mode"} = PARTS[name]`,
    ...reading.map((line) => `        ${line}`),
    ...(arrays
      ? ["        if array:", "            fields.setdefault(name, []).append(value)", "        elif name in fields:", "            return None", "        else:", "            fields[name] = value"]
      : ["        if name in fields:", "            return None", "        fields[name] = value"]),
    "    return fields",
  ];
}
