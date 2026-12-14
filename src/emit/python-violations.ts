import { quote, ReasonNeeds } from "./python-reasons.js";

/** The lines of `_violation` and the functions it calls, cut down to the types and keywords that `needs` holds. */
export function violationLines(needs: ReasonNeeds): string[][] {
  const has = (key: string): boolean => needs.has(key);
  const blocks: string[][] = [];
  const types = (["any", "string", "integer", "number", "boolean", "array", "object", "anyOf", "oneOf"] as const).filter((type) => has(type));
  const numeric = has("integer") || has("number");
  const functionOf = (type: string): string => (type === "anyOf" || type === "oneOf" ? "_union_violation" : `_${type}_violation`);
  const dispatch = [...new Set(types.map(functionOf))];
  const conditionOf = (name: string): string => (name === "_union_violation" ? (has("anyOf") && has("oneOf") ? 'kind in ("anyOf", "oneOf")' : `kind == ${quote(has("anyOf") ? "anyOf" : "oneOf")}`) : `kind == ${quote(name.slice(1, -"_violation".length))}`);
  blocks.push([
    "def _violation(schema: dict[str, Any], value: Any) -> Optional[tuple[str, str]]:",
    '    """Return the first keyword of ``schema`` that ``value`` breaks with the place of the break under ``value``, or None."""',
    ...(has("nullable") ? ['    if value is None and schema.get("nullable", False):', "        return None"] : []),
    ...(has("ref") ? ['    if "ref" in schema:', '        return _violation(_DEFINITIONS[schema["ref"]], value)'] : []),
    ...(dispatch.length > 1 ? ['    kind = schema["type"]'] : []),
    ...dispatch.slice(0, -1).flatMap((name) => [`    if ${conditionOf(name)}:`, `        return ${name}(schema, value)`]),
    `    return ${dispatch[dispatch.length - 1] as string}(schema, value)`,
  ]);
  if (has("any")) blocks.push(anyLines(needs));
  if (has("string")) blocks.push(stringLines(needs));
  if (numeric) blocks.push(numericLines(needs));
  if (has("integer")) blocks.push(integerLines(needs));
  if (has("number")) blocks.push(numberLines());
  if (has("boolean")) blocks.push(booleanLines(needs));
  if (has("array")) blocks.push(arrayLines(needs));
  if (has("object")) blocks.push(objectLines(needs));
  if (has("object.other")) blocks.push(otherLines(needs));
  if (has("anyOf") || has("oneOf")) blocks.push(unionLines(needs));
  return blocks;
}

function keywordGuard(needs: ReasonNeeds, type: string, key: string, condition: string): string[] {
  return needs.has(`${type}.${key}`) ? [`    if ${quote(key)} in schema and ${condition}:`, `        return (${quote(key)}, "")`] : [];
}

function anyLines(needs: ReasonNeeds): string[] {
  const has = (key: string): boolean => needs.has(key);
  return [
    "def _any_violation(schema: dict[str, Any], value: Any) -> Optional[tuple[str, str]]:",
    '    """Return ``("not", "")`` when ``value`` meets the schema under ``not``, else None."""',
    ...(has("any.not") ? ['    if "not" in schema and _violation(schema["not"], value) is None:', '        return ("not", "")'] : []),
    "    return None",
  ];
}

function stringLines(needs: ReasonNeeds): string[] {
  return [
    "def _string_violation(schema: dict[str, Any], value: Any) -> Optional[tuple[str, str]]:",
    '    """Return the first keyword of the string ``schema`` that ``value`` breaks, or None."""',
    "    if not isinstance(value, str) or any(0xD800 <= ord(char) <= 0xDFFF for char in value):",
    '        return ("type", "")',
    ...keywordGuard(needs, "string", "minLength", 'len(value) < schema["minLength"]'),
    ...keywordGuard(needs, "string", "maxLength", 'len(value) > schema["maxLength"]'),
    ...keywordGuard(needs, "string", "enum", 'value not in schema["enum"]'),
    ...keywordGuard(needs, "string", "pattern", 'not _matches(schema["pattern"], value)'),
    ...keywordGuard(needs, "string", "format", 'not schema["format"](value)'),
    ...keywordGuard(needs, "string", "const", 'value != schema["const"]'),
    "    return None",
  ];
}

