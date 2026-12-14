import type { Item, Spec } from "../core/schema.js";
import { hasMultipart, isBinaryBody, itemsOf } from "./java-handler.js";
import { multipartBlocks, multipartImports, multipartReturn } from "./java-multipart.js";
import { COOKIE_TEXTS, itemStatements, PAIR, RAW_PAIRS, SAME_NAME } from "./java-request-reading.js";
import { headerTextLines, platformRequest, type RequestCode, requestParts, type RequestParts, validateDoc, valueHelpers } from "./java-requests.js";
import { styleHelpers, styleImports } from "./java-style-helpers.js";
import { quote } from "./java.js";

/** The Java regular expression of the path of the spec: the literal text escaped, and a group that captures the text of each path item. */
function pathPattern(spec: Spec): string {
  return spec.path
    .split(/\{[^}]*\}/)
    .map((literal) => literal.replace(/[\\.[\]{}()*+?^$|]/g, (letter) => `\\${letter}`))
    .join("([^/]*)");
}

/** The names of the path items in the order of their places in the path of the spec. */
const pathNames = (spec: Spec): string[] => [...spec.path.matchAll(/\{([^}]*)\}/g)].map((match) => match[1] as string);

const UTF8_TEXT = [
  "    /** The text that {@code bytes} hold in UTF-8, with a byte order mark kept as U+FEFF. Throws for bytes that are no UTF-8 text. */",
  "    private static String utf8Text(byte[] bytes) throws CharacterCodingException {",
  "        return StandardCharsets.UTF_8",
  "            .newDecoder()",
  "            .onMalformedInput(CodingErrorAction.REPORT)",
  "            .onUnmappableCharacter(CodingErrorAction.REPORT)",
  "            .decode(ByteBuffer.wrap(bytes))",
  "            .toString();",
  "    }",
];

/** The helpers that read the path items from the raw path of the request. */
function pathHelpers(spec: Spec): string[] {
  const names = pathNames(spec);
  return [
    "    /** The path of the spec: a group captures the raw text of each path item. */",
    `    private static final Pattern PATH = Pattern.compile(${quote(pathPattern(spec))});`,
    "",
    '    private static final Pattern ESCAPE = Pattern.compile("%([0-9A-Fa-f]{2})|[^%]+|%");',
    "",
    "    /**",
    "     * The text of each path item in the raw path {@code path}, decoded. A path that does not match the path of the spec,",
    "     * or a text that fails to decode, gives no path item.",
    "     */",
    "    private static Map<String, String> pathTexts(String path) {",
    "        Map<String, String> texts = new HashMap<>();",
    "        Matcher match = PATH.matcher(path);",
    "        if (match.matches()) {",
    "            try {",
    `                String[] decoded = {${names.map((_, index) => `decoded(match.group(${index + 1}))`).join(", ")}};`,
    ...names.map((name, index) => `                texts.put(${quote(name)}, decoded[${index}]);`),
    "            } catch (IllegalArgumentException | CharacterCodingException exception) {",
    "                // Every path item stays out, and the validator rejects the request.",
    "            }",
    "        }",
    "        return texts;",
    "    }",
    "",
    '    /** The text of a path segment with each percent sequence decoded as a byte of UTF-8 text. Throws for a "%" that two hexadecimal digits do not follow and for bytes that are no UTF-8 text. */',
    "    private static String decoded(String text) throws CharacterCodingException {",
    "        ByteArrayOutputStream bytes = new ByteArrayOutputStream();",
    "        Matcher part = ESCAPE.matcher(text);",
    "        while (part.find()) {",
    "            if (part.group(1) != null) {",
    "                bytes.write(Integer.parseInt(part.group(1), 16));",
    '            } else if (part.group().equals("%")) {',
    '                throw new IllegalArgumentException("broken percent sequence");',
    "            } else {",
    "                bytes.writeBytes(part.group().getBytes(StandardCharsets.UTF_8));",
    "            }",
    "        }",
    "        return utf8Text(bytes.toByteArray());",
    "    }",
  ];
}

const QUERY_PAIRS_GOOGLE = [
  "    /** The pairs of the query of the request. */",
  "    private static List<Pair> queryPairs(HttpRequest request) {",
  '        return rawPairs(request.getQuery().orElse(""));',
  "    }",
];

const LAST_TEXT = [
  "    /** The last text of the query item {@code name}; null when the query has none. */",
  "    private static String last(List<Pair> pairs, String name) {",
  "        String text = null;",
  "        for (Pair pair : pairs) {",
  "            if (pair.name().equals(name)) {",
  "                text = pair.text();",
  "            }",
  "        }",
  "        return text;",
  "    }",
];

