import { quote, ReasonNeeds } from "./java-reasons.js";

/** `if (<condition>) { return <value>; }` at the indent of a method body. */
const guard = (condition: string, value: string): string[] => [`        if (${condition}) {`, `            return ${value};`, "        }"];

const broken = (keyword: string): string => `new Violation(${quote(keyword)}, "")`;

/** The methods of `violation` and the methods it calls, cut down to the types and keywords that `needs` holds. */
export function violationBlocks(needs: ReasonNeeds, owner: string): string[][] {
  const has = (key: string): boolean => needs.has(key);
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
  if (has("any")) blocks.push(anyBlock(needs));
  if (has("string")) blocks.push(...stringBlocks(needs));
  const numeric = has("integer") || has("number");
  if (numeric) blocks.push(numericBlock(needs));
  if (has("integer")) blocks.push(integerBlock(needs));
  if (has("number")) blocks.push(numberBlock(needs));
  if (has("boolean")) blocks.push(booleanBlock(needs));
  if (has("array")) blocks.push(arrayBlock(needs, owner));
  if (has("object")) blocks.push(objectBlock(needs));
  if (has("object.other")) blocks.push(otherBlock(needs));
  if (has("anyOf") || has("oneOf")) blocks.push(unionBlock(needs));
  return blocks;
}

function keywordGuard(needs: ReasonNeeds, type: string, key: string, condition: string): string[] {
  return needs.has(`${type}.${key}`) ? guard(`schema.has(${quote(key)}) && ${condition}`, broken(key)) : [];
}

function anyBlock(needs: ReasonNeeds): string[] {
  const has = (key: string): boolean => needs.has(key);
  return [
    "    /** Returns the keyword {@code not} when {@code value} meets the schema under it, else null. */",
    "    private static Violation anyViolation(JsonNode schema, JsonNode value) {",
    ...(has("any.not") ? guard('schema.has("not") && violation(schema.get("not"), value) == null', broken("not")) : []),
    "        return null;",
    "    }",
  ];
}

function stringBlocks(needs: ReasonNeeds): string[][] {
  const has = (key: string): boolean => needs.has(key);
  const blocks: string[][] = [];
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
    ...keywordGuard(needs, "string", "minLength", 'text.codePointCount(0, text.length()) < schema.get("minLength").longValue()'),
    ...keywordGuard(needs, "string", "maxLength", 'text.codePointCount(0, text.length()) > schema.get("maxLength").longValue()'),
    ...keywordGuard(needs, "string", "enum", '!schema.get("enum").values().contains(value)'),
    ...keywordGuard(needs, "string", "pattern", '!matches(schema.get("pattern").stringValue(), text)'),
    ...(has("string.format") ? guard(`schema.has("format") && ${formatted}`, broken("format")) : []),
    ...keywordGuard(needs, "string", "const", '!schema.get("const").stringValue().equals(text)'),
    "        return null;",
    "    }",
  ]);
  return blocks;
}

function numericBlock(needs: ReasonNeeds): string[] {
  const has = (key: string): boolean => needs.has(key);
  const any = (key: string): boolean => has(`integer.${key}`) || has(`number.${key}`);
  const numericKeyword = (key: string, condition: string): string[] => (any(key) ? guard(`schema.has(${quote(key)}) && ${condition}`, broken(key)) : []);
  const bound = (key: string): string => `exact.compareTo(new BigDecimal(schema.get(${quote(key)}).stringValue()))`;
  // The decimal of a number differs from its exact value where a number schema has multipleOf.
  const decimal = has("number.multipleOf");
  return [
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
  ];
}

