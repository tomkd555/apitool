import { hasFormBody, hasStyles, rootItem, type Spec } from "../core/schema.js";
import { entryModule } from "./python-entries.js";
import { hasBinaryResponse, hasByteBody } from "./python-handler.js";
import { QUERY_LISTS } from "./python-lambda-flavor.js";
import { PATH_PARAMETER, routeOf } from "./python-requests.js";
import { ACCEPTED_PARAMETER, type Flavor } from "./python-test-cases.js";
import { callArguments, callParameters, invokeArguments, invokeParameters } from "./python-test-module.js";
import { quote } from "./python.js";

/** The lines of `_body_of`, which returns the body of the request of a case as bytes, or None for no body. */
const BODY_OF = (spec: Spec): string[] => [
  "def _body_of(case):",
  ...(hasByteBody(spec)
    ? ['    request = case["request"]', '    text = request["body"]', '    return None if text is None else base64.b64decode(text) if request.get("bytes") else text.encode("utf-8")']
    : ['    text = case["request"]["body"]', '    return None if text is None else text.encode("utf-8")']),
];

/** The test of a JSON or form body that holds bytes that are no UTF-8 inside a string or a field; `send` is the Python expression that sends `request`. */
function invalidUtf8Test(spec: Spec): string[] {
  if (!spec.locations.includes("body") || rootItem(spec) !== undefined || hasByteBody(spec)) return [];
  return [
    "",
    "",
    ACCEPTED_PARAMETER,
    ...(hasFormBody(spec)
      ? ["def test_handler_body_with_invalid_utf8_in_field_returns_rejected(case, monkeypatch):", '    body = (case["request"]["body"] or "").encode("utf-8") + b"&apitool_extra=\\xff"']
      : [
          "def test_handler_body_with_invalid_utf8_in_string_returns_rejected(case, monkeypatch):",
          '    base = json.loads(case["request"]["body"] or "{}")',
          '    body = json.dumps({**base, "apitool_extra": "marker"}).encode("utf-8").replace(b"marker", b"\\xff")',
        ]),
    "    request = _request(case, body)",
    "    calls = []",
    "    response = _call(monkeypatch, calls, request)",
    "    assert response.status_code == REJECTED_STATUS",
    "    assert [call[0] for call in calls] == REJECTED_CALLS",
  ];
}

