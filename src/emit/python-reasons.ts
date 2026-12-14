import { decOf } from "../core/decimal.js";
import { refersToItself } from "../core/depth.js";
import { translatePattern } from "../core/regex.js";
import { definitionSchema, isInt64, type Json, NAME_FORBIDDEN, rootItem, type Schema, type Spec } from "../core/schema.js";
import { helperLines, violationLines } from "./python-violations.js";

/** A Python string literal. JSON escapes are also Python escapes. */
export const quote = (text: string): string => JSON.stringify(text);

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
