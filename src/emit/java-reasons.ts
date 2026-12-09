import { decOf } from "../core/decimal.js";
import { refersToItself } from "../core/depth.js";
import { translatePattern } from "../core/regex.js";
import { definitionSchema, isInt64, type Json, NAME_FORBIDDEN, type Num, rootItem, type Schema, type Spec } from "../core/schema.js";

/** A JSON string, which the Java code reads from the text of a schema. */
const text = (value: string): string => JSON.stringify(value);

/** A Java string literal in ASCII. */
function quote(value: string): string {
  let out = '"';
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    const c = value.charAt(i);
    if (c === '"' || c === "\\") out += `\\${c}`;
    else if (c === "\n") out += "\\n";
    else if (c === "\r") out += "\\r";
    else if (c === "\t") out += "\\t";
    else if (unit < 0x20 || unit > 0x7e) out += `\\u${unit.toString(16).padStart(4, "0")}`;
    else out += c;
  }
  return `${out}"`;
}

/** The exact decimal value of a number of the spec: a bigint as it is, and a double with every digit of its binary value. */
export function exactDecimal(value: Num): string {
  if (typeof value === "bigint" || Number.isInteger(value)) return BigInt(value).toString();
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  const biased = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & ((1n << 52n) - 1n);
  // The value is `mantissa` times 2 to the power -`scale`, and a number with a fraction has a scale above 0.
  const mantissa = biased === 0 ? fraction : fraction | (1n << 52n);
  const scale = biased === 0 ? 1074 : 1075 - biased;
  const digits = (mantissa * 5n ** BigInt(scale)).toString().padStart(scale + 1, "0");
  const whole = `${digits.slice(0, -scale)}.${digits.slice(-scale)}`.replace(/0+$/, "");
  return `${bits >> 63n === 1n ? "-" : ""}${whole}`;
}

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

/** Writes the schemas of the input items as JSON text that `violation` reads. */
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
        return `{"ref":${text(name)},"nullable":true}`;
      }
      return `{"ref":${text(name)}}`;
    }
    const entries: string[] = [`"type":${text(schema.type)}`];
    const put = (key: string, value: string): void => {
      entries.push(`${text(key)}:${value}`);
      need(`${schema.type}.${key}`);
    };
    // A number is written as the string of its exact decimal value, which the Java code compares exactly.
    const number = (value: Num): string => text(exactDecimal(value));
    if (schema.nullable) {
      need("nullable");
      entries.push('"nullable":true');
    }
    need(schema.type);
    switch (schema.type) {
      case "any":
        if (schema.not !== undefined) put("not", this.schema(schema.not));
        break;
      case "string":
        if (schema.minLength !== undefined) put("minLength", String(schema.minLength));
        if (schema.maxLength !== undefined) put("maxLength", String(schema.maxLength));
        if (schema.enum !== undefined) put("enum", `[${schema.enum.map(text).join(",")}]`);
        if (schema.pattern !== undefined) put("pattern", text(translatePattern(schema.pattern, "java")));
        if (schema.format !== undefined) {
          put("format", text(schema.format));
          need(`format.${schema.format}`);
        }
        if (schema.const !== undefined) put("const", text(schema.const));
        break;
      case "integer":
      case "number":
        if (schema.type === "integer") need(isInt64(schema) ? "int64" : "safe");
        if (isInt64(schema)) put("int64", "true");
        if (schema.minimum !== undefined) put("minimum", number(schema.minimum));
        if (schema.exclusiveMinimum !== undefined) put("exclusiveMinimum", number(schema.exclusiveMinimum));
        if (schema.maximum !== undefined) put("maximum", number(schema.maximum));
        if (schema.exclusiveMaximum !== undefined) put("exclusiveMaximum", number(schema.exclusiveMaximum));
        if (schema.multipleOf !== undefined) {
          const unit = decOf(schema.multipleOf);
          put("multipleOf", text(unit.s === 0 ? String(unit.m) : `${unit.m}E-${unit.s}`));
        }
        if (schema.enum !== undefined) put("enum", `[${schema.enum.map(number).join(",")}]`);
        if (schema.const !== undefined) put("const", number(schema.const));
        break;
      case "boolean":
        if (schema.const !== undefined) put("const", String(schema.const));
        break;
      case "array":
        if (schema.minItems !== undefined) put("minItems", String(schema.minItems));
        if (schema.maxItems !== undefined) put("maxItems", String(schema.maxItems));
        if (schema.uniqueItems) put("uniqueItems", "true");
        entries.push(`"items":${this.schema(schema.items)}`);
        break;
      case "object": {
        if (schema.minProperties !== undefined) put("minProperties", String(schema.minProperties));
        if (schema.maxProperties !== undefined) put("maxProperties", String(schema.maxProperties));
        if (schema.required.length > 0) need("object.required");
        const properties = schema.properties.map(({ name, schema: inner }) => `[${text(name)},${text(suffixOf(name))},${schema.required.includes(name)},${this.schema(inner)}]`);
        entries.push(`"properties":[${properties.join(",")}]`);
        const patterns = schema.patternProperties ?? [];
        const additional = schema.additionalProperties;
        if (patterns.length > 0 || additional !== undefined) {
          need("object.other");
          entries.push(`"declared":{${schema.properties.map(({ name }) => `${text(name)}:true`).join(",")}}`);
          if (patterns.length > 0) put("patterns", `[${patterns.map(({ pattern, schema: inner }) => `[${text(translatePattern(pattern, "java"))},${this.schema(inner)}]`).join(",")}]`);
          if (additional === false) put("closed", "true");
          else if (additional !== undefined) put("additional", this.schema(additional));
        }
        break;
      }
      case "anyOf":
      case "oneOf":
        if (schema.discriminator !== undefined) {
          const { propertyName, mapping } = schema.discriminator;
          put("discriminator", `[${text(propertyName)},{${mapping.map(({ key, member }) => `${text(key)}:${member}`).join(",")}}]`);
        }
        entries.push(`"members":[${schema.members.map((member) => this.schema(member)).join(",")}]`);
        break;
    }
    return `{${entries.join(",")}}`;
  }
}