/** The path template of the spec with its first literal character other than "/" changed, or undefined for a template without one. */
function changedTemplate(spec: Spec): string | undefined {
  const literal = spec.path.replace(PATH_PARAMETER, (parameter) => "{".repeat(parameter.length));
  const at = literal.search(/[^/{]/);
  if (at < 0) return undefined;
  return `${spec.path.slice(0, at)}${spec.path[at] === "a" ? "b" : "a"}${spec.path.slice(at + 1)}`;
}

/** The tests of the path of a request: paths that the template does not match and path texts that fail to decode. */
function pathTests(spec: Spec): string[] {
  if (!spec.locations.includes("path")) return [];
  const changed = changedTemplate(spec) !== undefined;
  const rejected = ["    calls = []", "    response = _call(monkeypatch, calls, request)", '    assert _input(request)["path"] == {}', "    assert response.status_code == REJECTED_STATUS", "    assert [call[0] for call in calls] == REJECTED_CALLS"];
  return [
    "",
    "",
    `@pytest.mark.parametrize("template", [TEMPLATE + "/apitool"${changed ? ", CHANGED_TEMPLATE" : ""}], ids=["extra_segment"${changed ? ', "changed_literal"' : ""}])`,
    ACCEPTED_PARAMETER,
    "def test_handler_path_outside_template_returns_rejected(case, template, monkeypatch):",
    '    request = _request(case, _body_of(case), _path(_encoded(case["request"]["path"]), template))',
    ...rejected,
    "",
    "",
    '@pytest.mark.parametrize("text", ["%ZZ", "%FF"], ids=["malformed_escape", "byte_ff"])',
    ACCEPTED_PARAMETER,
    "def test_handler_path_item_undecodable_returns_rejected(case, text, monkeypatch):",
    '    request = _request(case, _body_of(case), _path({name: text for name in case["request"]["path"]}))',
    ...rejected,
  ];
}

export function googleFlavor(spec: Spec): Flavor {
  const path = spec.locations.includes("path");
  const query = spec.locations.includes("query");
  const changed = changedTemplate(spec);
  const entry = entryModule(spec, "google-cloud-functions").name;
  return {
    platform: "google-cloud-functions",
    imports: [
      ...(hasBinaryResponse(spec) || hasByteBody(spec) ? ["import base64"] : []),
      "import json",
      ...(path ? ["import re"] : []),
      ...(path || query ? ["import urllib.parse"] : []),
      "from pathlib import Path",
      "",
      "import flask",
      "import pytest",
      "from pydantic import BaseModel",
      "from werkzeug.test import EnvironBuilder",
    ],
    versions: false,
    builders: [
      `METHOD = ${quote(spec.method)}`,
      ...(path ? [`TEMPLATE = ${quote(spec.path)}`, ...(changed === undefined ? [] : [`CHANGED_TEMPLATE = ${quote(changed)}`])] : [`PATH = ${quote(spec.path)}`]),
      "",
      "",
      ...(path
        ? [
            "def _path(texts, template=TEMPLATE):",
            "    # A missing path item takes a slash, which keeps the path from matching the template.",
            '    return re.sub(r"\\{([^{}]*)\\}", lambda match: texts.get(match[1], "/"), template)',
            "",
            "",
            "def _encoded(texts):",
            '    return {name: urllib.parse.quote(text, safe="") for name, text in texts.items()}',
            "",
            "",
          ]
        : []),
      `def _request(case, body${path ? ", path=None" : ""}):`,
      '    request = case["request"]',
      ...(hasStyles(spec)
        ? [QUERY_LISTS, "    query_string = urllib.parse.urlencode([(name, text) for name, texts in query.items() for text in texts])"]
        : query
          ? ['    query_string = urllib.parse.urlencode(request["query"])']
          : []),
      ...(path ? ['    raw = _path(_encoded(request["path"])) if path is None else path'] : []),
      "    environ = EnvironBuilder(",
      "        method=METHOD,",
      path ? "        path=raw," : "        path=PATH,",
      ...(query ? ["        query_string=query_string,"] : []),
      '        headers=request["header"],',
      "        data=body,",
      "    ).get_environ()",
      ...(path ? ['    # Gunicorn and the Werkzeug development server set RAW_URI to the target as received, with the query after "?".', `    environ["RAW_URI"] = f"{raw}?${query ? "{query_string}" : ""}"`] : []),
      "    return flask.Request(environ)",
      "",
      "",
      ...BODY_OF(spec),
      "",
      "",
      "def _headers(response):",
      "    # Werkzeug adds Content-Length to a response.",
      '    return {name: value for name, value in response.headers.items() if name != "Content-Length"}',
      "",
      "",
      ...callLines(spec, `${entry}(request)`),
    ],
    ...requestFields(spec, `${entry}(request)`, '_headers(response) == {"content-type": "application/json"}', "_headers(response)", "response.get_data()"),
    extra: (spec) => [...invalidUtf8Test(spec), ...pathTests(spec)],
  };
}

export function azureFlavor(spec: Spec): Flavor {
  return {
    platform: "azure-functions",
    imports: [...(hasBinaryResponse(spec) || hasByteBody(spec) ? ["import base64"] : []), "import json", ...(hasStyles(spec) ? ["import urllib.parse"] : []), "from pathlib import Path", "", "import azure.functions as func", "import pytest", "from pydantic import BaseModel"],
    versions: false,
    builders: [
      `METHOD = ${quote(spec.method)}`,
      `ROUTE = ${quote(routeOf(spec))}`,
      `FUNCTION_NAME = ${quote(entryModule(spec, "azure-functions").name)}`,
      "# The app registers its functions once.",
      "FUNCTIONS = app.get_functions()",
      "ENTRY = FUNCTIONS[0].get_user_function()",
      "",
      "",
      "def _request(case, body):",
      '    request = case["request"]',
      ...(hasStyles(spec)
        ? [
            QUERY_LISTS,
            "    pairs = [(name, text) for name, texts in query.items() for text in texts]",
            "    return func.HttpRequest(",
            "        method=METHOD,",
            '        url=f"http://localhost/api/{ROUTE}?{urllib.parse.urlencode(pairs)}",',
            '        headers=request["header"],',
            "        params={name: texts[-1] for name, texts in query.items()},",
          ]
        : [
            "    return func.HttpRequest(",
            "        method=METHOD,",
            '        url=f"http://localhost/api/{ROUTE}",',
            '        headers=request["header"],',
            '        params=request["query"],',
          ]),
      '        route_params=request["path"],',
      "        body=body,",
      "    )",
      "",
      "",
      ...BODY_OF(spec),
      "",
      "",
      ...callLines(spec, "ENTRY(request)"),
    ],
    ...requestFields(spec, "ENTRY(request)", 'response.mimetype == "application/json" and dict(response.headers) == {"content-type": "application/json"}', "dict(response.headers)", "response.get_body()"),
    extra: (spec) => [
      ...invalidUtf8Test(spec),
      "",
      "",
      "def test_app_registers_one_function_named_after_the_endpoint():",
      "    assert [function.get_function_name() for function in FUNCTIONS] == [FUNCTION_NAME]",
      "",
      "",
      "def test_app_function_route_returns_path_without_leading_slash():",
      "    assert FUNCTIONS[0].get_trigger().route == ROUTE",
      "",
      "",
      "def test_app_function_methods_returns_spec_method():",
      "    assert [method.value for method in FUNCTIONS[0].get_trigger().methods] == [METHOD]",
      "",
      "",
      "def test_app_function_auth_level_returns_app_default():",
      "    assert FUNCTIONS[0].get_trigger().auth_level == func.AuthLevel.FUNCTION",
    ],
  };
}

function callLines(spec: Spec, call: string): string[] {
  return [
    `def _call(monkeypatch, calls, request${callParameters(spec)}):`,
    `    _install(monkeypatch, calls${callArguments(spec)})`,
    `    return ${call}`,
    "",
    "",
    `def _invoke(monkeypatch, case, as_model${invokeParameters(spec)}):`,
    "    calls = []",
    "    request = _request(case, _body_of(case))",
    `    response = _call(monkeypatch, calls, request, ${invokeArguments(spec)})`,
    "    return response, calls, request",
  ];
}

function requestFields(spec: Spec, call: string, contentType: string, headers: string, body: string): Omit<Flavor, "platform" | "imports" | "versions" | "builders" | "extra"> {
  return {
    withText: (body) => [`    request = _request(case, ${body}.encode("utf-8"))`],
    undecodable: hasByteBody(spec)
      ? []
      : [
          ['b"\\xff"', "byte_ff"],
          ['b"\\xc3("', "bad_continuation"],
        ],
    withUndecodable: (body) => [`    request = _request(case, ${body})`],
    build: "_request(case, _body_of(case))",
    call,
    status: "response.status_code",
    contentType,
    headers,
    body,
    textBody: `${body}.decode("utf-8")`,
    bytesBody: body,
    bytesChecks: [],
  };
}
