import { type Item, type Schema, type Spec, styleElement } from "../core/schema.js";
import { stylesOf } from "./code.js";
import { isLiteral, itemsOf } from "./java-handler.js";
import { quote } from "./java.js";

export const PARSE = [
  "    /** Reads {@code text} as JSON; returns null when it fails to parse as JSON. */",
  "    private static JsonNode parse(String text) {",
  "        try {",
  "            JsonNode node = MAPPER.readTree(text);",
  "            return node.isMissingNode() ? null : node;",
  "        } catch (RuntimeException exception) {",
  "            return null;",
  "        }",
  "    }",
];

export const PUT_TEXT = [
  "    /** Puts the text of an item as it is, unless the request has none. */",
  "    private static void putText(ObjectNode target, String name, String text) {",
  "        if (text != null) {",
  "            target.put(name, text);",
  "        }",
  "    }",
];

export const PUT_JSON = [
  "    /** Puts the text of an item read as JSON, unless the request has none. Text that fails to parse as JSON stays a string. */",
  "    private static void putJson(ObjectNode target, String name, String text) {",
  "        if (text == null) {",
  "            return;",
  "        }",
  "        JsonNode parsed = parse(text);",
  "        if (parsed == null) {",
  "            target.put(name, text);",
  "        } else {",
  "            target.set(name, parsed);",
  "        }",
  "    }",
];

export const SAME_NAME = [
  "    /** Whether two header names are equal without regard to ASCII case. */",
  "    private static boolean sameName(String left, String right) {",
  "        if (left.length() != right.length()) {",
  "            return false;",
  "        }",
  "        for (int i = 0; i < left.length(); i++) {",
  "            if (lower(left.charAt(i)) != lower(right.charAt(i))) {",
  "                return false;",
  "            }",
  "        }",
  "        return true;",
  "    }",
  "",
  "    private static final String UPPER = \"ABCDEFGHIJKLMNOPQRSTUVWXYZ\";",
  "",
  "    /** The ASCII lower-case letter of an ASCII upper-case letter; any other character as it is. */",
  "    private static char lower(char letter) {",
  "        int index = UPPER.indexOf(letter);",
  "        return index < 0 ? letter : (char) ('a' + index);",
  "    }",
];

/**
 * The statements that fill the objects `pathItems`, `queryItems`, `headerItems` and `cookieItems` of the validator input. `pairs` is the expression of the pairs of the query and `cookies` that of the texts of the cookies.
 * `paired` declares the variable `pairs` for every query, where the plain items read the pairs too.
 */
export function itemStatements(spec: Spec, expression: (item: Item) => string, pairs: string, cookies: string, paired = stylesOf(spec).paired): string[] {
  const lines: string[] = [];
  for (const location of spec.locations) {
    if (location === "body") continue;
    lines.push(`        ObjectNode ${location}Items = input.putObject(${quote(location)});`);
    if (location === "query" && paired) lines.push(`        List<Pair> pairs = ${pairs};`);
    if (location === "cookie") lines.push(`        Map<String, String> cookies = ${cookies};`);
    for (const item of itemsOf(spec, location)) {
      if (item.style !== undefined) lines.push(...styledStatements(item, expression(item)));
      else lines.push(`        ${isLiteral(item) ? "putText" : "putJson"}(${location}Items, ${quote(item.name)}, ${expression(item)});`);
    }
  }
  return lines;
}

/** The arguments of `shape` after `json` for a value of `schema`, or `undefined` when no place under it is read as JSON or holds such a place. */
export function shapeParts(schema: Schema): string[] | undefined {
  const items = schema.type === "array" ? shapeOf(schema.items) : undefined;
  const other = schema.type === "object" && typeof schema.additionalProperties === "object" ? shapeOf(schema.additionalProperties) : undefined;
  const properties = schema.type === "object" ? propertyShapes(schema.properties, other !== undefined) : undefined;
  if (items === undefined && properties === undefined && other === undefined) return undefined;
  return [items ?? "null", properties ?? "Map.of()", other ?? "null"];
}

/** The name of the constant that holds the shape of a definition. */
export const shapeName = (definition: string): string => `${definition}Shape`;

