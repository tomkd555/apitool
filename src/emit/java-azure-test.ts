import { hasReplies, hasStyles, type Spec } from "../core/schema.js";
import { CodeWriter, featuresOf, type GeneratedFile } from "./code.js";
import { bodyForms, hasBytesBody, itemsOf, type Model, names, routeOf, sortedImports } from "./java-handler.js";
import { MAPPER, MAPPER_IMPORTS } from "./java-mapper.js";
import { answerChecks, assertBodyMethod, AZURE_ANSWER, azureReplyTests, bodyRecorder, BYTES_OF, contentTypeMap, eachCaseTwice, LOAD_REQUESTS, replyImports, replyRecorder, SAME_JSON, servedMembers, TEXTS_OF } from "./java-test-support.js";
import { header, PACKAGE, PACKAGE_PATH, quote } from "./java.js";

export function azureTestFile(spec: Spec, answered: Set<string>): GeneratedFile {
  const model = names(spec, "azure-functions");
  const { owner } = model;
  const testClass = `${owner}Test`;
  const replies = hasReplies(spec);
  const added = replies ? replyImports(spec, answered) : { statics: [], classes: [] };
  const w = new CodeWriter();
  writeAzureTestHead(w, spec, model, added);
  w.block([...fakeRequestLines(spec, model), "", ...AZURE_FAKES]);
  w.block(replies ? replyRecorder(spec, model) : bodyRecorder(spec, model));
  w.line();
  w.block(servedMembers(model));
  w.line();
  w.block(LOAD_REQUESTS(spec, testClass));
  w.line();
  w.block([...azureAnswerLines(spec, model), ...azureHelperLines(spec, model, answered)]);
  w.block(SAME_JSON);
  w.line("}");
  return w.file(`test/java/${PACKAGE_PATH}/${testClass}.java`);
}

function writeAzureTestHead(w: CodeWriter, spec: Spec, model: Model, added: { statics: string[]; classes: string[] }): void {
  const testClass = `${model.owner}Test`;
  const replies = hasReplies(spec);
  const features = featuresOf(spec);
  const styles = hasStyles(spec);
  const bytes = hasBytesBody(spec);
  const forms = bodyForms(spec);
  w.line(header(spec, "azure-functions"));
  w.line(`package ${PACKAGE};`);
  w.line();
  for (const name of [...new Set(["assertArrayEquals", "assertEquals", "assertNotNull", "assertNull", "assertTrue", ...added.statics])].sort()) w.line(`import static org.junit.jupiter.api.Assertions.${name};`);
  w.line();
  sortedImports(w, [
    ...(styles || bytes ? ["java.nio.charset.StandardCharsets"] : []),
    ...(styles ? ["java.net.URLEncoder"] : []),
    ...(bytes || forms.binary ? ["java.util.Base64"] : []),
    ...added.classes.filter((name) => name !== "java.util.HashMap"),
    `apitool.handlers.${model.service}`,
    "com.microsoft.azure.functions.ExecutionContext",
    "com.microsoft.azure.functions.HttpMethod",
    "com.microsoft.azure.functions.HttpRequestMessage",
    "com.microsoft.azure.functions.HttpResponseMessage",
    "com.microsoft.azure.functions.HttpStatus",
    "com.microsoft.azure.functions.HttpStatusType",
    "com.microsoft.azure.functions.annotation.HttpTrigger",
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
    "java.util.Set",
    "java.util.logging.Logger",
    "java.util.stream.Stream",
    "org.junit.jupiter.api.DisplayName",
    "org.junit.jupiter.api.Test",
    "org.junit.jupiter.params.ParameterizedTest",
    "org.junit.jupiter.params.provider.Arguments",
    "org.junit.jupiter.params.provider.MethodSource",
    ...MAPPER_IMPORTS,
  ]);
  w.line(`class ${testClass} {`);
  w.block(MAPPER);
  w.line("    private static final JsonNode REQUESTS = loadRequests();");
  w.line("    private static final ExecutionContext CONTEXT = new FakeContext();");
  if (replies || features.typed) w.block(contentTypeMap(spec));
  w.line();
}

function fakeRequestLines(spec: Spec, model: Model): string[] {
  const styles = hasStyles(spec);
  return [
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
    styles ? "            return uri;" : `            return URI.create(${quote(`http://localhost/api/${routeOf(spec)}`)});`,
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
  ];
}

const AZURE_FAKES = [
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
];

function azureAnswerLines(spec: Spec, model: Model): string[] {
  const { validator } = model;
  const replies = hasReplies(spec);
  const styles = hasStyles(spec);
  return [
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
    '        HttpResponseMessage response = send(recorder, request, wire.get("path"));',
    '        List<String> reasons = reasonsOf(request, wire.get("path"));',
    '        String call = entry.get("response").stringValue();',
    '        assertEquals(entry.get("status").intValue(), response.getStatusCode(), name);',
    ...answerChecks(spec, model, AZURE_ANSWER),
    '        if (call.equals("accepted")) {',
    `            ${validator}.Input expected = ${validator}.check(entry.get("input"));`,
    "            assertNotNull(expected, name);",
    "            assertEquals(expected, recorder.input, name);",
    "        } else {",
    "            assertNull(recorder.input, name);",
    "        }",
    "    }",
  ];
}

function azureHelperLines(spec: Spec, model: Model, answered: Set<string>): string[] {
  const { validator, owner } = model;
  const replies = hasReplies(spec);
  const styles = hasStyles(spec);
  const bytes = hasBytesBody(spec);
  const forms = bodyForms(spec);
  const written = forms.text || forms.binary;
  const bindings = itemsOf(spec, "path").map((item) => item.name);
  const route = quote(routeOf(spec));
  return [
    "",
    "    @Test",
    '    @DisplayName("routes the path and the method of the spec")',
    "    void routesPathOfSpec() throws NoSuchMethodException {",
    `        HttpTrigger trigger = ${owner}.class.getMethod("run", ${["HttpRequestMessage.class", ...bindings.map(() => "String.class"), "ExecutionContext.class"].join(", ")}).getParameters()[0].getAnnotation(HttpTrigger.class);`,
    `        assertEquals(${route}, trigger.route());`,
    `        assertArrayEquals(new HttpMethod[] {HttpMethod.${spec.method}}, trigger.methods());`,
    "    }",
    "",
    `    private static HttpResponseMessage send(Recorder recorder, FakeRequest request, JsonNode path) {`,
    `        return new ${owner}(recorder).run(${["request", ...bindings.map((name) => `pathText(path, ${quote(name)})`), "CONTEXT"].join(", ")});`,
    "    }",
    "",
    "    /** The reasons for which the validator rejects the input of {@code request}; empty for an accepted input. */",
    "    private static List<String> reasonsOf(FakeRequest request, JsonNode path) {",
    "        try {",
    `            ${validator}.validate(request, map(path, false, false));`,
    "            return List.of();",
    `        } catch (${validator}.InvalidInputException exception) {`,
    "            return exception.reasons();",
    "        }",
    "    }",
    "",
    ...(bindings.length > 0
      ? ["    /** The text of the path item {@code name} that the function binds; null where the request has none. */", "    private static String pathText(JsonNode path, String name) {", "        return path.has(name) ? path.get(name).stringValue() : null;", "    }", ""]
      : []),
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
          `        return URI.create(${quote(`http://localhost/api/${routeOf(spec)}`)} + (parts.isEmpty() ? "" : "?" + String.join("&", parts)));`,
          "    }",
          "",
        ]
      : []),
  ];
}