function integerBlock(needs: ReasonNeeds): string[] {
  const has = (key: string): boolean => needs.has(key);
  const outside = { safe: "exact.abs().compareTo(SAFE) > 0", int64: "exact.bitLength() > 63" };
  const range = has("int64") && has("safe") ? `schema.has("int64") ? ${outside.int64} : ${outside.safe}` : has("int64") ? outside.int64 : outside.safe;
  return [
    "    /** Returns the first keyword of the integer {@code schema} that {@code value} breaks, or null. A number without a fraction is an integer. */",
    "    private static Violation integerViolation(JsonNode schema, JsonNode value) {",
    "        // The remainder of an infinity is NaN, which differs from 0 as a fraction does.",
    ...guard("!value.isNumber() || !value.isIntegralNumber() && value.doubleValue() % 1 != 0", broken("type")),
    "        BigInteger exact = value.isIntegralNumber() ? value.bigIntegerValue() : new BigDecimal(value.doubleValue()).toBigInteger();",
    ...guard(range, broken("type")),
    `        return numericViolation(schema, new BigDecimal(exact)${has("number.multipleOf") ? ", new BigDecimal(exact)" : ""});`,
    "    }",
  ];
}

function numberBlock(needs: ReasonNeeds): string[] {
  const has = (key: string): boolean => needs.has(key);
  const decimal = has("number.multipleOf");
  return [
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
  ];
}

function booleanBlock(needs: ReasonNeeds): string[] {
  return [
    "    /** Returns the first keyword of the boolean {@code schema} that {@code value} breaks, or null. */",
    "    private static Violation booleanViolation(JsonNode schema, JsonNode value) {",
    ...guard("!value.isBoolean()", broken("type")),
    ...keywordGuard(needs, "boolean", "const", 'value.booleanValue() != schema.get("const").booleanValue()'),
    "        return null;",
    "    }",
  ];
}

function arrayBlock(needs: ReasonNeeds, owner: string): string[] {
  return [
    "    /** Returns the first keyword of the array {@code schema} that {@code value} breaks, with the place under {@code value}, or null. */",
    "    private static Violation arrayViolation(JsonNode schema, JsonNode value) {",
    ...guard("!value.isArray()", broken("type")),
    ...keywordGuard(needs, "array", "minItems", 'value.size() < schema.get("minItems").longValue()'),
    ...keywordGuard(needs, "array", "maxItems", 'value.size() > schema.get("maxItems").longValue()'),
    "        for (JsonNode element : value.values()) {",
    '            Violation inner = violation(schema.get("items"), element);',
    "            if (inner != null) {",
    '                return new Violation(inner.keyword(), "[]" + inner.at());',
    "            }",
    "        }",
    ...keywordGuard(needs, "array", "uniqueItems", `value.values().stream().map(${owner}::textKey).distinct().count() != value.size()`),
    "        return null;",
    "    }",
  ];
}

function objectBlock(needs: ReasonNeeds): string[] {
  const has = (key: string): boolean => needs.has(key);
  return [
    "    /** Returns the first keyword of the object {@code schema} that {@code value} breaks, with the place under {@code value}, or null. */",
    "    private static Violation objectViolation(JsonNode schema, JsonNode value) {",
    ...guard("!value.isObject()", broken("type")),
    ...keywordGuard(needs, "object", "minProperties", 'value.size() < schema.get("minProperties").longValue()'),
    ...keywordGuard(needs, "object", "maxProperties", 'value.size() > schema.get("maxProperties").longValue()'),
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
  ];
}

function otherBlock(needs: ReasonNeeds): string[] {
  const has = (key: string): boolean => needs.has(key);
  const patterns = has("object.patterns");
  const additional = has("object.additional");
  const closed = has("object.closed");
  const judges = patterns || additional;
  const empty = [
    ...(closed ? ["                if (schema.has(\"closed\")) {", '                    return new Violation("additionalProperties", "");', "                }"] : []),
    ...(additional ? ['                if (schema.has("additional") && !key.equals("__proto__")) {', '                    judging.add(schema.get("additional"));', "                }"] : []),
  ];
  return [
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
  ];
}

function unionBlock(needs: ReasonNeeds): string[] {
  const has = (key: string): boolean => needs.has(key);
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
  return lines;
}

/** The helpers that `violation` calls beside the ones of the records. */
export function helperBlocks(needs: ReasonNeeds): string[][] {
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
