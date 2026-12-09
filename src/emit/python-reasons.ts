import { decOf } from "../core/decimal.js";
import { refersToItself } from "../core/depth.js";
import { translatePattern } from "../core/regex.js";
import { definitionSchema, isInt64, type Json, NAME_FORBIDDEN, rootItem, type Schema, type Spec } from "../core/schema.js";

/** A Python string literal. JSON escapes are also Python escapes. */
const quote = (text: string): string => JSON.stringify(text);

function literal(value: Json): string {
  if (value === null) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  if (typeof value === "string") return quote(value);
  if (Array.isArray(value)) return `[${value.map(literal).join(", ")}]`;
  return `{${Object.entries(value)
    .map(([key, item]) => `${quote(key)}: ${literal(item)}`)
    .join(", ")}}`;
}

/** The suffix of a property name in a reason, as `propertySuffix` of the schema module writes it. */
const suffixOf = (name: string): string => (NAME_FORBIDDEN.test(name) ? `[${JSON.stringify(name)}]` : `.${name}`);

/** What the schemas of the input items ask of the code that finds the reasons: the keywords, the types and the helpers. */
export class ReasonNeeds {
  readonly keys = new Set<string>();

  has(key: string): boolean {
    return this.keys.has(key);
  }

  add(key: string): void {
    this.keys.add(key);
  }
}

/** Writes the schemas of the input items as Python literals that `_violation` reads. */
class Literals {
  readonly needs = new ReasonNeeds();
  /** The input schema of each definition that an item reaches, by name, in the order they are reached. */
  readonly definitions = new Map<string, string>();
  private readonly roots = new Map<string, Schema>();

  constructor(spec: Spec) {
    for (const definition of spec.definitions ?? []) if (definition.input) this.roots.set(definition.name, definitionSchema(definition));
  }

  schema(schema: Schema, top = false): string {
    const need = (key: string): void => this.needs.add(key);
    if (!top && schema.definition !== undefined) {
      const name = schema.definition;
      need("ref");
      if (!this.definitions.has(name)) {
        this.definitions.set(name, "");
        const root = this.roots.get(name) ?? schema;
        this.definitions.set(name, this.schema(root, true));
      }
      const root = this.roots.get(name);
      if (schema.nullable && !root?.nullable) {
        need("nullable");
        return `{"ref": ${quote(name)}, "nullable": True}`;
      }
      return `{"ref": ${quote(name)}}`;
    }
    const entries: string[] = [`"type": ${quote(schema.type)}`];
    const put = (key: string, value: string): void => {
      entries.push(`${quote(key)}: ${value}`);
      need(`${schema.type}.${key}`);
    };
    if (schema.nullable) {
      need("nullable");
      entries.push('"nullable": True');
    }
    need(schema.type);
    switch (schema.type) {
      case "any":
        if (schema.not !== undefined) put("not", this.schema(schema.not));
        break;
      case "string":
        if (schema.minLength !== undefined) put("minLength", String(schema.minLength));
        if (schema.maxLength !== undefined) put("maxLength", String(schema.maxLength));
        if (schema.enum !== undefined) put("enum", literal(schema.enum));
        if (schema.pattern !== undefined) put("pattern", `_pattern(${quote(translatePattern(schema.pattern, "rust"))})`);
        if (schema.format !== undefined) {
          put("format", { date: "_is_date", "date-time": "_is_date_time", uuid: "_is_uuid" }[schema.format]);
          need(`format.${schema.format}`);
        }
        if (schema.const !== undefined) put("const", literal(schema.const));
        break;
      case "integer":
      case "number":
        if (schema.type === "integer") need(isInt64(schema) ? "int64" : "safe");
        if (isInt64(schema)) put("int64", "True");
        if (schema.minimum !== undefined) put("minimum", literal(schema.minimum));
        if (schema.exclusiveMinimum !== undefined) put("exclusiveMinimum", literal(schema.exclusiveMinimum));
        if (schema.maximum !== undefined) put("maximum", literal(schema.maximum));
        if (schema.exclusiveMaximum !== undefined) put("exclusiveMaximum", literal(schema.exclusiveMaximum));
        if (schema.multipleOf !== undefined) {
          const unit = decOf(schema.multipleOf);
          put("multipleOf", `Fraction(${unit.m}, ${10n ** BigInt(unit.s)})`);
        }
        if (schema.enum !== undefined) put("enum", literal(schema.enum));
        if (schema.const !== undefined) put("const", literal(schema.const));
        break;
      case "boolean":
        if (schema.const !== undefined) put("const", literal(schema.const));
        break;
      case "array":
        if (schema.minItems !== undefined) put("minItems", String(schema.minItems));
        if (schema.maxItems !== undefined) put("maxItems", String(schema.maxItems));
        if (schema.uniqueItems) put("uniqueItems", "True");
        entries.push(`"items": ${this.schema(schema.items)}`);
        break;
      case "object": {
        if (schema.minProperties !== undefined) put("minProperties", String(schema.minProperties));
        if (schema.maxProperties !== undefined) put("maxProperties", String(schema.maxProperties));
        const properties = schema.properties.map(({ name, schema: inner }) => `(${quote(name)}, ${quote(suffixOf(name))}, ${schema.required.includes(name) ? "True" : "False"}, ${this.schema(inner)})`);
        entries.push(`"properties": [${properties.join(", ")}]`);
        const patterns = schema.patternProperties ?? [];
        const additional = schema.additionalProperties;
        if (patterns.length > 0 || additional !== undefined) {
          need("object.other");
          entries.push(`"declared": frozenset({${schema.properties.map(({ name }) => quote(name)).join(", ")}})`);
          if (patterns.length > 0) put("patterns", `[${patterns.map(({ pattern, schema: inner }) => `(_pattern(${quote(translatePattern(pattern, "rust"))}), ${this.schema(inner)})`).join(", ")}]`);
          if (additional === false) put("closed", "True");
          else if (additional !== undefined) put("additional", this.schema(additional));
        }
        break;
      }
      case "anyOf":
      case "oneOf":
        if (schema.discriminator !== undefined) {
          const { propertyName, mapping } = schema.discriminator;
          put("discriminator", `(${quote(propertyName)}, {${mapping.map(({ key, member }) => `${quote(key)}: ${member}`).join(", ")}})`);
        }
        entries.push(`"members": [${schema.members.map((member) => this.schema(member)).join(", ")}]`);
        break;
    }
    return `{${entries.join(", ")}}`;
  }
}

