import { defaultResponse, hasReplies, hasStyles, headerTypeOf, type ResponseDef, responsesOf, type Spec } from "../core/schema.js";
import { featuresOf } from "./code.js";
import { bodyForms, bodyType, hasBytesBody, type Model, type Reply } from "./java-handler.js";
import { PACKAGE_PATH, quote } from "./java.js";

/** The call of `assertBody` for the response `target`, whose sample is `expected`; the helper takes the content type where the bodies take more than one form. */
export function assertBodyCall(spec: Spec, args: string, expected: string, target: string): string {
  const forms = bodyForms(spec);
  return `assertBody(${args}, ${expected}${Object.values(forms).filter(Boolean).length > 1 ? `, CONTENT_TYPES.get(${target})` : ""});`;
}

/** The method of a test class that asserts the body of a response, for the body forms of the spec. `check` holds the statements of each form, written at the indent of a method body. */
export function assertBodyMethod(spec: Spec, subject: string, prelude: string[], check: { binary: string[]; text: string[]; json: string[] }): string[] {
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

export const SAME_JSON = [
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
export const eachCaseTwice = (first: string, firstFlag: string, second: string, secondFlag: string): string[] => [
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

export const LOAD_REQUESTS = (spec: Spec, testClass: string): string[] => [
  "    private static JsonNode loadRequests() {",
  `        try (InputStream stream = ${testClass}.class.getResourceAsStream(${quote(`/${PACKAGE_PATH}/${spec.endpoint}.requests.json`)})) {`,
  "            return MAPPER.readTree(stream);",
  "        } catch (IOException exception) {",
  "            throw new UncheckedIOException(exception);",
  "        }",
  "    }",
];

/** The calls of the service that the request cases answer with: `accepted` for `handle`, then `rejected` and the rules where the service has a method for them. */
const servedCalls = (model: Model): string[] => ["accepted", ...(model.rejecting ? ["rejected"] : []), ...model.rules.flatMap((rule) => (rule.method === undefined ? [] : [`rule:${rule.id}`]))];

/** Whether a method of the service besides `handle` takes the reasons of a rejected input. */
const takesReasons = (model: Model): boolean => servedCalls(model).length > 1;

/** The members of a test class that tell which calls the service answers, and the body that the entry class fills, for `assertAnswer`. */
export function servedMembers(model: Model): string[] {
  return [
    "    /** The responses that the service gives; the entry class answers the others itself. */",
    `    private static final Set<String> SERVED = Set.of(${servedCalls(model).map(quote).join(", ")});`,
    ...(model.filled === undefined
      ? []
      : [
          "",
          `    /** The body of the response {@code sent} to a request that the case answers with {@code call}: the body of a rejected input holds the reasons of the request in {@code ${model.filled}}, and any other body is the sample of the request case file. */`,
          "    private static JsonNode expectedBody(String call, String sent, List<String> reasons) {",
          '        if (call.equals("rejected")) {',
          "            ObjectNode body = MAPPER.createObjectNode();",
          `            body.set(${quote(model.filled)}, MAPPER.valueToTree(reasons));`,
          "            return body;",
          "        }",
          '        return REQUESTS.get("responses").get(sent);',
          "    }",
        ]),
  ];
}

/** The Java expression of the body that a test expects for the response `sent`, whose request the validator rejects for `reasons`. */
export const expectedBody = (model: Model, sent: string, reasons: string): string => (model.filled === undefined ? `REQUESTS.get("responses").get(${sent})` : `expectedBody(call, ${sent}, ${reasons})`);

/** The lines of `assertAnswer` that check the calls of the service and the reasons it received; the variable `reasons` holds the reasons of the request. */
export function callChecks(model: Model, recorder: string): string[] {
  return [
    `        assertEquals(SERVED.contains(call) ? List.of(call) : List.of(), ${recorder}.calls, name);`,
    ...(takesReasons(model) ? [`        assertEquals(call.equals("accepted") || !SERVED.contains(call) ? null : reasons, ${recorder}.reasons, name);`] : []),
  ];
}

/** The methods of a recorder where the service returns bodies: each records what it received and answers with the sample body of its response. */
function recorderMethods(spec: Spec, model: Model): string[] {
  const { validator } = model;
  const lines: string[] = [];
  const method = (name: string, type: string, call: string, parameter: string, field: string, def: ResponseDef): void => {
    const returned = bodyType(validator, def, type);
    lines.push("", "        @Override", `        public ${returned} ${name}(${parameter}) {`, `            this.${field} = ${field};`, `            return answer(${quote(call)}, ${returned}.class);`, "        }");
  };
  method("handle", "Accepted", "accepted", `${validator}.Input input`, "input", spec.output.accepted);
  if (model.rejecting) method("rejected", "Rejected", "rejected", "List<String> reasons", "reasons", spec.output.rejected);
  for (const rule of model.rules) if (rule.method !== undefined) method(rule.method, rule.record, `rule:${rule.id}`, "List<String> reasons", "reasons", rule.def);
  return lines;
}

/** The recorder where the service returns bodies: a subclass of the service that records its calls and answers with the samples of the request case file. */
export function bodyRecorder(spec: Spec, model: Model): string[] {
  return [
    `    private static final class Recorder extends ${model.service} {`,
    "        final List<String> calls = new ArrayList<>();",
    `        ${model.validator}.Input input;`,
    ...(takesReasons(model) ? ["        List<String> reasons;"] : []),
    "",
    "        private <T> T answer(String call, Class<T> type) {",
    "            calls.add(call);",
    '            return MAPPER.treeToValue(REQUESTS.get("responses").get(call), type);',
    "        }",
    ...recorderMethods(spec, model),
    "    }",
  ];
}

/** The map from the target of each response with a body to its content type. */
export function contentTypeMap(spec: Spec): string[] {
  const entries = responsesOf(spec).flatMap(({ target, def }) => (def.schema ? [`Map.entry(${quote(target)}, ${quote(headerTypeOf(def))})`] : []));
  return ["    private static final Map<String, String> CONTENT_TYPES = Map.ofEntries(", ...entries.map((entry, index) => `        ${entry}${index < entries.length - 1 ? "," : ""}`), "    );"];
}

/** The recorder where the service returns replies: it answers with the replies that the request case file describes, and records what it received. */
export function replyRecorder(spec: Spec, model: Model): string[] {
  const { validator } = model;
  const features = featuresOf(spec);
  const construct = (reply: Reply): string => {
    const values = [...(reply.status === "default" ? ["status"] : []), ...(reply.body ? [`body(${quote(reply.target)}, ${reply.body}.class)`] : []), ...(reply.def.headers ? [`headers(${quote(reply.target)})`] : [])];
    return `new ${reply.record}(${values.join(", ")})`;
  };
  const lines = [`    private static final class Recorder extends ${model.service} {`, "        final List<String> calls = new ArrayList<>();", '        String select = "accepted";'];
  if (features.given) lines.push("        int status;");
  if (features.headers) lines.push("        String leftTarget;", "        String leftName;");
  lines.push(`        ${validator}.Input input;`, ...(takesReasons(model) ? ["        List<String> reasons;"] : []), "");
  lines.push("        private <T> T body(String target, Class<T> type) {", '            return MAPPER.treeToValue(REQUESTS.get("responses").get(target), type);', "        }", "");
  if (features.headers) {
    lines.push("        private Map<String, Object> headers(String target) {", "            Map<String, Object> values = new LinkedHashMap<>();");
    lines.push('            for (Map.Entry<String, JsonNode> entry : REQUESTS.get("headers").get(target).properties()) {', "                if (!target.equals(leftTarget) || !entry.getKey().equals(leftName)) {", "                    values.put(entry.getKey(), MAPPER.treeToValue(entry.getValue(), Object.class));", "                }", "            }");
    lines.push("            return values.isEmpty() ? null : values;", "        }", "");
  }
  const last = model.replies.length - 1;
  lines.push(`        private ${model.replyType} replyOf(String target) {`, "            return switch (target) {");
  model.replies.forEach((reply, index) => lines.push(`                ${index === last ? "default" : `case ${quote(reply.target)}`} -> ${construct(reply)};`));
  lines.push("            };", "        }");
  lines.push("", "        @Override", `        public ${model.replyType} handle(${validator}.Input input) {`, '            calls.add("accepted");', "            this.input = input;", "            return replyOf(select);", "        }");
  const methods: Array<[Reply, string]> = [...(model.rejecting ? [[model.rejected, "rejected"] as [Reply, string]] : []), ...model.rules.flatMap((rule): Array<[Reply, string]> => (rule.method === undefined ? [] : [[rule.reply, rule.method]]))];
  for (const [reply, method] of methods) {
    lines.push("", "        @Override", `        public ${reply.record} ${method}(List<String> reasons) {`, `            calls.add(${quote(reply.target)});`, "            this.reasons = reasons;", `            return ${construct(reply)};`, "        }");
  }
  lines.push("    }");
  return lines;
}

/** The helpers and the tests of the replies, which both platforms share. `respond` runs the handler on a case, and `status` and `headers` read a response of it. */
export function replyTests(spec: Spec, model: Model, answered: Set<string>, read: { status: string; headers: string }): string[] {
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
    lines.push('    @ParameterizedTest(name = "{0} without {1}")', `    @MethodSource(${quote(source)})`, `    void ${required ? "throwsForReplyWithoutRequiredHeader" : "answersWithoutOptionalHeader"}(String target, String header) throws Exception {`);
    lines.push("        JsonNode entry = caseOf(target);", "        Recorder handler = recorderOf(entry);", "        handler.leftTarget = target;", "        handler.leftName = header;");
    if (required) {
      lines.push("        IllegalArgumentException thrown = assertThrows(IllegalArgumentException.class, () -> respond(handler, entry));", "        assertTrue(thrown.getMessage().contains(header), header);");
    } else {
      lines.push("        Map<String, String> expected = headersOf(target);", "        expected.remove(header);", `        assertEquals(expected, ${read.headers.replace("RESPONSE", "respond(handler, entry)")}, header);`);
    }
    lines.push("    }");
  }
  if (given && answered.has(given.name)) {
    lines.push("", '    @ParameterizedTest(name = "status {0}")', "    @ValueSource(ints = {100, 599})", "    void answersDefaultReplyWithItsStatus(int status) throws Exception {");
    lines.push(`        JsonNode entry = caseOf(${quote(given.name)});`, "        Recorder handler = recorderOf(entry);", "        handler.status = status;", `        assertEquals(status, ${read.status.replace("RESPONSE", "respond(handler, entry)")});`, "    }");
    lines.push("", '    @ParameterizedTest(name = "status {0}")', "    @ValueSource(ints = {99, 600})", "    void throwsForDefaultReplyWithStatusOutsideRange(int status) {");
    lines.push(`        JsonNode entry = caseOf(${quote(given.name)});`, "        Recorder handler = recorderOf(entry);", "        handler.status = status;", "        IllegalArgumentException thrown = assertThrows(IllegalArgumentException.class, () -> respond(handler, entry));", "        assertTrue(thrown.getMessage().contains(String.valueOf(status)), String.valueOf(status));", "    }");
  }
  return lines;
}

/** The tests of the replies and the helper that runs the handler on a case, for the test class of the Azure Functions handler. */
export function azureReplyTests(spec: Spec, model: Model, answered: Set<string>): string[] {
  const tests = replyTests(spec, model, answered, { status: "RESPONSE.getStatusCode()", headers: "((FakeResponse) RESPONSE).headers()" });
  const respond = [
    "    private static HttpResponseMessage respond(Recorder recorder, JsonNode entry) {",
    '        JsonNode wire = entry.get("request");',
    '        JsonNode text = wire.get("body");',
    `        Optional<${model.wire}> body = text.isNull() ? Optional.empty() : Optional.of(${hasBytesBody(spec) ? "bytesOf(wire)" : "text.stringValue()"});`,
    `        FakeRequest request = new FakeRequest(map(wire.get("header"), false, false), map(wire.get("query"), false, false), body${hasStyles(spec) ? ', uriOf(wire.get("query"))' : ""});`,
    '        return send(recorder, request, wire.get("path"));',
    "    }",
    "",
  ];
  return [...tests, "", ...(tests.some((line) => line.includes("respond(")) ? respond : [])];
}

/** The texts of a query value in a request case: the list of a repeated name, else the one text. */
export const TEXTS_OF = [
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
export const BYTES_OF = [
  "    private static byte[] bytesOf(JsonNode request) {",
  '        String text = request.get("body").stringValue();',
  '        return request.has("bytes") ? Base64.getDecoder().decode(text) : text.getBytes(StandardCharsets.UTF_8);',
  "    }",
];

/** The imports that the tests of replies add to a test class. */
export function replyImports(spec: Spec, answered: Set<string>): { statics: string[]; classes: string[] } {
  const features = featuresOf(spec);
  const fallback = defaultResponse(spec);
  const given = fallback !== undefined && answered.has(fallback.name);
  const headers = responsesOf(spec).some(({ target, def }) => answered.has(target) && def.headers !== undefined);
  return {
    statics: given || headers ? ["assertThrows"] : [],
    classes: ["java.util.HashMap", ...(features.headers ? ["java.util.LinkedHashMap"] : []), ...(given ? ["org.junit.jupiter.params.provider.ValueSource"] : [])],
  };
}

interface AnswerRead {
  sent: string;
  headers: string;
  sample: string;
  empty: string;
  body: string;
  contentType: string;
  recorder: string;
}

export const LAMBDA_ANSWER: AnswerRead = {
  sent: "sent",
  headers: 'headerTexts(response.get("headers"))',
  sample: "expected",
  empty: 'assertEquals("", response.get("body").stringValue(), name);',
  body: 'response.get("body").stringValue()',
  contentType: 'response.get("headers").get("content-type").stringValue()',
  recorder: "handler",
};

export const AZURE_ANSWER: AnswerRead = {
  sent: "sentOf(entry)",
  headers: "((FakeResponse) response).headers()",
  sample: "sample",
  empty: "assertNull(response.getBody(), name);",
  body: "(String) response.getBody()",
  contentType: 'response.getHeader("content-type")',
  recorder: "recorder",
};

export function answerChecks(spec: Spec, model: Model, read: AnswerRead): string[] {
  const features = featuresOf(spec);
  const forms = bodyForms(spec);
  const written = forms.text || forms.binary;
  const { sent, sample } = read;
  return [
    ...(hasReplies(spec)
      ? [
          `        assertEquals(headersOf(${sent}), ${read.headers}, name);`,
          ...(features.bodiless
            ? [
                `        JsonNode ${sample} = ${expectedBody(model, sent, "reasons")};`,
                `        if (${sample} == null) {`,
                `            ${read.empty}`,
                "        } else {",
                written ? `            ${assertBodyCall(spec, "name, response", sample, sent)}` : `            assertTrue(sameJson(${sample}, MAPPER.readTree(${read.body})), name);`,
                "        }",
              ]
            : [written ? `        ${assertBodyCall(spec, "name, response", expectedBody(model, sent, "reasons"), sent)}` : `        assertTrue(sameJson(${expectedBody(model, sent, "reasons")}, MAPPER.readTree(${read.body})), name);`]),
        ]
      : [
          `        assertEquals(${features.typed ? "CONTENT_TYPES.get(call)" : '"application/json"'}, ${read.contentType}, name);`,
          written ? `        ${assertBodyCall(spec, "name, response", expectedBody(model, "call", "reasons"), "call")}` : `        assertTrue(sameJson(${expectedBody(model, "call", "reasons")}, MAPPER.readTree(${read.body})), name);`,
        ]),
    ...callChecks(model, read.recorder),
  ];
}
