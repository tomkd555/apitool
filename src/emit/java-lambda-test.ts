import { hasFormBody, hasReplies, hasStyles, type Spec } from "../core/schema.js";
import { CodeWriter, featuresOf, type GeneratedFile } from "./code.js";
import { bodyForms, hasBytesBody, isBinaryBody, type Model, names, sortedImports } from "./java-handler.js";
import { MAPPER, MAPPER_IMPORTS } from "./java-mapper.js";
import { answerChecks, assertBodyMethod, bodyRecorder, BYTES_OF, contentTypeMap, eachCaseTwice, LAMBDA_ANSWER, LOAD_REQUESTS, replyImports, replyRecorder, replyTests, SAME_JSON, servedMembers, TEXTS_OF } from "./java-test-support.js";
import { header, PACKAGE, PACKAGE_PATH } from "./java.js";

export function lambdaTestFile(spec: Spec, hasAccepted: boolean, answered: Set<string>): GeneratedFile {
  const model = names(spec, "aws-lambda");
  const { owner } = model;
  const testClass = `${owner}Test`;
  const replies = hasReplies(spec);
  const added = replies ? replyImports(spec, answered) : { statics: [], classes: [] };
  // The tests on the body of the accepted request need an accepted case to start from.
  const hasBody = spec.locations.includes("body") && hasAccepted;
  const styles = hasStyles(spec);
  const cookies = spec.locations.includes("cookie");
  const bytes = hasBytesBody(spec);
  const forms = bodyForms(spec);
  const written = forms.text || forms.binary;
  const w = new CodeWriter();
  writeLambdaTestHead(w, spec, model, added, hasBody);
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
    w.line();
    // Both payload versions carry a Base64 body in `body` and `isBase64Encoded`, so version 2.0 shows how the handler reads it.
    w.block(lambdaBodyTests(spec, bytes, replies));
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
  w.block([...lambdaSendLines(spec, model), ...(bytes ? [...BYTES_OF, ""] : []), ...lambdaEventLines(bytes, styles, cookies), ...lambdaMapLines(styles, cookies)]);
  w.block(SAME_JSON);
  w.line("}");
  return w.file(`test/java/${PACKAGE_PATH}/${testClass}.java`);
}

function writeLambdaTestHead(w: CodeWriter, spec: Spec, model: Model, added: { statics: string[]; classes: string[] }, hasBody: boolean): void {
  const { validator, owner } = model;
  const testClass = `${owner}Test`;
  const replies = hasReplies(spec);
  const features = featuresOf(spec);
  const styles = hasStyles(spec);
  const cookies = spec.locations.includes("cookie");
  const bytes = hasBytesBody(spec);
  const forms = bodyForms(spec);
  w.line(header(spec, "aws-lambda"));
  w.line(`package ${PACKAGE};`);
  w.line();
  for (const name of ["assertEquals", "assertNotNull", "assertNull", "assertTrue", ...(forms.binary ? ["assertArrayEquals"] : []), ...added.statics].sort()) w.line(`import static org.junit.jupiter.api.Assertions.${name};`);
  w.line();
  sortedImports(w, [
    ...added.classes,
    `apitool.handlers.${model.service}`,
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
    "java.util.Set",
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
  w.block(replies ? replyRecorder(spec, model) : bodyRecorder(spec, model));
  w.line();
  w.block(servedMembers(model));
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
    `            ${validator}.Input expected = ${validator}.check(entry.get("input"));`,
    "            assertNotNull(expected, name);",
    "            assertEquals(expected, handler.input, name);",
    "        } else {",
    "            assertNull(handler.input, name);",
    "        }",
    "    }",
  ]);
}

function lambdaBodyTests(spec: Spec, bytes: boolean, replies: boolean): string[] {
  const rejected = spec.output.rejected.status;
  return [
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
  ];
}

function lambdaSendLines(spec: Spec, model: Model): string[] {
  const { validator, owner } = model;
  const replies = hasReplies(spec);
  return [
    "    private static JsonNode send(Recorder handler, ObjectNode event) throws IOException {",
    "        ByteArrayOutputStream output = new ByteArrayOutputStream();",
    `        new ${owner}(handler).handleRequest(new ByteArrayInputStream(MAPPER.writeValueAsBytes(event)), output, CONTEXT);`,
    "        return MAPPER.readTree(output.toByteArray());",
    "    }",
    "",
    `    private static void assertAnswer(String name, Recorder handler, JsonNode response, int status, String call, ${replies ? "String sent, " : ""}ObjectNode event) {`,
    "        List<String> reasons = reasonsOf(event);",
    '        assertEquals(status, response.get("statusCode").intValue(), name);',
    ...answerChecks(spec, model, LAMBDA_ANSWER),
    "    }",
    "",
    "    /** The reasons for which the validator rejects the input of {@code event}; empty for an accepted input. */",
    "    private static List<String> reasonsOf(ObjectNode event) {",
    "        try {",
    `            ${validator}.validate(MAPPER.writeValueAsBytes(event));`,
    "            return List.of();",
    `        } catch (${validator}.InvalidInputException exception) {`,
    "            return exception.reasons();",
    "        }",
    "    }",
    "",
  ];
}

function lambdaEventLines(bytes: boolean, styles: boolean, cookies: boolean): string[] {
  return [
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
  ];
}

function lambdaMapLines(styles: boolean, cookies: boolean): string[] {
  return [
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
  ];
}
