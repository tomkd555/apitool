import { decOf } from "../core/decimal.js";
import { LEVEL_LIMIT, refersToItself } from "../core/depth.js";
import { translatePattern } from "../core/regex.js";
import { bodyForm, camelName, type Definition, definitionSchema, isInt64, type Item, type Json, type ObjectSchema, type Platform, type ResponseDef, rootItem, type Schema, snakeName, type Spec, targetParts, type UnionSchema } from "../core/schema.js";
import { outputRows, whenValue } from "../core/matrix.js";
import { type Gen, testPlan } from "../core/testplan.js";
import { CodeWriter, type Emitter, type GeneratedFile } from "./code.js";
import { entryFiles, entryTestFiles, requestBlocks, serviceFiles } from "./python-handler.js";
import { reasonCode } from "./python-reasons.js";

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

function identifier(text: string): string {
  return text.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function camel(text: string): string {
  return identifier(text)
    .split("_")
    .filter((part) => part !== "")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

export class Names {
  private readonly used = new Set<string>();

  take(wanted: string): string {
    let name = wanted;
    for (let n = 2; this.used.has(name); n += 1) name = `${wanted}_${n}`;
    this.used.add(name);
    return name;
  }
}

/** The Python expression of the model of the response `target`: `Accepted`, `Rejected`, or the entry of `RULE_RESPONSES` or `OTHER_RESPONSES`. */
export function modelExpression(target: string): string {
  const { kind, name } = targetParts(target);
  if (kind === "accepted") return "Accepted";
  if (kind === "rejected") return "Rejected";
  return `${kind === "rule" ? "RULE_RESPONSES" : "OTHER_RESPONSES"}[${quote(name)}]`;
}

/** The names that a validator module takes from `typing`, `pydantic` and the standard library, and the keywords that start with a capital: a definition cannot take them. */
const MODULE_NAMES = ["Annotated", "Any", "BaseModel", "ClassVar", "ConfigDict", "Field", "Fraction", "Literal", "Optional", "PlainValidator", "SerializerFunctionWrapHandler", "TypeAdapter", "TypeAliasType", "Union", "WrapValidator", "ValidationError", "AfterValidator", "BeforeValidator", "None", "True", "False"];

/** Whether a model field of `schema` takes null: a field of any type, a nullable schema, or a union with a member that takes it. */
function takesNull(schema: Schema, seen = new Set<Schema>()): boolean {
  if (schema.nullable || schema.type === "any") return true;
  if (schema.type !== "anyOf" && schema.type !== "oneOf") return false;
  if (seen.has(schema)) return false;
  seen.add(schema);
  return schema.discriminator === undefined && schema.members.some((member) => takesNull(member, seen));
}

/** The name of the constant that holds the `TypeAdapter` of a definition. */
const adapterName = (definition: string): string => `_${definition}_ADAPTER`;

/** Builds the model classes of one validator module, nested models first. */
class Models {
  readonly classes: string[][] = [];
  readonly uses = { annotated: false, levels: false, reentered: false, adapter: false, aliasType: false, union: false, members: false, oneOf: false, selected: false, string: false, integer: false, int64: false, number: false, multiple: false, date: false, dateTime: false, uuid: false, literal: false, optional: false, nullable: false, nullWritten: false, additional: false, collected: false, patterned: false, counted: false, negated: false, bare: false, member: false, unique: false };
  private readonly classNames = new Names();
  /** The name of the class or alias of each definition. */
  private readonly defined = new Map<string, string>();
  /** The definitions whose class or alias stands above the code written now. */
  private readonly above = new Set<string>();
  /** The schema of each definition. */
  private readonly roots = new Map<string, Schema>();
  /** The aliases that a place validates again through their `TypeAdapter`. */
  private readonly adapted = new Set<string>();

  constructor(definitions: Definition[] = []) {
    for (const definition of definitions) this.roots.set(definition.name, definitionSchema(definition));
    for (const name of ["Input", "Accepted", "Rejected", ...MODULE_NAMES]) this.classNames.take(name);
    for (const { name } of definitions) this.defined.set(name, this.classNames.take(name));
  }

  /** The class or alias of each definition, in the order of the definitions, each after the nested models it holds. */
  definitionBlocks(definitions: Definition[]): string[][] {
    const blocks: string[][] = [];
    for (const definition of definitions) {
      const root = definitionSchema(definition);
      const name = this.defined.get(definition.name) as string;
      const doc = `The definition \`\`${definition.name}\`\` of the spec.`;
      if (root.type === "object") {
        this.model([name], root.properties, root.required, { extra: closedConfig(root), doc, fixedName: name, additional: root.additionalProperties || undefined, keywords: root });
      } else {
        // The alias leaves null to the places that use it, as a model class does.
        const lines = this.typedLines(root, "", [name]);
        // A model validates with the config of `_Model`, so the adapter of an alias takes it too.
        const adapter = this.adapted.has(definition.name) ? [`${adapterName(definition.name)} = TypeAdapter(${name}, config=_Model.model_config)`] : [];
        // Pydantic resolves a name that an alias holds from its own body only through `TypeAliasType`.
        if (refersToItself(root)) {
          this.uses.aliasType = true;
          this.classes.push([`# ${doc}`, `${name} = TypeAliasType(`, `    ${quote(name)},`, ...lines.map((line, index) => `    ${line}${index === lines.length - 1 ? "," : ""}`), ")", ...adapter]);
        } else {
          this.classes.push([`# ${doc}`, `${name} = ${lines[0] as string}`, ...lines.slice(1), ...adapter]);
        }
      }
      blocks.push(...this.classes.splice(0));
      this.above.add(definition.name);
    }
    return blocks;
  }

  /**
   * The type of a place that refers to a definition. A name whose class or alias is written below is quoted, which Pydantic
   * resolves once the module is complete. Pydantic stops at 99 references on one way of a value, so a reference to a
   * definition that refers to itself, from a place that stands before the definition is complete, validates its value on its own.
   */
  private reference(definition: string, indent: string): string[] {
    const name = this.defined.get(definition) as string;
    if (this.above.has(definition)) return [name];
    if (!refersToItself(this.roots.get(definition) as Schema)) return [quote(name)];
    this.uses.reentered = true;
    let validate = `${name}.model_validate(value)`;
    if ((this.roots.get(definition) as Schema).type !== "object") {
      this.uses.adapter = true;
      this.adapted.add(definition);
      validate = `${adapterName(definition)}.validate_python(value)`;
    }
    return this.annotate([quote(name)], [`PlainValidator(lambda value: ${validate})`], indent);
  }

  /** `base` with the extra annotations `extras` after it. */
  private annotate(base: string[], extras: string[], indent: string): string[] {
    this.uses.annotated = true;
    const first = base[0] as string;
    const last = base[base.length - 1] as string;
    const inner = base.length === 1 ? [`${indent}    ${first},`] : [`${indent}    ${first}`, ...base.slice(1, -1), `${last},`];
    return ["Annotated[", ...inner, ...extras.map((extra) => `${indent}    ${extra},`), `${indent}]`];
  }

  /** The type lines of a mapping from a key to a value of `schema`, as a field of a model. */
  private mapLines(schema: Schema, path: string[]): string[] {
    const inner = this.typeLines(schema, "        ", path);
    if (inner.length === 1) return [`dict[str, ${inner[0] as string}]`];
    return ["dict[", "        str,", `        ${inner[0] as string}`, ...inner.slice(1), "    ]"];
  }

  /** The field of the input for the item `$root`, which holds the value of the body itself: its lines, with the type of the item. */
  rootField(item: Item, path: string[]): string[] {
    let lines = this.typeLines(item.schema, "    ", path);
    if (refersToItself(item.schema)) {
      this.uses.levels = true;
      lines = this.annotate(lines, ["BeforeValidator(_levels)"], "    ");
    }
    return [`    ${item.location}: ${lines[0] as string}`, ...lines.slice(1)];
  }

  /** Returns a module-level name that no model class uses. */
  reserve(wanted: string): string {
    return this.classNames.take(wanted);
  }

  /**
   * The type expression of `schema` as lines. The first line carries no
   * indent; the following lines are indented from `indent`.
   */
  typeLines(schema: Schema, indent: string, path: string[]): string[] {
    const lines = schema.definition === undefined ? this.typedLines(schema, indent, path) : this.reference(schema.definition, indent);
    // A model field that takes null without being nullable is listed among the nullable names of the model.
    if (takesNull(schema)) this.uses.nullable = true;
    if (!schema.nullable) return lines;
    this.uses.optional = true;
    this.uses.nullable = true;
    if (lines.length === 1) return [`Optional[${lines[0] as string}]`];
    return ["Optional[", `${indent}    ${lines[0] as string}`, ...lines.slice(1).map((line) => `    ${line}`), `${indent}]`];
  }

  /** Records that `lines` stand for a model class, which `_adapter` takes without the config of the models. */
  private noteBare(lines: string[]): void {
    if (/^[A-Za-z_]\w*$/.test(lines[0] as string) && !["Any", "bool", "float", "int", "str"].includes(lines[0] as string)) this.uses.bare = true;
  }

  private typedLines(schema: Schema, indent: string, path: string[]): string[] {
    const annotated = (base: string[], extras: string[]): string[] => (extras.length === 0 ? base : this.annotate(base, extras, indent));
    const field = (argument: string): string => `Field(${argument})`;
    switch (schema.type) {
      case "any": {
        if (schema.not === undefined) return ["Any"];
        this.uses.annotated = this.uses.negated = this.uses.members = true;
        const inner = this.typeLines(schema.not, `${indent}                `, [...path, "not"]);
        this.noteBare(inner);
        return ["Annotated[", `${indent}    Any,`, `${indent}    AfterValidator(`, `${indent}        partial(`, `${indent}            _outside,`, `${indent}            adapter=_adapter(`, `${indent}                ${inner[0] as string}`, ...inner.slice(1), `${indent}            ),`, `${indent}        ),`, `${indent}    ),`, `${indent}]`];
      }
      case "string": {
        if (schema.enum !== undefined || schema.const !== undefined) {
          this.uses.literal = true;
          return [`Literal[${(schema.enum ?? [schema.const as string]).map(quote).join(", ")}]`];
        }
        this.uses.string = true;
        const extras: string[] = ["BeforeValidator(_string)"];
        if (schema.minLength !== undefined) extras.push(field(`min_length=${schema.minLength}`));
        if (schema.maxLength !== undefined) extras.push(field(`max_length=${schema.maxLength}`));
        if (schema.pattern !== undefined) extras.push(field(`pattern=${quote(translatePattern(schema.pattern, "rust"))}`));
        if (schema.format === "date") {
          this.uses.date = true;
          extras.push("AfterValidator(_date)");
        }
        if (schema.format === "date-time") {
          this.uses.date = true;
          this.uses.dateTime = true;
          extras.push("AfterValidator(_date_time)");
        }
        if (schema.format === "uuid") {
          this.uses.uuid = true;
          extras.push("AfterValidator(_uuid)");
        }
        return annotated(["str"], extras);
      }
      case "integer":
      case "number": {
        const integer = schema.type === "integer";
        const check = !integer ? "_number" : isInt64(schema) ? "_int64" : "_integer";
        if (check === "_integer") this.uses.integer = true;
        else if (check === "_int64") this.uses.int64 = true;
        else this.uses.number = true;
        const extras: string[] = [`BeforeValidator(${check})`];
        if (schema.const !== undefined) {
          extras.push(field(`ge=${schema.const}, le=${schema.const}`));
          return annotated([integer ? "int" : "float"], extras);
        }
        if (schema.minimum !== undefined) extras.push(field(`ge=${schema.minimum}`));
        if (schema.exclusiveMinimum !== undefined) extras.push(field(`gt=${schema.exclusiveMinimum}`));
        if (schema.maximum !== undefined) extras.push(field(`le=${schema.maximum}`));
        if (schema.exclusiveMaximum !== undefined) extras.push(field(`lt=${schema.exclusiveMaximum}`));
        if (schema.multipleOf !== undefined) {
          if (integer) {
            extras.push(field(`multiple_of=${schema.multipleOf}`));
          } else {
            this.uses.multiple = true;
            const unit = decOf(schema.multipleOf);
            extras.push(`AfterValidator(partial(_multiple_of, unit=Fraction(${unit.m}, ${10n ** BigInt(unit.s)})))`);
          }
        }
        if (schema.enum !== undefined) {
          this.uses.member = true;
          extras.push(`AfterValidator(partial(_member, members=(${schema.enum.map(literal).join(", ")},)))`);
        }
        return annotated([integer ? "int" : "float"], extras);
      }
      case "boolean":
        if (schema.const === undefined) return ["bool"];
        // A `Literal` takes 1 for True, so the strict `bool` decides the type and `_member` the value.
        this.uses.member = true;
        return annotated(["bool"], [`AfterValidator(partial(_member, members=(${literal(schema.const)},)))`]);
      case "array": {
        const inner = this.typeLines(schema.items, `${indent}    `, [...path, "item"]);
        const first = inner[0] as string;
        const base: string[] =
          inner.length === 1
            ? [`list[${first}]`]
            : ["list[", `${indent}        ${first}`, ...inner.slice(1).map((line) => `    ${line}`), `${indent}    ]`];
        const extras: string[] = [];
        if (schema.minItems !== undefined) extras.push(field(`min_length=${schema.minItems}`));
        if (schema.maxItems !== undefined) extras.push(field(`max_length=${schema.maxItems}`));
        if (schema.uniqueItems) {
          this.uses.unique = true;
          extras.push("AfterValidator(_unique)");
        }
        if (extras.length === 0 && inner.length > 1) {
          // Without constraints the list is not wrapped, so its lines sit one level higher.
          return ["list[", `${indent}    ${first}`, ...inner.slice(1), `${indent}]`];
        }
        return annotated(base, extras);
      }
      case "object":
        return [this.model(path, schema.properties, schema.required, { extra: closedConfig(schema), additional: schema.additionalProperties || undefined, keywords: schema })];
      case "anyOf":
      case "oneOf":
        return this.union(schema, indent, path);
    }
  }

  /**
   * The type of a union: the union of the member types, annotated with the check that decides which member judges a value.
   * The members stand twice, as the type and as the argument of the check, so that each is written once and indented alike.
   */
  private union(schema: UnionSchema, indent: string, path: string[]): string[] {
    this.uses.annotated = true;
    this.uses.union = true;
    const inner = `${indent}        `;
    const members = schema.members.map((member, at) => this.typeLines(member, inner, [...path, `member${at + 1}`]));
    for (const lines of members) this.noteBare(lines);
    const listed = (open: string, close: string): string[] => [
      `${indent}    ${open}`,
      ...members.flatMap((lines) => [`${inner}${lines[0] as string}`, ...lines.slice(1)].map((line, at, all) => (at === all.length - 1 ? `${line},` : line))),
      `${indent}    ${close}`,
    ];
    const check = ((): string[] => {
      if (schema.discriminator !== undefined) {
        this.uses.members = this.uses.selected = true;
        const { propertyName, mapping } = schema.discriminator;
        return listed(`_selected(${quote(propertyName)}, {${mapping.map(({ key, member }) => `${quote(key)}: ${member}`).join(", ")}},`, "),");
      }
      if (schema.type === "oneOf") {
        this.uses.members = this.uses.oneOf = true;
        return listed("_alone(", "),");
      }
      return [`${indent}    Field(union_mode="left_to_right"),`];
    })();
    return ["Annotated[", ...listed("Union[", "],"), ...check, `${indent}]`];
  }

  model(
    path: string[],
    properties: Array<{ name: string; schema: Schema }>,
    required: string[],
    options: { extra?: string[]; doc?: string; fixedName?: string; additional?: Schema; keywords?: ObjectSchema; levelled?: string[] } = {},
  ): string {
    const { doc, fixedName, additional, keywords, levelled = [] } = options;
    let extra = options.extra ?? [];
    const patterns = keywords?.patternProperties ?? [];
    const [min, max] = [keywords?.minProperties, keywords?.maxProperties];
    const sizes = min === undefined && max === undefined ? undefined : `range(${min ?? 0}, ${max === undefined ? "2**53" : max + 1})`;
    // The keys outside `properties` form mappings, which a validator collects and the serializer writes back in place.
    const maps: Array<{ key: string; schema: Schema }> = [];
    if (additional !== undefined || patterns.length > 0 || sizes !== undefined) {
      const mapKey = (wanted: string): string => {
        let key = wanted;
        while (properties.some((property) => property.name === key) || maps.some((map) => map.key === key)) key += "_";
        return key;
      };
      const declared = `frozenset({${properties.map((property) => quote(property.name)).join(", ")}})`;
      // The count runs on the keys as received, before a model drops the keys it leaves out.
      let data = "data";
      if (sizes !== undefined) {
        this.uses.counted = true;
        data = `_count(data, ${sizes})`;
      }
      const lines: string[] = [];
      if (patterns.length > 0) {
        this.uses.patterned = true;
        this.uses.optional = true;
        for (const [at, { schema }] of patterns.entries()) maps.push({ key: mapKey(`pattern_${at + 1}`), schema });
        const pairs = patterns.map(({ pattern }, at) => `(${quote((maps[at] as { key: string }).key)}, TypeAdapter(Annotated[str, Field(pattern=${quote(translatePattern(pattern, "rust"))})]))`);
        this.uses.annotated = true;
        lines.push(`    PATTERNS: ClassVar[tuple[tuple[str, Any], ...]] = (${pairs.join(", ")},)`);
      }
      let other = "";
      if (additional !== undefined) {
        this.uses.additional = true;
        this.uses.optional = true;
        const key = mapKey("additional");
        maps.push({ key, schema: additional });
        lines.push(`    ADDITIONAL: ClassVar[Optional[str]] = ${quote(key)}`);
        other = quote(key);
      }
      if (patterns.length > 0) {
        const closed = keywords?.additionalProperties === false;
        lines.push("", '    @model_validator(mode="before")', "    @classmethod", "    def _patterned(cls, data: Any) -> Any:", `        return _distribute(${data}, ${declared}, cls.PATTERNS${other === "" ? "" : `, other=${other}`}${closed ? ", closed=True" : ""})`);
      } else if (additional !== undefined) {
        this.uses.collected = true;
        lines.push("", '    @model_validator(mode="before")', "    @classmethod", "    def _additional(cls, data: Any) -> Any:", `        return _collect(${data}, ${declared}, ${other})`);
      } else {
        lines.push('    @model_validator(mode="before")', "    @classmethod", "    def _counted(cls, data: Any) -> Any:", `        return ${data}`);
      }
      extra = [...extra, ...(extra.length > 0 ? [""] : []), ...lines];
      properties = [...properties, ...maps.map(({ key }) => ({ name: key, schema: MAP_MARK }))];
      required = [...required, ...maps.map(({ key }) => key)];
    }
    const fields: string[] = [];
    const nullable: string[] = [];
    const written: string[] = [];
    const names = new Names();
    for (const property of properties) {
      const name = fieldName(names, property.name);
      let lines = property.schema === MAP_MARK ? this.mapLines((maps.find((map) => map.key === property.name) as { schema: Schema }).schema, [...path, property.name]) : this.typeLines(property.schema, "    ", [...path, property.name]);
      if (levelled.includes(property.name)) {
        // The check of the levels runs first, so that no model walks a value of more levels.
        this.uses.levels = true;
        lines = this.annotate(lines, ["BeforeValidator(_levels)"], "    ");
      }
      const first = lines[0] as string;
      if (takesNull(property.schema)) {
        nullable.push(name);
        if (required.includes(property.name)) written.push(`${quote(name)}: ${quote(property.name)}`);
      }
      // A type `any` with `not` takes null itself, and `Optional` would skip the check of `not` for null.
      if (required.includes(property.name) || property.schema.nullable || (property.schema.type === "any" && property.schema.not !== undefined)) {
        // A nullable type is already `Optional`; without a default it stays required.
        const argument = required.includes(property.name) ? "" : "default=None, ";
        const last = lines[lines.length - 1] as string;
        const head = lines.length === 1 ? [] : [`    ${name}: ${first}`, ...lines.slice(1, -1)];
        const tail = lines.length === 1 ? `    ${name}: ${first}` : last;
        fields.push(...head, `${tail} = Field(${argument}alias=${quote(property.name)})`);
      } else {
        this.uses.optional = true;
        if (lines.length === 1) {
          fields.push(`    ${name}: Optional[${first}] = Field(default=None, alias=${quote(property.name)})`);
        } else {
          fields.push(
            `    ${name}: Optional[`,
            `        ${first}`,
            ...lines.slice(1).map((line) => `    ${line}`),
            `    ] = Field(default=None, alias=${quote(property.name)})`,
          );
        }
      }
    }
    const className = fixedName ?? this.classNames.take(path.map(camel).join("") || "Model");
    const body: string[] = [`class ${className}(_Model):`];
    if (doc !== undefined) body.push(`    """${doc}"""`, ...(fields.length + extra.length > 0 ? [""] : []));
    if (nullable.length > 0) body.push(`    NULLABLE: ClassVar[frozenset[str]] = frozenset({${nullable.map(quote).join(", ")}})`);
    if (written.length > 0) {
      this.uses.nullWritten = true;
      body.push(`    NULL_WRITTEN: ClassVar[dict[str, str]] = {${written.join(", ")}}`);
    }
    if (nullable.length > 0) body.push("");
    body.push(...fields);
    if (extra.length > 0) body.push(...(fields.length > 0 ? [""] : []), ...extra);
    if (fields.length === 0 && extra.length === 0 && doc === undefined) body.push("    pass");
    this.classes.push(body);
    return className;
  }
}

/** Stands for the field that holds the collected mapping in the property list of a model. */
const MAP_MARK: Schema = { type: "object", properties: [], required: [] };

/** The lines that make a model refuse an undeclared key, for a schema that leaves such keys out. */
function closedConfig(schema: Schema): string[] {
  return schema.type === "object" && schema.additionalProperties === false && schema.patternProperties === undefined ? ['    model_config = ConfigDict(extra="forbid")'] : [];
}

/** A class name stem: an id gives none when it starts with a digit or holds no letter or digit. */
function typeName(stem: string): string {
  return /^[A-Za-z]/.test(stem) ? stem : `Rule${stem}`;
}

function fieldName(names: Names, property: string): string {
  return names.take(`f_${identifier(property).toLowerCase() || "x"}`);
}

/** The attribute path `model.<location>.<field>` of each item directly under a location, keyed by item name. */
function itemFields(spec: Spec): Map<string, string> {
  const fields = new Map<string, string>();
  for (const location of spec.locations) {
    const names = new Names();
    for (const item of spec.items) {
      if (item.location === location) fields.set(item.name, `model.${location}.${fieldName(names, item.name)}`);
    }
  }
  return fields;
}

function ruleLines(spec: Spec): string[] {
  if (spec.rules.length === 0) return [];
  const fields = itemFields(spec);
  const lines: string[] = ['def _check_rules(model: "Input") -> None:', '    """Refuse an input that breaks a rule between items."""'];
  for (const rule of spec.rules) {
    const when = rule.when.map(({ item, value, present }) => {
      const field = fields.get(item) as string;
      if (present !== undefined) return `${field} ${present ? "is not" : "is"} None`;
      return typeof value === "boolean" ? `${field} is ${literal(value)}` : `${field} == ${literal(value)}`;
    });
    const then = [...rule.require.map((name) => `${fields.get(name)} is not None`), ...rule.forbid.map((name) => `${fields.get(name)} is None`)];
    lines.push(`    if ${when.join(" and ")} and not (${then.join(" and ")}):`);
    lines.push(`        raise ValueError(${quote(`rule:${rule.id}`)})`);
  }
  return lines;
}

const HELPERS = {
  string: [
    "def _string(value: Any) -> Any:",
    '    """Refuse a string with a surrogate outside a pair: Pydantic takes one in a field without constraints."""',
    "    if isinstance(value, str) and any(0xD800 <= ord(char) <= 0xDFFF for char in value):",
    '        raise ValueError("the string holds a lone surrogate")',
    "    return value",
  ],
  integer: [
    "def _integer(value: Any) -> Any:",
    '    """Turn a number without a fraction into an integer, and refuse booleans and integers out of range."""',
    "    if isinstance(value, bool):",
    '        raise ValueError("a boolean is not an integer")',
    "    if isinstance(value, float) and value.is_integer():",
    "        value = int(value)",
    "    if isinstance(value, int) and abs(value) > 9007199254740991:",
    '        raise ValueError("the integer is out of range")',
    "    return value",
  ],
  int64: [
    "def _int64(value: Any) -> Any:",
    '    """Turn a number without a fraction into an integer, and refuse booleans and integers out of the range of 64 bits."""',
    "    if isinstance(value, bool):",
    '        raise ValueError("a boolean is not an integer")',
    "    if isinstance(value, float) and value.is_integer():",
    "        value = int(value)",
    "    if isinstance(value, int) and not -9223372036854775808 <= value <= 9223372036854775807:",
    '        raise ValueError("the integer is out of range")',
    "    return value",
  ],
  number: [
    "def _number(value: Any) -> Any:",
    '    """Turn an integer into a float, and refuse booleans and values that are not finite."""',
    "    if isinstance(value, bool):",
    '        raise ValueError("a boolean is not a number")',
    "    if isinstance(value, int):",
    "        try:",
    "            value = float(value)",
    "        except OverflowError:",
    '            raise ValueError("the number is out of range") from None',
    "    if isinstance(value, float) and not math.isfinite(value):",
    '        raise ValueError("the number is not finite")',
    "    return value",
  ],
  multiple: [
    "def _multiple_of(value: float, unit: Fraction) -> float:",
    '    """Check that ``value``, written as its shortest decimal, is a multiple of ``unit``."""',
    "    if Fraction(repr(value)) % unit != 0:",
    '        raise ValueError("not a multiple")',
    "    return value",
  ],
  member: [
    "def _member(value: float, members: tuple[float, ...]) -> float:",
    '    """Check that ``value`` equals one of ``members``."""',
    "    if value not in members:",
    '        raise ValueError("not a member")',
    "    return value",
  ],
  unique: [
    "def _unique(values: list[Any]) -> list[Any]:",
    '    """Check that no two elements of ``values`` are equal."""',
    "    if len(set(values)) != len(values):",
    '        raise ValueError("two elements are equal")',
    "    return values",
  ],
  date: [
    '_DATE = re.compile("([0-9]{4})-([0-9]{2})-([0-9]{2})")',
    "",
    "",
    "def _is_date(text: str) -> bool:",
    '    """Return whether ``text`` is a calendar date written as YYYY-MM-DD."""',
    "    match = _DATE.fullmatch(text)",
    "    if match is None:",
    "        return False",
    "    year, month, day = int(match[1]), int(match[2]), int(match[3])",
    "    if month == 2:",
    "        days = 29 if year % 4 == 0 and (year % 100 != 0 or year % 400 == 0) else 28",
    "    else:",
    "        days = 30 if month in (4, 6, 9, 11) else 31",
    "    return 1 <= month <= 12 and 1 <= day <= days",
    "",
    "",
    "def _date(text: str) -> str:",
    "    if not _is_date(text):",
    '        raise ValueError("not a date")',
    "    return text",
  ],
  dateTime: [
    "_DATE_TIME = re.compile(",
    '    "([0-9]{4}-[0-9]{2}-[0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\\\\.[0-9]{1,9})?(?:Z|[+-]([0-9]{2}):([0-9]{2}))"',
    ")",
    "",
    "",
    "def _is_date_time(text: str) -> bool:",
    '    """Return whether ``text`` is a date and time with an offset, written as YYYY-MM-DDThh:mm:ss."""',
    "    match = _DATE_TIME.fullmatch(text)",
    "    if match is None or not _is_date(match[1]):",
    "        return False",
    "    hour, minute, second = int(match[2]), int(match[3]), int(match[4])",
    '    offset_hour, offset_minute = int(match[5] or "0"), int(match[6] or "0")',
    "    return hour <= 23 and minute <= 59 and second <= 59 and offset_hour <= 23 and offset_minute <= 59",
    "",
    "",
    "def _date_time(text: str) -> str:",
    "    if not _is_date_time(text):",
    '        raise ValueError("not a date-time")',
    "    return text",
  ],
  uuid: [
    '_UUID = re.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")',
    "",
    "",
    "def _is_uuid(text: str) -> bool:",
    '    """Return whether ``text`` is five groups of 8, 4, 4, 4 and 12 hexadecimal digits joined by hyphens."""',
    "    return _UUID.fullmatch(text) is not None",
    "",
    "",
    "def _uuid(text: str) -> str:",
    "    if not _is_uuid(text):",
    '        raise ValueError("not a uuid")',
    "    return text",
  ],
  collect: [
    "def _collect(data: Any, declared: frozenset[str], key: str) -> Any:",
    '    """Move the keys of ``data`` outside ``declared`` into one mapping under ``key``, without the key ``__proto__``."""',
    "    if not isinstance(data, dict):",
    "        return data",
    "    known = {name: value for name, value in data.items() if name in declared}",
    '    return {**known, key: {name: value for name, value in data.items() if name not in declared and name != "__proto__"}}',
  ],
  count: [
    "def _count(data: Any, sizes: range) -> Any:",
    '    """Refuse a mapping with a count of keys outside ``sizes``: the keys that a model leaves out count too."""',
    "    if isinstance(data, dict) and len(data) not in sizes:",
    '        raise ValueError("the count of properties is out of range")',
    "    return data",
  ],
  matches: [
    "def _pattern(pattern: str) -> TypeAdapter[str]:",
    '    """Return the adapter that accepts a string that ``pattern`` matches anywhere in it."""',
    "    return TypeAdapter(Annotated[str, Field(pattern=pattern)])",
    "",
    "",
    "def _matches(pattern: TypeAdapter[str], name: str) -> bool:",
    '    """Return whether ``pattern`` matches ``name`` anywhere in it."""',
    "    try:",
    "        pattern.validate_python(name)",
    "    except ValidationError:",
    "        return False",
    "    return True",
  ],
  distribute: [
    "def _distribute(data: Any, declared: frozenset[str], patterns: tuple[tuple[str, TypeAdapter[str]], ...], other: Optional[str] = None, closed: bool = False) -> Any:",
    '    """Move the keys of ``data`` outside ``declared`` into the mapping of each pattern that matches the key, else into ``other``; refuse them when ``closed``."""',
    "    if not isinstance(data, dict):",
    "        return data",
    "    result = {name: value for name, value in data.items() if name in declared}",
    "    for key, _ in patterns:",
    "        result[key] = {}",
    "    if other is not None:",
    "        result[other] = {}",
    "    for name, value in data.items():",
    "        if name in declared:",
    "            continue",
    '        # The key ``__proto__`` matches no pattern and is no value of ``other``.',
    '        matched = [] if name == "__proto__" else [key for key, pattern in patterns if _matches(pattern, name)]',
    "        for key in matched:",
    "            result[key][name] = value",
    "        if matched:",
    "            continue",
    "        if closed:",
    '            raise ValueError("the property is not declared")',
    '        if other is not None and name != "__proto__":',
    "            result[other][name] = value",
    "    return result",
  ],
  members: (bare: boolean) => [
    "def _adapter(member: Any) -> Any:",
    '    """Return the adapter that validates a value as ``member`` does, with the strict types of the models."""',
    ...(bare
      ? ["    bare = isinstance(member, type) and issubclass(member, BaseModel)", "    return TypeAdapter(member, config=None if bare else _Model.model_config)"]
      : ["    return TypeAdapter(member, config=_Model.model_config)"]),
  ],
  accepted: [
    "def _accepted(member: Any, value: Any) -> list[Any]:",
    '    """Return the value as ``member`` validates it, in a list, or an empty list when ``member`` refuses ``value``."""',
    "    try:",
    "        return [member.validate_python(value)]",
    "    except ValidationError:",
    "        return []",
  ],
  oneOf: [
    "def _one_of(members: list[Any], value: Any) -> Any:",
    '    """Return the value as the one member that accepts ``value`` validates it."""',
    "    # The search for a second member ends at the first one that accepts.",
    "    accepting = (found for member in members for found in [_accepted(member, value)] if found)",
    "    first = next(accepting, None)",
    "    if first is None or next(accepting, None) is not None:",
    '        raise ValueError("not exactly one member accepts the value")',
    "    return first[0]",
    "",
    "",
    "def _alone(*types: Any) -> WrapValidator:",
    '    """Return the validator of a ``oneOf`` over the member ``types``."""',
    "    members = [_adapter(member) for member in types]",
    "    return WrapValidator(lambda value, handler: _one_of(members, value))",
  ],
  negated: [
    "def _outside(value: Any, adapter: Any) -> Any:",
    '    """Refuse ``value`` when ``adapter`` accepts it, which a ``not`` over its type does not allow."""',
    "    if _accepted(adapter, value):",
    '        raise ValueError("the value meets the schema under not")',
    "    return value",
  ],
  selected: [
    "def _select(name: str, members: dict[str, Any], value: Any) -> Any:",
    '    """Return the value as the member that the text of the property ``name`` selects validates it."""',
    "    key = value.get(name) if isinstance(value, dict) else None",
    "    if not isinstance(key, str) or key not in members:",
    '        raise ValueError("no member is selected")',
    "    return members[key].validate_python(value)",
    "",
    "",
    "def _selected(name: str, places: dict[str, int], *types: Any) -> WrapValidator:",
    '    """Return the validator of a ``oneOf`` with a discriminator: ``places`` holds the place of the member of each key in ``types``."""',
    "    adapters = [_adapter(member) for member in types]",
    "    members = {key: adapters[place] for key, place in places.items()}",
    "    return WrapValidator(lambda value, handler: _select(name, members, value))",
  ],
  levels: [
    "def _deep(value: Any) -> bool:",
    '    """Return whether ``value`` holds more than 100 levels of arrays and objects."""',
    "    row = [value]",
    `    for _ in range(${LEVEL_LIMIT + 1}):`,
    "        holders = [entry for entry in row if isinstance(entry, (list, dict))]",
    "        if not holders:",
    "            return False",
    "        row = [inner for holder in holders for inner in (holder.values() if isinstance(holder, dict) else holder)]",
    "    return True",
    "",
    "",
    "def _levels(value: Any) -> Any:",
    '    """Refuse a value that holds more than 100 levels of arrays and objects."""',
    "    if _deep(value):",
    '        raise ValueError("the value holds more than 100 levels")',
    "    return value",
  ],
  model: (nullable: boolean, nullWritten: boolean, additional: boolean, patterned: boolean): string[] => [
    `def _refuse_null(model: ${nullable ? '"_Model"' : "BaseModel"}) -> None:`,
    nullable
      ? '    """Refuse a key given with null where the schema leaves null out: a missing key and null are different inputs."""'
      : '    """Refuse a key given with null: a missing key and null are different inputs."""',
    "    for name in model.model_fields_set:",
    nullable ? "        if getattr(model, name) is None and name not in model.NULLABLE:" : "        if getattr(model, name) is None:",
    '            raise ValueError("null is not a value")',
    "",
    "",
    "class _Model(BaseModel):",
    nullable
      ? '    """Base of the generated models: strict types, unknown keys ignored, null refused outside ``NULLABLE``."""'
      : '    """Base of the generated models: strict types, unknown keys ignored, null refused."""',
    "",
    ...(nullable ? ["    NULLABLE: ClassVar[frozenset[str]] = frozenset()"] : []),
    ...(nullWritten ? ["    NULL_WRITTEN: ClassVar[dict[str, str]] = {}"] : []),
    ...(additional ? ["    ADDITIONAL: ClassVar[Optional[str]] = None"] : []),
    ...(patterned ? ["    PATTERNS: ClassVar[tuple[tuple[str, Any], ...]] = ()"] : []),
    ...(nullable || additional || patterned ? [""] : []),
    '    model_config = ConfigDict(strict=True, extra="ignore")',
    "",
    '    @model_validator(mode="after")',
    '    def _null_refused(self) -> "_Model":',
    "        _refuse_null(self)",
    "        return self",
    ...(nullWritten || additional || patterned
      ? [
          "",
          '    @model_serializer(mode="wrap")',
          "    def _written(self, handler: SerializerFunctionWrapHandler) -> Any:",
          '        """Write the model as the spec states its keys."""',
          "        data = handler(self)",
          ...(nullWritten
            ? [
                "        # A writer that leaves null out keeps a required key whose value is null.",
                "        for name, key in self.NULL_WRITTEN.items():",
                "            if getattr(self, name) is None:",
                "                data[key] = None",
              ]
            : []),
          ...(additional ? ["        if self.ADDITIONAL is not None:", "            data.update(data.pop(self.ADDITIONAL))"] : []),
          ...(patterned ? ["        for key, _ in self.PATTERNS:", "            data.update(data.pop(key))"] : []),
          "        return data",
        ]
      : []),
  ],
};

/** The first line of a generated file. A file of a platform run names the platform. */
export function header(spec: Spec, platform?: Platform): string {
  return `# Generated by apitool from the spec of ${spec.endpoint}${platform === undefined ? "" : ` for ${platform}`}. Do not edit.`;
}

type Group = "std" | "third" | "local";

/** The import lines of a module: the standard library, the third-party packages and the modules of the endpoint, in groups. */
export class Imports {
  private readonly plain = new Map<Group, Set<string>>();
  private readonly named = new Map<Group, Map<string, Set<string>>>();

  /** `import <text>`, such as `json` or `azure.functions as func`. */
  module(group: Group, text: string): this {
    const set = this.plain.get(group) ?? new Set<string>();
    this.plain.set(group, set.add(text));
    return this;
  }

  /** `from <module> import <names>`. */
  from(group: Group, module: string, ...names: string[]): this {
    const modules = this.named.get(group) ?? new Map<string, Set<string>>();
    const set = modules.get(module) ?? new Set<string>();
    for (const name of names) set.add(name);
    modules.set(module, set);
    this.named.set(group, modules);
    return this;
  }

  /** The names that the module takes by these lines. */
  names(): string[] {
    const plain = [...this.plain.values()].flatMap((set) => [...set].map((text) => text.split(" ").at(-1)?.split(".")[0] as string));
    const named = [...this.named.values()].flatMap((modules) => [...modules.values()].flatMap((set) => [...set]));
    return [...plain, ...named];
  }

  lines(): string[] {
    const groups = (["std", "third", "local"] as const).map((group) => [
      ...[...(this.plain.get(group) ?? [])].sort().map((text) => `import ${text}`),
      ...[...(this.named.get(group) ?? new Map<string, Set<string>>())]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([module, names]) => `from ${module} import ${[...names].sort().join(", ")}`),
    ]);
    return groups.filter((lines) => lines.length > 0).flatMap((lines, index) => (index === 0 ? lines : ["", ...lines]));
  }
}

/** The stem of the reply class of each response: `accepted`, `rejected`, the others, then the rules with a response. */
function replyStems(spec: Spec, names: Map<string, string>): Array<{ target: string; stem: string }> {
  const stem = (target: string): string => (names.get(target) as string).replace(/Response(_\d+)?$/, "");
  return [
    { target: "accepted", stem: "Accepted" },
    { target: "rejected", stem: "Rejected" },
    ...spec.output.others.map((other) => ({ target: other.name, stem: stem(other.name) })),
    ...spec.rules.flatMap((rule) => (rule.response ? [{ target: `rule:${rule.id}`, stem: stem(`rule:${rule.id}`) }] : [])),
  ];
}

/** The result of `responseModelNames` of each spec, so that the handler module and the test module of a spec share one run of `validatorFile`. */
const modelNames = new WeakMap<Spec, Map<string, string>>();

/**
 * The model class name of each rule response (`rule:<id>`) and each other response (its name), reserved in the validator
 * module, also where the response has no body and so no class; and under `reply:<target>` the reply class of each response.
 */
export function responseModelNames(spec: Spec): Map<string, string> {
  let names = modelNames.get(spec);
  if (names === undefined) {
    names = new Map<string, string>();
    validatorFile(spec, names);
    modelNames.set(spec, names);
  }
  return names;
}

function validatorFile(spec: Spec, reserved = new Map<string, string>(), platform?: Platform): GeneratedFile {
  const models = new Models(spec.definitions);
  const definitionClasses = models.definitionBlocks(spec.definitions ?? []);

  const locationFields: string[] = [];
  const root = rootItem(spec);
  for (const location of spec.locations) {
    if (root?.location === location) {
      locationFields.push(...models.rootField(root, ["Input", location]));
      continue;
    }
    const items = spec.items.filter((item) => item.location === location);
    const name = models.model(
      ["Input", location],
      items.map((item) => ({ name: item.name, schema: item.schema })),
      items.filter((item) => item.required).map((item) => item.name),
      { levelled: items.filter((item) => refersToItself(item.schema)).map((item) => item.name) },
    );
    locationFields.push(`    ${location}: ${name}`);
  }
  const inputClass: string[] = ["class Input(_Model):", '    """The input of the endpoint: each location with its items."""'];
  if (root !== undefined && takesNull(root.schema)) inputClass.push("", `    NULLABLE: ClassVar[frozenset[str]] = frozenset({${quote(root.location)}})`);
  if (locationFields.length > 0) inputClass.push("", ...locationFields);
  const rules = ruleLines(spec);
  if (rules.length > 0) {
    inputClass.push("", '    @model_validator(mode="after")', '    def _rules(self) -> "Input":', "        _check_rules(self)", "        return self");
  }

  const aliases: string[][] = [];
  const output = (name: string, doc: string, def: ResponseDef): void => {
    const { schema } = def;
    if (schema === undefined) return;
    if (bodyForm(def) === "binary") {
      aliases.push([`# ${doc}`, `${name} = bytes`]);
      return;
    }
    if (schema.type === "object" && schema.definition === undefined) {
      models.model([name], schema.properties, schema.required, { extra: closedConfig(schema), doc, fixedName: name, additional: schema.additionalProperties || undefined, keywords: schema });
      return;
    }
    const lines = models.typeLines(schema, "", [name]);
    aliases.push([`# ${doc}`, `${name} = ${lines[0] as string}`, ...lines.slice(1)]);
  };
  const inputClasses = models.classes.splice(0);
  output("Accepted", `The response body of status ${spec.output.accepted.status} for an accepted input.`, spec.output.accepted);
  output("Rejected", `The response body of status ${spec.output.rejected.status} for a rejected input.`, spec.output.rejected);
  const responses: Array<[string, string]> = [];
  for (const rule of spec.rules) {
    if (!rule.response) continue;
    const name = models.reserve(`${typeName(camel(rule.id))}Response`);
    output(name, `The response body of status ${rule.response.status} for a violation of a rule.`, rule.response);
    reserved.set(`rule:${rule.id}`, name);
    if (rule.response.schema) responses.push([rule.id, name]);
  }
  const others: Array<[string, string]> = [];
  for (const other of spec.output.others) {
    const name = models.reserve(`${camelName(other.name)}Response`);
    output(name, `The response body of status ${other.status} for the response ${other.name}.`, other);
    reserved.set(other.name, name);
    if (other.schema) others.push([other.name, name]);
  }
  const outputClasses = models.classes.splice(0);

  // The names of the reply classes of a platform module, which come after every model so that no model name changes.
  for (const { target, stem } of replyStems(spec, reserved)) reserved.set(`reply:${target}`, models.reserve(`${stem}Reply`));

  const reasons = reasonCode(spec);
  const needs = reasons.needs;
  const uses = models.uses;
  // The reasons call the boolean checks of the formats and the levels, which a model may leave out.
  if (needs.has("format.date") || needs.has("format.date-time")) uses.date = true;
  if (needs.has("format.date-time")) uses.dateTime = true;
  if (needs.has("format.uuid")) uses.uuid = true;
  const matches = uses.patterned || needs.has("string.pattern") || needs.has("object.patterns");
  const imports = new Imports();
  if (uses.number || needs.has("number") || needs.has("integer.multipleOf") || needs.has("number.multipleOf")) imports.module("std", "math");
  if (uses.date || uses.uuid || needs.has("object.other")) imports.module("std", "re");
  if (needs.has("object.other")) imports.module("std", "json");
  if (uses.multiple || needs.has("integer.multipleOf") || needs.has("number.multipleOf")) imports.from("std", "fractions", "Fraction");
  if (uses.multiple || uses.member || uses.negated) imports.from("std", "functools", "partial");
  imports.from("std", "typing", "Any");
  if (uses.optional || spec.items.length > 0) imports.from("std", "typing", "Optional");
  if (uses.annotated || matches) imports.from("std", "typing", "Annotated");
  if (uses.nullable || uses.additional || uses.patterned) imports.from("std", "typing", "ClassVar");
  if (uses.literal) imports.from("std", "typing", "Literal");
  if (uses.union || needs.has("integer") || needs.has("number") || spec.rules.some((rule) => rule.when.some(({ value }) => typeof value === "number" || typeof value === "bigint"))) imports.from("std", "typing", "Union");
  imports.from("third", "pydantic", "BaseModel", "ConfigDict", "Field", "ValidationError", "model_validator");
  if (uses.date || uses.uuid || uses.multiple || uses.member || uses.unique || uses.negated) imports.from("third", "pydantic", "AfterValidator");
  if (uses.string || uses.integer || uses.int64 || uses.number || uses.levels) imports.from("third", "pydantic", "BeforeValidator");
  if (uses.reentered) imports.from("third", "pydantic", "PlainValidator");
  if (uses.nullWritten || uses.additional || uses.patterned) imports.from("third", "pydantic", "SerializerFunctionWrapHandler", "model_serializer");
  if (uses.adapter || uses.members || matches) imports.from("third", "pydantic", "TypeAdapter");
  if (uses.oneOf || uses.selected) imports.from("third", "pydantic", "WrapValidator");
  imports.from("third", "pydantic_core", "PydanticCustomError");
  if (uses.aliasType) imports.from("third", "typing_extensions", "TypeAliasType");
  const request = platform === undefined ? [] : requestBlocks(spec, platform, imports);

  const w = new CodeWriter();
  w.line(header(spec, platform));
  w.line(`"""The validator of the input of ${spec.endpoint} and the data types of its output."""`);
  w.line();
  w.block(imports.lines());
  const helper = (lines: string[], name?: keyof typeof uses): void => {
    if (name !== undefined && !uses[name]) return;
    w.line().line();
    w.block(lines);
  };
  helper(HELPERS.string, "string");
  helper(HELPERS.integer, "integer");
  helper(HELPERS.int64, "int64");
  helper(HELPERS.number, "number");
  helper(HELPERS.multiple, "multiple");
  helper(HELPERS.member, "member");
  helper(HELPERS.unique, "unique");
  helper(HELPERS.date, "date");
  helper(HELPERS.dateTime, "dateTime");
  helper(HELPERS.uuid, "uuid");
  helper(HELPERS.count, "counted");
  helper(HELPERS.collect, "collected");
  if (matches) helper(HELPERS.matches);
  helper(HELPERS.distribute, "patterned");
  helper(HELPERS.levels, "levels");
  if (uses.members) helper(HELPERS.members(uses.bare));
  if (uses.oneOf || uses.negated) helper(HELPERS.accepted);
  helper(HELPERS.negated, "negated");
  helper(HELPERS.oneOf, "oneOf");
  helper(HELPERS.selected, "selected");
  helper(HELPERS.model(uses.nullable, uses.nullWritten, uses.additional, uses.patterned));
  for (const lines of [...definitionClasses, ...inputClasses, ...(rules.length > 0 ? [rules] : []), inputClass, ...outputClasses]) {
    w.line().line();
    w.block(lines);
  }
  for (const lines of aliases) {
    w.line();
    w.block(lines);
  }
  if (responses.length > 0) {
    w.line();
    w.line("# The response body models of rules that answer a violation with their own response, keyed by rule id.");
    w.line(`RULE_RESPONSES = {${responses.map(([id, name]) => `${quote(id)}: ${name}`).join(", ")}}`);
  }
  if (others.length > 0) {
    w.line();
    w.line("# The response body models of the other responses of the spec, keyed by response name.");
    w.line(`OTHER_RESPONSES = {${others.map(([name, model]) => `${quote(name)}: ${model}`).join(", ")}}`);
  }
  for (const lines of reasons.blocks) {
    w.line().line();
    w.block(lines);
  }
  w.line().line();
  w.block([
    "def check(data: dict[str, Any]) -> Input:",
    '    """Return the input ``data`` as ``Input``.',
    "",
    "    Raise ``ValidationError`` when the spec rejects ``data``: it holds one line error for each reason, which ``reasons``",
    "    returns.",
    '    """',
    "    found = _reasons(data)",
    "    if found:",
    '        lines = [{"type": PydanticCustomError("reason", "{reason}", {"reason": reason}), "input": data} for reason in found]',
    '        raise ValidationError.from_exception_data("Input", lines)',
    "    return Input.model_validate(data)",
    "",
    "",
    "def reasons(error: ValidationError) -> list[str]:",
    '    """Return the reasons that ``error`` of ``check`` holds, in order, such as ``minimum:age`` or ``rule:<id>``."""',
    '    return [line["ctx"]["reason"] for line in error.errors()]',
  ]);
  for (const lines of request) {
    w.line().line();
    w.block(lines);
  }
  return w.file(platform === undefined ? `${snakeName(spec.endpoint)}_validator.py` : `${spec.endpoint}/validator.py`);
}

function keywordArgs(entries: Array<[string, unknown]>): string {
  return entries
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(", ");
}

/** The Hypothesis strategy of `gen`. Lines after the first are indented from `indent`. */
function strategy(gen: Gen, indent: string): string {
  switch (gen.g) {
    case "int": {
      const k = `st.integers(${gen.min}, ${gen.max})`;
      if (gen.plus) {
        return `st.tuples(${k}, st.integers(${gen.plus[0]}, ${gen.plus[1]})).map(lambda pair: pair[0] * ${gen.times} + pair[1])`;
      }
      return gen.times === 1 ? k : `${k}.map(lambda k: k * ${gen.times})`;
    }
    case "double":
      return `st.floats(${keywordArgs([
        ["min_value", gen.min],
        ["max_value", gen.max],
        ["allow_nan", "False"],
        ["allow_infinity", "False"],
      ])})`;
    case "decimal": {
      const multiplier = gen.odd ? "(2 * k + 1)" : "k";
      return `st.integers(${gen.min}, ${gen.max}).map(lambda k: float(f"{${multiplier} * ${gen.mantissa}}e-${gen.scale}"))`;
    }
    case "string":
      return `st.text(${keywordArgs([
        ["min_size", gen.minLength],
        ["max_size", gen.maxLength],
      ])})`;
    case "notIn":
      return `st.text().filter(lambda text: text not in ${literal(gen.members)})`;
    case "const":
      return `st.just(${literal(gen.value)})`;
    case "oneOf":
      return `st.sampled_from(${literal(gen.values)})`;
    case "date":
      return "DATES";
    case "dateTime":
      return "DATE_TIMES";
    case "uuid":
      return "UUIDS";
    case "bool":
      return "st.booleans()";
    case "array": {
      const rest = `st.lists(${strategy(gen.item, indent)}, ${keywordArgs([
        ["min_size", gen.minLength],
        ["max_size", gen.maxLength],
        ["unique", gen.unique ? "True" : undefined],
      ])})`;
      if (!gen.head) return rest;
      return `st.tuples(${strategy(gen.head, indent)}, ${rest}).map(lambda pair: [pair[0], *pair[1]])`;
    }
    case "object": {
      const part = (required: boolean): string[] =>
        gen.fields.filter((field) => field.required === required).map((field) => `${indent}        ${quote(field.name)}: ${strategy(field.gen, `${indent}        `)},`);
      const required = part(true);
      const optional = part(false);
      const first = required.length === 0 ? [`${indent}    {},`] : [`${indent}    {`, ...required, `${indent}    },`];
      const second = optional.length === 0 ? [] : [`${indent}    optional={`, ...optional, `${indent}    },`];
      return ["st.fixed_dictionaries(", ...first, ...second, `${indent})`].join("\n");
    }
  }
}

function usesGen(gen: Gen | null, kind: Gen["g"]): boolean {
  if (gen === null) return false;
  if (gen.g === kind) return true;
  if (gen.g === "array") return usesGen(gen.item, kind) || usesGen(gen.head ?? null, kind);
  if (gen.g === "object") return gen.fields.some((field) => usesGen(field.gen, kind));
  return false;
}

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

const STRATEGY_HELPERS = {
  dates: [
    "DATES = st.builds(",
    '    lambda year, month, day: f"{year:04d}-{month:02d}-{day:02d}", st.integers(0, 9999), st.integers(1, 12), st.integers(1, 28)',
    ")",
  ],
  dateTimes: [
    "OFFSETS = st.one_of(",
    '    st.just("Z"),',
    '    st.builds(lambda sign, hour, minute: f"{sign}{hour:02d}:{minute:02d}", st.sampled_from("+-"), st.integers(0, 23), st.integers(0, 59)),',
    ")",
    'FRACTIONS = st.one_of(st.just(""), st.text("0123456789", min_size=1, max_size=9).map(lambda digits: f".{digits}"))',
    "DATE_TIMES = st.builds(",
    '    lambda date, hour, minute, second, fraction, offset: f"{date}T{hour:02d}:{minute:02d}:{second:02d}{fraction}{offset}",',
    "    DATES,",
    "    st.integers(0, 23),",
    "    st.integers(0, 59),",
    "    st.integers(0, 59),",
    "    FRACTIONS,",
    "    OFFSETS,",
    ")",
  ],
  uuids: [
    "",
    "def _hex(length: int) -> st.SearchStrategy[str]:",
    '    return st.text("0123456789abcdefABCDEF", min_size=length, max_size=length)',
    "",
    "",
    'UUIDS = st.tuples(_hex(8), _hex(4), _hex(4), _hex(4), _hex(12)).map("-".join)',
  ],
};

function testFile(spec: Spec, platform?: Platform): GeneratedFile {
  const plan = testPlan(spec);
  const w = new CodeWriter();
  const module = platform === undefined ? `${snakeName(spec.endpoint)}_validator` : "validator";
  const hasRules = spec.rules.length > 0;
  const locationOf = (name: string): string => spec.items.find((item) => item.name === name)?.location as string;
  const testNames = new Names();
  const root = rootItem(spec);
  const hasIntegers = plan.items.some(({ gen }) => usesGen(gen, "int"));

  w.line(header(spec, platform));
  w.line();
  const validator = validatorFile(spec).content;
  // A validator with a nullable schema reads the nullable names of the model.
  const nullValue = 'SimpleNamespace(model_fields_set={"key"}, key=None, NULLABLE=frozenset())';
  const checks = CHECK_CASES.filter(({ helper }) => validator.includes(`
def ${helper}(`)).map((entry) =>
    entry.helper === "_refuse_null" && validator.includes("model.NULLABLE") ? { ...entry, value: nullValue } : entry,
  );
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
  const outputs = outputRows(spec);
  const outputTypes = new Map<string, string>();
  for (const { target } of outputs) outputTypes.set(target, modelExpression(target));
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

  if (hasRules) {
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
  if (outputs.length > 0) {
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
  if (checks.length > 0) {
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
  return w.file(platform === undefined ? `test_${module}.py` : `${spec.endpoint}/test_validator.py`);
}

export const pythonEmitter: Emitter = {
  stubs: (spec, platform) => (platform === undefined ? [validatorFile(spec)] : [validatorFile(spec, undefined, platform), ...entryFiles(spec, platform)]),
  starter: serviceFiles,
  tests: (spec, patterns, platform, requests) =>
    platform === undefined
      ? [testFile(spec), { path: `${spec.endpoint}.patterns.json`, content: patterns }]
      : [testFile(spec, platform), { path: `${spec.endpoint}/${spec.endpoint}.patterns.json`, content: patterns }, ...entryTestFiles(spec, platform, requests as string)],
  validatorPath: (spec, platform) => (platform === undefined ? `${snakeName(spec.endpoint)}_validator.py` : `${spec.endpoint}/validator.py`),
};
