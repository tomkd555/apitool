import { hasStyles, type Item, rootItem, type Spec } from "../core/schema.js";
import { type Styles, stylesOf } from "./code.js";
import { hasBytesBody, hasMultipart, isBinaryBody, isLiteral, itemsOf, names, outside } from "./java-handler.js";
import { azureBytesBody, lambdaBytesBody, multipartBlocks, multipartImports, partKinds } from "./java-multipart.js";
import { COOKIE_PARTS_AZURE, COOKIE_PARTS_AZURE_ITEMS, COOKIE_PARTS_LAMBDA, COOKIE_PARTS_LAMBDA_ITEMS, COOKIE_TEXTS, itemStatements, PARSE, PUT_JSON, PUT_TEXT, QUERY_PAIRS_AZURE, QUERY_PAIRS_LAMBDA, SAME_NAME } from "./java-request-reading.js";
import { styleHelpers, styleImports } from "./java-style-helpers.js";
import { quote } from "./java.js";

const BODY_DOC = "    /** The JSON value of the body: an empty object for a request without a body, null when the text fails to parse as JSON. */";
const ROOT_BODY_DOC = "    /** The JSON value of the body; null for a request without a body and when the text fails to parse as JSON. */";
const FORM_BODY_DOC = "    /** The fields of the form text of the body: an empty object for a request without a body, null when the decoding rule cannot read the text. */";

/** What a platform run adds to the validator: the imports, the method `validate` and the members after the records. */
export interface RequestCode {
  imports: string[];
  validate: string[];
  members: string[][];
}

const indent = (lines: string[]): string[] => lines.map((line) => (line === "" ? "" : `    ${line}`));

/** The class `PlatformRequest` of the validator: `input`, which reads the request of the platform into the input object, and the helpers it calls. */
export function platformRequest(platform: string, input: string[], helpers: string[][]): string[] {
  return [
    `    /** Reads the request of ${platform} into the input object of {@link #check}. */`,
    "    private static final class PlatformRequest {",
    "        private PlatformRequest() {}",
    "",
    ...indent(input),
    ...helpers.flatMap((block) => ["", ...indent(block)]),
    "    }",
  ];
}

/** The doc comment of `validate`: what it reads, the parameters and the exception. */
export function validateDoc(what: string, params: string[], throwsIo: boolean): string[] {
  return [
    "    /**",
    `     * Returns the input of ${what} as {@code Input}: reads the request into the input object and calls {@link #check}.`,
    "     *",
    ...params.map((param) => `     * @param ${param}`),
    "     * @throws InvalidInputException when the spec rejects the input, with every reason of the rejection",
    ...(throwsIo ? ["     * @throws IOException when the body cannot be read"] : []),
    "     */",
  ];
}

export interface RequestParts {
  styles: Styles;
  hasBody: boolean;
  hasHeaderItems: boolean;
  hasHeader: boolean;
  hasCookie: boolean;
  root: boolean;
  requiredBody: boolean;
  bytes: boolean;
}

export function requestParts(spec: Spec): RequestParts {
  const styles = stylesOf(spec);
  const hasBody = spec.locations.includes("body");
  const hasHeaderItems = itemsOf(spec, "header").length > 0;
  const hasHeader = hasHeaderItems || hasMultipart(spec);
  const hasCookie = itemsOf(spec, "cookie").length > 0;
  const root = rootItem(spec) !== undefined;
  // The empty object fails a required item as a missing body does, so no branch gives it.
  const requiredBody = itemsOf(spec, "body").some((item) => item.required);
  const bytes = hasBytesBody(spec);
  return { styles, hasBody, hasHeaderItems, hasHeader, hasCookie, root, requiredBody, bytes };
}

export function valueHelpers(spec: Spec, parts: RequestParts): string[][] {
  const { styles, hasBody, bytes } = parts;
  const helpers: string[][] = [];
  const plain = outside(spec).filter((item) => item.style === undefined);
  if (plain.some(isLiteral)) helpers.push(PUT_TEXT);
  if (plain.some((item) => !isLiteral(item))) helpers.push(PUT_JSON);
  if ((hasBody && !styles.form && !bytes) || plain.some((item) => !isLiteral(item)) || styles.read || (hasMultipart(spec) && partKinds(spec).json)) helpers.push(PARSE);
  return helpers;
}

export function headerTextLines(hasHeaderItems: boolean, first: string, method: string[]): string[] {
  return [
    `    /** ${first} of the first header whose name equals {@code name} without regard to ASCII case${hasHeaderItems ? "" : "; the empty text where there is none"}. */`,
    ...method,
    `        return ${hasHeaderItems ? "null" : '""'};`,
    "    }",
  ];
}