const COOKIE_PARTS_GOOGLE = [
  '    /** The parts of the {@code Cookie} header of the request, split at ";". */',
  "    private static List<String> cookieParts(HttpRequest request) {",
  '        return List.of(headerText(request.getHeaders(), "Cookie").split(";"));',
  "    }",
];

const COOKIE_PARTS_GOOGLE_ITEMS = COOKIE_PARTS_GOOGLE.flatMap((line) =>
  line.includes("return List.of(headerText(")
    ? ['        String header = headerText(request.getHeaders(), "Cookie");', '        return header == null ? List.of() : List.of(header.split(";"));']
    : [line],
);

/** The expression of the bytes of the body `value` that a callback gave, for the body forms of the spec. */
export function bytesExpression(forms: { json: boolean; text: boolean; binary: boolean }, value: string): string {
  const single = { binary: `(byte[]) ${value}`, text: `((String) ${value}).getBytes(StandardCharsets.UTF_8)`, json: `MAPPER.writeValueAsBytes(${value})` };
  const present = (["binary", "text", "json"] as const).filter((form) => forms[form]);
  return present.length === 1 ? single[present[0] as "json"] : `bodyBytes(${value})`;
}

/** The method that gives the bytes of a body where the bodies take more than one form: bytes as they are, text in UTF-8, and any other value as JSON. */
export function bodyBytesMethod(forms: { json: boolean; text: boolean; binary: boolean }): string[] {
  const present = (["binary", "text", "json"] as const).filter((form) => forms[form]);
  if (present.length < 2) return [];
  const test = { binary: "body instanceof byte[] bytes ? bytes", text: "body instanceof String text ? text.getBytes(StandardCharsets.UTF_8)", json: "" };
  const last = present[present.length - 1] as "json";
  const finalValue = { binary: "(byte[]) body", text: "((String) body).getBytes(StandardCharsets.UTF_8)", json: "MAPPER.writeValueAsBytes(body)" }[last];
  return [
    "    /** The bytes of a response body: bytes as they are, text in UTF-8 and any other value as JSON text. */",
    "    private static byte[] bodyBytes(Object body) {",
    `        return ${present.slice(0, -1).map((form) => `${test[form]} : `).join("")}${finalValue};`,
    "    }",
  ];
}

export function googleRequest(spec: Spec): RequestCode {
  const parts = requestParts(spec);
  const { styles, hasBody, hasHeaderItems, hasHeader, hasCookie, bytes } = parts;
  const hasPath = itemsOf(spec, "path").length > 0;
  const queryItems = itemsOf(spec, "query");
  const hasQuery = queryItems.length > 0;
  const textBody = hasBody && !bytes;
  const imports = googleImports(spec, parts);

  const expression = (item: Item): string => {
    if (item.location === "cookie") return `cookies.get(${quote(item.name)})`;
    if (item.location === "header") return `headerText(request.getHeaders(), ${quote(item.name)})`;
    if (item.location === "path") return `path.get(${quote(item.name)})`;
    return `last(pairs, ${quote(item.name)})`;
  };
  const input = [
    "    /** The input object of the request of the Functions Framework: each location with its items. */",
    `    static ObjectNode input(HttpRequest request)${hasBody ? " throws IOException" : ""} {`,
    "        ObjectNode input = MAPPER.createObjectNode();",
    ...(hasPath ? ["        Map<String, String> path = pathTexts(request.getPath());"] : []),
    ...itemStatements(spec, expression, "queryPairs(request)", "cookieTexts(cookieParts(request))", hasQuery),
    ...(hasBody ? ["        JsonNode body = bodyOf(request);", "        if (body != null) {", '            input.set("body", body);', "        }"] : []),
    "        return input;",
    "    }",
  ];
  const helpers: string[][] = [];
  if (hasPath) helpers.push(pathHelpers(spec));
  if (hasPath || textBody) helpers.push(UTF8_TEXT);
  if (hasCookie) helpers.push(hasHeaderItems ? COOKIE_PARTS_GOOGLE_ITEMS : COOKIE_PARTS_GOOGLE, COOKIE_TEXTS);
  if (hasHeader || hasCookie) {
    helpers.push(
      headerTextLines(hasHeaderItems, "The first text", [
        "    private static String headerText(Map<String, List<String>> headers, String name) {",
        "        for (Map.Entry<String, List<String>> entry : headers.entrySet()) {",
        "            if (sameName(entry.getKey(), name)) {",
        "                return entry.getValue().get(0);",
        "            }",
        "        }",
      ]),
      SAME_NAME,
    );
  }
  helpers.push(...valueHelpers(spec, parts));
  const queryBlocks = hasQuery && !styles.paired ? [...(styles.form ? [] : [PAIR]), QUERY_PAIRS_GOOGLE, RAW_PAIRS] : [];
  const lastBlocks = queryItems.some((item) => item.style === undefined || item.style === "csv") ? [LAST_TEXT] : [];
  helpers.push(...styleHelpers(spec, QUERY_PAIRS_GOOGLE), ...queryBlocks, ...lastBlocks, ...(hasMultipart(spec) ? multipartBlocks(spec, styles.read) : []));
  if (hasBody) helpers.push(googleBodyHelpers(spec, parts));
  return {
    imports: [...imports],
    validate: [
      ...validateDoc("a request of Google Cloud Run functions", ["request the request that the Functions Framework passes to the function"], hasBody),
      `    public static Input validate(HttpRequest request)${hasBody ? " throws IOException" : ""} {`,
      "        return check(PlatformRequest.input(request));",
      "    }",
    ],
    members: [platformRequest("Google Cloud Run functions", input, helpers)],
  };
}