function numericLines(needs: ReasonNeeds): string[] {
  const has = (key: string): boolean => needs.has(key);
  const any = (key: string): boolean => has(`integer.${key}`) || has(`number.${key}`);
  const numericKeyword = (key: string, condition: string): string[] => (any(key) ? [`    if ${quote(key)} in schema and ${condition}:`, `        return (${quote(key)}, "")`] : []);
  return [
    "def _numeric_violation(schema: dict[str, Any], value: Union[int, float]) -> Optional[tuple[str, str]]:",
    '    """Return the first keyword of the numeric ``schema`` that the number ``value`` breaks, or None."""',
    ...numericKeyword("minimum", 'value < schema["minimum"]'),
    ...numericKeyword("exclusiveMinimum", 'value <= schema["exclusiveMinimum"]'),
    ...numericKeyword("maximum", 'value > schema["maximum"]'),
    ...numericKeyword("exclusiveMaximum", 'value >= schema["exclusiveMaximum"]'),
    ...numericKeyword("multipleOf", 'math.isfinite(value) and Fraction(repr(value)) % schema["multipleOf"] != 0'),
    ...numericKeyword("enum", 'value not in schema["enum"]'),
    ...numericKeyword("const", 'value != schema["const"]'),
    "    return None",
  ];
}

function integerLines(needs: ReasonNeeds): string[] {
  const has = (key: string): boolean => needs.has(key);
  const range = has("int64") && has("safe") ? ['    low, high = _INT64 if schema.get("int64", False) else _SAFE'] : [`    low, high = ${has("int64") ? "_INT64" : "_SAFE"}`];
  return [
    "def _integer_violation(schema: dict[str, Any], value: Any) -> Optional[tuple[str, str]]:",
    '    """Return the first keyword of the integer ``schema`` that ``value`` breaks, or None. A number without a fraction is an integer."""',
    "    if isinstance(value, bool) or not isinstance(value, (int, float)) or isinstance(value, float) and not value.is_integer():",
    '        return ("type", "")',
    ...range,
    "    if not low <= int(value) <= high:",
    '        return ("type", "")',
    "    return _numeric_violation(schema, int(value))",
  ];
}

function numberLines(): string[] {
  return [
    "def _number_violation(schema: dict[str, Any], value: Any) -> Optional[tuple[str, str]]:",
    '    """Return the first keyword of the number ``schema`` that ``value`` breaks, or None. An integer counts as its nearest float."""',
    "    if isinstance(value, bool) or not isinstance(value, (int, float)) or isinstance(value, float) and not math.isfinite(value):",
    '        return ("type", "")',
    "    try:",
    "        number = float(value)",
    "    except OverflowError:",
    "        number = math.inf if value > 0 else -math.inf",
    "    return _numeric_violation(schema, number)",
  ];
}

function booleanLines(needs: ReasonNeeds): string[] {
  const has = (key: string): boolean => needs.has(key);
  return [
    "def _boolean_violation(schema: dict[str, Any], value: Any) -> Optional[tuple[str, str]]:",
    '    """Return the first keyword of the boolean ``schema`` that ``value`` breaks, or None."""',
    "    if not isinstance(value, bool):",
    '        return ("type", "")',
    ...(has("boolean.const") ? ['    if "const" in schema and value is not schema["const"]:', '        return ("const", "")'] : []),
    "    return None",
  ];
}

function arrayLines(needs: ReasonNeeds): string[] {
  return [
    "def _array_violation(schema: dict[str, Any], value: Any) -> Optional[tuple[str, str]]:",
    '    """Return the first keyword of the array ``schema`` that ``value`` breaks, with the place under ``value``, or None."""',
    "    if not isinstance(value, list):",
    '        return ("type", "")',
    ...keywordGuard(needs, "array", "minItems", 'len(value) < schema["minItems"]'),
    ...keywordGuard(needs, "array", "maxItems", 'len(value) > schema["maxItems"]'),
    "    for element in value:",
    '        inner = _violation(schema["items"], element)',
    "        if inner is not None:",
    '            return (inner[0], "[]" + inner[1])',
    ...keywordGuard(needs, "array", "uniqueItems", "len({_text_key(element) for element in value}) != len(value)"),
    "    return None",
  ];
}

function objectLines(needs: ReasonNeeds): string[] {
  const has = (key: string): boolean => needs.has(key);
  return [
    "def _object_violation(schema: dict[str, Any], value: Any) -> Optional[tuple[str, str]]:",
    '    """Return the first keyword of the object ``schema`` that ``value`` breaks, with the place under ``value``, or None."""',
    "    if not isinstance(value, dict):",
    '        return ("type", "")',
    ...keywordGuard(needs, "object", "minProperties", 'len(value) < schema["minProperties"]'),
    ...keywordGuard(needs, "object", "maxProperties", 'len(value) > schema["maxProperties"]'),
    '    for name, suffix, required, inner_schema in schema["properties"]:',
    "        if name not in value:",
    "            if required:",
    '                return ("required", suffix)',
    "            continue",
    "        inner = _violation(inner_schema, value[name])",
    "        if inner is not None:",
    "            return (inner[0], suffix + inner[1])",
    ...(has("object.other")
      ? [
          '    if "declared" in schema:',
          "        return _other_violation(schema, value)",
        ]
      : []),
    "    return None",
  ];
}

