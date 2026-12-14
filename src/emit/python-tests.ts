import { whenValue } from "../core/matrix.js";
import { type OutputRow, outputRows } from "../core/output-rows.js";
import { type Platform, rootItem, snakeName, type Spec, targetParts } from "../core/schema.js";
import { type Gen, testPlan, type TestPlan } from "../core/testplan.js";
import { CodeWriter, type GeneratedFile } from "./code.js";
import { strategy, STRATEGY_HELPERS, usesGen } from "./python-strategies.js";
import { header, identifier, literal, modelExpression, Names, quote, validatorFile } from "./python.js";

/**
 * Values for the checks of the validator file. `call` and `value` are Python expressions.
 * A case with a `cause` is refused with that message; one without is returned as it is.
 */
const CHECK_CASES: Array<{ helper: string; id: string; call: string; value: string; cause?: string }> = [
  { helper: "_string", id: "string-lone-surrogate", call: "_string", value: '"\\ud800"', cause: "the string holds a lone surrogate" },
  { helper: "_integer", id: "integer-boolean", call: "_integer", value: "True", cause: "a boolean is not an integer" },
  { helper: "_integer", id: "integer-above-range", call: "_integer", value: "9007199254740992", cause: "the integer is out of range" },
  { helper: "_integer", id: "integer-below-range", call: "_integer", value: "-9007199254740992", cause: "the integer is out of range" },
  { helper: "_integer", id: "integer-whole-float-above-range", call: "_integer", value: "9007199254740992.0", cause: "the integer is out of range" },
  { helper: "_integer", id: "integer-largest", call: "_integer", value: "9007199254740991" },
  { helper: "_integer", id: "integer-smallest", call: "_integer", value: "-9007199254740991" },
  { helper: "_int64", id: "int64-boolean", call: "_int64", value: "True", cause: "a boolean is not an integer" },
  { helper: "_int64", id: "int64-above-range", call: "_int64", value: "9223372036854775808", cause: "the integer is out of range" },
  { helper: "_int64", id: "int64-below-range", call: "_int64", value: "-9223372036854775809", cause: "the integer is out of range" },
  { helper: "_int64", id: "int64-whole-float-above-range", call: "_int64", value: "9223372036854775808.0", cause: "the integer is out of range" },
  { helper: "_int64", id: "int64-largest", call: "_int64", value: "9223372036854775807" },
  { helper: "_int64", id: "int64-smallest", call: "_int64", value: "-9223372036854775808" },
  { helper: "_number", id: "number-boolean", call: "_number", value: "True", cause: "a boolean is not a number" },
  { helper: "_number", id: "number-integer-above-float-range", call: "_number", value: "10**400", cause: "the number is out of range" },
  { helper: "_number", id: "number-infinity", call: "_number", value: 'float("inf")', cause: "the number is not finite" },
  { helper: "_multiple_of", id: "multiple-of-half-of-unit", call: "partial(_multiple_of, unit=Fraction(1, 2))", value: "0.25", cause: "not a multiple" },
  { helper: "_date", id: "date-29-february-of-common-year", call: "_date", value: '"2001-02-29"', cause: "not a date" },
  { helper: "_date_time", id: "date-time-29-february-of-common-year", call: "_date_time", value: '"2001-02-29T00:00:00Z"', cause: "not a date-time" },
  { helper: "_date_time", id: "date-time-hour-24", call: "_date_time", value: '"2001-01-01T24:00:00Z"', cause: "not a date-time" },
  { helper: "_uuid", id: "uuid-one-character", call: "_uuid", value: '"x"', cause: "not a uuid" },
  { helper: "_member", id: "member-outside-the-list", call: "partial(_member, members=(1, 2))", value: "3", cause: "not a member" },
  { helper: "_member", id: "member-of-the-list", call: "partial(_member, members=(1, 2))", value: "2" },
  { helper: "_unique", id: "unique-equal-integer-and-float", call: "_unique", value: "[1, 2, 1.0]", cause: "two elements are equal" },
  { helper: "_unique", id: "unique-distinct-elements", call: "_unique", value: "[1, 2, 3]" },
  { helper: "_accepted", id: "accepted-text-for-strict-integer-member", call: "lambda value: _accepted(_adapter(int), value) or value", value: '"1"' },
  { helper: "_outside", id: "outside-value-of-the-type", call: "lambda value: _outside(value, _adapter(int))", value: "1", cause: "the value meets the schema under not" },
  { helper: "_outside", id: "outside-value-of-another-type", call: "lambda value: _outside(value, _adapter(int))", value: '"1"' },
  { helper: "_one_of", id: "one-of-two-members-accept", call: "partial(_one_of, [TypeAdapter(int), TypeAdapter(int)])", value: "1", cause: "not exactly one member accepts the value" },
  { helper: "_one_of", id: "one-of-no-member-accepts", call: "partial(_one_of, [TypeAdapter(int), TypeAdapter(int)])", value: '"x"', cause: "not exactly one member accepts the value" },
  { helper: "_one_of", id: "one-of-one-member-accepts", call: "partial(_one_of, [TypeAdapter(int), TypeAdapter(str)])", value: "1" },
  { helper: "_select", id: "select-value-that-is-no-mapping", call: 'partial(_select, "kind", {"a": TypeAdapter(dict)})', value: "[1]", cause: "no member is selected" },
  { helper: "_select", id: "select-key-outside-the-mapping", call: 'partial(_select, "kind", {"a": TypeAdapter(dict)})', value: '{"kind": "b"}', cause: "no member is selected" },
  { helper: "_select", id: "select-key-that-is-no-text", call: 'partial(_select, "kind", {"a": TypeAdapter(dict)})', value: '{"kind": ["a"]}', cause: "no member is selected" },
  { helper: "_select", id: "select-member-of-the-key", call: 'partial(_select, "kind", {"a": TypeAdapter(dict)})', value: '{"kind": "a"}' },
  { helper: "_count", id: "count-outside-sizes", call: "partial(_count, sizes=range(1, 2))", value: "{}", cause: "the count of properties is out of range" },
  { helper: "_count", id: "count-value-that-is-no-mapping", call: "partial(_count, sizes=range(1, 2))", value: "[1, 2]" },
  { helper: "_distribute", id: "distribute-value-that-is-no-mapping", call: "partial(_distribute, declared=frozenset(), patterns=())", value: "[1]" },
  { helper: "_distribute", id: "distribute-proto-key-of-closed-mapping", call: "partial(_distribute, declared=frozenset(), patterns=(), closed=True)", value: '{"__proto__": 1}', cause: "the property is not declared" },
  { helper: "_collect", id: "collect-value-that-is-no-mapping", call: 'partial(_collect, declared=frozenset({"a"}), key="b")', value: "[1]" },
  { helper: "_refuse_null", id: "null-for-key", call: "_refuse_null", value: 'SimpleNamespace(model_fields_set={"key"}, key=None)', cause: "null is not a value" },
];

