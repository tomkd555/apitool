import { findViolation } from "../core/judge.js";
import { type Json, type Platform, type Schema, type Spec, snakeName } from "../core/schema.js";
import { CodeWriter, type GeneratedFile } from "./code.js";
import { header, quote } from "./python.js";

const SUFFIX: { [platform in Platform]: string } = { "aws-lambda": "aws_lambda", "azure-functions": "azure_functions" };
const TITLE: { [platform in Platform]: string } = { "aws-lambda": "AWS Lambda", "azure-functions": "Azure Functions" };
const ITEMS_NAME = { path: "PATH_ITEMS", query: "QUERY_ITEMS", header: "HEADER_ITEMS" } as const;

const bool = (value: boolean): string => (value ? "True" : "False");

/** The callbacks that answer with their own response: the rules that carry a `response`. */
const responseRules = (spec: Spec) => spec.rules.filter((rule) => rule.response !== undefined);

/** Joins top-level blocks of Python with two blank lines between them. */
function join(blocks: string[][]): string[] {
  return blocks.flatMap((block, index) => (index === 0 ? block : ["", "", ...block]));
}

const READ = [
  "_NOT_JSON = object()",
  "",
  "",
  "def _refuse_constant(name: str) -> Any:",
  '    """Raise ValueError for NaN and the infinities, which JSON cannot hold."""',
  "    raise ValueError",
  "",
  "",
  "def _read(text: str) -> Any:",
  '    """Return the JSON value of ``text``, or ``_NOT_JSON``.',
  "",
  "    ``_NOT_JSON`` stands for text that fails to parse as JSON or nests too deeply.",
  '    """',
  "    try:",
  "        return json.loads(text, parse_constant=_refuse_constant)",
  "    except (ValueError, RecursionError):",
  "        return _NOT_JSON",
  "",
  "",
  "def _item(text: str, is_string: bool) -> Any:",
  '    """Return ``text`` for a string item, else its JSON value.',
  "",
  "    Text that is not JSON gives ``_NOT_JSON``, which the validator rejects for the type of the item.",
  '    """',
  "    return text if is_string else _read(text)",
];

const PICK = [
  "def _pick(received: Any, items: list[tuple[str, bool]]) -> dict[str, Any]:",
  '    """Return the declared ``items`` that ``received`` holds."""',
  "    return {name: _item(received[name], is_string) for name, is_string in items if name in received}",
];

const BROKEN_RULE = [
  "def _broken_rule(error: ValidationError) -> str | None:",
  '    """Return the id of the rule that ``error`` reports, or None for an error of an item."""',
  "    first = error.errors()[0]",
  '    if first["loc"] != ():',
  "        return None",
  '    return str(first["ctx"]["error"]).removeprefix("rule:")',
];

function answerLines(spec: Spec): string[] {
  const rules = responseRules(spec).length > 0;
  return [
    `def _answer(value: dict[str, Any], request: Any, context: Any, accepted: _Callback, rejected: _Callback${rules ? ", rules: dict[str, _Callback]" : ""}) -> tuple[int, Any]:`,
    '    """Return the status and the body value that answer the validator input ``value``."""',
    "    try:",
    "        model = Input.model_validate(value)",
    "    except ValidationError as error:",
    ...(rules
      ? [
          "        rule = _broken_rule(error)",
          "        if rule in RULE_STATUSES:",
          "            return RULE_STATUSES[rule], rules[rule](request, context)",
        ]
      : []),
    "        return REJECTED_STATUS, rejected(request, context)",
    "    return ACCEPTED_STATUS, accepted(model, request, context)",
  ];
}

