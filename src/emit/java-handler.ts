import { BINARY_TYPE, bodyForm, className, defaultResponse, hasFormBody, hasReplies, hasStyles, headerTypeOf, isBinary, type Item, type Location, MULTIPART_TYPE, partSchema, type Platform, type ResponseDef, responsesOf, rootItem, type Schema, type Spec, styleElement, targetParts } from "../core/schema.js";
import { shapedDefinitions } from "../core/depth.js";
import { decodeRequest, responseOf, type WireRequest } from "../core/requests.js";
import { CodeWriter, featuresOf, type Features, type GeneratedFile, replyHolds, stylesOf } from "./code.js";
import { header, lowerCamel, Names, PACKAGE, PACKAGE_PATH, quote, responseRecords } from "./java.js";

/** A response of the spec as a reply type of the handler. */
interface Reply {
  /** The target name of the response: `accepted`, `rejected`, `rule:<id>` or the name of another response. */
  target: string;
  /** The record that holds the reply, such as `AcceptedReply`. */
  record: string;
  def: ResponseDef;
  status: number | "default";
  /** The type of the body in the validator, such as `OrdersUpdateValidator.Accepted`; absent for a response without a body. */
  body?: string;
}

interface Model {
  /** The class of the validator, such as `OrdersUpdateValidator`. */
  validator: string;
  /** The class of the handler. */
  owner: string;
  /** The type that the body of an Azure Functions request is read as: `String`, or `byte[]` for a multipart body and a body of bytes. */
  wire: string;
  /** The rules with a response. `reply` is the reply of the rule where the callbacks return a reply. */
  rules: Array<{ id: string; record: string; method: string; status: number; def: ResponseDef; reply: Reply }>;
  /** The reply of `rejected`. */
  rejected: Reply;
  /** Where the callbacks return a reply: the responses a `Reply` holds. */
  replies: Reply[];
}

/** Whether the body of the request is a multipart body. */
const hasMultipart = (spec: Spec): boolean => spec.locations.includes("body") && spec.requestContentType === MULTIPART_TYPE;
/** Whether the body of the request is a body of bytes. */
const isBinaryBody = (spec: Spec): boolean => spec.locations.includes("body") && spec.requestContentType === BINARY_TYPE;
/** Whether the body of the request is bytes: a multipart body or a body of bytes. */
const hasBytesBody = (spec: Spec): boolean => hasMultipart(spec) || isBinaryBody(spec);

/** Which forms the bodies of the responses take. */
function bodyForms(spec: Spec): { json: boolean; text: boolean; binary: boolean } {
  const forms = responsesOf(spec).flatMap(({ def }) => (def.schema ? [bodyForm(def)] : []));
  return { json: forms.includes("json"), text: forms.includes("text"), binary: forms.includes("binary") };
}

/** The Java type that a callback returns for a response of `def`, whose record in the validator is `record`. */
const bodyType = (validator: string, def: ResponseDef, record: string): string => (bodyForm(def) === "binary" ? "byte[]" : `${validator}.${record}`);

/** The expression of the body that the handler writes, from the expression `value` of what the callback returned: the text of a text response, else the value as it is. */
const writtenBody = (def: ResponseDef, value: string): string => (bodyForm(def) === "text" ? `${value}.value()` : value);

function names(spec: Spec, suffix: string): Model {
  const validator = `${className(spec.endpoint)}Validator`;
  const records = new Map(responseRecords(spec).map((entry) => [entry.target, entry]));
  const taken = new Names(["Reply", "Plan", "Responses"]);
  const reply = (target: string, def: ResponseDef, status: number | "default", wanted: string): Reply => {
    const type = target === "accepted" ? "Accepted" : target === "rejected" ? "Rejected" : (records.get(target) as { record: string }).record;
    const body = def.schema ? bodyType(validator, def, type) : undefined;
    return { target, record: taken.take(wanted), def, status, ...(body ? { body } : {}) };
  };
  const { accepted, rejected, others } = spec.output;
  const replies = [
    reply("accepted", accepted, accepted.status, "AcceptedReply"),
    reply("rejected", rejected, rejected.status, "RejectedReply"),
    ...others.map((other) => reply(other.name, other, other.status, `${(records.get(other.name) as { record: string }).record.replace(/Response\d*$/, "")}Reply`)),
  ];
  const rules = spec.rules.flatMap((rule) => {
    if (!rule.response) return [];
    const record = records.get(`rule:${rule.id}`)?.record ?? "";
    return [{ id: rule.id, record, method: lowerCamel(record), status: rule.response.status, def: rule.response, reply: reply(`rule:${rule.id}`, rule.response, rule.response.status, `${record.replace(/Response\d*$/, "")}Reply`) }];
  });
  return { validator, owner: `${className(spec.endpoint)}${suffix}`, wire: hasBytesBody(spec) ? "byte[]" : "String", rules, rejected: replies[1] as Reply, replies };
}

/** The components of the record of a reply, in order: the status the reply gives, the body and the header values. */
function replyComponents(reply: Reply): string[] {
  return [...(reply.status === "default" ? ["int status"] : []), ...(reply.body ? [`${reply.body} body`] : []), ...(reply.def.headers ? ["Map<String, Object> headers"] : [])];
}

/** The reply types: the sealed interface `Reply` with a record per response, and a record per rule with a response. */
function replyTypes(w: CodeWriter, model: Model): void {
  const record = (reply: Reply, doc: string, implement: boolean): void => {
    w.line(`    /** ${doc} */`);
    w.line(`    public record ${reply.record}(${replyComponents(reply).join(", ")})${implement ? " implements Reply" : ""} {}`);
    w.line();
  };
  w.line("    /** What the callback {@code accepted} returns: the reply of one response of the spec. */");
  w.line("    public sealed interface Reply {}");
  w.line();
  for (const reply of model.replies) record(reply, `The reply of the response {@code ${reply.target}}${replyHolds(reply.status, Boolean(reply.body), reply.def.headers !== undefined)}.`, true);
  for (const { reply } of model.rules) record(reply, `The reply of the response of the rule {@code ${targetParts(reply.target).name}}${replyHolds(reply.status, Boolean(reply.body), reply.def.headers !== undefined)}.`, false);
}

/** The expression of the header names of a response, each with whether the reply must give it. */
function headerNames(def: ResponseDef): string {
  const entries = (def.headers ?? []).map((entry) => `Map.entry(${quote(entry.name)}, ${entry.required})`);
  return entries.length === 0 ? "Map.of()" : `Map.ofEntries(${entries.join(", ")})`;
}

/** The expression that builds the plan of the reply held by the variable `value`. */
function planOf(reply: Reply, features: Features, value: string): string {
  const args = [reply.status === "default" ? `${value}.status()` : String(reply.status), reply.def.schema ? quote(headerTypeOf(reply.def)) : "null", reply.body ? writtenBody(reply.def, `${value}.body()`) : "null"];
  if (features.headers) args.push(reply.def.headers ? `${value}.headers()` : "null", headerNames(reply.def));
  return `new Plan(${args.join(", ")})`;
}

/** The record `Plan`, and the methods that turn a reply into a plan. */
function planMethods(w: CodeWriter, model: Model, features: Features): void {
  const fields = ["int status", "String type", "Object body", ...(features.headers ? ["Map<String, Object> values", "Map<String, Boolean> headers"] : [])];
  w.line(`    /** What the handler writes for a reply: the status, the content type of the body (null for none), the body${features.headers ? " and the header values with the header names of the response" : ""}. */`);
  w.line(`    private record Plan(${fields.join(", ")}) {}`);
  w.line();
  w.line("    private static Plan plan(Reply reply) {");
  w.line("        return switch (reply) {");
  for (const reply of model.replies) w.line(`            case ${reply.record} value -> ${planOf(reply, features, "value")};`);
  w.line("        };");
  w.line("    }");
  for (const { reply } of model.rules) {
    w.line();
    w.line(`    private static Plan plan(${reply.record} value) {`);
    w.line(`        return ${planOf(reply, features, "value")};`);
    w.line("    }");
  }
  if (features.given) {
    w.line();
    w.line("    /** Throws when the status of the plan is outside 100 to 599. */");
    w.line("    private static void checkStatus(Plan plan) {");
    w.line("        if (plan.status() < 100 || plan.status() > 599) {");
    w.line('            throw new IllegalArgumentException("The reply has the status " + plan.status() + ". Give an integer from 100 to 599.");');
    w.line("        }");
    w.line("    }");
  }
  if (features.headers) {
    w.line();
    w.line("    /** The header values of the plan as text. Throws when the reply lacks a required header. */");
    w.line("    private static Map<String, String> headerTexts(Plan plan) {");
    w.line("        Map<String, String> texts = new LinkedHashMap<>();");
    w.line("        for (Map.Entry<String, Boolean> header : plan.headers().entrySet()) {");
    w.line("            Object value = plan.values() == null ? null : plan.values().get(header.getKey());");
    w.line("            if (value != null) {");
    w.line(`                texts.put(header.getKey(), ${features.nonText ? "value instanceof String text ? text : MAPPER.writeValueAsString(value)" : "String.valueOf(value)"});`);
    w.line("            } else if (header.getValue()) {");
    w.line('                throw new IllegalArgumentException("The reply lacks the header " + header.getKey() + ".");');
    w.line("            }");
    w.line("        }");
    w.line("        return texts;");
    w.line("    }");
  }
}

/** The statements that pick the plan of the response; `call` is the expression of a callback. */
function planStatements(model: Model, call: (method: string, args: "typed" | "plain") => string): string[] {
  const lines = ["        Plan plan;", "        if (checked.input() != null) {", `            plan = plan(${call("accepted", "typed")});`];
  for (const rule of model.rules) {
    lines.push(`        } else if (${quote(rule.id)}.equals(checked.brokenRule())) {`, `            plan = plan(${call(rule.method, "plain")});`);
  }
  lines.push("        } else {", `            plan = plan(${call("rejected", "plain")});`, "        }");
  if (model.replies.some((reply) => reply.status === "default")) lines.push("        checkStatus(plan);");
  return lines;
}

const itemsOf = (spec: Spec, location: Location): Item[] => spec.items.filter((item) => item.location === location);
const isLiteral = (item: Item): boolean => item.schema.type === "string";
const outside = (spec: Spec): Item[] => spec.items.filter((item) => item.location !== "body");

/** What the parts of a multipart body ask of the reader: the kinds of the items. */
function partKinds(spec: Spec): { items: Array<{ item: Item; kind: "bytes" | "text" | "json" }>; arrays: boolean; bytes: boolean; text: boolean; json: boolean } {
  const items = itemsOf(spec, "body").map((item) => {
    const schema = partSchema(item);
    return { item, kind: isBinary(schema) ? ("bytes" as const) : schema.type === "string" ? ("text" as const) : ("json" as const) };
  });
  return {
    items,
    arrays: items.some(({ item }) => item.schema.type === "array"),
    bytes: items.some(({ kind }) => kind === "bytes"),
    text: items.some(({ kind }) => kind === "text"),
    json: items.some(({ kind }) => kind === "json"),
  };
}

/** The imports that the reader of a multipart body needs. */
function multipartImports(spec: Spec): string[] {
  const kinds = partKinds(spec);
  const names = ["java.nio.ByteBuffer", "java.nio.charset.CharacterCodingException", "java.nio.charset.CodingErrorAction", "java.nio.charset.StandardCharsets", "java.util.Base64", "java.util.Map", "java.util.regex.Pattern"];
  if (kinds.arrays) names.push("tools.jackson.databind.node.ArrayNode");
  return names;
}

/** The text of the lines of a multipart reader that hold a backslash, which a template string would read as an escape. */
const MULTIPART_HELPERS = [
  "    /** The text without the spaces and tabs around it. */",
  "    private static String trimmed(String text) {",
  String.raw`        return text.replaceAll("^[ \\t]+|[ \\t]+\\z", "");`,
  "    }",
  "",
  "    /** The text that {@code bytes} hold in UTF-8; null for bytes that are no UTF-8 text. */",
  "    private static String utf8(byte[] bytes) {",
  "        try {",
  "            return StandardCharsets.UTF_8",
  "                .newDecoder()",
  "                .onMalformedInput(CodingErrorAction.REPORT)",
  "                .onUnmappableCharacter(CodingErrorAction.REPORT)",
  "                .decode(ByteBuffer.wrap(bytes))",
  "                .toString();",
  "        } catch (CharacterCodingException exception) {",
  "            return null;",
  "        }",
  "    }",
  "",
  "    /** The boundary of a multipart body, from the text of the header {@code Content-Type}, as a text with one character for each byte of its UTF-8 form. Empty where the text names another type or no boundary. */",
  "    private static String boundaryOf(String type) {",
  '        String[] pieces = type.split(";", -1);',
  '        if (!sameName(trimmed(pieces[0]), "multipart/form-data")) {',
  '            return "";',
  "        }",
  "        for (int i = 1; i < pieces.length; i++) {",
  "            String piece = trimmed(pieces[i]);",
  '            if (piece.length() >= 9 && sameName(piece.substring(0, 9), "boundary=")) {',
  "                String boundary = piece.substring(9);",
  String.raw`                if (boundary.length() >= 2 && boundary.startsWith("\"") && boundary.endsWith("\"")) {`,
  "                    boundary = boundary.substring(1, boundary.length() - 1);",
  "                }",
  "                return new String(boundary.getBytes(StandardCharsets.UTF_8), StandardCharsets.ISO_8859_1);",
  "            }",
  "        }",
  '        return "";',
  "    }",
  "",
  "    /** The name of a part, from the lines of its headers: the parameter {@code name} of the first header {@code Content-Disposition}, which names {@code form-data}. Null where there is none. */",
  "    private static String partName(String head) {",
  String.raw`        for (String line : head.split("\r\n", -1)) {`,
  '            String[] field = line.split(":", 2);',
  '            if (field.length != 2 || !sameName(field[0], "content-disposition")) {',
  "                continue;",
  "            }",
  '            String[] pieces = field[1].split(";", -1);',
  '            if (!sameName(trimmed(pieces[0]), "form-data")) {',
  "                return null;",
  "            }",
  "            for (int i = 1; i < pieces.length; i++) {",
  "                String piece = trimmed(pieces[i]);",
  String.raw`                if (piece.length() > 6 && piece.startsWith("name=\"") && piece.endsWith("\"")) {`,
  "                    return utf8(piece.substring(6, piece.length() - 1).getBytes(StandardCharsets.ISO_8859_1));",
  "                }",
  "            }",
  "            return null;",
  "        }",
  "        return null;",
  "    }",
];

/** The helpers of a multipart body: the table of its items, the reader of its parts, and `read` where an item is read as JSON. */
function multipartBlocks(spec: Spec, readDeclared: boolean): string[][] {
  const kinds = partKinds(spec);
  const entries = kinds.items.map(({ item, kind }) => `        Map.entry(${quote(item.name)}, new Part(${item.schema.type === "array"}, ${kind === "bytes"}, ${kind === "json"}))`);
  const other = kinds.text || kinds.json;
  const text = kinds.json ? (kinds.text ? "part.json() ? read(text) : MAPPER.stringNode(text)" : "read(text)") : "MAPPER.stringNode(text)";
  const value = ["    /** The value of a part from its content; null for content that is no UTF-8 text where the item holds text. */", "    private static JsonNode partValue(Part part, byte[] content) {"];
  const encoded = "MAPPER.stringNode(Base64.getEncoder().encodeToString(content))";
  if (other) {
    if (kinds.bytes) value.push("        if (part.bytes()) {", `            return ${encoded};`, "        }");
    value.push("        String text = utf8(content);", `        return text == null ? null : ${text};`);
  } else {
    value.push(`        return ${encoded};`);
  }
  value.push("    }");
  const place = kinds.arrays
    ? ["            if (part.array()) {", "                (fields.has(name) ? (ArrayNode) fields.get(name) : fields.putArray(name)).add(value);", "            } else if (fields.has(name)) {", "                return null;", "            } else {", "                fields.set(name, value);", "            }"]
    : ["            if (fields.has(name)) {", "                return null;", "            }", "            fields.set(name, value);"];
  const reader = [
    "    /** The fields of a multipart body; null where the body cannot be read. */",
    "    private static ObjectNode multipart(byte[] body, String type) {",
    "        String boundary = boundaryOf(type);",
    "        if (boundary.isEmpty()) {",
    "            return null;",
    "        }",
    "        ObjectNode fields = MAPPER.createObjectNode();",
    String.raw`        String[] pieces = ("\r\n" + new String(body, StandardCharsets.ISO_8859_1)).split(Pattern.quote("\r\n--" + boundary), -1);`,
    "        for (int i = 1; i < pieces.length; i++) {",
    "            String piece = pieces[i];",
    '            if (piece.startsWith("--")) {',
    "                return fields;",
    "            }",
    String.raw`            int end = piece.indexOf("\r\n\r\n");`,
    String.raw`            String name = piece.startsWith("\r\n") && end > 0 ? partName(piece.substring(2, end)) : null;`,
    "            if (name == null) {",
    "                return null;",
    "            }",
    "            Part part = PARTS.get(name);",
    "            if (part == null) {",
    "                continue;",
    "            }",
    "            JsonNode value = partValue(part, piece.substring(end + 4).getBytes(StandardCharsets.ISO_8859_1));",
    ...(other ? ["            if (value == null) {", "                return null;", "            }"] : []),
    ...place,
    "        }",
    "        return null;",
    "    }",
  ];
  return [
    ...(kinds.json && !readDeclared ? [READ] : []),
    [
      "    /** How an item of a multipart body is read: {@code array} collects one element from each part of the item, {@code bytes} gives the Base64 text of the content, and {@code json} reads the text as JSON, where a text is taken as it is. */",
      "    private record Part(boolean array, boolean bytes, boolean json) {}",
      "",
      "    private static final Map<String, Part> PARTS = Map.ofEntries(",
      ...entries.map((entry, index) => `${entry}${index < entries.length - 1 ? "," : ""}`),
      "    );",
    ],
    MULTIPART_HELPERS,
    value,
    reader,
  ];
}

