import { fromText } from "../core/json.js";
import { findViolation } from "../core/judge.js";
import { bodyForm, defaultResponse, hasReplies, headerTypeOf, type Json, responsesOf, rootItem, type Schema, type Spec, targetParts } from "../core/schema.js";
import { featuresOf } from "./code.js";
import { entryModule } from "./python-entries.js";
import { bodyForms, ENTRY_FILES, filledProperty, type Form, hasBinaryResponse, hasJsonBody, hasMedia, replyClasses, serviceNames, writes } from "./python-handler.js";
import { type CaseFile, caseTests, type Flavor, handBuiltTests, noneTest, replyTests } from "./python-test-cases.js";
import { header, modelExpression, quote } from "./python.js";

export function modelEntriesOf(spec: Spec, file: CaseFile): Array<[string, string]> {
  const { responses } = file;
  return responsesOf(spec)
    .map(({ target, def }): [string, Schema | undefined] => [target, def.schema])
    .filter((entry): entry is [string, Schema] => entry[1] !== undefined)
    .filter(([target, schema]) => schema.type === "object" && !(schema.definition !== undefined && schema.nullable) && findViolation(schema, responses[target] as Json) === null)
    .map(([target]) => [target, modelExpression(target)]);
}

/** The Python expression of the response that a case answers with: the one it selects, else its callback. */
export const sentOf = (spec: Spec): string => (hasReplies(spec) ? 'case.get("select", case["response"])' : 'case["response"]');

/** A parameter of `_install` after `as_model`: its `name`, the Python expression of its default `fallback` and the expression `argument` with which `_invoke` fills it. */
interface CallbackField {
  name: string;
  fallback: string;
  argument: string;
}

/** The parameters of `_install` after `as_model`: where the service returns a reply, `handle` returns the response that the case selects. */
function callbackFields(spec: Spec): CallbackField[] {
  const features = featuresOf(spec);
  if (!hasReplies(spec)) return [];
  return [
    { name: "select", fallback: '"accepted"', argument: 'case.get("select", "accepted")' },
    ...(features.given ? [{ name: "status", fallback: "0", argument: 'case["status"]' }] : []),
    ...(features.headers ? [{ name: "leave", fallback: "None", argument: "leave" }] : []),
  ];
}

/** The arguments that `_invoke` passes to `_install`. */
export const invokeArguments = (spec: Spec): string => ["as_model", ...callbackFields(spec).map(({ argument }) => argument)].join(", ");

/** The parameters that `_invoke` takes after `as_model`. */
export const invokeParameters = (spec: Spec): string => (featuresOf(spec).headers ? ", leave=None" : "");

export function testModule(spec: Spec, flavor: Flavor, requests: string): string[] {
  const { platform } = flavor;
  // aislop-ignore-next-line ai-slop/double-type-assertion -- a JSON parse result has no static type; the case file is written by this tool
  const file = fromText(requests) as unknown as CaseFile;
  const models = modelEntriesOf(spec, file);
  const kinds = new Set(models.map(([target]) => targetParts(target).kind));
  const reads = hasJsonBody(spec) && rootItem(spec) !== undefined;
  const internals = [...(reads ? ["_NOT_JSON"] : []), ...(platform === "google-cloud-functions" && spec.locations.includes("path") ? ["_input"] : []), ...(reads ? ["_read"] : [])];
  const refusal = refuses(spec);
  const validator = [
    ...(kinds.has("accepted") ? ["Accepted"] : []),
    "Input",
    ...(kinds.has("other") ? ["OTHER_RESPONSES"] : []),
    ...(kinds.has("rule") ? ["RULE_RESPONSES"] : []),
    ...(kinds.has("rejected") ? ["Rejected"] : []),
    ...(hasReplies(spec) ? [...new Set(replyClasses(spec).map(({ cls }) => cls))].sort() : []),
    ...internals,
    ...(refusal ? ["reasons", "validate"] : []),
  ];
  const entry = platform === "aws-lambda" ? "lambda_handler" : platform === "azure-functions" ? "app" : entryModule(spec, platform).name;
  const none = noneTest(spec, flavor);
  const handBuilt = handBuiltTests(spec, flavor);
  const pydantic = [...(none.length > 0 ? ["BaseModel"] : []), ...(refusal ? ["ValidationError"] : [])];
  const imports = flavor.imports.flatMap((line) => (line !== "from pydantic import BaseModel" ? [line] : pydantic.length > 0 ? [`from pydantic import ${pydantic.join(", ")}`] : []));
  if (none.length > 0 && hasReplies(spec)) imports.splice(imports.indexOf("from pathlib import Path"), 0, "from dataclasses import replace");
  return [
    header(spec, platform),
    "",
    ...imports,
    "",
    "import service",
    `from ${ENTRY_FILES[platform].replace(/\.py$/, "")} import ${entry}`,
    `from validator import ${validator.join(", ")}`,
    "",
    ...sharedTestLines(spec, models),
    "",
    "",
    ...flavor.builders,
    "",
    "",
    ...caseTests(spec, flavor, models.length > 0),
    ...replyTests(spec, flavor, file),
    ...(handBuilt.length > 0 ? ["", "", ...handBuilt] : []),
    ...none,
    ...flavor.extra(spec),
  ];
}