export function testFile(spec: Spec, platform?: Platform): GeneratedFile {
  const plan = testPlan(spec);
  const w = new CodeWriter();
  const module = platform === undefined ? `${snakeName(spec.endpoint)}_validator` : "validator";
  const hasRules = spec.rules.length > 0;
  const hasIntegers = plan.items.some(({ gen }) => usesGen(gen, "int"));

  w.line(header(spec, platform));
  w.line();
  const validator = validatorFile(spec).content;
  const checks = checkCases(validator);
  const outputs = outputRows(spec);
  const outputTypes = new Map<string, string>();
  for (const { target } of outputs) outputTypes.set(target, modelExpression(target));
  writeTestHead(w, spec, module, checks, outputs, outputTypes);
  writeStrategies(w, spec, plan);
  writeTestHelpers(w, spec, validator, hasIntegers);
  writePatternTests(w, hasRules, hasIntegers);
  writePropertyTests(w, spec, plan);
  if (outputs.length > 0) writeOutputTests(w, outputs, outputTypes);
  if (checks.length > 0) writeCheckTests(w, checks);
  return w.file(platform === undefined ? `test_${module}.py` : `${spec.endpoint}/test_validator.py`);
}

function checkCases(validator: string): typeof CHECK_CASES {
  // A validator with a nullable schema reads the nullable names of the model.
  const nullValue = 'SimpleNamespace(model_fields_set={"key"}, key=None, NULLABLE=frozenset())';
  return CHECK_CASES.filter(({ helper }) => validator.includes(`
def ${helper}(`)).map((entry) =>
    entry.helper === "_refuse_null" && validator.includes("model.NULLABLE") ? { ...entry, value: nullValue } : entry,
  );
}

