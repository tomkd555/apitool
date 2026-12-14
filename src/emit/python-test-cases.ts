import { bodyForm, defaultResponse, hasFormBody, hasReplies, type Json, type Platform, type ResponseDef, responsesOf, rootItem, type Spec } from "../core/schema.js";
import { featuresOf } from "./code.js";
import { bodyForms, filledProperty, hasByteBody, hasMedia, writes } from "./python-handler.js";
import { sentOf } from "./python-test-module.js";
import { quote } from "./python.js";

/** What differs between the tests of the two platforms. */
export interface Flavor {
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
  /** The Python expression that calls the function of the entry file on `request`. */
  call: string;
  /** Python expressions on `response`. */
  status: string;
  contentType: string;
  headers: string;
  body: string;
  /** The Python expression of the body of `response` as text, and of its body as bytes. */
  textBody: string;
  bytesBody: string;
  /** The lines that check that `response` holds its body as bytes in the form of the platform. */
  bytesChecks: string[];
  /** The tests that only this platform has, after the hand-built tests. */
  extra: (spec: Spec) => string[];
}

/** The parametrization of `case` over the first case of each callback in the Python list `cases`. */
const firstOfEachParameter = (cases: string): string =>
  `@pytest.mark.parametrize("case", [pytest.param(case, id=case["id"]) for case in {case["response"]: case for case in reversed(${cases})}.values()])`;
export const ACCEPTED_PARAMETER = '@pytest.mark.parametrize("case", ACCEPTED_CASES[:1], ids=[case["id"] for case in ACCEPTED_CASES[:1]])';

/** The tests that run every case of the request case file: one test per case, which checks the response and the call of the handler. */
export function caseTests(spec: Spec, flavor: Flavor, hasModels: boolean): string[] {
  const { versions } = flavor;
  const sent = sentOf(spec);
  const bodiless = featuresOf(spec).bodiless;
  const media = hasMedia(spec);
  const forms = bodyForms(spec);
  /**
   * The test of the cases in the Python list `cases`, named after `kind`, whose body the lines `body` check. Where
   * `withModel` is set, a second test returns a model for the first case of each callback.
   */
  const test = (kind: string, cases: string, withModel: boolean, body: string[]): string[] => {
    const params = `case${versions ? ", version" : ""}`;
    const one = (name: string, parameters: string[], asModel: boolean): string[] => [
      ...parameters,
      `def test_handler_${name}_case_returns_case_response(${params}, monkeypatch):`,
      `    response, calls, request = _invoke(monkeypatch, ${params}, ${asModel ? "True" : "False"})`,
      `    assert ${flavor.status} == case["status"]`,
      `    assert ${writes(spec) ? `${flavor.headers} == _expected_headers(${sent})` : flavor.contentType}`,
      ...body,
      "    _check_call(calls, case, request)",
    ];
    const plain = versions
      ? [`@pytest.mark.parametrize(("case", "version"), [pytest.param(case, version, id=f'{case["id"]}-{version}') for case, version in _versioned(${cases})])`]
      : [`@pytest.mark.parametrize("case", ${cases}, ids=[case["id"] for case in ${cases}])`];
    const model = [...(versions ? ['@pytest.mark.parametrize("version", VERSIONS)'] : []), firstOfEachParameter(cases)];
    return withModel && hasModels ? [...one(kind, plain, false), "", "", ...one(`${kind}_model`, model, true)] : one(kind, plain, false);
  };
  const json = media ? "JSON_CASES" : bodiless ? "BODY_CASES" : "CASES";
  const tests = [
    ...(!media || forms.includes("json") ? [test(json === "CASES" ? "request" : "json", json, true, [`    assert json.loads(${flavor.body}) == ${filledProperty(spec) === undefined ? `RESPONSES[${sent}]` : "_expected_json(case, request)"}`])] : []),
    ...(forms.includes("text") ? [test("text", "TEXT_CASES", false, [`    assert ${flavor.textBody} == RESPONSES[${sent}]`])] : []),
    ...(forms.includes("binary") ? [test("binary", "BINARY_CASES", false, [...flavor.bytesChecks, `    assert ${flavor.bytesBody} == _body(${sent})`])] : []),
    ...(bodiless ? [test("bodiless", "BODILESS_CASES", false, [`    assert not ${flavor.body}`])] : []),
  ];
  return tests.flatMap((lines, index) => (index === 0 ? lines : ["", "", ...lines]));
}

