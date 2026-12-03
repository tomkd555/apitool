import { className, type Item, type Location, type Platform, type Spec } from "../core/schema.js";
import { CodeWriter, type GeneratedFile } from "./code.js";
import { header, lowerCamel, Names, PACKAGE, PACKAGE_PATH, quote, ruleRecords } from "./java.js";

interface Model {
  /** The class of the validator, such as `OrdersUpdateValidator`. */
  validator: string;
  /** The class of the handler. */
  owner: string;
  rules: Array<{ id: string; record: string; method: string; status: number }>;
}

function names(spec: Spec, suffix: string): Model {
  const validator = `${className(spec.endpoint)}Validator`;
  const rules = ruleRecords(spec).map(({ id, record }) => ({
    id,
    record,
    method: lowerCamel(record),
    status: (spec.rules.find((rule) => rule.id === id)?.response as { status: number }).status,
  }));
  return { validator, owner: `${className(spec.endpoint)}${suffix}`, rules };
}

const itemsOf = (spec: Spec, location: Location): Item[] => spec.items.filter((item) => item.location === location);
const isLiteral = (item: Item): boolean => item.schema.type === "string";
const outside = (spec: Spec): Item[] => spec.items.filter((item) => item.location !== "body");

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

/** The statements that fill the objects `pathItems`, `queryItems` and `headerItems` of the validator input. */
function itemStatements(spec: Spec, expression: (item: Item) => string): string[] {
  const lines: string[] = [];
  for (const location of spec.locations) {
    if (location === "body") continue;
    lines.push(`        ObjectNode ${location}Items = input.putObject(${quote(location)});`);
    for (const item of itemsOf(spec, location)) {
      lines.push(`        ${isLiteral(item) ? "putText" : "putJson"}(${location}Items, ${quote(item.name)}, ${expression(item)});`);
    }
  }
  return lines;
}

/** The statements that pick the status and the body of the response; `call` is the expression of a callback. */
function answerStatements(spec: Spec, model: Model, call: (method: string, args: "typed" | "plain") => string): string[] {
  const lines = ["        int status;", "        Object value;", "        if (checked.input() != null) {"];
  lines.push(`            status = ${spec.output.accepted.status};`, `            value = ${call("accepted", "typed")};`);
  for (const rule of model.rules) {
    lines.push(`        } else if (${quote(rule.id)}.equals(checked.brokenRule())) {`);
    lines.push(`            status = ${rule.status};`, `            value = ${call(rule.method, "plain")};`);
  }
  lines.push("        } else {");
  lines.push(`            status = ${spec.output.rejected.status};`, `            value = ${call("rejected", "plain")};`, "        }");
  return lines;
}

function sortedImports(w: CodeWriter, imports: Iterable<string>): void {
  for (const name of [...imports].sort()) w.line(`import ${name};`);
  w.line();
}

const BODY_DOC = "    /** The JSON value of the body: an empty object for a request without a body, null when the text fails to parse as JSON. */";