/** The Java expression of the shape of a value of `schema` besides its `json` mark, or `undefined` for a string, whose text is read as received. A definition has one shape, which every place that refers to it holds. */
export function shapeOf(schema: Schema): string | undefined {
  if (schema.type === "string") return undefined;
  if (schema.definition !== undefined) return shapeName(schema.definition);
  const parts = shapeParts(schema);
  return parts === undefined ? "AS_JSON" : `shape(true, ${parts.join(", ")})`;
}

/**
 * The Java expression of the map of the shapes of the named schemas whose texts are read as JSON, or `undefined` when
 * there is none. With `all`, a string has an entry too: the other properties of its object are read as JSON.
 */
function propertyShapes(properties: Array<{ name: string; schema: Schema }>, all = false): string | undefined {
  const shapes = properties.flatMap((property) => {
    const shape = shapeOf(property.schema) ?? (all ? "AS_TEXT" : undefined);
    return shape === undefined ? [] : [`Map.entry(${quote(property.name)}, ${shape})`];
  });
  return shapes.length === 0 ? undefined : `Map.ofEntries(${shapes.join(", ")})`;
}

/** The expression of the shape of the body fields. */
export function bodyShape(spec: Spec): string {
  return `shape(false, null, ${propertyShapes(itemsOf(spec, "body")) ?? "Map.of()"}, null)`;
}

/** The statements that put the value of a query item with a style into `queryItems`; `find` is the expression of the one text of the item. */
function styledStatements(item: Item, find: string): string[] {
  const name = quote(item.name);
  const elements = styleElement(item);
  const element = (text: string): string => (elements.type === "string" ? text : `read(${text})`);
  if (item.style === "deepObject") {
    return [
      "        {",
      "            List<Pair> own = new ArrayList<>();",
      "            for (Pair pair : pairs) {",
      `                if (steps(pair.name()).get(0).equals(${name})) {`,
      "                    own.add(pair);",
      "                }",
      "            }",
      "            if (!own.isEmpty()) {",
      `                ObjectNode held = fields(own, shape(false, null, ${propertyShapes([item]) as string}, null));`,
      "                if (held == null) {",
      `                    queryItems.put(${name}, own.get(0).text());`,
      "                } else {",
      `                    queryItems.set(${name}, held.get(${name}));`,
      "                }",
      "            }",
      "        }",
    ];
  }
  if (item.style === "form") {
    return [
      "        {",
      "            ArrayNode elements = MAPPER.createArrayNode();",
      "            for (Pair pair : pairs) {",
      `                if (pair.name().equals(${name})) {`,
      `                    elements.add(${element("pair.text()")});`,
      "                }",
      "            }",
      "            if (!elements.isEmpty()) {",
      `                queryItems.set(${name}, elements);`,
      "            }",
      "        }",
    ];
  }
  return [
    "        {",
    `            String text = ${find};`,
    "            if (text != null) {",
    `                ArrayNode elements = queryItems.putArray(${name});`,
    "                if (!text.isEmpty()) {",
    '                    for (String element : text.split(",", -1)) {',
    `                        elements.add(${element("element")});`,
    "                    }",
    "                }",
    "            }",
    "        }",
  ];
}

export const READ = [
  "    /** Reads {@code text} as JSON; text that fails to parse as JSON stays a string. */",
  "    private static JsonNode read(String text) {",
  "        JsonNode parsed = parse(text);",
  "        return parsed == null ? MAPPER.stringNode(text) : parsed;",
  "    }",
];

/** The reader of the `Cookie` header text, from the parts that the platform gives. */
export const COOKIE_TEXTS = [
  "    /** The text of each cookie in {@code parts} of the {@code Cookie} header. A part without \"=\" holds no cookie, and the last text wins for a name written twice. */",
  "    private static Map<String, String> cookieTexts(List<String> parts) {",
  "        Map<String, String> texts = new HashMap<>();",
  "        for (String part : parts) {",
  '            String pair = part.replaceAll("^[ \\t]+|[ \\t]+$", "");',
  '            String[] cookie = pair.split("=", 2);',
  "            if (cookie.length == 2) {",
  "                texts.put(cookie[0], cookie[1]);",
  "            }",
  "        }",
  "        return texts;",
  "    }",
];