/** The request case file, as far as the tests read it. */
export interface CaseFile {
  responses: { [target: string]: Json };
  cases: Array<{ response: string; select?: string }>;
}

/** The tests of the header values and of the status that a reply gives, for the responses that some case answers. */
export function replyTests(spec: Spec, flavor: Flavor, file: CaseFile): string[] {
  if (!hasReplies(spec)) return [];
  const answered = (target: string): boolean => file.cases.some((entry) => (entry.select ?? entry.response) === target);
  const rows = responsesOf(spec).flatMap(({ target, def }) => (answered(target) ? (def.headers ?? []).map((header) => ({ target, header })) : []));
  const given = defaultResponse(spec);
  const lines: string[] = [];
  if (rows.length === 0 && !(given && answered(given.name))) return lines;
  lines.push(
    "",
    "",
    "def _answering(target):",
    '    return next(case for case in CASES if case.get("select", case["response"]) == target)',
  );
  const first = flavor.versions ? '"2.0", ' : "";
  const outcome = "response, _, _";
  const table = (name: string, list: typeof rows): string[] => [`${name} = [`, ...list.map(({ target, header }) => `    (${quote(target)}, ${quote(header.name)}),`), "]"];
  const parameters = (name: string): string[] => ['@pytest.mark.parametrize("how", ["missing", "null"])', `@pytest.mark.parametrize(("target", "name"), ${name}, ids=[f"{target}-{name}" for target, name in ${name}])`];
  const required = rows.filter(({ header }) => header.required);
  if (required.length > 0) {
    lines.push(
      "",
      "",
      ...table("REQUIRED_HEADERS", required),
      "",
      "",
      ...parameters("REQUIRED_HEADERS"),
      "def test_handler_reply_without_required_header_raises(target, name, how, monkeypatch):",
      "    with pytest.raises(ValueError) as caught:",
      `        _invoke(monkeypatch, _answering(target), ${first}False, (name, how))`,
      "    assert name in str(caught.value)",
    );
  }
  const optional = rows.filter(({ header }) => !header.required);
  if (optional.length > 0) {
    lines.push(
      "",
      "",
      ...table("OPTIONAL_HEADERS", optional),
      "",
      "",
      ...parameters("OPTIONAL_HEADERS"),
      "def test_handler_reply_without_optional_header_omits_header(target, name, how, monkeypatch):",
      `    ${outcome} = _invoke(monkeypatch, _answering(target), ${first}False, (name, how))`,
      "    expected = _expected_headers(target)",
      "    del expected[name]",
      `    assert ${flavor.headers} == expected`,
    );
  }
  if (given && answered(given.name)) {
    lines.push(
      "",
      "",
      '@pytest.mark.parametrize("status", [100, 599])',
      "def test_handler_default_reply_with_status_in_range_returns_status(status, monkeypatch):",
      `    ${outcome} = _invoke(monkeypatch, {**_answering(${quote(given.name)}), "status": status}, ${first}False)`,
      `    assert ${flavor.status} == status`,
      "",
      "",
      '@pytest.mark.parametrize("status", [99, 600, 200.5, True])',
      "def test_handler_default_reply_with_status_out_of_range_raises(status, monkeypatch):",
      "    with pytest.raises(ValueError) as caught:",
      `        _invoke(monkeypatch, {**_answering(${quote(given.name)}), "status": status}, ${first}False)`,
      "    assert str(status) in str(caught.value)",
    );
  }
  return lines;
}

