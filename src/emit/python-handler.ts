import { schemasOf, shapedDefinitions } from "../core/depth.js";
import { fromText } from "../core/json.js";
import { findViolation } from "../core/judge.js";
import { BINARY_TYPE, bodyForm, defaultResponse, hasFormBody, hasReplies, hasStyles, headerTypeOf, isBinary, type Item, type Json, type Location, MULTIPART_TYPE, type OutputDef, partSchema, type Platform, type ResponseDef, responsesOf, rootItem, type Schema, type Spec, snakeName, styleElement, targetParts, TEXT_TYPE } from "../core/schema.js";
import { CodeWriter, featuresOf, type GeneratedFile, replyHolds, stylesOf } from "./code.js";
import { header, modelExpression, Names, quote, responseModelNames } from "./python.js";

const SUFFIX: { [platform in Platform]: string } = { "aws-lambda": "aws_lambda", "azure-functions": "azure_functions", "google-cloud-functions": "google_cloud_functions" };
const TITLE: { [platform in Platform]: string } = { "aws-lambda": "AWS Lambda", "azure-functions": "Azure Functions", "google-cloud-functions": "Google Cloud Run functions" };
const ITEMS_NAME = { path: "PATH_ITEMS", query: "QUERY_ITEMS", header: "HEADER_ITEMS", cookie: "COOKIE_ITEMS" } as const;

const bool = (value: boolean): string => (value ? "True" : "False");

/** The callbacks that answer with their own response: the rules that carry a `response`. */
const responseRules = (spec: Spec) => spec.rules.filter((rule) => rule.response !== undefined);

/** Whether the body of a request is read as bytes: a multipart body or a body of bytes. */
const hasByteBody = (spec: Spec): boolean => spec.locations.includes("body") && (spec.requestContentType === MULTIPART_TYPE || spec.requestContentType === BINARY_TYPE);

/** Whether the body of a request is JSON: the one case in which `_read` serves the whole body. */
const hasJsonBody = (spec: Spec): boolean => spec.locations.includes("body") && spec.requestContentType === undefined;

type Form = ReturnType<typeof bodyForm>;

/** The forms of the response bodies of the spec, in the order of the checks of `_encode`. */
function bodyForms(spec: Spec): Form[] {
  const present = new Set(responsesOf(spec).flatMap(({ def }) => (def.schema ? [bodyForm(def)] : [])));
  return (["binary", "text", "json"] as const).filter((form) => present.has(form));
}

/** Whether a response body is text or bytes. */
const hasMedia = (spec: Spec): boolean => bodyForms(spec).some((form) => form !== "json");

/** Whether a response body is bytes. */
const hasBinaryResponse = (spec: Spec): boolean => bodyForms(spec).includes("binary");

/** Whether the handler module writes a JSON body: it does for a spec without a body, whose reply code stays the same. */
const writesJson = (spec: Spec): boolean => bodyForms(spec).length === 0 || bodyForms(spec).includes("json");

/** The Python expression of the bytes of the response body `value` of the content type `type`. */
function encoded(spec: Spec, type: string, value: string): string {
  const forms = bodyForms(spec);
  if (forms.length > 1) return `_encode(${type}, ${value})`;
  return forms[0] === "binary" ? value : forms[0] === "text" ? `${value}.encode()` : `to_json(${value}, exclude_none=True)`;
}

/** The function that writes a response body as bytes, for a spec whose response bodies take more than one form. */
function encodeLines(spec: Spec): string[] {
  const forms = bodyForms(spec);
  if (forms.length < 2) return [];
  const bodies = { binary: "value", text: "value.encode()", json: "to_json(value, exclude_none=True)" };
  const types = { binary: quote(BINARY_TYPE), text: quote(`${TEXT_TYPE}; charset=utf-8`) };
  return [
    "def _encode(content_type: str, value: Any) -> bytes:",
    '    """Return the bytes of the response body ``value``, as the content type ``content_type`` writes them."""',
    ...forms.slice(0, -1).flatMap((form) => [`    if content_type == ${types[form as "binary" | "text"]}:`, `        return ${bodies[form]}`]),
    `    return ${bodies[forms[forms.length - 1] as Form]}`,
  ];
}