/** The suffix of a property name in a reason, as `propertySuffix` of the schema module writes it. */
const suffixOf = (name: string): string => (NAME_FORBIDDEN.test(name) ? `[${JSON.stringify(name)}]` : `.${name}`);

/** `if (<condition>) { return <value>; }` at the indent of a method body. */
const guard = (condition: string, value: string): string[] => [`        if (${condition}) {`, `            return ${value};`, "        }"];

const broken = (keyword: string): string => `new Violation(${quote(keyword)}, "")`;

/** The methods of `violation` and the methods it calls, cut down to the types and keywords that `needs` holds. */
function violationBlocks(needs: ReasonNeeds, owner: string): string[][] {
  const has = (key: string): boolean => needs.has(key);
  const keyword = (type: string, key: string, condition: string): string[] => (has(`${type}.${key}`) ? guard(`schema.has(${quote(key)}) && ${condition}`, broken(key)) : []);
  const blocks: string[][] = [];
  const types = (["any", "string", "integer", "number", "boolean", "array", "object", "anyOf", "oneOf"] as const).filter((type) => has(type));
  const methodOf = (type: string): string => (type === "anyOf" || type === "oneOf" ? "unionViolation" : `${type}Violation`);
  const dispatch = [...new Set(types.map(methodOf))];
  const conditionOf = (name: string): string =>
    name === "unionViolation" ? (has("anyOf") && has("oneOf") ? 'kind.equals("anyOf") || kind.equals("oneOf")' : `kind.equals(${quote(has("anyOf") ? "anyOf" : "oneOf")})`) : `kind.equals(${quote(name.slice(0, -"Violation".length))})`;
  blocks.push([
    "    /** A keyword of a schema that a value breaks, and the place of the break under the value: empty, {@code .city}, {@code [\"a.b\"]} or {@code []}. */",
    "    private record Violation(String keyword, String at) {}",
    "",
    "    /** Returns the first keyword of {@code schema} that {@code value} breaks with the place of the break under {@code value}, or null. */",
    "    private static Violation violation(JsonNode schema, JsonNode value) {",
    ...(has("nullable") ? guard('value.isNull() && schema.has("nullable")', "null") : []),
    ...(has("ref") ? guard('schema.has("ref")', 'violation(DEFINITIONS.get(schema.get("ref").stringValue()), value)') : []),
    ...(dispatch.length > 1 ? ['        String kind = schema.get("type").stringValue();'] : []),
    ...dispatch.slice(0, -1).flatMap((name) => guard(conditionOf(name), `${name}(schema, value)`)),
    `        return ${dispatch[dispatch.length - 1] as string}(schema, value);`,
    "    }",
  ]);
  if (has("any")) {
    blocks.push([
      "    /** Returns the keyword {@code not} when {@code value} meets the schema under it, else null. */",
      "    private static Violation anyViolation(JsonNode schema, JsonNode value) {",
      ...(has("any.not") ? guard('schema.has("not") && violation(schema.get("not"), value) == null', broken("not")) : []),
      "        return null;",
      "    }",
    ]);
  }
  if (has("string")) {
    const formats = (["date", "date-time", "uuid"] as const).filter((format) => has(`format.${format}`));
    const check = { date: "isDate(text)", "date-time": "isDateTime(text)", uuid: "UUID.matcher(text).matches()" };
    const formatted = formats.length === 1 ? `!${check[formats[0] as "date"]}` : '!formatted(schema.get("format").stringValue(), text)';
    if (formats.length > 1) {
      blocks.push([
        "    /** Returns whether {@code text} has the format {@code format}. */",
        "    private static boolean formatted(String format, String text) {",
        "        return switch (format) {",
        ...formats.map((format, index) => `            ${index === formats.length - 1 ? "default" : `case ${quote(format)}`} -> ${check[format]};`),
        "        };",
        "    }",
      ]);
    }
    blocks.push([
      "    /** Returns the first keyword of the string {@code schema} that {@code value} breaks, or null. */",
      "    private static Violation stringViolation(JsonNode schema, JsonNode value) {",
      "        // A surrogate pair counts as one code point above the surrogate range.",
      ...guard("!value.isString() || value.stringValue().codePoints().anyMatch(point -> point >= Character.MIN_SURROGATE && point <= Character.MAX_SURROGATE)", broken("type")),
      "        String text = value.stringValue();",
      ...keyword("string", "minLength", 'text.codePointCount(0, text.length()) < schema.get("minLength").longValue()'),
      ...keyword("string", "maxLength", 'text.codePointCount(0, text.length()) > schema.get("maxLength").longValue()'),
      ...keyword("string", "enum", '!schema.get("enum").values().contains(value)'),
      ...keyword("string", "pattern", '!matches(schema.get("pattern").stringValue(), text)'),
      ...(has("string.format") ? guard(`schema.has("format") && ${formatted}`, broken("format")) : []),
      ...keyword("string", "const", '!schema.get("const").stringValue().equals(text)'),
      "        return null;",
      "    }",
    ]);
  }
  const numeric = has("integer") || has("number");
  if (numeric) {
    const any = (key: string): boolean => has(`integer.${key}`) || has(`number.${key}`);
    const numericKeyword = (key: string, condition: string): string[] => (any(key) ? guard(`schema.has(${quote(key)}) && ${condition}`, broken(key)) : []);
    const bound = (key: string): string => `exact.compareTo(new BigDecimal(schema.get(${quote(key)}).stringValue()))`;
    // The decimal of a number differs from its exact value where a number schema has multipleOf.
    const decimal = has("number.multipleOf");
    blocks.push([
      `    /** Returns the first keyword of the numeric {@code schema} that the number {@code exact}${decimal ? ", whose shortest decimal is {@code decimal}," : ""} breaks, or null. */`,
      `    private static Violation numericViolation(JsonNode schema, BigDecimal exact${decimal ? ", BigDecimal decimal" : ""}) {`,
      ...numericKeyword("minimum", `${bound("minimum")} < 0`),
      ...numericKeyword("exclusiveMinimum", `${bound("exclusiveMinimum")} <= 0`),
      ...numericKeyword("maximum", `${bound("maximum")} > 0`),
      ...numericKeyword("exclusiveMaximum", `${bound("exclusiveMaximum")} >= 0`),
      ...(any("multipleOf")
        ? [
            ...(decimal ? ["        // An infinity has no decimal and is no multiple that the reasons tell."] : []),
            ...guard(
              `schema.has("multipleOf") && ${decimal ? "decimal != null && decimal" : "exact"}.remainder(new BigDecimal(schema.get("multipleOf").stringValue())).signum() != 0`,
              broken("multipleOf"),
            ),
          ]
        : []),
      ...numericKeyword("enum", 'schema.get("enum").values().stream().noneMatch(member -> new BigDecimal(member.stringValue()).compareTo(exact) == 0)'),
      ...numericKeyword("const", 'new BigDecimal(schema.get("const").stringValue()).compareTo(exact) != 0'),
      "        return null;",
      "    }",
    ]);
  }
  if (has("integer")) {
    const outside = { safe: "exact.abs().compareTo(SAFE) > 0", int64: "exact.bitLength() > 63" };
    const range = has("int64") && has("safe") ? `schema.has("int64") ? ${outside.int64} : ${outside.safe}` : has("int64") ? outside.int64 : outside.safe;
    blocks.push([
      "    /** Returns the first keyword of the integer {@code schema} that {@code value} breaks, or null. A number without a fraction is an integer. */",
      "    private static Violation integerViolation(JsonNode schema, JsonNode value) {",
      "        // The remainder of an infinity is NaN, which differs from 0 as a fraction does.",
      ...guard("!value.isNumber() || !value.isIntegralNumber() && value.doubleValue() % 1 != 0", broken("type")),
      "        BigInteger exact = value.isIntegralNumber() ? value.bigIntegerValue() : new BigDecimal(value.doubleValue()).toBigInteger();",
      ...guard(range, broken("type")),
      `        return numericViolation(schema, new BigDecimal(exact)${has("number.multipleOf") ? ", new BigDecimal(exact)" : ""});`,
      "    }",
    ]);
  }
  if (has("number")) {
    const decimal = has("number.multipleOf");
    blocks.push([
      "    /** Returns the first keyword of the number {@code schema} that {@code value} breaks, or null. An integer counts as its nearest double. */",
      "    private static Violation numberViolation(JsonNode schema, JsonNode value) {",
      ...guard("!value.isNumber() || !value.isIntegralNumber() && !Double.isFinite(value.doubleValue())", broken("type")),
      "        double number = value.isIntegralNumber() ? value.bigIntegerValue().doubleValue() : value.doubleValue();",
      ...guard(
        "Double.isInfinite(number)",
        `numericViolation(schema, number > 0 ? BEYOND : BEYOND.negate()${decimal ? ", null" : ""})`,
      ),
      `        return numericViolation(schema, new BigDecimal(number)${decimal ? ", new BigDecimal(Double.toString(number))" : ""});`,
      "    }",
    ]);
  }
  if (has("boolean")) {
    blocks.push([
      "    /** Returns the first keyword of the boolean {@code schema} that {@code value} breaks, or null. */",
      "    private static Violation booleanViolation(JsonNode schema, JsonNode value) {",
      ...guard("!value.isBoolean()", broken("type")),
      ...keyword("boolean", "const", 'value.booleanValue() != schema.get("const").booleanValue()'),
      "        return null;",
      "    }",
    ]);
  }
  if (has("array")) {
    blocks.push([
      "    /** Returns the first keyword of the array {@code schema} that {@code value} breaks, with the place under {@code value}, or null. */",
      "    private static Violation arrayViolation(JsonNode schema, JsonNode value) {",
      ...guard("!value.isArray()", broken("type")),
      ...keyword("array", "minItems", 'value.size() < schema.get("minItems").longValue()'),
      ...keyword("array", "maxItems", 'value.size() > schema.get("maxItems").longValue()'),
      "        for (JsonNode element : value.values()) {",
      '            Violation inner = violation(schema.get("items"), element);',
      "            if (inner != null) {",
      '                return new Violation(inner.keyword(), "[]" + inner.at());',
      "            }",
      "        }",
      ...keyword("array", "uniqueItems", `value.values().stream().map(${owner}::textKey).distinct().count() != value.size()`),
      "        return null;",
      "    }",
    ]);
  }
  if (has("object")) {
    blocks.push([
      "    /** Returns the first keyword of the object {@code schema} that {@code value} breaks, with the place under {@code value}, or null. */",
      "    private static Violation objectViolation(JsonNode schema, JsonNode value) {",
      ...guard("!value.isObject()", broken("type")),
      ...keyword("object", "minProperties", 'value.size() < schema.get("minProperties").longValue()'),
      ...keyword("object", "maxProperties", 'value.size() > schema.get("maxProperties").longValue()'),
      '        for (JsonNode property : schema.get("properties").values()) {',
      "            JsonNode inner = value.get(property.get(0).stringValue());",
      "            if (inner == null) {",
      ...(has("object.required") ? ["                if (property.get(2).booleanValue()) {", '                    return new Violation("required", property.get(1).stringValue());', "                }"] : []),
      "                continue;",
      "            }",
      "            Violation found = violation(property.get(3), inner);",
      "            if (found != null) {",
      "                return new Violation(found.keyword(), property.get(1).stringValue() + found.at());",
      "            }",
      "        }",
      ...(has("object.other") ? guard('schema.has("declared")', "otherViolation(schema, value)") : []),
      "        return null;",
      "    }",
    ]);
  }
  if (has("object.other")) {
    const patterns = has("object.patterns");
    const additional = has("object.additional");
    const closed = has("object.closed");
    const judges = patterns || additional;
    const empty = [
      ...(closed ? ["                if (schema.has(\"closed\")) {", '                    return new Violation("additionalProperties", "");', "                }"] : []),
      ...(additional ? ['                if (schema.has("additional") && !key.equals("__proto__")) {', '                    judging.add(schema.get("additional"));', "                }"] : []),
    ];
    blocks.push([
      "    /** Returns the first keyword that a property of {@code value} outside the properties of {@code schema} breaks, with its place, or null. */",
      "    private static Violation otherViolation(JsonNode schema, JsonNode value) {",
      ...(judges
        ? [
            "        for (String key : keys(value)) {",
            '            if (schema.get("declared").has(key)) {',
            "                continue;",
            "            }",
            "            // The key __proto__ matches no pattern and is no value of the other properties.",
            "            List<JsonNode> judging = new ArrayList<>();",
            ...(patterns
              ? [
                  '            if (!key.equals("__proto__")) {',
                  '                for (JsonNode entry : schema.path("patterns").values()) {',
                  "                    if (matches(entry.get(0).stringValue(), key)) {",
                  "                        judging.add(entry.get(1));",
                  "                    }",
                  "                }",
                  "            }",
                ]
              : []),
            ...(empty.length > 0 ? ["            if (judging.isEmpty()) {", ...empty, "            }"] : []),
            "            for (JsonNode judged : judging) {",
            "                Violation inner = violation(judged, value.get(key));",
            "                if (inner != null) {",
            "                    return new Violation(inner.keyword(), suffix(key) + inner.at());",
            "                }",
            "            }",
            "        }",
          ]
        : [
            "        for (Map.Entry<String, JsonNode> property : value.properties()) {",
            '            if (!schema.get("declared").has(property.getKey())) {',
            '                return new Violation("additionalProperties", "");',
            "            }",
            "        }",
          ]),
      "        return null;",
      "    }",
    ]);
  }
  if (has("anyOf") || has("oneOf")) {
    const lines = [
      "    /** Returns the keyword of the union {@code schema} that {@code value} breaks, or the break of the member that judges it, or null. */",
      "    private static Violation unionViolation(JsonNode schema, JsonNode value) {",
    ];
    if (has("anyOf.discriminator") || has("oneOf.discriminator")) {
      lines.push(
        '        if (schema.has("discriminator")) {',
        '            JsonNode text = value.isObject() ? value.get(schema.get("discriminator").get(0).stringValue()) : null;',
        '            JsonNode mapping = schema.get("discriminator").get(1);',
        "            if (text == null || !text.isString() || !mapping.has(text.stringValue())) {",
        '                return new Violation("discriminator", "");',
        "            }",
        '            return violation(schema.get("members").get(mapping.get(text.stringValue()).intValue()), value);',
        "        }",
      );
    }
    if (has("anyOf") && !has("oneOf")) {
      lines.push(...guard('schema.get("members").values().stream().anyMatch(member -> violation(member, value) == null)', "null"), `        return ${broken("anyOf")};`);
    } else {
      lines.push(
        "        int accepting = 0;",
        '        for (JsonNode member : schema.get("members").values()) {',
        "            if (violation(member, value) != null) {",
        "                continue;",
        "            }",
        ...(has("anyOf") ? ['            if (schema.get("type").stringValue().equals("anyOf")) {', "                return null;", "            }"] : []),
        "            // The second member that accepts settles a oneOf.",
        "            accepting += 1;",
        "            if (accepting == 2) {",
        "                break;",
        "            }",
        "        }",
        `        return accepting == 1 ? null : new Violation(${has("anyOf") ? 'schema.get("type").stringValue()' : '"oneOf"'}, "");`,
      );
    }
    lines.push("    }");
    blocks.push(lines);
  }
  return blocks;
}