export const COOKIE_PARTS_LAMBDA = [
  "    /** The parts of the cookies: the list {@code cookies} of payload version 2.0, else the {@code Cookie} header of version 1.0 split at \";\". */",
  "    private static List<String> cookieParts(JsonNode event) {",
  '        if (event.has("cookies")) {',
  "            List<String> parts = new ArrayList<>();",
  '            for (JsonNode part : event.get("cookies").values()) {',
  "                parts.add(part.asString());",
  "            }",
  "            return parts;",
  "        }",
  '        return List.of(headerText(event.path("headers"), "Cookie").split(";"));',
  "    }",
];

/** The reader of the {@code Cookie} header where an item of the header is read too: a request without the header has no parts. */
export const COOKIE_PARTS_LAMBDA_ITEMS = COOKIE_PARTS_LAMBDA.flatMap((line) =>
  line.includes('return List.of(headerText(')
    ? ['        String header = headerText(event.path("headers"), "Cookie");', '        return header == null ? List.of() : List.of(header.split(";"));']
    : [line],
);

export const COOKIE_PARTS_AZURE = [
  '    /** The parts of the {@code Cookie} header of the request, split at ";". */',
  "    private static List<String> cookieParts(HttpRequestMessage<Optional<String>> request) {",
  '        return List.of(headerText(request.getHeaders(), "Cookie").split(";"));',
  "    }",
];

export const COOKIE_PARTS_AZURE_ITEMS = COOKIE_PARTS_AZURE.flatMap((line) =>
  line.includes('return List.of(headerText(')
    ? ['        String header = headerText(request.getHeaders(), "Cookie");', '        return header == null ? List.of() : List.of(header.split(";"));']
    : [line],
);

export const PAIR = ["    /** A name and a text of a query or of form text, after decoding. */", "    private record Pair(String name, String text) {}"];

export const QUERY_PAIRS_LAMBDA = [
  "    /** The pairs of the query: from the query text of payload version 2.0, else from the lists of version 1.0. */",
  "    private static List<Pair> queryPairs(JsonNode event) {",
  '        if (event.has("rawQueryString")) {',
  '            return rawPairs(event.get("rawQueryString").asString());',
  "        }",
  "        List<Pair> pairs = new ArrayList<>();",
  '        for (Map.Entry<String, JsonNode> entry : event.path("multiValueQueryStringParameters").properties()) {',
  "            for (JsonNode text : entry.getValue().values()) {",
  "                pairs.add(new Pair(entry.getKey(), text.asString()));",
  "            }",
  "        }",
  "        return pairs;",
  "    }",
];

export const QUERY_PAIRS_AZURE = [
  "    /** The pairs of the query of the request. */",
  "    private static List<Pair> queryPairs(HttpRequestMessage<Optional<String>> request) {",
  "        String raw = request.getUri().getRawQuery();",
  "        return raw == null ? List.of() : rawPairs(raw);",
  "    }",
];

export const RAW_PAIRS = [
  '    /** The pairs of query text: a part splits at its first "=" and each side is decoded as URL text. An empty part is left out. */',
  "    private static List<Pair> rawPairs(String raw) {",
  "        List<Pair> pairs = new ArrayList<>();",
  '        for (String part : raw.split("&")) {',
  "            if (!part.isEmpty()) {",
  '                String[] sides = part.split("=", 2);',
  '                pairs.add(new Pair(urlDecoded(sides[0]), sides.length == 2 ? urlDecoded(sides[1]) : ""));',
  "            }",
  "        }",
  "        return pairs;",
  "    }",
  "",
  "    /** The text decoded as URL text. A percent sign that two hexadecimal digits do not follow stays a percent sign. */",
  "    private static String urlDecoded(String text) {",
  '        return URLDecoder.decode(text.replaceAll("%(?![0-9A-Fa-f]{2})", "%25"), StandardCharsets.UTF_8);',
  "    }",
];
