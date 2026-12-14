import { isBinary, type Item, partSchema, type Spec } from "../core/schema.js";
import { hasMultipart, itemsOf } from "./java-handler.js";
import { READ } from "./java-request-reading.js";
import { quote } from "./java.js";

/** What the parts of a multipart body ask of the reader: the kinds of the items. */
export function partKinds(spec: Spec): { items: Array<{ item: Item; kind: "bytes" | "text" | "json" }>; arrays: boolean; bytes: boolean; text: boolean; json: boolean } {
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
export function multipartImports(spec: Spec): string[] {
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
export function multipartBlocks(spec: Spec, readDeclared: boolean): string[][] {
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
export function multipartReturn(spec: Spec, find: string): string[] {
  return itemsOf(spec, "header").length > 0 ? [`        String type = ${find};`, "        return type == null ? null : multipart(bytes, type);"] : [`        return multipart(bytes, ${find});`];
}

/** The AWS Lambda reader of a multipart body or of a body of bytes. */
export function lambdaBytesBody(spec: Spec): string[] {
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
export function azureBytesBody(spec: Spec): string[] {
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
export function lambdaPutBody(forms: { json: boolean; text: boolean; binary: boolean }): string[] {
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
