import { decOf } from "../core/decimal.js";
import { refersToItself } from "../core/depth.js";
import { translatePattern } from "../core/regex.js";
import { definitionSchema, isInt64, type Json, NAME_FORBIDDEN, type Num, rootItem, type Schema, type Spec } from "../core/schema.js";
import { helperBlocks, violationBlocks } from "./java-violations.js";

/** A JSON string, which the Java code reads from the text of a schema. */
const text = (value: string): string => JSON.stringify(value);

/** A Java string literal in ASCII. */
export function quote(value: string): string {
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
  blocks.push(reasonsOfBlock(spec, locations, levelled));
  return { blocks, imports: reasonImports(spec, needs, definitions.length > 0, numbers), needs };
}

function reasonsOfBlock(spec: Spec, locations: string[], levelled: boolean): string[] {
  const root = rootItem(spec);
  const ruleLines = spec.rules.flatMap((rule) => {
    const when = rule.when.map(({ item, value, present }) => (present !== undefined ? `${present ? "" : "!"}state.containsKey(${quote(item)})` : holdsValue(item, value)));
    const then = [...rule.require.map((name) => `state.containsKey(${quote(name)})`), ...rule.forbid.map((name) => `!state.containsKey(${quote(name)})`)];
    return [`        if (${when.join(" && ")} && !(${then.join(" && ")})) {`, `            found.add(${quote(`rule:${rule.id}`)});`, "        }"];
  });
  return [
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
  ];
}

function reasonImports(spec: Spec, needs: ReasonNeeds, hasDefinitions: boolean, numbers: boolean): string[] {
  const imports = ["java.util.ArrayList", "java.util.List"];
  const add = (condition: boolean, ...names: string[]): void => {
    if (condition) imports.push(...names);
  };
  add(hasDefinitions || spec.rules.length > 0, "java.util.Map");
  add(spec.rules.length > 0, "java.util.HashMap");
  add(needs.has("integer") || needs.has("number") || numbers || needs.has("array.uniqueItems"), "java.math.BigDecimal");
  add(needs.has("integer") || needs.has("array.uniqueItems"), "java.math.BigInteger");
  add(needs.has("string.pattern") || needs.has("object.patterns"), "java.util.Map", "java.util.concurrent.ConcurrentHashMap", "java.util.regex.Pattern");
  add(needs.has("object.patterns") || needs.has("object.additional"), "java.util.Comparator", "java.util.Map", "java.util.regex.Pattern");
  add(needs.has("object.closed"), "java.util.Map");
  return imports;
}