function otherLines(needs: ReasonNeeds): string[] {
  const has = (key: string): boolean => needs.has(key);
  return [
    "def _other_violation(schema: dict[str, Any], value: dict[str, Any]) -> Optional[tuple[str, str]]:",
    '    """Return the first keyword that a property of ``value`` outside the properties of ``schema`` breaks, or None."""',
    "    for key in _keys(value):",
    '        if key in schema["declared"]:',
    "            continue",
    "        # The key ``__proto__`` matches no pattern and is no value of the other properties.",
    ...(has("object.patterns")
      ? ['        judging = [] if key == "__proto__" else [inner for pattern, inner in schema.get("patterns", ()) if _matches(pattern, key)]']
      : ["        judging: list[Any] = []"]),
    "        if not judging:",
    ...(has("object.closed") ? ['            if schema.get("closed", False):', '                return ("additionalProperties", "")'] : []),
    ...(has("object.additional") ? ['            if "additional" in schema and key != "__proto__":', '                judging.append(schema["additional"])'] : ["            continue"]),
    "        for judged in judging:",
    "            inner = _violation(judged, value[key])",
    "            if inner is not None:",
    "                return (inner[0], _suffix(key) + inner[1])",
    "    return None",
  ];
}

function unionLines(needs: ReasonNeeds): string[] {
  const has = (key: string): boolean => needs.has(key);
  const lines = [
    "def _union_violation(schema: dict[str, Any], value: Any) -> Optional[tuple[str, str]]:",
    '    """Return the keyword of the union ``schema`` that ``value`` breaks, or the break of the member that judges it, or None."""',
  ];
  if (has("anyOf.discriminator") || has("oneOf.discriminator")) {
    lines.push(
      '    if "discriminator" in schema:',
      '        name, mapping = schema["discriminator"]',
      "        text = value.get(name) if isinstance(value, dict) else None",
      "        if not isinstance(text, str) or text not in mapping:",
      '            return ("discriminator", "")',
      '        return _violation(schema["members"][mapping[text]], value)',
    );
  }
  if (has("anyOf") && !has("oneOf")) {
    lines.push('    if any(_violation(member, value) is None for member in schema["members"]):', "        return None", '    return ("anyOf", "")');
  } else {
    lines.push(
      "    accepting = 0",
      '    for member in schema["members"]:',
      "        if _violation(member, value) is not None:",
      "            continue",
      ...(has("anyOf") ? ['        if schema["type"] == "anyOf":', "            return None"] : []),
      "        # The second member that accepts settles a oneOf.",
      "        accepting += 1",
      "        if accepting == 2:",
      "            break",
      `    return None if accepting == 1 else (${has("anyOf") ? 'schema["type"]' : '"oneOf"'}, "")`,
    );
  }
  return lines;
}

/** The helpers that `_violation` calls beside the ones of the models. */
export function helperLines(needs: ReasonNeeds): string[][] {
  const has = (key: string): boolean => needs.has(key);
  const blocks: string[][] = [];
  if (has("integer")) {
    blocks.push([...(has("safe") ? ["_SAFE = (-9007199254740991, 9007199254740991)"] : []), ...(has("int64") ? ["_INT64 = (-9223372036854775808, 9223372036854775807)"] : [])]);
  }
  if (has("array.uniqueItems")) {
    blocks.push([
      "def _text_key(value: Any) -> Any:",
      '    """Return a key that two elements share when their JSON texts are equal: 1 and 1.0 share one, and so do 0 and -0."""',
      "    if isinstance(value, bool) or not isinstance(value, (int, float)):",
      "        return (type(value), value)",
      "    # An integer that a double cannot hold, or one of 22 digits or more, has a JSON text of its own.",
      "    if isinstance(value, int) and (abs(value) >= 10**21 or float(value) != value):",
      "        return (int, value)",
      "    return (float, float(value) + 0.0)",
    ]);
  }
  if (has("object.other")) {
    blocks.push([
      '_INDEX_KEY = re.compile("0|[1-9][0-9]*")',
      '_FORBIDDEN = re.compile(r"[.\\[\\]:]")',
      "",
      "",
      "def _keys(value: dict[str, Any]) -> list[str]:",
      '    """Return the keys of ``value`` in the order of JavaScript: the array indices from the smallest, then the others as received."""',
      "    indices = sorted((key for key in value if _INDEX_KEY.fullmatch(key) and int(key) < 4294967295), key=int)",
      "    chosen = set(indices)",
      "    return indices + [key for key in value if key not in chosen]",
      "",
      "",
      "def _suffix(key: str) -> str:",
      '    """Return the part of a reason that names the property ``key``: ``.key``, or ``["key"]`` for a key with ``.``, ``[``, ``]`` or ``:``."""',
      '    return f"[{json.dumps(key, ensure_ascii=False)}]" if _FORBIDDEN.search(key) else f".{key}"',
    ]);
  }
  return blocks;
}
