import { decOf } from "../core/decimal.js";
import { translatePattern } from "../core/regex.js";
import { type Json, type Rule, type Schema, snakeName, type Spec } from "../core/schema.js";
import { type Gen, testPlan } from "../core/testplan.js";
import { CodeWriter, type Emitter, type GeneratedFile, KIND_OUTPUT } from "./code.js";

interface Line {
  text: string;
  kind: string;
}

/** A Python string literal. JSON escapes are also Python escapes. */
const quote = (text: string): string => JSON.stringify(text);

function literal(value: Json): string {
  if (value === null) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "number") return String(value);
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

class Names {
  private readonly used = new Set<string>();

  take(wanted: string): string {
    let name = wanted;
    for (let n = 2; this.used.has(name); n += 1) name = `${wanted}_${n}`;
    this.used.add(name);
    return name;
  }
}

/** Builds the model classes of one validator module, nested models first. */
class Models {
  readonly classes: Line[][] = [];
  readonly uses = { annotated: false, string: false, integer: false, number: false, multiple: false, date: false, dateTime: false, uuid: false, literal: false, optional: false };
  private readonly classNames = new Names();

  constructor() {
    for (const name of ["Input", "Accepted", "Rejected"]) this.classNames.take(name);
  }

  /** Returns a module-level name that no model class uses. */
  reserve(wanted: string): string {
    return this.classNames.take(wanted);
  }

  /**
   * The type expression of `schema` as lines. The first line carries no
   * indent; the following lines are indented from `indent`.
   */
  typeLines(schema: Schema, indent: string, path: string[], kind: (keyword: string) => string): Line[] {
    const annotated = (base: Line[], extras: Line[]): Line[] => {
      if (extras.length === 0) return base;
      this.uses.annotated = true;
      const first = base[0] as Line;
      const last = base[base.length - 1] as Line;
      const inner = base.length === 1 ? [{ text: `${indent}    ${first.text},`, kind: first.kind }] : [{ text: `${indent}    ${first.text}`, kind: first.kind }, ...base.slice(1, -1), { text: `${last.text},`, kind: last.kind }];
      return [{ text: "Annotated[", kind: kind("type") }, ...inner, ...extras.map((extra) => ({ text: `${indent}    ${extra.text},`, kind: extra.kind })), { text: `${indent}]`, kind: kind("type") }];
    };
    const field = (argument: string, keyword: string): Line => ({ text: `Field(${argument})`, kind: kind(keyword) });
    switch (schema.type) {
      case "string": {
        if (schema.enum !== undefined) {
          this.uses.literal = true;
          return [{ text: `Literal[${schema.enum.map(quote).join(", ")}]`, kind: kind("enum") }];
        }
        this.uses.string = true;
        const extras: Line[] = [{ text: "BeforeValidator(_string)", kind: kind("type") }];
        if (schema.minLength !== undefined) extras.push(field(`min_length=${schema.minLength}`, "minLength"));
        if (schema.maxLength !== undefined) extras.push(field(`max_length=${schema.maxLength}`, "maxLength"));
        if (schema.pattern !== undefined) extras.push(field(`pattern=${quote(translatePattern(schema.pattern, "rust"))}`, "pattern"));
        if (schema.format === "date") {
          this.uses.date = true;
          extras.push({ text: "AfterValidator(_date)", kind: kind("format") });
        }
        if (schema.format === "date-time") {
          this.uses.date = true;
          this.uses.dateTime = true;
          extras.push({ text: "AfterValidator(_date_time)", kind: kind("format") });
        }
        if (schema.format === "uuid") {
          this.uses.uuid = true;
          extras.push({ text: "AfterValidator(_uuid)", kind: kind("format") });
        }
        return annotated([{ text: "str", kind: kind("type") }], extras);
      }
      case "integer":
      case "number": {
        const integer = schema.type === "integer";
        if (integer) this.uses.integer = true;
        else this.uses.number = true;
        const extras: Line[] = [{ text: `BeforeValidator(${integer ? "_integer" : "_number"})`, kind: kind("type") }];
        if (schema.minimum !== undefined) extras.push(field(`ge=${schema.minimum}`, "minimum"));
        if (schema.exclusiveMinimum !== undefined) extras.push(field(`gt=${schema.exclusiveMinimum}`, "exclusiveMinimum"));
        if (schema.maximum !== undefined) extras.push(field(`le=${schema.maximum}`, "maximum"));
        if (schema.exclusiveMaximum !== undefined) extras.push(field(`lt=${schema.exclusiveMaximum}`, "exclusiveMaximum"));
        if (schema.multipleOf !== undefined) {
          if (integer) {
            extras.push(field(`multiple_of=${schema.multipleOf}`, "multipleOf"));
          } else {
            this.uses.multiple = true;
            const unit = decOf(schema.multipleOf);
            extras.push({ text: `AfterValidator(partial(_multiple_of, mantissa=${unit.m}, scale=${unit.s}))`, kind: kind("multipleOf") });
          }
        }
        return annotated([{ text: integer ? "int" : "float", kind: kind("type") }], extras);
      }
      case "boolean":
        return [{ text: "bool", kind: kind("type") }];
      case "array": {
        const inner = this.typeLines(schema.items, `${indent}    `, [...path, "item"], kind);
        const first = inner[0] as Line;
        const base: Line[] =
          inner.length === 1
            ? [{ text: `list[${first.text}]`, kind: kind("type") }]
            : [{ text: "list[", kind: kind("type") }, { text: `${indent}        ${first.text}`, kind: first.kind }, ...inner.slice(1).map((line) => ({ text: `    ${line.text}`, kind: line.kind })), { text: `${indent}    ]`, kind: kind("type") }];
        const extras: Line[] = [];
        if (schema.minItems !== undefined) extras.push(field(`min_length=${schema.minItems}`, "minItems"));
        if (schema.maxItems !== undefined) extras.push(field(`max_length=${schema.maxItems}`, "maxItems"));
        if (extras.length === 0 && inner.length > 1) {
          // Without constraints the list is not wrapped, so its lines sit one level higher.
          return [{ text: "list[", kind: kind("type") }, { text: `${indent}    ${first.text}`, kind: first.kind }, ...inner.slice(1), { text: `${indent}]`, kind: kind("type") }];
        }
        return annotated(base, extras);
      }
      case "object":
        return [{ text: this.model(path, schema.properties, schema.required, kind), kind: kind("type") }];
    }
  }