/** `blocks` with the block `read` cut down to what the other blocks call: `_item` goes when no block calls it, and the whole block when none reads JSON. */
function trimmedRead(blocks: string[][], read: string[]): string[][] {
  const others = blocks.filter((block) => block !== read).map((block) => block.join("\n")).join("\n");
  const item = read.findIndex((line) => line.startsWith("def _item("));
  const calledItem = others.includes("_item(");
  const kept = calledItem ? read : read.slice(0, item - 2);
  return blocks.flatMap((block) => (block !== read ? [block] : calledItem || /_read\(|_NOT_JSON/.test(others) ? [kept] : []));
}

/** Joins top-level blocks of Python with two blank lines between them. */
function join(blocks: string[][]): string[] {
  return blocks.flatMap((block, index) => (index === 0 ? block : ["", "", ...block]));
}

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
const readerOf = (spec: Spec): { parameter: string; entry: string } => (hasUnionItem(spec) ? { parameter: "mode", entry: "tuple[str, str]" } : { parameter: "is_string", entry: "tuple[str, bool]" });

/** How the handler reads the texts of the items without a style: every one as JSON or as received, so that the tables hold the names alone, else by the table of each item. */
const readsOf = (spec: Spec): "json" | "text" | "table" => {
  if (hasUnionItem(spec)) return "table";
  const kinds = new Set(spec.items.filter((item) => item.location !== "body" && item.style === undefined).map((item) => item.schema.type === "string"));
  return kinds.size === 2 ? "table" : kinds.has(true) ? "text" : "json";
};
const readsJson = (spec: Spec): boolean => readsOf(spec) !== "table";
/** The Python expression that reads `text` for a spec whose tables hold the names alone. */
const readNamed = (spec: Spec, text: string): string => (readsOf(spec) === "json" ? `_read(${text})` : text);

const pickLines = (spec: Spec): string[] => {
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

const BROKEN_RULE = [
  "def _broken_rule(error: ValidationError) -> str | None:",
  '    """Return the id of the rule that ``error`` reports, or None for an error of an item."""',
  "    first = error.errors()[0]",
  '    if first["loc"] != ():',
  "        return None",
  '    return str(first["ctx"]["error"]).removeprefix("rule:")',
];

const QUERY_PAIRS = [
  "def _pairs(event: dict[str, Any]) -> list[tuple[str, str]]:",
  '    """Return each name of the query with each of its texts, in order.',
  "",
  "    Payload format 2.0 holds the query text, and format 1.0 holds the lists of texts.",
  '    """',
  '    if "rawQueryString" in event:',
  '        return urllib.parse.parse_qsl(event["rawQueryString"], keep_blank_values=True)',
  '    lists = event.get("multiValueQueryStringParameters") or {}',
  "    return [(name, text) for name, texts in lists.items() for text in texts]",
];

const FIELDS = [
  '_BRACKETED = re.compile(r"([^\\[\\]]+)((?:\\[[^\\[\\]]*\\])*)")',
  '_INDEX = re.compile(r"(?:0|[1-9][0-9]*)?")',
  "",
  "",
  "@dataclass",
  "class _Shape:",
  '    """How the texts at a place and under it are read: as JSON for ``as_json``, else as received.',
  "",
  "    ``items`` is the shape of the elements of an array. ``properties`` and ``other`` are the shapes of the named",
  "    properties of an object and of its other properties.",
  '    """',
  "",
  "    as_json: bool",
  "    items: Any",
  "    properties: dict[str, Any]",
  "    other: Any",
  "",
  "",
  "_AS_TEXT = _Shape(False, None, {}, None)",
  "_AS_TEXT.items = _AS_TEXT",
  "_AS_TEXT.other = _AS_TEXT",
  "_AS_JSON = _Shape(True, _AS_TEXT, {}, _AS_TEXT)",
  "",
  "",
  "class _Branch:",
  '    """The places under an object or an array of a form."""',
  "",
  "    def __init__(self, array: bool) -> None:",
  "        self.array = array",
  "        self.children: dict[str, Any] = {}",
  "",
  "",
  "class _Text:",
  '    """A text of a form. Its ``array`` is None, which tells it from a branch."""',
  "",
  "    array = None",
  "",
  "    def __init__(self, text: str) -> None:",
  "        self.text = text",
  "",
  "",
  "def _steps(name: str) -> list[str]:",
  '    """Return the steps of ``name``: ``a[b][]`` gives ``a``, ``b`` and the empty step.',
  "",
  "    A name outside the bracket form is one step.",
  '    """',
  "    match = _BRACKETED.fullmatch(name)",
  '    if match is None or match[2] == "":',
  "        return [name]",
  '    return [match[1], *match[2][1:-1].split("][")]',
  "",
  "",
  "def _place(root: dict[str, Any], path: list[str], text: str) -> bool:",
  '    """Put ``text`` at the place that ``path`` leads to under ``root``.',
  "",
  "    Return False for a place that holds a value already or a value of another kind.",
  '    """',
  "    holder = root",
  "    key = path[0]",
  "    for step in path[1:]:",
  "        array = _INDEX.fullmatch(step) is not None",
  "        node = holder.setdefault(key, _Branch(array))",
  "        if node.array != array:",
  "            return False",
  "        holder = node.children",
  "        # An empty step stands for the next element of the array.",
  '        key = str(len(holder)) if step == "" else step',
  "    if key in holder:",
  "        return False",
  "    holder[key] = _Text(text)",
  "    return True",
  "",
  "",
  "def _whole(node: Any) -> bool:",
  '    """Return whether each array at or under ``node`` holds its elements under the indices from 0 on."""',
  "    if node.array is None:",
  "        return True",
  "    return all((not node.array or str(index) in node.children) and _whole(child) for index, child in enumerate(node.children.values()))",
  "",
  "",
  "def _value_of(node: Any, shape: _Shape) -> Any:",
  '    """Return the value of ``node``.',
  "",
  "    A text is read by ``shape``, and the places under an array or an object by the shapes that ``shape`` holds for them.",
  '    """',
  "    if node.array is None:",
  "        return _read(node.text) if shape.as_json else node.text",
  "    if node.array:",
  "        return [_value_of(node.children[str(index)], shape.items) for index in range(len(node.children))]",
  "    return {name: _value_of(child, shape.properties.get(name, shape.other)) for name, child in node.children.items()}",
  "",
  "",
  "def _fields(pairs: list[tuple[str, str]], shape: _Shape) -> dict[str, Any] | None:",
  '    """Return the value of the fields that ``pairs`` hold, read by ``shape``.',
  "",
  "    The result is None when the decoding rule cannot read the pairs.",
  '    """',
  "    root = _Branch(False)",
  "    for name, text in pairs:",
  "        if not _place(root.children, _steps(name), text):",
  "            return None",
  "    try:",
  "        complete = _whole(root)",
  "    except RecursionError:",
  "        return None",
  "    return _value_of(root, shape) if complete else None",
];

const FORM = [
  '_BROKEN_PERCENT = re.compile(r"%(?![0-9A-Fa-f]{2})")',
  "",
  "",
  "def _form(text: str) -> dict[str, Any] | None:",
  '    """Return the fields of the form text ``text``.',
  "",
  "    The result is None when the decoding rule cannot read it: a broken percent sequence,",
  "    bytes that are no UTF-8, or fields that place a value twice or leave a gap.",
  '    """',
  "    if _BROKEN_PERCENT.search(text):",
  "        return None",
  "    try:",
  '        pairs = urllib.parse.parse_qsl(text, keep_blank_values=True, errors="strict")',
  "    except UnicodeDecodeError:",
  "        return None",
  "    return _fields(pairs, BODY)",
];

/** The name of the constant that holds the shape of a definition. */
const shapeName = (definition: string): string => `_${definition}_SHAPE`;

/** The parts of the shape of a value of `schema` beside `as_json`, as Python expressions: the shapes of the places under it that are read as JSON or hold such a place. */
function shapeParts(schema: Schema): { items?: string; properties?: string; other?: string } {
  if (schema.type === "array") {
    const items = shapeOf(schema.items);
    return items === "_AS_TEXT" ? {} : { items };
  }
  if (schema.type !== "object") return {};
  const other = typeof schema.additionalProperties === "object" ? shapeOf(schema.additionalProperties) : "_AS_TEXT";
  // A named property that is read as received needs an entry where the other properties are read otherwise.
  const entries = propertyEntries(schema.properties, other !== "_AS_TEXT");
  return { ...(entries.length > 0 ? { properties: `{${entries.join(", ")}}` } : {}), ...(other !== "_AS_TEXT" ? { other } : {}) };
}

/** The shape by which the texts of a value of `schema` are read: `_AS_TEXT` for a string, else `_AS_JSON` or a `_Shape` that holds the shapes under the value. A definition has one shape, which every place that refers to it holds. */
function shapeOf(schema: Schema): string {
  if (schema.type === "string") return "_AS_TEXT";
  if (schema.definition !== undefined) return shapeName(schema.definition);
  const { items, properties, other } = shapeParts(schema);
  return items === undefined && properties === undefined && other === undefined ? "_AS_JSON" : `_Shape(True, ${items ?? "_AS_TEXT"}, ${properties ?? "{}"}, ${other ?? "_AS_TEXT"})`;
}

/** The lines that declare the shape of each definition that a deepObject item or a form field reaches, then fill it: a shape can hold itself once every shape has its name. */
function definitionShapes(spec: Spec): string[] {
  const shaped = shapedDefinitions(spec);
  return [
    ...shaped.map((schema) => `${shapeName(schema.definition as string)} = _Shape(True, _AS_TEXT, {}, _AS_TEXT)`),
    ...shaped.flatMap((schema) => Object.entries(shapeParts(schema)).map(([part, shape]) => `${shapeName(schema.definition as string)}.${part} = ${shape}`)),
  ];
}

/** The entries of the `properties` of a shape for the named schemas; a string has one only with `all`. */
function propertyEntries(properties: Array<{ name: string; schema: Schema }>, all: boolean): string[] {
  return properties.flatMap((property) => {
    const shape = shapeOf(property.schema);
    return shape === "_AS_TEXT" && !all ? [] : [`${quote(property.name)}: ${shape}`];
  });
}

/** The shape of the fields that the named schemas hold. */
const rootShape = (properties: Array<{ name: string; schema: Schema }>): string => `_Shape(False, _AS_TEXT, {${propertyEntries(properties, false).join(", ")}}, _AS_TEXT)`;

/** The module constants that hold the shapes of the fields to read: `DEEP` for the query items with the style deepObject, `BODY` for the body of a form. */
function roots(spec: Spec): string[] {
  const roots: string[] = [];
  const of = (location: Location, keep: (item: Item) => boolean) => rootShape(spec.items.filter((item) => item.location === location && keep(item)));
  if (stylesOf(spec).deep) roots.push(`DEEP = ${of("query", (item) => item.style === "deepObject")}`);
  if (hasFormBody(spec)) roots.push(`BODY = ${of("body", () => true)}`);
  return roots;
}

/** The items of `location` that the handler reads without a style. */
const plainItems = (spec: Spec, location: Location): Item[] => spec.items.filter((item) => item.location === location && item.style === undefined);

/** Whether the handler of `spec` reads a table of the items of `location`: the location has an item without a style, or has no item. */
const hasTable = (spec: Spec, location: Location): boolean => spec.locations.includes(location) && (plainItems(spec, location).length > 0 || !spec.items.some((item) => item.location === location));

/** Whether the text of a value of `schema` stays text where it is not JSON: a union takes it for a member, and the type `any` takes any value. */
const readsEither = (schema: Schema): boolean => schema.type === "anyOf" || schema.type === "oneOf" || schema.type === "any";

/** Whether an item that the handler reads without a style has a union or the type `any` for its schema. */
const hasUnionItem = (spec: Spec): boolean => spec.items.some((item) => item.location !== "body" && item.style === undefined && readsEither(item.schema));

/** How the handler reads the text of an item without a style: `text` as received, `json` as JSON, `either` as JSON where the text parses and as received otherwise. */
const modeOf = (item: Item): "text" | "json" | "either" => (item.schema.type === "string" ? "text" : readsEither(item.schema) ? "either" : "json");

/** The lines of `readLinesOf` and `_item`; for a spec with a union item, `_item` takes the mode of the item in place of whether it is a string, with the branches that the modes of the items need. */
function readLines(spec: Spec): string[] {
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
function styledLines(item: Item, received: string): string[] {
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
function queryLines(spec: Spec, source: string, pairs: string): string[] {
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

/** Whether `_answer` returns the headers and the body written, in place of the status and the value of the callback. */
const writes = (spec: Spec): boolean => hasReplies(spec) || featuresOf(spec).typed;

/** A response of the spec as a reply class of the handler module. */
interface Reply {
  /** The target name of the response: `accepted`, `rejected`, `rule:<id>` or the name of another response. */
  target: string;
  cls: string;
  def: ResponseDef;
  status: number | "default";
}

/** The reply class of each response of the spec: `accepted`, `rejected`, the others, then the rules with a response. */
function replyClasses(spec: Spec): Reply[] {
  const models = responseModelNames(spec);
  const taken = new Names();
  const reply = (target: string, def: ResponseDef, status: number | "default", stem: string): Reply => ({ target, cls: taken.take(`${stem}Reply`), def, status });
  const stem = (target: string): string => (models.get(target) as string).replace(/Response(_\d+)?$/, "");
  const { accepted, rejected, others } = spec.output;
  return [
    reply("accepted", accepted, accepted.status, "Accepted"),
    reply("rejected", rejected, rejected.status, "Rejected"),
    ...others.map((other) => reply(other.name, other, other.status, stem(other.name))),
    ...responseRules(spec).map((rule) => reply(`rule:${rule.id}`, rule.response as ResponseDef, (rule.response as OutputDef).status, stem(`rule:${rule.id}`))),
  ];
}

/** The function that answers a validator input; with `context`, the callbacks take the context of the platform after the request. */
function answerLines(spec: Spec, context = true): string[] {
  const rules = responseRules(spec).length > 0;
  const replies = hasReplies(spec);
  const typed = !replies && writes(spec);
  const answer = (status: string, type: string, call: string): string => (replies ? `_send(${call})` : typed ? `${status}, ${type}, ${call}` : `${status}, ${call}`);
  const passed = context ? "request, context" : "request";
  return [
    `def _answer(value: dict[str, Any], request: Any, ${context ? "context: Any, " : ""}accepted: _Callback, rejected: _Callback${rules ? ", rules: dict[str, _Callback]" : ""}) -> ${replies ? "tuple[int, dict[str, str], bytes]" : typed ? "tuple[int, str, Any]" : "tuple[int, Any]"}:`,
    replies
      ? '    """Return the status, the headers and the body that answer the validator input ``value``."""'
      : typed
        ? '    """Return the status, the content type and the body value that answer the validator input ``value``."""'
        : '    """Return the status and the body value that answer the validator input ``value``."""',
    "    try:",
    "        model = Input.model_validate(value)",
    "    except ValidationError as error:",
    ...(rules
      ? [
          "        rule = _broken_rule(error)",
          `        if rule in ${replies ? "rules" : "RULE_STATUSES"}:`,
          `            return ${answer("RULE_STATUSES[rule]", "RULE_TYPES[rule]", `rules[rule](${passed})`)}`,
        ]
      : []),
    `        return ${answer("REJECTED_STATUS", "REJECTED_TYPE", `rejected(${passed})`)}`,
    `    return ${answer("ACCEPTED_STATUS", "ACCEPTED_TYPE", `accepted(model, ${passed})`)}`,
  ];
}

function constantLines(spec: Spec): string[] {
  const union = hasUnionItem(spec);
  const lines = ["_Callback = Callable[..., Any]", "", `# The declared items of each location: the name the spec writes${readsJson(spec) ? "" : ` and ${union ? "how its text is read: text, json or either" : "whether the schema type is string"}`}.`];
  const isText = (item: Item): string => (union ? quote(modeOf(item)) : bool(item.schema.type === "string"));
  for (const location of ["path", "query", "header", "cookie"] as const) {
    if (!hasTable(spec, location)) continue;
    const items = plainItems(spec, location);
    if (readsJson(spec)) lines.push(`${ITEMS_NAME[location]}: list[str] = [${items.map((item) => quote(item.name)).join(", ")}]`);
    else lines.push(`${ITEMS_NAME[location]}: list[${readerOf(spec).entry}] = [${items.map((item) => `(${quote(item.name)}, ${isText(item)})`).join(", ")}]`);
  }
  if (hasReplies(spec)) return lines;
  const typed = featuresOf(spec).typed;
  lines.push("", `ACCEPTED_STATUS = ${spec.output.accepted.status}`, `REJECTED_STATUS = ${spec.output.rejected.status}`);
  if (typed) lines.push(`ACCEPTED_TYPE = ${quote(headerTypeOf(spec.output.accepted))}`, `REJECTED_TYPE = ${quote(headerTypeOf(spec.output.rejected))}`);
  const rules = responseRules(spec);
  if (rules.length > 0) {
    lines.push("", "# The status of each rule that answers with its own response, keyed by rule id.");
    lines.push(`RULE_STATUSES = {${rules.map((rule) => `${quote(rule.id)}: ${rule.response?.status}`).join(", ")}}`);
    if (typed) {
      lines.push("", "# The content type of each rule that answers with its own response, keyed by rule id.");
      lines.push(`RULE_TYPES = {${rules.map((rule) => `${quote(rule.id)}: ${quote(headerTypeOf(rule.response as ResponseDef))}`).join(", ")}}`);
    }
  }
  return lines;
}

/** The reply classes, and the table of what the handler writes for each. */
function replyLines(spec: Spec): string[] {
  const features = featuresOf(spec);
  const replies = replyClasses(spec);
  const reply = (entry: Reply): string[] => {
    const { def } = entry;
    const { kind, name } = targetParts(entry.target);
    const named = kind === "rule" ? `the response of the rule ${name}` : `the response ${entry.target}`;
    const fields = [
      ...(entry.status === "default" ? ["    status: int"] : []),
      ...(def.schema ? ["    body: Any"] : []),
      ...(def.headers ? [def.headers.some((header) => header.required) ? "    headers: dict[str, Any]" : "    headers: dict[str, Any] | None = None"] : []),
    ];
    return ["@dataclass(frozen=True)", `class ${entry.cls}:`, `    """The reply of ${named}${replyHolds(entry.status, def.schema !== undefined, def.headers !== undefined)}."""`, ...(fields.length > 0 ? ["", ...fields] : [])];
  };
  const plan = (entry: Reply): string => {
    const parts = [entry.status === "default" ? "None" : String(entry.status), entry.def.schema ? quote(headerTypeOf(entry.def)) : "None"];
    if (features.headers) parts.push(`[${(entry.def.headers ?? []).map((header) => (features.mixed ? `(${quote(header.name)}, ${bool(header.required)})` : quote(header.name))).join(", ")}]`);
    return `    ${entry.cls}: (${parts.join(", ")}),`;
  };
  const plans = [
    `# What the handler writes for each reply class: the status${features.given ? " (None where the reply gives it)" : ""}, the content type of the body${features.bodiless ? " (None for no body)" : ""}${features.headers ? (features.mixed ? " and the header names with whether each is required" : " and the header names") : ""}.`,
    "PLANS = {",
    ...replies.map(plan),
    "}",
  ];
  return join([...replies.map(reply), plans]);
}

/** The function that writes the response of a reply. */
function sendLines(spec: Spec): string[] {
  const features = featuresOf(spec);
  const text = features.nonText ? "value if isinstance(value, str) else json.dumps(value)" : "str(value)";
  return [
    "def _send(reply: Any) -> tuple[int, dict[str, str], bytes]:",
    '    """Return the status, the headers and the body that write ``reply`` as its response."""',
    `    status, content_type${features.headers ? ", names" : ""} = PLANS[type(reply)]`,
    ...(features.given
      ? [
          "    if status is None:",
          "        status = reply.status",
          "        if type(status) is not int or not 100 <= status <= 599:",
          '            raise ValueError(f"The reply has the status {status!r}. Give an integer from 100 to 599.")',
        ]
      : []),
    ...(features.bodiless ? ["    headers = {}", "    if content_type is not None:", '        headers["content-type"] = content_type'] : ['    headers = {"content-type": content_type}']),
    ...(features.headers
      ? [
          '    values = getattr(reply, "headers", None) or {}',
          `    for ${features.mixed ? "name, required" : "name"} in names:`,
          "        value = values.get(name)",
          ...(features.mixed
            ? ["        if value is not None:", `            headers[name] = ${text}`, "        elif required:", '            raise ValueError(f"The reply lacks the header {name}.")']
            : features.required
              ? ["        if value is None:", '            raise ValueError(f"The reply lacks the header {name}.")', `        headers[name] = ${text}`]
              : ["        if value is not None:", `            headers[name] = ${text}`]),
        ]
      : []),
    features.bodiless ? `    body = b"" if content_type is None else ${encoded(spec, "content_type", "reply.body")}` : `    body = ${encoded(spec, "content_type", "reply.body")}`,
    "    return status, headers, body",
  ];
}

/** The parameters of the public functions: the callbacks, with `rules` when the spec has a rule with a response. */
function callbackParameters(spec: Spec): string {
  return `accepted: _Callback, rejected: _Callback${responseRules(spec).length > 0 ? ", rules: dict[str, _Callback]" : ""}`;
}

/** The arguments that pass the callbacks on. */
function callbackArguments(spec: Spec): string {
  return `accepted, rejected${responseRules(spec).length > 0 ? ", rules" : ""}`;
}

/** The import lines that the reply classes, the decoding of the fields and the pairs of the query need. */
function decodingImports(spec: Spec): string[] {
  const { paired, fields, form } = stylesOf(spec);
  return [...(fields ? ["import re"] : []), ...(paired || form ? ["import urllib.parse"] : []), ...(hasReplies(spec) || fields ? ["from dataclasses import dataclass"] : [])];
}

/** The blocks that decode the fields of a query item with a style or of a form body: the decoder, the shapes, the roots and the form reader. */
function decodingBlocks(spec: Spec): string[][] {
  const { fields, form } = stylesOf(spec);
  if (!fields) return [];
  const shapes = definitionShapes(spec);
  return [FIELDS, ...(shapes.length > 0 ? [shapes] : []), roots(spec), ...(form ? [FORM] : [])];
}

const UTF8 = [
  "def _utf8(raw: bytes) -> str | None:",
  '    """Return the UTF-8 text that ``raw`` holds, else None."""',
  "    try:",
  "        return raw.decode()",
  "    except UnicodeDecodeError:",
  "        return None",
];

/** The table of the body items of a multipart body and the functions that read its parts. */
function multipartLines(spec: Spec): string[] {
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

function lambdaModule(spec: Spec): string[] {
  const hasBody = spec.locations.includes("body");
  const root = rootItem(spec) !== undefined;
  const required = spec.items.some((item) => item.location === "body" && item.required);
  const bytes = hasByteBody(spec);
  const { items: styled, paired, form } = stylesOf(spec);
  const imports = [
    ...(hasBody || hasBinaryResponse(spec) ? ["import base64"] : []),
    "import json",
    ...decodingImports(spec),
    "from typing import Any, Callable",
    "",
    "from pydantic import ValidationError",
    ...(writesJson(spec) ? ["from pydantic_core import to_json"] : []),
    "",
    `from ${snakeName(spec.endpoint)}_validator import Input`,
  ];
  const { parameter } = readerOf(spec);
  const read = readLines(spec);
  const blocks: string[][] = [constantLines(spec), ...(hasReplies(spec) ? [replyLines(spec)] : []), read];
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
  if (spec.locations.includes("cookie")) {
    blocks.push([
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
    ]);
  }
  if (bytes) {
    blocks.push([
      "def _bytes(event: dict[str, Any]) -> bytes | None:",
      '    """Return the bytes of the body of ``event``, or None for a Base64 body that cannot be decoded."""',
      '    text = event["body"]',
      '    if event.get("isBase64Encoded") is not True:',
      "        return text.encode()",
      "    try:",
      "        return base64.b64decode(text, validate=True)",
      "    except ValueError:",
      "        return None",
    ]);
    if (spec.requestContentType === MULTIPART_TYPE) blocks.push(UTF8, multipartLines(spec));
  } else if (hasBody) {
    blocks.push([
      "def _decode(text: str) -> str | None:",
      '    """Return the UTF-8 text that the Base64 ``text`` holds, else None."""',
      "    try:",
      "        return base64.b64decode(text, validate=True).decode()",
      "    except ValueError:",
      "        return None",
    ]);
  }
  if (paired) blocks.push(QUERY_PAIRS);
  blocks.push(...decodingBlocks(spec));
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
  blocks.push(input);
  if (encodeLines(spec).length > 0) blocks.push(encodeLines(spec));
  if (hasReplies(spec)) blocks.push(sendLines(spec));
  if (responseRules(spec).length > 0) blocks.push(BROKEN_RULE);
  blocks.push(answerLines(spec));
  blocks.push([
    `def handler(*, ${callbackParameters(spec)}) -> Callable[[dict[str, Any], Any], dict[str, Any]]:`,
    `    """Return the Lambda handler that answers with the ${hasReplies(spec) ? "reply" : "return value"} of one callback."""`,
    "",
    "    def handle(event: dict[str, Any], context: Any) -> dict[str, Any]:",
    ...(hasReplies(spec)
      ? [
          `        status, headers, body = _answer(_input(event), event, context, ${callbackArguments(spec)})`,
          ...(hasBinaryResponse(spec)
            ? [
                `        if headers.get("content-type") == ${quote(BINARY_TYPE)}:`,
                '            return {"statusCode": status, "headers": headers, "body": base64.b64encode(body).decode(), "isBase64Encoded": True}',
              ]
            : []),
          '        return {"statusCode": status, "headers": headers, "body": body.decode()}',
        ]
      : hasMedia(spec)
        ? [
            `        status, content_type, value = _answer(_input(event), event, context, ${callbackArguments(spec)})`,
            `        body = ${encoded(spec, "content_type", "value")}`,
            ...(hasBinaryResponse(spec)
              ? [
                  `        if content_type == ${quote(BINARY_TYPE)}:`,
                  '            return {"statusCode": status, "headers": {"content-type": content_type}, "body": base64.b64encode(body).decode(), "isBase64Encoded": True}',
                ]
              : []),
            '        return {"statusCode": status, "headers": {"content-type": content_type}, "body": body.decode()}',
          ]
      : writes(spec)
        ? [
            `        status, content_type, value = _answer(_input(event), event, context, ${callbackArguments(spec)})`,
            "        return {",
            '            "statusCode": status,',
            '            "headers": {"content-type": content_type},',
            '            "body": to_json(value, exclude_none=True).decode(),',
            "        }",
          ]
        : [
          `        status, value = _answer(_input(event), event, context, ${callbackArguments(spec)})`,
          "        return {",
          '            "statusCode": status,',
          '            "headers": {"content-type": "application/json"},',
            '            "body": to_json(value, exclude_none=True).decode(),',
            "        }",
          ]),
    "",
    "    return handle",
  ]);
  return [header(spec), `"""The ${TITLE["aws-lambda"]} handler of ${spec.endpoint}."""`, "", ...imports, "", "", ...join(trimmedRead(blocks, read))];
}

/** The route of the endpoint: its path without the leading slash. */
const routeOf = (spec: Spec): string => spec.path.replace(/^\//, "");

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

function azureModule(spec: Spec): string[] {
  const hasBody = spec.locations.includes("body");
  const bytes = hasByteBody(spec);
  const { items: styled } = stylesOf(spec);
  const imports = [
    ...(bytes ? ["import base64"] : []),
    "import json",
    ...decodingImports(spec),
    "from typing import Any, Callable",
    "",
    "import azure.functions as func",
    "from pydantic import ValidationError",
    ...(writesJson(spec) ? ["from pydantic_core import to_json"] : []),
    "",
    `from ${snakeName(spec.endpoint)}_validator import Input`,
  ];
  const read = readLines(spec);
  const blocks: string[][] = [constantLines(spec), ...(hasReplies(spec) ? [replyLines(spec)] : []), read];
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
  if (encodeLines(spec).length > 0) blocks.push(encodeLines(spec));
  if (hasReplies(spec)) blocks.push(sendLines(spec));
  if (responseRules(spec).length > 0) blocks.push(BROKEN_RULE);
  blocks.push(answerLines(spec));
  blocks.push([
    `def handle(req: func.HttpRequest, context: Any, *, ${callbackParameters(spec)}) -> func.HttpResponse:`,
    `    """Answer \`\`req\`\` with the ${hasReplies(spec) ? "reply" : "return value"} of one callback."""`,
    ...(hasReplies(spec)
      ? [`    status, headers, body = _answer(_input(req), req, context, ${callbackArguments(spec)})`, "    return func.HttpResponse(body, status_code=status, headers=headers)"]
      : writes(spec)
        ? [
            `    status, content_type, value = _answer(_input(req), req, context, ${callbackArguments(spec)})`,
            `    return func.HttpResponse(${encoded(spec, "content_type", "value")}, status_code=status, headers={"content-type": content_type})`,
          ]
        : [
          `    status, value = _answer(_input(req), req, context, ${callbackArguments(spec)})`,
          "    return func.HttpResponse(",
          "        to_json(value, exclude_none=True),",
          "        status_code=status,",
          '        mimetype="application/json",',
            '        headers={"content-type": "application/json"},',
            "    )",
          ]),
  ]);
  blocks.push([
    `def blueprint(*, ${callbackParameters(spec)}) -> func.Blueprint:`,
    `    """Return the blueprint that registers \`\`${spec.method} ${routeOf(spec)}\`\`."""`,
    "    bp = func.Blueprint()",
    "",
    `    @bp.function_name(name=${quote(snakeName(spec.endpoint))})`,
    `    @bp.route(route=${quote(routeOf(spec))}, methods=[${quote(spec.method)}])`,
    "    def function(req: func.HttpRequest, context: func.Context) -> func.HttpResponse:",
    `        return handle(req, context, ${callbackArguments(spec).split(", ").map((name) => `${name}=${name}`).join(", ")})`,
    "",
    "    return bp",
  ]);
  return [header(spec), `"""The ${TITLE["azure-functions"]} handler of ${spec.endpoint}."""`, "", ...imports, "", "", ...join(trimmedRead(blocks, read))];
}

/** The pattern `{name}` of a path item in the path of a spec. */
const PATH_PARAMETER = /\{([^{}]*)\}/g;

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

function googleModule(spec: Spec): string[] {
  const hasBody = spec.locations.includes("body");
  const path = spec.locations.includes("path");
  const query = spec.locations.includes("query");
  const replies = hasReplies(spec);
  const { items: styled, fields, form } = stylesOf(spec);
  const imports = [
    ...(hasByteBody(spec) ? ["import base64"] : []),
    "import json",
    ...(fields || path ? ["import re"] : []),
    ...(form || path || query ? ["import urllib.parse"] : []),
    ...(replies || fields ? ["from dataclasses import dataclass"] : []),
    "from typing import Any, Callable",
    "",
    "import flask",
    "from pydantic import ValidationError",
    ...(writesJson(spec) ? ["from pydantic_core import to_json"] : []),
    "",
    `from ${snakeName(spec.endpoint)}_validator import Input`,
  ];
  const read = readLines(spec);
  const blocks: string[][] = [constantLines(spec), ...(replies ? [replyLines(spec)] : []), read];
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
  if (encodeLines(spec).length > 0) blocks.push(encodeLines(spec));
  if (replies) blocks.push(sendLines(spec));
  if (responseRules(spec).length > 0) blocks.push(BROKEN_RULE);
  blocks.push(answerLines(spec, false));
  // A response without a body has no content type, which flask.Response would set to text/html.
  const response = featuresOf(spec).bodiless ? "_Response" : "flask.Response";
  if (featuresOf(spec).bodiless) {
    blocks.push(["class _Response(flask.Response):", '    """A response that has no content type unless its headers give one."""', "", "    default_mimetype: str | None = None"]);
  }
  blocks.push([
    `def handler(*, ${callbackParameters(spec)}) -> Callable[[flask.Request], flask.Response]:`,
    `    """Return the Functions Framework function that answers with the ${replies ? "reply" : "return value"} of one callback."""`,
    "",
    "    def handle(request: flask.Request) -> flask.Response:",
    ...(replies
      ? [`        status, headers, body = _answer(_input(request), request, ${callbackArguments(spec)})`, `        return ${response}(body, status=status, headers=headers)`]
      : writes(spec)
        ? [
            `        status, content_type, value = _answer(_input(request), request, ${callbackArguments(spec)})`,
            `        return flask.Response(${encoded(spec, "content_type", "value")}, status=status, headers={"content-type": content_type})`,
          ]
        : [
            `        status, value = _answer(_input(request), request, ${callbackArguments(spec)})`,
            '        return flask.Response(to_json(value, exclude_none=True), status=status, headers={"content-type": "application/json"})',
          ]),
    "",
    "    return handle",
  ]);
  return [header(spec), `"""The ${TITLE["google-cloud-functions"]} handler of ${spec.endpoint}."""`, "", ...imports, "", "", ...join(trimmedRead(blocks, read))];
}

/** The model class of each response whose schema is an object and accepts its sample in the request case file text `requests`, as the validator module names it. */
export function modelEntries(spec: Spec, requests: string): Array<[string, string]> {
  return modelEntriesOf(spec, fromText(requests) as unknown as CaseFile);
}

function modelEntriesOf(spec: Spec, file: CaseFile): Array<[string, string]> {
  const { responses } = file;
  return responsesOf(spec)
    .map(({ target, def }): [string, Schema | undefined] => [target, def.schema])
    .filter((entry): entry is [string, Schema] => entry[1] !== undefined)
    .filter(([target, schema]) => schema.type === "object" && !(schema.definition !== undefined && schema.nullable) && findViolation(schema, responses[target] as Json) === null)
    .map(([target]) => [target, modelExpression(target)]);
}

/** The Python expression of the response that a case answers with: the one it selects, else its callback. */
const sentOf = (spec: Spec): string => (hasReplies(spec) ? 'case.get("select", case["response"])' : 'case["response"]');

/** A parameter of `_callbacks` after `as_model`: its `name`, the Python expression of its default `fallback` and the expression `argument` with which `_invoke` fills it. */
interface CallbackField {
  name: string;
  fallback: string;
  argument: string;
}

/** The parameters of `_callbacks` after `as_model`: where the callbacks return a reply, `accepted` returns the response that the case selects. */
function callbackFields(spec: Spec): CallbackField[] {
  const features = featuresOf(spec);
  if (!hasReplies(spec)) return [];
  return [
    { name: "select", fallback: '"accepted"', argument: 'case.get("select", "accepted")' },
    ...(features.given ? [{ name: "status", fallback: "0", argument: 'case["status"]' }] : []),
    ...(features.headers ? [{ name: "leave", fallback: "None", argument: "leave" }] : []),
  ];
}

/** The parameters of `_registered` after `calls` and the arguments that fill them: those of `_callbacks`, apart from `leave`. */
const registered = (spec: Spec): CallbackField[] => callbackFields(spec).filter(({ name }) => name !== "leave");

/** The arguments that `_invoke` passes to `_callbacks`. */
const invokeArguments = (spec: Spec): string => ["as_model", ...callbackFields(spec).map(({ argument }) => argument)].join(", ");

/** The parameters that `_invoke` takes after `as_model`. */
const invokeParameters = (spec: Spec): string => (featuresOf(spec).headers ? ", leave=None" : "");

/** What differs between the tests of the two platforms. */
interface Flavor {
  platform: Platform;
  /** The import lines between the standard library and the modules of the endpoint, with their blank lines. */
  imports: string[];
  /** The lines after the shared ones: the request builders and `_invoke`. */
  builders: string[];
  /** Whether `_invoke` takes the payload `version` before `as_model`. */
  versions: boolean;
  /** Whether the callbacks take the context of the platform after the request. */
  context: boolean;
  /** The lines that build `request` from `case`, with the text held by the Python expression `body`. */
  withText: (body: string) => string[];
  /** The values a body can hold that cannot be decoded, as Python literals with their ids. */
  undecodable: Array<[string, string]>;
  /** The lines that build `request` from `case`, with the undecodable value held by `body`. */
  withUndecodable: (body: string) => string[];
  /** The Python expression that builds `request` from `case`. */
  build: string;
  /** The Python expression that calls the handler on `request` with the callbacks held by the Python expression `callbacks`. */
  sendWith: (callbacks: string) => string;
  /** The Python expression that calls the handler on `request` with the callbacks recorded in `calls`. */
  send: string;
  /** Python expressions on `response`. */
  status: string;
  contentType: string;
  headers: string;
  body: string;
  /** The Python expression of the body of `response` as text, and of its body as bytes. */
  textBody: string;
  bytesBody: string;
  /** The lines that check that `response` holds its body as bytes in the form of the platform. */
  bytesChecks: string[];
  /** The tests that only this platform has, after the hand-built tests. */
  extra: (spec: Spec) => string[];
}

/** The parametrization of `case` over the first case of each callback in the Python list `cases`. */
const firstOfEachParameter = (cases: string): string =>
  `@pytest.mark.parametrize("case", [pytest.param(case, id=case["id"]) for case in {case["response"]: case for case in reversed(${cases})}.values()])`;
const ACCEPTED_PARAMETER = '@pytest.mark.parametrize("case", ACCEPTED_CASES[:1], ids=[case["id"] for case in ACCEPTED_CASES[:1]])';

/** The tests that run every case of the request case file: one test per case, which checks the response and the call of the handler. */
function caseTests(spec: Spec, flavor: Flavor, hasModels: boolean): string[] {
  const { versions } = flavor;
  const sent = sentOf(spec);
  const bodiless = featuresOf(spec).bodiless;
  const media = hasMedia(spec);
  const forms = bodyForms(spec);
  /**
   * The test of the cases in the Python list `cases`, named after `kind`, whose body the lines `body` check. Where
   * `withModel` is set, a second test returns a model for the first case of each callback.
   */
  const test = (kind: string, cases: string, withModel: boolean, body: string[]): string[] => {
    const params = `case${versions ? ", version" : ""}`;
    const passed = flavor.context ? "request, context" : "request";
    const one = (name: string, parameters: string[], asModel: boolean): string[] => [
      ...parameters,
      `def test_handler_${name}_case_returns_case_response(${params}):`,
      `    response, calls, ${passed} = _invoke(${params}, ${asModel ? "True" : "False"})`,
      `    assert ${flavor.status} == case["status"]`,
      `    assert ${writes(spec) ? `${flavor.headers} == _expected_headers(${sent})` : flavor.contentType}`,
      ...body,
      `    _check_call(calls, case, ${passed})`,
    ];
    const plain = versions
      ? [`@pytest.mark.parametrize(("case", "version"), [pytest.param(case, version, id=f'{case["id"]}-{version}') for case, version in _versioned(${cases})])`]
      : [`@pytest.mark.parametrize("case", ${cases}, ids=[case["id"] for case in ${cases}])`];
    const model = [...(versions ? ['@pytest.mark.parametrize("version", VERSIONS)'] : []), firstOfEachParameter(cases)];
    return withModel && hasModels ? [...one(kind, plain, false), "", "", ...one(`${kind}_model`, model, true)] : one(kind, plain, false);
  };
  const json = media ? "JSON_CASES" : bodiless ? "BODY_CASES" : "CASES";
  const tests = [
    ...(!media || forms.includes("json") ? [test(json === "CASES" ? "request" : "json", json, true, [`    assert json.loads(${flavor.body}) == RESPONSES[${sent}]`])] : []),
    ...(forms.includes("text") ? [test("text", "TEXT_CASES", false, [`    assert ${flavor.textBody} == RESPONSES[${sent}]`])] : []),
    ...(forms.includes("binary") ? [test("binary", "BINARY_CASES", false, [...flavor.bytesChecks, `    assert ${flavor.bytesBody} == _body(${sent})`])] : []),
    ...(bodiless ? [test("bodiless", "BODILESS_CASES", false, [`    assert not ${flavor.body}`])] : []),
  ];
  return tests.flatMap((lines, index) => (index === 0 ? lines : ["", "", ...lines]));
}

/** The request case file, as far as the tests read it. */
interface CaseFile {
  responses: { [target: string]: Json };
  cases: Array<{ response: string; select?: string }>;
}

/** The tests of the header values and of the status that a reply gives, for the responses that some case answers. */
function replyTests(spec: Spec, flavor: Flavor, file: CaseFile): string[] {
  if (!hasReplies(spec)) return [];
  const answered = (target: string): boolean => file.cases.some((entry) => (entry.select ?? entry.response) === target);
  const rows = responsesOf(spec).flatMap(({ target, def }) => (answered(target) ? (def.headers ?? []).map((header) => ({ target, header })) : []));
  const given = defaultResponse(spec);
  const lines: string[] = [];
  if (rows.length === 0 && !(given && answered(given.name))) return lines;
  lines.push(
    "",
    "",
    "def _answering(target):",
    '    return next(case for case in CASES if case.get("select", case["response"]) == target)',
  );
  const first = flavor.versions ? '"2.0", ' : "";
  const outcome = flavor.context ? "response, _, _, _" : "response, _, _";
  const table = (name: string, list: typeof rows): string[] => [`${name} = [`, ...list.map(({ target, header }) => `    (${quote(target)}, ${quote(header.name)}),`), "]"];
  const parameters = (name: string): string[] => ['@pytest.mark.parametrize("how", ["missing", "null"])', `@pytest.mark.parametrize(("target", "name"), ${name}, ids=[f"{target}-{name}" for target, name in ${name}])`];
  const required = rows.filter(({ header }) => header.required);
  if (required.length > 0) {
    lines.push(
      "",
      "",
      ...table("REQUIRED_HEADERS", required),
      "",
      "",
      ...parameters("REQUIRED_HEADERS"),
      "def test_handler_reply_without_required_header_raises(target, name, how):",
      "    with pytest.raises(ValueError) as caught:",
      `        _invoke(_answering(target), ${first}False, (name, how))`,
      "    assert name in str(caught.value)",
    );
  }
  const optional = rows.filter(({ header }) => !header.required);
  if (optional.length > 0) {
    lines.push(
      "",
      "",
      ...table("OPTIONAL_HEADERS", optional),
      "",
      "",
      ...parameters("OPTIONAL_HEADERS"),
      "def test_handler_reply_without_optional_header_omits_header(target, name, how):",
      `    ${outcome} = _invoke(_answering(target), ${first}False, (name, how))`,
      "    expected = _expected_headers(target)",
      "    del expected[name]",
      `    assert ${flavor.headers} == expected`,
    );
  }
  if (given && answered(given.name)) {
    lines.push(
      "",
      "",
      '@pytest.mark.parametrize("status", [100, 599])',
      "def test_handler_default_reply_with_status_in_range_returns_status(status):",
      `    ${outcome} = _invoke({**_answering(${quote(given.name)}), "status": status}, ${first}False)`,
      `    assert ${flavor.status} == status`,
      "",
      "",
      '@pytest.mark.parametrize("status", [99, 600, 200.5, True])',
      "def test_handler_default_reply_with_status_out_of_range_raises(status):",
      "    with pytest.raises(ValueError) as caught:",
      `        _invoke({**_answering(${quote(given.name)}), "status": status}, ${first}False)`,
      "    assert str(status) in str(caught.value)",
    );
  }
  return lines;
}

/** Requests that the case file cannot carry: bodies that cannot be decoded or read, and a body that a spec without `body` ignores. */
function handBuiltTests(spec: Spec, flavor: Flavor): string[] {
  const calls = ["    calls = []", `    response = ${flavor.send}`];
  const rejected = [...calls, `    assert ${flavor.status} == REJECTED_STATUS`, '    assert [call[0] for call in calls] == ["rejected"]'];
  if (!spec.locations.includes("body")) {
    return [
      ACCEPTED_PARAMETER,
      "def test_handler_spec_without_body_ignores_request_body(case):",
      ...flavor.withText('"{"'),
      ...calls,
      `    assert ${flavor.status} == case["status"]`,
      '    assert [call[0] for call in calls] == ["accepted"]',
    ];
  }
  const undecodable =
    flavor.undecodable.length === 0
      ? []
      : [
          `@pytest.mark.parametrize("body", [${flavor.undecodable.map(([text]) => text).join(", ")}], ids=[${flavor.undecodable.map(([, id]) => quote(id)).join(", ")}])`,
          ACCEPTED_PARAMETER,
          "def test_handler_undecodable_body_returns_rejected(case, body):",
          ...flavor.withUndecodable("body"),
          ...rejected,
        ];
  // A body of bytes has no JSON or form text to fail on.
  if (hasByteBody(spec)) return undecodable;
  return [
    ...undecodable,
    ...(undecodable.length > 0 ? ["", ""] : []),
    ...(hasFormBody(spec)
      ? [
          '@pytest.mark.parametrize("piece", ["%ff", "%c3%28", "%c3&apitool_other=%a9"], ids=["byte_ff", "bad_continuation", "sequence_split_by_ampersand"])',
          ACCEPTED_PARAMETER,
          "def test_handler_body_with_percent_encoded_invalid_utf8_returns_rejected(case, piece):",
          '    body = (case["request"]["body"] or "") + "&apitool_extra=" + piece',
          ...flavor.withText("body"),
          ...rejected,
          "",
          "",
          ACCEPTED_PARAMETER,
          "def test_handler_deeply_nested_form_field_returns_rejected(case):",
          '    body = "apitool_extra" + "[0]" * 100000 + "=1"',
          ...flavor.withText("body"),
          ...rejected,
        ]
      : [
          '@pytest.mark.parametrize("constant", ["NaN", "Infinity", "-Infinity"])',
          ACCEPTED_PARAMETER,
          "def test_handler_body_with_non_json_constant_returns_rejected(case, constant):",
          ...(rootItem(spec) === undefined
            ? ['    base = json.loads(case["request"]["body"] or "{}")', '    body = json.dumps({**base, "apitool_extra": "marker"}).replace(\'"marker"\', constant)']
            : ["    body = constant"]),
          ...flavor.withText("body"),
          ...rejected,
          "",
          "",
          // The schema of a body that is no object rejects such a number as well, so the response alone cannot show that the reading refuses it.
          ...(rootItem(spec) === undefined
            ? []
            : ['@pytest.mark.parametrize("constant", ["NaN", "Infinity", "-Infinity"])', "def test_read_non_json_constant_returns_not_json(constant):", "    assert _read(constant) is _NOT_JSON", "", ""]),
          ACCEPTED_PARAMETER,
          "def test_handler_deeply_nested_body_returns_rejected(case):",
          '    body = "[" * 100000 + "]" * 100000',
          ...flavor.withText("body"),
          ...rejected,
        ]),
  ];
}

/** The test that a model property holding None is left out of the response body. */
function noneTest(spec: Spec, flavor: Flavor): string[] {
  const replies = hasReplies(spec);
  // Where the callbacks return a reply, `accepted` answers with the first response of a fixed status that has a body.
  const choices = [{ name: "accepted", def: spec.output.accepted as ResponseDef, status: 0 as number | "default" }, { name: "rejected", def: spec.output.rejected, status: 0 }, ...spec.output.others.map((other) => ({ name: other.name, def: other as ResponseDef, status: other.status }))];
  const target = choices.slice(0, replies ? choices.length : 1).find(({ def, status }) => def.schema !== undefined && bodyForm(def) === "json" && status !== "default");
  if (!target) return [];
  return [
    "",
    "",
    "class _Sample(BaseModel):",
    "    kept: int",
    "    omitted: int | None = None",
    "",
    "",
    ACCEPTED_PARAMETER,
    "def test_handler_model_with_none_property_omits_property(case):",
    `    request = ${flavor.build}`,
    `    callbacks = {**_callbacks([], False), "accepted": lambda value, request${flavor.context ? ", context" : ""}: ${replies ? `replace(_reply(${quote(target.name)}), body=_Sample(kept=1))` : "_Sample(kept=1)"}}`,
    `    response = ${flavor.sendWith("callbacks")}`,
    `    assert json.loads(${flavor.body}) == {"kept": 1}`,
  ];
}

/** The line of the test builders that maps each name of the query of a case, which holds a text or a list of texts, to its list of texts. */
const QUERY_LISTS = '    query = {name: [value] if isinstance(value, str) else value for name, value in request["query"].items()}';

function lambdaFlavor(spec: Spec): Flavor {
  const styles = hasStyles(spec);
  // Payload format 2.0 gives the parts of the `Cookie` header as the list `cookies`.
  const COOKIES = spec.locations.includes("cookie") ? ["        if cookie is not None:", '            event["cookies"] = cookie.split(";")'] : [];
  return {
    platform: "aws-lambda",
    imports: ["import base64", "import json", ...(styles ? ["import urllib.parse"] : []), "from pathlib import Path", "", "import pytest", "from pydantic import BaseModel"],
    versions: true,
    context: true,
    builders: [
      'VERSIONS = ["1.0", "2.0"]',
      "",
      "",
      "def _versioned(cases):",
      "    # The payload formats differ in the path, the query, the headers and a missing body. The first accepted and the",
      "    # first rejected case show the rest in both formats.",
      '    firsts = [next((case for case in cases if case["response"] == name), None) for name in ("accepted", "rejected")]',
      "",
      "    def differs(case):",
      '        request = case["request"]',
      '        return bool(request["path"] or request["query"] or request["header"]) or request["body"] is None or any(case is first for first in firsts)',
      "",
      '    return [(case, "2.0") for case in cases] + [(case, "1.0") for case in cases if differs(case)]',
      "",
      "",
      "def _event(case, version):",
      '    request = case["request"]',
      '    body = request["body"]',
      '    if case.get("base64"):',
      '        body = base64.b64encode(body.encode("utf-8")).decode("ascii")',
      '    headers = request["header"]',
      '    if version == "2.0":',
      "        headers = {name.lower(): text for name, text in headers.items()}",
      ...(spec.locations.includes("cookie") ? ['        cookie = headers.pop("cookie", None)'] : []),
      ...(styles
        ? [
            QUERY_LISTS,
            '    fields = {"pathParameters": dict(request["path"]), "headers": dict(headers)}',
            '    if version == "1.0":',
            "        # A REST API gives the last text of a repeated name, beside the list of every text of each name.",
            '        fields["queryStringParameters"] = {name: texts[-1] for name, texts in query.items()}',
            '        fields["multiValueQueryStringParameters"] = query',
            "        event = {key: value or None for key, value in fields.items()}",
            '        event["body"] = body',
            "    else:",
            "        # An HTTP API joins the texts of a repeated name with commas and keeps the query text.",
            '        fields["queryStringParameters"] = {name: ",".join(texts) for name, texts in query.items()}',
            "        event = {key: value for key, value in fields.items() if value}",
            '        event["rawQueryString"] = urllib.parse.urlencode([(name, text) for name, texts in query.items() for text in texts])',
            ...COOKIES,
            "        if body is not None:",
            '            event["body"] = body',
          ]
        : [
            '    fields = {"pathParameters": dict(request["path"]), "queryStringParameters": dict(request["query"]), "headers": dict(headers)}',
            '    if version == "1.0":',
            "        event = {key: value or None for key, value in fields.items()}",
            '        event["body"] = body',
            "    else:",
            "        event = {key: value for key, value in fields.items() if value}",
            ...COOKIES,
            "        if body is not None:",
            '            event["body"] = body',
          ]),
      hasByteBody(spec) ? '    event["isBase64Encoded"] = bool(case.get("base64") or request.get("bytes"))' : '    event["isBase64Encoded"] = bool(case.get("base64"))',
      "    return event",
      "",
      "",
      `def _invoke(case, version, as_model${invokeParameters(spec)}):`,
      "    calls = []",
      "    event, context = _event(case, version), object()",
      `    response = handler(**_callbacks(calls, ${invokeArguments(spec)}))(event, context)`,
      "    return response, calls, event, context",
    ],
    withText: (body) => ['    request = _event(case, "2.0")', `    request.update(body=${body})`],
    undecodable: [
      ['"*"', "asterisk"],
      // Bytes that are no UTF-8 text are a valid body of bytes.
      ...(hasByteBody(spec) ? [] : [['"/w=="', "byte_ff"] as [string, string]]),
      ['"AAA"', "length_3"],
      ['"AA=A"', "padding_inside"],
      ['"A"', "length_1"],
    ],
    withUndecodable: (body) => ['    request = _event(case, "2.0")', `    request.update(body=${body}, isBase64Encoded=True)`],
    build: '_event(case, "2.0")',
    sendWith: (callbacks) => `handler(**${callbacks})(request, object())`,
    send: "handler(**_callbacks(calls, False))(request, object())",
    status: 'response["statusCode"]',
    contentType: 'response["headers"] == {"content-type": "application/json"}',
    headers: 'response["headers"]',
    body: 'response["body"]',
    textBody: 'response["body"]',
    bytesBody: 'base64.b64decode(response["body"])',
    bytesChecks: ['    assert response["isBase64Encoded"] is True'],
    extra: (spec) => [
      ...(spec.locations.includes("body")
        ? [
            "",
            "",
            '@pytest.mark.parametrize("prefix, suffix", [("*", ""), ("", "\\n"), ("", " ")], ids=["asterisk_before", "newline_after", "space_after"])',
            ACCEPTED_PARAMETER,
            "def test_handler_base64_body_with_foreign_character_returns_rejected(case, prefix, suffix):",
            ...(hasByteBody(spec)
              ? [
                  '    request = _event(case, "2.0")',
                  '    text = request["body"] if request["isBase64Encoded"] else base64.b64encode(request["body"].encode("utf-8")).decode("ascii")',
                ]
              : ['    text = base64.b64encode((case["request"]["body"] or "{}").encode("utf-8")).decode("ascii")', '    request = _event(case, "2.0")']),
            "    request.update(body=prefix + text + suffix, isBase64Encoded=True)",
            "    calls = []",
            "    response = handler(**_callbacks(calls, False))(request, object())",
            '    assert response["statusCode"] == REJECTED_STATUS',
            '    assert [call[0] for call in calls] == ["rejected"]',
            // An event that marks Base64 and holds no body: the handler reads the missing body as the empty text.
            ...(spec.requestContentType === undefined && (rootItem(spec) !== undefined || spec.items.some((item) => item.location === "body" && item.required))
              ? [
                  "",
                  "",
                  ACCEPTED_PARAMETER,
                  "def test_handler_base64_event_without_body_returns_rejected(case):",
                  '    request = _event(case, "2.0")',
                  "    request.update(body=None, isBase64Encoded=True)",
                  "    calls = []",
                  "    response = handler(**_callbacks(calls, False))(request, object())",
                  '    assert response["statusCode"] == REJECTED_STATUS',
                  '    assert [call[0] for call in calls] == ["rejected"]',
                ]
              : []),
            ...(hasFormBody(spec)
              ? [
                  "",
                  "",
                  ACCEPTED_PARAMETER,
                  "def test_handler_base64_body_with_invalid_utf8_in_field_returns_rejected(case):",
                  '    body = (case["request"]["body"] or "").encode("utf-8") + b"&apitool_extra=\\xff"',
                  '    request = _event(case, "2.0")',
                  '    request.update(body=base64.b64encode(body).decode("ascii"), isBase64Encoded=True)',
                  "    calls = []",
                  "    response = handler(**_callbacks(calls, False))(request, object())",
                  '    assert response["statusCode"] == REJECTED_STATUS',
                  '    assert [call[0] for call in calls] == ["rejected"]',
                ]
              : []),
          ]
        : []),
      ...(spec.locations.includes("header")
        ? [
            "",
            "",
            "HEADER_CASES = [case for case in ACCEPTED_CASES if any(name.upper() != name.lower() for name in case[\"request\"][\"header\"])]",
            "",
            "",
            '@pytest.mark.parametrize("case", HEADER_CASES[:1], ids=[case["id"] for case in HEADER_CASES[:1]])',
            "def test_handler_duplicate_header_reads_first_header(case):",
            '    request = _event(case, "1.0")',
            '    name = next(name for name in request["headers"] if name.upper() != name.lower())',
            '    request["headers"][name.swapcase()] = "apitool-duplicate"',
            "    calls = []",
            "    handler(**_callbacks(calls, False))(request, object())",
            '    assert [call[0] for call in calls] == ["accepted"]',
            '    assert calls[0][1] == Input.model_validate(case["input"])',
          ]
        : []),
    ],
  };
}

/** The lines of `_body_of`, which returns the body of the request of a case as bytes, or None for no body. */
const BODY_OF = (spec: Spec): string[] => [
  "def _body_of(case):",
  ...(hasByteBody(spec)
    ? ['    request = case["request"]', '    text = request["body"]', '    return None if text is None else base64.b64decode(text) if request.get("bytes") else text.encode("utf-8")']
    : ['    text = case["request"]["body"]', '    return None if text is None else text.encode("utf-8")']),
];

/** The test of a JSON or form body that holds bytes that are no UTF-8 inside a string or a field; `send` is the Python expression that sends `request`. */
function invalidUtf8Test(spec: Spec, send: string): string[] {
  if (!spec.locations.includes("body") || rootItem(spec) !== undefined || hasByteBody(spec)) return [];
  return [
    "",
    "",
    ACCEPTED_PARAMETER,
    ...(hasFormBody(spec)
      ? ["def test_handler_body_with_invalid_utf8_in_field_returns_rejected(case):", '    body = (case["request"]["body"] or "").encode("utf-8") + b"&apitool_extra=\\xff"']
      : [
          "def test_handler_body_with_invalid_utf8_in_string_returns_rejected(case):",
          '    base = json.loads(case["request"]["body"] or "{}")',
          '    body = json.dumps({**base, "apitool_extra": "marker"}).encode("utf-8").replace(b"marker", b"\\xff")',
        ]),
    "    request = _request(case, body)",
    "    calls = []",
    `    response = ${send}`,
    "    assert response.status_code == REJECTED_STATUS",
    '    assert [call[0] for call in calls] == ["rejected"]',
  ];
}

/** The path template of the spec with its first literal character other than "/" changed, or undefined for a template without one. */
function changedTemplate(spec: Spec): string | undefined {
  const literal = spec.path.replace(PATH_PARAMETER, (parameter) => "{".repeat(parameter.length));
  const at = literal.search(/[^/{]/);
  if (at < 0) return undefined;
  return `${spec.path.slice(0, at)}${spec.path[at] === "a" ? "b" : "a"}${spec.path.slice(at + 1)}`;
}

/** The tests of the path of a request: paths that the template does not match and path texts that fail to decode. */
function pathTests(spec: Spec, send: string): string[] {
  if (!spec.locations.includes("path")) return [];
  const changed = changedTemplate(spec) !== undefined;
  const rejected = ["    calls = []", `    response = ${send}`, '    assert _input(request)["path"] == {}', "    assert response.status_code == REJECTED_STATUS", '    assert [call[0] for call in calls] == ["rejected"]'];
  return [
    "",
    "",
    `@pytest.mark.parametrize("template", [TEMPLATE + "/apitool"${changed ? ", CHANGED_TEMPLATE" : ""}], ids=["extra_segment"${changed ? ', "changed_literal"' : ""}])`,
    ACCEPTED_PARAMETER,
    "def test_handler_path_outside_template_returns_rejected(case, template):",
    '    request = _request(case, _body_of(case), _path(_encoded(case["request"]["path"]), template))',
    ...rejected,
    "",
    "",
    '@pytest.mark.parametrize("text", ["%ZZ", "%FF"], ids=["malformed_escape", "byte_ff"])',
    ACCEPTED_PARAMETER,
    "def test_handler_path_item_undecodable_returns_rejected(case, text):",
    '    request = _request(case, _body_of(case), _path({name: text for name in case["request"]["path"]}))',
    ...rejected,
  ];
}

function googleFlavor(spec: Spec): Flavor {
  const path = spec.locations.includes("path");
  const query = spec.locations.includes("query");
  const changed = changedTemplate(spec);
  const send = "handler(**_callbacks(calls, False))(request)";
  return {
    platform: "google-cloud-functions",
    imports: [
      ...(hasBinaryResponse(spec) || hasByteBody(spec) ? ["import base64"] : []),
      "import json",
      ...(path ? ["import re"] : []),
      ...(path || query ? ["import urllib.parse"] : []),
      "from pathlib import Path",
      "",
      "import flask",
      "import pytest",
      "from pydantic import BaseModel",
      "from werkzeug.test import EnvironBuilder",
    ],
    versions: false,
    context: false,
    builders: [
      `METHOD = ${quote(spec.method)}`,
      ...(path ? [`TEMPLATE = ${quote(spec.path)}`, ...(changed === undefined ? [] : [`CHANGED_TEMPLATE = ${quote(changed)}`])] : [`PATH = ${quote(spec.path)}`]),
      "",
      "",
      ...(path
        ? [
            "def _path(texts, template=TEMPLATE):",
            "    # A missing path item takes a slash, which keeps the path from matching the template.",
            '    return re.sub(r"\\{([^{}]*)\\}", lambda match: texts.get(match[1], "/"), template)',
            "",
            "",
            "def _encoded(texts):",
            '    return {name: urllib.parse.quote(text, safe="") for name, text in texts.items()}',
            "",
            "",
          ]
        : []),
      `def _request(case, body${path ? ", path=None" : ""}):`,
      '    request = case["request"]',
      ...(hasStyles(spec)
        ? [QUERY_LISTS, "    query_string = urllib.parse.urlencode([(name, text) for name, texts in query.items() for text in texts])"]
        : query
          ? ['    query_string = urllib.parse.urlencode(request["query"])']
          : []),
      ...(path ? ['    raw = _path(_encoded(request["path"])) if path is None else path'] : []),
      "    environ = EnvironBuilder(",
      "        method=METHOD,",
      path ? "        path=raw," : "        path=PATH,",
      ...(query ? ["        query_string=query_string,"] : []),
      '        headers=request["header"],',
      "        data=body,",
      "    ).get_environ()",
      ...(path ? ['    # Gunicorn and the Werkzeug development server set RAW_URI to the target as received, with the query after "?".', `    environ["RAW_URI"] = f"{raw}?${query ? "{query_string}" : ""}"`] : []),
      "    return flask.Request(environ)",
      "",
      "",
      ...BODY_OF(spec),
      "",
      "",
      "def _headers(response):",
      "    # Werkzeug adds Content-Length to a response.",
      '    return {name: value for name, value in response.headers.items() if name != "Content-Length"}',
      "",
      "",
      `def _invoke(case, as_model${invokeParameters(spec)}):`,
      "    calls = []",
      "    request = _request(case, _body_of(case))",
      `    response = handler(**_callbacks(calls, ${invokeArguments(spec)}))(request)`,
      "    return response, calls, request",
    ],
    withText: (body) => [`    request = _request(case, ${body}.encode("utf-8"))`],
    undecodable: hasByteBody(spec)
      ? []
      : [
          ['b"\\xff"', "byte_ff"],
          ['b"\\xc3("', "bad_continuation"],
        ],
    withUndecodable: (body) => [`    request = _request(case, ${body})`],
    build: "_request(case, _body_of(case))",
    sendWith: (callbacks) => `handler(**${callbacks})(request)`,
    send,
    status: "response.status_code",
    contentType: '_headers(response) == {"content-type": "application/json"}',
    headers: "_headers(response)",
    body: "response.get_data()",
    textBody: 'response.get_data().decode("utf-8")',
    bytesBody: "response.get_data()",
    bytesChecks: [],
    extra: (spec) => [...invalidUtf8Test(spec, send), ...pathTests(spec, send)],
  };
}

function azureFlavor(spec: Spec): Flavor {
  return {
    platform: "azure-functions",
    imports: [...(hasBinaryResponse(spec) || hasByteBody(spec) ? ["import base64"] : []), "import json", ...(hasStyles(spec) ? ["import urllib.parse"] : []), "from pathlib import Path", "", "import azure.functions as func", "import pytest", "from pydantic import BaseModel"],
    versions: false,
    context: true,
    builders: [
      `METHOD = ${quote(spec.method)}`,
      `ROUTE = ${quote(routeOf(spec))}`,
      `FUNCTION_NAME = ${quote(snakeName(spec.endpoint))}`,
      "",
      "",
      "def _request(case, body):",
      '    request = case["request"]',
      ...(hasStyles(spec)
        ? [
            QUERY_LISTS,
            "    pairs = [(name, text) for name, texts in query.items() for text in texts]",
            "    return func.HttpRequest(",
            "        method=METHOD,",
            '        url=f"http://localhost/api/{ROUTE}?{urllib.parse.urlencode(pairs)}",',
            '        headers=request["header"],',
            "        params={name: texts[-1] for name, texts in query.items()},",
          ]
        : [
            "    return func.HttpRequest(",
            "        method=METHOD,",
            '        url=f"http://localhost/api/{ROUTE}",',
            '        headers=request["header"],',
            '        params=request["query"],',
          ]),
      '        route_params=request["path"],',
      "        body=body,",
      "    )",
      "",
      "",
      ...BODY_OF(spec),
      "",
      "",
      `def _invoke(case, as_model${invokeParameters(spec)}):`,
      "    calls = []",
      "    request, context = _request(case, _body_of(case)), object()",
      `    response = handle(request, context, **_callbacks(calls, ${invokeArguments(spec)}))`,
      "    return response, calls, request, context",
    ],
    withText: (body) => [`    request = _request(case, ${body}.encode("utf-8"))`],
    undecodable: hasByteBody(spec)
      ? []
      : [
          ['b"\\xff"', "byte_ff"],
          ['b"\\xc3("', "bad_continuation"],
        ],
    withUndecodable: (body) => [`    request = _request(case, ${body})`],
    build: "_request(case, _body_of(case))",
    sendWith: (callbacks) => `handle(request, object(), **${callbacks})`,
    send: "handle(request, object(), **_callbacks(calls, False))",
    status: "response.status_code",
    contentType: 'response.mimetype == "application/json" and dict(response.headers) == {"content-type": "application/json"}',
    headers: "dict(response.headers)",
    body: "response.get_body()",
    textBody: 'response.get_body().decode("utf-8")',
    bytesBody: "response.get_body()",
    bytesChecks: [],
    extra: (spec) => [
      ...invalidUtf8Test(spec, "handle(request, object(), **_callbacks(calls, False))"),
      "",
      "",
      `def _registered(calls${registered(spec).map(({ name, fallback }) => `, ${name}=${fallback}`).join("")}):`,
      "    # The app has a distinctive default authorization level.",
      "    app = func.FunctionApp(http_auth_level=func.AuthLevel.ADMIN)",
      `    app.register_functions(blueprint(**_callbacks(calls, False${registered(spec).map(({ name }) => `, ${name}`).join("")})))`,
      "    return app.get_functions()",
      "",
      "",
      "def test_blueprint_registers_one_function_named_after_the_endpoint():",
      "    assert [function.get_function_name() for function in _registered([])] == [FUNCTION_NAME]",
      "",
      "",
      "def test_blueprint_function_route_returns_path_without_leading_slash():",
      "    assert _registered([])[0].get_trigger().route == ROUTE",
      "",
      "",
      "def test_blueprint_function_methods_returns_spec_method():",
      "    assert [method.value for method in _registered([])[0].get_trigger().methods] == [METHOD]",
      "",
      "",
      "def test_blueprint_function_auth_level_returns_app_default():",
      "    assert _registered([])[0].get_trigger().auth_level == func.AuthLevel.ADMIN",
      "",
      "",
      firstOfEachParameter("CASES"),
      "def test_blueprint_function_request_case_returns_case_status(case):",
      "    calls = []",
      `    function = _registered(calls${registered(spec).map(({ argument }) => `, ${argument}`).join("")})[0].get_user_function()`,
      '    assert function(_request(case, _body_of(case)), object()).status_code == case["status"]',
      '    assert [call[0] for call in calls] == [case["response"]]',
    ],
  };
}

function testModule(spec: Spec, flavor: Flavor, requests: string): string[] {
  const module = `${snakeName(spec.endpoint)}_${SUFFIX[flavor.platform]}`;
  const file = fromText(requests) as unknown as CaseFile;
  const models = modelEntriesOf(spec, file);
  const kinds = new Set(models.map(([target]) => targetParts(target).kind));
  const imported = [...(kinds.has("accepted") ? ["Accepted"] : []), "Input", ...(kinds.has("rejected") ? ["Rejected"] : []), ...(kinds.has("rule") ? ["RULE_RESPONSES"] : []), ...(kinds.has("other") ? ["OTHER_RESPONSES"] : [])];
  const entry = [flavor.platform === "azure-functions" ? "blueprint, handle" : "handler", ...(hasReplies(spec) ? [...new Set(replyClasses(spec).map(({ cls }) => cls))].sort() : [])].join(", ");
  const reads = hasJsonBody(spec) && rootItem(spec) !== undefined;
  const internals = [...(reads ? ["_NOT_JSON"] : []), ...(flavor.platform === "google-cloud-functions" && spec.locations.includes("path") ? ["_input"] : []), ...(reads ? ["_read"] : [])];
  const none = noneTest(spec, flavor);
  const handBuilt = handBuiltTests(spec, flavor);
  const imports = flavor.imports.filter((line) => none.length > 0 || line !== "from pydantic import BaseModel");
  if (none.length > 0 && hasReplies(spec)) imports.splice(imports.indexOf("from pathlib import Path"), 0, "from dataclasses import replace");
  return [
    header(spec),
    "",
    ...imports,
    "",
    `from ${module} import ${[...internals, entry].join(", ")}`,
    `from ${snakeName(spec.endpoint)}_validator import ${imported.join(", ")}`,
    "",
    ...sharedTestLines(spec, models, flavor.context),
    "",
    "",
    ...flavor.builders,
    "",
    "",
    ...caseTests(spec, flavor, models.length > 0),
    ...replyTests(spec, flavor, file),
    ...(handBuilt.length > 0 ? ["", "", ...handBuilt] : []),
    ...none,
    ...flavor.extra(spec),
  ];
}

/** The Python expression of the body that the callback of the response `name` returns, where it is no model. */
const sampleOf = (spec: Spec): string => (hasBinaryResponse(spec) ? "_body(name)" : "RESPONSES[name]");

/** The lines of `_reply`: the reply of one response with the sample body and the sample header values of the request case file. */
function replyFunction(spec: Spec): string[] {
  const features = featuresOf(spec);
  const body = sampleOf(spec);
  const given = defaultResponse(spec);
  return [
    `def _reply(name, as_model=False${features.given ? ", status=0" : ""}${features.headers ? ", leave=None" : ""}):`,
    "    fields = {}",
    ...(given ? [`    if name == ${quote(given.name)}:`, '        fields["status"] = status'] : []),
    "    if name in RESPONSES:",
    `        fields["body"] = MODELS[name].model_validate(RESPONSES[name]) if as_model and name in MODELS else ${body}`,
    ...(features.headers
      ? [
          "    if name in HEADERS:",
          "        headers = dict(HEADERS[name])",
          "        if leave is not None and leave[0] in headers:",
          '            if leave[1] == "missing":',
          "                del headers[leave[0]]",
          "            else:",
          "                headers[leave[0]] = None",
          '        fields["headers"] = headers or None',
        ]
      : []),
    "    return REPLIES[name](**fields)",
  ];
}

/** The lines the test files share: the request case file, the models and the callbacks that record their calls; with `context`, the callbacks take the context after the request. */
function sharedTestLines(spec: Spec, models: Array<[string, string]>, context: boolean): string[] {
  const passed = context ? "request, context" : "request";
  const rules = responseRules(spec).length > 0;
  const replies = hasReplies(spec);
  const features = featuresOf(spec);
  const sent = sentOf(spec);
  const callbackArgs = replies ? ["as_model", ...callbackFields(spec).flatMap(({ name }) => (name === "select" ? [] : [name]))] : [];
  const forms = bodyForms(spec);
  const body = sampleOf(spec);
  const targetsOf = (form: Form): string[] => responsesOf(spec).flatMap(({ target, def }) => (def.schema && bodyForm(def) === form ? [quote(target)] : []));
  const types = responsesOf(spec).flatMap(({ target, def }) => (def.schema ? [`${quote(target)}: ${quote(headerTypeOf(def))}`] : []));
  return [
    `REQUESTS = json.loads((Path(__file__).parent / ${quote(`${spec.endpoint}.requests.json`)}).read_text(encoding="utf-8"))`,
    'RESPONSES = REQUESTS["responses"]',
    ...(features.headers ? ['HEADERS = REQUESTS["headers"]'] : []),
    'CASES = REQUESTS["cases"]',
    'ACCEPTED_CASES = [case for case in CASES if case["response"] == "accepted"]',
    ...(forms.includes("text") ? [`TEXTS = [${targetsOf("text").join(", ")}]`, `TEXT_CASES = [case for case in CASES if ${sent} in TEXTS]`] : []),
    ...(forms.includes("binary")
      ? [
          "# The request case file holds the bodies of these responses as Base64 text.",
          `BINARIES = [${targetsOf("binary").join(", ")}]`,
          `BINARY_CASES = [case for case in CASES if ${sent} in BINARIES]`,
        ]
      : []),
    ...(hasMedia(spec) && forms.includes("json")
      ? [`JSON_CASES = [case for case in CASES if ${sent} in RESPONSES and ${sent} not in ${[...(forms.includes("text") ? ["TEXTS"] : []), ...(forms.includes("binary") ? ["BINARIES"] : [])].join(" + ")}]`]
      : []),
    ...(features.bodiless
      ? [...(hasMedia(spec) ? [] : [`BODY_CASES = [case for case in CASES if ${sent} in RESPONSES]`]), `BODILESS_CASES = [case for case in CASES if ${sent} not in RESPONSES]`]
      : []),
    `REJECTED_STATUS = ${spec.output.rejected.status}`,
    "",
    `MODELS = {${models.map(([target, model]) => `${quote(target)}: ${model}`).join(", ")}}`,
    ...(replies ? [`REPLIES = {${replyClasses(spec).map(({ target, cls }) => `${quote(target)}: ${cls}`).join(", ")}}`] : []),
    ...(writes(spec)
      ? [
          `CONTENT_TYPES = {${types.join(", ")}}`,
          "",
          "",
          "def _expected_headers(name):",
          ...(features.headers
            ? [
                '    headers = {"content-type": CONTENT_TYPES[name]} if name in CONTENT_TYPES else {}',
                "    headers.update({key: value if isinstance(value, str) else json.dumps(value) for key, value in HEADERS.get(name, {}).items()})",
                "    return headers",
              ]
            : ['    return {"content-type": CONTENT_TYPES[name]} if name in CONTENT_TYPES else {}']),
        ]
      : []),
    ...(forms.includes("binary")
      ? ["", "", "def _body(name):", "    return base64.b64decode(RESPONSES[name]) if name in BINARIES else RESPONSES[name]"]
      : []),
    ...(replies ? ["", "", ...replyFunction(spec)] : []),
    "",
    "",
    replies ? `def _callbacks(calls, as_model, ${callbackFields(spec).map(({ name, fallback }) => `${name}=${fallback}`).join(", ")}):` : "def _callbacks(calls, as_model):",
    ...(replies ? [] : ["    def sample(name):", "        if as_model and name in MODELS:", "            return MODELS[name].model_validate(RESPONSES[name])", `        return ${body}`, ""]),
    `    def accepted(value, ${passed}):`,
    `        calls.append(("accepted", value, ${passed}))`,
    replies ? `        return _reply(select, ${callbackArgs.join(", ")})` : '        return sample("accepted")',
    "",
    `    def rejected(${passed}):`,
    `        calls.append(("rejected", ${passed}))`,
    replies ? `        return _reply("rejected", ${callbackArgs.join(", ")})` : '        return sample("rejected")',
    "",
    ...(rules
      ? [
          "    def rule(name):",
          `        def respond(${passed}):`,
          `            calls.append((name, ${passed}))`,
          replies ? `            return _reply(name, ${callbackArgs.join(", ")})` : "            return sample(name)",
          "",
          "        return respond",
          "",
          `    rules = {name.removeprefix("rule:"): rule(name) for name in ${replies ? "REPLIES" : "RESPONSES"} if name.startswith("rule:")}`,
          '    return {"accepted": accepted, "rejected": rejected, "rules": rules}',
        ]
      : ['    return {"accepted": accepted, "rejected": rejected}']),
    "",
    "",
    `def _check_call(calls, case, ${passed}):`,
    '    assert [call[0] for call in calls] == [case["response"]]',
    '    if case["response"] == "accepted":',
    '        assert calls[0][1] == Input.model_validate(case["input"])',
    ...(context ? ["    assert calls[0][-2] is request", "    assert calls[0][-1] is context"] : ["    assert calls[0][-1] is request"]),
  ];
}

/** The handler of `platform` for the validator of `spec`. */
export function handlerFiles(spec: Spec, platform: Platform): GeneratedFile[] {
  const lines = platform === "aws-lambda" ? lambdaModule(spec) : platform === "azure-functions" ? azureModule(spec) : googleModule(spec);
  return [new CodeWriter().block(lines).file(`${snakeName(spec.endpoint)}_${SUFFIX[platform]}.py`)];
}

/** The words of a docstring that name the status `status` of a response. */
const statusWords = (status: number | "default"): string => (status === "default" ? "the status that it gives" : `status ${status}`);

/** The starter file of `platform`: the entry point of the platform, with a callback for each response that raises NotImplementedError. */
/** The Python keywords that an endpoint identifier can spell. */
const KEYWORDS = "and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield".split(" ");

export function starterFiles(spec: Spec, platform: Platform): GeneratedFile[] {
  const snake = snakeName(spec.endpoint);
  const module = `${snake}_${SUFFIX[platform]}`;
  const replies = hasReplies(spec);
  const models = responseModelNames(spec);
  const names = new Names();
  // An endpoint identifier may be a keyword or a name that the file imports, which no function can take.
  for (const name of [...KEYWORDS, module, `${snake}_validator`, "flask", "func", "functions_framework", "Any", "Input"]) names.take(name);
  // The platform loads `handler` from an AWS Lambda module and the function named after the endpoint from a Functions Framework module.
  const entry = names.take(platform === "aws-lambda" ? "handler" : platform === "azure-functions" ? "blueprint" : snake);
  const handle = names.take("handle");
  const parameters = platform === "aws-lambda" ? "request: dict[str, Any], context: Any" : platform === "azure-functions" ? "request: func.HttpRequest, context: func.Context" : "request: flask.Request";
  const accepted = names.take("accepted");
  const rejected = names.take("rejected");
  const rules = responseRules(spec).map((rule) => ({ rule, name: names.take(`rule_${rule.id.replace(/[^A-Za-z0-9]+/g, "_")}`) }));
  const classes = replyClasses(spec);
  const replyOf = (target: string): string => (classes.find((reply) => reply.target === target) as Reply).cls;
  const outputs = classes.filter((reply) => !reply.target.startsWith("rule:"));
  const callback = (name: string, signature: string, returned: string, doc: string, todo: boolean): string[] => [
    "",
    "",
    `def ${name}(${signature}) -> ${returned}:`,
    `    """${doc}"""`,
    ...(todo ? ["    # TODO: write the processing of the endpoint here."] : []),
    `    raise NotImplementedError(${quote(name)})`,
  ];
  const what = replies ? "reply" : "body";
  const callbacks = [
    ...callback(
      accepted,
      `input: Input, ${parameters}`,
      replies ? outputs.map(({ target }) => replyOf(target)).join(" | ") : "Accepted",
      replies && outputs.length > 1
        ? `Return the reply for an input that the validator accepted: an AcceptedReply for ${statusWords(spec.output.accepted.status)}, or the reply of another response.`
        : `Return the ${what} of ${statusWords(spec.output.accepted.status)} for an input that the validator accepted.`,
      true,
    ),
    ...callback(rejected, parameters, replies ? replyOf("rejected") : "Rejected", `Return the ${what} of ${statusWords(spec.output.rejected.status)} for an input that the validator rejected.`, false),
    ...rules.flatMap(({ rule, name }) =>
      callback(
        name,
        parameters,
        replies ? replyOf(`rule:${rule.id}`) : (models.get(`rule:${rule.id}`) as string),
        `Return the ${what} of ${statusWords((rule.response as OutputDef).status)} for an input that breaks the rule ${quote(rule.id)}.`,
        false,
      ),
    ),
  ];
  const arguments_ = [
    `    accepted=${accepted},`,
    `    rejected=${rejected},`,
    ...(rules.length > 0 ? ["    rules={", ...rules.map(({ rule, name }) => `        ${quote(rule.id)}: ${name},`), "    },"] : []),
  ];
  const wire = (target: string, call: string): string[] => ["", "", `${target} = ${module}.${call}(`, ...arguments_, ")"];
  const validator = replies ? ["Input"] : ["Accepted", "Input", "Rejected", ...rules.map(({ rule }) => models.get(`rule:${rule.id}`) as string)].sort();
  const lines = [
    `# Written once by apitool for ${spec.endpoint}. This file is yours to edit: apitool leaves an existing file as it is.`,
    ...(platform === "aws-lambda" ? ["from typing import Any", ""] : []),
    ...(platform === "azure-functions" ? ["import azure.functions as func", ""] : []),
    ...(platform === "google-cloud-functions" ? ["import flask", "import functions_framework", ""] : []),
    `import ${module}`,
    ...(replies ? [`from ${module} import ${[...new Set(classes.map(({ cls }) => cls))].sort().join(", ")}`] : []),
    `from ${snake}_validator import ${validator.join(", ")}`,
    ...callbacks,
    ...(platform === "aws-lambda"
      ? wire(entry, "handler")
      : platform === "azure-functions"
        ? wire(entry, "blueprint")
        : [...wire(handle, "handler"), "", "", "@functions_framework.http", `def ${entry}(request: flask.Request) -> flask.Response:`, `    return ${handle}(request)`]),
  ];
  return [new CodeWriter().block(lines).file(`${module}_handler.py`)];
}

/** The tests of the handler of `platform`, and the request case file that `requests` holds. */
export function handlerTestFiles(spec: Spec, platform: Platform, requests: string): GeneratedFile[] {
  const flavor = platform === "aws-lambda" ? lambdaFlavor(spec) : platform === "azure-functions" ? azureFlavor(spec) : googleFlavor(spec);
  const test = new CodeWriter().block(testModule(spec, flavor, requests)).file(`test_${snakeName(spec.endpoint)}_${SUFFIX[platform]}.py`);
  return [test, { path: `${spec.endpoint}.requests.json`, content: requests }];
}
