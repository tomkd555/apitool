import { decOf } from "../core/decimal.js";
import { refersToItself } from "../core/depth.js";
import { translatePattern } from "../core/regex.js";
import { type Definition, definitionSchema, isInt64, type Item, type ObjectSchema, type Schema, type UnionSchema } from "../core/schema.js";
import { camel, identifier, literal, Names, quote } from "./python.js";

/** The names that a validator module takes from `typing`, `pydantic` and the standard library, and the keywords that start with a capital: a definition cannot take them. */
const MODULE_NAMES = ["Annotated", "Any", "BaseModel", "ClassVar", "ConfigDict", "Field", "Fraction", "Literal", "Optional", "PlainValidator", "SerializerFunctionWrapHandler", "TypeAdapter", "TypeAliasType", "Union", "WrapValidator", "ValidationError", "AfterValidator", "BeforeValidator", "None", "True", "False"];

/** Whether a model field of `schema` takes null: a field of any type, a nullable schema, or a union with a member that takes it. */
export function takesNull(schema: Schema, seen = new Set<Schema>()): boolean {
  if (schema.nullable || schema.type === "any") return true;
  if (schema.type !== "anyOf" && schema.type !== "oneOf") return false;
  if (seen.has(schema)) return false;
  seen.add(schema);
  return schema.discriminator === undefined && schema.members.some((member) => takesNull(member, seen));
}

/** The name of the constant that holds the `TypeAdapter` of a definition. */
const adapterName = (definition: string): string => `_${definition}_ADAPTER`;

/** Builds the model classes of one validator module, nested models first. */
export class Models {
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
export function closedConfig(schema: Schema): string[] {
  return schema.type === "object" && schema.additionalProperties === false && schema.patternProperties === undefined ? ['    model_config = ConfigDict(extra="forbid")'] : [];
}

export function fieldName(names: Names, property: string): string {
  return names.take(`f_${identifier(property).toLowerCase() || "x"}`);
}