function writeTestHead(w: CodeWriter, spec: Spec, module: string, checks: typeof CHECK_CASES, outputs: OutputRow[], outputTypes: Map<string, string>): void {
  const hasRules = spec.rules.length > 0;
  const checked = [...new Set(checks.map(({ helper }) => helper))];
  // The checks of the union helpers build their members with `TypeAdapter`.
  const adapted = checked.includes("_one_of") || checked.includes("_select");
  w.line("import json");
  if (checked.includes("_multiple_of")) w.line("from fractions import Fraction");
  if (["_multiple_of", "_member", "_count", "_distribute", "_collect", "_one_of", "_select"].some((name) => checked.includes(name))) w.line("from functools import partial");
  w.line("from pathlib import Path");
  if (checked.includes("_refuse_null")) w.line("from types import SimpleNamespace");
  w.line();
  w.line("import pytest");
  w.line(`from hypothesis import ${hasRules ? "assume, " : ""}given, seed, settings`);
  w.line("from hypothesis import strategies as st");
  w.line();
  if (outputs.length > 0) w.line("from pydantic import BaseModel, ConfigDict, TypeAdapter, ValidationError");
  else w.line(`from pydantic import ${[...(adapted ? ["TypeAdapter"] : []), "ValidationError"].join(", ")}`);
  w.line();
  const kinds = new Set([...outputTypes.keys()].map((target) => targetParts(target).kind));
  const imported = [
    ...(outputTypes.has("accepted") ? ["Accepted"] : []),
    "Input",
    ...(outputTypes.has("rejected") ? ["Rejected"] : []),
    ...(kinds.has("rule") ? ["RULE_RESPONSES"] : []),
    ...(kinds.has("other") ? ["OTHER_RESPONSES"] : []),
    ...(checked.includes("_accepted") || checked.includes("_outside") ? ["_adapter"] : []),
    ...checked,
    "check",
    "reasons",
  ];
  w.line(`from ${module} import ${imported.join(", ")}`);
  w.line();
  w.line(`PATTERNS = json.loads((Path(__file__).parent / ${quote(`${spec.endpoint}.patterns.json`)}).read_text(encoding="utf-8"))`);
  w.line("SETTINGS = settings(max_examples=100, database=None, deadline=None)");
  w.line();
}

function writeStrategies(w: CodeWriter, spec: Spec, plan: TestPlan): void {
  const root = rootItem(spec);
  const gens = [...plan.items.map((entry) => entry.gen), ...plan.violations.map((violation) => violation.gen)];
  const uses = (kind: Gen["g"]): boolean => gens.some((gen) => usesGen(gen, kind));
  if (uses("date") || uses("dateTime")) w.block(STRATEGY_HELPERS.dates);
  if (uses("dateTime")) w.block(STRATEGY_HELPERS.dateTimes);
  if (uses("uuid")) w.block(STRATEGY_HELPERS.uuids);
  if (uses("date") || uses("dateTime") || uses("uuid")) w.line();
  w.line("ITEMS = {");
  for (const { item, gen } of plan.items) w.line(`    ${quote(item.name)}: ${strategy(gen, "    ")},`);
  w.line("}");
  w.line();
  w.line("VALID_INPUT = st.fixed_dictionaries(");
  w.line("    {");
  for (const location of spec.locations) {
    const own = spec.items.filter((item) => item.location === location);
    if (root?.location === location) {
      w.line(`        ${quote(location)}: ITEMS[${quote(root.name)}],`);
      continue;
    }
    const required = own.filter((item) => item.required);
    const optional = own.filter((item) => !item.required);
    w.line(`        ${quote(location)}: st.fixed_dictionaries(`);
    w.line(`            {${required.map((item) => `${quote(item.name)}: ITEMS[${quote(item.name)}]`).join(", ")}},`);
    if (optional.length > 0) w.line(`            optional={${optional.map((item) => `${quote(item.name)}: ITEMS[${quote(item.name)}]`).join(", ")}},`);
    w.line("        ),");
  }
  w.line("    }");
  w.line(")");
  w.line().line();
}