/** The helpers that `violation` calls beside the ones of the records. */
function helperBlocks(needs: ReasonNeeds): string[][] {
  const has = (key: string): boolean => needs.has(key);
  const blocks: string[][] = [];
  if (has("string.pattern") || has("object.patterns")) {
    blocks.push([
      "    private static final Map<String, Pattern> PATTERNS = new ConcurrentHashMap<>();",
      "",
      "    /** Returns whether a part of {@code text} matches the regular expression {@code pattern}. */",
      "    private static boolean matches(String pattern, String text) {",
      "        return PATTERNS.computeIfAbsent(pattern, Pattern::compile).matcher(text).find();",
      "    }",
    ]);
  }
  if (has("safe")) blocks.push(["    private static final BigInteger SAFE = BigInteger.valueOf(9007199254740991L);"]);
  if (has("number")) blocks.push(["    /** An infinity: a number beyond every bound that a spec can write. */", "    private static final BigDecimal BEYOND = BigDecimal.ONE.scaleByPowerOfTen(1_000_000);"]);
  if (has("array.uniqueItems")) {
    blocks.push([
      "    private static final BigInteger TEXT_LIMIT = BigInteger.TEN.pow(21);",
      "",
      "    /**",
      "     * Returns a key that two elements share when their JSON texts are equal: 1 and 1.0 share one, and so do 0 and -0. A",
      "     * double without a fraction below 10^21 is written with the digits of its shortest decimal, as an integer is.",
      "     */",
      "    static String textKey(JsonNode value) {",
      "        if (value.isIntegralNumber()) {",
      '            return "d" + value.bigIntegerValue();',
      "        }",
      "        if (!value.isNumber()) {",
      "            return value.toString();",
      "        }",
      "        double number = value.doubleValue();",
      "        BigDecimal shortest = new BigDecimal(Double.toString(number));",
      "        if (number % 1 == 0 && shortest.abs().toBigInteger().compareTo(TEXT_LIMIT) < 0) {",
      '            return "d" + shortest.toBigInteger();',
      "        }",
      '        return "f" + number;',
      "    }",
    ]);
  }
  if (has("object.patterns") || has("object.additional")) {
    blocks.push([
      '    private static final Pattern INDEX_KEY = Pattern.compile("0|[1-9][0-9]{0,9}");',
      '    private static final Pattern FORBIDDEN = Pattern.compile("[.\\\\[\\\\]:]");',
      "",
      "    /** Returns the keys of {@code value} in the order of JavaScript: the array indices from the smallest, then the others as received. */",
      "    private static List<String> keys(JsonNode value) {",
      "        List<String> indices = new ArrayList<>();",
      "        List<String> others = new ArrayList<>();",
      "        for (Map.Entry<String, JsonNode> property : value.properties()) {",
      "            String key = property.getKey();",
      "            if (INDEX_KEY.matcher(key).matches() && Long.parseLong(key) < 4294967295L) {",
      "                indices.add(key);",
      "            } else {",
      "                others.add(key);",
      "            }",
      "        }",
      "        indices.sort(Comparator.comparingLong(Long::parseLong));",
      "        indices.addAll(others);",
      "        return indices;",
      "    }",
      "",
      '    /** Returns the part of a reason that names the property {@code key}: {@code .key}, or {@code ["key"]} for a key with ".", "[", "]" or ":". */',
      "    private static String suffix(String key) {",
      '        return FORBIDDEN.matcher(key).find() ? "[" + MAPPER.writeValueAsString(key) + "]" : "." + key;',
      "    }",
    ]);
  }
  return blocks;
}