function constantLines(spec: Spec): string[] {
  const lines = ["_Callback = Callable[..., Any]", "", "# The declared items of each location: the name the spec writes and whether the schema type is string."];
  for (const location of ["path", "query", "header"] as const) {
    if (!spec.locations.includes(location)) continue;
    const items = spec.items.filter((item) => item.location === location);
    lines.push(`${ITEMS_NAME[location]}: list[tuple[str, bool]] = [${items.map((item) => `(${quote(item.name)}, ${bool(item.schema.type === "string")})`).join(", ")}]`);
  }
  lines.push("", `ACCEPTED_STATUS = ${spec.output.accepted.status}`, `REJECTED_STATUS = ${spec.output.rejected.status}`);
  const rules = responseRules(spec);
  if (rules.length > 0) {
    lines.push("", "# The status of each rule that answers with its own response, keyed by rule id.");
    lines.push(`RULE_STATUSES = {${rules.map((rule) => `${quote(rule.id)}: ${rule.response?.status}`).join(", ")}}`);
  }
  return lines;
}

/** The parameters of the public functions: the callbacks, with `rules` when the spec has a rule with a response. */
function callbackParameters(spec: Spec): string {
  return `accepted: _Callback, rejected: _Callback${responseRules(spec).length > 0 ? ", rules: dict[str, _Callback]" : ""}`;
}

/** The arguments that pass the callbacks on. */
function callbackArguments(spec: Spec): string {
  return `accepted, rejected${responseRules(spec).length > 0 ? ", rules" : ""}`;
}

function lambdaModule(spec: Spec): string[] {
  const hasBody = spec.locations.includes("body");
  const imports = [
    ...(hasBody ? ["import base64"] : []),
    "import json",
    "from typing import Any, Callable",
    "",
    "from pydantic import ValidationError",
    "from pydantic_core import to_json",
    "",
    `from ${snakeName(spec.endpoint)}_validator import Input`,
  ];
  const blocks: string[][] = [constantLines(spec), READ];
  if (spec.locations.includes("path") || spec.locations.includes("query")) blocks.push(PICK);
  if (spec.locations.includes("header")) {
    blocks.push([
      '_LOWER = str.maketrans("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz")',
      "",
      "",
      "def _headers(received: dict[str, str]) -> dict[str, Any]:",
      '    """Return the declared headers that ``received`` holds.',
      "",
      "    Each is the first header whose name equals the item name, ignoring ASCII case.",
      '    """',
      "    found: dict[str, Any] = {}",
      "    for name, is_string in HEADER_ITEMS:",
      "        for key, text in received.items():",
      "            if key.translate(_LOWER) == name.translate(_LOWER):",
      "                found[name] = _item(text, is_string)",
      "                break",
      "    return found",
    ]);
  }
  if (hasBody) {
    blocks.push([
      "def _decode(text: str) -> str | None:",
      '    """Return the UTF-8 text that the Base64 ``text`` holds, else None."""',
      "    try:",
      "        return base64.b64decode(text, validate=True).decode()",
      "    except ValueError:",
      "        return None",
    ]);
  }
  const input = ["def _input(event: dict[str, Any]) -> dict[str, Any]:", '    """Return the validator input that the fields of ``event`` carry."""', "    value: dict[str, Any] = {}"];
  if (spec.locations.includes("path")) input.push(`    value["path"] = _pick(event.get("pathParameters") or {}, PATH_ITEMS)`);
  if (spec.locations.includes("query")) input.push(`    value["query"] = _pick(event.get("queryStringParameters") or {}, QUERY_ITEMS)`);
  if (spec.locations.includes("header")) input.push(`    value["header"] = _headers(event.get("headers") or {})`);
  if (hasBody) {
    input.push(
      '    text = event.get("body")',
      "    if not text:",
      '        value["body"] = {}',
      "    else:",
      '        decoded = _decode(text) if event.get("isBase64Encoded") is True else text',
      "        parsed = _NOT_JSON if decoded is None else _read(decoded)",
      "        if parsed is not _NOT_JSON:",
      '            value["body"] = parsed',
    );
  }
  input.push("    return value");
  blocks.push(input);
  if (responseRules(spec).length > 0) blocks.push(BROKEN_RULE);
  blocks.push(answerLines(spec));
  blocks.push([
    `def handler(*, ${callbackParameters(spec)}) -> Callable[[dict[str, Any], Any], dict[str, Any]]:`,
    '    """Return the Lambda handler that answers with the return value of one callback."""',
    "",
    "    def handle(event: dict[str, Any], context: Any) -> dict[str, Any]:",
    `        status, value = _answer(_input(event), event, context, ${callbackArguments(spec)})`,
    "        return {",
    '            "statusCode": status,',
    '            "headers": {"content-type": "application/json"},',
    '            "body": to_json(value, exclude_none=True).decode(),',
    "        }",
    "",
    "    return handle",
  ]);
  return [header(spec), `"""The ${TITLE["aws-lambda"]} handler of ${spec.endpoint}."""`, "", ...imports, "", "", ...join(blocks)];
}