function writeTestHelpers(w: CodeWriter, spec: Spec, validator: string, hasIntegers: boolean): void {
  const locationOf = (name: string): string => spec.items.find((item) => item.name === name)?.location as string;
  const root = rootItem(spec);
  if (spec.rules.length > 0) {
    w.line("def _satisfies_rules(value):");
    w.line("    return (");
    spec.rules.forEach((rule, index) => {
      const at = (name: string): string => `value[${quote(locationOf(name))}]`;
      const when = rule.when.map(({ item, value, present }) => {
        if (present !== undefined) return `${quote(item)} ${present ? "in" : "not in"} ${at(item)}`;
        return typeof value === "boolean" ? `${at(item)}.get(${quote(item)}) is ${literal(value)}` : `${at(item)}.get(${quote(item)}) == ${literal(value)}`;
      });
      const then = [...rule.require.map((name) => `${quote(name)} in ${at(name)}`), ...rule.forbid.map((name) => `${quote(name)} not in ${at(name)}`)];
      w.line(`        ${index === 0 ? "" : "and "}(not (${when.join(" and ")}) or (${then.join(" and ")}))`);
    });
    w.line("    )");
    w.line().line();
  }
  if (spec.items.some((item) => item !== root)) {
    w.line("def _with_item(value, location, name, item):");
    w.line("    return {**value, location: {**value[location], name: item}}");
    w.line().line();
    w.line("def _without_item(value, location, name):");
    w.line("    return {**value, location: {key: item for key, item in value[location].items() if key != name}}");
    w.line().line();
  }
  if (root !== undefined) {
    // The value of the item `$root` is the location itself.
    w.line("def _with_root(value, item):");
    w.line(`    return {**value, ${quote(root.location)}: item}`);
    w.line().line();
    w.line("def _without_root(value):");
    w.line(`    return {key: item for key, item in value.items() if key != ${quote(root.location)}}`);
    w.line().line();
  }
  if (hasIntegers) {
    w.line("def _as_floats(value):");
    w.line("    # 1 and 1.0 are the same JSON number.");
    w.line("    if isinstance(value, bool):");
    w.line("        return value");
    w.line("    if isinstance(value, int):");
    if (validator.includes("\ndef _int64(")) {
      // A float that differs from the integer is another number.
      w.line("        as_float = float(value)");
      w.line("        return as_float if as_float == value else value");
    } else {
      w.line("        return float(value)");
    }
    w.line("    if isinstance(value, list):");
    w.line("        return [_as_floats(item) for item in value]");
    w.line("    if isinstance(value, dict):");
    w.line("        return {key: _as_floats(item) for key, item in value.items()}");
    w.line("    return value");
    w.line().line();
  }
}

