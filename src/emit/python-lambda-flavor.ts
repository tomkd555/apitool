import { hasFormBody, hasStyles, rootItem, type Spec } from "../core/schema.js";
import { hasByteBody } from "./python-handler.js";
import { ACCEPTED_PARAMETER, type Flavor } from "./python-test-cases.js";
import { callArguments, callParameters, invokeArguments, invokeParameters } from "./python-test-module.js";

/** The line of the test builders that maps each name of the query of a case, which holds a text or a list of texts, to its list of texts. */
export const QUERY_LISTS = '    query = {name: [value] if isinstance(value, str) else value for name, value in request["query"].items()}';

export function lambdaFlavor(spec: Spec): Flavor {
  const styles = hasStyles(spec);
  return {
    platform: "aws-lambda",
    imports: ["import base64", "import json", ...(styles ? ["import urllib.parse"] : []), "from pathlib import Path", "", "import pytest", "from pydantic import BaseModel"],
    versions: true,
    builders: lambdaBuilders(spec),
    withText: (body) => ['    request = _event(case, "2.0")', `    request.update(body=${body})`],
    undecodable: [
      ['"*"', "asterisk"],
      // Bytes that are no UTF-8 text are a valid body of bytes.
      ...(hasByteBody(spec) ? [] : [['"/w=="', "byte_ff"] as [string, string]]),
      ['"AAA"', "length_3"],
      ['"AA=A"', "padding_inside"],
      ['"A"', "length_1"],
    ],
    withUndecodable: (body) => ['    request = _event(case, "2.0")', `    request.update(body=${body}, isBase64Encoded=True)`],
    build: '_event(case, "2.0")',
    call: "lambda_handler(request, object())",
    status: 'response["statusCode"]',
    contentType: 'response["headers"] == {"content-type": "application/json"}',
    headers: 'response["headers"]',
    body: 'response["body"]',
    textBody: 'response["body"]',
    bytesBody: 'base64.b64decode(response["body"])',
    bytesChecks: ['    assert response["isBase64Encoded"] is True'],
    extra: lambdaExtra,
  };
}

function lambdaBuilders(spec: Spec): string[] {
  const styles = hasStyles(spec);
  // Payload format 2.0 gives the parts of the `Cookie` header as the list `cookies`.
  const COOKIES = spec.locations.includes("cookie") ? ["        if cookie is not None:", '            event["cookies"] = cookie.split(";")'] : [];
  return [
    'VERSIONS = ["1.0", "2.0"]',
    "",
    "",
    "def _versioned(cases):",
    "    # The payload formats differ in the path, the query, the headers and a missing body. The first accepted and the",
    "    # first rejected case show the rest in both formats.",
    '    firsts = [next((case for case in cases if case["response"] == name), None) for name in ("accepted", "rejected")]',
    "",
    "    def differs(case):",
    '        request = case["request"]',
    '        return bool(request["path"] or request["query"] or request["header"]) or request["body"] is None or any(case is first for first in firsts)',
    "",
    '    return [(case, "2.0") for case in cases] + [(case, "1.0") for case in cases if differs(case)]',
    "",
    "",
    "def _event(case, version):",
    '    request = case["request"]',
    '    body = request["body"]',
    '    if case.get("base64"):',
    '        body = base64.b64encode(body.encode("utf-8")).decode("ascii")',
    '    headers = request["header"]',
    '    if version == "2.0":',
    "        headers = {name.lower(): text for name, text in headers.items()}",
    ...(spec.locations.includes("cookie") ? ['        cookie = headers.pop("cookie", None)'] : []),
    ...(styles
      ? [
          QUERY_LISTS,
          '    fields = {"pathParameters": dict(request["path"]), "headers": dict(headers)}',
          '    if version == "1.0":',
          "        # A REST API gives the last text of a repeated name, beside the list of every text of each name.",
          '        fields["queryStringParameters"] = {name: texts[-1] for name, texts in query.items()}',
          '        fields["multiValueQueryStringParameters"] = query',
          "        event = {key: value or None for key, value in fields.items()}",
          '        event["body"] = body',
          "    else:",
          "        # An HTTP API joins the texts of a repeated name with commas and keeps the query text.",
          '        fields["queryStringParameters"] = {name: ",".join(texts) for name, texts in query.items()}',
          "        event = {key: value for key, value in fields.items() if value}",
          '        event["rawQueryString"] = urllib.parse.urlencode([(name, text) for name, texts in query.items() for text in texts])',
          ...COOKIES,
          "        if body is not None:",
          '            event["body"] = body',
        ]
      : [
          '    fields = {"pathParameters": dict(request["path"]), "queryStringParameters": dict(request["query"]), "headers": dict(headers)}',
          '    if version == "1.0":',
          "        event = {key: value or None for key, value in fields.items()}",
          '        event["body"] = body',
          "    else:",
          "        event = {key: value for key, value in fields.items() if value}",
          ...COOKIES,
          "        if body is not None:",
          '            event["body"] = body',
        ]),
    hasByteBody(spec) ? '    event["isBase64Encoded"] = bool(case.get("base64") or request.get("bytes"))' : '    event["isBase64Encoded"] = bool(case.get("base64"))',
    "    return event",
    "",
    "",
    `def _call(monkeypatch, calls, event${callParameters(spec)}):`,
    `    _install(monkeypatch, calls${callArguments(spec)})`,
    "    return lambda_handler(event, object())",
    "",
    "",
    `def _invoke(monkeypatch, case, version, as_model${invokeParameters(spec)}):`,
    "    calls = []",
    "    event = _event(case, version)",
    `    response = _call(monkeypatch, calls, event, ${invokeArguments(spec)})`,
    "    return response, calls, event",
  ];
}