/** The parameters of `_call` after `request`: whether the service returns models and those of `_install` after it. */
export const callParameters = (spec: Spec): string => [", as_model=False", ...callbackFields(spec).map(({ name, fallback }) => `, ${name}=${fallback}`)].join("");

/** The arguments with which `_call` passes its parameters on to `_install`. */
export const callArguments = (spec: Spec): string => [", as_model", ...callbackFields(spec).map(({ name }) => `, ${name}=${name}`)].join("");

/** The targets whose response a function of the service file gives: `accepted`, and `rejected` and the rules where the service has their function. */
function servedTargets(spec: Spec): string[] {
  const service = serviceNames(spec);
  return ["accepted", ...(service.rejected ? ["rejected"] : []), ...[...service.rules.keys()].map((id) => `rule:${id}`)];
}

/** Whether the tests read the reasons of a request: for the body that the entry file fills or for the reasons that a service function receives. */
const refuses = (spec: Spec): boolean => filledProperty(spec) !== undefined || servedTargets(spec).length > 1;

/** The Python expression of the body that the callback of the response `name` returns, where it is no model. */
const sampleOf = (spec: Spec): string => (hasBinaryResponse(spec) ? "_body(name)" : "RESPONSES[name]");

/** The lines of `_reply`: the reply of one response with the sample body and the sample header values of the request case file. */
function replyFunction(spec: Spec): string[] {
  const features = featuresOf(spec);
  const body = sampleOf(spec);
  const given = defaultResponse(spec);
  return [
    `def _reply(name, as_model=False${features.given ? ", status=0" : ""}${features.headers ? ", leave=None" : ""}):`,
    "    fields = {}",
    ...(given ? [`    if name == ${quote(given.name)}:`, '        fields["status"] = status'] : []),
    "    if name in RESPONSES:",
    `        fields["body"] = MODELS[name].model_validate(RESPONSES[name]) if as_model and name in MODELS else ${body}`,
    ...(features.headers
      ? [
          "    if name in HEADERS:",
          "        headers = dict(HEADERS[name])",
          "        if leave is not None and leave[0] in headers:",
          '            if leave[1] == "missing":',
          "                del headers[leave[0]]",
          "            else:",
          "                headers[leave[0]] = None",
          '        fields["headers"] = headers or None',
        ]
      : []),
    "    return REPLIES[name](**fields)",
  ];
}

/** The lines the test files share: the request case file, the models and the callbacks that record their calls; with `context`, the callbacks take the context after the request. */
function sharedTestLines(spec: Spec, models: Array<[string, string]>): string[] {
  return [...caseConstants(spec, models), ...installLines(spec), ...checkLines(spec)];
}