  model(
    path: string[],
    properties: Array<{ name: string; schema: Schema }>,
    required: string[],
    kind: (keyword: string) => string,
    extra: Line[] = [],
    doc?: string,
    fixedName?: string,
  ): string {
    const fields: Line[] = [];
    const names = new Names();
    for (const property of properties) {
      const name = fieldName(names, property.name);
      const lines = this.typeLines(property.schema, "    ", [...path, property.name], kind);
      const first = lines[0] as Line;
      if (required.includes(property.name)) {
        const last = lines[lines.length - 1] as Line;
        const head = lines.length === 1 ? [] : [{ text: `    ${name}: ${first.text}`, kind: first.kind }, ...lines.slice(1, -1)];
        const tail = lines.length === 1 ? `    ${name}: ${first.text}` : last.text;
        fields.push(...head, { text: `${tail} = Field(alias=${quote(property.name)})`, kind: kind("required") });
      } else {
        this.uses.optional = true;
        if (lines.length === 1) {
          fields.push({ text: `    ${name}: Optional[${first.text}] = Field(default=None, alias=${quote(property.name)})`, kind: kind("required") });
        } else {
          fields.push(
            { text: `    ${name}: Optional[`, kind: kind("required") },
            { text: `        ${first.text}`, kind: first.kind },
            ...lines.slice(1).map((line) => ({ text: `    ${line.text}`, kind: line.kind })),
            { text: `    ] = Field(default=None, alias=${quote(property.name)})`, kind: kind("required") },
          );
        }
      }
    }
    const className = fixedName ?? this.classNames.take(path.map(camel).join("") || "Model");
    const body: Line[] = [{ text: `class ${className}(_Model):`, kind: kind("type") }];
    if (doc !== undefined) body.push({ text: `    """${doc}"""`, kind: kind("type") }, ...(fields.length + extra.length > 0 ? [{ text: "", kind: kind("type") }] : []));
    body.push(...fields);
    if (extra.length > 0) body.push(...(fields.length > 0 ? [{ text: "", kind: kind("type") }] : []), ...extra);
    if (fields.length === 0 && extra.length === 0 && doc === undefined) body.push({ text: "    pass", kind: kind("type") });
    this.classes.push(body);
    return className;
  }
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

function ruleLines(spec: Spec): Line[] {
  if (spec.rules.length === 0) return [];
  const fields = itemFields(spec);
  const lines: Line[] = [
    { text: 'def _check_rules(model: "Input") -> None:', kind: "rule" },
    { text: '    """Refuse an input that breaks a rule between items."""', kind: "rule" },
  ];
  for (const rule of spec.rules) {
    const when = rule.when.map(({ item, value }) => {
      const field = fields.get(item) as string;
      return typeof value === "boolean" ? `${field} is ${literal(value)}` : `${field} == ${literal(value)}`;
    });
    const then = [...rule.require.map((name) => `${fields.get(name)} is not None`), ...rule.forbid.map((name) => `${fields.get(name)} is None`)];
    lines.push({ text: `    if ${when.join(" and ")} and not (${then.join(" and ")}):`, kind: "rule" });
    lines.push({ text: `        raise ValueError(${quote(`rule:${rule.id}`)})`, kind: "rule" });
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
    "def _multiple_of(value: float, mantissa: int, scale: int) -> float:",
    '    """Check that ``value``, written as its shortest decimal, is a multiple of mantissa / 10**scale."""',
    "    if Fraction(repr(value)) % Fraction(mantissa, 10**scale) != 0:",
    '        raise ValueError("not a multiple")',
    "    return value",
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
    "def _date_time(text: str) -> str:",
    '    """Check that ``text`` is a date and time with an offset, written as YYYY-MM-DDThh:mm:ss."""',
    "    match = _DATE_TIME.fullmatch(text)",
    "    if match is None or not _is_date(match[1]):",
    '        raise ValueError("not a date-time")',
    "    hour, minute, second = int(match[2]), int(match[3]), int(match[4])",
    '    offset_hour, offset_minute = int(match[5] or "0"), int(match[6] or "0")',
    "    if hour > 23 or minute > 59 or second > 59 or offset_hour > 23 or offset_minute > 59:",
    '        raise ValueError("not a date-time")',
    "    return text",
  ],
  uuid: [
    '_UUID = re.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")',
    "",
    "",
    "def _uuid(text: str) -> str:",
    '    """Check that ``text`` is five groups of 8, 4, 4, 4 and 12 hexadecimal digits joined by hyphens."""',
    "    if _UUID.fullmatch(text) is None:",
    '        raise ValueError("not a uuid")',
    "    return text",
  ],
  model: [
    "def _refuse_null(model: BaseModel) -> None:",
    '    """Refuse a key given with null: a missing key and null are different inputs."""',
    "    for name in model.model_fields_set:",
    "        if getattr(model, name) is None:",
    '            raise ValueError("null is not a value")',
    "",
    "",
    "class _Model(BaseModel):",
    '    """Base of the generated models: strict types, unknown keys ignored, null refused."""',
    "",
    '    model_config = ConfigDict(strict=True, extra="ignore")',
    "",
    '    @model_validator(mode="after")',
    '    def _null_refused(self) -> "_Model":',
    "        _refuse_null(self)",
    "        return self",
  ],
};

function header(spec: Spec): string {
  return `# Generated by apitool from the spec of ${spec.endpoint}. Do not edit.`;
}

function validatorFile(spec: Spec): GeneratedFile {
  const models = new Models();
  const inputKind = (keyword: string): string => keyword;
  const outputKind = (): string => KIND_OUTPUT;

  const locationFields: Line[] = [];
  for (const location of spec.locations) {
    const items = spec.items.filter((item) => item.location === location);
    const name = models.model(
      ["Input", location],
      items.map((item) => ({ name: item.name, schema: item.schema })),
      items.filter((item) => item.required).map((item) => item.name),
      inputKind,
    );
    locationFields.push({ text: `    ${location}: ${name}`, kind: "type" });
  }
  const inputClass: Line[] = [
    { text: "class Input(_Model):", kind: "type" },
    { text: '    """The input of the endpoint: each location with its items."""', kind: "type" },
  ];
  if (locationFields.length > 0) inputClass.push({ text: "", kind: "type" }, ...locationFields);
  const rules = ruleLines(spec);
  if (rules.length > 0) {
    inputClass.push(
      { text: "", kind: "rule" },
      { text: '    @model_validator(mode="after")', kind: "rule" },
      { text: '    def _rules(self) -> "Input":', kind: "rule" },
      { text: "        _check_rules(self)", kind: "rule" },
      { text: "        return self", kind: "rule" },
    );
  }

  const aliases: Line[][] = [];
  const output = (name: string, doc: string, schema: Schema): void => {
    if (schema.type === "object") {
      models.model([name], schema.properties, schema.required, outputKind, [], doc, name);
      return;
    }
    const lines = models.typeLines(schema, "", [name], outputKind);
    aliases.push([{ text: `# ${doc}`, kind: KIND_OUTPUT }, { text: `${name} = ${(lines[0] as Line).text}`, kind: KIND_OUTPUT }, ...lines.slice(1)]);
  };
  const inputClasses = models.classes.splice(0);
  output("Accepted", `The response body of status ${spec.output.accepted.status} for an accepted input.`, spec.output.accepted.schema);
  output("Rejected", `The response body of status ${spec.output.rejected.status} for a rejected input.`, spec.output.rejected.schema);
  const responses: Array<[string, string]> = [];
  for (const rule of spec.rules) {
    if (!rule.response) continue;
    const name = models.reserve(`${typeName(camel(rule.id))}Response`);
    output(name, `The response body of status ${rule.response.status} for a violation of a rule.`, (rule.response as NonNullable<Rule["response"]>).schema);
    responses.push([rule.id, name]);
  }
  const outputClasses = models.classes.splice(0);

  const w = new CodeWriter();
  const uses = models.uses;
  w.line(header(spec));
  w.line(`"""The validator of the input of ${spec.endpoint} and the data types of its output."""`);
  w.line();
  if (uses.number) w.line("import math");
  if (uses.date || uses.uuid) w.line("import re");
  if (uses.multiple) w.line("from fractions import Fraction");
  if (uses.multiple) w.line("from functools import partial");
  const typing = [...(uses.annotated ? ["Annotated"] : []), "Any", ...(uses.literal ? ["Literal"] : []), ...(uses.optional ? ["Optional"] : [])];
  w.line(`from typing import ${typing.join(", ")}`);
  w.line();
  const pydantic = [
    ...(uses.date || uses.uuid || uses.multiple ? ["AfterValidator"] : []),
    "BaseModel",
    ...(uses.string || uses.integer || uses.number ? ["BeforeValidator"] : []),
    "ConfigDict",
    "Field",
    "ValidationError",
    "model_validator",
  ];
  w.line(`from pydantic import ${pydantic.join(", ")}`);
  const helper = (lines: string[], kind: string): void => {
    w.line().line();
    w.block(lines, kind);
  };
  if (uses.string) helper(HELPERS.string, "type");
  if (uses.integer) helper(HELPERS.integer, "type");
  if (uses.number) helper(HELPERS.number, "type");
  if (uses.multiple) helper(HELPERS.multiple, "multipleOf");
  if (uses.date) helper(HELPERS.date, "format");
  if (uses.dateTime) helper(HELPERS.dateTime, "format");
  if (uses.uuid) helper(HELPERS.uuid, "format");
  helper(HELPERS.model, "type");
  for (const lines of [...inputClasses, ...(rules.length > 0 ? [rules] : []), inputClass, ...outputClasses]) {
    w.line().line();
    for (const line of lines) w.line(line.text, line.kind);
  }
  for (const lines of aliases) {
    w.line();
    for (const line of lines) w.line(line.text, line.kind);
  }
  if (responses.length > 0) {
    w.line();
    w.line("# The response body models of rules that answer a violation with their own response, keyed by rule id.");
    w.line(`RULE_RESPONSES = {${responses.map(([id, name]) => `${quote(id)}: ${name}`).join(", ")}}`, KIND_OUTPUT);
  }
  w.line().line();
  w.line("def validate(input: Any) -> bool:");
  w.line('    """Return whether ``input`` meets every constraint and rule of the spec."""');
  w.line("    try:", "validate");
  w.line("        Input.model_validate(input)", "validate");
  w.line("    except ValidationError:", "validate");
  w.line("        return False", "validate");
  w.line("    return True", "validate");
  return w.file(`${snakeName(spec.endpoint)}_validator.py`);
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

function testFile(spec: Spec): GeneratedFile {
  const plan = testPlan(spec);
  const w = new CodeWriter();
  const module = `${snakeName(spec.endpoint)}_validator`;
  const hasRules = spec.rules.length > 0;
  const locationOf = (name: string): string => spec.items.find((item) => item.name === name)?.location as string;
  const testNames = new Names();

  w.line(header(spec));
  w.line(`"""Tests of the validator of ${spec.endpoint}."""`);
  w.line();
  w.line("import json");
  w.line("from pathlib import Path");
  w.line();
  w.line("import pytest");
  w.line(`from hypothesis import ${hasRules ? "assume, " : ""}given, seed, settings`);
  w.line("from hypothesis import strategies as st");
  w.line();
  w.line(`from ${module} import validate`);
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
  w.line("# Valid values of each item.");
  w.line("ITEMS = {");
  for (const { item, gen } of plan.items) w.line(`    ${quote(item.name)}: ${strategy(gen, "    ")},`);
  w.line("}");
  w.line();
  w.line("# Inputs that meet the constraints of every item.");
  w.line("VALID_INPUT = st.fixed_dictionaries(");
  w.line("    {");
  for (const location of spec.locations) {
    const own = spec.items.filter((item) => item.location === location);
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
      const when = rule.when.map(({ item, value }) =>
        typeof value === "boolean" ? `${at(item)}.get(${quote(item)}) is ${literal(value)}` : `${at(item)}.get(${quote(item)}) == ${literal(value)}`,
      );
      const then = [...rule.require.map((name) => `${quote(name)} in ${at(name)}`), ...rule.forbid.map((name) => `${quote(name)} not in ${at(name)}`)];
      w.line(`        ${index === 0 ? "" : "and "}(not (${when.join(" and ")}) or (${then.join(" and ")}))`);
    });
    w.line("    )");
    w.line().line();
  }
  w.line("def _with_item(value, location, name, item):");
  w.line("    return {**value, location: {**value[location], name: item}}");
  w.line().line();
  w.line("def _without_item(value, location, name):");
  w.line("    return {**value, location: {key: item for key, item in value[location].items() if key != name}}");
  w.line().line();
  w.line('@pytest.mark.parametrize("pattern", PATTERNS, ids=[pattern["id"] for pattern in PATTERNS])');
  w.line("def test_validate_pattern(pattern):");
  w.line('    assert validate(pattern["input"]) is (pattern["expected"] == "accept")');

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