/** The Java expression that tells whether the input holds the value `value` for the item `item`, which the state holds when present. */
function holdsValue(item: string, value: Json): string {
  const at = `state.get(${quote(item)})`;
  if (typeof value === "boolean") return `${at} != null && ${at}.isBoolean() && ${at}.booleanValue() == ${value}`;
  if (typeof value === "string") return `${at} != null && ${at}.isString() && ${at}.stringValue().equals(${quote(value)})`;
  return `sameNumber(${at}, new BigDecimal(${quote(exactDecimal(value as Num))}))`;
}

export interface ReasonCode {
  /** The members of the validator class that find the reasons, each a block of lines. */
  blocks: string[][];
  /** The classes that the blocks use. */
  imports: string[];
  needs: ReasonNeeds;
}

/**
 * The members of the validator class that list the reasons of an input in the order of `judgeInput`: the reasons of the
 * locations, of the items in the order of the spec, then of the broken rules. `owner` is the validator class.
 */
export function reasonCode(spec: Spec, owner: string): ReasonCode {
  const literals = new Literals(spec);
  const root = rootItem(spec);
  const levelled = spec.items.some((item) => refersToItself(item.schema));
  const items = spec.items.map((item, index) => {
    const schema = literals.schema(item.schema);
    const place = item === root ? "null" : quote(item.location);
    const key = item === root ? item.location : item.name;
    const end = index === spec.items.length - 1 ? ");" : ",";
    return `        new InputItem(${place}, ${quote(key)}, ${quote(item.name)}, ${item.required}, schema(${quote(schema)})${levelled ? `, ${refersToItself(item.schema)}` : ""})${end}`;
  });
  const needs = literals.needs;
  const definitions = [...literals.definitions];
  const locations = spec.locations.filter((location) => location !== root?.location);
  const numbers = spec.rules.some((rule) => rule.when.some(({ value, present }) => present === undefined && (typeof value === "number" || typeof value === "bigint")));
  const blocks: string[][] = [];
  if (definitions.length > 0) {
    blocks.push([
      "    /** The schema of each definition that an item reaches, by name. */",
      "    private static final Map<String, JsonNode> DEFINITIONS = Map.ofEntries(",
      ...definitions.map(([name, schema], index) => `        Map.entry(${quote(name)}, schema(${quote(schema)}))${index === definitions.length - 1 ? ");" : ","}`),
    ]);
  }
  if (items.length > 0) {
    blocks.push([
      `    /** An item: the location that holds it${root ? " (null for the item that holds the whole body)" : ""}, its key there, its name, whether it is required${levelled ? ", its schema and whether its levels are limited" : " and its schema"}. */`,
      `    private record InputItem(String location, String key, String name, boolean required, JsonNode schema${levelled ? ", boolean limited" : ""}) {}`,
      "",
      "    private static final List<InputItem> ITEMS = List.of(",
      ...items,
      "",
      "    private static JsonNode schema(String text) {",
      "        return MAPPER.readTree(text);",
      "    }",
    ]);
  }
  blocks.push(...helperBlocks(needs), ...(spec.items.length > 0 ? violationBlocks(needs, owner) : []));
  if (numbers) {
    blocks.push([
      "    /** Returns whether {@code value} is the number {@code number}: a boolean is no number. */",
      "    private static boolean sameNumber(JsonNode value, BigDecimal number) {",
      "        if (value == null || !value.isNumber()) {",
      "            return false;",
      "        }",
      "        return value.isIntegralNumber() ? new BigDecimal(value.bigIntegerValue()).compareTo(number) == 0 : value.doubleValue() == number.doubleValue();",
      "    }",
    ]);
  }
  const ruleLines = spec.rules.flatMap((rule) => {
    const when = rule.when.map(({ item, value, present }) => (present !== undefined ? `${present ? "" : "!"}state.containsKey(${quote(item)})` : holdsValue(item, value)));
    const then = [...rule.require.map((name) => `state.containsKey(${quote(name)})`), ...rule.forbid.map((name) => `!state.containsKey(${quote(name)})`)];
    return [`        if (${when.join(" && ")} && !(${then.join(" && ")})) {`, `            found.add(${quote(`rule:${rule.id}`)});`, "        }"];
  });
  blocks.push([
    "    /** Returns the reason of each location, item and rule of the spec that {@code data} breaks, in the order of the spec. */",
    "    private static List<String> reasonsOf(JsonNode data) {",
    "        if (!data.isObject()) {",
    '            return List.of("type:input");',
    "        }",
    "        List<String> found = new ArrayList<>();",
    ...(locations.length === 0
      ? []
      : [
          `        for (String location : List.of(${locations.map(quote).join(", ")})) {`,
          "            JsonNode value = data.get(location);",
          "            if (value == null || !value.isObject()) {",
          '                found.add("type:" + location);',
          "            }",
          "        }",
        ]),
    ...(spec.rules.length > 0 ? ["        Map<String, JsonNode> state = new HashMap<>();"] : []),
    ...(spec.items.length === 0
      ? []
      : [
          "        for (InputItem item : ITEMS) {",
          root ? "            JsonNode container = item.location() == null ? data : data.get(item.location());" : "            JsonNode container = data.get(item.location());",
          "            if (container == null || !container.isObject()) {",
          "                continue;",
          "            }",
          "            JsonNode value = container.get(item.key());",
          "            if (value == null) {",
          "                if (item.required()) {",
          '                    found.add("required:" + item.name());',
          "                }",
          "                continue;",
          "            }",
          ...(spec.rules.length > 0 ? ["            state.put(item.name(), value);"] : []),
          ...(levelled ? ["            if (item.limited() && deeperThanLimit(value)) {", '                found.add("depth:" + item.name());', "                continue;", "            }"] : []),
          "            Violation violation = violation(item.schema(), value);",
          "            if (violation != null) {",
          '                found.add(violation.keyword() + ":" + item.name() + violation.at());',
          "            }",
          "        }",
        ]),
    ...ruleLines,
    "        return found;",
    "    }",
  ]);
  const imports = ["java.util.ArrayList", "java.util.List"];
  const add = (condition: boolean, ...names: string[]): void => {
    if (condition) imports.push(...names);
  };
  add(definitions.length > 0 || spec.rules.length > 0, "java.util.Map");
  add(spec.rules.length > 0, "java.util.HashMap");
  add(needs.has("integer") || needs.has("number") || numbers || needs.has("array.uniqueItems"), "java.math.BigDecimal");
  add(needs.has("integer") || needs.has("array.uniqueItems"), "java.math.BigInteger");
  add(needs.has("string.pattern") || needs.has("object.patterns"), "java.util.Map", "java.util.concurrent.ConcurrentHashMap", "java.util.regex.Pattern");
  add(needs.has("object.patterns") || needs.has("object.additional"), "java.util.Comparator", "java.util.Map", "java.util.regex.Pattern");
  add(needs.has("object.closed"), "java.util.Map");
  return { blocks, imports, needs };
}