function writePatternTests(w: CodeWriter, hasRules: boolean, hasIntegers: boolean): void {
  w.line("# The same input gets the same verdict.");
  w.line('_FIRST = {json.dumps(pattern["input"]): pattern for pattern in reversed(PATTERNS)}');
  w.line('DECIDED = [pattern for pattern in PATTERNS if _FIRST[json.dumps(pattern["input"])] is pattern]');
  w.line().line();
  w.line('ACCEPTED_PATTERNS = [pattern for pattern in DECIDED if pattern["expected"] == "accept"]');
  w.line('REJECTED_PATTERNS = [pattern for pattern in DECIDED if pattern["expected"] == "reject"]');
  w.line().line();
  w.line("def _verdict(value):");
  w.line("    try:");
  w.line("        check(value)");
  w.line("    except ValidationError:");
  w.line("        return False");
  w.line("    return True");
  w.line().line();
  w.line('@pytest.mark.parametrize("pattern", ACCEPTED_PATTERNS, ids=[pattern["id"] for pattern in ACCEPTED_PATTERNS])');
  w.line("def test_check_accepted_pattern_returns_input(pattern):");
  w.line('    assert isinstance(check(pattern["input"]), Input)');
  w.line().line();
  w.line('@pytest.mark.parametrize("pattern", REJECTED_PATTERNS, ids=[pattern["id"] for pattern in REJECTED_PATTERNS])');
  w.line("def test_check_rejected_pattern_raises_reason(pattern):");
  w.line("    with pytest.raises(ValidationError) as caught:");
  w.line('        check(pattern["input"])');
  w.line('    assert pattern["reason"] in reasons(caught.value)');
  w.line().line();
  w.line('@pytest.mark.parametrize("pattern", REJECTED_PATTERNS[:1], ids=[pattern["id"] for pattern in REJECTED_PATTERNS[:1]])');
  w.line("def test_check_rejected_pattern_error_holds_reason_lines(pattern):");
  w.line("    with pytest.raises(ValidationError) as caught:");
  w.line('        check(pattern["input"])');
  w.line('    assert caught.value.title == "Input"');
  w.line('    assert [(line["type"], line["msg"], line["input"]) for line in caught.value.errors()] == [("reason", reason, pattern["input"]) for reason in reasons(caught.value)]');
  w.line().line();
  w.line("# The models decide each pattern as check does.");
  w.line('@pytest.mark.parametrize("pattern", REJECTED_PATTERNS, ids=[pattern["id"] for pattern in REJECTED_PATTERNS])');
  w.line("def test_input_rejected_pattern_raises(pattern):");
  w.line("    with pytest.raises(ValidationError):");
  w.line('        Input.model_validate(pattern["input"])');
  if (hasIntegers) {
    w.line().line();
    w.line("def _integers(value, place=()):");
    w.line("    if type(value) is int:");
    w.line("        return {place: value}");
    w.line("    if isinstance(value, (list, dict)):");
    w.line("        pairs = enumerate(value) if isinstance(value, list) else value.items()");
    w.line("        return {found: number for key, item in pairs for found, number in _integers(item, (*place, key)).items()}");
    w.line("    return {}");
    w.line().line();
    w.line("# The first pattern shows each integer it shares with the others as a float, and the input of a pattern without");
    w.line("# integers stays as it is.");
    w.line('FIRST_INTEGERS = _integers(DECIDED[0]["input"])');
    w.line('INTEGER_PATTERNS = [pattern for pattern in DECIDED if _integers(pattern["input"]).items() - FIRST_INTEGERS.items() or pattern is DECIDED[0] and FIRST_INTEGERS]');
    w.line().line();
    w.line('@pytest.mark.parametrize("pattern", INTEGER_PATTERNS, ids=[pattern["id"] for pattern in INTEGER_PATTERNS])');
    w.line("def test_check_pattern_with_whole_floats(pattern):");
    w.line('    assert _verdict(_as_floats(pattern["input"])) is (pattern["expected"] == "accept")');
  }
  if (hasRules) {
    w.line().line();
    w.line('RULE_PATTERNS = [pattern for pattern in PATTERNS if pattern.get("reason", "").startswith("rule:")]');
    w.line().line();
    w.line('@pytest.mark.parametrize("pattern", RULE_PATTERNS, ids=[pattern["id"] for pattern in RULE_PATTERNS])');
    w.line("def test_check_rule_violation_returns_rule_reason(pattern):");
    w.line("    with pytest.raises(ValidationError) as caught:");
    w.line('        check(pattern["input"])');
    w.line('    assert reasons(caught.value) == [pattern["reason"]]');
    w.line().line();
    w.line('@pytest.mark.parametrize("pattern", RULE_PATTERNS, ids=[pattern["id"] for pattern in RULE_PATTERNS])');
    w.line("def test_model_validate_rule_violation_reports_rule(pattern):");
    w.line("    with pytest.raises(ValidationError) as caught:");
    w.line('        Input.model_validate(pattern["input"])');
    w.line('    assert [str(error["ctx"]["error"]) for error in caught.value.errors()] == [pattern["reason"]]');
  }
}