  property("test_validate_valid_input_returns_true", ["VALID_INPUT"], ["value"], ["    assert validate(value) is True"]);
  for (const violation of plan.violations) {
    const node = identifier(violation.node).toLowerCase() || "item";
    const location = quote(violation.item.location);
    const name = quote(violation.item.name);
    if (violation.gen === null) {
      property(`test_validate_without_${node}_returns_false`, ["VALID_INPUT"], ["value"], [`    assert validate(_without_item(value, ${location}, ${name})) is False`]);
      continue;
    }
    const testName = violation.keyword === "required" ? `test_validate_without_${node}_returns_false` : `test_validate_${node}_violates_${identifier(violation.keyword).toLowerCase()}_returns_false`;
    property(testName, ["VALID_INPUT", strategy(violation.gen, "    ")], ["value", "invalid"], [`    assert validate(_with_item(value, ${location}, ${name}, invalid)) is False`]);
  }
  for (const { rule, options } of plan.rules) {
    const added = options.filter((option) => option.kind === "add");
    const body: string[] = [];
    for (const { item, value } of rule.when) {
      body.push(`    value = _with_item(value, ${quote(locationOf(item))}, ${quote(item)}, ${literal(value)})`);
    }
    options.forEach((option, index) => {
      const location = quote(option.item.location);
      const name = quote(option.item.name);
      body.push(`    if way == ${index}:`);
      body.push(
        option.kind === "remove" ? `        value = _without_item(value, ${location}, ${name})` : `        value = _with_item(value, ${location}, ${name}, added[${added.indexOf(option)}])`,
      );
    });
    body.push("    assert validate(value) is False");
    property(
      `test_validate_violates_rule_${identifier(rule.id).toLowerCase() || "rule"}_returns_false`,
      ["VALID_INPUT", `st.integers(0, ${options.length - 1})`, `st.tuples(${added.map((option) => `ITEMS[${quote(option.item.name)}]`).join(", ")})`],
      ["value", "way", "added"],
      body,
    );
  }
  const file = w.file(`test_${module}.py`);
  delete file.kinds;
  return file;
}

export const pythonEmitter: Emitter = {
  stubs: (spec) => [validatorFile(spec)],
  tests: (spec, patterns) => [testFile(spec), { path: `${spec.endpoint}.patterns.json`, content: patterns }],
};