/** The route of the endpoint: its path without the leading slash. */
const routeOf = (spec: Spec): string => spec.path.replace(/^\//, "");

function azureModule(spec: Spec): string[] {
  const hasBody = spec.locations.includes("body");
  const imports = [
    "import json",
    "from typing import Any, Callable",
    "",
    "import azure.functions as func",
    "from pydantic import ValidationError",
    "from pydantic_core import to_json",
    "",
    `from ${snakeName(spec.endpoint)}_validator import Input`,
  ];
  const blocks: string[][] = [constantLines(spec), READ];
  if (spec.locations.includes("path") || spec.locations.includes("query")) blocks.push(PICK);
  if (hasBody) {
    blocks.push([
      "def _utf8(raw: bytes) -> str | None:",
      '    """Return the UTF-8 text that ``raw`` holds, else None."""',
      "    try:",
      "        return raw.decode()",
      "    except UnicodeDecodeError:",
      "        return None",
    ]);
  }
  const input = ["def _input(req: func.HttpRequest) -> dict[str, Any]:", '    """Return the validator input that ``req`` carries."""', "    value: dict[str, Any] = {}"];
  if (spec.locations.includes("path")) input.push(`    value["path"] = _pick(req.route_params, PATH_ITEMS)`);
  if (spec.locations.includes("query")) input.push(`    value["query"] = _pick(req.params, QUERY_ITEMS)`);
  if (spec.locations.includes("header")) {
    input.push(
      '    value["header"] = {',
      "        name: _item(text, is_string)",
      "        for name, is_string in HEADER_ITEMS",
      "        if (text := req.headers.get(name)) is not None",
      "    }",
    );
  }
  if (hasBody) {
    input.push(
      "    raw = req.get_body()",
      "    if not raw:",
      '        value["body"] = {}',
      "    else:",
      "        decoded = _utf8(raw)",
      "        parsed = _NOT_JSON if decoded is None else _read(decoded)",
      "        if parsed is not _NOT_JSON:",
      '            value["body"] = parsed',
    );
  }
  input.push("    return value");
  blocks.push(input);
  if (responseRules(spec).length > 0) blocks.push(BROKEN_RULE);
  blocks.push(answerLines(spec));
  blocks.push([
    `def handle(req: func.HttpRequest, context: Any, *, ${callbackParameters(spec)}) -> func.HttpResponse:`,
    '    """Answer ``req`` with the return value of one callback."""',
    `    status, value = _answer(_input(req), req, context, ${callbackArguments(spec)})`,
    "    return func.HttpResponse(",
    "        to_json(value, exclude_none=True),",
    "        status_code=status,",
    '        mimetype="application/json",',
    '        headers={"content-type": "application/json"},',
    "    )",
  ]);
  blocks.push([
    `def blueprint(*, ${callbackParameters(spec)}) -> func.Blueprint:`,
    `    """Return the blueprint that registers \`\`${spec.method} ${routeOf(spec)}\`\`."""`,
    "    bp = func.Blueprint()",
    "",
    `    @bp.function_name(name=${quote(snakeName(spec.endpoint))})`,
    `    @bp.route(route=${quote(routeOf(spec))}, methods=[${quote(spec.method)}])`,
    "    def function(req: func.HttpRequest, context: func.Context) -> func.HttpResponse:",
    `        return handle(req, context, ${callbackArguments(spec).split(", ").map((name) => `${name}=${name}`).join(", ")})`,
    "",
    "    return bp",
  ]);
  return [header(spec), `"""The ${TITLE["azure-functions"]} handler of ${spec.endpoint}."""`, "", ...imports, "", "", ...join(blocks)];
}

/** The model class of each response whose schema is an object and accepts its sample in the request case file text `requests`, as the validator module names it. */
export function modelEntries(spec: Spec, requests: string): Array<[string, string]> {
  const { responses } = JSON.parse(requests) as { responses: { [target: string]: Json } };
  const targets: Array<[string, Schema, string]> = [
    ["accepted", spec.output.accepted.schema, "Accepted"],
    ["rejected", spec.output.rejected.schema, "Rejected"],
  ];
  for (const rule of responseRules(spec)) {
    if (rule.response) targets.push([`rule:${rule.id}`, rule.response.schema, `RULE_RESPONSES[${quote(rule.id)}]`]);
  }
  return targets.filter(([target, schema]) => schema.type === "object" && findViolation(schema, responses[target] as Json) === null).map(([target, , model]) => [target, model]);
}

/** What differs between the tests of the two platforms. */
interface Flavor {
  platform: Platform;
  /** The import lines between the standard library and the modules of the endpoint, with their blank lines. */
  imports: string[];
  /** The lines after the shared ones: the request builders and `_invoke`. */
  builders: string[];
  /** Whether `_invoke` takes the payload `version` before `as_model`. */
  versions: boolean;
  /** The lines that build `request` from `case`, with the text held by the Python expression `body`. */
  withText: (body: string) => string[];
  /** The values a body can hold that cannot be decoded, as Python literals with their ids. */
  undecodable: Array<[string, string]>;
  /** The lines that build `request` from `case`, with the undecodable value held by `body`. */
  withUndecodable: (body: string) => string[];
  /** The Python expression that builds `request` from `case`. */
  build: string;
  /** The Python expression that calls the handler on `request` with the callbacks held by the Python expression `callbacks`. */
  sendWith: (callbacks: string) => string;
  /** The Python expression that calls the handler on `request` with the callbacks recorded in `calls`. */
  send: string;
  /** Python expressions on `response`. */
  status: string;
  contentType: string;
  body: string;
  /** The tests that only this platform has, after the hand-built tests. */
  extra: (spec: Spec) => string[];
}

const CASE_PARAMETER = '@pytest.mark.parametrize("case", CASES, ids=[case["id"] for case in CASES])';
const ACCEPTED_PARAMETER = '@pytest.mark.parametrize("case", ACCEPTED_CASES[:1], ids=[case["id"] for case in ACCEPTED_CASES[:1]])';

/** The tests that run every case of the request case file. */
function caseTests(flavor: Flavor, hasModels: boolean): string[] {
  const { versions } = flavor;
  const stack = (withModel: boolean): string[] => [
    ...(withModel && hasModels ? ['@pytest.mark.parametrize("as_model", [False, True], ids=["plain", "model"])'] : []),
    ...(versions ? ['@pytest.mark.parametrize("version", VERSIONS)'] : []),
    CASE_PARAMETER,
  ];
  const params = (withModel: boolean): string => `case${versions ? ", version" : ""}${withModel && hasModels ? ", as_model" : ""}`;
  const call = (withModel: boolean): string => `_invoke(case${versions ? ", version" : ""}, ${withModel && hasModels ? "as_model" : "False"})`;
  return [
    ...stack(false),
    `def test_handler_request_case_returns_case_status(${params(false)}):`,
    `    response, _, _, _ = ${call(false)}`,
    `    assert ${flavor.status} == case["status"]`,
    "",
    "",
    ...stack(true),
    `def test_handler_request_case_returns_json_content_type(${params(true)}):`,
    `    response, _, _, _ = ${call(true)}`,
    `    assert ${flavor.contentType}`,
    "",
    "",
    ...stack(true),
    `def test_handler_request_case_returns_sample_json_body(${params(true)}):`,
    `    response, _, _, _ = ${call(true)}`,
    `    assert json.loads(${flavor.body}) == RESPONSES[case["response"]]`,
    "",
    "",
    ...stack(false),
    `def test_handler_request_case_calls_only_the_callback_of_the_response(${params(false)}):`,
    `    _, calls, _, _ = ${call(false)}`,
    '    assert [call[0] for call in calls] == [case["response"]]',
    "",
    "",
    '@pytest.mark.parametrize("case", ACCEPTED_CASES, ids=[case["id"] for case in ACCEPTED_CASES])',
    ...(versions ? ['@pytest.mark.parametrize("version", VERSIONS)'] : []),
    `def test_handler_accepted_case_passes_parsed_input(case${versions ? ", version" : ""}):`,
    `    _, calls, _, _ = ${call(false)}`,
    '    assert calls[0][1] == Input.model_validate(case["input"])',
    "",
    "",
    ...stack(false),
    `def test_handler_request_case_passes_request_and_context(${params(false)}):`,
    `    _, calls, request, context = ${call(false)}`,
    "    assert calls[0][-2] is request",
    "    assert calls[0][-1] is context",
  ];
}

/** Requests that the case file cannot carry: bodies that fail to parse as JSON, and a body that a spec without `body` ignores. */
function handBuiltTests(spec: Spec, flavor: Flavor): string[] {
  const calls = ["    calls = []", `    response = ${flavor.send}`];
  const rejected = [...calls, `    assert ${flavor.status} == REJECTED_STATUS`, '    assert [call[0] for call in calls] == ["rejected"]'];
  if (!spec.locations.includes("body")) {
    return [
      ACCEPTED_PARAMETER,
      "def test_handler_spec_without_body_ignores_request_body(case):",
      ...flavor.withText('"{"'),
      ...calls,
      `    assert ${flavor.status} == case["status"]`,
      '    assert [call[0] for call in calls] == ["accepted"]',
    ];
  }
  return [
    `@pytest.mark.parametrize("body", [${flavor.undecodable.map(([text]) => text).join(", ")}], ids=[${flavor.undecodable.map(([, id]) => quote(id)).join(", ")}])`,
    ACCEPTED_PARAMETER,
    "def test_handler_undecodable_body_returns_rejected(case, body):",
    ...flavor.withUndecodable("body"),
    ...rejected,
    "",
    "",
    '@pytest.mark.parametrize("constant", ["NaN", "Infinity", "-Infinity"])',
    ACCEPTED_PARAMETER,
    "def test_handler_body_with_non_json_constant_returns_rejected(case, constant):",
    '    base = json.loads(case["request"]["body"] or "{}")',
    '    body = json.dumps({**base, "apitool_extra": "marker"}).replace(\'"marker"\', constant)',
    ...flavor.withText("body"),
    ...rejected,
    "",
    "",
    ACCEPTED_PARAMETER,
    "def test_handler_deeply_nested_body_returns_rejected(case):",
    '    body = "[" * 100000 + "]" * 100000',
    ...flavor.withText("body"),
    ...rejected,
  ];
}

/** The test that a model property holding None is left out of the response body. */
function noneTest(flavor: Flavor): string[] {
  return [
    "",
    "",
    "class _Sample(BaseModel):",
    '    """A response model with an optional property."""',
    "",
    "    kept: int",
    "    omitted: int | None = None",
    "",
    "",
    ACCEPTED_PARAMETER,
    "def test_handler_model_with_none_property_omits_property(case):",
    `    request = ${flavor.build}`,
    '    callbacks = {**_callbacks([], False), "accepted": lambda value, request, context: _Sample(kept=1)}',
    `    response = ${flavor.sendWith("callbacks")}`,
    `    assert json.loads(${flavor.body}) == {"kept": 1}`,
  ];
}

function lambdaFlavor(spec: Spec): Flavor {
  return {
    platform: "aws-lambda",
    imports: ["import base64", "import json", "from pathlib import Path", "", "import pytest", "from pydantic import BaseModel"],
    versions: true,
    builders: [
      'VERSIONS = ["1.0", "2.0"]',
      "",
      "",
      "def _event(case, version):",
      '    """Return the event of payload format ``version`` for the request of ``case``."""',
      '    request = case["request"]',
      '    body = request["body"]',
      '    if case.get("base64"):',
      '        body = base64.b64encode(body.encode("utf-8")).decode("ascii")',
      '    headers = request["header"]',
      '    if version == "2.0":',
      "        headers = {name.lower(): text for name, text in headers.items()}",
      '    fields = {"pathParameters": dict(request["path"]), "queryStringParameters": dict(request["query"]), "headers": dict(headers)}',
      '    if version == "1.0":',
      "        event = {key: value or None for key, value in fields.items()}",
      '        event["body"] = body',
      "    else:",
      "        event = {key: value for key, value in fields.items() if value}",
      "        if body is not None:",
      '            event["body"] = body',
      '    event["isBase64Encoded"] = bool(case.get("base64"))',
      "    return event",
      "",
      "",
      "def _invoke(case, version, as_model):",
      '    """Send the request of ``case`` and return the outcome.',
      "",
      "    The outcome is the response, the recorded calls, the event and the context.",
      '    """',
      "    calls = []",
      "    event, context = _event(case, version), object()",
      "    response = handler(**_callbacks(calls, as_model))(event, context)",
      "    return response, calls, event, context",
    ],
    withText: (body) => ['    request = _event(case, "2.0")', `    request.update(body=${body})`],
    undecodable: [
      ['"*"', "asterisk"],
      ['"/w=="', "byte_ff"],
      ['"AAA"', "length_3"],
      ['"AA=A"', "padding_inside"],
      ['"A"', "length_1"],
    ],
    withUndecodable: (body) => ['    request = _event(case, "2.0")', `    request.update(body=${body}, isBase64Encoded=True)`],
    build: '_event(case, "2.0")',
    sendWith: (callbacks) => `handler(**${callbacks})(request, object())`,
    send: "handler(**_callbacks(calls, False))(request, object())",
    status: 'response["statusCode"]',
    contentType: 'response["headers"] == {"content-type": "application/json"}',
    body: 'response["body"]',
    extra: (spec) => [
      ...(spec.locations.includes("body")
        ? [
            "",
            "",
            '@pytest.mark.parametrize("prefix, suffix", [("*", ""), ("", "\\n"), ("", " ")], ids=["asterisk_before", "newline_after", "space_after"])',
            ACCEPTED_PARAMETER,
            "def test_handler_base64_body_with_foreign_character_returns_rejected(case, prefix, suffix):",
            '    text = base64.b64encode((case["request"]["body"] or "{}").encode("utf-8")).decode("ascii")',
            '    request = _event(case, "2.0")',
            "    request.update(body=prefix + text + suffix, isBase64Encoded=True)",
            "    calls = []",
            "    response = handler(**_callbacks(calls, False))(request, object())",
            '    assert response["statusCode"] == REJECTED_STATUS',
            '    assert [call[0] for call in calls] == ["rejected"]',
          ]
        : []),
      ...(spec.locations.includes("header")
        ? [
            "",
            "",
            "HEADER_CASES = [case for case in ACCEPTED_CASES if any(name.upper() != name.lower() for name in case[\"request\"][\"header\"])]",
            "",
            "",
            '@pytest.mark.parametrize("case", HEADER_CASES[:1], ids=[case["id"] for case in HEADER_CASES[:1]])',
            "def test_handler_duplicate_header_reads_first_header(case):",
            '    request = _event(case, "1.0")',
            '    name = next(name for name in request["headers"] if name.upper() != name.lower())',
            '    request["headers"][name.swapcase()] = "apitool-duplicate"',
            "    calls = []",
            "    handler(**_callbacks(calls, False))(request, object())",
            '    assert [call[0] for call in calls] == ["accepted"]',
            '    assert calls[0][1] == Input.model_validate(case["input"])',
          ]
        : []),
    ],
  };
}

function azureFlavor(spec: Spec): Flavor {
  return {
    platform: "azure-functions",
    imports: ["import json", "from pathlib import Path", "", "import azure.functions as func", "import pytest", "from pydantic import BaseModel"],
    versions: false,
    builders: [
      `METHOD = ${quote(spec.method)}`,
      `ROUTE = ${quote(routeOf(spec))}`,
      `FUNCTION_NAME = ${quote(snakeName(spec.endpoint))}`,
      "",
      "",
      "def _request(case, body):",
      '    """Return the request of ``case`` with the body ``body``.',
      "",
      "    ``body`` is bytes or None.",
      '    """',
      '    request = case["request"]',
      "    return func.HttpRequest(",
      "        method=METHOD,",
      '        url=f"http://localhost/api/{ROUTE}",',
      '        headers=request["header"],',
      '        params=request["query"],',
      '        route_params=request["path"],',
      "        body=body,",
      "    )",
      "",
      "",
      "def _body_of(case):",
      '    """Return the body of the request of ``case`` as bytes, or None for no body."""',
      '    text = case["request"]["body"]',
      '    return None if text is None else text.encode("utf-8")',
      "",
      "",
      "def _invoke(case, as_model):",
      '    """Send the request of ``case`` and return the outcome.',
      "",
      "    The outcome is the response, the recorded calls, the request and the context.",
      '    """',
      "    calls = []",
      "    request, context = _request(case, _body_of(case)), object()",
      "    response = handle(request, context, **_callbacks(calls, as_model))",
      "    return response, calls, request, context",
    ],
    withText: (body) => [`    request = _request(case, ${body}.encode("utf-8"))`],
    undecodable: [
      ['b"\\xff"', "byte_ff"],
      ['b"\\xc3("', "bad_continuation"],
    ],
    withUndecodable: (body) => [`    request = _request(case, ${body})`],
    build: "_request(case, _body_of(case))",
    sendWith: (callbacks) => `handle(request, object(), **${callbacks})`,
    send: "handle(request, object(), **_callbacks(calls, False))",
    status: "response.status_code",
    contentType: 'response.mimetype == "application/json" and dict(response.headers) == {"content-type": "application/json"}',
    body: "response.get_body()",
    extra: (spec) => [
      ...(spec.locations.includes("body")
        ? [
            "",
            "",
            ACCEPTED_PARAMETER,
            "def test_handler_body_with_invalid_utf8_in_string_returns_rejected(case):",
            '    base = json.loads(case["request"]["body"] or "{}")',
            '    body = json.dumps({**base, "apitool_extra": "marker"}).encode("utf-8").replace(b"marker", b"\\xff")',
            "    request = _request(case, body)",
            "    calls = []",
            "    response = handle(request, object(), **_callbacks(calls, False))",
            "    assert response.status_code == REJECTED_STATUS",
            '    assert [call[0] for call in calls] == ["rejected"]',
          ]
        : []),
      "",
      "",
      "def _registered(calls):",
      '    """Register the blueprint in an app and return its functions.',
      "",
      "    The app has a distinctive default authorization level.",
      '    """',
      "    app = func.FunctionApp(http_auth_level=func.AuthLevel.ADMIN)",
      "    app.register_functions(blueprint(**_callbacks(calls, False)))",
      "    return app.get_functions()",
      "",
      "",
      "def test_blueprint_registers_one_function_named_after_the_endpoint():",
      "    assert [function.get_function_name() for function in _registered([])] == [FUNCTION_NAME]",
      "",
      "",
      "def test_blueprint_function_route_returns_path_without_leading_slash():",
      "    assert _registered([])[0].get_trigger().route == ROUTE",
      "",
      "",
      "def test_blueprint_function_methods_returns_spec_method():",
      "    assert [method.value for method in _registered([])[0].get_trigger().methods] == [METHOD]",
      "",
      "",
      "def test_blueprint_function_auth_level_returns_app_default():",
      "    assert _registered([])[0].get_trigger().auth_level == func.AuthLevel.ADMIN",
      "",
      "",
      CASE_PARAMETER,
      "def test_blueprint_function_request_case_returns_case_status(case):",
      "    function = _registered([])[0].get_user_function()",
      '    assert function(_request(case, _body_of(case)), object()).status_code == case["status"]',
      "",
      "",
      CASE_PARAMETER,
      "def test_blueprint_function_request_case_calls_only_the_callback_of_the_response(case):",
      "    calls = []",
      "    function = _registered(calls)[0].get_user_function()",
      "    function(_request(case, _body_of(case)), object())",
      '    assert [call[0] for call in calls] == [case["response"]]',
    ],
  };
}

function testModule(spec: Spec, flavor: Flavor, requests: string): string[] {
  const module = `${snakeName(spec.endpoint)}_${SUFFIX[flavor.platform]}`;
  const models = modelEntries(spec, requests);
  const has = (test: (target: string) => boolean): boolean => models.some(([target]) => test(target));
  const imported = [...(has((target) => target === "accepted") ? ["Accepted"] : []), "Input", ...(has((target) => target === "rejected") ? ["Rejected"] : []), ...(has((target) => target.startsWith("rule:")) ? ["RULE_RESPONSES"] : [])];
  const entry = flavor.platform === "aws-lambda" ? "handler" : "blueprint, handle";
  return [
    header(spec),
    `"""Tests of the ${TITLE[flavor.platform]} handler of ${spec.endpoint}."""`,
    "",
    ...flavor.imports,
    "",
    `from ${module} import ${entry}`,
    `from ${snakeName(spec.endpoint)}_validator import ${imported.join(", ")}`,
    "",
    ...sharedTestLines(spec, models),
    "",
    "",
    ...flavor.builders,
    "",
    "",
    ...caseTests(flavor, models.length > 0),
    "",
    "",
    ...handBuiltTests(spec, flavor),
    ...noneTest(flavor),
    ...flavor.extra(spec),
  ];
}

/** The lines both test files share: the request case file, the models and the callbacks that record their calls. */
function sharedTestLines(spec: Spec, models: Array<[string, string]>): string[] {
  const rules = responseRules(spec).length > 0;
  return [
    `REQUESTS = json.loads((Path(__file__).parent / ${quote(`${spec.endpoint}.requests.json`)}).read_text(encoding="utf-8"))`,
    'RESPONSES = REQUESTS["responses"]',
    'CASES = REQUESTS["cases"]',
    'ACCEPTED_CASES = [case for case in CASES if case["response"] == "accepted"]',
    `REJECTED_STATUS = ${spec.output.rejected.status}`,
    "",
    "# The model class of each response whose schema is an object.",
    `MODELS = {${models.map(([target, model]) => `${quote(target)}: ${model}`).join(", ")}}`,
    "",
    "",
    "def _callbacks(calls, as_model):",
    '    """Return callbacks that record their calls.',
    "",
    "    Each callback returns the sample body of its response.",
    '    """',
    "",
    "    def sample(name):",
    "        if as_model and name in MODELS:",
    "            return MODELS[name].model_validate(RESPONSES[name])",
    "        return RESPONSES[name]",
    "",
    "    def accepted(value, request, context):",
    '        calls.append(("accepted", value, request, context))',
    '        return sample("accepted")',
    "",
    "    def rejected(request, context):",
    '        calls.append(("rejected", request, context))',
    '        return sample("rejected")',
    "",
    ...(rules
      ? [
          "    def rule(name):",
          "        def respond(request, context):",
          "            calls.append((name, request, context))",
          "            return sample(name)",
          "",
          "        return respond",
          "",
          '    rules = {name.removeprefix("rule:"): rule(name) for name in RESPONSES if name.startswith("rule:")}',
          '    return {"accepted": accepted, "rejected": rejected, "rules": rules}',
        ]
      : ['    return {"accepted": accepted, "rejected": rejected}']),
  ];
}

/** The handler of `platform` for the validator of `spec`. */
export function handlerFiles(spec: Spec, platform: Platform): GeneratedFile[] {
  const lines = platform === "aws-lambda" ? lambdaModule(spec) : azureModule(spec);
  return [new CodeWriter().block(lines).file(`${snakeName(spec.endpoint)}_${SUFFIX[platform]}.py`)];
}

/** The tests of the handler of `platform`, and the request case file that `requests` holds. */
export function handlerTestFiles(spec: Spec, platform: Platform, requests: string): GeneratedFile[] {
  const flavor = platform === "aws-lambda" ? lambdaFlavor(spec) : azureFlavor(spec);
  const test = new CodeWriter().block(testModule(spec, flavor, requests)).file(`test_${snakeName(spec.endpoint)}_${SUFFIX[platform]}.py`);
  return [test, { path: `${spec.endpoint}.requests.json`, content: requests }];
}