function caseConstants(spec: Spec, models: Array<[string, string]>): string[] {
  const service = serviceNames(spec);
  const served = servedTargets(spec);
  const replies = hasReplies(spec);
  const features = featuresOf(spec);
  const sent = sentOf(spec);
  const forms = bodyForms(spec);
  const targetsOf = (form: Form): string[] => responsesOf(spec).flatMap(({ target, def }) => (def.schema && bodyForm(def) === form ? [quote(target)] : []));
  const types = responsesOf(spec).flatMap(({ target, def }) => (def.schema ? [`${quote(target)}: ${quote(headerTypeOf(def))}`] : []));
  return [
    `REQUESTS = json.loads((Path(__file__).parent / ${quote(`${spec.endpoint}.requests.json`)}).read_text(encoding="utf-8"))`,
    'RESPONSES = REQUESTS["responses"]',
    ...(features.headers ? ['HEADERS = REQUESTS["headers"]'] : []),
    'CASES = REQUESTS["cases"]',
    'ACCEPTED_CASES = [case for case in CASES if case["response"] == "accepted"]',
    ...(forms.includes("text") ? [`TEXTS = [${targetsOf("text").join(", ")}]`, `TEXT_CASES = [case for case in CASES if ${sent} in TEXTS]`] : []),
    ...(forms.includes("binary")
      ? [
          "# The request case file holds the bodies of these responses as Base64 text.",
          `BINARIES = [${targetsOf("binary").join(", ")}]`,
          `BINARY_CASES = [case for case in CASES if ${sent} in BINARIES]`,
        ]
      : []),
    ...(hasMedia(spec) && forms.includes("json")
      ? [`JSON_CASES = [case for case in CASES if ${sent} in RESPONSES and ${sent} not in ${[...(forms.includes("text") ? ["TEXTS"] : []), ...(forms.includes("binary") ? ["BINARIES"] : [])].join(" + ")}]`]
      : []),
    ...(features.bodiless
      ? [...(hasMedia(spec) ? [] : [`BODY_CASES = [case for case in CASES if ${sent} in RESPONSES]`]), `BODILESS_CASES = [case for case in CASES if ${sent} not in RESPONSES]`]
      : []),
    `REJECTED_STATUS = ${spec.output.rejected.status}`,
    "# The responses that a function of the service file gives, and the calls of the service for a rejected input.",
    `SERVED = {${served.map(quote).join(", ")}}`,
    `REJECTED_CALLS = ${service.rejected ? '["rejected"]' : "[]"}`,
    ...(service.rules.size > 0 ? [`RULE_FUNCTIONS = {${[...service.rules].map(([id, name]) => `${quote(`rule:${id}`)}: ${quote(name)}`).join(", ")}}`] : []),
    "",
    `MODELS = {${models.map(([target, model]) => `${quote(target)}: ${model}`).join(", ")}}`,
    ...(replies ? [`REPLIES = {${replyClasses(spec).map(({ target, cls }) => `${quote(target)}: ${cls}`).join(", ")}}`] : []),
    ...(writes(spec)
      ? [
          `CONTENT_TYPES = {${types.join(", ")}}`,
          "",
          "",
          "def _expected_headers(name):",
          ...(features.headers
            ? [
                '    headers = {"content-type": CONTENT_TYPES[name]} if name in CONTENT_TYPES else {}',
                "    headers.update({key: value if isinstance(value, str) else json.dumps(value) for key, value in HEADERS.get(name, {}).items()})",
                "    return headers",
              ]
            : ['    return {"content-type": CONTENT_TYPES[name]} if name in CONTENT_TYPES else {}']),
        ]
      : []),
    ...(forms.includes("binary")
      ? ["", "", "def _body(name):", "    return base64.b64decode(RESPONSES[name]) if name in BINARIES else RESPONSES[name]"]
      : []),
  ];
}

function installLines(spec: Spec): string[] {
  const service = serviceNames(spec);
  const replies = hasReplies(spec);
  const callbackArgs = replies ? ["as_model", ...callbackFields(spec).flatMap(({ name }) => (name === "select" ? [] : [name]))] : [];
  const body = sampleOf(spec);
  return [
    ...(replies ? ["", "", ...replyFunction(spec)] : []),
    "",
    "",
    replies ? `def _install(monkeypatch, calls, as_model, ${callbackFields(spec).map(({ name, fallback }) => `${name}=${fallback}`).join(", ")}):` : "def _install(monkeypatch, calls, as_model):",
    ...(replies ? [] : ["    def sample(name):", "        if as_model and name in MODELS:", "            return MODELS[name].model_validate(RESPONSES[name])", `        return ${body}`, ""]),
    "    def handle(input):",
    '        calls.append(("accepted", input))',
    replies ? `        return _reply(select, ${callbackArgs.join(", ")})` : '        return sample("accepted")',
    "",
    '    monkeypatch.setattr(service, "handle", handle)',
    ...(service.rejected
      ? [
          "",
          "    def rejected(found):",
          '        calls.append(("rejected", found))',
          replies ? `        return _reply("rejected", ${callbackArgs.join(", ")})` : '        return sample("rejected")',
          "",
          '    monkeypatch.setattr(service, "rejected", rejected)',
        ]
      : []),
    ...(service.rules.size > 0
      ? [
          "",
          "    def rule(name):",
          "        def respond(found):",
          "            calls.append((name, found))",
          replies ? `            return _reply(name, ${callbackArgs.join(", ")})` : "            return sample(name)",
          "",
          "        return respond",
          "",
          "    for name, function in RULE_FUNCTIONS.items():",
          "        monkeypatch.setattr(service, function, rule(name))",
        ]
      : []),
  ];
}

function checkLines(spec: Spec): string[] {
  const served = servedTargets(spec);
  const filled = filledProperty(spec);
  const sent = sentOf(spec);
  return [
    ...(refuses(spec)
      ? [
          "",
          "",
          "def _refusal(request):",
          "    with pytest.raises(ValidationError) as caught:",
          "        validate(request)",
          "    return reasons(caught.value)",
        ]
      : []),
    ...(filled !== undefined
      ? ["", "", "def _expected_json(case, request):", '    if case["response"] == "rejected":', `        return {${quote(filled)}: _refusal(request)}`, `    return RESPONSES[${sent}]`]
      : []),
    "",
    "",
    "def _check_call(calls, case, request):",
    '    assert [call[0] for call in calls] == ([case["response"]] if case["response"] in SERVED else [])',
    '    if case["response"] == "accepted":',
    '        assert calls[0][1] == Input.model_validate(case["input"])',
    ...(served.length > 1 ? ["    elif calls:", "        assert calls[0][1] == _refusal(request)"] : []),
  ];
}