function writePropertyTests(w: CodeWriter, spec: Spec, plan: TestPlan): void {
  const hasRules = spec.rules.length > 0;
  const locationOf = (name: string): string => spec.items.find((item) => item.name === name)?.location as string;
  const testNames = new Names();
  const root = rootItem(spec);
  const property = (name: string, strategies: string[], args: string[], body: string[]): void => {
    w.line().line();
    w.line("@seed(0)");
    w.line("@SETTINGS");
    if (strategies.length === 1) {
      w.line(`@given(${strategies[0]})`);
    } else {
      w.line("@given(");
      for (const text of strategies) w.line(`    ${text},`);
      w.line(")");
    }
    w.line(`def ${testNames.take(name)}(${args.join(", ")}):`);
    if (hasRules) w.line("    assume(_satisfies_rules(value))");
    w.block(body);
  };

  property("test_check_valid_input_returns_input", ["VALID_INPUT"], ["value"], ["    assert isinstance(check(value), Input)"]);
  // A value that a generator builds to break one keyword may break a keyword that comes before it, so the reasons are
  // checked where the input lacks an item or breaks a rule.
  const raises = (value: string, reason?: string): string[] =>
    reason === undefined ? ["    with pytest.raises(ValidationError):", `        check(${value})`] : ["    with pytest.raises(ValidationError) as caught:", `        check(${value})`, `    assert ${quote(reason)} in reasons(caught.value)`];
  for (const violation of plan.violations) {
    const node = identifier(violation.node).toLowerCase() || "item";
    const location = quote(violation.item.location);
    const name = quote(violation.item.name);
    const isRoot = violation.item === root;
    const without = isRoot ? "_without_root(value)" : `_without_item(value, ${location}, ${name})`;
    const withInvalid = isRoot ? "_with_root(value, invalid)" : `_with_item(value, ${location}, ${name}, invalid)`;
    if (violation.gen === null) {
      property(`test_check_without_${node}_raises`, ["VALID_INPUT"], ["value"], raises(without, `required:${violation.node}`));
      continue;
    }
    const testName = violation.keyword === "required" ? `test_check_without_${node}_raises` : `test_check_${node}_violates_${identifier(violation.keyword).toLowerCase()}_raises`;
    property(testName, ["VALID_INPUT", strategy(violation.gen, "    ")], ["value", "invalid"], raises(withInvalid, violation.keyword === "required" ? `required:${violation.node}` : undefined));
  }
  for (const { rule, options } of plan.rules) {
    const added = options.filter((option) => option.kind === "add");
    const body: string[] = [];
    for (const entry of rule.when) {
      const held = whenValue(spec, entry);
      const place = `${quote(locationOf(entry.item))}, ${quote(entry.item)}`;
      body.push(`    value = ${held === undefined ? `_without_item(value, ${place})` : `_with_item(value, ${place}, ${literal(held)})`}`);
    }
    options.forEach((option, index) => {
      const location = quote(option.item.location);
      const name = quote(option.item.name);
      body.push(`    if way == ${index}:`);
      body.push(
        option.kind === "remove" ? `        value = _without_item(value, ${location}, ${name})` : `        value = _with_item(value, ${location}, ${name}, added[${added.indexOf(option)}])`,
      );
    });
    body.push(...raises("value", `rule:${rule.id}`));
    property(
      `test_check_violates_rule_${identifier(rule.id).toLowerCase() || "rule"}_raises`,
      ["VALID_INPUT", `st.integers(0, ${options.length - 1})`, `st.tuples(${added.map((option) => `ITEMS[${quote(option.item.name)}]`).join(", ")})`],
      ["value", "way", "added"],
      body,
    );
  }
}

function writeOutputTests(w: CodeWriter, outputs: OutputRow[], outputTypes: Map<string, string>): void {
  w.line().line();
  w.line("# The id, the data type, the value and whether the spec accepts the value.");
  w.line("OUTPUTS = [");
  for (const row of outputs) w.line(`    (${quote(row.id)}, ${quote(row.target)}, ${literal(row.value)}, ${row.expected === "accept" ? "True" : "False"}),`);
  w.line("]");
  w.line(`OUTPUT_TYPES = {${[...outputTypes].map(([target, type]) => `${quote(target)}: ${type}`).join(", ")}}`);
  w.line().line();
  w.line("def _accepts(output, value):");
  w.line("    try:");
  w.line("        if isinstance(output, type) and issubclass(output, BaseModel):");
  w.line("            output.model_validate(value)");
  w.line("        else:");
  w.line("            TypeAdapter(output, config=ConfigDict(strict=True)).validate_python(value)");
  w.line("    except ValidationError:");
  w.line("        return False");
  w.line("    return True");
  w.line().line();
  w.line('@pytest.mark.parametrize(("target", "value", "expected"), [case[1:] for case in OUTPUTS], ids=[case[0] for case in OUTPUTS])');
  w.line("def test_output_type_decides_value(target, value, expected):");
  w.line("    assert _accepts(OUTPUT_TYPES[target], value) is expected");
}

function writeCheckTests(w: CodeWriter, checks: typeof CHECK_CASES): void {
  w.line().line();
  w.line("REFUSALS = [");
  for (const { id, call, value, cause } of checks) {
    if (cause !== undefined) w.line(`    (${quote(id)}, ${call}, ${value}, ${quote(cause)}),`);
  }
  w.line("]");
  w.line().line();
  w.line('@pytest.mark.parametrize(("check", "value", "cause"), [case[1:] for case in REFUSALS], ids=[case[0] for case in REFUSALS])');
  w.line("def test_check_refused_value_raises_cause(check, value, cause):");
  w.line("    with pytest.raises(ValueError) as caught:");
  w.line("        check(value)");
  w.line("    assert str(caught.value) == cause");
  const kept = checks.filter(({ cause }) => cause === undefined);
  if (kept.length > 0) {
    w.line().line();
    w.line(`@pytest.mark.parametrize(("check", "value"), [${kept.map(({ call, value }) => `(${call}, ${value})`).join(", ")}], ids=[${kept.map(({ id }) => quote(id)).join(", ")}])`);
    w.line("def test_check_value_at_limit_returns_value(check, value):");
    w.line("    assert check(value) == value");
  }
}