/**
 * The statements that read the multipart body `bytes` with the text of the header Content-Type, which the expression `find` looks up.
 * In a spec with header items, the lookup gives null for a request without the header, whose body the rule for parts cannot read.
 */
function multipartReturn(spec: Spec, find: string): string[] {
  return itemsOf(spec, "header").length > 0 ? [`        String type = ${find};`, "        return type == null ? null : multipart(bytes, type);"] : [`        return multipart(bytes, ${find});`];
}

/** The AWS Lambda reader of a multipart body or of a body of bytes. */
function lambdaBytesBody(spec: Spec): string[] {
  const multipart = hasMultipart(spec);
  return [
    multipart
      ? "    /** The fields of the multipart body; null when the body cannot be read, a request without a body included. */"
      : "    /** The Base64 text of the bytes of the body; null for a request without a body and for Base64 text that fails to decode. */",
    "    private static JsonNode bodyOf(JsonNode event) {",
    '        String text = Objects.requireNonNullElse(text(event.path("body")), "");',
    "        byte[] bytes;",
    '        if (event.path("isBase64Encoded").isBoolean() && event.path("isBase64Encoded").booleanValue()) {',
    "            try {",
    "                bytes = decode(text);",
    "            } catch (IllegalArgumentException exception) {",
    "                return null;",
    "            }",
    "        } else {",
    "            bytes = text.getBytes(StandardCharsets.UTF_8);",
    "        }",
    ...(multipart ? multipartReturn(spec, 'headerText(event.path("headers"), "Content-Type")') : ["        return bytes.length == 0 ? null : MAPPER.stringNode(Base64.getEncoder().encodeToString(bytes));"]),
    "    }",
    "",
    "    /** Decodes Base64 text; throws when the text is malformed Base64. */",
    "    private static byte[] decode(String text) {",
    "        if (text.length() % 4 != 0 || !BASE64.matcher(text).matches()) {",
    '            throw new IllegalArgumentException("malformed Base64 text");',
    "        }",
    "        return Base64.getDecoder().decode(text);",
    "    }",
  ];
}

/** The Azure Functions reader of a multipart body or of a body of bytes. */
function azureBytesBody(spec: Spec): string[] {
  const multipart = hasMultipart(spec);
  return [
    multipart
      ? "    /** The fields of the multipart body; null when the body cannot be read, a request without a body included. */"
      : "    /** The Base64 text of the bytes of the body; null for a request without a body. */",
    "    private static JsonNode bodyOf(HttpRequestMessage<Optional<byte[]>> request) {",
    "        Optional<byte[]> body = request.getBody();",
    "        byte[] bytes = body == null ? new byte[0] : body.orElse(new byte[0]);",
    ...(multipart ? multipartReturn(spec, 'headerText(request.getHeaders(), "Content-Type")') : ["        return bytes.length == 0 ? null : MAPPER.stringNode(Base64.getEncoder().encodeToString(bytes));"]),
    "    }",
  ];
}

/** The method of the AWS Lambda handler that puts the body of a response: bytes as Base64 text, text as it is, and any other value as JSON. */
function lambdaPutBody(forms: { json: boolean; text: boolean; binary: boolean }): string[] {
  const json = "MAPPER.writeValueAsString(body)";
  const text = forms.text ? (forms.json ? `body instanceof String text ? text : ${json}` : "(String) body") : json;
  return [
    "    /** Puts the body of a response: bytes as Base64 text, text as it is, and any other value as JSON. */",
    "    private static void putBody(ObjectNode response, Object body) {",
    ...(forms.binary && !forms.text && !forms.json
      ? ['        response.put("body", Base64.getEncoder().encodeToString((byte[]) body));', '        response.put("isBase64Encoded", true);']
      : forms.binary
        ? [
            "        if (body instanceof byte[] bytes) {",
            '            response.put("body", Base64.getEncoder().encodeToString(bytes));',
            '            response.put("isBase64Encoded", true);',
            "        } else {",
            `            response.put("body", ${text});`,
            "        }",
          ]
        : [`        response.put("body", ${text});`]),
    "    }",
  ];
}

const MAPPER = [
  "    private static final ObjectMapper MAPPER =",
  "        JsonMapper.builder()",
  "            .changeDefaultPropertyInclusion(value -> value.withValueInclusion(JsonInclude.Include.NON_NULL))",
  "            .disable(SerializationFeature.FAIL_ON_EMPTY_BEANS)",
  "            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)",
  "            .build();",
];

const MAPPER_IMPORTS = [
  "com.fasterxml.jackson.annotation.JsonInclude",
  "tools.jackson.databind.DeserializationFeature",
  "tools.jackson.databind.JsonNode",
  "tools.jackson.databind.ObjectMapper",
  "tools.jackson.databind.SerializationFeature",
  "tools.jackson.databind.json.JsonMapper",
  "tools.jackson.databind.node.ObjectNode",
];