function lambdaFile(spec: Spec): GeneratedFile {
  const model = names(spec, "AwsLambda");
  const { validator, owner } = model;
  const hasBody = spec.locations.includes("body");
  const hasHeader = itemsOf(spec, "header").length > 0;
  const imports = new Set([
    "com.amazonaws.services.lambda.runtime.Context",
    "com.amazonaws.services.lambda.runtime.RequestStreamHandler",
    "java.io.IOException",
    "java.io.InputStream",
    "java.io.OutputStream",
    ...MAPPER_IMPORTS,
  ]);
  if (hasHeader) imports.add("java.util.Map");
  if (hasBody) {
    for (const name of ["java.nio.ByteBuffer", "java.nio.charset.CharacterCodingException", "java.nio.charset.CodingErrorAction", "java.nio.charset.StandardCharsets"]) imports.add(name);
    for (const name of ["java.util.Base64", "java.util.regex.Pattern"]) imports.add(name);
  }

  const key = { path: "pathParameters", query: "queryStringParameters", header: "headers" } as const;
  const expression = (item: Item): string => {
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
  w.line(`    /** Returns the body of status ${spec.output.accepted.status}, for an input that the validator accepts. */`);
  w.line(`    protected abstract ${validator}.Accepted accepted(${validator}.Input input, JsonNode event, Context context);`);
  w.line();
  w.line(`    /** Returns the body of status ${spec.output.rejected.status}, for an input that the validator rejects. */`);
  w.line(`    protected abstract ${validator}.Rejected rejected(JsonNode event, Context context);`);
  for (const rule of model.rules) {
    w.line();
    w.line(`    /** Returns the body of status ${rule.status}, for an input that breaks the rule of this response. */`);
    w.line(`    protected abstract ${validator}.${rule.record} ${rule.method}(JsonNode event, Context context);`);
  }
  w.line();
  w.line("    @Override");
  w.line("    public final void handleRequest(InputStream stream, OutputStream output, Context context) throws IOException {");
  w.line("        JsonNode event = MAPPER.readTree(stream);");
  w.line("        ObjectNode input = MAPPER.createObjectNode();");
  w.block(itemStatements(spec, expression));
  if (hasBody) {
    w.line("        JsonNode body = bodyOf(event);");
    w.line("        if (body != null) {");
    w.line('            input.set("body", body);');
    w.line("        }");
  }
  w.line(`        ${validator}.Checked checked = ${validator}.check(input);`);
  w.block(
    answerStatements(spec, model, (method, args) => (args === "typed" ? `${method}(checked.input(), event, context)` : `${method}(event, context)`)),
  );
  w.line("        ObjectNode response = MAPPER.createObjectNode();");
  w.line('        response.put("statusCode", status);');
  w.line('        response.putObject("headers").put("content-type", "application/json");');
  w.line('        response.put("body", MAPPER.writeValueAsString(value));');
  w.line("        output.write(MAPPER.writeValueAsBytes(response));");
  w.line("    }");
  w.line();
  w.line("    /** The text of a string value of the event; null for any other value. */");
  w.line("    private static String text(JsonNode value) {");
  w.line("        return value.isString() ? value.stringValue() : null;");
  w.line("    }");
  if (hasHeader) {
    w.line();
    w.line("    /** The text of the first header whose name equals {@code name} without regard to ASCII case. */");
    w.line("    private static String headerText(JsonNode headers, String name) {");
    w.line("        for (Map.Entry<String, JsonNode> entry : headers.properties()) {");
    w.line("            if (sameName(entry.getKey(), name)) {");
    w.line("                return text(entry.getValue());");
    w.line("            }");
    w.line("        }");
    w.line("        return null;");
    w.line("    }");
    w.line();
    w.block(SAME_NAME);
  }
  if (outside(spec).some(isLiteral)) {
    w.line();
    w.block(PUT_TEXT);
  }
  if (outside(spec).some((item) => !isLiteral(item))) {
    w.line();
    w.block(PUT_JSON);
  }
  if (hasBody || outside(spec).some((item) => !isLiteral(item))) {
    w.line();
    w.block(PARSE);
  }
  if (hasBody) {
    w.line();
    w.line('    private static final Pattern BASE64 = Pattern.compile("[A-Za-z0-9+/]*={0,2}");');
    w.line();
    w.block([
      BODY_DOC,
      "    private static JsonNode bodyOf(JsonNode event) {",
      '        String text = text(event.path("body"));',
      "        if (text == null || text.isEmpty()) {",
      "            return MAPPER.createObjectNode();",
      "        }",
      '        if (event.path("isBase64Encoded").isBoolean() && event.path("isBase64Encoded").booleanValue()) {',
      "            try {",
      "                text = decode(text);",
      "            } catch (IllegalArgumentException | CharacterCodingException exception) {",
      "                return null;",
      "            }",
      "        }",
      "        return parse(text);",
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
  const hasBody = spec.locations.includes("body");
  const hasHeader = itemsOf(spec, "header").length > 0;
  const hasPath = itemsOf(spec, "path").length > 0;
  const hasQuery = itemsOf(spec, "query").length > 0;
  const request = "HttpRequestMessage<Optional<String>> request";
  const imports = new Set([
    "com.microsoft.azure.functions.ExecutionContext",
    "com.microsoft.azure.functions.HttpRequestMessage",
    "com.microsoft.azure.functions.HttpResponseMessage",
    "com.microsoft.azure.functions.HttpStatusType",
    "java.util.Map",
    "java.util.Optional",
    ...MAPPER_IMPORTS,
  ]);

  const expression = (item: Item): string => {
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
  w.line(` *             @HttpTrigger(name = "request", methods = {HttpMethod.${spec.method}}, route = ${owner}.ROUTE)`);
  w.line(" *                 HttpRequestMessage<Optional<String>> request,");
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
  w.line("    /** The callbacks that give the body of each response. */");
  w.line("    public interface Responses {");
  w.line(`        /** Returns the body of status ${spec.output.accepted.status}, for an input that the validator accepts. */`);
  w.line(`        ${validator}.Accepted accepted(${validator}.Input input, ${request}, ExecutionContext context);`);
  w.line();
  w.line(`        /** Returns the body of status ${spec.output.rejected.status}, for an input that the validator rejects. */`);
  w.line(`        ${validator}.Rejected rejected(${request}, ExecutionContext context);`);
  for (const rule of model.rules) {
    w.line();
    w.line(`        /** Returns the body of status ${rule.status}, for an input that breaks the rule of this response. */`);
    w.line(`        ${validator}.${rule.record} ${rule.method}(${request}, ExecutionContext context);`);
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
  w.block(itemStatements(spec, expression));
  if (hasBody) {
    w.line("        JsonNode body = bodyOf(request);");
    w.line("        if (body != null) {");
    w.line('            input.set("body", body);');
    w.line("        }");
  }
  w.line(`        ${validator}.Checked checked = ${validator}.check(input);`);
  w.block(
    answerStatements(spec, model, (method, args) => (args === "typed" ? `responses.${method}(checked.input(), request, context)` : `responses.${method}(request, context)`)),
  );
  w.line("        return request.createResponseBuilder(HttpStatusType.custom(status))");
  w.line('            .header("content-type", "application/json")');
  w.line("            .body(MAPPER.writeValueAsString(value))");
  w.line("            .build();");
  w.line("    }");
  if (hasPath || hasQuery) {
    w.line();
    w.line("    /** The text of the item {@code name} in {@code items}; null when there is none. */");
    w.line("    private static String lookup(Map<String, String> items, String name) {");
    w.line("        return items == null ? null : items.get(name);");
    w.line("    }");
  }
  if (hasHeader) {
    w.line();
    w.line("    /** The text of the first header whose name equals {@code name} without regard to ASCII case. */");
    w.line("    private static String headerText(Map<String, String> headers, String name) {");
    w.line("        if (headers != null) {");
    w.line("            for (Map.Entry<String, String> entry : headers.entrySet()) {");
    w.line("                if (sameName(entry.getKey(), name)) {");
    w.line("                    return entry.getValue();");
    w.line("                }");
    w.line("            }");
    w.line("        }");
    w.line("        return null;");
    w.line("    }");
    w.line();
    w.block(SAME_NAME);
  }
  if (outside(spec).some(isLiteral)) {
    w.line();
    w.block(PUT_TEXT);
  }
  if (outside(spec).some((item) => !isLiteral(item))) {
    w.line();
    w.block(PUT_JSON);
  }
  if (hasBody || outside(spec).some((item) => !isLiteral(item))) {
    w.line();
    w.block(PARSE);
  }
  if (hasBody) {
    w.line();
    w.block([
      BODY_DOC,
      "    private static JsonNode bodyOf(HttpRequestMessage<Optional<String>> request) {",
      "        Optional<String> body = request.getBody();",
      '        String text = body == null ? "" : body.orElse("");',
      "        return text.isEmpty() ? MAPPER.createObjectNode() : parse(text);",
      "    }",
    ]);
  }
  w.line("}");
  return w.file(`main/java/${PACKAGE_PATH}/${owner}.java`);
}

const SAME_JSON = [
  "    /** Whether two JSON trees are equal, numbers by value. */",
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

const LOAD_REQUESTS = (spec: Spec, testClass: string): string[] => [
  "    private static JsonNode loadRequests() {",
  `        try (InputStream stream = ${testClass}.class.getResourceAsStream(${quote(`/${PACKAGE_PATH}/${spec.endpoint}.requests.json`)})) {`,
  "            return MAPPER.readTree(stream);",
  "        } catch (IOException exception) {",
  "            throw new UncheckedIOException(exception);",
  "        }",
  "    }",
];

/** The callbacks of a recorder, which answer with the sample body of the response they stand for. */
function recorderMethods(model: Model, platform: "lambda" | "azure"): string[] {
  const { validator } = model;
  const params = (typed: boolean): string => {
    const tail = platform === "lambda" ? "JsonNode event, Context context" : "HttpRequestMessage<Optional<String>> request, ExecutionContext context";
    return typed ? `${validator}.Input input, ${tail}` : tail;
  };
  const target = platform === "lambda" ? "event" : "request";
  const lines: string[] = [];
  const method = (name: string, type: string, call: string, typed: boolean): void => {
    lines.push("", "        @Override");
    lines.push(`        ${platform === "lambda" ? "protected" : "public"} ${validator}.${type} ${name}(${params(typed)}) {`);
    if (typed) lines.push("            this.input = input;");
    lines.push(`            return answer(${quote(call)}, ${validator}.${type}.class, ${target}, context);`, "        }");
  };
  method("accepted", "Accepted", "accepted", true);
  method("rejected", "Rejected", "rejected", false);
  for (const rule of model.rules) method(rule.method, rule.record, `rule:${rule.id}`, false);
  return lines;
}

function lambdaTestFile(spec: Spec, hasAccepted: boolean): GeneratedFile {
  const model = names(spec, "AwsLambda");
  const { validator, owner } = model;
  const testClass = `${owner}Test`;
  // The tests on the body of the accepted request need an accepted case to start from.
  const hasBody = spec.locations.includes("body") && hasAccepted;
  const w = new CodeWriter();
  w.line(header(spec));
  w.line(`package ${PACKAGE};`);
  w.line();
  for (const name of ["assertEquals", "assertNotNull", "assertNull", "assertSame", "assertTrue"]) w.line(`import static org.junit.jupiter.api.Assertions.${name};`);
  w.line();
  sortedImports(w, [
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
    ...MAPPER_IMPORTS,
  ]);
  w.line(`/** Tests of {@link ${owner}} on the requests of the request case file. */`);
  w.line(`class ${testClass} {`);
  w.block(MAPPER);
  w.line("    private static final JsonNode REQUESTS = loadRequests();");
  w.line("    private static final Context CONTEXT =");
  w.line("        (Context) Proxy.newProxyInstance(Context.class.getClassLoader(), new Class<?>[] {Context.class}, (proxy, method, arguments) -> null);");
  w.line();
  w.line("    /** Answers with the sample body of the response a request needs, and records what it was called with. */");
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
  w.block(recorderMethods(model, "lambda"));
  w.line("    }");
  w.line();
  w.block(LOAD_REQUESTS(spec, testClass));
  w.line();
  w.line("    static Stream<Arguments> requests() {");
  w.line("        List<Arguments> arguments = new ArrayList<>();");
  w.line('        for (JsonNode entry : REQUESTS.get("cases").values()) {');
  w.line('            String id = entry.get("id").stringValue();');
  w.line('            arguments.add(Arguments.of(id + " payload 1.0", entry, false));');
  w.line('            arguments.add(Arguments.of(id + " payload 2.0", entry, true));');
  w.line("        }");
  w.line("        return arguments.stream();");
  w.line("    }");
  w.line();
  w.block([
    '    @ParameterizedTest(name = "{0}", allowZeroInvocations = true)',
    '    @MethodSource("requests")',
    "    void answersRequest(String name, JsonNode entry, boolean v2) throws IOException {",
    "        Recorder handler = new Recorder();",
    '        ObjectNode event = event(entry.get("request"), entry.has("base64"), v2);',
    '        String call = entry.get("response").stringValue();',
    '        assertAnswer(name, handler, send(handler, event), entry.get("status").intValue(), call, event);',
    '        if (call.equals("accepted")) {',
    `            ${validator}.Input expected = ${validator}.check(entry.get("input")).input();`,
    "            assertNotNull(expected, name);",
    "            assertEquals(expected, handler.input, name);",
    "        } else {",
    "            assertNull(handler.input, name);",
    "        }",
    "    }",
  ]);
  if (hasBody) {
    const rejected = spec.output.rejected.status;
    w.line();
    w.block([
      "    static Stream<Arguments> undecodableBodies() {",
      "        List<Arguments> arguments = new ArrayList<>();",
      '        for (String text : List.of("*", "/w==")) {',
      '            arguments.add(Arguments.of("Base64 text " + text + " payload 1.0", text, false));',
      '            arguments.add(Arguments.of("Base64 text " + text + " payload 2.0", text, true));',
      "        }",
      "        return arguments.stream();",
      "    }",
      "",
      '    @ParameterizedTest(name = "{0}")',
      '    @MethodSource("undecodableBodies")',
      "    void answersRejectedForBase64BodyThatIsNotText(String name, String text, boolean v2) throws IOException {",
      "        assertRejected(name, withBase64Body(text, v2));",
      "    }",
      "",
      "    @ParameterizedTest(name = \"payload {0}\")",
      '    @MethodSource("payloads")',
      "    void answersRejectedForBase64BodyWithoutPadding(boolean v2) throws IOException {",
      '        String text = acceptedRequest().get("body").stringValue();',
      "        while (text.getBytes(StandardCharsets.UTF_8).length % 3 == 0) {",
      '            text += " ";',
      "        }",
      "        String unpadded = Base64.getEncoder().withoutPadding().encodeToString(text.getBytes(StandardCharsets.UTF_8));",
      '        assertRejected("Base64 text without padding", withBase64Body(unpadded, v2));',
      "    }",
      "",
      "    static Stream<Arguments> payloads() {",
      "        return Stream.of(Arguments.of(false), Arguments.of(true));",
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
      "    /** The event of the accepted request with {@code text} as its body, which is marked as Base64 text. */",
      "    private static ObjectNode withBase64Body(String text, boolean v2) {",
      "        ObjectNode event = event(acceptedRequest(), false, v2);",
      '        event.put("body", text);',
      '        event.put("isBase64Encoded", true);',
      "        return event;",
      "    }",
      "",
      "    private static void assertRejected(String name, ObjectNode event) throws IOException {",
      "        Recorder handler = new Recorder();",
      `        assertAnswer(name, handler, send(handler, event), ${rejected}, "rejected", event);`,
      "        assertNull(handler.input, name);",
      "    }",
    ]);
  }
  w.line();
  w.block([
    "    private static JsonNode send(Recorder handler, ObjectNode event) throws IOException {",
    "        ByteArrayOutputStream output = new ByteArrayOutputStream();",
    "        handler.handleRequest(new ByteArrayInputStream(MAPPER.writeValueAsBytes(event)), output, CONTEXT);",
    "        return MAPPER.readTree(output.toByteArray());",
    "    }",
    "",
    "    /** Asserts the response, that only the callback of {@code call} ran once, and that it received the event and the context. */",
    "    private static void assertAnswer(String name, Recorder handler, JsonNode response, int status, String call, ObjectNode event) {",
    '        assertEquals(status, response.get("statusCode").intValue(), name);',
    '        assertEquals("application/json", response.get("headers").get("content-type").stringValue(), name);',
    '        assertTrue(sameJson(REQUESTS.get("responses").get(call), MAPPER.readTree(response.get("body").stringValue())), name);',
    "        assertEquals(List.of(call), handler.calls, name);",
    "        assertEquals(event, handler.event, name);",
    "        assertSame(CONTEXT, handler.context, name);",
    "    }",
    "",
    "    /** The event of a request: payload 1.0 sends null for what is empty, payload 2.0 leaves it out and lower-cases header names. */",
    "    private static ObjectNode event(JsonNode request, boolean base64, boolean v2) {",
    "        ObjectNode event = MAPPER.createObjectNode();",
    "        if (v2) {",
    '            event.put("version", "2.0");',
    "        }",
    '        putMap(event, "pathParameters", request.get("path"), v2, false);',
    '        putMap(event, "queryStringParameters", request.get("query"), v2, false);',
    '        putMap(event, "headers", request.get("header"), v2, v2);',
    '        JsonNode body = request.get("body");',
    "        if (body.isNull()) {",
    "            if (!v2) {",
    '                event.putNull("body");',
    "            }",
    "        } else if (base64) {",
    '            event.put("body", Base64.getEncoder().encodeToString(body.stringValue().getBytes(StandardCharsets.UTF_8)));',
    "        } else {",
    '            event.put("body", body.stringValue());',
    "        }",
    "        if (base64 || !v2) {",
    '            event.put("isBase64Encoded", base64);',
    "        }",
    "        return event;",
    "    }",
    "",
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
  ]);
  w.block(SAME_JSON);
  w.line("}");
  return w.file(`test/java/${PACKAGE_PATH}/${testClass}.java`);
}

function azureTestFile(spec: Spec): GeneratedFile {
  const model = names(spec, "AzureFunctions");
  const { validator, owner } = model;
  const testClass = `${owner}Test`;
  const w = new CodeWriter();
  w.line(header(spec));
  w.line(`package ${PACKAGE};`);
  w.line();
  for (const name of ["assertEquals", "assertNotNull", "assertNull", "assertSame", "assertTrue"]) w.line(`import static org.junit.jupiter.api.Assertions.${name};`);
  w.line();
  sortedImports(w, [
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
  const request = "HttpRequestMessage<Optional<String>> request";
  w.line(`/** Tests of {@link ${owner}} on the requests of the request case file. */`);
  w.line(`class ${testClass} {`);
  w.block(MAPPER);
  w.line("    private static final JsonNode REQUESTS = loadRequests();");
  w.line("    private static final ExecutionContext CONTEXT = new FakeContext();");
  w.line();
  w.block([
    "    /** A request that holds what the test sets. */",
    "    private static final class FakeRequest implements HttpRequestMessage<Optional<String>> {",
    "        private final Map<String, String> headers;",
    "        private final Map<String, String> query;",
    "        private final Optional<String> body;",
    "",
    "        FakeRequest(Map<String, String> headers, Map<String, String> query, Optional<String> body) {",
    "            this.headers = headers;",
    "            this.query = query;",
    "            this.body = body;",
    "        }",
    "",
    "        @Override",
    "        public URI getUri() {",
    `            return URI.create("http://localhost/api/" + ${owner}.ROUTE);`,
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
    "        public Optional<String> getBody() {",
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
    "    /** Answers with the sample body of the response a request needs, and records what it was called with. */",
    `    private static final class Recorder implements ${owner}.Responses {`,
    "        final List<String> calls = new ArrayList<>();",
    `        ${validator}.Input input;`,
    "        HttpRequestMessage<Optional<String>> request;",
    "        ExecutionContext context;",
    "",
    `        private <T> T answer(String call, Class<T> type, ${request}, ExecutionContext context) {`,
    "            calls.add(call);",
    "            this.request = request;",
    "            this.context = context;",
    '            return MAPPER.treeToValue(REQUESTS.get("responses").get(call), type);',
    "        }",
  ]);
  w.block(recorderMethods(model, "azure"));
  w.line("    }");
  w.line();
  w.block(LOAD_REQUESTS(spec, testClass));
  w.line();
  w.block([
    "    static Stream<Arguments> requests() {",
    "        List<Arguments> arguments = new ArrayList<>();",
    '        for (JsonNode entry : REQUESTS.get("cases").values()) {',
    '            String id = entry.get("id").stringValue();',
    '            arguments.add(Arguments.of(id + " as written", entry, false));',
    '            arguments.add(Arguments.of(id + " lower-cased headers and nothing for what is empty", entry, true));',
    "        }",
    "        return arguments.stream();",
    "    }",
    "",
    '    @ParameterizedTest(name = "{0}", allowZeroInvocations = true)',
    '    @MethodSource("requests")',
    "    void answersRequest(String name, JsonNode entry, boolean sparse) {",
    '        JsonNode wire = entry.get("request");',
    '        JsonNode text = wire.get("body");',
    "        Optional<String> body = text.isNull() ? (sparse ? null : Optional.empty()) : Optional.of(text.stringValue());",
    '        FakeRequest request = new FakeRequest(map(wire.get("header"), sparse, sparse), map(wire.get("query"), sparse, false), body);',
    "        Recorder recorder = new Recorder();",
    `        HttpResponseMessage response = ${owner}.handle(request, map(wire.get("path"), sparse, false), CONTEXT, recorder);`,
    '        String call = entry.get("response").stringValue();',
    '        assertEquals(entry.get("status").intValue(), response.getStatusCode(), name);',
    '        assertEquals("application/json", response.getHeader("content-type"), name);',
    '        assertTrue(sameJson(REQUESTS.get("responses").get(call), MAPPER.readTree((String) response.getBody())), name);',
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
    "    /** The items as a map; null when {@code nullWhenEmpty} is set and there is no item. */",
    "    private static Map<String, String> map(JsonNode items, boolean nullWhenEmpty, boolean lowerCase) {",
    "        if (nullWhenEmpty && items.size() == 0) {",
    "            return null;",
    "        }",
    "        Map<String, String> map = new LinkedHashMap<>();",
    "        for (Map.Entry<String, JsonNode> item : items.properties()) {",
    "            map.put(lowerCase ? item.getKey().toLowerCase(Locale.ROOT) : item.getKey(), item.getValue().stringValue());",
    "        }",
    "        return map;",
    "    }",
    "",
  ]);
  w.block(SAME_JSON);
  w.line("}");
  return w.file(`test/java/${PACKAGE_PATH}/${testClass}.java`);
}

/** The handler of `platform` for the validator of `spec`. */
export function handlerFiles(spec: Spec, platform: Platform): GeneratedFile[] {
  return [platform === "aws-lambda" ? lambdaFile(spec) : azureFile(spec)];
}

/** The tests of the handler of `platform`, and the request case file that `requests` holds. */
export function handlerTestFiles(spec: Spec, platform: Platform, requests: string): GeneratedFile[] {
  const cases = (JSON.parse(requests) as { cases: Array<{ response: string }> }).cases;
  const hasAccepted = cases.some((entry) => entry.response === "accepted");
  return [platform === "aws-lambda" ? lambdaTestFile(spec, hasAccepted) : azureTestFile(spec), { path: `test/resources/${PACKAGE_PATH}/${spec.endpoint}.requests.json`, content: requests }];
}