export function lambdaRequest(spec: Spec): RequestCode {
  const parts = requestParts(spec);
  const { styles, hasBody, hasHeaderItems, hasHeader, hasCookie } = parts;
  // The item readers and the body reader call `text`; a spec with a styled item or a form body may have none.
  const textUsed = outside(spec).some((item) => item.style === undefined || item.style === "csv") || hasBody;
  const imports = lambdaImports(spec, parts);

  const key = { path: "pathParameters", query: "queryStringParameters", header: "headers" } as const;
  const expression = (item: Item): string => {
    if (item.location === "cookie") return `cookies.get(${quote(item.name)})`;
    const source = `event.path(${quote(key[item.location as keyof typeof key])})`;
    return item.location === "header" ? `headerText(${source}, ${quote(item.name)})` : `text(${source}.path(${quote(item.name)}))`;
  };
  const input = [
    "    /** The input object of the event of an API Gateway REST API, an API Gateway HTTP API or a function URL: each location with its items. */",
    "    static ObjectNode input(byte[] bytes) {",
    "        JsonNode event = MAPPER.readTree(bytes);",
    "        ObjectNode input = MAPPER.createObjectNode();",
    ...itemStatements(spec, expression, "queryPairs(event)", "cookieTexts(cookieParts(event))"),
    ...(hasBody ? ["        JsonNode body = bodyOf(event);", "        if (body != null) {", '            input.set("body", body);', "        }"] : []),
    "        return input;",
    "    }",
  ];
  const helpers: string[][] = [];
  if (!hasStyles(spec) || textUsed) {
    helpers.push(["    /** The text of a string value of the event; null for any other value. */", "    private static String text(JsonNode value) {", "        return value.isString() ? value.stringValue() : null;", "    }"]);
  }
  if (hasCookie) helpers.push(hasHeaderItems ? COOKIE_PARTS_LAMBDA_ITEMS : COOKIE_PARTS_LAMBDA, COOKIE_TEXTS);
  if (hasHeader || hasCookie) {
    helpers.push(
      headerTextLines(hasHeaderItems, "The text", [
        "    private static String headerText(JsonNode headers, String name) {",
        "        for (Map.Entry<String, JsonNode> entry : headers.properties()) {",
        "            if (sameName(entry.getKey(), name)) {",
        `                return ${hasHeaderItems ? "text(entry.getValue())" : "entry.getValue().asString()"};`,
        "            }",
        "        }",
      ]),
      SAME_NAME,
    );
  }
  helpers.push(...valueHelpers(spec, parts));
  helpers.push(...styleHelpers(spec, QUERY_PAIRS_LAMBDA), ...(hasMultipart(spec) ? multipartBlocks(spec, styles.read) : []));
  if (hasBody) helpers.push(...lambdaBodyHelpers(spec, parts));
  return {
    imports: [...imports],
    validate: [...validateDoc("an event of AWS Lambda", ["event the event, as the function reads it from its input stream"], false), "    public static Input validate(byte[] event) {", "        return check(PlatformRequest.input(event));", "    }"],
    members: [platformRequest("AWS Lambda", input, helpers)],
  };
}

function lambdaImports(spec: Spec, parts: RequestParts): Set<string> {
  const { hasBody, hasHeader, hasCookie, root, requiredBody, bytes } = parts;
  const imports = new Set<string>();
  if (hasHeader || hasCookie) imports.add("java.util.Map");
  if (hasCookie) for (const name of ["java.util.ArrayList", "java.util.HashMap", "java.util.List"]) imports.add(name);
  if (root || requiredBody || bytes) imports.add("java.util.Objects");
  if (hasBody) {
    for (const name of ["java.nio.charset.StandardCharsets", "java.util.Base64", "java.util.regex.Pattern"]) imports.add(name);
    if (!isBinaryBody(spec)) for (const name of ["java.nio.ByteBuffer", "java.nio.charset.CharacterCodingException", "java.nio.charset.CodingErrorAction"]) imports.add(name);
  }
  if (hasMultipart(spec)) for (const name of multipartImports(spec)) imports.add(name);
  for (const name of styleImports(spec)) imports.add(name);
  return imports;
}