const PARSE = [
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

const PUT_TEXT = [
  "    /** Puts the text of an item as it is, unless the request has none. */",
  "    private static void putText(ObjectNode target, String name, String text) {",
  "        if (text != null) {",
  "            target.put(name, text);",
  "        }",
  "    }",
];

const PUT_JSON = [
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

const SAME_NAME = [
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
function itemStatements(spec: Spec, expression: (item: Item) => string, pairs: string, cookies: string, paired = stylesOf(spec).paired): string[] {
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
function shapeParts(schema: Schema): string[] | undefined {
  const items = schema.type === "array" ? shapeOf(schema.items) : undefined;
  const other = schema.type === "object" && typeof schema.additionalProperties === "object" ? shapeOf(schema.additionalProperties) : undefined;
  const properties = schema.type === "object" ? propertyShapes(schema.properties, other !== undefined) : undefined;
  if (items === undefined && properties === undefined && other === undefined) return undefined;
  return [items ?? "null", properties ?? "Map.of()", other ?? "null"];
}

/** The name of the constant that holds the shape of a definition. */
const shapeName = (definition: string): string => `${definition}Shape`;

/** The Java expression of the shape of a value of `schema` besides its `json` mark, or `undefined` for a string, whose text is read as received. A definition has one shape, which every place that refers to it holds. */
function shapeOf(schema: Schema): string | undefined {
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
function bodyShape(spec: Spec): string {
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

const READ = [
  "    /** Reads {@code text} as JSON; text that fails to parse as JSON stays a string. */",
  "    private static JsonNode read(String text) {",
  "        JsonNode parsed = parse(text);",
  "        return parsed == null ? MAPPER.stringNode(text) : parsed;",
  "    }",
];

/** The reader of the `Cookie` header text, from the parts that the platform gives. */
const COOKIE_TEXTS = [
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

const COOKIE_PARTS_LAMBDA = [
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
const COOKIE_PARTS_LAMBDA_ITEMS = COOKIE_PARTS_LAMBDA.flatMap((line) =>
  line.includes('return List.of(headerText(')
    ? ['        String header = headerText(event.path("headers"), "Cookie");', '        return header == null ? List.of() : List.of(header.split(";"));']
    : [line],
);

const COOKIE_PARTS_AZURE = [
  '    /** The parts of the {@code Cookie} header of the request, split at ";". */',
  "    private static List<String> cookieParts(HttpRequestMessage<Optional<String>> request) {",
  '        return List.of(headerText(request.getHeaders(), "Cookie").split(";"));',
  "    }",
];

const COOKIE_PARTS_AZURE_ITEMS = COOKIE_PARTS_AZURE.flatMap((line) =>
  line.includes('return List.of(headerText(')
    ? ['        String header = headerText(request.getHeaders(), "Cookie");', '        return header == null ? List.of() : List.of(header.split(";"));']
    : [line],
);

const PAIR = ["    /** A name and a text of a query or of form text, after decoding. */", "    private record Pair(String name, String text) {}"];

const QUERY_PAIRS_LAMBDA = [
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

const QUERY_PAIRS_AZURE = [
  "    /** The pairs of the query of the request. */",
  "    private static List<Pair> queryPairs(HttpRequestMessage<Optional<String>> request) {",
  "        String raw = request.getUri().getRawQuery();",
  "        return raw == null ? List.of() : rawPairs(raw);",
  "    }",
];

const RAW_PAIRS = [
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

/** The class that stands for the record `Shape` where a shape holds itself: a record cannot be filled after it is made. */
const CYCLIC_SHAPE = [
  "    private static final class Shape {",
  "        private final boolean json;",
  "        private Shape items;",
  "        private Map<String, Shape> properties;",
  "        private Shape other;",
  "",
  "        private Shape(boolean json, Shape items, Map<String, Shape> properties, Shape other) {",
  "            this.json = json;",
  "            this.items = items;",
  "            this.properties = properties;",
  "            this.other = other;",
  "        }",
  "",
  "        boolean json() {",
  "            return json;",
  "        }",
  "",
  "        Shape items() {",
  "            return items;",
  "        }",
  "",
  "        Map<String, Shape> properties() {",
  "            return properties;",
  "        }",
  "",
  "        Shape other() {",
  "            return other;",
  "        }",
  "    }",
];

/** The helpers of the decoding rule that builds a value from the pairs of a query or of a body. */
const FIELDS = [
  "    /** How the texts under a place are read: as JSON with {@code json}, else as received. {@code items}, {@code properties} and {@code other} hold the shapes of the places under an array and an object that are read as JSON or hold such a place. */",
  "    private record Shape(boolean json, Shape items, Map<String, Shape> properties, Shape other) {}",
  "",
  "    /** The shape of a place whose text is read as received. */",
  "    private static final Shape AS_TEXT = shape(false, null, Map.of(), null);",
  "",
  "    private static Shape shape(boolean json, Shape items, Map<String, Shape> properties, Shape other) {",
  "        return new Shape(json, items, properties, other);",
  "    }",
  "",
  "    /** A text, or the places under an object or an array. */",
  "    private sealed interface Node permits Text, Branch {}",
  "",
  "    private record Text(String text) implements Node {}",
  "",
  "    private record Branch(boolean array, Map<String, Node> children) implements Node {}",
  "",
  String.raw`    private static final Pattern BRACKETED = Pattern.compile("([^\\[\\]]+)((?:\\[[^\\[\\]]*\\])*)");`,
  '    private static final Pattern INDEX = Pattern.compile("(?:0|[1-9][0-9]*)?");',
  "",
  "    /** The steps of a name: {@code a[b][]} gives {@code a}, {@code b} and the empty step. A name outside the bracket form is one step. */",
  "    private static List<String> steps(String name) {",
  "        Matcher match = BRACKETED.matcher(name);",
  "        if (!match.matches() || match.group(2).isEmpty()) {",
  "            return List.of(name);",
  "        }",
  "        List<String> steps = new ArrayList<>();",
  "        steps.add(match.group(1));",
  "        String inner = match.group(2);",
  String.raw`        steps.addAll(List.of(inner.substring(1, inner.length() - 1).split("\\]\\[", -1)));`,
  "        return steps;",
  "    }",
  "",
  "    /** Puts {@code text} at the place that {@code path} leads to under {@code root}. Returns false for a place that holds a value already or a value of another kind. */",
  "    private static boolean place(Map<String, Node> root, List<String> path, String text) {",
  "        Map<String, Node> holder = root;",
  "        String key = path.get(0);",
  "        for (String step : path.subList(1, path.size())) {",
  "            boolean array = INDEX.matcher(step).matches();",
  "            Node next = holder.computeIfAbsent(key, ignored -> new Branch(array, new LinkedHashMap<>()));",
  "            if (!(next instanceof Branch branch) || branch.array() != array) {",
  "                return false;",
  "            }",
  "            holder = branch.children();",
  "            // An empty step stands for the next element of the array.",
  "            key = step.isEmpty() ? String.valueOf(holder.size()) : step;",
  "        }",
  "        return holder.putIfAbsent(key, new Text(text)) == null;",
  "    }",
  "",
  "    /** Whether each array at or under {@code node} holds its elements under the indices from 0 on. */",
  "    private static boolean whole(Node node) {",
  "        if (!(node instanceof Branch branch)) {",
  "            return true;",
  "        }",
  "        int index = 0;",
  "        for (Node child : branch.children().values()) {",
  "            if ((branch.array() && !branch.children().containsKey(String.valueOf(index))) || !whole(child)) {",
  "                return false;",
  "            }",
  "            index++;",
  "        }",
  "        return true;",
  "    }",
  "",
  "    /** The value of {@code node}: a text is read by {@code shape}, and the places under an array or an object by the shapes that {@code shape} holds for them. */",
  "    private static JsonNode valueOf(Node node, Shape shape) {",
  "        if (node instanceof Text leaf) {",
  "            return shape.json() ? read(leaf.text()) : MAPPER.stringNode(leaf.text());",
  "        }",
  "        Branch branch = (Branch) node;",
  "        if (branch.array()) {",
  "            ArrayNode elements = MAPPER.createArrayNode();",
  "            Shape items = Objects.requireNonNullElse(shape.items(), AS_TEXT);",
  "            for (int i = 0; i < branch.children().size(); i++) {",
  "                elements.add(valueOf(branch.children().get(String.valueOf(i)), items));",
  "            }",
  "            return elements;",
  "        }",
  "        ObjectNode properties = MAPPER.createObjectNode();",
  "        Shape other = Objects.requireNonNullElse(shape.other(), AS_TEXT);",
  "        for (Map.Entry<String, Node> child : branch.children().entrySet()) {",
  "            properties.set(child.getKey(), valueOf(child.getValue(), shape.properties().getOrDefault(child.getKey(), other)));",
  "        }",
  "        return properties;",
  "    }",
  "",
  "    /** The value of the fields that {@code pairs} hold, read by {@code shape}; null when the decoding rule cannot read the pairs. */",
  "    private static ObjectNode fields(List<Pair> pairs, Shape shape) {",
  "        Branch root = new Branch(false, new LinkedHashMap<>());",
  "        for (Pair pair : pairs) {",
  "            if (!place(root.children(), steps(pair.name()), pair.text())) {",
  "                return null;",
  "            }",
  "        }",
  "        return whole(root) ? (ObjectNode) valueOf(root, shape) : null;",
  "    }",
];

const FORM_PAIRS = [
  '    /** The pairs of form text: a part splits at its first "=". An empty part is left out. Throws for a broken percent sequence and for bytes that are no UTF-8. */',
  "    private static List<Pair> formPairs(String text) throws CharacterCodingException {",
  "        List<Pair> pairs = new ArrayList<>();",
  '        for (String part : text.split("&")) {',
  "            if (!part.isEmpty()) {",
  '                String[] sides = part.split("=", 2);',
  '                pairs.add(new Pair(formText(sides[0]), sides.length == 2 ? formText(sides[1]) : ""));',
  "            }",
  "        }",
  "        return pairs;",
  "    }",
  "",
  '    private static final Pattern PERCENT = Pattern.compile("%([0-9A-Fa-f]{2})|[^%]+|%");',
  "",
  '    /** The text of one side of a pair: "+" is a space and a percent sequence is a byte of UTF-8 text. */',
  "    private static String formText(String piece) throws CharacterCodingException {",
  "        ByteArrayOutputStream bytes = new ByteArrayOutputStream();",
  "        Matcher part = PERCENT.matcher(piece);",
  "        while (part.find()) {",
  "            if (part.group(1) != null) {",
  "                bytes.write(Integer.parseInt(part.group(1), 16));",
  '            } else if (part.group().equals("%")) {',
  '                throw new IllegalArgumentException("broken percent sequence");',
  "            } else {",
  "                bytes.writeBytes(part.group().replace('+', ' ').getBytes(StandardCharsets.UTF_8));",
  "            }",
  "        }",
  "        return StandardCharsets.UTF_8",
  "            .newDecoder()",
  "            .onMalformedInput(CodingErrorAction.REPORT)",
  "            .onUnmappableCharacter(CodingErrorAction.REPORT)",
  "            .decode(ByteBuffer.wrap(bytes.toByteArray()))",
  "            .toString();",
  "    }",
];

/** The helpers of the query items with a style and of a form body, each in the specs that use it. `queryPairs` is the platform's reader of the pairs of the query. */
function styleHelpers(spec: Spec, queryPairs: string[]): string[][] {
  const styles = stylesOf(spec);
  const blocks: string[][] = [];
  const body = styles.form ? bodyShape(spec) : "";
  if (styles.read) blocks.push(READ);
  if (styles.paired || styles.form) blocks.push(PAIR);
  if (styles.paired) blocks.push(queryPairs, RAW_PAIRS);
  if (styles.fields) {
    const shaped = shapedDefinitions(spec);
    const parts = shaped.map((schema) => shapeParts(schema));
    const shapes = [...styles.items.filter((item) => item.style === "deepObject").map((item) => shapeOf(item.schema)), ...(styles.form ? [body] : []), ...parts.map((part) => part?.join(" "))].join(" ");
    const json = /\bAS_JSON\b/.test(shapes);
    blocks.push([FIELDS[0] as string, ...(shaped.length > 0 ? CYCLIC_SHAPE : [FIELDS[1] as string]), ...FIELDS.slice(2, 5), ...(json ? ["", "    /** The shape of a place whose text is read as JSON. */", "    private static final Shape AS_JSON = shape(true, null, Map.of(), null);"] : []), ...FIELDS.slice(5)]);
    if (shaped.length > 0) {
      // A definition that refers to itself needs its shape before the places under it have theirs, so each shape is filled once all exist.
      const fields = ["items", "properties", "other"];
      const filled = shaped.flatMap((schema, index) =>
        fields.flatMap((field, at) => {
          const value = parts[index]?.[at];
          return value === undefined || value === "null" || value === "Map.of()" ? [] : [`        ${shapeName(schema.definition as string)}.${field} = ${value};`];
        }),
      );
      blocks.push([...shaped.map((schema) => `    private static final Shape ${shapeName(schema.definition as string)} = shape(true, null, Map.of(), null);`), "", "    static {", ...filled, "    }"]);
    }
  }
  if (styles.form) blocks.push([`    private static final Shape BODY = ${body};`], FORM_PAIRS);
  return blocks;
}

/** The imports that the code of the query styles and of the form body needs. */
function styleImports(spec: Spec): string[] {
  const styles = stylesOf(spec);
  const names: string[] = [];
  if (styles.arrays) names.push("tools.jackson.databind.node.ArrayNode");
  if (styles.paired || styles.form) names.push("java.util.ArrayList", "java.util.List");
  if (styles.paired) names.push("java.net.URLDecoder", "java.nio.charset.StandardCharsets", "java.util.Map");
  if (styles.fields) names.push("java.util.ArrayList", "java.util.LinkedHashMap", "java.util.List", "java.util.Map", "java.util.Objects", "java.util.regex.Matcher", "java.util.regex.Pattern");
  if (styles.form) names.push("java.io.ByteArrayOutputStream", "java.nio.ByteBuffer", "java.nio.charset.CharacterCodingException", "java.nio.charset.CodingErrorAction", "java.nio.charset.StandardCharsets");
  return names;
}

/** The statements that pick the status and the body of the response; `call` is the expression of a callback. */
function answerStatements(spec: Spec, model: Model, call: (method: string, args: "typed" | "plain") => string): string[] {
  const typed = featuresOf(spec).typed;
  const type = (def: ResponseDef): string[] => (typed ? [`            type = ${quote(headerTypeOf(def))};`] : []);
  const given = (def: ResponseDef, method: string, args: "typed" | "plain"): string => `            value = ${writtenBody(def, call(method, args))};`;
  const lines = ["        int status;", ...(typed ? ["        String type;"] : []), "        Object value;", "        if (checked.input() != null) {"];
  lines.push(`            status = ${spec.output.accepted.status};`, ...type(spec.output.accepted), given(spec.output.accepted, "accepted", "typed"));
  for (const rule of model.rules) {
    lines.push(`        } else if (${quote(rule.id)}.equals(checked.brokenRule())) {`);
    lines.push(`            status = ${rule.status};`, ...type(rule.def), given(rule.def, rule.method, "plain"));
  }
  lines.push("        } else {");
  lines.push(`            status = ${spec.output.rejected.status};`, ...type(spec.output.rejected), given(spec.output.rejected, "rejected", "plain"), "        }");
  return lines;
}

function sortedImports(w: CodeWriter, imports: Iterable<string>): void {
  for (const name of [...imports].sort()) w.line(`import ${name};`);
  w.line();
}

const BODY_DOC = "    /** The JSON value of the body: an empty object for a request without a body, null when the text fails to parse as JSON. */";
const ROOT_BODY_DOC = "    /** The JSON value of the body; null for a request without a body and when the text fails to parse as JSON. */";
const FORM_BODY_DOC = "    /** The fields of the form text of the body: an empty object for a request without a body, null when the decoding rule cannot read the text. */";

function lambdaFile(spec: Spec): GeneratedFile {
  const model = names(spec, "AwsLambda");
  const { validator, owner } = model;
  const replies = hasReplies(spec);
  const features = featuresOf(spec);
  const styles = stylesOf(spec);
  const hasBody = spec.locations.includes("body");
  const hasHeaderItems = itemsOf(spec, "header").length > 0;
  const hasHeader = hasHeaderItems || hasMultipart(spec);
  const hasCookie = itemsOf(spec, "cookie").length > 0;
  const root = rootItem(spec) !== undefined;
  // The empty object fails a required item as a missing body does, so no branch gives it.
  const requiredBody = itemsOf(spec, "body").some((item) => item.required);
  const bytes = hasBytesBody(spec);
  const forms = bodyForms(spec);
  const written = forms.text || forms.binary;
  // The item readers and the body reader call `text`; a spec with a styled item or a form body may have none.
  const textUsed = outside(spec).some((item) => item.style === undefined || item.style === "csv") || hasBody;
  const imports = new Set([
    "com.amazonaws.services.lambda.runtime.Context",
    "com.amazonaws.services.lambda.runtime.RequestStreamHandler",
    "java.io.IOException",
    "java.io.InputStream",
    "java.io.OutputStream",
    ...MAPPER_IMPORTS,
  ]);
  if (hasHeader || hasCookie || features.headers) imports.add("java.util.Map");
  if (hasCookie) for (const name of ["java.util.ArrayList", "java.util.HashMap", "java.util.List"]) imports.add(name);
  if (replies && features.headers) imports.add("java.util.LinkedHashMap");
  if (root || requiredBody || bytes) imports.add("java.util.Objects");
  if (forms.binary) imports.add("java.util.Base64");
  if (hasBody) {
    for (const name of ["java.nio.charset.StandardCharsets", "java.util.Base64", "java.util.regex.Pattern"]) imports.add(name);
    if (!isBinaryBody(spec)) for (const name of ["java.nio.ByteBuffer", "java.nio.charset.CharacterCodingException", "java.nio.charset.CodingErrorAction"]) imports.add(name);
  }
  if (hasMultipart(spec)) for (const name of multipartImports(spec)) imports.add(name);
  for (const name of styleImports(spec)) imports.add(name);

  const key = { path: "pathParameters", query: "queryStringParameters", header: "headers" } as const;
  const expression = (item: Item): string => {
    if (item.location === "cookie") return `cookies.get(${quote(item.name)})`;
    const source = `event.path(${quote(key[item.location as keyof typeof key])})`;
    return item.location === "header" ? `headerText(${source}, ${quote(item.name)})` : `text(${source}.path(${quote(item.name)}))`;
  };

  const w = new CodeWriter();
  w.line(header(spec));
  w.line(`package ${PACKAGE};`);
  w.line();
  sortedImports(w, imports);
  w.line("/**");
  w.line(` * The AWS Lambda handler of ${spec.endpoint}. It reads the event of an API Gateway REST API, an API Gateway HTTP API or a function URL,`);
  w.line(` * decides it with {@link ${validator}} and answers with the response of the spec.`);
  w.line(" * Extend it, implement the callbacks, and point Lambda at the subclass.");
  w.line(" */");
  w.line(`public abstract class ${owner} implements RequestStreamHandler {`);
  w.block(MAPPER);
  w.line();
  if (replies) replyTypes(w, model);
  const noun = replies ? "reply" : "body";
  w.line(replies ? "    /** Returns the reply of one response of the spec, for an input that the validator accepts. */" : `    /** Returns the body of status ${spec.output.accepted.status}, for an input that the validator accepts. */`);
  w.line(`    protected abstract ${replies ? "Reply" : bodyType(validator, spec.output.accepted, "Accepted")} accepted(${validator}.Input input, JsonNode event, Context context);`);
  w.line();
  w.line(`    /** Returns the ${noun} of status ${spec.output.rejected.status}, for an input that the validator rejects. */`);
  w.line(`    protected abstract ${replies ? model.rejected.record : bodyType(validator, spec.output.rejected, "Rejected")} rejected(JsonNode event, Context context);`);
  for (const rule of model.rules) {
    w.line();
    w.line(`    /** Returns the ${noun} of status ${rule.status}, for an input that breaks the rule of this response. */`);
    w.line(`    protected abstract ${replies ? rule.reply.record : bodyType(validator, rule.def, rule.record)} ${rule.method}(JsonNode event, Context context);`);
  }
  w.line();
  w.line("    @Override");
  w.line("    public final void handleRequest(InputStream stream, OutputStream output, Context context) throws IOException {");
  w.line("        JsonNode event = MAPPER.readTree(stream);");
  w.line("        ObjectNode input = MAPPER.createObjectNode();");
  w.block(itemStatements(spec, expression, "queryPairs(event)", "cookieTexts(cookieParts(event))"));
  if (hasBody) {
    w.line("        JsonNode body = bodyOf(event);");
    w.line("        if (body != null) {");
    w.line('            input.set("body", body);');
    w.line("        }");
  }
  w.line(`        ${validator}.Checked checked = ${validator}.check(input);`);
  const callback = (method: string, args: "typed" | "plain"): string => (args === "typed" ? `${method}(checked.input(), event, context)` : `${method}(event, context)`);
  if (replies) {
    w.block(planStatements(model, callback));
    w.line("        ObjectNode response = MAPPER.createObjectNode();");
    w.line('        response.put("statusCode", plan.status());');
    w.line('        ObjectNode headers = response.putObject("headers");');
    if (features.bodiless) {
      w.line("        if (plan.type() != null) {");
      w.line('            headers.put("content-type", plan.type());');
      w.line(`            ${written ? "putBody(response, plan.body());" : 'response.put("body", MAPPER.writeValueAsString(plan.body()));'}`);
      w.line("        } else {");
      w.line('            response.put("body", "");');
      w.line("        }");
    } else {
      w.line('        headers.put("content-type", plan.type());');
      w.line(`        ${written ? "putBody(response, plan.body());" : 'response.put("body", MAPPER.writeValueAsString(plan.body()));'}`);
    }
    if (features.headers) {
      w.line("        for (Map.Entry<String, String> header : headerTexts(plan).entrySet()) {");
      w.line("            headers.put(header.getKey(), header.getValue());");
      w.line("        }");
    }
  } else {
    w.block(answerStatements(spec, model, callback));
    w.line("        ObjectNode response = MAPPER.createObjectNode();");
    w.line('        response.put("statusCode", status);');
    w.line(`        response.putObject("headers").put("content-type", ${features.typed ? "type" : '"application/json"'});`);
    w.line(`        ${written ? "putBody(response, value);" : 'response.put("body", MAPPER.writeValueAsString(value));'}`);
  }
  w.line("        output.write(MAPPER.writeValueAsBytes(response));");
  w.line("    }");
  if (replies) {
    w.line();
    planMethods(w, model, features);
  }
  if (written) {
    w.line();
    w.block(lambdaPutBody(forms));
  }
  if (!hasStyles(spec) || textUsed) {
    w.line();
    w.line("    /** The text of a string value of the event; null for any other value. */");
    w.line("    private static String text(JsonNode value) {");
    w.line("        return value.isString() ? value.stringValue() : null;");
    w.line("    }");
  }
  if (hasCookie) {
    w.line();
    w.block(hasHeaderItems ? COOKIE_PARTS_LAMBDA_ITEMS : COOKIE_PARTS_LAMBDA);
    w.line();
    w.block(COOKIE_TEXTS);
  }
  if (hasHeader || hasCookie) {
    w.line();
    w.line(`    /** The text of the first header whose name equals {@code name} without regard to ASCII case${hasHeaderItems ? "" : "; the empty text where there is none"}. */`);
    w.line("    private static String headerText(JsonNode headers, String name) {");
    w.line("        for (Map.Entry<String, JsonNode> entry : headers.properties()) {");
    w.line("            if (sameName(entry.getKey(), name)) {");
    w.line(`                return ${hasHeaderItems ? "text(entry.getValue())" : "entry.getValue().asString()"};`);
    w.line("            }");
    w.line("        }");
    w.line(`        return ${hasHeaderItems ? "null" : '""'};`);
    w.line("    }");
    w.line();
    w.block(SAME_NAME);
  }
  const plain = outside(spec).filter((item) => item.style === undefined);
  if (plain.some(isLiteral)) {
    w.line();
    w.block(PUT_TEXT);
  }
  if (plain.some((item) => !isLiteral(item))) {
    w.line();
    w.block(PUT_JSON);
  }
  if ((hasBody && !styles.form && !bytes) || plain.some((item) => !isLiteral(item)) || styles.read || (hasMultipart(spec) && partKinds(spec).json)) {
    w.line();
    w.block(PARSE);
  }
  for (const block of [...styleHelpers(spec, QUERY_PAIRS_LAMBDA), ...(hasMultipart(spec) ? multipartBlocks(spec, styles.read) : [])]) {
    w.line();
    w.block(block);
  }
  if (hasBody) {
    const form = styles.form;
    w.line();
    w.line('    private static final Pattern BASE64 = Pattern.compile("[A-Za-z0-9+/]*={0,2}");');
    w.line();
    if (bytes) w.block(lambdaBytesBody(spec));
    else w.block([
      form ? FORM_BODY_DOC : root || requiredBody ? ROOT_BODY_DOC : BODY_DOC,
      "    private static JsonNode bodyOf(JsonNode event) {",
      ...(form || root || requiredBody
        ? ['        String text = Objects.requireNonNullElse(text(event.path("body")), "");']
        : ['        String text = text(event.path("body"));', "        if (text == null || text.isEmpty()) {", "            return MAPPER.createObjectNode();", "        }"]),
      ...(form
        ? [
            "        List<Pair> pairs;",
            "        try {",
            '            if (event.path("isBase64Encoded").isBoolean() && event.path("isBase64Encoded").booleanValue()) {',
            "                text = decode(text);",
            "            }",
            "            pairs = formPairs(text);",
            "        } catch (IllegalArgumentException | CharacterCodingException exception) {",
            "            return null;",
            "        }",
            "        return fields(pairs, BODY);",
          ]
        : [
            '        if (event.path("isBase64Encoded").isBoolean() && event.path("isBase64Encoded").booleanValue()) {',
            "            try {",
            "                text = decode(text);",
            "            } catch (IllegalArgumentException | CharacterCodingException exception) {",
            "                return null;",
            "            }",
            "        }",
            "        return parse(text);",
          ]),
      "    }",
      "",
      "    /** Decodes Base64 text to UTF-8 text; throws when the text is malformed Base64 or the bytes are malformed UTF-8. */",
      "    private static String decode(String text) throws CharacterCodingException {",
      "        if (text.length() % 4 != 0 || !BASE64.matcher(text).matches()) {",
      '            throw new IllegalArgumentException("malformed Base64 text");',
      "        }",
      "        byte[] bytes = Base64.getDecoder().decode(text);",
      "        return StandardCharsets.UTF_8",
      "            .newDecoder()",
      "            .onMalformedInput(CodingErrorAction.REPORT)",
      "            .onUnmappableCharacter(CodingErrorAction.REPORT)",
      "            .decode(ByteBuffer.wrap(bytes))",
      "            .toString();",
      "    }",
    ]);
  }
  w.line("}");
  return w.file(`main/java/${PACKAGE_PATH}/${owner}.java`);
}

/** The route of the function: the path of the spec without its leading slash. */
const routeOf = (spec: Spec): string => spec.path.replace(/^\//, "");

function azureFile(spec: Spec): GeneratedFile {
  const model = names(spec, "AzureFunctions");
  const { validator, owner } = model;
  const replies = hasReplies(spec);
  const features = featuresOf(spec);
  const styles = stylesOf(spec);
  const hasBody = spec.locations.includes("body");
  const hasHeaderItems = itemsOf(spec, "header").length > 0;
  const hasHeader = hasHeaderItems || hasMultipart(spec);
  const hasCookie = itemsOf(spec, "cookie").length > 0;
  const root = rootItem(spec) !== undefined;
  // The empty object fails a required item as a missing body does, so no branch gives it.
  const requiredBody = itemsOf(spec, "body").some((item) => item.required);
  const bytes = hasBytesBody(spec);
  const forms = bodyForms(spec);
  const written = forms.text || forms.binary;
  const hasPath = itemsOf(spec, "path").length > 0;
  const hasQuery = itemsOf(spec, "query").some((item) => item.style === undefined || item.style === "csv");
  const request = `HttpRequestMessage<Optional<${model.wire}>> request`;
  const imports = new Set([
    "com.microsoft.azure.functions.ExecutionContext",
    "com.microsoft.azure.functions.HttpRequestMessage",
    "com.microsoft.azure.functions.HttpResponseMessage",
    "com.microsoft.azure.functions.HttpStatusType",
    "java.util.Map",
    "java.util.Optional",
    ...MAPPER_IMPORTS,
  ]);
  if (hasCookie) for (const name of ["java.util.ArrayList", "java.util.HashMap", "java.util.List"]) imports.add(name);
  if (replies && features.headers) imports.add("java.util.LinkedHashMap");
  if (hasMultipart(spec)) for (const name of multipartImports(spec)) imports.add(name);
  if (isBinaryBody(spec)) imports.add("java.util.Base64");
  for (const name of styleImports(spec)) imports.add(name);

  const expression = (item: Item): string => {
    if (item.location === "cookie") return `cookies.get(${quote(item.name)})`;
    if (item.location === "header") return `headerText(request.getHeaders(), ${quote(item.name)})`;
    return `lookup(${item.location === "path" ? "path" : "request.getQueryParameters()"}, ${quote(item.name)})`;
  };

  const taken = new Names(["request", "context", "responses"]);
  const bindings = itemsOf(spec, "path").map((item) => ({ item, variable: taken.take(lowerCamel(item.name)) }));
  const w = new CodeWriter();
  w.line(header(spec));
  w.line(`package ${PACKAGE};`);
  w.line();
  sortedImports(w, imports);
  w.line("/**");
  w.line(` * The Azure Functions handler of ${spec.endpoint}. It reads an HTTP request, decides it with {@link ${validator}}`);
  w.line(" * and answers with the response of the spec.");
  w.line(" *");
  w.line(" * <p>Declare the function in a class of your own: the Azure Functions build binds a function to the class that declares its method.");
  w.line(" *");
  w.line(" * <pre>{@code");
  w.line(" * public class Function {");
  w.line(` *     @FunctionName("${lowerCamel(spec.endpoint)}")`);
  w.line(" *     public HttpResponseMessage run(");
  w.line(` *             @HttpTrigger(name = "request", methods = {HttpMethod.${spec.method}}, route = ${owner}.ROUTE${bytes ? ', dataType = "binary"' : ""})`);
  w.line(` *                 HttpRequestMessage<Optional<${model.wire}>> request,`);
  for (const { item, variable } of bindings) w.line(` *             @BindingName(${quote(item.name)}) String ${variable},`);
  w.line(" *             ExecutionContext context) {");
  w.line(
    ` *         return ${owner}.handle(request, ${bindings.length === 0 ? "Map.of()" : `Map.of(${bindings.map(({ item, variable }) => `${quote(item.name)}, ${variable}`).join(", ")})`}, context, responses);`,
  );
  w.line(" *     }");
  w.line(" * }");
  w.line(" * }</pre>");
  w.line(" */");
  w.line(`public final class ${owner} {`);
  w.line("    /** The route of the function: the path of the spec without its leading slash. */");
  w.line(`    public static final String ROUTE = ${quote(routeOf(spec))};`);
  w.line();
  w.block(MAPPER);
  w.line();
  if (replies) replyTypes(w, model);
  const noun = replies ? "reply" : "body";
  w.line(`    /** The callbacks that give the ${noun} of each response. */`);
  w.line("    public interface Responses {");
  w.line(replies ? "        /** Returns the reply of one response of the spec, for an input that the validator accepts. */" : `        /** Returns the body of status ${spec.output.accepted.status}, for an input that the validator accepts. */`);
  w.line(`        ${replies ? "Reply" : bodyType(validator, spec.output.accepted, "Accepted")} accepted(${validator}.Input input, ${request}, ExecutionContext context);`);
  w.line();
  w.line(`        /** Returns the ${noun} of status ${spec.output.rejected.status}, for an input that the validator rejects. */`);
  w.line(`        ${replies ? model.rejected.record : bodyType(validator, spec.output.rejected, "Rejected")} rejected(${request}, ExecutionContext context);`);
  for (const rule of model.rules) {
    w.line();
    w.line(`        /** Returns the ${noun} of status ${rule.status}, for an input that breaks the rule of this response. */`);
    w.line(`        ${replies ? rule.reply.record : bodyType(validator, rule.def, rule.record)} ${rule.method}(${request}, ExecutionContext context);`);
  }
  w.line("    }");
  w.line();
  w.line(`    private ${owner}() {}`);
  w.line();
  w.line("    /**");
  w.line("     * Decides a request and builds the response.");
  w.line("     *");
  w.line("     * @param request the request of the function");
  w.line("     * @param path the route parameters by name, as the function binds them");
  w.line("     * @param context the execution context of the function");
  w.line("     * @param responses the callbacks that give the response bodies");
  w.line("     */");
  w.line(`    public static HttpResponseMessage handle(${request}, Map<String, String> path, ExecutionContext context, Responses responses) {`);
  w.line("        ObjectNode input = MAPPER.createObjectNode();");
  w.block(itemStatements(spec, expression, "queryPairs(request)", "cookieTexts(cookieParts(request))"));
  if (hasBody) {
    w.line("        JsonNode body = bodyOf(request);");
    w.line("        if (body != null) {");
    w.line('            input.set("body", body);');
    w.line("        }");
  }
  w.line(`        ${validator}.Checked checked = ${validator}.check(input);`);
  const callback = (method: string, args: "typed" | "plain"): string => (args === "typed" ? `responses.${method}(checked.input(), request, context)` : `responses.${method}(request, context)`);
  if (replies) {
    w.block(planStatements(model, callback));
    w.line("        HttpResponseMessage.Builder builder = request.createResponseBuilder(HttpStatusType.custom(plan.status()));");
    const planBody = written ? (forms.json ? "responseBody(plan.body())" : "plan.body()") : "MAPPER.writeValueAsString(plan.body())";
    if (features.bodiless) {
      w.line("        if (plan.type() != null) {");
      w.line(`            builder.header("content-type", plan.type()).body(${planBody});`);
      w.line("        }");
    } else {
      w.line(`        builder.header("content-type", plan.type()).body(${planBody});`);
    }
    if (features.headers) {
      w.line("        for (Map.Entry<String, String> header : headerTexts(plan).entrySet()) {");
      w.line("            builder.header(header.getKey(), header.getValue());");
      w.line("        }");
    }
    w.line("        return builder.build();");
    w.line("    }");
    w.line();
    planMethods(w, model, features);
  } else {
    w.block(answerStatements(spec, model, callback));
    w.line("        return request.createResponseBuilder(HttpStatusType.custom(status))");
    w.line(`            .header("content-type", ${features.typed ? "type" : '"application/json"'})`);
    w.line(`            .body(${written ? (forms.json ? "responseBody(value)" : "value") : "MAPPER.writeValueAsString(value)"})`);
    w.line("            .build();");
    w.line("    }");
  }
  if (written && forms.json) {
    w.line();
    w.block([
      "    /** The body of a response: bytes and text as they are, any other value as JSON text. */",
      "    private static Object responseBody(Object body) {",
      `        return ${[forms.binary ? "body instanceof byte[]" : "", forms.text ? "body instanceof String" : ""].filter((condition) => condition !== "").join(" || ")} ? body : MAPPER.writeValueAsString(body);`,
      "    }",
    ]);
  }
  if (hasPath || hasQuery) {
    w.line();
    w.line("    /** The text of the item {@code name} in {@code items}; null when there is none. */");
    w.line("    private static String lookup(Map<String, String> items, String name) {");
    w.line("        return items == null ? null : items.get(name);");
    w.line("    }");
  }
  if (hasCookie) {
    w.line();
    w.block((hasHeaderItems ? COOKIE_PARTS_AZURE_ITEMS : COOKIE_PARTS_AZURE).map((line) => line.replace("Optional<String>", `Optional<${model.wire}>`)));
    w.line();
    w.block(COOKIE_TEXTS);
  }
  if (hasHeader || hasCookie) {
    w.line();
    w.line(`    /** The text of the first header whose name equals {@code name} without regard to ASCII case${hasHeaderItems ? "" : "; the empty text where there is none"}. */`);
    w.line("    private static String headerText(Map<String, String> headers, String name) {");
    w.line("        if (headers != null) {");
    w.line("            for (Map.Entry<String, String> entry : headers.entrySet()) {");
    w.line("                if (sameName(entry.getKey(), name)) {");
    w.line("                    return entry.getValue();");
    w.line("                }");
    w.line("            }");
    w.line("        }");
    w.line(`        return ${hasHeaderItems ? "null" : '""'};`);
    w.line("    }");
    w.line();
    w.block(SAME_NAME);
  }
  const plain = outside(spec).filter((item) => item.style === undefined);
  if (plain.some(isLiteral)) {
    w.line();
    w.block(PUT_TEXT);
  }
  if (plain.some((item) => !isLiteral(item))) {
    w.line();
    w.block(PUT_JSON);
  }
  if ((hasBody && !styles.form && !bytes) || plain.some((item) => !isLiteral(item)) || styles.read || (hasMultipart(spec) && partKinds(spec).json)) {
    w.line();
    w.block(PARSE);
  }
  for (const block of [...styleHelpers(spec, QUERY_PAIRS_AZURE.map((line) => line.replace("Optional<String>", `Optional<${model.wire}>`))), ...(hasMultipart(spec) ? multipartBlocks(spec, styles.read) : [])]) {
    w.line();
    w.block(block);
  }
  if (hasBody) {
    w.line();
    if (bytes) w.block(azureBytesBody(spec));
    else w.block([
      styles.form ? FORM_BODY_DOC : root || requiredBody ? ROOT_BODY_DOC : BODY_DOC,
      "    private static JsonNode bodyOf(HttpRequestMessage<Optional<String>> request) {",
      "        Optional<String> body = request.getBody();",
      '        String text = body == null ? "" : body.orElse("");',
      ...(styles.form
        ? [
            "        List<Pair> pairs;",
            "        try {",
            "            pairs = formPairs(text);",
            "        } catch (IllegalArgumentException | CharacterCodingException exception) {",
            "            return null;",
            "        }",
            "        return fields(pairs, BODY);",
          ]
        : [root || requiredBody ? "        return parse(text);" : "        return text.isEmpty() ? MAPPER.createObjectNode() : parse(text);"]),
      "    }",
    ]);
  }
  w.line("}");
  return w.file(`main/java/${PACKAGE_PATH}/${owner}.java`);
}

/** The call of `assertBody` for the response `target`, whose sample is `expected`; the helper takes the content type where the bodies take more than one form. */
function assertBodyCall(spec: Spec, args: string, expected: string, target: string): string {
  const forms = bodyForms(spec);
  return `assertBody(${args}, ${expected}${Object.values(forms).filter(Boolean).length > 1 ? `, CONTENT_TYPES.get(${target})` : ""});`;
}

/** The method of a test class that asserts the body of a response, for the body forms of the spec. `check` holds the statements of each form, written at the indent of a method body. */
function assertBodyMethod(spec: Spec, subject: string, prelude: string[], check: { binary: string[]; text: string[]; json: string[] }): string[] {
  const forms = bodyForms(spec);
  const present = (["binary", "text", "json"] as const).filter((form) => forms[form]);
  const condition = { binary: 'type.equals("application/octet-stream")', text: 'type.startsWith("text/plain")', json: "" };
  const lines = [
    `    private static void assertBody(String name, ${subject}, JsonNode expected${present.length > 1 ? ", String type" : ""}) {`,
    ...prelude,
  ];
  if (present.length === 1) {
    lines.push(...check[present[0] as "binary"]);
  } else {
    present.forEach((form, index) => {
      lines.push(index === present.length - 1 ? "        } else {" : `        ${index === 0 ? "" : "} else "}if (${condition[form]}) {`, ...check[form].map((line) => `    ${line}`));
    });
    lines.push("        }");
  }
  lines.push("    }");
  return lines;
}

const SAME_JSON = [
  "    private static boolean sameJson(JsonNode expected, JsonNode actual) {",
  "        if (expected.isNumber() && actual.isNumber()) {",
  "            return expected.decimalValue().compareTo(actual.decimalValue()) == 0;",
  "        }",
  "        if (expected.isObject() && actual.isObject()) {",
  "            if (expected.size() != actual.size()) {",
  "                return false;",
  "            }",
  "            for (Map.Entry<String, JsonNode> entry : expected.properties()) {",
  "                JsonNode other = actual.get(entry.getKey());",
  "                if (other == null || !sameJson(entry.getValue(), other)) {",
  "                    return false;",
  "                }",
  "            }",
  "            return true;",
  "        }",
  "        if (expected.isArray() && actual.isArray()) {",
  "            if (expected.size() != actual.size()) {",
  "                return false;",
  "            }",
  "            for (int i = 0; i < expected.size(); i++) {",
  "                if (!sameJson(expected.get(i), actual.get(i))) {",
  "                    return false;",
  "                }",
  "            }",
  "            return true;",
  "        }",
  "        return expected.equals(actual);",
  "    }",
];

/**
 * The method `requests` of a handler test: each case in the first form of the event, and in the second form where the
 * forms differ for it. They differ in the path, the query, the headers and a missing body, and the first accepted and
 * the first rejected case show the rest in both forms.
 */
const eachCaseTwice = (first: string, firstFlag: string, second: string, secondFlag: string): string[] => [
  "    static Stream<Arguments> requests() {",
  "        List<Arguments> arguments = new ArrayList<>();",
  "        java.util.Set<String> responses = new java.util.HashSet<>();",
  '        for (JsonNode entry : REQUESTS.get("cases").values()) {',
  '            String id = entry.get("id").stringValue();',
  '            JsonNode request = entry.get("request");',
  '            String response = entry.get("response").stringValue();',
  '            boolean firstOfResponse = (response.equals("accepted") || response.equals("rejected")) && responses.add(response);',
  `            arguments.add(Arguments.of(id + ${first}, entry, ${firstFlag}));`,
  '            if (firstOfResponse || !request.get("path").isEmpty() || !request.get("query").isEmpty() || !request.get("header").isEmpty() || request.get("body").isNull()) {',
  `                arguments.add(Arguments.of(id + ${second}, entry, ${secondFlag}));`,
  "            }",
  "        }",
  "        return arguments.stream();",
  "    }",
];

const LOAD_REQUESTS = (spec: Spec, testClass: string): string[] => [
  "    private static JsonNode loadRequests() {",
  `        try (InputStream stream = ${testClass}.class.getResourceAsStream(${quote(`/${PACKAGE_PATH}/${spec.endpoint}.requests.json`)})) {`,
  "            return MAPPER.readTree(stream);",
  "        } catch (IOException exception) {",
  "            throw new UncheckedIOException(exception);",
  "        }",
  "    }",
];

type TestPlatform = "lambda" | "azure" | "google";

/** What the callbacks of `platform` take after the input: the parameters, the arguments that pass them on, and the fields of a recorder that hold them. */
function callbackShape(model: Model, platform: TestPlatform): { tail: string; args: string[]; fields: string[] } {
  if (platform === "lambda") return { tail: "JsonNode event, Context context", args: ["event", "context"], fields: ["JsonNode event;", "Context context;"] };
  if (platform === "azure") {
    const request = `HttpRequestMessage<Optional<${model.wire}>>`;
    return { tail: `${request} request, ExecutionContext context`, args: ["request", "context"], fields: [`${request} request;`, "ExecutionContext context;"] };
  }
  return { tail: "HttpRequest request", args: ["request"], fields: ["HttpRequest request;"] };
}

/** The callbacks of a recorder, which answer with the sample body of the response they stand for. */
function recorderMethods(spec: Spec, model: Model, platform: TestPlatform): string[] {
  const { validator } = model;
  const { tail, args } = callbackShape(model, platform);
  const params = (typed: boolean): string => (typed ? `${validator}.Input input, ${tail}` : tail);
  const lines: string[] = [];
  const method = (name: string, type: string, call: string, typed: boolean, def: ResponseDef): void => {
    const returned = bodyType(validator, def, type);
    lines.push("", "        @Override");
    lines.push(`        ${platform === "azure" ? "public" : "protected"} ${returned} ${name}(${params(typed)}) {`);
    if (typed) lines.push("            this.input = input;");
    lines.push(`            return answer(${quote(call)}, ${returned}.class, ${args.join(", ")});`, "        }");
  };
  method("accepted", "Accepted", "accepted", true, spec.output.accepted);
  method("rejected", "Rejected", "rejected", false, spec.output.rejected);
  for (const rule of model.rules) method(rule.method, rule.record, `rule:${rule.id}`, false, rule.def);
  return lines;
}

/** The map from the target of each response with a body to its content type. */
function contentTypeMap(spec: Spec): string[] {
  const entries = responsesOf(spec).flatMap(({ target, def }) => (def.schema ? [`Map.entry(${quote(target)}, ${quote(headerTypeOf(def))})`] : []));
  return ["    private static final Map<String, String> CONTENT_TYPES = Map.ofEntries(", ...entries.map((entry, index) => `        ${entry}${index < entries.length - 1 ? "," : ""}`), "    );"];
}

/** The members of the recorder where the callbacks return a reply: it answers with the replies that the request case file describes, and records what it was called with. */
function replyRecorder(spec: Spec, model: Model, platform: TestPlatform): string[] {
  const { validator, owner } = model;
  const features = featuresOf(spec);
  // The recorder of AWS Lambda and Google Cloud Run functions extends the handler class, which declares the reply types.
  const q = platform === "azure" ? `${owner}.` : "";
  const { tail, args, fields } = callbackShape(model, platform);
  const passed = args.join(", ");
  const construct = (reply: Reply): string => {
    const values = [...(reply.status === "default" ? ["status"] : []), ...(reply.body ? [`body(${quote(reply.target)}, ${reply.body}.class)`] : []), ...(reply.def.headers ? [`headers(${quote(reply.target)})`] : [])];
    return `new ${q}${reply.record}(${values.join(", ")})`;
  };
  const modifier = platform === "azure" ? "public" : "protected";
  const lines = ["        final List<String> calls = new ArrayList<>();", '        String select = "accepted";'];
  if (features.given) lines.push("        int status;");
  if (features.headers) lines.push("        String leftTarget;", "        String leftName;");
  lines.push(`        ${validator}.Input input;`, ...fields.map((field) => `        ${field}`), "");
  lines.push("        private <T> T body(String target, Class<T> type) {", '            return MAPPER.treeToValue(REQUESTS.get("responses").get(target), type);', "        }", "");
  if (features.headers) {
    lines.push("        private Map<String, Object> headers(String target) {", "            Map<String, Object> values = new LinkedHashMap<>();");
    lines.push('            for (Map.Entry<String, JsonNode> entry : REQUESTS.get("headers").get(target).properties()) {', "                if (!target.equals(leftTarget) || !entry.getKey().equals(leftName)) {", "                    values.put(entry.getKey(), MAPPER.treeToValue(entry.getValue(), Object.class));", "                }", "            }");
    lines.push("            return values.isEmpty() ? null : values;", "        }", "");
  }
  lines.push(`        private void noteCall(String call, ${tail}) {`, "            calls.add(call);", ...args.map((arg) => `            this.${arg} = ${arg};`), "        }", "");
  const last = model.replies.length - 1;
  lines.push(`        private ${q}Reply replyOf(String target) {`, "            return switch (target) {");
  model.replies.forEach((reply, index) => lines.push(`                ${index === last ? "default" : `case ${quote(reply.target)}`} -> ${construct(reply)};`));
  lines.push("            };", "        }");
  lines.push("", "        @Override", `        ${modifier} ${q}Reply accepted(${validator}.Input input, ${tail}) {`, `            noteCall("accepted", ${passed});`, "            this.input = input;", "            return replyOf(select);", "        }");
  const callbacks: Array<[Reply, string]> = [[model.rejected, "rejected"], ...model.rules.map((rule): [Reply, string] => [rule.reply, rule.method])];
  for (const [reply, method] of callbacks) {
    lines.push("", "        @Override", `        ${modifier} ${q}${reply.record} ${method}(${tail}) {`, `            noteCall(${quote(reply.target)}, ${passed});`, `            return ${construct(reply)};`, "        }");
  }
  return lines;
}

/** The helpers and the tests of the replies, which both platforms share. `respond` runs the handler on a case, and `status` and `headers` read a response of it. */
function replyTests(spec: Spec, model: Model, answered: Set<string>, read: { status: string; headers: string }): string[] {
  const features = featuresOf(spec);
  const given = defaultResponse(spec);
  const lines = [
    "    private static String sentOf(JsonNode entry) {",
    '        return entry.has("select") ? entry.get("select").stringValue() : entry.get("response").stringValue();',
    "    }",
    "",
    "    private static JsonNode caseOf(String target) {",
    '        for (JsonNode entry : REQUESTS.get("cases").values()) {',
    "            if (sentOf(entry).equals(target)) {",
    "                return entry;",
    "            }",
    "        }",
    '        throw new IllegalStateException("no case for " + target);',
    "    }",
    "",
    "    private static Recorder recorderOf(JsonNode entry) {",
    "        Recorder recorder = new Recorder();",
    "        recorder.select = sentOf(entry);",
    ...(features.given ? ['        recorder.status = entry.get("status").intValue();'] : []),
    "        return recorder;",
    "    }",
    "",
    "    private static Map<String, String> headersOf(String target) {",
    "        Map<String, String> headers = new HashMap<>();",
    "        if (CONTENT_TYPES.containsKey(target)) {",
    '            headers.put("content-type", CONTENT_TYPES.get(target));',
    "        }",
    ...(features.headers
      ? [
          '        for (Map.Entry<String, JsonNode> value : REQUESTS.path("headers").path(target).properties()) {',
          `            headers.put(value.getKey(), ${features.nonText ? "value.getValue().isString() ? value.getValue().stringValue() : MAPPER.writeValueAsString(value.getValue())" : "value.getValue().stringValue()"});`,
          "        }",
        ]
      : []),
    "        return headers;",
    "    }",
  ];
  const headers = responsesOf(spec).flatMap(({ target, def }) => (answered.has(target) ? (def.headers ?? []).map((entry) => ({ target, entry })) : []));
  const group = (required: boolean): { source: string; rows: string[] } => ({
    source: required ? "requiredHeaders" : "optionalHeaders",
    rows: headers.filter(({ entry }) => entry.required === required).map(({ target, entry }) => `Arguments.of(${quote(target)}, ${quote(entry.name)})`),
  });
  for (const { source, rows } of [group(true), group(false)]) {
    if (rows.length === 0) continue;
    const required = source === "requiredHeaders";
    lines.push("", `    static Stream<Arguments> ${source}() {`, "        return Stream.of(", ...rows.map((row, index) => `            ${row}${index < rows.length - 1 ? "," : ""}`), "        );", "    }", "");
    lines.push('    @ParameterizedTest(name = "{0} without {1}")', `    @MethodSource(${quote(source)})`, `    void ${required ? "throwsForReplyWithoutRequiredHeader" : "answersWithoutOptionalHeader"}(String target, String header) throws IOException {`);
    lines.push("        JsonNode entry = caseOf(target);", "        Recorder handler = recorderOf(entry);", "        handler.leftTarget = target;", "        handler.leftName = header;");
    if (required) {
      lines.push("        IllegalArgumentException thrown = assertThrows(IllegalArgumentException.class, () -> respond(handler, entry));", "        assertTrue(thrown.getMessage().contains(header), header);");
    } else {
      lines.push("        Map<String, String> expected = headersOf(target);", "        expected.remove(header);", `        assertEquals(expected, ${read.headers.replace("RESPONSE", "respond(handler, entry)")}, header);`);
    }
    lines.push("    }");
  }
  if (given && answered.has(given.name)) {
    lines.push("", '    @ParameterizedTest(name = "status {0}")', "    @ValueSource(ints = {100, 599})", "    void answersDefaultReplyWithItsStatus(int status) throws IOException {");
    lines.push(`        JsonNode entry = caseOf(${quote(given.name)});`, "        Recorder handler = recorderOf(entry);", "        handler.status = status;", `        assertEquals(status, ${read.status.replace("RESPONSE", "respond(handler, entry)")});`, "    }");
    lines.push("", '    @ParameterizedTest(name = "status {0}")', "    @ValueSource(ints = {99, 600})", "    void throwsForDefaultReplyWithStatusOutsideRange(int status) {");
    lines.push(`        JsonNode entry = caseOf(${quote(given.name)});`, "        Recorder handler = recorderOf(entry);", "        handler.status = status;", "        IllegalArgumentException thrown = assertThrows(IllegalArgumentException.class, () -> respond(handler, entry));", "        assertTrue(thrown.getMessage().contains(String.valueOf(status)), String.valueOf(status));", "    }");
  }
  return lines;
}

/** The tests of the replies and the helper that runs the handler on a case, for the test class of the Azure Functions handler. */
function azureReplyTests(spec: Spec, model: Model, answered: Set<string>): string[] {
  const tests = replyTests(spec, model, answered, { status: "RESPONSE.getStatusCode()", headers: "((FakeResponse) RESPONSE).headers()" });
  const respond = [
    "    private static HttpResponseMessage respond(Recorder recorder, JsonNode entry) {",
    '        JsonNode wire = entry.get("request");',
    '        JsonNode text = wire.get("body");',
    `        Optional<${model.wire}> body = text.isNull() ? Optional.empty() : Optional.of(${hasBytesBody(spec) ? "bytesOf(wire)" : "text.stringValue()"});`,
    `        FakeRequest request = new FakeRequest(map(wire.get("header"), false, false), map(wire.get("query"), false, false), body${hasStyles(spec) ? ', uriOf(wire.get("query"))' : ""});`,
    `        return ${model.owner}.handle(request, map(wire.get("path"), false, false), CONTEXT, recorder);`,
    "    }",
    "",
  ];
  return [...tests, "", ...(tests.some((line) => line.includes("respond(")) ? respond : [])];
}

/** The texts of a query value in a request case: the list of a repeated name, else the one text. */
const TEXTS_OF = [
  "    private static List<String> textsOf(JsonNode value) {",
  "        List<String> texts = new ArrayList<>();",
  "        if (value.isArray()) {",
  "            for (JsonNode text : value.values()) {",
  "                texts.add(text.stringValue());",
  "            }",
  "        } else {",
  "            texts.add(value.stringValue());",
  "        }",
  "        return texts;",
  "    }",
];

/** The bytes of the body of a request case: the bytes that the case marks, else the UTF-8 bytes of its text. */
const BYTES_OF = [
  "    private static byte[] bytesOf(JsonNode request) {",
  '        String text = request.get("body").stringValue();',
  '        return request.has("bytes") ? Base64.getDecoder().decode(text) : text.getBytes(StandardCharsets.UTF_8);',
  "    }",
];

/** The imports that the tests of replies add to a test class. */
function replyImports(spec: Spec, answered: Set<string>): { statics: string[]; classes: string[] } {
  const features = featuresOf(spec);
  const fallback = defaultResponse(spec);
  const given = fallback !== undefined && answered.has(fallback.name);
  const headers = responsesOf(spec).some(({ target, def }) => answered.has(target) && def.headers !== undefined);
  return {
    statics: [...(given || headers ? ["assertThrows"] : [])],
    classes: ["java.util.HashMap", ...(features.headers ? ["java.util.LinkedHashMap"] : []), ...(given ? ["org.junit.jupiter.params.provider.ValueSource"] : [])],
  };
}

function lambdaTestFile(spec: Spec, hasAccepted: boolean, answered: Set<string>): GeneratedFile {
  const model = names(spec, "AwsLambda");
  const { validator, owner } = model;
  const testClass = `${owner}Test`;
  const replies = hasReplies(spec);
  const features = featuresOf(spec);
  const added = replies ? replyImports(spec, answered) : { statics: [], classes: [] };
  // The tests on the body of the accepted request need an accepted case to start from.
  const hasBody = spec.locations.includes("body") && hasAccepted;
  const styles = hasStyles(spec);
  const cookies = spec.locations.includes("cookie");
  const bytes = hasBytesBody(spec);
  const forms = bodyForms(spec);
  const written = forms.text || forms.binary;
  const w = new CodeWriter();
  w.line(header(spec));
  w.line(`package ${PACKAGE};`);
  w.line();
  for (const name of ["assertEquals", "assertNotNull", "assertNull", "assertSame", "assertTrue", ...(forms.binary ? ["assertArrayEquals"] : []), ...added.statics].sort()) w.line(`import static org.junit.jupiter.api.Assertions.${name};`);
  w.line();
  sortedImports(w, [
    ...added.classes,
    "com.amazonaws.services.lambda.runtime.Context",
    "java.io.ByteArrayInputStream",
    "java.io.ByteArrayOutputStream",
    "java.io.IOException",
    "java.io.InputStream",
    "java.io.UncheckedIOException",
    "java.lang.reflect.Proxy",
    "java.nio.charset.StandardCharsets",
    "java.util.ArrayList",
    "java.util.Base64",
    "java.util.List",
    "java.util.Locale",
    "java.util.Map",
    "java.util.stream.Stream",
    "org.junit.jupiter.api.DisplayName",
    "org.junit.jupiter.api.Test",
    "org.junit.jupiter.params.ParameterizedTest",
    "org.junit.jupiter.params.provider.Arguments",
    "org.junit.jupiter.params.provider.MethodSource",
    ...(styles ? ["java.net.URLEncoder"] : []),
    ...(bytes && hasBody ? ["java.util.Arrays"] : []),
    ...(styles || cookies ? ["tools.jackson.databind.node.ArrayNode"] : []),
    ...MAPPER_IMPORTS,
  ]);
  w.line(`class ${testClass} {`);
  w.block(MAPPER);
  w.line("    private static final JsonNode REQUESTS = loadRequests();");
  w.line("    private static final Context CONTEXT =");
  w.line("        (Context) Proxy.newProxyInstance(Context.class.getClassLoader(), new Class<?>[] {Context.class}, (proxy, method, arguments) -> null);");
  if (replies || features.typed) w.block(contentTypeMap(spec));
  w.line();
  if (replies) {
    w.line(`    private static final class Recorder extends ${owner} {`);
    w.block(replyRecorder(spec, model, "lambda"));
  } else {
    w.line(`    private static final class Recorder extends ${owner} {`);
    w.line("        final List<String> calls = new ArrayList<>();");
    w.line(`        ${validator}.Input input;`);
    w.line("        JsonNode event;");
    w.line("        Context context;");
    w.line();
    w.line("        private <T> T answer(String call, Class<T> type, JsonNode event, Context context) {");
    w.line("            calls.add(call);");
    w.line("            this.event = event;");
    w.line("            this.context = context;");
    w.line('            return MAPPER.treeToValue(REQUESTS.get("responses").get(call), type);');
    w.line("        }");
    w.block(recorderMethods(spec, model, "lambda"));
  }
  w.line("    }");
  w.line();
  w.block(LOAD_REQUESTS(spec, testClass));
  w.line();
  w.block(eachCaseTwice('" payload 2.0"', "true", '" payload 1.0"', "false"));
  w.line();
  w.block([
    '    @ParameterizedTest(name = "{0}", allowZeroInvocations = true)',
    '    @MethodSource("requests")',
    "    void answersRequest(String name, JsonNode entry, boolean v2) throws IOException {",
    replies ? "        Recorder handler = recorderOf(entry);" : "        Recorder handler = new Recorder();",
    '        ObjectNode event = event(entry.get("request"), entry.has("base64"), v2);',
    '        String call = entry.get("response").stringValue();',
    replies ? '        assertAnswer(name, handler, send(handler, event), entry.get("status").intValue(), call, sentOf(entry), event);' : '        assertAnswer(name, handler, send(handler, event), entry.get("status").intValue(), call, event);',
    '        if (call.equals("accepted")) {',
    `            ${validator}.Input expected = ${validator}.check(entry.get("input")).input();`,
    "            assertNotNull(expected, name);",
    "            assertEquals(expected, handler.input, name);",
    "        } else {",
    "            assertNull(handler.input, name);",
    "        }",
    "    }",
  ]);
  if (replies) {
    const tests = replyTests(spec, model, answered, { status: 'RESPONSE.get("statusCode").intValue()', headers: 'headerTexts(RESPONSE.get("headers"))' });
    w.line();
    w.block(tests);
    if (tests.some((line) => line.includes("respond("))) {
      w.line();
      w.block([
        "    private static JsonNode respond(Recorder handler, JsonNode entry) throws IOException {",
        '        return send(handler, event(entry.get("request"), false, false));',
        "    }",
      ]);
    }
    w.line();
    w.block([
      "    private static Map<String, String> headerTexts(JsonNode headers) {",
      "        Map<String, String> texts = new HashMap<>();",
      "        for (Map.Entry<String, JsonNode> header : headers.properties()) {",
      "            texts.put(header.getKey(), header.getValue().stringValue());",
      "        }",
      "        return texts;",
      "    }",
    ]);
  }
  if (hasBody) {
    const rejected = spec.output.rejected.status;
    w.line();
    // Both payload versions carry a Base64 body in `body` and `isBase64Encoded`, so version 2.0 shows how the handler reads it.
    w.block([
      "    static Stream<Arguments> undecodableBodies() {",
      "        List<Arguments> arguments = new ArrayList<>();",
      `        for (String text : List.of(${isBinaryBody(spec) ? '"*"' : '"*", "/w=="'})) {`,
      '            arguments.add(Arguments.of("Base64 text " + text, text));',
      "        }",
      "        return arguments.stream();",
      "    }",
      "",
      '    @ParameterizedTest(name = "{0}")',
      '    @MethodSource("undecodableBodies")',
      `    void answersRejectedFor${isBinaryBody(spec) ? "MalformedBase64Body" : "Base64BodyThatIsNotText"}(String name, String text) throws IOException {`,
      "        assertRejected(name, withBase64Body(text));",
      "    }",
      "",
      "    @Test",
      "    void answersRejectedForBase64BodyWithoutPadding() throws IOException {",
      ...(bytes
        ? [
            "        byte[] bytes = bytesOf(acceptedRequest());",
            "        while (bytes.length % 3 == 0) {",
            "            bytes = Arrays.copyOf(bytes, bytes.length + 1);",
            "        }",
            "        String unpadded = Base64.getEncoder().withoutPadding().encodeToString(bytes);",
          ]
        : [
            '        String text = acceptedRequest().get("body").stringValue();',
            "        while (text.getBytes(StandardCharsets.UTF_8).length % 3 == 0) {",
            '            text += " ";',
            "        }",
            "        String unpadded = Base64.getEncoder().withoutPadding().encodeToString(text.getBytes(StandardCharsets.UTF_8));",
          ]),
      '        assertRejected("Base64 text without padding", withBase64Body(unpadded));',
      "    }",
      "",
      "    private static JsonNode acceptedRequest() {",
      '        for (JsonNode entry : REQUESTS.get("cases").values()) {',
      '            if (entry.get("response").stringValue().equals("accepted")) {',
      '                return entry.get("request");',
      "            }",
      "        }",
      '        throw new IllegalStateException("no accepted request");',
      "    }",
      "",
      "    private static ObjectNode withBase64Body(String text) {",
      "        ObjectNode event = event(acceptedRequest(), false, true);",
      '        event.put("body", text);',
      '        event.put("isBase64Encoded", true);',
      "        return event;",
      "    }",
      "",
      "    private static void assertRejected(String name, ObjectNode event) throws IOException {",
      "        Recorder handler = new Recorder();",
      `        assertAnswer(name, handler, send(handler, event), ${rejected}, "rejected", ${replies ? '"rejected", ' : ""}event);`,
      "        assertNull(handler.input, name);",
      "    }",
      ...(hasFormBody(spec)
        ? [
            "",
            "    @Test",
            "    void answersRejectedForBytesThatAreNotUtf8InAField() throws IOException {",
            "        ByteArrayOutputStream bytes = new ByteArrayOutputStream();",
            '        bytes.writeBytes((acceptedRequest().get("body").stringValue() + "&apitool_extra=").getBytes(StandardCharsets.UTF_8));',
            "        bytes.write(0xFF);",
            '        assertRejected("bytes that fail to decode as UTF-8 in a field", withBase64Body(Base64.getEncoder().encodeToString(bytes.toByteArray())));',
            "    }",
          ]
        : []),
    ]);
  }
  if (written) {
    w.line();
    w.block(
      assertBodyMethod(spec, "JsonNode response", ['        String body = response.get("body").stringValue();'], {
        binary: ['        assertTrue(response.get("isBase64Encoded").booleanValue(), name);', '        assertArrayEquals(Base64.getDecoder().decode(expected.stringValue()), Base64.getDecoder().decode(body), name);'],
        text: ['        assertEquals(expected.stringValue(), body, name);'],
        json: ['        assertTrue(sameJson(expected, MAPPER.readTree(body)), name);'],
      }),
    );
  }
  w.line();
  w.block([
    "    private static JsonNode send(Recorder handler, ObjectNode event) throws IOException {",
    "        ByteArrayOutputStream output = new ByteArrayOutputStream();",
    "        handler.handleRequest(new ByteArrayInputStream(MAPPER.writeValueAsBytes(event)), output, CONTEXT);",
    "        return MAPPER.readTree(output.toByteArray());",
    "    }",
    "",
    `    private static void assertAnswer(String name, Recorder handler, JsonNode response, int status, String call, ${replies ? "String sent, " : ""}ObjectNode event) {`,
    '        assertEquals(status, response.get("statusCode").intValue(), name);',
    ...(replies
      ? [
          '        assertEquals(headersOf(sent), headerTexts(response.get("headers")), name);',
          ...(features.bodiless
            ? [
                '        JsonNode expected = REQUESTS.get("responses").get(sent);',
                "        if (expected == null) {",
                '            assertEquals("", response.get("body").stringValue(), name);',
                "        } else {",
                written ? `            ${assertBodyCall(spec, "name, response", "expected", "sent")}` : '            assertTrue(sameJson(expected, MAPPER.readTree(response.get("body").stringValue())), name);',
                "        }",
              ]
            : [written ? `        ${assertBodyCall(spec, "name, response", 'REQUESTS.get("responses").get(sent)', "sent")}` : '        assertTrue(sameJson(REQUESTS.get("responses").get(sent), MAPPER.readTree(response.get("body").stringValue())), name);']),
        ]
      : [
          `        assertEquals(${features.typed ? "CONTENT_TYPES.get(call)" : '"application/json"'}, response.get("headers").get("content-type").stringValue(), name);`,
          written ? `        ${assertBodyCall(spec, "name, response", 'REQUESTS.get("responses").get(call)', "call")}` : '        assertTrue(sameJson(REQUESTS.get("responses").get(call), MAPPER.readTree(response.get("body").stringValue())), name);',
        ]),
    "        assertEquals(List.of(call), handler.calls, name);",
    "        assertEquals(event, handler.event, name);",
    "        assertSame(CONTEXT, handler.context, name);",
    "    }",
    "",
    ...(bytes ? [...BYTES_OF, ""] : []),
    "    /** Payload 1.0 sends null for what is empty; payload 2.0 leaves it out and lower-cases header names. */",
    "    private static ObjectNode event(JsonNode request, boolean base64, boolean v2) {",
    "        ObjectNode event = MAPPER.createObjectNode();",
    "        if (v2) {",
    '            event.put("version", "2.0");',
    "        }",
    '        putMap(event, "pathParameters", request.get("path"), v2, false);',
    styles ? '        putQuery(event, request.get("query"), v2);' : '        putMap(event, "queryStringParameters", request.get("query"), v2, false);',
    cookies ? '        putHeaders(event, request.get("header"), v2);' : '        putMap(event, "headers", request.get("header"), v2, v2);',
    ...(bytes ? ['        boolean encoded = base64 || request.has("bytes");'] : []),
    '        JsonNode body = request.get("body");',
    "        if (body.isNull()) {",
    "            if (!v2) {",
    '                event.putNull("body");',
    "            }",
    ...(bytes
      ? [
          "        } else if (encoded) {",
          '            event.put("body", Base64.getEncoder().encodeToString(bytesOf(request)));',
          "        } else {",
          '            event.put("body", body.stringValue());',
          "        }",
          "        if (encoded || !v2) {",
          '            event.put("isBase64Encoded", encoded);',
          "        }",
        ]
      : [
          "        } else if (base64) {",
          '            event.put("body", Base64.getEncoder().encodeToString(body.stringValue().getBytes(StandardCharsets.UTF_8)));',
          "        } else {",
          '            event.put("body", body.stringValue());',
          "        }",
          "        if (base64 || !v2) {",
          '            event.put("isBase64Encoded", base64);',
          "        }",
        ]),
    "        return event;",
    "    }",
    "",
    ...(cookies
      ? [
          '    /** Payload 2.0 takes the {@code Cookie} header out of the headers and gives its parts, split at ";", as {@code cookies}. */',
          "    private static void putHeaders(ObjectNode event, JsonNode header, boolean v2) {",
          "        ObjectNode rest = MAPPER.createObjectNode();",
          "        for (Map.Entry<String, JsonNode> item : header.properties()) {",
          '            if (v2 && item.getKey().equalsIgnoreCase("cookie")) {',
          '                ArrayNode parts = event.putArray("cookies");',
          '                for (String part : item.getValue().stringValue().split(";")) {',
          "                    parts.add(part);",
          "                }",
          "            } else {",
          "                rest.set(item.getKey(), item.getValue());",
          "            }",
          "        }",
          '        putMap(event, "headers", rest, v2, v2);',
          "    }",
          "",
        ]
      : []),
    "    private static void putMap(ObjectNode event, String key, JsonNode items, boolean v2, boolean lowerCase) {",
    "        if (items.size() == 0) {",
    "            if (!v2) {",
    "                event.putNull(key);",
    "            }",
    "            return;",
    "        }",
    "        ObjectNode map = event.putObject(key);",
    "        for (Map.Entry<String, JsonNode> item : items.properties()) {",
    "            map.put(lowerCase ? item.getKey().toLowerCase(Locale.ROOT) : item.getKey(), item.getValue().stringValue());",
    "        }",
    "    }",
    "",
    ...(styles
      ? [
          "    /** Payload 1.0 gives the last text of each name beside the list of every text; payload 2.0 joins the texts of a name with commas and keeps the query text. */",
          "    private static void putQuery(ObjectNode event, JsonNode query, boolean v2) {",
          "        ObjectNode last = MAPPER.createObjectNode();",
          "        ObjectNode lists = MAPPER.createObjectNode();",
          "        List<String> parts = new ArrayList<>();",
          "        for (Map.Entry<String, JsonNode> item : query.properties()) {",
          "            List<String> texts = textsOf(item.getValue());",
          '            last.put(item.getKey(), v2 ? String.join(",", texts) : texts.get(texts.size() - 1));',
          "            ArrayNode list = lists.putArray(item.getKey());",
          "            for (String text : texts) {",
          "                list.add(text);",
          '                parts.add(URLEncoder.encode(item.getKey(), StandardCharsets.UTF_8) + "=" + URLEncoder.encode(text, StandardCharsets.UTF_8));',
          "            }",
          "        }",
          "        if (v2) {",
          "            if (!last.isEmpty()) {",
          '                event.set("queryStringParameters", last);',
          "            }",
          '            event.put("rawQueryString", String.join("&", parts));',
          "        } else if (last.isEmpty()) {",
          '            event.putNull("queryStringParameters");',
          '            event.putNull("multiValueQueryStringParameters");',
          "        } else {",
          '            event.set("queryStringParameters", last);',
          '            event.set("multiValueQueryStringParameters", lists);',
          "        }",
          "    }",
          "",
          ...TEXTS_OF,
          "",
        ]
      : []),
  ]);
  w.block(SAME_JSON);
  w.line("}");
  return w.file(`test/java/${PACKAGE_PATH}/${testClass}.java`);
}

function azureTestFile(spec: Spec, answered: Set<string>): GeneratedFile {
  const model = names(spec, "AzureFunctions");
  const { validator, owner } = model;
  const testClass = `${owner}Test`;
  const replies = hasReplies(spec);
  const features = featuresOf(spec);
  const added = replies ? replyImports(spec, answered) : { statics: [], classes: [] };
  const styles = hasStyles(spec);
  const bytes = hasBytesBody(spec);
  const forms = bodyForms(spec);
  const written = forms.text || forms.binary;
  const w = new CodeWriter();
  w.line(header(spec));
  w.line(`package ${PACKAGE};`);
  w.line();
  for (const name of ["assertEquals", "assertNotNull", "assertNull", "assertSame", "assertTrue", ...(forms.binary ? ["assertArrayEquals"] : []), ...added.statics].sort()) w.line(`import static org.junit.jupiter.api.Assertions.${name};`);
  w.line();
  sortedImports(w, [
    ...(styles || bytes ? ["java.nio.charset.StandardCharsets"] : []),
    ...(styles ? ["java.net.URLEncoder"] : []),
    ...(bytes || forms.binary ? ["java.util.Base64"] : []),
    ...added.classes.filter((name) => name !== "java.util.HashMap"),
    "com.microsoft.azure.functions.ExecutionContext",
    "com.microsoft.azure.functions.HttpMethod",
    "com.microsoft.azure.functions.HttpRequestMessage",
    "com.microsoft.azure.functions.HttpResponseMessage",
    "com.microsoft.azure.functions.HttpStatus",
    "com.microsoft.azure.functions.HttpStatusType",
    "java.io.IOException",
    "java.io.InputStream",
    "java.io.UncheckedIOException",
    "java.net.URI",
    "java.util.ArrayList",
    "java.util.HashMap",
    "java.util.LinkedHashMap",
    "java.util.List",
    "java.util.Locale",
    "java.util.Map",
    "java.util.Optional",
    "java.util.logging.Logger",
    "java.util.stream.Stream",
    "org.junit.jupiter.api.DisplayName",
    "org.junit.jupiter.api.Test",
    "org.junit.jupiter.params.ParameterizedTest",
    "org.junit.jupiter.params.provider.Arguments",
    "org.junit.jupiter.params.provider.MethodSource",
    ...MAPPER_IMPORTS,
  ]);
  const request = `HttpRequestMessage<Optional<${model.wire}>> request`;
  w.line(`class ${testClass} {`);
  w.block(MAPPER);
  w.line("    private static final JsonNode REQUESTS = loadRequests();");
  w.line("    private static final ExecutionContext CONTEXT = new FakeContext();");
  if (replies || features.typed) w.block(contentTypeMap(spec));
  w.line();
  w.block([
    `    private static final class FakeRequest implements HttpRequestMessage<Optional<${model.wire}>> {`,
    "        private final Map<String, String> headers;",
    "        private final Map<String, String> query;",
    `        private final Optional<${model.wire}> body;`,
    ...(styles ? ["        private final URI uri;"] : []),
    "",
    `        FakeRequest(Map<String, String> headers, Map<String, String> query, Optional<${model.wire}> body${styles ? ", URI uri" : ""}) {`,
    "            this.headers = headers;",
    "            this.query = query;",
    "            this.body = body;",
    ...(styles ? ["            this.uri = uri;"] : []),
    "        }",
    "",
    "        @Override",
    "        public URI getUri() {",
    styles ? "            return uri;" : `            return URI.create("http://localhost/api/" + ${owner}.ROUTE);`,
    "        }",
    "",
    "        @Override",
    "        public HttpMethod getHttpMethod() {",
    `            return HttpMethod.${spec.method};`,
    "        }",
    "",
    "        @Override",
    "        public Map<String, String> getHeaders() {",
    "            return headers;",
    "        }",
    "",
    "        @Override",
    "        public Map<String, String> getQueryParameters() {",
    "            return query;",
    "        }",
    "",
    "        @Override",
    `        public Optional<${model.wire}> getBody() {`,
    "            return body;",
    "        }",
    "",
    "        @Override",
    "        public HttpResponseMessage.Builder createResponseBuilder(HttpStatus status) {",
    "            return new FakeBuilder(status);",
    "        }",
    "",
    "        @Override",
    "        public HttpResponseMessage.Builder createResponseBuilder(HttpStatusType status) {",
    "            return new FakeBuilder(status);",
    "        }",
    "    }",
    "",
    "    private static final class FakeBuilder implements HttpResponseMessage.Builder {",
    "        private HttpStatusType status;",
    "        private final Map<String, String> headers = new HashMap<>();",
    "        private Object body;",
    "",
    "        FakeBuilder(HttpStatusType status) {",
    "            this.status = status;",
    "        }",
    "",
    "        @Override",
    "        public HttpResponseMessage.Builder status(HttpStatusType status) {",
    "            this.status = status;",
    "            return this;",
    "        }",
    "",
    "        @Override",
    "        public HttpResponseMessage.Builder header(String key, String value) {",
    "            headers.put(key, value);",
    "            return this;",
    "        }",
    "",
    "        @Override",
    "        public HttpResponseMessage.Builder body(Object body) {",
    "            this.body = body;",
    "            return this;",
    "        }",
    "",
    "        @Override",
    "        public HttpResponseMessage build() {",
    "            return new FakeResponse(status, headers, body);",
    "        }",
    "    }",
    "",
    "    private record FakeResponse(HttpStatusType status, Map<String, String> headers, Object body) implements HttpResponseMessage {",
    "        @Override",
    "        public HttpStatusType getStatus() {",
    "            return status;",
    "        }",
    "",
    "        @Override",
    "        public String getHeader(String key) {",
    "            return headers.get(key);",
    "        }",
    "",
    "        @Override",
    "        public Object getBody() {",
    "            return body;",
    "        }",
    "    }",
    "",
    "    private static final class FakeContext implements ExecutionContext {",
    "        @Override",
    "        public Logger getLogger() {",
    '            return Logger.getLogger("apitool.test");',
    "        }",
    "",
    "        @Override",
    "        public String getInvocationId() {",
    '            return "invocation";',
    "        }",
    "",
    "        @Override",
    "        public String getFunctionName() {",
    '            return "function";',
    "        }",
    "    }",
    "",
  ]);
  if (replies) {
    w.line(`    private static final class Recorder implements ${owner}.Responses {`);
    w.block(replyRecorder(spec, model, "azure"));
  } else {
    w.block([
      `    private static final class Recorder implements ${owner}.Responses {`,
      "        final List<String> calls = new ArrayList<>();",
      `        ${validator}.Input input;`,
      `        HttpRequestMessage<Optional<${model.wire}>> request;`,
      "        ExecutionContext context;",
      "",
      `        private <T> T answer(String call, Class<T> type, ${request}, ExecutionContext context) {`,
      "            calls.add(call);",
      "            this.request = request;",
      "            this.context = context;",
      '            return MAPPER.treeToValue(REQUESTS.get("responses").get(call), type);',
      "        }",
    ]);
    w.block(recorderMethods(spec, model, "azure"));
  }
  w.line("    }");
  w.line();
  w.block(LOAD_REQUESTS(spec, testClass));
  w.line();
  w.block([
    ...eachCaseTwice('" as written"', "false", '" lower-cased headers and nothing for what is empty"', "true"),
    "",
    '    @ParameterizedTest(name = "{0}", allowZeroInvocations = true)',
    '    @MethodSource("requests")',
    "    void answersRequest(String name, JsonNode entry, boolean sparse) {",
    '        JsonNode wire = entry.get("request");',
    '        JsonNode text = wire.get("body");',
    `        Optional<${model.wire}> body = text.isNull() ? (sparse ? null : Optional.empty()) : Optional.of(${hasBytesBody(spec) ? "bytesOf(wire)" : "text.stringValue()"});`,
    `        FakeRequest request = new FakeRequest(map(wire.get("header"), sparse, sparse), map(wire.get("query"), sparse, false), body${styles ? ', uriOf(wire.get("query"))' : ""});`,
    replies ? "        Recorder recorder = recorderOf(entry);" : "        Recorder recorder = new Recorder();",
    `        HttpResponseMessage response = ${owner}.handle(request, map(wire.get("path"), sparse, false), CONTEXT, recorder);`,
    '        String call = entry.get("response").stringValue();',
    '        assertEquals(entry.get("status").intValue(), response.getStatusCode(), name);',
    ...(replies
      ? [
          '        assertEquals(headersOf(sentOf(entry)), ((FakeResponse) response).headers(), name);',
          ...(features.bodiless
            ? [
                '        JsonNode sample = REQUESTS.get("responses").get(sentOf(entry));',
                "        if (sample == null) {",
                "            assertNull(response.getBody(), name);",
                "        } else {",
                written ? `            ${assertBodyCall(spec, "name, response", "sample", "sentOf(entry)")}` : "            assertTrue(sameJson(sample, MAPPER.readTree((String) response.getBody())), name);",
                "        }",
              ]
            : [written ? `        ${assertBodyCall(spec, "name, response", 'REQUESTS.get("responses").get(sentOf(entry))', "sentOf(entry)")}` : '        assertTrue(sameJson(REQUESTS.get("responses").get(sentOf(entry)), MAPPER.readTree((String) response.getBody())), name);']),
        ]
      : [
          `        assertEquals(${features.typed ? "CONTENT_TYPES.get(call)" : '"application/json"'}, response.getHeader("content-type"), name);`,
          written ? `        ${assertBodyCall(spec, "name, response", 'REQUESTS.get("responses").get(call)', "call")}` : '        assertTrue(sameJson(REQUESTS.get("responses").get(call), MAPPER.readTree((String) response.getBody())), name);',
        ]),
    "        assertEquals(List.of(call), recorder.calls, name);",
    "        assertSame(request, recorder.request, name);",
    "        assertSame(CONTEXT, recorder.context, name);",
    '        if (call.equals("accepted")) {',
    `            ${validator}.Input expected = ${validator}.check(entry.get("input")).input();`,
    "            assertNotNull(expected, name);",
    "            assertEquals(expected, recorder.input, name);",
    "        } else {",
    "            assertNull(recorder.input, name);",
    "        }",
    "    }",
    "",
    "    @Test",
    '    @DisplayName("routes the path of the spec")',
    "    void routeIsPathOfSpec() {",
    `        assertEquals(${quote(routeOf(spec))}, ${owner}.ROUTE);`,
    "    }",
    "",
    ...(replies ? azureReplyTests(spec, model, answered) : []),
    ...(written
      ? [
          ...assertBodyMethod(spec, "HttpResponseMessage response", [], {
            binary: ["        assertArrayEquals(Base64.getDecoder().decode(expected.stringValue()), (byte[]) response.getBody(), name);"],
            text: ["        assertEquals(expected.stringValue(), response.getBody(), name);"],
            json: ["        assertTrue(sameJson(expected, MAPPER.readTree((String) response.getBody())), name);"],
          }),
          "",
        ]
      : []),
    ...(bytes ? [...BYTES_OF, ""] : []),
    "    private static Map<String, String> map(JsonNode items, boolean nullWhenEmpty, boolean lowerCase) {",
    "        if (nullWhenEmpty && items.size() == 0) {",
    "            return null;",
    "        }",
    "        Map<String, String> map = new LinkedHashMap<>();",
    "        for (Map.Entry<String, JsonNode> item : items.properties()) {",
    ...(styles
      ? [
          "            List<String> texts = textsOf(item.getValue());",
          "            map.put(lowerCase ? item.getKey().toLowerCase(Locale.ROOT) : item.getKey(), texts.get(texts.size() - 1));",
        ]
      : ["            map.put(lowerCase ? item.getKey().toLowerCase(Locale.ROOT) : item.getKey(), item.getValue().stringValue());"]),
    "        }",
    "        return map;",
    "    }",
    "",
    ...(styles
      ? [
          ...TEXTS_OF,
          "",
          "    private static URI uriOf(JsonNode query) {",
          "        List<String> parts = new ArrayList<>();",
          "        for (Map.Entry<String, JsonNode> item : query.properties()) {",
          "            for (String text : textsOf(item.getValue())) {",
          '                parts.add(URLEncoder.encode(item.getKey(), StandardCharsets.UTF_8) + "=" + URLEncoder.encode(text, StandardCharsets.UTF_8));',
          "            }",
          "        }",
          `        return URI.create("http://localhost/api/" + ${owner}.ROUTE + (parts.isEmpty() ? "" : "?" + String.join("&", parts)));`,
          "    }",
          "",
        ]
      : []),
  ]);
  w.block(SAME_JSON);
  w.line("}");
  return w.file(`test/java/${PACKAGE_PATH}/${testClass}.java`);
}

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
function bytesExpression(forms: { json: boolean; text: boolean; binary: boolean }, value: string): string {
  const single = { binary: `(byte[]) ${value}`, text: `((String) ${value}).getBytes(StandardCharsets.UTF_8)`, json: `MAPPER.writeValueAsBytes(${value})` };
  const present = (["binary", "text", "json"] as const).filter((form) => forms[form]);
  return present.length === 1 ? single[present[0] as "json"] : `bodyBytes(${value})`;
}

/** The method that gives the bytes of a body where the bodies take more than one form: bytes as they are, text in UTF-8, and any other value as JSON. */
function bodyBytesMethod(forms: { json: boolean; text: boolean; binary: boolean }): string[] {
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

function googleFile(spec: Spec): GeneratedFile {
  const model = names(spec, "GoogleCloudFunctions");
  const { validator, owner } = model;
  const replies = hasReplies(spec);
  const features = featuresOf(spec);
  const styles = stylesOf(spec);
  const hasBody = spec.locations.includes("body");
  const hasHeaderItems = itemsOf(spec, "header").length > 0;
  const hasHeader = hasHeaderItems || hasMultipart(spec);
  const hasCookie = itemsOf(spec, "cookie").length > 0;
  const root = rootItem(spec) !== undefined;
  // The empty object fails a required item as a missing body does, so no branch gives it.
  const requiredBody = itemsOf(spec, "body").some((item) => item.required);
  const bytes = hasBytesBody(spec);
  const forms = bodyForms(spec);
  const hasPath = itemsOf(spec, "path").length > 0;
  const queryItems = itemsOf(spec, "query");
  const hasQuery = queryItems.length > 0;
  const textBody = hasBody && !bytes;
  const imports = new Set(["com.google.cloud.functions.HttpFunction", "com.google.cloud.functions.HttpRequest", "com.google.cloud.functions.HttpResponse", "java.io.IOException", ...MAPPER_IMPORTS]);
  if (hasHeader || hasCookie || features.headers) imports.add("java.util.Map");
  if (hasHeader || hasCookie) imports.add("java.util.List");
  if (hasCookie) for (const name of ["java.util.ArrayList", "java.util.HashMap", "java.util.List"]) imports.add(name);
  if (replies && features.headers) imports.add("java.util.LinkedHashMap");
  if (hasPath) for (const name of ["java.io.ByteArrayOutputStream", "java.util.HashMap", "java.util.Map", "java.util.regex.Matcher", "java.util.regex.Pattern"]) imports.add(name);
  if (hasPath || textBody) for (const name of ["java.nio.ByteBuffer", "java.nio.charset.CharacterCodingException", "java.nio.charset.CodingErrorAction", "java.nio.charset.StandardCharsets"]) imports.add(name);
  if (hasQuery) for (const name of ["java.net.URLDecoder", "java.nio.charset.StandardCharsets", "java.util.ArrayList", "java.util.List"]) imports.add(name);
  if (forms.text) imports.add("java.nio.charset.StandardCharsets");
  if (hasMultipart(spec)) for (const name of multipartImports(spec)) imports.add(name);
  if (isBinaryBody(spec)) imports.add("java.util.Base64");
  for (const name of styleImports(spec)) imports.add(name);

  const expression = (item: Item): string => {
    if (item.location === "cookie") return `cookies.get(${quote(item.name)})`;
    if (item.location === "header") return `headerText(request.getHeaders(), ${quote(item.name)})`;
    if (item.location === "path") return `path.get(${quote(item.name)})`;
    return `last(pairs, ${quote(item.name)})`;
  };

  const w = new CodeWriter();
  w.line(header(spec));
  w.line(`package ${PACKAGE};`);
  w.line();
  sortedImports(w, imports);
  w.line("/**");
  w.line(` * The Google Cloud Run functions handler of ${spec.endpoint}. It reads an HTTP request of the Functions Framework, decides it`);
  w.line(` * with {@link ${validator}} and answers with the response of the spec.`);
  w.line(" * Extend it, implement the callbacks, and name the subclass as the function target.");
  w.line(" */");
  w.line(`public abstract class ${owner} implements HttpFunction {`);
  w.block(MAPPER);
  w.line();
  if (replies) replyTypes(w, model);
  const noun = replies ? "reply" : "body";
  w.line(replies ? "    /** Returns the reply of one response of the spec, for an input that the validator accepts. */" : `    /** Returns the body of status ${spec.output.accepted.status}, for an input that the validator accepts. */`);
  w.line(`    protected abstract ${replies ? "Reply" : bodyType(validator, spec.output.accepted, "Accepted")} accepted(${validator}.Input input, HttpRequest request);`);
  w.line();
  w.line(`    /** Returns the ${noun} of status ${spec.output.rejected.status}, for an input that the validator rejects. */`);
  w.line(`    protected abstract ${replies ? model.rejected.record : bodyType(validator, spec.output.rejected, "Rejected")} rejected(HttpRequest request);`);
  for (const rule of model.rules) {
    w.line();
    w.line(`    /** Returns the ${noun} of status ${rule.status}, for an input that breaks the rule of this response. */`);
    w.line(`    protected abstract ${replies ? rule.reply.record : bodyType(validator, rule.def, rule.record)} ${rule.method}(HttpRequest request);`);
  }
  w.line();
  w.line("    @Override");
  w.line("    public final void service(HttpRequest request, HttpResponse response) throws IOException {");
  w.line("        ObjectNode input = MAPPER.createObjectNode();");
  if (hasPath) w.line("        Map<String, String> path = pathTexts(request.getPath());");
  w.block(itemStatements(spec, expression, "queryPairs(request)", "cookieTexts(cookieParts(request))", hasQuery));
  if (hasBody) {
    w.line("        JsonNode body = bodyOf(request);");
    w.line("        if (body != null) {");
    w.line('            input.set("body", body);');
    w.line("        }");
  }
  w.line(`        ${validator}.Checked checked = ${validator}.check(input);`);
  const callback = (method: string, args: "typed" | "plain"): string => (args === "typed" ? `${method}(checked.input(), request)` : `${method}(request)`);
  if (replies) {
    w.block(planStatements(model, callback));
    w.line("        response.setStatusCode(plan.status());");
    // A written body commits the response, so every header goes out before it.
    if (features.headers) {
      w.line("        for (Map.Entry<String, String> header : headerTexts(plan).entrySet()) {");
      w.line("            response.appendHeader(header.getKey(), header.getValue());");
      w.line("        }");
    }
    const write = ["response.appendHeader(\"content-type\", plan.type());", `response.getOutputStream().write(${bytesExpression(forms, "plan.body()")});`];
    if (features.bodiless) {
      w.line("        if (plan.type() != null) {");
      for (const line of write) w.line(`            ${line}`);
      w.line("        }");
    } else {
      for (const line of write) w.line(`        ${line}`);
    }
    w.line("    }");
    w.line();
    planMethods(w, model, features);
  } else {
    w.block(answerStatements(spec, model, callback));
    w.line("        response.setStatusCode(status);");
    w.line(`        response.appendHeader("content-type", ${features.typed ? "type" : '"application/json"'});`);
    w.line(`        response.getOutputStream().write(${bytesExpression(forms, "value")});`);
    w.line("    }");
  }
  const bodyBytes = bodyBytesMethod(forms);
  if (bodyBytes.length > 0) {
    w.line();
    w.block(bodyBytes);
  }
  if (hasPath) {
    w.line();
    w.block(pathHelpers(spec));
  }
  if (hasPath || textBody) {
    w.line();
    w.block(UTF8_TEXT);
  }
  if (hasCookie) {
    w.line();
    w.block(hasHeaderItems ? COOKIE_PARTS_GOOGLE_ITEMS : COOKIE_PARTS_GOOGLE);
    w.line();
    w.block(COOKIE_TEXTS);
  }
  if (hasHeader || hasCookie) {
    w.line();
    w.line(`    /** The first text of the first header whose name equals {@code name} without regard to ASCII case${hasHeaderItems ? "" : "; the empty text where there is none"}. */`);
    w.line("    private static String headerText(Map<String, List<String>> headers, String name) {");
    w.line("        for (Map.Entry<String, List<String>> entry : headers.entrySet()) {");
    w.line("            if (sameName(entry.getKey(), name)) {");
    w.line("                return entry.getValue().get(0);");
    w.line("            }");
    w.line("        }");
    w.line(`        return ${hasHeaderItems ? "null" : '""'};`);
    w.line("    }");
    w.line();
    w.block(SAME_NAME);
  }
  const plain = outside(spec).filter((item) => item.style === undefined);
  if (plain.some(isLiteral)) {
    w.line();
    w.block(PUT_TEXT);
  }
  if (plain.some((item) => !isLiteral(item))) {
    w.line();
    w.block(PUT_JSON);
  }
  if ((hasBody && !styles.form && !bytes) || plain.some((item) => !isLiteral(item)) || styles.read || (hasMultipart(spec) && partKinds(spec).json)) {
    w.line();
    w.block(PARSE);
  }
  const queryBlocks = hasQuery && !styles.paired ? [...(styles.form ? [] : [PAIR]), QUERY_PAIRS_GOOGLE, RAW_PAIRS] : [];
  const lastBlocks = queryItems.some((item) => item.style === undefined || item.style === "csv") ? [LAST_TEXT] : [];
  for (const block of [...styleHelpers(spec, QUERY_PAIRS_GOOGLE), ...queryBlocks, ...lastBlocks, ...(hasMultipart(spec) ? multipartBlocks(spec, styles.read) : [])]) {
    w.line();
    w.block(block);
  }
  if (hasBody) {
    w.line();
    const read = "        byte[] bytes = request.getInputStream().readAllBytes();";
    if (bytes) {
      w.block([
        hasMultipart(spec)
          ? "    /** The fields of the multipart body; null when the body cannot be read, a request without a body included. */"
          : "    /** The Base64 text of the bytes of the body; null for a request without a body. */",
        "    private static JsonNode bodyOf(HttpRequest request) throws IOException {",
        read,
        ...(hasMultipart(spec) ? multipartReturn(spec, 'headerText(request.getHeaders(), "Content-Type")') : ["        return bytes.length == 0 ? null : MAPPER.stringNode(Base64.getEncoder().encodeToString(bytes));"]),
        "    }",
      ]);
    } else if (styles.form) {
      w.block([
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
      ]);
    } else {
      w.block([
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
      ]);
    }
  }
  w.line("}");
  return w.file(`main/java/${PACKAGE_PATH}/${owner}.java`);
}

/** The first accepted request of the request case file, or `undefined` where the file has none. */
function acceptedOf(requests: string): WireRequest | undefined {
  return (JSON.parse(requests) as { cases: Array<{ request: WireRequest; response: string }> }).cases.find((entry) => entry.response === "accepted")?.request;
}

/**
 * Whether the mark U+FEFF before the body of the first accepted case of a form body gives the rejected response by the rule of the core:
 * the mark joins the name of the first field, so that a required item goes missing.
 */
function markRejects(spec: Spec, base: WireRequest): boolean {
  if (typeof base.body !== "string") return false;
  return responseOf(spec, decodeRequest(spec, { ...base, body: `\u{FEFF}${base.body}` })).response === "rejected";
}

/** The rows of the test of text bodies that the handler must reject, each an expression of a name and of the bytes of the body; `base` is the expression of the bytes of the accepted body. */
function undecodableRows(spec: Spec, base: WireRequest): string[] {
  const ff = "new byte[] {(byte) 0xFF}";
  const mark = "new byte[] {(byte) 0xEF, (byte) 0xBB, (byte) 0xBF}";
  const utf8 = (text: string): string => `${quote(text)}.getBytes(StandardCharsets.UTF_8)`;
  if (hasFormBody(spec)) {
    return [
      `Arguments.of("bytes that fail to decode as UTF-8 in a field", join(${utf8("a=")}, ${ff}))`,
      `Arguments.of("bytes that fail to decode as UTF-8 in a field after the base body", join(base, ${utf8("&apitool_extra=")}, ${ff}))`,
      ...(markRejects(spec, base) ? [`Arguments.of("a byte order mark before the first field", join(${mark}, base))`] : []),
    ];
  }
  const parsed: unknown = base.body === null ? {} : JSON.parse(base.body);
  const object = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);
  return [
    `Arguments.of("bytes that fail to decode as UTF-8 inside a JSON string", join(${utf8('{"a":"')}, ${ff}, ${utf8('"}')}))`,
    `Arguments.of("a byte order mark before the JSON text", join(${mark}, base))`,
    ...(object ? ['Arguments.of("bytes that fail to decode as UTF-8 inside a JSON string after the base body", withExtraString(base))'] : []),
  ];
}

function googleTestFile(spec: Spec, answered: Set<string>, requests: string): GeneratedFile {
  const model = names(spec, "GoogleCloudFunctions");
  const { validator, owner } = model;
  const testClass = `${owner}Test`;
  const replies = hasReplies(spec);
  const features = featuresOf(spec);
  const added = replies ? replyImports(spec, answered) : { statics: [], classes: [] };
  const bytes = hasBytesBody(spec);
  const forms = bodyForms(spec);
  const written = forms.text || forms.binary;
  const hasPath = itemsOf(spec, "path").length > 0;
  const base = acceptedOf(requests);
  const pathTests = hasPath && base !== undefined;
  const sentPath = hasPath ? 'pathOf(wire.get("path"), "")' : "PATH";
  const bodyRows = spec.locations.includes("body") && !bytes && base !== undefined ? undecodableRows(spec, base) : [];
  const extraString = bodyRows.some((row) => row.includes("withExtraString("));
  const rejected = spec.output.rejected.status;
  const w = new CodeWriter();
  w.line(header(spec));
  w.line(`package ${PACKAGE};`);
  w.line();
  for (const name of ["assertEquals", "assertNotNull", "assertNull", "assertSame", "assertTrue", ...(forms.binary ? ["assertArrayEquals"] : []), ...added.statics].sort()) w.line(`import static org.junit.jupiter.api.Assertions.${name};`);
  w.line();
  sortedImports(
    w,
    new Set([
      ...added.classes,
      ...(bytes || forms.binary ? ["java.util.Base64"] : []),
      ...(hasPath ? ["java.util.regex.Matcher", "java.util.regex.Pattern"] : []),
      "com.google.cloud.functions.HttpRequest",
      "com.google.cloud.functions.HttpResponse",
      "java.io.BufferedReader",
      "java.io.BufferedWriter",
      "java.io.ByteArrayInputStream",
      "java.io.ByteArrayOutputStream",
      "java.io.IOException",
      "java.io.InputStream",
      "java.io.OutputStream",
      "java.io.UncheckedIOException",
      "java.net.URLEncoder",
      "java.nio.charset.StandardCharsets",
      "java.util.ArrayList",
      "java.util.LinkedHashMap",
      "java.util.List",
      "java.util.Locale",
      "java.util.Map",
      "java.util.Optional",
      "java.util.stream.Stream",
      "org.junit.jupiter.params.ParameterizedTest",
      "org.junit.jupiter.params.provider.Arguments",
      "org.junit.jupiter.params.provider.MethodSource",
      ...MAPPER_IMPORTS,
    ]),
  );
  w.line(`class ${testClass} {`);
  w.block(MAPPER);
  w.line("    private static final JsonNode REQUESTS = loadRequests();");
  w.line(`    private static final String PATH = ${quote(spec.path)};`);
  if (hasPath) {
    w.line('    private static final Pattern PLACE = Pattern.compile("\\\\{([^}]*)\\\\}");');
    w.line('    private static final String UNRESERVED = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";');
  }
  if (replies || features.typed) w.block(contentTypeMap(spec));
  w.line();
  w.block([
    "    private record FakeRequest(String path, Optional<String> query, Map<String, List<String>> headers, byte[] body) implements HttpRequest {",
    "        @Override",
    "        public String getPath() {",
    "            return path;",
    "        }",
    "",
    "        @Override",
    "        public Optional<String> getQuery() {",
    "            return query;",
    "        }",
    "",
    "        @Override",
    "        public Map<String, List<String>> getHeaders() {",
    "            return headers;",
    "        }",
    "",
    "        @Override",
    "        public InputStream getInputStream() {",
    "            return new ByteArrayInputStream(body);",
    "        }",
    "",
    "        @Override",
    "        public String getMethod() {",
    "            throw new UnsupportedOperationException();",
    "        }",
    "",
    "        @Override",
    "        public String getUri() {",
    "            throw new UnsupportedOperationException();",
    "        }",
    "",
    "        @Override",
    "        public Map<String, List<String>> getQueryParameters() {",
    "            throw new UnsupportedOperationException();",
    "        }",
    "",
    "        @Override",
    "        public Map<String, HttpPart> getParts() {",
    "            throw new UnsupportedOperationException();",
    "        }",
    "",
    "        @Override",
    "        public Optional<String> getContentType() {",
    "            throw new UnsupportedOperationException();",
    "        }",
    "",
    "        @Override",
    "        public long getContentLength() {",
    "            throw new UnsupportedOperationException();",
    "        }",
    "",
    "        @Override",
    "        public Optional<String> getCharacterEncoding() {",
    "            throw new UnsupportedOperationException();",
    "        }",
    "",
    "        @Override",
    "        public BufferedReader getReader() {",
    "            throw new UnsupportedOperationException();",
    "        }",
    "    }",
    "",
    "    private static final class FakeResponse implements HttpResponse {",
    "        private int status;",
    "        private final Map<String, String> headers = new LinkedHashMap<>();",
    "        private final ByteArrayOutputStream body = new ByteArrayOutputStream();",
    "",
    "        int status() {",
    "            return status;",
    "        }",
    "",
    "        Map<String, String> headers() {",
    "            return headers;",
    "        }",
    "",
    "        byte[] body() {",
    "            return body.toByteArray();",
    "        }",
    "",
    "        @Override",
    "        public void setStatusCode(int code) {",
    "            status = code;",
    "        }",
    "",
    "        @Override",
    "        public void appendHeader(String header, String value) {",
    "            headers.put(header, value);",
    "        }",
    "",
    "        @Override",
    "        public OutputStream getOutputStream() {",
    "            return body;",
    "        }",
    "",
    "        @Override",
    "        public void setStatusCode(int code, String message) {",
    "            throw new UnsupportedOperationException();",
    "        }",
    "",
    "        @Override",
    "        public void setContentType(String contentType) {",
    "            throw new UnsupportedOperationException();",
    "        }",
    "",
    "        @Override",
    "        public Optional<String> getContentType() {",
    "            throw new UnsupportedOperationException();",
    "        }",
    "",
    "        @Override",
    "        public Map<String, List<String>> getHeaders() {",
    "            throw new UnsupportedOperationException();",
    "        }",
    "",
    "        @Override",
    "        public BufferedWriter getWriter() {",
    "            throw new UnsupportedOperationException();",
    "        }",
    "    }",
    "",
  ]);
  w.line(`    private static final class Recorder extends ${owner} {`);
  if (replies) {
    w.block(replyRecorder(spec, model, "google"));
  } else {
    w.block([
      "        final List<String> calls = new ArrayList<>();",
      `        ${validator}.Input input;`,
      "        HttpRequest request;",
      "",
      "        private <T> T answer(String call, Class<T> type, HttpRequest request) {",
      "            calls.add(call);",
      "            this.request = request;",
      '            return MAPPER.treeToValue(REQUESTS.get("responses").get(call), type);',
      "        }",
    ]);
    w.block(recorderMethods(spec, model, "google"));
  }
  w.line("    }");
  w.line();
  w.block(LOAD_REQUESTS(spec, testClass));
  w.line();
  const answer = (target: string): string[] =>
    replies
      ? [
          `        assertEquals(headersOf(${target}), response.headers(), name);`,
          ...(features.bodiless
            ? [
                `        JsonNode expected = REQUESTS.get("responses").get(${target});`,
                "        if (expected == null) {",
                "            assertEquals(0, response.body().length, name);",
                "        } else {",
                written ? `            ${assertBodyCall(spec, "name, response", "expected", target)}` : "            assertTrue(sameJson(expected, MAPPER.readTree(response.body())), name);",
                "        }",
              ]
            : [written ? `        ${assertBodyCall(spec, "name, response", `REQUESTS.get("responses").get(${target})`, target)}` : `        assertTrue(sameJson(REQUESTS.get("responses").get(${target}), MAPPER.readTree(response.body())), name);`]),
        ]
      : [
          `        assertEquals(Map.of("content-type", ${features.typed ? "CONTENT_TYPES.get(call)" : '"application/json"'}), response.headers(), name);`,
          written ? `        ${assertBodyCall(spec, "name, response", 'REQUESTS.get("responses").get(call)', "call")}` : '        assertTrue(sameJson(REQUESTS.get("responses").get(call), MAPPER.readTree(response.body())), name);',
        ];
  w.block([
    "    static Stream<Arguments> requests() {",
    "        List<Arguments> arguments = new ArrayList<>();",
    '        for (JsonNode entry : REQUESTS.get("cases").values()) {',
    '            String id = entry.get("id").stringValue();',
    '            arguments.add(Arguments.of(id + " as written", entry, false));',
    '            if (!entry.get("request").get("header").isEmpty()) {',
    '                arguments.add(Arguments.of(id + " lower-cased header names", entry, true));',
    "            }",
    "        }",
    "        return arguments.stream();",
    "    }",
    "",
    '    @ParameterizedTest(name = "{0}", allowZeroInvocations = true)',
    '    @MethodSource("requests")',
    "    void answersRequest(String name, JsonNode entry, boolean lowerCase) throws IOException {",
    '        JsonNode wire = entry.get("request");',
    `        FakeRequest request = requestOf(wire, ${sentPath}, bodyOf(wire), lowerCase);`,
    replies ? "        Recorder recorder = recorderOf(entry);" : "        Recorder recorder = new Recorder();",
    '        String call = entry.get("response").stringValue();',
    `        assertAnswer(name, recorder, send(recorder, request), entry.get("status").intValue(), call, ${replies ? "sentOf(entry), " : ""}request);`,
    '        if (call.equals("accepted")) {',
    `            ${validator}.Input expected = ${validator}.check(entry.get("input")).input();`,
    "            assertNotNull(expected, name);",
    "            assertEquals(expected, recorder.input, name);",
    "        } else {",
    "            assertNull(recorder.input, name);",
    "        }",
    "    }",
    "",
  ]);
  if (pathTests) {
    w.block([
      "    static Stream<Arguments> unmatchedPaths() {",
      '        JsonNode items = acceptedRequest().get("path");',
      "        return Stream.of(",
      '            Arguments.of("a path with one more segment", pathOf(items, "") + "/apitool"),',
      '            Arguments.of("a path whose literal part differs", "/apitool" + pathOf(items, "")),',
      '            Arguments.of("a path item text with a malformed escape", pathOf(items, "%ZZ")),',
      '            Arguments.of("a path item text with bytes that are no UTF-8", pathOf(items, "%FF")));',
      "    }",
      "",
      '    @ParameterizedTest(name = "{0}")',
      '    @MethodSource("unmatchedPaths")',
      "    void answersRejectedForPath(String name, String path) throws IOException {",
      "        JsonNode wire = acceptedRequest();",
      "        assertRejected(name, requestOf(wire, path, bodyOf(wire), false));",
      "    }",
      "",
    ]);
  }
  if (bodyRows.length > 0) {
    w.block([
      "    static Stream<Arguments> undecodableBodies() {",
      `        byte[] base = ${base?.body === null ? (hasFormBody(spec) ? '""' : '"{}"') : 'acceptedRequest().get("body").stringValue()'}.getBytes(StandardCharsets.UTF_8);`,
      "        return Stream.of(",
      ...bodyRows.map((row, index) => `            ${row}${index < bodyRows.length - 1 ? "," : ");"}`),
      "    }",
      "",
      '    @ParameterizedTest(name = "{0}")',
      '    @MethodSource("undecodableBodies")',
      "    void answersRejectedForBody(String name, byte[] body) throws IOException {",
      "        JsonNode wire = acceptedRequest();",
      `        assertRejected(name, requestOf(wire, ${sentPath}, body, false));`,
      "    }",
      "",
      "    private static byte[] join(byte[]... parts) {",
      "        ByteArrayOutputStream joined = new ByteArrayOutputStream();",
      "        for (byte[] part : parts) {",
      "            joined.writeBytes(part);",
      "        }",
      "        return joined.toByteArray();",
      "    }",
      "",
      ...(extraString
        ? [
            "    /** The added property comes last, so the byte 0xFF goes before the closing quote and brace of the text. */",
            "    private static byte[] withExtraString(byte[] base) {",
            "        ObjectNode body = (ObjectNode) MAPPER.readTree(base);",
            '        body.put("apitool_extra", "");',
            "        String text = MAPPER.writeValueAsString(body);",
            '        return join(text.substring(0, text.length() - 2).getBytes(StandardCharsets.UTF_8), new byte[] {(byte) 0xFF}, "\\"}".getBytes(StandardCharsets.UTF_8));',
            "    }",
            "",
          ]
        : []),
    ]);
  }
  if (pathTests || bodyRows.length > 0) {
    w.block([
      "    private static JsonNode acceptedRequest() {",
      '        for (JsonNode entry : REQUESTS.get("cases").values()) {',
      '            if (entry.get("response").stringValue().equals("accepted")) {',
      '                return entry.get("request");',
      "            }",
      "        }",
      '        throw new IllegalStateException("no accepted request");',
      "    }",
      "",
      "    private static void assertRejected(String name, FakeRequest request) throws IOException {",
      "        Recorder recorder = new Recorder();",
      `        assertAnswer(name, recorder, send(recorder, request), ${rejected}, "rejected", ${replies ? '"rejected", ' : ""}request);`,
      "        assertNull(recorder.input, name);",
      "    }",
      "",
    ]);
  }
  if (replies) {
    const tests = replyTests(spec, model, answered, { status: "RESPONSE.status()", headers: "RESPONSE.headers()" });
    w.block(tests);
    w.line();
    if (tests.some((line) => line.includes("respond("))) {
      w.block([
        "    private static FakeResponse respond(Recorder recorder, JsonNode entry) throws IOException {",
        '        JsonNode wire = entry.get("request");',
        `        return send(recorder, requestOf(wire, ${sentPath}, bodyOf(wire), false));`,
        "    }",
        "",
      ]);
    }
  }
  if (written) {
    w.block(
      assertBodyMethod(spec, "FakeResponse response", ["        byte[] body = response.body();"], {
        binary: ["        assertArrayEquals(Base64.getDecoder().decode(expected.stringValue()), body, name);"],
        text: ["        assertEquals(expected.stringValue(), new String(body, StandardCharsets.UTF_8), name);"],
        json: ["        assertTrue(sameJson(expected, MAPPER.readTree(body)), name);"],
      }),
    );
    w.line();
  }
  w.block([
    "    private static FakeResponse send(Recorder recorder, FakeRequest request) throws IOException {",
    "        FakeResponse response = new FakeResponse();",
    "        recorder.service(request, response);",
    "        return response;",
    "    }",
    "",
    `    private static void assertAnswer(String name, Recorder recorder, FakeResponse response, int status, String call, ${replies ? "String sent, " : ""}FakeRequest request) {`,
    "        assertEquals(status, response.status(), name);",
    ...answer("sent"),
    "        assertEquals(List.of(call), recorder.calls, name);",
    "        assertSame(request, recorder.request, name);",
    "    }",
    "",
    "    private static FakeRequest requestOf(JsonNode wire, String path, byte[] body, boolean lowerCase) {",
    "        Map<String, List<String>> headers = new LinkedHashMap<>();",
    '        for (Map.Entry<String, JsonNode> item : wire.get("header").properties()) {',
    "            headers.put(lowerCase ? item.getKey().toLowerCase(Locale.ROOT) : item.getKey(), List.of(item.getValue().stringValue()));",
    "        }",
    "        List<String> parts = new ArrayList<>();",
    '        for (Map.Entry<String, JsonNode> item : wire.get("query").properties()) {',
    "            for (String text : textsOf(item.getValue())) {",
    '                parts.add(URLEncoder.encode(item.getKey(), StandardCharsets.UTF_8) + "=" + URLEncoder.encode(text, StandardCharsets.UTF_8));',
    "            }",
    "        }",
    '        return new FakeRequest(path, parts.isEmpty() ? Optional.empty() : Optional.of(String.join("&", parts)), headers, body);',
    "    }",
    "",
    "    private static byte[] bodyOf(JsonNode wire) {",
    `        return wire.get("body").isNull() ? new byte[0] : ${bytes ? "bytesOf(wire)" : 'wire.get("body").stringValue().getBytes(StandardCharsets.UTF_8)'};`,
    "    }",
    "",
    ...(bytes ? [...BYTES_OF, ""] : []),
    ...(hasPath
      ? [
          '    /** A path item that the request leaves out takes "/", so that the path does not match the path of the spec. */',
          "    private static String pathOf(JsonNode items, String suffix) {",
          "        return PLACE.matcher(PATH).replaceAll(place -> {",
          "            JsonNode text = items.get(place.group(1));",
          '            return text == null ? "/" : Matcher.quoteReplacement(encoded(text.stringValue()) + suffix);',
          "        });",
          "    }",
          "",
          "    private static String encoded(String text) {",
          "        StringBuilder out = new StringBuilder();",
          "        for (byte unit : text.getBytes(StandardCharsets.UTF_8)) {",
          "            char letter = (char) (unit & 0xFF);",
          "            if (UNRESERVED.indexOf(letter) >= 0) {",
          "                out.append(letter);",
          "            } else {",
          '                out.append(String.format(Locale.ROOT, "%%%02X", unit & 0xFF));',
          "            }",
          "        }",
          "        return out.toString();",
          "    }",
          "",
        ]
      : []),
    ...TEXTS_OF,
    "",
  ]);
  w.block(SAME_JSON);
  w.line("}");
  return w.file(`test/java/${PACKAGE_PATH}/${testClass}.java`);
}

/** The class name part of each platform in the names of the handler and starter classes. */
const PLATFORM_CLASSES: Record<Platform, string> = { "aws-lambda": "AwsLambda", "azure-functions": "AzureFunctions", "google-cloud-functions": "GoogleCloudFunctions" };

/** The starter file of `platform`: a class of the package `apitool.handlers` that the developer edits, with a callback for each response. */
export function starterFiles(spec: Spec, platform: Platform): GeneratedFile[] {
  const model = names(spec, PLATFORM_CLASSES[platform]);
  const { validator, owner } = model;
  const starter = `${owner}Handler`;
  const replies = hasReplies(spec);
  const azure = platform === "azure-functions";
  const q = azure ? `${owner}.` : "";
  const tail = { "aws-lambda": "JsonNode event, Context context", "azure-functions": `HttpRequestMessage<Optional<${model.wire}>> request, ExecutionContext context`, "google-cloud-functions": "HttpRequest request" }[platform];
  const modifier = azure ? "public" : "protected";
  const noun = replies ? "reply" : "body";
  const statusOf = (status: number | "default"): string => (status === "default" ? "the status that the reply gives" : `status ${status}`);
  const imports = new Set([`${PACKAGE}.${owner}`, `${PACKAGE}.${validator}`]);
  if (platform === "aws-lambda") for (const name of ["com.amazonaws.services.lambda.runtime.Context", "tools.jackson.databind.JsonNode"]) imports.add(name);
  if (platform === "google-cloud-functions") imports.add("com.google.cloud.functions.HttpRequest");
  const bindings = new Names(["request", "context"]);
  const paths = itemsOf(spec, "path").map((item) => ({ item, variable: bindings.take(lowerCamel(item.name)) }));
  if (azure) {
    for (const name of ["ExecutionContext", "HttpMethod", "HttpRequestMessage", "HttpResponseMessage", "annotation.FunctionName", "annotation.HttpTrigger"]) imports.add(`com.microsoft.azure.functions.${name}`);
    if (paths.length > 0) imports.add("com.microsoft.azure.functions.annotation.BindingName");
    for (const name of ["java.util.Map", "java.util.Optional"]) imports.add(name);
  }
  const callback = (doc: string, type: string, method: string, typed: boolean, todo: boolean): string[] => [
    "",
    `    /** ${doc} */`,
    "    @Override",
    `    ${modifier} ${type} ${method}(${typed ? `${validator}.Input input, ` : ""}${tail}) {`,
    ...(todo ? ["        // TODO: write the processing of the endpoint here."] : []),
    `        throw new UnsupportedOperationException(${quote(method)});`,
    "    }",
  ];
  const choices = model.replies.map((reply) => `${reply.target} with ${statusOf(reply.status)}`);
  const acceptedDoc = replies
    ? `Returns the reply of the response for an input that the validator accepted: ${choices.length === 1 ? choices[0] : `${choices.slice(0, -1).join(", ")} or ${choices[choices.length - 1]}`}.`
    : `Returns the body of status ${spec.output.accepted.status} for an input that the validator accepted.`;
  const lines = [
    `// Written once by apitool for ${spec.endpoint}. This file is yours to edit: apitool leaves an existing file as it is.`,
    "package apitool.handlers;",
    "",
    ...[...imports].sort().map((name) => `import ${name};`),
    "",
  ];
  if (platform === "aws-lambda") lines.push(`/** The AWS Lambda function of ${spec.endpoint}: set the handler of the function to this class. */`, `public class ${starter} extends ${owner} {`);
  if (platform === "google-cloud-functions") lines.push(`/** The Google Cloud Run function of ${spec.endpoint}: set the function target to this class. */`, `public class ${starter} extends ${owner} {`);
  if (azure) {
    const map = paths.length === 0 ? "Map.of()" : `Map.of(${paths.map(({ item, variable }) => `${quote(item.name)}, ${variable}`).join(", ")})`;
    lines.push(
      `/** The Azure Functions function of ${spec.endpoint} and the callbacks that give its responses. */`,
      `public class ${starter} implements ${owner}.Responses {`,
      `    @FunctionName(${quote(lowerCamel(spec.endpoint))})`,
      "    public HttpResponseMessage run(",
      `            @HttpTrigger(name = "request", methods = {HttpMethod.${spec.method}}, route = ${owner}.ROUTE${hasBytesBody(spec) ? ', dataType = "binary"' : ""})`,
      `                HttpRequestMessage<Optional<${model.wire}>> request,`,
      ...paths.map(({ item, variable }) => `            @BindingName(${quote(item.name)}) String ${variable},`),
      "            ExecutionContext context) {",
      `        return ${owner}.handle(request, ${map}, context, this);`,
      "    }",
    );
  }
  const body = (status: number | "default"): string => `the ${noun} of ${statusOf(status)}`;
  lines.push(...callback(acceptedDoc, replies ? `${q}Reply` : bodyType(validator, spec.output.accepted, "Accepted"), "accepted", true, true).slice(azure ? 0 : 1));
  lines.push(...callback(`Returns ${body(spec.output.rejected.status)} for an input that the validator rejected.`, replies ? `${q}${model.rejected.record}` : bodyType(validator, spec.output.rejected, "Rejected"), "rejected", false, false));
  for (const rule of model.rules) {
    lines.push(...callback(`Returns ${body(rule.status)} for an input that breaks the rule ${rule.id}.`, replies ? `${q}${rule.reply.record}` : bodyType(validator, rule.def, rule.record), rule.method, false, false));
  }
  lines.push("}");
  return [{ path: `main/java/apitool/handlers/${starter}.java`, content: `${lines.join("\n")}\n` }];
}

/** The handler of `platform` for the validator of `spec`. */
export function handlerFiles(spec: Spec, platform: Platform): GeneratedFile[] {
  return [platform === "aws-lambda" ? lambdaFile(spec) : platform === "azure-functions" ? azureFile(spec) : googleFile(spec)];
}

/** The tests of the handler of `platform`, and the request case file that `requests` holds. */
export function handlerTestFiles(spec: Spec, platform: Platform, requests: string): GeneratedFile[] {
  const cases = (JSON.parse(requests) as { cases: Array<{ response: string; select?: string }> }).cases;
  const hasAccepted = cases.some((entry) => entry.response === "accepted");
  const answered = new Set(cases.map((entry) => entry.select ?? entry.response));
  const test = platform === "aws-lambda" ? lambdaTestFile(spec, hasAccepted, answered) : platform === "azure-functions" ? azureTestFile(spec, answered) : googleTestFile(spec, answered, requests);
  return [test, { path: `test/resources/${PACKAGE_PATH}/${spec.endpoint}.requests.json`, content: requests }];
}