function lambdaExtra(spec: Spec): string[] {
  return [
    ...(spec.locations.includes("body")
      ? [
          "",
          "",
          '@pytest.mark.parametrize("prefix, suffix", [("*", ""), ("", "\\n"), ("", " ")], ids=["asterisk_before", "newline_after", "space_after"])',
          ACCEPTED_PARAMETER,
          "def test_handler_base64_body_with_foreign_character_returns_rejected(case, prefix, suffix, monkeypatch):",
          ...(hasByteBody(spec)
            ? [
                '    request = _event(case, "2.0")',
                '    text = request["body"] if request["isBase64Encoded"] else base64.b64encode(request["body"].encode("utf-8")).decode("ascii")',
              ]
            : ['    text = base64.b64encode((case["request"]["body"] or "{}").encode("utf-8")).decode("ascii")', '    request = _event(case, "2.0")']),
          "    request.update(body=prefix + text + suffix, isBase64Encoded=True)",
          "    calls = []",
          "    response = _call(monkeypatch, calls, request)",
          '    assert response["statusCode"] == REJECTED_STATUS',
          "    assert [call[0] for call in calls] == REJECTED_CALLS",
          // An event that marks Base64 and holds no body: the handler reads the missing body as the empty text.
          ...(spec.requestContentType === undefined && (rootItem(spec) !== undefined || spec.items.some((item) => item.location === "body" && item.required))
            ? [
                "",
                "",
                ACCEPTED_PARAMETER,
                "def test_handler_base64_event_without_body_returns_rejected(case, monkeypatch):",
                '    request = _event(case, "2.0")',
                "    request.update(body=None, isBase64Encoded=True)",
                "    calls = []",
                "    response = _call(monkeypatch, calls, request)",
                '    assert response["statusCode"] == REJECTED_STATUS',
                "    assert [call[0] for call in calls] == REJECTED_CALLS",
              ]
            : []),
          ...(hasFormBody(spec)
            ? [
                "",
                "",
                ACCEPTED_PARAMETER,
                "def test_handler_base64_body_with_invalid_utf8_in_field_returns_rejected(case, monkeypatch):",
                '    body = (case["request"]["body"] or "").encode("utf-8") + b"&apitool_extra=\\xff"',
                '    request = _event(case, "2.0")',
                '    request.update(body=base64.b64encode(body).decode("ascii"), isBase64Encoded=True)',
                "    calls = []",
                "    response = _call(monkeypatch, calls, request)",
                '    assert response["statusCode"] == REJECTED_STATUS',
                "    assert [call[0] for call in calls] == REJECTED_CALLS",
              ]
            : []),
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
          "def test_handler_duplicate_header_reads_first_header(case, monkeypatch):",
          '    request = _event(case, "1.0")',
          '    name = next(name for name in request["headers"] if name.upper() != name.lower())',
          '    request["headers"][name.swapcase()] = "apitool-duplicate"',
          "    calls = []",
          "    _call(monkeypatch, calls, request)",
          '    assert [call[0] for call in calls] == ["accepted"]',
          '    assert calls[0][1] == Input.model_validate(case["input"])',
        ]
      : []),
  ];
}