function googleImports(spec: Spec, parts: RequestParts): Set<string> {
  const { hasBody, hasHeader, hasCookie, bytes } = parts;
  const hasPath = itemsOf(spec, "path").length > 0;
  const queryItems = itemsOf(spec, "query");
  const hasQuery = queryItems.length > 0;
  const textBody = hasBody && !bytes;
  const imports = new Set(["com.google.cloud.functions.HttpRequest", ...(hasBody ? ["java.io.IOException"] : [])]);
  if (hasHeader || hasCookie) for (const name of ["java.util.List", "java.util.Map"]) imports.add(name);
  if (hasCookie) for (const name of ["java.util.ArrayList", "java.util.HashMap", "java.util.List"]) imports.add(name);
  if (hasPath) for (const name of ["java.io.ByteArrayOutputStream", "java.util.HashMap", "java.util.Map", "java.util.regex.Matcher", "java.util.regex.Pattern"]) imports.add(name);
  if (hasPath || textBody) for (const name of ["java.nio.ByteBuffer", "java.nio.charset.CharacterCodingException", "java.nio.charset.CodingErrorAction", "java.nio.charset.StandardCharsets"]) imports.add(name);
  if (hasQuery) for (const name of ["java.net.URLDecoder", "java.nio.charset.StandardCharsets", "java.util.ArrayList", "java.util.List"]) imports.add(name);
  if (hasMultipart(spec)) for (const name of multipartImports(spec)) imports.add(name);
  if (isBinaryBody(spec)) imports.add("java.util.Base64");
  for (const name of styleImports(spec)) imports.add(name);
  return imports;
}

function googleBodyHelpers(spec: Spec, parts: RequestParts): string[] {
  const { styles, root, requiredBody, bytes } = parts;
  const read = "        byte[] bytes = request.getInputStream().readAllBytes();";
  if (bytes) {
    return [
      hasMultipart(spec)
        ? "    /** The fields of the multipart body; null when the body cannot be read, a request without a body included. */"
        : "    /** The Base64 text of the bytes of the body; null for a request without a body. */",
      "    private static JsonNode bodyOf(HttpRequest request) throws IOException {",
      read,
      ...(hasMultipart(spec) ? multipartReturn(spec, 'headerText(request.getHeaders(), "Content-Type")') : ["        return bytes.length == 0 ? null : MAPPER.stringNode(Base64.getEncoder().encodeToString(bytes));"]),
      "    }",
    ];
  }
  if (styles.form) {
    return [
      "    /** The fields of the form text of the body: an empty object for a request without a body, null when the bytes are no UTF-8 text or the decoding rule cannot read the text. */",
      "    private static JsonNode bodyOf(HttpRequest request) throws IOException {",
      read,
      "        List<Pair> pairs;",
      "        try {",
      "            pairs = formPairs(utf8Text(bytes));",
      "        } catch (IllegalArgumentException | CharacterCodingException exception) {",
      "            return null;",
      "        }",
      "        return fields(pairs, BODY);",
      "    }",
    ];
  }
  return [
    root || requiredBody
      ? "    /** The JSON value of the body; null for a request without a body, for bytes that are no UTF-8 text and for text that fails to parse as JSON. */"
      : "    /** The JSON value of the body: an empty object for a request without a body, null for bytes that are no UTF-8 text and for text that fails to parse as JSON. */",
    "    private static JsonNode bodyOf(HttpRequest request) throws IOException {",
    read,
    ...(root || requiredBody ? [] : ["        if (bytes.length == 0) {", "            return MAPPER.createObjectNode();", "        }"]),
    "        try {",
    "            return parse(utf8Text(bytes));",
    "        } catch (CharacterCodingException exception) {",
    "            return null;",
    "        }",
    "    }",
  ];
}