/** Requests that the case file cannot carry: bodies that cannot be decoded or read, and a body that a spec without `body` ignores. */
export function handBuiltTests(spec: Spec, flavor: Flavor): string[] {
  const calls = ["    calls = []", `    response = _call(monkeypatch, calls, request)`];
  const rejected = [...calls, `    assert ${flavor.status} == REJECTED_STATUS`, "    assert [call[0] for call in calls] == REJECTED_CALLS"];
  if (!spec.locations.includes("body")) {
    return [
      ACCEPTED_PARAMETER,
      "def test_handler_spec_without_body_ignores_request_body(case, monkeypatch):",
      ...flavor.withText('"{"'),
      ...calls,
      `    assert ${flavor.status} == case["status"]`,
      '    assert [call[0] for call in calls] == ["accepted"]',
    ];
  }
  const undecodable =
    flavor.undecodable.length === 0
      ? []
      : [
          `@pytest.mark.parametrize("body", [${flavor.undecodable.map(([text]) => text).join(", ")}], ids=[${flavor.undecodable.map(([, id]) => quote(id)).join(", ")}])`,
          ACCEPTED_PARAMETER,
          "def test_handler_undecodable_body_returns_rejected(case, body, monkeypatch):",
          ...flavor.withUndecodable("body"),
          ...rejected,
        ];
  // A body of bytes has no JSON or form text to fail on.
  if (hasByteBody(spec)) return undecodable;
  return [
    ...undecodable,
    ...(undecodable.length > 0 ? ["", ""] : []),
    ...(hasFormBody(spec)
      ? [
          '@pytest.mark.parametrize("piece", ["%ff", "%c3%28", "%c3&apitool_other=%a9"], ids=["byte_ff", "bad_continuation", "sequence_split_by_ampersand"])',
          ACCEPTED_PARAMETER,
          "def test_handler_body_with_percent_encoded_invalid_utf8_returns_rejected(case, piece, monkeypatch):",
          '    body = (case["request"]["body"] or "") + "&apitool_extra=" + piece',
          ...flavor.withText("body"),
          ...rejected,
          "",
          "",
          ACCEPTED_PARAMETER,
          "def test_handler_deeply_nested_form_field_returns_rejected(case, monkeypatch):",
          '    body = "apitool_extra" + "[0]" * 100000 + "=1"',
          ...flavor.withText("body"),
          ...rejected,
        ]
      : [
          '@pytest.mark.parametrize("constant", ["NaN", "Infinity", "-Infinity"])',
          ACCEPTED_PARAMETER,
          "def test_handler_body_with_non_json_constant_returns_rejected(case, constant, monkeypatch):",
          ...(rootItem(spec) === undefined
            ? ['    base = json.loads(case["request"]["body"] or "{}")', '    body = json.dumps({**base, "apitool_extra": "marker"}).replace(\'"marker"\', constant)']
            : ["    body = constant"]),
          ...flavor.withText("body"),
          ...rejected,
          "",
          "",
          // The schema of a body that is no object rejects such a number as well, so the response alone cannot show that the reading refuses it.
          ...(rootItem(spec) === undefined
            ? []
            : ['@pytest.mark.parametrize("constant", ["NaN", "Infinity", "-Infinity"])', "def test_read_non_json_constant_returns_not_json(constant):", "    assert _read(constant) is _NOT_JSON", "", ""]),
          ACCEPTED_PARAMETER,
          "def test_handler_deeply_nested_body_returns_rejected(case, monkeypatch):",
          '    body = "[" * 100000 + "]" * 100000',
          ...flavor.withText("body"),
          ...rejected,
        ]),
  ];
}

/** The test that a model property holding None is left out of the response body. */
export function noneTest(spec: Spec, flavor: Flavor): string[] {
  const replies = hasReplies(spec);
  // Where the callbacks return a reply, `accepted` answers with the first response of a fixed status that has a body.
  const choices = [{ name: "accepted", def: spec.output.accepted as ResponseDef, status: 0 as number | "default" }, { name: "rejected", def: spec.output.rejected, status: 0 }, ...spec.output.others.map((other) => ({ name: other.name, def: other as ResponseDef, status: other.status }))];
  const target = choices.slice(0, replies ? choices.length : 1).find(({ def, status }) => def.schema !== undefined && bodyForm(def) === "json" && status !== "default");
  if (!target) return [];
  return [
    "",
    "",
    "class _Sample(BaseModel):",
    "    kept: int",
    "    omitted: int | None = None",
    "",
    "",
    ACCEPTED_PARAMETER,
    "def test_handler_model_with_none_property_omits_property(case, monkeypatch):",
    `    request = ${flavor.build}`,
    `    monkeypatch.setattr(service, "handle", lambda input: ${replies ? `replace(_reply(${quote(target.name)}), body=_Sample(kept=1))` : "_Sample(kept=1)"})`,
    `    response = ${flavor.call}`,
    `    assert json.loads(${flavor.body}) == {"kept": 1}`,
  ];
}