function lambdaBodyHelpers(spec: Spec, parts: RequestParts): string[][] {
  const { styles, root, requiredBody, bytes } = parts;
  const helpers: string[][] = [];
  const form = styles.form;
  helpers.push(['    private static final Pattern BASE64 = Pattern.compile("[A-Za-z0-9+/]*={0,2}");']);
  if (bytes) {
    helpers.push(lambdaBytesBody(spec));
  } else {
    helpers.push([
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
  return helpers;
}

export function azureRequest(spec: Spec): RequestCode {
  const model = names(spec);
  const parts = requestParts(spec);
  const { styles, hasBody, hasHeaderItems, hasHeader, hasCookie } = parts;
  const hasPath = itemsOf(spec, "path").length > 0;
  const hasQuery = itemsOf(spec, "query").some((item) => item.style === undefined || item.style === "csv");
  const request = `HttpRequestMessage<Optional<${model.wire}>> request`;
  const imports = new Set(["com.microsoft.azure.functions.HttpRequestMessage", "java.util.Map", "java.util.Optional"]);
  if (hasCookie) for (const name of ["java.util.ArrayList", "java.util.HashMap", "java.util.List"]) imports.add(name);
  if (hasMultipart(spec)) for (const name of multipartImports(spec)) imports.add(name);
  if (isBinaryBody(spec)) imports.add("java.util.Base64");
  for (const name of styleImports(spec)) imports.add(name);

  const expression = (item: Item): string => {
    if (item.location === "cookie") return `cookies.get(${quote(item.name)})`;
    if (item.location === "header") return `headerText(request.getHeaders(), ${quote(item.name)})`;
    return `lookup(${item.location === "path" ? "path" : "request.getQueryParameters()"}, ${quote(item.name)})`;
  };
  const input = [
    "    /** The input object of the request: each location with its items. {@code path} holds the route parameters by name. */",
    `    static ObjectNode input(${request}, Map<String, String> path) {`,
    "        ObjectNode input = MAPPER.createObjectNode();",
    ...itemStatements(spec, expression, "queryPairs(request)", "cookieTexts(cookieParts(request))"),
    ...(hasBody ? ["        JsonNode body = bodyOf(request);", "        if (body != null) {", '            input.set("body", body);', "        }"] : []),
    "        return input;",
    "    }",
  ];
  const helpers: string[][] = [];
  if (hasPath || hasQuery) {
    helpers.push([
      "    /** The text of the item {@code name} in {@code items}; null when there is none. */",
      "    private static String lookup(Map<String, String> items, String name) {",
      "        return items == null ? null : items.get(name);",
      "    }",
    ]);
  }
  if (hasCookie) helpers.push((hasHeaderItems ? COOKIE_PARTS_AZURE_ITEMS : COOKIE_PARTS_AZURE).map((line) => line.replace("Optional<String>", `Optional<${model.wire}>`)), COOKIE_TEXTS);
  if (hasHeader || hasCookie) {
    helpers.push(
      headerTextLines(hasHeaderItems, "The text", [
        "    private static String headerText(Map<String, String> headers, String name) {",
        "        if (headers != null) {",
        "            for (Map.Entry<String, String> entry : headers.entrySet()) {",
        "                if (sameName(entry.getKey(), name)) {",
        "                    return entry.getValue();",
        "                }",
        "            }",
        "        }",
      ]),
      SAME_NAME,
    );
  }
  helpers.push(...valueHelpers(spec, parts));
  helpers.push(...styleHelpers(spec, QUERY_PAIRS_AZURE.map((line) => line.replace("Optional<String>", `Optional<${model.wire}>`))), ...(hasMultipart(spec) ? multipartBlocks(spec, styles.read) : []));
  if (hasBody) helpers.push(azureBodyHelpers(spec, parts));
  return {
    imports: [...imports],
    validate: [
      ...validateDoc("a request of Azure Functions", ["request the request that the HTTP trigger binds", `path the text of each path item by name, as the function binds them; ${"{@code Map.of()}"} for a spec without path items`], false),
      `    public static Input validate(${request}, Map<String, String> path) {`,
      "        return check(PlatformRequest.input(request, path));",
      "    }",
    ],
    members: [platformRequest("Azure Functions", input, helpers)],
  };
}

function azureBodyHelpers(spec: Spec, parts: RequestParts): string[] {
  const { styles, root, requiredBody, bytes } = parts;
  if (bytes) return azureBytesBody(spec);
  return [
    styles.form ? FORM_BODY_DOC : root || requiredBody ? ROOT_BODY_DOC : BODY_DOC,
    "    private static JsonNode bodyOf(HttpRequestMessage<Optional<String>> request) {",
    "        Optional<String> body = request.getBody();",
    '        String text = body == null ? "" : body.orElse("");',
    ...(styles.form
      ? ["        List<Pair> pairs;", "        try {", "            pairs = formPairs(text);", "        } catch (IllegalArgumentException | CharacterCodingException exception) {", "            return null;", "        }", "        return fields(pairs, BODY);"]
      : [root || requiredBody ? "        return parse(text);" : "        return text.isEmpty() ? MAPPER.createObjectNode() : parse(text);"]),
    "    }",
  ];
}
