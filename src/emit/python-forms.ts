import { shapedDefinitions } from "../core/depth.js";
import { hasFormBody, type Item, type Location, type Schema, type Spec } from "../core/schema.js";
import { stylesOf } from "./code.js";
import { quote } from "./python.js";

export const QUERY_PAIRS = [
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

/** The blocks that decode the fields of a query item with a style or of a form body: the decoder, the shapes, the roots and the form reader. */
export function decodingBlocks(spec: Spec): string[][] {
  const { fields, form } = stylesOf(spec);
  if (!fields) return [];
  const shapes = definitionShapes(spec);
  return [FIELDS, ...(shapes.length > 0 ? [shapes] : []), roots(spec), ...(form ? [FORM] : [])];
}
