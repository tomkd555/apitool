import { decodeRequest, responseOf, type WireRequest } from "../core/requests.js";
import { hasFormBody, hasReplies, type Spec } from "../core/schema.js";
import { CodeWriter, featuresOf, type GeneratedFile } from "./code.js";
import { GOOGLE_FAKES, writeGoogleTestHead } from "./java-google-test-head.js";
import { bodyForms, hasBytesBody, itemsOf, type Model, names } from "./java-handler.js";
import { assertBodyCall, assertBodyMethod, bodyRecorder, BYTES_OF, callChecks, expectedBody, LOAD_REQUESTS, replyImports, replyRecorder, replyTests, SAME_JSON, servedMembers, TEXTS_OF } from "./java-test-support.js";
import { PACKAGE_PATH, quote } from "./java.js";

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

export function googleTestFile(spec: Spec, answered: Set<string>, requests: string): GeneratedFile {
  const model = names(spec, "google-cloud-functions");
  const { owner } = model;
  const testClass = `${owner}Test`;
  const replies = hasReplies(spec);
  const added = replies ? replyImports(spec, answered) : { statics: [], classes: [] };
  const bytes = hasBytesBody(spec);
  const forms = bodyForms(spec);
  const written = forms.text || forms.binary;
  const hasPath = itemsOf(spec, "path").length > 0;
  const base = acceptedOf(requests);
  const pathTests = hasPath && base !== undefined;
  const sentPath = hasPath ? 'pathOf(wire.get("path"), "")' : "PATH";
  const bodyRows = spec.locations.includes("body") && !bytes && base !== undefined ? undecodableRows(spec, base) : [];
  const rejected = spec.output.rejected.status;
  const w = new CodeWriter();
  writeGoogleTestHead(w, spec, model, added);
  w.block(GOOGLE_FAKES);
  w.block(replies ? replyRecorder(spec, model) : bodyRecorder(spec, model));
  w.line();
  w.block(servedMembers(model));
  w.line();
  w.block(LOAD_REQUESTS(spec, testClass));
  w.line();
  w.block(googleAnswerLines(spec, model, sentPath));
  if (pathTests) w.block(GOOGLE_PATH_TESTS);
  if (bodyRows.length > 0) w.block(googleBodyLines(spec, base, bodyRows, sentPath));
  if (pathTests || bodyRows.length > 0) w.block(googleRejectedLines(replies, rejected));
  if (replies) {
    const tests = replyTests(spec, model, answered, { status: "RESPONSE.status()", headers: "RESPONSE.headers()" });
    w.block(tests);
    w.line();
    if (tests.some((line) => line.includes("respond("))) {
      w.block([
        "    private static FakeResponse respond(Recorder recorder, JsonNode entry) throws Exception {",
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
  w.block(googleSendLines(spec, model));
  w.block(SAME_JSON);
  w.line("}");
  return w.file(`test/java/${PACKAGE_PATH}/${testClass}.java`);
}

function googleAnswer(spec: Spec, model: Model, target: string): string[] {
  const replies = hasReplies(spec);
  const features = featuresOf(spec);
  const forms = bodyForms(spec);
  const written = forms.text || forms.binary;
  return replies
    ? [
        `        assertEquals(headersOf(${target}), response.headers(), name);`,
        ...(features.bodiless
          ? [
              `        JsonNode expected = ${expectedBody(model, target, "reasons")};`,
              "        if (expected == null) {",
              "            assertEquals(0, response.body().length, name);",
              "        } else {",
              written ? `            ${assertBodyCall(spec, "name, response", "expected", target)}` : "            assertTrue(sameJson(expected, MAPPER.readTree(response.body())), name);",
              "        }",
            ]
          : [written ? `        ${assertBodyCall(spec, "name, response", expectedBody(model, target, "reasons"), target)}` : `        assertTrue(sameJson(${expectedBody(model, target, "reasons")}, MAPPER.readTree(response.body())), name);`]),
      ]
    : [
        `        assertEquals(Map.of("content-type", ${features.typed ? "CONTENT_TYPES.get(call)" : '"application/json"'}), response.headers(), name);`,
        written ? `        ${assertBodyCall(spec, "name, response", expectedBody(model, "call", "reasons"), "call")}` : `        assertTrue(sameJson(${expectedBody(model, "call", "reasons")}, MAPPER.readTree(response.body())), name);`,
      ];
}

function googleAnswerLines(spec: Spec, model: Model, sentPath: string): string[] {
  const { validator } = model;
  const replies = hasReplies(spec);
  return [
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
    "    void answersRequest(String name, JsonNode entry, boolean lowerCase) throws Exception {",
    '        JsonNode wire = entry.get("request");',
    `        FakeRequest request = requestOf(wire, ${sentPath}, bodyOf(wire), lowerCase);`,
    replies ? "        Recorder recorder = recorderOf(entry);" : "        Recorder recorder = new Recorder();",
    '        String call = entry.get("response").stringValue();',
    `        assertAnswer(name, recorder, send(recorder, request), entry.get("status").intValue(), call, ${replies ? "sentOf(entry), " : ""}request);`,
    '        if (call.equals("accepted")) {',
    `            ${validator}.Input expected = ${validator}.check(entry.get("input"));`,
    "            assertNotNull(expected, name);",
    "            assertEquals(expected, recorder.input, name);",
    "        } else {",
    "            assertNull(recorder.input, name);",
    "        }",
    "    }",
    "",
  ];
}

const GOOGLE_PATH_TESTS = [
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
  "    void answersRejectedForPath(String name, String path) throws Exception {",
  "        JsonNode wire = acceptedRequest();",
  "        assertRejected(name, requestOf(wire, path, bodyOf(wire), false));",
  "    }",
  "",
];

function googleBodyLines(spec: Spec, base: WireRequest | undefined, bodyRows: string[], sentPath: string): string[] {
  const extraString = bodyRows.some((row) => row.includes("withExtraString("));
  return [
    "    static Stream<Arguments> undecodableBodies() {",
    `        byte[] base = ${base?.body === null ? (hasFormBody(spec) ? '""' : '"{}"') : 'acceptedRequest().get("body").stringValue()'}.getBytes(StandardCharsets.UTF_8);`,
    "        return Stream.of(",
    ...bodyRows.map((row, index) => `            ${row}${index < bodyRows.length - 1 ? "," : ");"}`),
    "    }",
    "",
    '    @ParameterizedTest(name = "{0}")',
    '    @MethodSource("undecodableBodies")',
    "    void answersRejectedForBody(String name, byte[] body) throws Exception {",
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
  ];
}

function googleRejectedLines(replies: boolean, rejected: number): string[] {
  return [
    "    private static JsonNode acceptedRequest() {",
    '        for (JsonNode entry : REQUESTS.get("cases").values()) {',
    '            if (entry.get("response").stringValue().equals("accepted")) {',
    '                return entry.get("request");',
    "            }",
    "        }",
    '        throw new IllegalStateException("no accepted request");',
    "    }",
    "",
    "    private static void assertRejected(String name, FakeRequest request) throws Exception {",
    "        Recorder recorder = new Recorder();",
    `        assertAnswer(name, recorder, send(recorder, request), ${rejected}, "rejected", ${replies ? '"rejected", ' : ""}request);`,
    "        assertNull(recorder.input, name);",
    "    }",
    "",
  ];
}

function googleSendLines(spec: Spec, model: Model): string[] {
  const { validator, owner } = model;
  const replies = hasReplies(spec);
  const bytes = hasBytesBody(spec);
  const hasPath = itemsOf(spec, "path").length > 0;
  return [
    "    private static FakeResponse send(Recorder recorder, FakeRequest request) throws Exception {",
    "        FakeResponse response = new FakeResponse();",
    `        new ${owner}(recorder).service(request, response);`,
    "        return response;",
    "    }",
    "",
    `    private static void assertAnswer(String name, Recorder recorder, FakeResponse response, int status, String call, ${replies ? "String sent, " : ""}FakeRequest request) throws Exception {`,
    "        List<String> reasons = reasonsOf(request);",
    "        assertEquals(status, response.status(), name);",
    ...googleAnswer(spec, model, "sent"),
    ...callChecks(model, "recorder"),
    "    }",
    "",
    "    /** The reasons for which the validator rejects the input of {@code request}; empty for an accepted input. */",
    "    private static List<String> reasonsOf(FakeRequest request) throws IOException {",
    "        try {",
    `            ${validator}.validate(request);`,
    "            return List.of();",
    `        } catch (${validator}.InvalidInputException exception) {`,
    "            return exception.reasons();",
    "        }",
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
  ];
}