/** The lines of `_violation` and the functions it calls, cut down to the types and keywords that `needs` holds. */
function violationLines(needs: ReasonNeeds): string[][] {
  const has = (key: string): boolean => needs.has(key);
  const keyword = (type: string, key: string, condition: string): string[] => (has(`${type}.${key}`) ? [`    if ${quote(key)} in schema and ${condition}:`, `        return (${quote(key)}, "")`] : []);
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
  if (has("any")) {
    blocks.push([
      "def _any_violation(schema: dict[str, Any], value: Any) -> Optional[tuple[str, str]]:",
      '    """Return ``("not", "")`` when ``value`` meets the schema under ``not``, else None."""',
      ...(has("any.not") ? ['    if "not" in schema and _violation(schema["not"], value) is None:', '        return ("not", "")'] : []),
      "    return None",
    ]);
  }
  if (has("string")) {
    blocks.push([
      "def _string_violation(schema: dict[str, Any], value: Any) -> Optional[tuple[str, str]]:",
      '    """Return the first keyword of the string ``schema`` that ``value`` breaks, or None."""',
      "    if not isinstance(value, str) or any(0xD800 <= ord(char) <= 0xDFFF for char in value):",
      '        return ("type", "")',
      ...keyword("string", "minLength", 'len(value) < schema["minLength"]'),
      ...keyword("string", "maxLength", 'len(value) > schema["maxLength"]'),
      ...keyword("string", "enum", 'value not in schema["enum"]'),
      ...keyword("string", "pattern", 'not _matches(schema["pattern"], value)'),
      ...keyword("string", "format", 'not schema["format"](value)'),
      ...keyword("string", "const", 'value != schema["const"]'),
      "    return None",
    ]);
  }
  if (numeric) {
    const any = (key: string): boolean => has(`integer.${key}`) || has(`number.${key}`);
    const numericKeyword = (key: string, condition: string): string[] => (any(key) ? [`    if ${quote(key)} in schema and ${condition}:`, `        return (${quote(key)}, "")`] : []);
    blocks.push([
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
    ]);
  }
  if (has("integer")) {
    const range = has("int64") && has("safe") ? ['    low, high = _INT64 if schema.get("int64", False) else _SAFE'] : [`    low, high = ${has("int64") ? "_INT64" : "_SAFE"}`];
    blocks.push([
      "def _integer_violation(schema: dict[str, Any], value: Any) -> Optional[tuple[str, str]]:",
      '    """Return the first keyword of the integer ``schema`` that ``value`` breaks, or None. A number without a fraction is an integer."""',
      "    if isinstance(value, bool) or not isinstance(value, (int, float)) or isinstance(value, float) and not value.is_integer():",
      '        return ("type", "")',
      ...range,
      "    if not low <= int(value) <= high:",
      '        return ("type", "")',
      "    return _numeric_violation(schema, int(value))",
    ]);
  }
  if (has("number")) {
    blocks.push([
      "def _number_violation(schema: dict[str, Any], value: Any) -> Optional[tuple[str, str]]:",
      '    """Return the first keyword of the number ``schema`` that ``value`` breaks, or None. An integer counts as its nearest float."""',
      "    if isinstance(value, bool) or not isinstance(value, (int, float)) or isinstance(value, float) and not math.isfinite(value):",
      '        return ("type", "")',
      "    try:",
      "        number = float(value)",
      "    except OverflowError:",
      "        number = math.inf if value > 0 else -math.inf",
      "    return _numeric_violation(schema, number)",
    ]);
  }
  if (has("boolean")) {
    blocks.push([
      "def _boolean_violation(schema: dict[str, Any], value: Any) -> Optional[tuple[str, str]]:",
      '    """Return the first keyword of the boolean ``schema`` that ``value`` breaks, or None."""',
      "    if not isinstance(value, bool):",
      '        return ("type", "")',
      ...(has("boolean.const") ? ['    if "const" in schema and value is not schema["const"]:', '        return ("const", "")'] : []),
      "    return None",
    ]);
  }
  if (has("array")) {
    blocks.push([
      "def _array_violation(schema: dict[str, Any], value: Any) -> Optional[tuple[str, str]]:",
      '    """Return the first keyword of the array ``schema`` that ``value`` breaks, with the place under ``value``, or None."""',
      "    if not isinstance(value, list):",
      '        return ("type", "")',
      ...keyword("array", "minItems", 'len(value) < schema["minItems"]'),
      ...keyword("array", "maxItems", 'len(value) > schema["maxItems"]'),
      "    for element in value:",
      '        inner = _violation(schema["items"], element)',
      "        if inner is not None:",
      '            return (inner[0], "[]" + inner[1])',
      ...keyword("array", "uniqueItems", "len({_text_key(element) for element in value}) != len(value)"),
      "    return None",
    ]);
  }
  if (has("object")) {
    blocks.push([
      "def _object_violation(schema: dict[str, Any], value: Any) -> Optional[tuple[str, str]]:",
      '    """Return the first keyword of the object ``schema`` that ``value`` breaks, with the place under ``value``, or None."""',
      "    if not isinstance(value, dict):",
      '        return ("type", "")',
      ...keyword("object", "minProperties", 'len(value) < schema["minProperties"]'),
      ...keyword("object", "maxProperties", 'len(value) > schema["maxProperties"]'),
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
    ]);
  }
  if (has("object.other")) {
    blocks.push([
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
    ]);
  }
  if (has("anyOf") || has("oneOf")) {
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
    blocks.push(lines);
  }
  return blocks;
}

/** The helpers that `_violation` calls beside the ones of the models. */
function helperLines(needs: ReasonNeeds): string[][] {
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

/** The Python expression that tells whether the input holds the value `value` for the item `item`, which the state holds when present. */
function holdsValue(item: string, value: Json): string {
  const at = `state[${quote(item)}]`;
  if (typeof value === "boolean") return `${quote(item)} in state and ${at} is ${literal(value)}`;
  if (typeof value === "string") return `state.get(${quote(item)}) == ${literal(value)}`;
  return `${quote(item)} in state and _same_number(${at}, ${literal(value)})`;
}

export interface ReasonCode {
  /** The blocks of module-level code that find the reasons, in the order of the module. */
  blocks: string[][];
  needs: ReasonNeeds;
}

/**
 * The code of the validator module that lists the reasons of an input in the order of `judgeInput`: the reasons of the
 * locations, of the items in the order of the spec, then of the broken rules.
 */
export function reasonCode(spec: Spec): ReasonCode {
  const literals = new Literals(spec);
  const root = rootItem(spec);
  const levelled = spec.items.some((item) => refersToItself(item.schema));
  const items = spec.items.map((item) => {
    const schema = literals.schema(item.schema);
    const place = item === root ? "None" : quote(item.location);
    const key = item === root ? item.location : item.name;
    return `    (${place}, ${quote(key)}, ${quote(item.name)}, ${item.required ? "True" : "False"}, ${schema}${levelled ? `, ${refersToItself(item.schema) ? "True" : "False"}` : ""}),`;
  });
  const needs = literals.needs;
  const definitions = [...literals.definitions];
  const locations = spec.locations.filter((location) => location !== root?.location);
  const numbers = spec.rules.some((rule) => rule.when.some(({ value }) => typeof value === "number" || typeof value === "bigint"));
  const blocks: string[][] = [...helperLines(needs), ...(spec.items.length > 0 ? violationLines(needs) : [])];
  if (numbers) {
    blocks.push([
      "def _same_number(value: Any, number: Union[int, float]) -> bool:",
      '    """Return whether ``value`` is the number ``number``: a boolean is no number."""',
      "    return not isinstance(value, bool) and isinstance(value, (int, float)) and value == number",
    ]);
  }
  const data: string[] = [];
  if (definitions.length > 0) {
    data.push("# The schema of each definition that an item reaches, by name.", "_DEFINITIONS: dict[str, Any] = {", ...definitions.map(([name, text]) => `    ${quote(name)}: ${text},`), "}");
  }
  if (items.length > 0) {
    data.push(
      `# Each item: the location that holds it${root ? " (None for the item that holds the whole body)" : ""}, its key there, its name, whether it is required${levelled ? ", its schema and whether its levels are limited" : " and its schema"}.`,
      "_ITEMS: list[Any] = [",
      ...items,
      "]",
    );
  }
  if (data.length > 0) blocks.push(data);
  const ruleLines = spec.rules.flatMap((rule) => {
    const when = rule.when.map(({ item, value, present }) => (present !== undefined ? `${quote(item)} ${present ? "in" : "not in"} state` : holdsValue(item, value)));
    const then = [...rule.require.map((name) => `${quote(name)} in state`), ...rule.forbid.map((name) => `${quote(name)} not in state`)];
    return [`    if ${when.join(" and ")} and not (${then.join(" and ")}):`, `        found.append(${quote(`rule:${rule.id}`)})`];
  });
  blocks.push([
    "def _reasons(data: Any) -> list[str]:",
    '    """Return the reason of each location, item and rule of the spec that ``data`` breaks, in the order of the spec."""',
    "    if not isinstance(data, dict):",
    '        return ["type:input"]',
    `    found = [f"type:{location}" for location in (${locations.map(quote).join(", ")}${locations.length === 1 ? "," : ""}) if not isinstance(data.get(location), dict)]`,
    ...(spec.rules.length > 0 ? ["    state: dict[str, Any] = {}"] : []),
    ...(spec.items.length === 0
      ? []
      : [
          `    for place, key, name, required, schema${levelled ? ", limited" : ""} in _ITEMS:`,
          root ? "        container = data if place is None else data.get(place)" : "        container = data.get(place)",
          "        if not isinstance(container, dict):",
          "            continue",
          "        if key not in container:",
          "            if required:",
          '                found.append(f"required:{name}")',
          "            continue",
          ...(spec.rules.length > 0 ? ["        state[name] = container[key]"] : []),
          ...(levelled ? ["        if limited and _deep(container[key]):", '            found.append(f"depth:{name}")', "            continue"] : []),
          "        violation = _violation(schema, container[key])",
          "        if violation is not None:",
          '            found.append(f"{violation[0]}:{name}{violation[1]}")',
        ]),
    ...ruleLines,
    "    return found",
  ]);
  return { blocks, needs };
}
