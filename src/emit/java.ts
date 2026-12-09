import { LEVEL_LIMIT, refersToItself, schemasOf } from "../core/depth.js";
import { findViolation } from "../core/judge.js";
import { fromText, toText } from "../core/json.js";
import { outputRows, whenValue } from "../core/matrix.js";
import { compilePattern, translatePattern } from "../core/regex.js";
import { bodyForm, camelName, className, type Definition, definitionSchema, hasReplies, INT64_MAX, INT64_MIN, isInt64, type Json, type Num, type ObjectSchema, type Platform, ROOT, rootItem, type ResponseDef, type Schema, type Spec, type UnionSchema } from "../core/schema.js";
import { type Gen, testPlan } from "../core/testplan.js";
import { CodeWriter, type Emitter, type GeneratedFile } from "./code.js";
import { entryFiles, entryTestFiles, MAPPER_IMPORTS, REQUEST_MAPPER, requestCode, serviceFiles } from "./java-handler.js";
import { reasonCode } from "./java-reasons.js";

const PACKAGE = "apitool.generated";
const PACKAGE_PATH = "apitool/generated";
const INT_MAX = 2147483647;

/** A Java string literal in ASCII. */
function quote(text: string): string {
  let out = '"';
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    const c = text.charAt(i);
    if (c === '"' || c === "\\") out += `\\${c}`;
    else if (c === "\n") out += "\\n";
    else if (c === "\r") out += "\\r";
    else if (c === "\t") out += "\\t";
    else if (unit < 0x20 || unit > 0x7e) out += `\\u${unit.toString(16).padStart(4, "0")}`;
    else out += c;
  }
  return `${out}"`;
}

const RESERVED = new Set(
  (
    "abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if " +
    "implements import instanceof int interface long native new package private protected public return short static strictfp super switch " +
    "synchronized this throw throws transient try void volatile while true false null var yield record sealed permits " +
    "clone finalize getClass hashCode notify notifyAll toString wait equals"
  ).split(" "),
);

function words(text: string): string[] {
  return text.split(/[^A-Za-z0-9]+/).filter((part) => part !== "");
}

function upperCamel(text: string): string {
  return words(text)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

function lowerCamel(text: string): string {
  const name = upperCamel(text);
  const lowered = name.charAt(0).toLowerCase() + name.slice(1);
  return lowered === "" || /^[0-9]/.test(lowered) || RESERVED.has(lowered) ? `f${name}` : lowered;
}

class Names {
  private readonly used = new Set<string>();

  constructor(reserved: string[] = []) {
    for (const name of reserved) this.used.add(name);
  }

  take(wanted: string): string {
    let name = wanted;
    for (let n = 2; this.used.has(name); n += 1) name = `${wanted}${n}`;
    this.used.add(name);
    return name;
  }
}

const int = (value: number): number => Math.min(value, INT_MAX);

const MAX_SAFE_LONG = "9007199254740991L";

/** What the code of a type serves: `read` the reader of the input, `write` the output records Jackson writes, `both` for a definition that both sides use. */
type Mode = "read" | "write" | "both";

/** How a place that refers to a definition holds it. */
interface Defined {
  /** The record name of an object or of a list that holds itself, else the name of the method that reads the definition. */
  name: string;
  /** Set for a definition that is no object and holds itself: a Java type cannot hold itself, so a record holds the value. */
  wrapped: boolean;
  mode: Mode;
  root: Schema;
  /** The Java type of a place that refers to a definition that has no record, and the expression that reads a node as the definition. */
  value?: { type: string; call: (node: string) => string };
}

/** Whether the Java type of a schema has a name of its own: a record or an interface. */
const named = (schema: Schema): boolean => schema.type === "object" || schema.type === "anyOf" || schema.type === "oneOf";

class Types {
  readonly records: string[][] = [];
  readonly readers: string[][] = [];
  readonly uses = {
    wellFormed: false,
    finite: false,
    oneOf: false,
    matches: false,
    date: false,
    dateTime: false,
    uuid: false,
    multiple: false,
    decimalMultiple: false,
    list: false,
    oneOfIntegers: false,
    oneOfNumbers: false,
    emptyObject: false,
    nullable: false,
    closed: false,
    any: false,
    unique: false,
    map: false,
    additional: false,
    levels: false,
    meeting: false,
    judged: false,
    required: false,
    optional: false,
    readAnyOf: false,
    readOneOf: false,
    bounded: false,
    patterned: false,
    not: false,
  };
  readonly imports = new Set<string>();
  /** The record name of each declared path, keyed by the JSON of the path. */
  readonly byPath = new Map<string, string>();
  /** The definitions of the spec, by name. */
  readonly defined = new Map<string, Defined>();
  /** The schemas of the items that the reader limits to 100 levels of arrays and objects. */
  readonly limited = new Set<Schema>();
  /** The lines of each record and the line that ends its header, for the interfaces that a union adds to a record after it is declared. */
  private readonly ends = new Map<string, { lines: string[]; endLine: number }>();
  /** The unions that list each record of a definition as a member. */
  private readonly implementors = new Map<string, string[]>();
  private readonly names: Names;

  constructor(private readonly owner: string) {
    this.names = new Names([
      owner,
      ...["Input", "Accepted", "Rejected", "Mismatch", "Reader", "PlainMessages", "Locale", "Rules", "RulesCheck", "OneOf", "OneOfCheck", "Matches", "MatchesCheck"],
      ...["NoLoneSurrogate", "NoLoneSurrogateCheck", "FiniteNumber", "FiniteNumberCheck"],
      ...["DateFormat", "DateFormatCheck", "DateTimeFormat", "DateTimeFormatCheck", "UuidFormat", "UuidFormatCheck"],
      ...["MultipleOf", "MultipleOfCheck", "MultipleOfDecimal", "MultipleOfDecimalCheck"],
      ...["OneOfIntegers", "OneOfIntegersCheck", "OneOfNumbers", "OneOfNumbersCheck", "UniqueItems", "UniqueItemsCheck"],
      ...["String", "Long", "Double", "Boolean", "List", "Object", "Set", "Pattern", "Validator", "JsonNode"],
      // The simple names that the validator file imports.
      ...["Map", "LinkedHashMap", "ArrayList", "Matcher", "Stream", "Collectors", "BigDecimal", "BigInteger", "LongStream", "DoubleStream", "Validation", "MessageInterpolator", "ConstraintViolation"],
      ...["Judge", "AssertTrue", "AssertFalse"],
      // The types that the validator file declares to find the reasons, to read the request of a platform and to report a rejected input.
      ...["InputItem", "Violation", "PlatformRequest", "InvalidInputException", "ValidationException", "ObjectMapper", "JsonMapper", "ObjectNode", "ArrayNode"],
      ...["HashMap", "Comparator", "ConcurrentHashMap", "Objects", "Optional", "Base64", "StandardCharsets", "URLDecoder", "ByteBuffer", "IOException"],
      ...["CharacterCodingException", "CodingErrorAction", "ByteArrayOutputStream", "DeserializationFeature", "SerializationFeature", "HttpRequestMessage", "HttpRequest"],
      ...["Valid", "NotNull", "Size", "Min", "Max", "DecimalMin", "DecimalMax", "CodePointLength", "Constraint", "ConstraintValidator", "ConstraintValidatorContext", "Payload"],
      ...["Documented", "ElementType", "Retention", "RetentionPolicy", "Target", "JsonProperty", "JsonValue", "JsonInclude", "JsonCreator", "JsonAnyGetter", "JsonAnySetter"],
    ]);
  }

  reserve(wanted: string): string {
    return this.names.take(wanted);
  }

  /** Takes the name of each definition before the names that items and responses derive. */
  nameDefinitions(definitions: Definition[]): void {
    for (const definition of definitions) {
      const root = definitionSchema(definition);
      const mode: Mode = definition.input === undefined ? "write" : definition.output === undefined ? "read" : "both";
      this.defined.set(definition.name, { name: this.names.take(definition.name), wrapped: !named(root) && refersToItself(root), mode, root });
    }
  }

  /**
   * Declares the record of a definition that has one, and the method that reads the definition. An object is a record.
   * A list that holds itself is a record around the list, since no Java type holds itself. Any other definition has no
   * type of its own: its method reads the Java type of the value.
   */
  define(definition: Definition): void {
    const root = definitionSchema(definition);
    const { name, wrapped, mode } = this.defined.get(definition.name) as Defined;
    const path = ["#", definition.name];
    const doc = `The definition {@code ${definition.name}} of the spec.`;
    if (root.type === "object") {
      this.record(path, root.properties, root.required, mode, { name, doc, ...objectOptions(root) });
    } else if (root.type === "anyOf" || root.type === "oneOf") {
      this.union(root, path, mode, name, doc);
    } else if (wrapped) {
      // The value of the record is the list itself: the schema without the mark that sends a place to the definition.
      const own = { ...root };
      delete own.definition;
      delete own.nullable;
      this.record(path, [{ name: "value", schema: own }], ["value"], mode, { name, doc, wrapped: true });
    } else {
      const value = this.valueOf(definition.name);
      if (mode !== "write") this.readers.push([`    private static ${value.type} read${name}(JsonNode node) throws Mismatch {`, `        return ${value.call("node")};`, "    }"]);
    }
  }

  /** The Java type and the reading expression of a definition that has no record; the type is made once, with the records inside it. */
  private valueOf(definition: string): { type: string; call: (node: string) => string } {
    const defined = this.defined.get(definition) as Defined;
    defined.value ??= this.typedValue(defined.root, ["#", definition], defined.mode, true);
    return defined.value;
  }

  private constraint(name: string): void {
    this.imports.add(`jakarta.validation.constraints.${name}`);
  }

  /**
   * The constraint annotations of `schema`, one per line. A record that Jackson writes (`mode` of `write` or `both`)
   * also states the data types that a reader enforces: a string without a lone surrogate,
   * an integer of at most 9007199254740991 in absolute value (a `long` for `format: int64`) and a finite number.
   */
  annotations(schema: Schema, mode: Mode): string[] {
    const read = mode === "read";
    const out: string[] = [];
    const add = (text: string): void => {
      out.push(text);
    };
    // The constraints of a list that holds itself stand on its record.
    if (schema.definition !== undefined && this.defined.get(schema.definition)?.wrapped) {
      this.imports.add("jakarta.validation.Valid");
      return ["@Valid"];
    }
    switch (schema.type) {
      case "string": {
        // Each member of `enum` and the `const` meet the other keywords, so the check of the members decides alone.
        const fixed = schema.enum !== undefined || schema.const !== undefined;
        if (!fixed && (schema.minLength !== undefined || schema.maxLength !== undefined)) {
          const args = [
            ...(schema.minLength !== undefined ? [`min = ${int(schema.minLength)}`] : []),
            ...(schema.maxLength !== undefined && schema.maxLength < INT_MAX ? [`max = ${schema.maxLength}`] : []),
          ];
          this.imports.add("org.hibernate.validator.constraints.CodePointLength");
          add(`@CodePointLength(${args.join(", ")})`);
        }
        if (schema.enum !== undefined) {
          this.uses.oneOf = true;
          add(`@OneOf({${schema.enum.map(quote).join(", ")}})`);
        }
        if (schema.const !== undefined) {
          this.uses.oneOf = true;
          add(`@OneOf({${quote(schema.const)}})`);
        }
        if (!fixed && schema.pattern !== undefined) {
          this.uses.matches = true;
          add(`@Matches(${quote(translatePattern(schema.pattern, "java"))})`);
        }
        if (!fixed && schema.format === "date") {
          this.uses.date = true;
          add("@DateFormat");
        }
        if (!fixed && schema.format === "date-time") {
          this.uses.date = true;
          this.uses.dateTime = true;
          add("@DateTimeFormat");
        }
        if (!fixed && schema.format === "uuid") {
          this.uses.uuid = true;
          add("@UuidFormat");
        }
        if (!read) {
          this.uses.wellFormed = true;
          add("@NoLoneSurrogate");
        }
        break;
      }
      case "integer":
      case "number": {
        const integer = schema.type === "integer";
        // Each member of `enum` and the `const` meet the other keywords, so the check of the members decides alone.
        const fixed = schema.enum !== undefined || schema.const !== undefined;
        if (!read && integer && !fixed && !isInt64(schema) && schema.minimum === undefined && schema.exclusiveMinimum === undefined) {
          this.constraint("Min");
          add(`@Min(-${MAX_SAFE_LONG})`);
        }
        if (!read && integer && !fixed && !isInt64(schema) && schema.maximum === undefined && schema.exclusiveMaximum === undefined) {
          this.constraint("Max");
          add(`@Max(${MAX_SAFE_LONG})`);
        }
        if (!read && !integer) {
          this.uses.finite = true;
          add("@FiniteNumber");
        }
        if (!fixed && schema.minimum !== undefined) {
          this.constraint(integer ? "Min" : "DecimalMin");
          add(integer ? `@Min(${schema.minimum}L)` : `@DecimalMin(${quote(String(schema.minimum))})`);
        }
        if (!fixed && schema.exclusiveMinimum !== undefined) {
          this.constraint("DecimalMin");
          add(`@DecimalMin(value = ${quote(String(schema.exclusiveMinimum))}, inclusive = false)`);
        }
        if (!fixed && schema.maximum !== undefined) {
          this.constraint(integer ? "Max" : "DecimalMax");
          add(integer ? `@Max(${schema.maximum}L)` : `@DecimalMax(${quote(String(schema.maximum))})`);
        }
        if (!fixed && schema.exclusiveMaximum !== undefined) {
          this.constraint("DecimalMax");
          add(`@DecimalMax(value = ${quote(String(schema.exclusiveMaximum))}, inclusive = false)`);
        }
        if (!fixed && schema.multipleOf !== undefined) {
          if (integer) {
            this.uses.multiple = true;
            add(`@MultipleOf(${schema.multipleOf}L)`);
          } else {
            this.uses.decimalMultiple = true;
            add(`@MultipleOfDecimal(${quote(String(schema.multipleOf))})`);
          }
        }
        if (schema.enum !== undefined) {
          if (integer) this.uses.oneOfIntegers = true;
          else this.uses.oneOfNumbers = true;
          add(integer ? `@OneOfIntegers({${schema.enum.map(long).join(", ")}})` : `@OneOfNumbers({${schema.enum.map(double).join(", ")}})`);
        }
        if (schema.const !== undefined) {
          if (integer) this.uses.oneOfIntegers = true;
          else this.uses.oneOfNumbers = true;
          add(integer ? `@OneOfIntegers({${long(schema.const)}})` : `@OneOfNumbers({${double(schema.const)}})`);
        }
        break;
      }
      case "boolean": {
        if (schema.const !== undefined) {
          const name = schema.const ? "AssertTrue" : "AssertFalse";
          this.constraint(name);
          add(`@${name}`);
        }
        break;
      }
      case "array": {
        if (schema.minItems !== undefined || schema.maxItems !== undefined) {
          const args = [
            ...(schema.minItems !== undefined ? [`min = ${int(schema.minItems)}`] : []),
            ...(schema.maxItems !== undefined && schema.maxItems < INT_MAX ? [`max = ${schema.maxItems}`] : []),
          ];
          this.constraint("Size");
          add(`@Size(${args.join(", ")})`);
        }
        if (schema.uniqueItems) {
          this.uses.unique = true;
          add("@UniqueItems");
        }
        break;
      }
      case "object":
      case "anyOf":
      case "oneOf":
        this.imports.add("jakarta.validation.Valid");
        add("@Valid");
        break;
      default:
        break;
    }
    return out;
  }

  /**
   * The Java type of `schema`, with the constraints of array elements on the
   * type argument, and an expression of type `Reader` that reads a value of it.
   * `depth` keeps the lambda parameters of nested arrays apart.
   */
  typed(schema: Schema, path: string[], mode: Mode): { type: string; reader: (depth: number) => string; call: (node: string) => string } {
    const typed = this.typedValue(schema, path, mode);
    if (!schema.nullable) return typed;
    if (mode !== "write") this.uses.nullable = true;
    return { type: typed.type, reader: (depth) => `nullable(${typed.reader(depth)})`, call: (node) => `${node}.isNull() ? null : ${typed.call(node)}` };
  }

  /**
   * The reader that decides whether a node reads as `schema`, for a judge that discards the value: the reader of a scalar that
   * no constraint annotation judges, else the reader of a record around the schema, which lets the validator judge its constraints.
   */
  private judgeReader(schema: Schema, path: string[], mode: Mode, slot: string): string {
    const scalar = schema.definition === undefined && (schema.type === "string" || schema.type === "integer" || schema.type === "number" || schema.type === "boolean");
    if (scalar && this.annotations(schema, mode).length === 0) return this.typed(schema, path, mode).reader(1);
    return `${this.owner}::read${this.record([...path, slot], [{ name: "value", schema }], ["value"], mode, { wrapped: true })}`;
  }

  /** The method reference and the call expression of the static method `name` of the validator. */
  private method(name: string): { reader: () => string; call: (node: string) => string } {
    return { reader: () => `${this.owner}::${name}`, call: (node) => `${this.owner}.${name}(${node})` };
  }

  /** `own` reads the schema of a definition as a schema without the mark of the definition. */
  private typedValue(schema: Schema, path: string[], mode: Mode, own = false): { type: string; reader: (depth: number) => string; call: (node: string) => string } {
    const reads = mode !== "write";
    if (schema.definition !== undefined && !own) {
      const { name, wrapped, root } = this.defined.get(schema.definition) as Defined;
      return { type: named(root) || wrapped ? name : this.valueOf(schema.definition).type, ...this.method(`read${name}`) };
    }
    switch (schema.type) {
      case "any": {
        if (reads && schema.not !== undefined) {
          this.uses.judged = true;
          this.uses.not = true;
          const excluded = this.judgeReader(schema.not, path, mode, "excluded");
          const call = (node: string): string => `except(${excluded}, ${node})`;
          return { type: "JsonNode", reader: (depth) => `value${depth} -> ${call(`value${depth}`)}`, call };
        }
        if (reads) this.uses.any = true;
        return { type: "JsonNode", ...this.method("any") };
      }
      case "string":
        return { type: "String", ...this.method("string") };
      case "integer":
        return { type: "Long", ...this.method(isInt64(schema) ? "integer64" : "integer") };
      case "number":
        return { type: "Double", ...this.method("number") };
      case "boolean":
        return { type: "Boolean", ...this.method("bool") };
      case "array": {
        this.uses.list = true;
        const element = this.annotations(schema.items, mode).map((line) => `${line} `);
        const inner = this.typed(schema.items, [...path, "item"], mode);
        return {
          type: `List<${element.join("")}${inner.type}>`,
          reader: (depth) => `value${depth} -> array(value${depth}, ${inner.reader(depth + 1)})`,
          call: (node) => `array(${node}, ${inner.reader(1)})`,
        };
      }
      case "object": {
        const name = this.record(path, schema.properties, schema.required, mode, objectOptions(schema));
        return { type: name, ...this.method(`read${name}`) };
      }
      case "anyOf":
      case "oneOf": {
        const name = this.union(schema, path, mode);
        return { type: name, ...this.method(`read${name}`) };
      }
    }
  }

  /**
   * Declares the sealed interface of a union, and the method that reads it. A member that is a reference to an object
   * definition is the record of that definition. Any other member is a record inside the interface: an object written
   * in place has its properties as components, a value of another kind the component `value`.
   */
  private union(schema: UnionSchema, path: string[], mode: Mode, wanted?: string, doc?: string): string {
    const reads = mode !== "write";
    const name = wanted ?? this.names.take(upperCamel(path.join(" ")) || "Value");
    const slot = this.records.push([]) - 1;
    const readerSlot = reads ? this.readers.push([]) - 1 : -1;
    const nested: string[] = [];
    const permits: string[] = [];
    const members = schema.members.map((member, index) => {
      const memberPath = [...path, `member${index + 1}`];
      const defined = member.definition === undefined ? undefined : this.defined.get(member.definition);
      if (defined !== undefined && defined.root.type === "object") {
        permits.push(defined.name);
        this.implementors.set(defined.name, [...(this.implementors.get(defined.name) ?? []), name]);
        return this.typed(member, memberPath, mode).reader(1);
      }
      const options = { name: `Member${index + 1}`, qualified: `${name}.Member${index + 1}`, into: nested, implements: [name] };
      permits.push(options.qualified);
      if (member.type === "object") {
        this.record(memberPath, member.properties, member.required, mode, { ...options, ...objectOptions(member) });
      } else {
        this.record(memberPath, [{ name: "value", schema: member }], ["value"], mode, { ...options, wrapped: true });
      }
      const reader = `${this.owner}::read${name}Member${index + 1}`;
      if (member.type !== "object" || !member.nullable) return reader;
      if (reads) this.uses.nullable = true;
      return `nullable(${reader})`;
    });
    this.records[slot] = [
      `    /** ${doc ?? "The value of a union: the record of the member that accepts it."} */`,
      `    public sealed interface ${name} permits ${[...new Set(permits)].join(", ")}${nested.length === 0 ? " {}" : " {"}`,
      ...(nested.length === 0 ? [] : [...nested, "    }"]),
    ];
    if (reads) {
      this.uses.meeting = true;
      const body: string[] = [`    private static ${name} read${name}(JsonNode node) throws Mismatch {`];
      if (schema.discriminator !== undefined) {
        const { propertyName, mapping } = schema.discriminator;
        body.push(`        return switch (required(node, ${quote(propertyName)}, ${this.owner}::string)) {`);
        schema.members.forEach((_, index) => {
          const keys = mapping.filter(({ member }) => member === index).map(({ key }) => quote(key));
          if (keys.length > 0) body.push(`            case ${keys.join(", ")} -> meeting(${members[index] as string}, node);`);
        });
        body.push("            default -> throw new Mismatch();", "        };");
      } else {
        this.uses[schema.type === "anyOf" ? "readAnyOf" : "readOneOf"] = true;
        body.push(`        return ${schema.type}(node, List.of(${members.join(", ")}));`);
      }
      body.push("    }");
      this.readers[readerSlot] = body;
    }
    return name;
  }

  /** Puts each record of a definition under the interfaces of the unions that list it. */
  finish(): void {
    for (const [record, interfaces] of this.implementors) {
      const { lines, endLine } = this.ends.get(record) as { lines: string[]; endLine: number };
      const line = lines[endLine] as string;
      const at = line.lastIndexOf(") {") + 1;
      lines[endLine] = `${line.slice(0, at)} implements ${interfaces.join(", ")}${line.slice(at)}`;
    }
  }

  /**
   * Declares a record, and its reader unless `mode` is `write`. Returns the record name. A property whose schema is in
   * `limited` is read through `shallow`.
   */
  record(
    path: string[],
    properties: Array<{ name: string; schema: Schema }>,
    required: string[],
    mode: Mode,
    options: {
      name?: string;
      /** The name where the record is used, when it stands inside an interface. */
      qualified?: string;
      /** Where the lines of the record go, instead of the records of the class, and the interfaces it implements. */
      into?: string[];
      implements?: string[];
      doc?: string;
      classAnnotations?: string[];
      wrapped?: boolean;
      closed?: boolean;
      additional?: Schema;
      /** The schemas of `patternProperties` in file order, and the schema of `additionalProperties` for the names that no pattern matches. */
      patterns?: { entries: Array<{ pattern: string; schema: Schema }>; other?: Schema };
      minProperties?: number;
      maxProperties?: number;
    } = {},
  ): string {
    const reads = mode !== "write";
    const tail = options.implements === undefined ? "" : ` implements ${options.implements.join(", ")}`;
    const writes = mode !== "read";
    const components: string[] = [];
    const readers: string[] = [];
    const names = new Names();
    const recordName = options.name ?? this.names.take(upperCamel(path.join(" ")) || "Value");
    const used = options.qualified ?? recordName;
    this.byPath.set(JSON.stringify(path), used);
    // The slots keep a record ahead of the records of its components.
    const recordSlot = this.records.push([]) - 1;
    const readerSlot = reads ? this.readers.push([]) - 1 : -1;
    let wrappedRead = "";
    properties.forEach((property, index) => {
      const isRequired = required.includes(property.name);
      const typed = this.typed(property.schema, [...path, property.name], mode);
      const typeName = typed.type;
      const name = names.take(lowerCamel(property.name));
      const last = index === properties.length - 1 && options.additional === undefined && options.patterns === undefined;
      const end = last ? (options.wrapped && writes ? `)${tail} {` : `)${tail} {}`) : ",";
      if (writes) {
        // Jackson names an output component after the spec; a wrapped value is written and read as the bare value.
        this.imports.add(options.wrapped ? "com.fasterxml.jackson.annotation.JsonValue" : "com.fasterxml.jackson.annotation.JsonProperty");
        components.push(options.wrapped ? "        @JsonValue" : `        @JsonProperty(${quote(property.name)})`);
      }
      if (writes && isRequired && property.schema.nullable) {
        // A mapper that leaves null out writes the null of a required key.
        this.imports.add("com.fasterxml.jackson.annotation.JsonInclude");
        components.push("        @JsonInclude(JsonInclude.Include.ALWAYS)");
      }
      // A reader has refused a missing key, and null is a value of a nullable component.
      if (isRequired && !property.schema.nullable) {
        this.constraint("NotNull");
        components.push("        @NotNull");
      }
      for (const annotation of this.annotations(property.schema, mode)) {
        components.push(`        ${annotation}`);
      }
      components.push(`        ${typeName} ${name}${end}`);
      let reader = typed.reader(1);
      if (this.limited.has(property.schema)) {
        this.uses.levels = true;
        reader = `shallow(${reader})`;
      }
      if (reads) this.uses[isRequired ? "required" : "optional"] = true;
      const call = `${isRequired ? "required" : "optional"}(node, ${quote(property.name)}, ${reader})`;
      readers.push(`            ${call}${last ? ");" : ","}`);
      if (options.wrapped) wrappedRead = typed.call("node");
    });
    if (options.additional !== undefined) {
      // The properties outside `properties` form one map, which comes last among the components.
      this.uses.map = true;
      const element = this.annotations(options.additional, mode).map((line) => `${line} `);
      const inner = this.typed(options.additional, [...path, "additional"], mode);
      if (writes) {
        for (const name of ["JsonAnyGetter", "JsonAnySetter"]) this.imports.add(`com.fasterxml.jackson.annotation.${name}`);
        components.push("        @JsonAnyGetter", "        @JsonAnySetter");
      }
      // A mapper binds a JSON key that equals a component name to that component, so the name differs from the key of the samples.
      components.push(`        Map<String, ${element.join("")}${inner.type}> ${names.take("additionalProperties")})${tail} {}`);
      readers.push(`            additional(node, ${inner.reader(1)}${properties.map((property) => `, ${quote(property.name)}`).join("")}));`);
      if (reads) this.uses.additional = true;
    }
    if (options.patterns !== undefined) {
      // The schemas of the patterns differ in type, so the properties outside `properties` that a schema judges form one map of nodes.
      this.uses.map = true;
      if (writes) {
        for (const name of ["JsonAnyGetter", "JsonAnySetter"]) this.imports.add(`com.fasterxml.jackson.annotation.${name}`);
        components.push("        @JsonAnyGetter", "        @JsonAnySetter");
      }
      components.push(`        Map<String, JsonNode> ${names.take("patternProperties")})${tail} {}`);
      if (reads) {
        this.uses.patterned = true;
        this.uses.judged = true;
        const judge = (schema: Schema, slot: string): string => this.judgeReader(schema, path, mode, slot);
        const judges = options.patterns.entries.map(
          ({ pattern, schema }, index) => `new Judge(Pattern.compile(${quote(translatePattern(pattern, "java"))}), ${judge(schema, `pattern${index + 1}`)})`,
        );
        const other = options.patterns.other === undefined ? "null" : judge(options.patterns.other, "other");
        readers.push(`            patterned(node, List.of(${judges.join(", ")}), ${other}, ${options.closed === true}${properties.map((property) => `, ${quote(property.name)}`).join("")}));`);
      }
    }
    const lines: string[] = [];
    if (options.doc !== undefined) lines.push(`    /** ${options.doc} */`);
    for (const annotation of options.classAnnotations ?? []) lines.push(annotation);
    if (components.length === 0) {
      lines.push(`    public record ${recordName}()${tail} {}`);
    } else {
      lines.push(`    public record ${recordName}(`, ...components);
    }
    const endLine = lines.length - 1;
    if (options.wrapped && writes) {
      this.imports.add("com.fasterxml.jackson.annotation.JsonCreator");
      lines.push("        @JsonCreator(mode = JsonCreator.Mode.DELEGATING)", `        public ${recordName} {}`, "    }");
    }
    this.ends.set(used, { lines, endLine });
    if (options.into === undefined) {
      this.records[recordSlot] = lines;
    } else {
      this.records.splice(recordSlot, 1);
      if (options.into.length > 0) options.into.push("");
      options.into.push(...lines.map((line) => `    ${line}`));
    }
    if (reads) {
      const body: string[] = [`    private static ${used} read${used.replace(".", "")}(JsonNode node) throws Mismatch {`];
      if (options.minProperties !== undefined || options.maxProperties !== undefined) {
        this.uses.bounded = true;
        body.push(`        bounded(node, ${int(options.minProperties ?? 0)}, ${int(options.maxProperties ?? INT_MAX)});`);
      }
      if (options.closed && options.patterns === undefined) {
        this.uses.closed = true;
        body.push(`        closed(node${properties.map((property) => `, ${quote(property.name)}`).join("")});`);
      }
      if (options.wrapped) {
        body.push(`        return new ${used}(${wrappedRead});`);
      } else if (readers.length === 0) {
        // `required` and `optional` refuse a node that is no object; a record without components reads no key.
        if (!options.closed && options.minProperties === undefined && options.maxProperties === undefined) {
          this.uses.emptyObject = true;
          body.push("        object(node);");
        }
        body.push(`        return new ${used}();`);
      } else {
        body.push(`        return new ${used}(`, ...readers);
      }
      body.push("    }");
      this.readers[readerSlot] = body;
    }
    return used;
  }
}

function constraintAnnotation(name: string, doc: string, members: string[], target: string, message: string): string[] {
  return [
    `    /** ${doc} */`,
    "    @Documented",
    `    @Constraint(validatedBy = ${name}Check.class)`,
    `    @Target({${target}})`,
    "    @Retention(RetentionPolicy.RUNTIME)",
    `    public @interface ${name} {`,
    ...members.map((member) => `        ${member}`),
    ...(members.length > 0 ? [""] : []),
    `        String message() default ${quote(message)};`,
    "",
    "        Class<?>[] groups() default {};",
    "",
    "        Class<? extends Payload>[] payload() default {};",
    "    }",
  ];
}

const VALUE_TARGET = "ElementType.FIELD, ElementType.TYPE_USE";

const CONSTRAINTS = {
  wellFormed: [
    ...constraintAnnotation("NoLoneSurrogate", "The string holds no surrogate outside a pair.", [], VALUE_TARGET, "must hold no lone surrogate"),
    "",
    "    /** Decides {@link NoLoneSurrogate}. */",
    "    public static final class NoLoneSurrogateCheck implements ConstraintValidator<NoLoneSurrogate, String> {",
    "        @Override",
    "        public boolean isValid(String value, ConstraintValidatorContext context) {",
    "            // A surrogate pair counts as one code point above the surrogate range.",
    "            return value == null || value.codePoints().noneMatch(point -> point >= Character.MIN_SURROGATE && point <= Character.MAX_SURROGATE);",
    "        }",
    "    }",
  ],
  finite: [
    ...constraintAnnotation("FiniteNumber", "The number is finite: neither NaN nor an infinity.", [], VALUE_TARGET, "must be finite"),
    "",
    "    /** Decides {@link FiniteNumber}. */",
    "    public static final class FiniteNumberCheck implements ConstraintValidator<FiniteNumber, Double> {",
    "        @Override",
    "        public boolean isValid(Double value, ConstraintValidatorContext context) {",
    "            return value == null || Double.isFinite(value);",
    "        }",
    "    }",
  ],
  oneOf: [
    ...constraintAnnotation("OneOf", "The string is one of the listed strings.", ["String[] value();"], VALUE_TARGET, "must be one of the listed strings"),
    "",
    "    /** Decides {@link OneOf} by comparing with the set of strings. */",
    "    public static final class OneOfCheck implements ConstraintValidator<OneOf, String> {",
    "        private Set<String> members;",
    "",
    "        @Override",
    "        public void initialize(OneOf annotation) {",
    "            members = Set.of(annotation.value());",
    "        }",
    "",
    "        @Override",
    "        public boolean isValid(String value, ConstraintValidatorContext context) {",
    "            return value == null || members.contains(value);",
    "        }",
    "    }",
  ],
  matches: [
    ...constraintAnnotation("Matches", "A part of the string matches the regular expression.", ["String value();"], VALUE_TARGET, "must match the pattern"),
    "",
    "    /** Decides {@link Matches} by a partial match. */",
    "    public static final class MatchesCheck implements ConstraintValidator<Matches, String> {",
    "        private Pattern pattern;",
    "",
    "        @Override",
    "        public void initialize(Matches annotation) {",
    "            pattern = Pattern.compile(annotation.value());",
    "        }",
    "",
    "        @Override",
    "        public boolean isValid(String value, ConstraintValidatorContext context) {",
    "            return value == null || pattern.matcher(value).find();",
    "        }",
    "    }",
  ],
  date: [
    '    private static final Pattern DATE = Pattern.compile("([0-9]{4})-([0-9]{2})-([0-9]{2})");',
    "",
    "    /** Returns whether {@code text} is a calendar date written as YYYY-MM-DD. */",
    "    static boolean isDate(String text) {",
    "        Matcher matcher = DATE.matcher(text);",
    "        if (!matcher.matches()) {",
    "            return false;",
    "        }",
    "        int year = Integer.parseInt(matcher.group(1));",
    "        int month = Integer.parseInt(matcher.group(2));",
    "        int day = Integer.parseInt(matcher.group(3));",
    "        int days;",
    "        if (month == 2) {",
    "            days = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) ? 29 : 28;",
    "        } else {",
    "            days = month == 4 || month == 6 || month == 9 || month == 11 ? 30 : 31;",
    "        }",
    "        return month >= 1 && month <= 12 && day >= 1 && day <= days;",
    "    }",
  ],
  dateFormat: [
    ...constraintAnnotation("DateFormat", "The string is a calendar date written as YYYY-MM-DD.", [], VALUE_TARGET, "must be a date"),
    "",
    "    /** Decides {@link DateFormat}. */",
    "    public static final class DateFormatCheck implements ConstraintValidator<DateFormat, String> {",
    "        @Override",
    "        public boolean isValid(String value, ConstraintValidatorContext context) {",
    "            return value == null || isDate(value);",
    "        }",
    "    }",
  ],
  isDateTime: [
    "    private static final Pattern DATE_TIME =",
    '        Pattern.compile("([0-9]{4}-[0-9]{2}-[0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\\\\.[0-9]{1,9})?(?:Z|[+-]([0-9]{2}):([0-9]{2}))");',
    "",
    "    /** Returns whether {@code text} is a date and time with an offset, written as YYYY-MM-DDThh:mm:ss. */",
    "    static boolean isDateTime(String text) {",
    "        Matcher matcher = DATE_TIME.matcher(text);",
    "        if (!matcher.matches() || !isDate(matcher.group(1))) {",
    "            return false;",
    "        }",
    "        int offsetHour = matcher.group(5) == null ? 0 : Integer.parseInt(matcher.group(5));",
    "        int offsetMinute = matcher.group(6) == null ? 0 : Integer.parseInt(matcher.group(6));",
    "        return Integer.parseInt(matcher.group(2)) <= 23",
    "            && Integer.parseInt(matcher.group(3)) <= 59",
    "            && Integer.parseInt(matcher.group(4)) <= 59",
    "            && offsetHour <= 23",
    "            && offsetMinute <= 59;",
    "    }",
  ],
  dateTime: [
    ...constraintAnnotation("DateTimeFormat", "The string is a date and time with an offset, written as YYYY-MM-DDThh:mm:ss.", [], VALUE_TARGET, "must be a date-time"),
    "",
    "    /** Decides {@link DateTimeFormat}. */",
    "    public static final class DateTimeFormatCheck implements ConstraintValidator<DateTimeFormat, String> {",
    "        @Override",
    "        public boolean isValid(String value, ConstraintValidatorContext context) {",
    "            return value == null || isDateTime(value);",
    "        }",
    "    }",
  ],
  uuidPattern: [
    "    private static final Pattern UUID =",
    '        Pattern.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");',
  ],
  uuid: [
    ...constraintAnnotation("UuidFormat", "The string is five groups of 8, 4, 4, 4 and 12 hexadecimal digits joined by hyphens.", [], VALUE_TARGET, "must be a uuid"),
    "",
    "    /** Decides {@link UuidFormat}. */",
    "    public static final class UuidFormatCheck implements ConstraintValidator<UuidFormat, String> {",
    "        @Override",
    "        public boolean isValid(String value, ConstraintValidatorContext context) {",
    "            return value == null || UUID.matcher(value).matches();",
    "        }",
    "    }",
  ],
  oneOfIntegers: [
    ...constraintAnnotation("OneOfIntegers", "The integer is one of the listed integers.", ["long[] value();"], VALUE_TARGET, "must be one of the listed integers"),
    "",
    "    /** Decides {@link OneOfIntegers}. */",
    "    public static final class OneOfIntegersCheck implements ConstraintValidator<OneOfIntegers, Long> {",
    "        private long[] members;",
    "",
    "        @Override",
    "        public void initialize(OneOfIntegers annotation) {",
    "            members = annotation.value();",
    "        }",
    "",
    "        @Override",
    "        public boolean isValid(Long value, ConstraintValidatorContext context) {",
    "            return value == null || LongStream.of(members).anyMatch(member -> member == value);",
    "        }",
    "    }",
  ],
  oneOfNumbers: [
    ...constraintAnnotation("OneOfNumbers", "The number is one of the listed numbers.", ["double[] value();"], VALUE_TARGET, "must be one of the listed numbers"),
    "",
    "    /** Decides {@link OneOfNumbers}. */",
    "    public static final class OneOfNumbersCheck implements ConstraintValidator<OneOfNumbers, Double> {",
    "        private double[] members;",
    "",
    "        @Override",
    "        public void initialize(OneOfNumbers annotation) {",
    "            members = annotation.value();",
    "        }",
    "",
    "        @Override",
    "        public boolean isValid(Double value, ConstraintValidatorContext context) {",
    "            return value == null || DoubleStream.of(members).anyMatch(member -> member == value);",
    "        }",
    "    }",
  ],
  unique: [
    ...constraintAnnotation("UniqueItems", "No two elements of the list are equal.", [], VALUE_TARGET, "must hold distinct elements"),
    "",
    "    /** Decides {@link UniqueItems}. The numbers 0.0 and -0.0 are equal elements. */",
    "    public static final class UniqueItemsCheck implements ConstraintValidator<UniqueItems, List<?>> {",
    "        @Override",
    "        public boolean isValid(List<?> value, ConstraintValidatorContext context) {",
    "            return value == null || value.stream().map(item -> item instanceof Double number ? (Object) (number + 0.0) : item).distinct().count() == value.size();",
    "        }",
    "    }",
  ],
  multiple: [
    ...constraintAnnotation("MultipleOf", "The integer is a multiple of the value.", ["long value();"], VALUE_TARGET, "must be a multiple"),
    "",
    "    /** Decides {@link MultipleOf}. */",
    "    public static final class MultipleOfCheck implements ConstraintValidator<MultipleOf, Long> {",
    "        private long unit;",
    "",
    "        @Override",
    "        public void initialize(MultipleOf annotation) {",
    "            unit = annotation.value();",
    "        }",
    "",
    "        @Override",
    "        public boolean isValid(Long value, ConstraintValidatorContext context) {",
    "            return value == null || value % unit == 0;",
    "        }",
    "    }",
  ],
  decimalMultiple: [
    ...constraintAnnotation("MultipleOfDecimal", "The number, written as its shortest decimal, is a multiple of the value.", ["String value();"], VALUE_TARGET, "must be a multiple"),
    "",
    "    /** Decides {@link MultipleOfDecimal} with decimal arithmetic. */",
    "    public static final class MultipleOfDecimalCheck implements ConstraintValidator<MultipleOfDecimal, Double> {",
    "        private BigDecimal unit;",
    "",
    "        @Override",
    "        public void initialize(MultipleOfDecimal annotation) {",
    "            unit = new BigDecimal(annotation.value());",
    "        }",
    "",
    "        @Override",
    "        public boolean isValid(Double value, ConstraintValidatorContext context) {",
    "            return value == null || BigDecimal.valueOf(value).remainder(unit).signum() == 0;",
    "        }",
    "    }",
  ],
};

const PLAIN_MESSAGES = [
  "    /** Returns each message template as it is: the validator reports a verdict and no messages. */",
  "    static final class PlainMessages implements MessageInterpolator {",
  "        @Override",
  "        public String interpolate(String template, Context context) {",
  "            return template;",
  "        }",
  "",
  "        @Override",
  "        public String interpolate(String template, Context context, Locale locale) {",
  "            return template;",
  "        }",
  "    }",
];

const READ_HELPERS = [
  "    /** Signals a missing key or a value of another data type. */",
  "    static final class Mismatch extends Exception {",
  "        private static final long serialVersionUID = 1L;",
  "",
  "        Mismatch() {",
  "            super(null, null, false, false);",
  "        }",
  "    }",
  "",
  "    @FunctionalInterface",
  "    private interface Reader<T> {",
  "        T read(JsonNode node) throws Mismatch;",
  "    }",
  "",
  "    /** Returns the value of a key of an object, or null when the object has no such key. */",
  "    private static JsonNode field(JsonNode object, String name) throws Mismatch {",
  "        if (object == null || !object.isObject()) {",
  "            throw new Mismatch();",
  "        }",
  "        return object.get(name);",
  "    }",
];

const READ_REQUIRED = [
  "    private static <T> T required(JsonNode object, String name, Reader<T> reader) throws Mismatch {",
  "        JsonNode value = field(object, name);",
  "        if (value == null) {",
  "            throw new Mismatch();",
  "        }",
  "        return reader.read(value);",
  "    }",
];

const READ_OPTIONAL = [
  "    private static <T> T optional(JsonNode object, String name, Reader<T> reader) throws Mismatch {",
  "        JsonNode value = field(object, name);",
  "        return value == null ? null : reader.read(value);",
  "    }",
];

const READ_NULLABLE = [
  "    /** Reads null as null, and every other value with {@code reader}. */",
  "    private static <T> Reader<T> nullable(Reader<T> reader) {",
  "        return node -> node.isNull() ? null : reader.read(node);",
  "    }",
];

const READ_LEVELS = [
  "    /** Reads a value of 100 levels of arrays and objects at most with {@code reader}. */",
  "    private static <T> Reader<T> shallow(Reader<T> reader) {",
  "        return node -> {",
  "            if (deeperThanLimit(node)) {",
  "                throw new Mismatch();",
  "            }",
  "            return reader.read(node);",
  "        };",
  "    }",
  "",
  `    /** Whether {@code node} holds arrays and objects in more than ${LEVEL_LIMIT} levels. A loop descends the levels, so that a deep value cannot overflow the stack. */`,
  "    private static boolean deeperThanLimit(JsonNode node) {",
  "        List<JsonNode> holders = node.isContainer() ? List.of(node) : List.of();",
  `        for (int level = 1; level <= ${LEVEL_LIMIT}; level++) {`,
  "            holders = holders.stream().flatMap(holder -> holder.values().stream()).filter(JsonNode::isContainer).toList();",
  "        }",
  "        return !holders.isEmpty();",
  "    }",
];

const READ_MEETING = [
  "    /** Reads {@code node} with {@code member}, and refuses a value that breaks a constraint of the member. */",
  "    private static <T> T meeting(Reader<T> member, JsonNode node) throws Mismatch {",
  "        T value = member.read(node);",
  "        judged(value);",
  "        return value;",
  "    }",
];

const READ_JUDGED = [
  "    /** Refuses a value that breaks a constraint of its record. */",
  "    private static void judged(Object value) throws Mismatch {",
  "        if (value != null && !VALIDATOR.validate(value).isEmpty()) {",
  "            throw new Mismatch();",
  "        }",
  "    }",
];

const READ_ANY_OF = [
  "    /** Reads {@code node} with the first of {@code members} that accepts it. */",
  "    private static <T> T anyOf(JsonNode node, List<Reader<T>> members) throws Mismatch {",
  "        for (Reader<T> member : members) {",
  "            try {",
  "                return meeting(member, node);",
  "            } catch (Mismatch refused) {",
  "                // The next member judges the value.",
  "            }",
  "        }",
  "        throw new Mismatch();",
  "    }",
];

const READ_BOUNDED = [
  "    /** Refuses a node that is no object, and an object with fewer than {@code min} or more than {@code max} properties, the key __proto__ counted. */",
  "    private static void bounded(JsonNode node, int min, int max) throws Mismatch {",
  "        if (!node.isObject() || node.size() < min || node.size() > max) {",
  "            throw new Mismatch();",
  "        }",
  "    }",
];

const READ_PATTERNED = [
  "    private record Judge(Pattern pattern, Reader<?> reader) {}",
  "",
  "    /**",
  "     * Reads the properties of an object outside {@code names}: each is judged by the reader of every pattern that its name",
  "     * matches, else by {@code other} when there is one. A name that nothing judges is refused when {@code closed}.",
  "     * The key __proto__ matches no pattern. The result holds the properties that a reader judged.",
  "     */",
  "    private static Map<String, JsonNode> patterned(JsonNode node, List<Judge> judges, Reader<?> other, boolean closed, String... names) throws Mismatch {",
  "        if (!node.isObject()) {",
  "            throw new Mismatch();",
  "        }",
  "        Map<String, JsonNode> values = new LinkedHashMap<>();",
  "        for (Map.Entry<String, JsonNode> property : node.properties()) {",
  "            String key = property.getKey();",
  "            if (List.of(names).contains(key)) {",
  "                continue;",
  "            }",
  '            boolean proto = key.equals("__proto__");',
  "            List<Reader<?>> judging = proto ? List.of() : judges.stream().filter(judge -> judge.pattern().matcher(key).find()).<Reader<?>>map(Judge::reader).toList();",
  "            if (judging.isEmpty()) {",
  "                if (closed) {",
  "                    throw new Mismatch();",
  "                }",
  "                if (other == null || proto) {",
  "                    continue;",
  "                }",
  "                judging = List.of(other);",
  "            }",
  "            for (Reader<?> reader : judging) {",
  "                judged(reader.read(property.getValue()));",
  "            }",
  "            values.put(key, property.getValue());",
  "        }",
  "        return values;",
  "    }",
];

const READ_NOT = [
  "    /** Reads {@code node} as it is, and refuses a node that {@code excluded} reads. */",
  "    private static JsonNode except(Reader<?> excluded, JsonNode node) throws Mismatch {",
  "        if (accepts(excluded, node)) {",
  "            throw new Mismatch();",
  "        }",
  "        return node;",
  "    }",
];

const READ_ONE_OF = [
  "    /** Reads {@code node} with the one of {@code members} that accepts it. The search for a second ends at the first one found. */",
  "    private static <T> T oneOf(JsonNode node, List<Reader<T>> members) throws Mismatch {",
  "        for (int first = 0; first < members.size(); first++) {",
  "            T value;",
  "            try {",
  "                value = meeting(members.get(first), node);",
  "            } catch (Mismatch refused) {",
  "                continue;",
  "            }",
  "            for (Reader<T> other : members.subList(first + 1, members.size())) {",
  "                if (accepts(other, node)) {",
  "                    throw new Mismatch();",
  "                }",
  "            }",
  "            return value;",
  "        }",
  "        throw new Mismatch();",
  "    }",
];

const READ_ACCEPTS = [
  "    private static boolean accepts(Reader<?> member, JsonNode node) {",
  "        try {",
  "            judged(member.read(node));",
  "            return true;",
  "        } catch (Mismatch refused) {",
  "            return false;",
  "        }",
  "    }",
];

const READ_CLOSED = [
  "    /** Refuses a node that is no object, and an object with a key outside {@code names}. */",
  "    private static void closed(JsonNode node, String... names) throws Mismatch {",
  "        if (node == null || !node.isObject()) {",
  "            throw new Mismatch();",
  "        }",
  "        for (Map.Entry<String, JsonNode> property : node.properties()) {",
  "            if (!List.of(names).contains(property.getKey())) {",
  "                throw new Mismatch();",
  "            }",
  "        }",
  "    }",
];

const READ_ANY = [
  "    /** Reads a value of any type as it is. */",
  "    static JsonNode any(JsonNode node) {",
  "        return node;",
  "    }",
];

const READ_ADDITIONAL = [
  "    /** Reads the properties of an object outside {@code names}, each with {@code reader}. The key __proto__ is left out. */",
  "    private static <T> Map<String, T> additional(JsonNode node, Reader<T> reader, String... names) throws Mismatch {",
  "        if (node == null || !node.isObject()) {",
  "            throw new Mismatch();",
  "        }",
  "        Map<String, T> values = new LinkedHashMap<>();",
  "        for (Map.Entry<String, JsonNode> property : node.properties()) {",
  "            if (!List.of(names).contains(property.getKey()) && !property.getKey().equals(\"__proto__\")) {",
  "                values.put(property.getKey(), reader.read(property.getValue()));",
  "            }",
  "        }",
  "        return values;",
  "    }",
];

const READ_OBJECT = [
  "    private static void object(JsonNode node) throws Mismatch {",
  "        if (node == null || !node.isObject()) {",
  "            throw new Mismatch();",
  "        }",
  "    }",
];

const READ_STRING = [
  "    /** Reads a string. A surrogate outside a pair is refused, as Pydantic refuses it. */",
  "    static String string(JsonNode node) throws Mismatch {",
  "        if (!node.isString()) {",
  "            throw new Mismatch();",
  "        }",
  "        String value = node.stringValue();",
  "        // A surrogate pair counts as one code point above the surrogate range.",
  "        if (value.codePoints().anyMatch(point -> point >= Character.MIN_SURROGATE && point <= Character.MAX_SURROGATE)) {",
  "            throw new Mismatch();",
  "        }",
  "        return value;",
  "    }",
];

const READ_BOOLEAN = [
  "    static Boolean bool(JsonNode node) throws Mismatch {",
  "        if (!node.isBoolean()) {",
  "            throw new Mismatch();",
  "        }",
  "        return node.booleanValue();",
  "    }",
];

const READ_INTEGER = [
  "    private static final BigDecimal MAX_INTEGER = BigDecimal.valueOf(9007199254740991L);",
  "",
  "    /** Reads a number without a fraction whose absolute value is at most 9007199254740991. */",
  "    static Long integer(JsonNode node) throws Mismatch {",
  "        if (!node.isNumber()) {",
  "            throw new Mismatch();",
  "        }",
  "        BigDecimal value;",
  "        try {",
  "            value = node.decimalValue();",
  "        } catch (RuntimeException notFinite) {",
  "            throw new Mismatch();",
  "        }",
  "        if (value.abs().compareTo(MAX_INTEGER) > 0) {",
  "            throw new Mismatch();",
  "        }",
  "        if (value.stripTrailingZeros().scale() > 0) {",
  "            throw new Mismatch();",
  "        }",
  "        return value.longValueExact();",
  "    }",
];

const READ_INTEGER64 = [
  "    /** Reads a number without a fraction that a long holds. */",
  "    static Long integer64(JsonNode node) throws Mismatch {",
  "        if (!node.isNumber()) {",
  "            throw new Mismatch();",
  "        }",
  "        try {",
  "            return node.decimalValue().longValueExact();",
  "        } catch (RuntimeException notLong) {",
  "            throw new Mismatch();",
  "        }",
  "    }",
];

const READ_NUMBER = [
  "    /** Reads a number as a finite double. */",
  "    static Double number(JsonNode node) throws Mismatch {",
  "        if (!node.isNumber()) {",
  "            throw new Mismatch();",
  "        }",
  "        double value;",
  "        try {",
  "            value = node.doubleValue();",
  "        } catch (RuntimeException outOfRange) {",
  "            throw new Mismatch();",
  "        }",
  "        if (!Double.isFinite(value)) {",
  "            throw new Mismatch();",
  "        }",
  "        return value;",
  "    }",
];

const READ_ARRAY = [
  "    private static <T> List<T> array(JsonNode node, Reader<T> reader) throws Mismatch {",
  "        if (!node.isArray()) {",
  "            throw new Mismatch();",
  "        }",
  "        List<T> values = new ArrayList<>();",
  "        for (JsonNode element : node.values()) {",
  "            values.add(reader.read(element));",
  "        }",
  "        return values;",
  "    }",
];

/** The record options of an object whose `additionalProperties` is `judged`: closed for `false`, else the schema of the other properties. */
const objectOptions = (schema: ObjectSchema) => {
  const judged = schema.additionalProperties;
  return {
    closed: judged === false,
    // With patterns, one map holds the properties that a pattern or `additionalProperties` judges.
    ...(schema.patternProperties
      ? { patterns: { entries: schema.patternProperties, ...(judged ? { other: judged } : {}) } }
      : judged
        ? { additional: judged }
        : {}),
    ...(schema.minProperties === undefined ? {} : { minProperties: schema.minProperties }),
    ...(schema.maxProperties === undefined ? {} : { maxProperties: schema.maxProperties }),
  };
};

/** The types of the schemas at or under the input items of `spec`. */
const inputTypes = (spec: Spec): Set<Schema["type"]> => new Set(spec.items.flatMap((item) => schemasOf(item.schema)).map((schema) => schema.type));

/** The first line of a generated file. A file of a platform run names the platform. */
function header(spec: Spec, platform?: Platform): string {
  return `// Generated by apitool from the spec of ${spec.endpoint}${platform === undefined ? "" : ` for ${platform}`}. Do not edit.`;
}

/** The accessor chain of an item directly under a location, from the `Input` record. */
function itemAccessors(spec: Spec): Map<string, string> {
  const accessors = new Map<string, string>();
  for (const location of spec.locations) {
    const names = new Names();
    for (const item of spec.items) {
      if (item.location === location) accessors.set(item.name, `input.${location}().${names.take(lowerCamel(item.name))}()`);
    }
  }
  return accessors;
}

function rulesCheck(spec: Spec): string[] {
  const accessors = itemAccessors(spec);
  const lines = ["    /** Returns whether {@code input} meets every rule between items. */", "    private static boolean meetsRules(Input input) {"];
  for (const rule of spec.rules) {
    const when = rule.when.map(({ item, value, present }) => {
      const accessor = accessors.get(item) as string;
      const schema = spec.items.find((candidate) => candidate.name === item)?.schema as Schema;
      if (present !== undefined) return `${accessor} ${present ? "!=" : "=="} null`;
      if (typeof value === "string") return `${quote(value)}.equals(${accessor})`;
      if (typeof value === "boolean") return `Boolean.${value ? "TRUE" : "FALSE"}.equals(${accessor})`;
      return `${accessor} != null && ${accessor} == ${schema.type === "integer" ? `${value}L` : double(value)}`;
    });
    const then = [...rule.require.map((name) => `${accessors.get(name)} != null`), ...rule.forbid.map((name) => `${accessors.get(name)} == null`)];
    lines.push(`        if (${when.join(" && ")} && !(${then.join(" && ")})) {`);
    lines.push("            return false;");
    lines.push("        }");
  }
  lines.push(
    "        return true;",
    "    }",
    "",
    ...constraintAnnotation("Rules", "The input meets every rule between items.", [], "ElementType.TYPE", "must meet the rules between items"),
    "",
    "    /** Decides {@link Rules}. */",
    "    public static final class RulesCheck implements ConstraintValidator<Rules, Input> {",
    "        @Override",
    "        public boolean isValid(Input input, ConstraintValidatorContext context) {",
    "            return meetsRules(input);",
    "        }",
    "    }",
  );
  return lines;
}

/**
 * Declares the records of the Input and of the Output data types, in the order that assigns their names.
 * The validator file and the test class both call it, so that they use the same names.
 * `outputs` maps each target of `outputRows` to the record that holds it.
 */
function declareTypes(spec: Spec, owner: string) {
  const types = new Types(owner);
  const hasRules = spec.rules.length > 0;

  types.nameDefinitions(spec.definitions ?? []);
  for (const definition of spec.definitions ?? []) types.define(definition);
  const definitionRecords = types.records.splice(0);

  const locationProperties = spec.locations.map((location) => {
    // The item `$root` is the body itself: the component `body` has the schema of the item.
    const root = location === "body" ? rootItem(spec) : undefined;
    if (root) {
      const schema = refersToItself(root.schema) ? { ...root.schema } : root.schema;
      if (schema !== root.schema) types.limited.add(schema);
      return { name: location, schema };
    }
    const items = spec.items.filter((item) => item.location === location).map((item) => {
      // A copy tells the item from the other places that share the schema of a definition.
      const schema = refersToItself(item.schema) ? { ...item.schema } : item.schema;
      if (schema !== item.schema) types.limited.add(schema);
      return { name: item.name, schema, required: item.required };
    });
    return {
      name: location,
      schema: {
        type: "object" as const,
        properties: items.map(({ name, schema }) => ({ name, schema })),
        required: items.filter((item) => item.required).map((item) => item.name),
      },
    };
  });
  const inputSchema: Schema = { type: "object", properties: locationProperties, required: spec.locations };
  types.record(["Input"], locationProperties, spec.locations, "read", {
    name: "Input",
    doc: "The input of the endpoint: each location with its items.",
    classAnnotations: hasRules ? ["    @Rules"] : [],
  });
  const inputRecords = types.records.splice(0);
  const inputUses = { ...types.uses };

  const outputs = new Map<string, { name: string; schema: Schema }>();
  const output = (target: string, name: string, doc: string, def: ResponseDef): void => {
    const schema = def.schema;
    // The callback of a binary response returns `byte[]`, which needs no record.
    if (schema === undefined || bodyForm(def) === "binary") return;
    outputs.set(target, { name, schema });
    if (schema.type === "object") {
      types.record([name], schema.properties, schema.required, "write", { name, doc, ...objectOptions(schema) });
    } else {
      types.record([name], [{ name: "value", schema }], ["value"], "write", { name, doc, wrapped: true });
    }
  };
  output("accepted", "Accepted", `The response body of status ${spec.output.accepted.status} for an accepted input.`, spec.output.accepted);
  output("rejected", "Rejected", `The response body of status ${spec.output.rejected.status} for a rejected input.`, spec.output.rejected);
  const responses: Array<{ target: string; record: string }> = [];
  for (const rule of spec.rules) {
    if (!rule.response) continue;
    const stem = upperCamel(rule.id);
    const name = types.reserve(`${/^[A-Za-z]/.test(stem) ? stem : `Rule${stem}`}Response`);
    responses.push({ target: `rule:${rule.id}`, record: name });
    output(`rule:${rule.id}`, name, `The response body of status ${rule.response.status} for a violation of a rule.`, rule.response);
  }
  for (const other of spec.output.others) {
    const name = types.reserve(`${camelName(other.name)}Response`);
    responses.push({ target: other.name, record: name });
    output(other.name, name, `The response body of the response ${other.name}, status ${other.status}.`, other);
  }
  const outputRecords = types.records.splice(0);
  types.finish();
  // The reply types, where a service returns a reply, take their names after every record, so that no record name changes.
  const replies = new Map<string, string>();
  if (hasReplies(spec)) {
    const stem = (target: string): string => (responses.find((entry) => entry.target === target)?.record ?? "").replace(/Response\d*$/, "");
    replies.set("", types.reserve("Reply"));
    replies.set("accepted", types.reserve("AcceptedReply"));
    replies.set("rejected", types.reserve("RejectedReply"));
    for (const other of spec.output.others) replies.set(other.name, types.reserve(`${stem(other.name)}Reply`));
    for (const rule of spec.rules) if (rule.response) replies.set(`rule:${rule.id}`, types.reserve(`${stem(`rule:${rule.id}`)}Reply`));
  }
  return { types, inputSchema, inputRecords, definitionRecords, inputUses, outputRecords, outputs, responses, replies };
}

/** Whether the validator of `spec` has the `bool` reader, the `integer` reader and the `integer64` reader. */
function readersOf(spec: Spec): { bool: boolean; integer: boolean; integer64: boolean; number: boolean } {
  const schemas = spec.items.flatMap((item) => schemasOf(item.schema));
  const integers = schemas.filter((schema) => schema.type === "integer");
  return { bool: schemas.some((schema) => schema.type === "boolean"), number: schemas.some((schema) => schema.type === "number"), integer: integers.some((schema) => !isInt64(schema)), integer64: integers.some(isInt64) };
}

function validatorFile(spec: Spec, platform: Platform | undefined): GeneratedFile {
  const owner = `${className(spec.endpoint)}Validator`;
  const hasRules = spec.rules.length > 0;
  const { types, inputRecords, definitionRecords, inputUses, outputRecords } = declareTypes(spec, owner);
  const reasons = reasonCode(spec, owner);
  const needs = reasons.needs;
  const request = platform === undefined ? undefined : requestCode(spec, platform);

  const uses = types.uses;
  const reached = inputTypes(spec);
  const needsString = reached.has("string");
  const { bool: needsBoolean, integer: needsInteger, integer64: needsInteger64 } = readersOf(spec);
  const needsNumber = reached.has("number");
  const needsArray = reached.has("array");
  const customConstraint = uses.unique || uses.oneOfIntegers || uses.oneOfNumbers || uses.oneOf || uses.matches || uses.date || uses.uuid || uses.multiple || uses.decimalMultiple || uses.wellFormed || uses.finite || hasRules;
  // The reasons call the checks of the formats and of the levels, which no constraint annotation may call.
  const isDate = uses.date || needs.has("format.date") || needs.has("format.date-time");
  const isDateTime = uses.dateTime || needs.has("format.date-time");
  const uuid = uses.uuid || needs.has("format.uuid");
  const levels = inputUses.levels || spec.items.some((item) => refersToItself(item.schema));

  const imports = new Set<string>([...types.imports, ...reasons.imports, ...(request?.imports ?? [])]);
  for (const name of ["jakarta.validation.Validation", "jakarta.validation.ValidationException", "jakarta.validation.Validator", "tools.jackson.databind.JsonNode"]) imports.add(name);
  imports.add("jakarta.validation.MessageInterpolator");
  imports.add("java.util.Locale");
  imports.add("java.util.List");
  if (platform !== undefined) for (const name of MAPPER_IMPORTS) imports.add(name);
  else if (spec.items.length > 0) imports.add("tools.jackson.databind.ObjectMapper");
  if (customConstraint) {
    for (const name of ["Constraint", "ConstraintValidator", "ConstraintValidatorContext", "Payload"]) imports.add(`jakarta.validation.${name}`);
    for (const name of ["Documented", "ElementType", "Retention", "RetentionPolicy", "Target"]) imports.add(`java.lang.annotation.${name}`);
  }
  if (needsInteger || uses.decimalMultiple) imports.add("java.math.BigDecimal");
  if (inputUses.closed || uses.map) imports.add("java.util.Map");
  if (inputUses.additional || inputUses.patterned) imports.add("java.util.LinkedHashMap");
  if (needsArray) imports.add("java.util.ArrayList");
  if (uses.oneOf) imports.add("java.util.Set");
  if (uses.oneOfIntegers) imports.add("java.util.stream.LongStream");
  if (uses.oneOfNumbers) imports.add("java.util.stream.DoubleStream");
  if (uses.matches || isDate || uuid || inputUses.patterned) imports.add("java.util.regex.Pattern");
  if (isDate) imports.add("java.util.regex.Matcher");

  const w = new CodeWriter();
  w.line(header(spec, platform));
  w.line(`package ${PACKAGE};`);
  w.line();
  for (const name of [...imports].sort()) w.line(`import ${name};`);
  w.line();
  w.line(`/** The validator of the input of ${spec.endpoint} and the data types of its output. */`);
  w.line(`public final class ${owner} {`);
  if (platform !== undefined) w.block([...REQUEST_MAPPER, ""]);
  else if (spec.items.length > 0) w.block(["    private static final ObjectMapper MAPPER = new ObjectMapper();", ""]);
  w.line("    private static final Validator VALIDATOR =");
  w.line("        Validation.byDefaultProvider()");
  w.line("            .configure()");
  w.line("            .messageInterpolator(new PlainMessages())");
  w.line("            .buildValidatorFactory()");
  w.line("            .getValidator();");
  w.line();
  w.line(`    private ${owner}() {}`);
  w.line();
  w.block([
    "    /** Signals an input that the spec rejects, with the reasons of the rejection. */",
    "    public static final class InvalidInputException extends ValidationException {",
    "        private static final long serialVersionUID = 1L;",
    "",
    "        private final List<String> reasons;",
    "",
    "        InvalidInputException(List<String> reasons) {",
    '            super(String.join(", ", reasons));',
    "            this.reasons = List.copyOf(reasons);",
    "        }",
    "",
    "        /** Returns the reasons in the order of the spec, such as {@code minimum:age}, {@code required:plan} or {@code rule:<id>}. */",
    "        public List<String> reasons() {",
    "            return reasons;",
    "        }",
    "    }",
    "",
    "    /**",
    "     * Returns {@code input} as {@code Input}.",
    "     *",
    "     * @param input each location with its items, as JSON",
    "     * @throws InvalidInputException when the spec rejects {@code input}, with every reason of the rejection",
    "     */",
    "    public static Input check(JsonNode input) {",
    "        List<String> found = reasonsOf(input);",
    "        if (!found.isEmpty()) {",
    "            throw new InvalidInputException(found);",
    "        }",
    "        return typed(input);",
    "    }",
    "",
    "    /** Reads {@code input} as {@code Input} and judges the constraints of the records; null for an input that they reject. */",
    "    static Input typed(JsonNode input) {",
    "        Input value;",
    "        try {",
    "            value = readInput(input);",
    "        } catch (Mismatch mismatch) {",
    "            return null;",
    "        }",
    "        return VALIDATOR.validate(value).isEmpty() ? value : null;",
    "    }",
  ]);
  const section = (lines: string[]): void => {
    w.line();
    w.block(lines);
  };
  if (request !== undefined) section(request.validate);
  for (const block of reasons.blocks) section(block);
  section(PLAIN_MESSAGES);
  for (const record of [...inputRecords, ...definitionRecords]) section(record);
  for (const reader of types.readers) section(reader);
  const constraint = (name: keyof typeof CONSTRAINTS, used: boolean): void => {
    if (used) section(CONSTRAINTS[name]);
  };
  section(READ_HELPERS);
  if (inputUses.required) section(READ_REQUIRED);
  if (inputUses.optional) section(READ_OPTIONAL);
  if (levels) section(READ_LEVELS);
  if (inputUses.meeting || inputUses.judged) section(READ_JUDGED);
  if (inputUses.meeting) section(READ_MEETING);
  if (inputUses.readAnyOf) section(READ_ANY_OF);
  if (inputUses.readOneOf) section(READ_ONE_OF);
  if (inputUses.readOneOf || inputUses.not) section(READ_ACCEPTS);
  if (inputUses.not) section(READ_NOT);
  if (inputUses.nullable) section(READ_NULLABLE);
  if (inputUses.any) section(READ_ANY);
  if (inputUses.bounded) section(READ_BOUNDED);
  if (inputUses.closed) section(READ_CLOSED);
  if (inputUses.additional) section(READ_ADDITIONAL);
  if (inputUses.patterned) section(READ_PATTERNED);
  if (inputUses.emptyObject) section(READ_OBJECT);
  if (needsString) section(READ_STRING);
  if (needsBoolean) section(READ_BOOLEAN);
  if (needsInteger) section(READ_INTEGER);
  if (needsInteger64) section(READ_INTEGER64);
  if (needsNumber) section(READ_NUMBER);
  if (needsArray) section(READ_ARRAY);
  if (hasRules) section(rulesCheck(spec));
  constraint("wellFormed", uses.wellFormed);
  constraint("finite", uses.finite);
  constraint("oneOf", uses.oneOf);
  constraint("matches", uses.matches);
  constraint("date", isDate);
  constraint("dateFormat", uses.date);
  constraint("isDateTime", isDateTime);
  constraint("dateTime", uses.dateTime);
  constraint("uuidPattern", uuid);
  constraint("uuid", uses.uuid);
  constraint("unique", uses.unique);
  constraint("oneOfIntegers", uses.oneOfIntegers);
  constraint("oneOfNumbers", uses.oneOfNumbers);
  constraint("multiple", uses.multiple);
  constraint("decimalMultiple", uses.decimalMultiple);
  for (const record of outputRecords) section(record);
  if (request !== undefined) for (const block of request.members) section(block);
  w.line("}");
  return w.file(`main/java/${PACKAGE_PATH}/${owner}.java`);
}

const long = (value: Num): string => `${value}L`;

function double(value: Num): string {
  const text = String(value);
  return /^-?[0-9]+$/.test(text) ? `${text}.0` : text;
}

/** The expression of a `Gen` of the test class for `gen`. Lines after the first are indented from `indent`. */
function generator(gen: Gen, indent: string): string {
  switch (gen.g) {
    case "int":
      return gen.plus
        ? `integers(${long(gen.min)}, ${long(gen.max)}, ${long(gen.times)}, ${long(gen.plus[0])}, ${long(gen.plus[1])})`
        : `integers(${long(gen.min)}, ${long(gen.max)}, ${long(gen.times)})`;
    case "double":
      return `doubles(${gen.min === undefined ? "-Double.MAX_VALUE" : double(gen.min)}, ${gen.max === undefined ? "Double.MAX_VALUE" : double(gen.max)})`;
    case "decimal":
      return `decimals(${long(gen.min)}, ${long(gen.max)}, ${long(gen.mantissa)}, ${gen.scale}, ${gen.odd === true})`;
    case "string":
      return `strings(${int(gen.minLength)}, ${int(gen.maxLength ?? gen.minLength + 10)})`;
    case "notIn":
      return `notIn(${gen.members.map(quote).join(", ")})`;
    case "const":
      return `constant(${quote(toText(gen.value))})`;
    case "oneOf":
      return `oneOf(${gen.values.map((value: Json) => quote(toText(value))).join(", ")})`;
    case "date":
      return "dates()";
    case "dateTime":
      return "dateTimes()";
    case "uuid":
      return "uuids()";
    case "bool":
      return "booleans()";
    case "array": {
      const sizes = `${int(gen.minLength)}, ${int(gen.maxLength ?? gen.minLength + 5)}`;
      const item = generator(gen.item, indent);
      if (gen.unique) return `uniqueArrays(${item}, ${sizes})`;
      return gen.head ? `arrays(${generator(gen.head, indent)}, ${item}, ${sizes})` : `arrays(${item}, ${sizes})`;
    }
    case "object": {
      if (gen.fields.length === 0) return "objects()";
      const fields = gen.fields.map((field) => `${indent}    field(${quote(field.name)}, ${generator(field.gen, `${indent}    `)}, ${field.required})`);
      return `objects(\n${fields.join(",\n")})`;
    }
  }
}

const BETWEEN = [
  "    private static long between(Random random, long min, long max) {",
  "        return min + random.nextLong(max - min + 1);",
  "    }",
];

/** The draw of a range of 2^63 values or more, whose size overflows a long. */
const BETWEEN_WIDE = [
  "    private static long between(Random random, long min, long max) {",
  "        long span = max - min + 1;",
  "        if (span > 0) {",
  "            return min + random.nextLong(span);",
  "        }",
  "        long value;",
  "        do {",
  "            value = random.nextLong();",
  "        } while (value < min || value > max);",
  "        return value;",
  "    }",
];

const TEST_HELPERS = (wide: boolean): string[] => [
  "    @FunctionalInterface",
  "    private interface Gen {",
  "        JsonNode next(Random random);",
  "    }",
  "",
  "    private record Field(String name, Gen gen, boolean required) {}",
  "",
  "    private static JsonNode json(String text) {",
  "        return MAPPER.readTree(text);",
  "    }",
  "",
  "@@between",
  "    private static Gen integers(long min, long max, long times) {",
  "        return random -> NODES.numberNode(between(random, min, max) * times);",
  "    }",
  "",
  "    private static Gen integers(long min, long max, long times, long plusMin, long plusMax) {",
  "        return random -> NODES.numberNode(between(random, min, max) * times + between(random, plusMin, plusMax));",
  "    }",
  "",
  "    private static Gen doubles(double min, double max) {",
  "        return random -> {",
  "            int edge = random.nextInt(8);",
  "            if (edge == 0) {",
  "                return NODES.numberNode(min);",
  "            }",
  "            if (edge == 1) {",
  "                return NODES.numberNode(max);",
  "            }",
  "            double share = random.nextDouble();",
  "            return NODES.numberNode(Math.min(max, Math.max(min, min * (1 - share) + max * share)));",
  "        };",
  "    }",
  "",
  "    private static Gen decimals(long min, long max, long mantissa, int scale, boolean odd) {",
  "        return random -> {",
  "            long k = between(random, min, max);",
  "            BigInteger unscaled = BigInteger.valueOf(odd ? 2 * k + 1 : k).multiply(BigInteger.valueOf(mantissa));",
  "            return NODES.numberNode(new BigDecimal(unscaled, scale).doubleValue());",
  "        };",
  "    }",
  "",
  "    private static String text(Random random, String alphabet, int min, int max) {",
  "        int[] letters = alphabet.codePoints().toArray();",
  "        StringBuilder builder = new StringBuilder();",
  "        long length = between(random, min, max);",
  "        for (long i = 0; i < length; i++) {",
  "            builder.appendCodePoint(letters[random.nextInt(letters.length)]);",
  "        }",
  "        return builder.toString();",
  "    }",
  "",
  "    private static Gen strings(int min, int max) {",
  "        return random -> NODES.stringNode(text(random, LETTERS, min, max));",
  "    }",
  "",
  "    private static Gen notIn(String... members) {",
  "        List<String> known = List.of(members);",
  "        return random -> {",
  "            String candidate = text(random, LETTERS, 0, 10);",
  "            while (known.contains(candidate)) {",
  '                candidate += "_";',
  "            }",
  "            return NODES.stringNode(candidate);",
  "        };",
  "    }",
  "",
  "    private static Gen constant(String text) {",
  "        JsonNode node = json(text);",
  "        return random -> node;",
  "    }",
  "",
  "    private static Gen oneOf(String... texts) {",
  "        List<JsonNode> nodes = Stream.of(texts).map(text -> json(text)).toList();",
  "        return random -> nodes.get(random.nextInt(nodes.size()));",
  "    }",
  "",
  "    private static String date(Random random) {",
  '        return String.format(Locale.ROOT, "%04d-%02d-%02d", random.nextInt(10000), 1 + random.nextInt(12), 1 + random.nextInt(28));',
  "    }",
  "",
  "    private static Gen dates() {",
  "        return random -> NODES.stringNode(date(random));",
  "    }",
  "",
  "    private static Gen dateTimes() {",
  "        return random -> {",
  '            String time = String.format(Locale.ROOT, "T%02d:%02d:%02d", random.nextInt(24), random.nextInt(60), random.nextInt(60));',
  '            String fraction = random.nextBoolean() ? "" : "." + text(random, "0123456789", 1, 9);',
  "            String offset =",
  "                random.nextBoolean()",
  '                    ? "Z"',
  '                    : String.format(Locale.ROOT, "%s%02d:%02d", random.nextBoolean() ? "+" : "-", random.nextInt(24), random.nextInt(60));',
  "            return NODES.stringNode(date(random) + time + fraction + offset);",
  "        };",
  "    }",
  "",
  "    private static Gen uuids() {",
  "        return random ->",
  "            NODES.stringNode(",
  "                Stream.of(8, 4, 4, 4, 12)",
  '                    .map(length -> text(random, "0123456789abcdefABCDEF", length, length))',
  '                    .collect(Collectors.joining("-")));',
  "    }",
  "",
  "    private static Gen booleans() {",
  "        return random -> NODES.booleanNode(random.nextBoolean());",
  "    }",
  "",
  "    private static Gen arrays(Gen item, int min, int max) {",
  "        return random -> {",
  "            ArrayNode array = NODES.arrayNode();",
  "            long size = between(random, min, max);",
  "            for (long i = 0; i < size; i++) {",
  "                array.add(item.next(random));",
  "            }",
  "            return array;",
  "        };",
  "    }",
  "",
  "    private static Gen arrays(Gen head, Gen item, int min, int max) {",
  "        Gen rest = arrays(item, min, max);",
  "        return random -> {",
  "            ArrayNode array = NODES.arrayNode();",
  "            array.add(head.next(random));",
  "            array.addAll((ArrayNode) rest.next(random));",
  "            return array;",
  "        };",
  "    }",
  "",
  "    private static Field field(String name, Gen gen, boolean required) {",
  "        return new Field(name, gen, required);",
  "    }",
  "",
  "    private static Gen objects(Field... fields) {",
  "        return random -> {",
  "            ObjectNode object = NODES.objectNode();",
  "            for (Field field : fields) {",
  "                if (field.required() || random.nextBoolean()) {",
  "                    object.set(field.name(), field.gen().next(random));",
  "                }",
  "            }",
  "            return object;",
  "        };",
  "    }",
  "",
  "    private static JsonNode withItem(JsonNode input, String location, String name, JsonNode value) {",
  "        ObjectNode changed = (ObjectNode) input.deepCopy();",
  "        ((ObjectNode) changed.get(location)).set(name, value);",
  "        return changed;",
  "    }",
  "",
  "    private static JsonNode withoutItem(JsonNode input, String location, String name) {",
  "        ObjectNode changed = (ObjectNode) input.deepCopy();",
  "        ((ObjectNode) changed.get(location)).remove(name);",
  "        return changed;",
  "    }",
  "",
  "    private static boolean isString(JsonNode node, String value) {",
  "        return node != null && node.isString() && node.stringValue().equals(value);",
  "    }",
  "",
  "    private static boolean isNumber(JsonNode node, double value) {",
  "        return node != null && node.isNumber() && node.doubleValue() == value;",
  "    }",
  "",
  "    private static boolean isBoolean(JsonNode node, boolean value) {",
  "        return node != null && node.isBoolean() && node.booleanValue() == value;",
  "    }",
].flatMap((line) => (line === "@@between" ? [...(wide ? BETWEEN_WIDE : BETWEEN), ""] : [line]));

const UNIQUE_HELPERS = [
  "",
  "    /** An array is shorter than its drawn size where the items have fewer values. */",
  "    private static Gen uniqueArrays(Gen item, int min, int max) {",
  "        return random -> {",
  "            ArrayNode array = NODES.arrayNode();",
  "            List<String> seen = new java.util.ArrayList<>();",
  "            long size = between(random, min, max);",
  "            for (int tries = 0; array.size() < size && tries < 1000; tries++) {",
  "                JsonNode next = item.next(random);",
  "                String key = next.isNumber() ? Double.toString(next.doubleValue() + 0.0) : next.toString();",
  "                if (!seen.contains(key)) {",
  "                    seen.add(key);",
  "                    array.add(next);",
  "                }",
  "            }",
  "            return array;",
  "        };",
  "    }",
];

/**
 * The Java expression that builds `value`, a value of `schema` whose records are declared under `path`. A schema of a
 * definition builds the record of the definition, unless `top` says that `path` is the record of a response.
 */
function construct(value: Json, schema: Schema, path: string[], types: Types, owner: string, top = false): string {
  const record = (recordPath: string[]): string => `${owner}.${types.byPath.get(JSON.stringify(recordPath)) as string}`;
  const mismatch = (): Error => new Error(`value ${toText(value)} does not fit the ${schema.type} schema`);
  if (value === null && schema.nullable) return "null";
  if (schema.definition !== undefined && !top) {
    const { name, wrapped } = types.defined.get(schema.definition) as Defined;
    const inside = ["#", schema.definition];
    if (!wrapped) return construct(value, schema, inside, types, owner, true);
    return `new ${owner}.${name}(${construct(value, schema, [...inside, "value"], types, owner, true)})`;
  }
  switch (schema.type) {
    case "any":
      return `json(${quote(toText(value))})`;
    case "string":
      if (typeof value !== "string") throw mismatch();
      return quote(value);
    case "integer":
      if (typeof value !== "number" && typeof value !== "bigint") throw mismatch();
      // The exact value of the double: `String` would round a value above 2^53 to its shortest digits.
      return `${BigInt(value)}L`;
    case "number":
      if (typeof value !== "number") throw mismatch();
      return double(value);
    case "boolean":
      if (typeof value !== "boolean") throw mismatch();
      return String(value);
    case "array": {
      if (!Array.isArray(value)) throw mismatch();
      const items = value.map((item) => construct(item, schema.items, [...path, "item"], types, owner));
      // `List.of` refuses a null element.
      if (!items.includes("null")) return `List.of(${items.join(", ")})`;
      return items.length === 1 ? "java.util.Collections.singletonList(null)" : `java.util.Arrays.asList(${items.join(", ")})`;
    }
    case "object": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) throw mismatch();
      const own = value as { [key: string]: Json };
      const components = schema.properties.map((property) =>
        Object.hasOwn(own, property.name) ? construct(own[property.name] as Json, property.schema, [...path, property.name], types, owner) : "null",
      );
      const judged = schema.additionalProperties;
      if (schema.patternProperties) {
        const others = Object.keys(own).filter((key) => !schema.properties.some((property) => property.name === key));
        components.push(`java.util.Map.of(${others.map((key) => `${quote(key)}, json(${quote(toText(own[key]))})`).join(", ")})`);
      } else if (judged) {
        const others = Object.keys(own).filter((key) => !schema.properties.some((property) => property.name === key));
        const pairs = others.map((key) => `${quote(key)}, ${construct(own[key] as Json, judged, [...path, "additional"], types, owner)}`);
        // `Map.of` refuses a null value, and the rows give an object one undeclared property.
        components.push(pairs.length === 1 ? `java.util.Collections.singletonMap(${pairs[0] as string})` : `java.util.Map.of(${pairs.join(", ")})`);
      }
      return `new ${record(path)}(${components.join(", ")})`;
    }
    case "anyOf":
    case "oneOf": {
      const index = memberFor(value, schema) as number;
      const member = schema.members[index] as Schema;
      const memberPath = [...path, `member${index + 1}`];
      // A reference to an object definition is the record of the definition, and an object written in place is a record of the interface.
      if (member.type === "object") return construct(value, member, memberPath, types, owner);
      return `new ${record(memberPath)}(${construct(value, member, [...memberPath, "value"], types, owner)})`;
    }
  }
}

/**
 * The place of the member whose record holds `value`: the one that gives the verdict of the union. Where the union rejects
 * `value`, a member that rejects it and whose Java types hold it. `undefined` where no record of one member can give the
 * verdict, as for a value that 2 members of a `oneOf` accept.
 */
function memberFor(value: Json, schema: UnionSchema): number | undefined {
  const places = schema.members.map((_, index) => index);
  const accepts = (index: number): boolean => findViolation(schema.members[index] as Schema, value) === null;
  const holds = (index: number): boolean => fits(value, schema.members[index] as Schema);
  const chosen =
    findViolation(schema, value) !== null
      ? places.find((index) => !accepts(index) && holds(index))
      : schema.discriminator === undefined
        ? places.find(accepts)
        : schema.discriminator.mapping.find(({ key }) => key === (value as { [key: string]: Json })[schema.discriminator?.propertyName as string])?.member;
  return chosen !== undefined && (findViolation(schema, value) !== null || holds(chosen)) ? chosen : undefined;
}

/** Whether a generator draws from a range of 2^63 values or more. */
function isWide(gen: Gen): boolean {
  if (gen.g === "int") return BigInt(gen.max) - BigInt(gen.min) >= INT64_MAX;
  if (gen.g === "array") return isWide(gen.item) || (gen.head !== undefined && isWide(gen.head));
  if (gen.g === "object") return gen.fields.some((field) => isWide(field.gen));
  return false;
}

function usesUnique(gen: Gen): boolean {
  if (gen.g === "array") return gen.unique === true || usesUnique(gen.item);
  if (gen.g === "object") return gen.fields.some((field) => usesUnique(field.gen));
  return false;
}

const MAX_LONG = 9223372036854775807n;

/** Whether the Java types of a record can hold `value` as a value of `schema`: `construct` then writes it as it is. */
function fits(value: Json, schema: Schema): boolean {
  if (value === null && schema.nullable) return true;
  switch (schema.type) {
    case "any":
      // The node of a response is not judged by the schema under `not`, so only a value that meets it is held.
      return schema.not === undefined || findViolation(schema, value) === null;
    case "string":
      return typeof value === "string";
    case "integer":
      if (isInt64(schema)) return (typeof value === "bigint" || (typeof value === "number" && Number.isInteger(value))) && BigInt(value) <= INT64_MAX && BigInt(value) >= INT64_MIN;
      return typeof value === "number" && Number.isInteger(value) && BigInt(value) <= MAX_LONG && BigInt(value) >= -MAX_LONG;
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "array":
      return Array.isArray(value) && value.every((item) => fits(item, schema.items));
    case "object": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
      const own = value as { [key: string]: Json };
      // A record holds null for a missing component, which a required nullable property cannot tell from the value null.
      if (schema.properties.some((property) => property.schema.nullable && schema.required.includes(property.name) && !Object.hasOwn(own, property.name))) return false;
      // A record neither counts properties nor judges the properties of a pattern, so only a value that meets them is held.
      const counted = schema.patternProperties !== undefined || schema.minProperties !== undefined || schema.maxProperties !== undefined;
      if (counted && findViolation(schema, value) !== null) return false;
      const judged = schema.additionalProperties;
      return Object.keys(own).every((key) => {
        const property = schema.properties.find((candidate) => candidate.name === key);
        if (property !== undefined) return fits(own[key] as Json, property.schema);
        // A record that a mapper fills holds the key `__proto__` as it holds the other keys.
        if (key === "__proto__") return false;
        if (schema.patternProperties?.some(({ pattern }) => compilePattern(pattern).test(key))) return true;
        if (judged === undefined || judged === false) return false;
        return schema.patternProperties !== undefined || fits(own[key] as Json, judged);
      });
    }
    case "anyOf":
    case "oneOf":
      return memberFor(value, schema) !== undefined;
  }
}

/** The Output rows that Java types can hold, each with the expression that builds its record. */
/** javac refuses a string constant over 65535 bytes and a method over 64 KB: a longer expression is left out. */
const MAX_EXPRESSION = 8000;
/** The number of Output cases one method of the test class lists, for the same limit. */
const CASES_PER_METHOD = 500;

function outputCases(spec: Spec, owner: string, declared: ReturnType<typeof declareTypes>): Array<{ id: string; accepted: boolean; expression: string }> {
  const { types, outputs } = declared;
  const cases: Array<{ id: string; accepted: boolean; expression: string }> = [];
  for (const row of outputRows(spec)) {
    const { name, schema } = outputs.get(row.target) as { name: string; schema: Schema };
    if (!fits(row.value, schema)) continue;
    const expression =
      schema.type === "object"
        ? construct(row.value, schema, [name], types, owner, true)
        : `new ${owner}.${name}(${construct(row.value, schema, [name, "value"], types, owner)})`;
    if (expression.length <= MAX_EXPRESSION) cases.push({ id: row.id, accepted: row.expected === "accept", expression });
  }
  return cases;
}

/** The places of `value` that its readers give a value: each path with the kind of the value there, and the member of a union that holds it. */
function placesOf(value: Json, schema: Schema, path: string): string[] {
  if (value === null && schema.nullable) return [`${path}:null`];
  switch (schema.type) {
    case "object": {
      const own = value as { [key: string]: Json };
      return Object.keys(own).flatMap((key) => {
        const property = schema.properties.find((candidate) => candidate.name === key);
        const judged = property?.schema ?? (typeof schema.additionalProperties === "object" ? schema.additionalProperties : undefined);
        return [`${path}.${property === undefined ? "*" : key}`, ...(judged === undefined ? [] : placesOf(own[key] as Json, judged, `${path}.${property === undefined ? "*" : key}`))];
      });
    }
    case "array":
      return [`${path}[]`, ...(value as Json[]).flatMap((item) => placesOf(item, schema.items, `${path}[]`))];
    case "anyOf":
    case "oneOf": {
      const index = memberFor(value, schema) as number;
      return [`${path}:member${index}`, ...placesOf(value, schema.members[index] as Schema, `${path}:member${index}`)];
    }
    default:
      return [`${path}:${typeof value}`];
  }
}

/** `value` without the properties of an object that no schema judges: the reading leaves them out of the record. */
function declaredOnly(value: Json, schema: Schema): Json {
  if (schema.type === "array" && Array.isArray(value)) return value.map((item) => declaredOnly(item, schema.items));
  if (schema.type !== "object" || typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const judged = schema.additionalProperties !== undefined || schema.patternProperties !== undefined;
  const own = value as { [key: string]: Json };
  const kept: { [key: string]: Json } = {};
  for (const key of Object.keys(own)) {
    const property = schema.properties.find((candidate) => candidate.name === key);
    if (property !== undefined) kept[key] = declaredOnly(own[key] as Json, property.schema);
    else if (judged) kept[key] = own[key] as Json;
  }
  return kept;
}

/**
 * The accepted patterns that the Input record can hold, each with the expression that builds the record the reading must
 * give. A pattern is kept when it holds a place that no earlier one holds. The expected record comes from the pattern,
 * so that a reader which drops or alters a value gives another record.
 */
function inputCases(spec: Spec, patterns: string, owner: string, declared: ReturnType<typeof declareTypes>): Array<{ id: string; text: string; expression: string }> {
  const { types, inputSchema } = declared;
  const covered = new Set<string>();
  const cases: Array<{ id: string; text: string; expression: string }> = [];
  for (const pattern of fromText(patterns) as Array<{ id: string; input: Json; expected: string }>) {
    const input = declaredOnly(pattern.input, inputSchema) as { [key: string]: Json };
    if (pattern.expected !== "accept" || !spec.locations.every((location) => Object.hasOwn(input, location)) || !fits(input, inputSchema)) continue;
    const places = placesOf(input, inputSchema, "");
    if (places.every((place) => covered.has(place))) continue;
    const expression = construct(input, inputSchema, ["Input"], types, owner, true);
    const text = toText(pattern.input);
    if (expression.length + text.length > MAX_EXPRESSION) continue;
    for (const place of places) covered.add(place);
    cases.push({ id: pattern.id, text, expression });
  }
  return cases;
}

function testFile(spec: Spec, patterns: string, platform: Platform | undefined): GeneratedFile {
  const plan = testPlan(spec);
  const owner = `${className(spec.endpoint)}Validator`;
  const testClass = `${owner}Test`;
  const declared = declareTypes(spec, owner);
  const outputs = outputCases(spec, owner, declared);
  const inputs = inputCases(spec, patterns, owner, declared);
  const finite = declared.types.uses.finite;
  const unique = declared.types.uses.unique;
  const wide = [...plan.items.map(({ gen }) => gen), ...plan.violations.flatMap(({ gen }) => (gen === null ? [] : [gen]))].some(isWide);
  const w = new CodeWriter();
  const readers = readersOf(spec);
  const outputParts = Array.from({ length: Math.ceil(outputs.length / CASES_PER_METHOD) }, (_, index) => `outputs${index + 1}`);
  const methodNames = new Names(["patterns", "rulePatterns", "acceptsPattern", "rejectsPattern", "givesRuleReason", "decided", "inputs", "readsInput", "check", "outputs", ...outputParts, "decidesOutput", "returnsTemplateUnchanged", "readsBoolean", "readsSafeIntegers", "refusesUnsafeIntegers", "readsLongIntegers", "refusesBeyondLong", "readsNumbers", "refusesNonFiniteNumbers", "comparesElements"]);
  const locationOf = (name: string): string => spec.items.find((item) => item.name === name)?.location as string;
  const node = (name: string): string => `input.get(${quote(locationOf(name))}).get(${quote(name)})`;
  // The item `$root` is the body of the input, so it is set and removed without a name.
  let setsBody = false;
  let removesBody = false;
  let comparesExactly = false;
  const setItem = (input: string, item: { location: string; name: string }, value: string): string => {
    if (item.name !== ROOT) return `withItem(${input}, ${quote(item.location)}, ${quote(item.name)}, ${value})`;
    setsBody = true;
    return `withBody(${input}, ${value})`;
  };
  const removeItem = (input: string, item: { location: string; name: string }): string => {
    if (item.name !== ROOT) return `withoutItem(${input}, ${quote(item.location)}, ${quote(item.name)})`;
    removesBody = true;
    return `withoutBody(${input})`;
  };

  w.line(header(spec, platform));
  w.line(`package ${PACKAGE};`);
  w.line();
  for (const name of [
    "static org.junit.jupiter.api.Assertions.assertEquals",
    ...(finite || unique ? ["static org.junit.jupiter.api.Assertions.assertFalse"] : []),
    "static org.junit.jupiter.api.Assertions.assertNotNull",
    "static org.junit.jupiter.api.Assertions.assertNull",
    "static org.junit.jupiter.api.Assertions.assertThrows",
    "static org.junit.jupiter.api.Assertions.assertTrue",
    "static org.junit.jupiter.api.Assertions.fail",
  ]) {
    w.line(`import ${name};`);
  }
  w.line();
  for (const name of [
    ...(outputs.length > 0 ? ["jakarta.validation.Validation", "jakarta.validation.Validator"] : []),
    ...(outputs.length > 0 || inputs.length > 0 ? ["java.util.function.Supplier"] : []),
    "java.io.IOException",
    "java.io.InputStream",
    "java.io.UncheckedIOException",
    "java.math.BigDecimal",
    "java.math.BigInteger",
    "java.util.List",
    "java.util.Locale",
    "java.util.Map",
    "java.util.Random",
    "java.util.function.BiFunction",
    "java.util.stream.Collectors",
    "java.util.stream.Stream",
    "org.junit.jupiter.api.DisplayName",
    "org.junit.jupiter.api.Test",
    "org.junit.jupiter.params.ParameterizedTest",
    "org.junit.jupiter.params.provider.Arguments",
    "org.junit.jupiter.params.provider.MethodSource",
    "tools.jackson.databind.JsonNode",
    "tools.jackson.databind.ObjectMapper",
    "tools.jackson.databind.node.ArrayNode",
    "tools.jackson.databind.node.JsonNodeFactory",
    "tools.jackson.databind.node.ObjectNode",
  ].sort()) {
    w.line(`import ${name};`);
  }
  w.line();
  w.line(`class ${testClass} {`);
  w.line("    private static final long SEED = 0L;");
  w.line("    private static final int RUNS = 100;");
  w.line("    private static final int MAX_DISCARDED = 10_000;");
  w.line("    private static final ObjectMapper MAPPER = new ObjectMapper();");
  w.line("    private static final JsonNodeFactory NODES = JsonNodeFactory.instance;");
  w.line(`    private static final String LETTERS = ${quote("abcXYZ019 _-éあ\u{1F600}")};`);
  w.line();
  if (plan.items.length === 0) {
    w.line("    private static final Map<String, Gen> ITEMS = Map.of();");
  } else {
    w.line("    private static final Map<String, Gen> ITEMS =");
    w.line("        Map.ofEntries(");
    plan.items.forEach(({ item, gen }, index) => {
      w.line(`            Map.entry(${quote(item.name)}, ${generator(gen, "            ")})${index === plan.items.length - 1 ? ");" : ","}`);
    });
  }
  w.line();
  w.line(spec.locations.length === 0 ? "    private static final Gen VALID_INPUT = objects();" : "    private static final Gen VALID_INPUT =");
  if (spec.locations.length > 0) w.line("        objects(");
  spec.locations.forEach((location, index) => {
    const own = spec.items.filter((item) => item.location === location);
    const end = index === spec.locations.length - 1 ? ");" : ",";
    if (own[0]?.name === ROOT) {
      w.line(`            field(${quote(location)}, ITEMS.get(${quote(ROOT)}), true)${end}`);
      return;
    }
    if (own.length === 0) {
      w.line(`            field(${quote(location)}, objects(), true)${end}`);
      return;
    }
    w.line(`            field(`);
    w.line(`                ${quote(location)},`);
    w.line("                objects(");
    own.forEach((item, position) => {
      w.line(`                    field(${quote(item.name)}, ITEMS.get(${quote(item.name)}), ${item.required})${position === own.length - 1 ? ")," : ","}`);
    });
    w.line(`                true)${end}`);
  });
  w.line();
  w.line("    private static boolean satisfiesRules(JsonNode input) {");
  if (spec.rules.length === 0) {
    w.line("        return true;");
  } else {
    spec.rules.forEach((rule, index) => {
      const when = rule.when.map(({ item, value, present }) => {
        if (present !== undefined) return `${node(item)} ${present ? "!=" : "=="} null`;
        if (typeof value === "string") return `isString(${node(item)}, ${quote(value)})`;
        if (typeof value === "boolean") return `isBoolean(${node(item)}, ${value})`;
        if (isInt64(spec.items.find((candidate) => candidate.name === item)?.schema as Schema)) {
          comparesExactly = true;
          return `isExactly(${node(item)}, ${long(value)})`;
        }
        return `isNumber(${node(item)}, ${double(value)})`;
      });
      const then = [...rule.require.map((name) => `${node(name)} != null`), ...rule.forbid.map((name) => `${node(name)} == null`)];
      const clause = `(!(${when.join(" && ")}) || (${then.join(" && ")}))`;
      const end = index === spec.rules.length - 1 ? ";" : "";
      w.line(index === 0 ? `        return ${clause}${end}` : `            && ${clause}${end}`);
    });
  }
  w.line("    }");
  w.line();
  w.line("    /** Runs {@code change} on valid inputs: check returns each changed input when {@code expected}, else rejects it, with {@code reason} among its reasons unless {@code reason} is null. */");
  w.line("    private static void check(boolean expected, String reason, BiFunction<JsonNode, Random, JsonNode> change) {");
  w.line("        Random random = new Random(SEED);");
  w.line("        int discarded = 0;");
  w.line("        int index = 1;");
  w.line("        while (index <= RUNS) {");
  w.line("            JsonNode input = VALID_INPUT.next(random);");
  w.line("            if (!satisfiesRules(input)) {");
  w.line("                discarded += 1;");
  w.line("                if (discarded > MAX_DISCARDED) {");
  w.line('                    fail("more than " + MAX_DISCARDED + " generated inputs break a rule (seed " + SEED + ")");');
  w.line("                }");
  w.line("                continue;");
  w.line("            }");
  w.line("            JsonNode changed = change.apply(input, random);");
  w.line("            if (!decided(changed, expected, reason)) {");
  w.line('                fail("input " + index + " of seed " + SEED + " was " + (expected ? "rejected" : "accepted") + ": " + changed);');
  w.line("            }");
  w.line("            index += 1;");
  w.line("        }");
  w.line("    }");
  w.line();
  w.line("    /** Whether check returns {@code input} when {@code expected}, else rejects it, with {@code reason} among its reasons unless {@code reason} is null. */");
  w.line("    private static boolean decided(JsonNode input, boolean expected, String reason) {");
  w.line("        try {");
  w.line(`            return ${owner}.check(input) != null && expected;`);
  w.line(`        } catch (${owner}.InvalidInputException exception) {`);
  w.line("            return !expected && (reason == null || exception.reasons().contains(reason));");
  w.line("        }");
  w.line("    }");
  w.line();
  w.line("    private static final JsonNode PATTERNS = loadPatterns();");
  w.line();
  w.line("    private static JsonNode loadPatterns() {");
  w.line(`        try (InputStream stream = ${testClass}.class.getResourceAsStream(${quote(`/${PACKAGE_PATH}/${spec.endpoint}.patterns.json`)})) {`);
  w.line("            return MAPPER.readTree(stream);");
  w.line("        } catch (IOException exception) {");
  w.line("            throw new UncheckedIOException(exception);");
  w.line("        }");
  w.line("    }");
  w.line();
  w.line("    /** The patterns whose {@code expected} is {@code expected}. The same input gets the same verdict, so a pattern whose input an earlier pattern holds is left out. */");
  w.line("    private static Stream<JsonNode> patterns(String expected) {");
  w.line("        java.util.Set<JsonNode> inputs = new java.util.HashSet<>();");
  w.line("        return PATTERNS.values().stream()");
  w.line('            .filter(pattern -> inputs.add(pattern.get("input")))');
  w.line('            .filter(pattern -> pattern.get("expected").stringValue().equals(expected))');
  w.line("            .toList()");
  w.line("            .stream();");
  w.line("    }");
  w.line();
  w.line("    static Stream<Arguments> acceptedPatterns() {");
  w.line('        return patterns("accept").map(pattern -> Arguments.of(pattern.get("id").stringValue(), pattern.get("input")));');
  w.line("    }");
  w.line();
  w.line("    static Stream<Arguments> rejectedPatterns() {");
  w.line('        return patterns("reject").map(pattern -> Arguments.of(pattern.get("id").stringValue(), pattern.get("input"), pattern.get("reason").stringValue()));');
  w.line("    }");
  w.line();
  w.line("    static Stream<Arguments> rulePatterns() {");
  w.line("        return PATTERNS.values().stream()");
  w.line('            .filter(pattern -> pattern.has("reason") && pattern.get("reason").stringValue().startsWith("rule:"))');
  w.line('            .map(pattern -> Arguments.of(pattern.get("id").stringValue(), pattern.get("input"), pattern.get("reason").stringValue()));');
  w.line("    }");
  w.line();
  w.line('    @ParameterizedTest(name = "{0}")');
  w.line('    @MethodSource("acceptedPatterns")');
  w.line("    void acceptsPattern(String id, JsonNode input) {");
  w.line(`        assertNotNull(${owner}.check(input), id);`);
  w.line("    }");
  w.line();
  w.line('    @ParameterizedTest(name = "{0}", allowZeroInvocations = true)');
  w.line('    @MethodSource("rejectedPatterns")');
  w.line("    void rejectsPattern(String id, JsonNode input, String reason) {");
  w.line(`        ${owner}.InvalidInputException thrown = assertThrows(${owner}.InvalidInputException.class, () -> ${owner}.check(input), id);`);
  w.line('        assertTrue(thrown.reasons().contains(reason), id + ": " + thrown.reasons());');
  w.line("        // The records and their constraints reject the pattern as well.");
  w.line(`        assertNull(${owner}.typed(input), id);`);
  w.line("    }");
  w.line();
  w.line('    @ParameterizedTest(name = "{0}", allowZeroInvocations = true)');
  w.line('    @MethodSource("rulePatterns")');
  w.line("    void givesRuleReason(String id, JsonNode input, String reason) {");
  w.line(`        ${owner}.InvalidInputException thrown = assertThrows(${owner}.InvalidInputException.class, () -> ${owner}.check(input), id);`);
  w.line("        assertEquals(List.of(reason), thrown.reasons(), id);");
  w.line("    }");
  w.line();
  if (inputs.length > 0) {
    w.line("    static Stream<Arguments> inputs() {");
    w.line("        return Stream.of(");
    inputs.forEach(({ id, text, expression }, index) => {
      w.line(`            Arguments.of(${quote(id)}, json(${quote(text)}), (Supplier<Object>) () -> ${expression})${index === inputs.length - 1 ? ");" : ","}`);
    });
    w.line("    }");
    w.line();
    w.line('    @ParameterizedTest(name = "{0}")');
    w.line('    @MethodSource("inputs")');
    w.line("    void readsInput(String id, JsonNode input, Supplier<Object> expected) {");
    w.line(`        assertEquals(expected.get(), ${owner}.check(input), id);`);
    w.line("    }");
    w.line();
  }
  if (outputs.length > 0) {
    w.line("    private static final Validator OUTPUT_VALIDATOR =");
    w.line("        Validation.byDefaultProvider()");
    w.line("            .configure()");
    w.line(`            .messageInterpolator(new ${owner}.PlainMessages())`);
    w.line("            .buildValidatorFactory()");
    w.line("            .getValidator();");
    w.line();
    const listed = (name: string, modifier: string, cases: typeof outputs): void => {
      w.line(`    ${modifier}static Stream<Arguments> ${name}() {`);
      w.line("        return Stream.of(");
      cases.forEach(({ id, accepted, expression }, index) => {
        w.line(`            Arguments.of(${quote(id)}, ${accepted}, (Supplier<Object>) () -> ${expression})${index === cases.length - 1 ? ");" : ","}`);
      });
      w.line("    }");
      w.line();
    };
    w.line("    /** Each value is built in a lambda so that no method grows past the JVM limit. */");
    if (outputs.length <= CASES_PER_METHOD) {
      listed("outputs", "", outputs);
    } else {
      w.line("    static Stream<Arguments> outputs() {");
      w.line(`        return Stream.of(${outputParts.map((name) => `${name}()`).join(", ")}).flatMap(part -> part);`);
      w.line("    }");
      w.line();
      outputParts.forEach((name, index) => listed(name, "private ", outputs.slice(index * CASES_PER_METHOD, (index + 1) * CASES_PER_METHOD)));
    }
    w.line('    @ParameterizedTest(name = "{0}")');
    w.line('    @MethodSource("outputs")');
    w.line("    void decidesOutput(String id, boolean accepted, Supplier<Object> value) {");
    w.line("        assertEquals(accepted, OUTPUT_VALIDATOR.validate(value.get()).isEmpty(), id);");
    w.line("    }");
    w.line();
  }
  w.line("    @Test");
  w.line('    @DisplayName("returns each message template unchanged")');
  w.line("    void returnsTemplateUnchanged() {");
  w.line(`        ${owner}.PlainMessages messages = new ${owner}.PlainMessages();`);
  w.line('        assertEquals("{template}", messages.interpolate("{template}", null));');
  w.line('        assertEquals("{template}", messages.interpolate("{template}", null, Locale.ROOT));');
  w.line("    }");
  w.line();
  if (readers.bool) {
    w.line("    @Test");
    w.line('    @DisplayName("reads a boolean")');
    w.line("    void readsBoolean() throws " + owner + ".Mismatch {");
    w.line(`        assertEquals(Boolean.TRUE, ${owner}.bool(NODES.booleanNode(true)));`);
    w.line(`        assertEquals(Boolean.FALSE, ${owner}.bool(NODES.booleanNode(false)));`);
    w.line("    }");
    w.line();
  }
  if (readers.integer) {
    w.line("    @Test");
    w.line('    @DisplayName("reads an integer of at most 9007199254740991 in absolute value")');
    w.line("    void readsSafeIntegers() throws " + owner + ".Mismatch {");
    w.line(`        assertEquals(5L, ${owner}.integer(json("5")));`);
    w.line(`        assertEquals(9007199254740991L, ${owner}.integer(json("9007199254740991")));`);
    w.line(`        assertEquals(-9007199254740991L, ${owner}.integer(json("-9007199254740991")));`);
    w.line("    }");
    w.line();
    w.line("    @Test");
    w.line('    @DisplayName("refuses an integer above 9007199254740991 in absolute value")');
    w.line("    void refusesUnsafeIntegers() {");
    w.line(`        assertThrows(${owner}.Mismatch.class, () -> ${owner}.integer(json("9007199254740992")));`);
    w.line(`        assertThrows(${owner}.Mismatch.class, () -> ${owner}.integer(json("-9007199254740992")));`);
    w.line("    }");
    w.line();
  }
  if (readers.integer64) {
    w.line("    @Test");
    w.line('    @DisplayName("reads an integer that a long holds")');
    w.line("    void readsLongIntegers() throws " + owner + ".Mismatch {");
    w.line(`        assertEquals(9223372036854775807L, ${owner}.integer64(json("9223372036854775807")));`);
    w.line(`        assertEquals(-9223372036854775808L, ${owner}.integer64(json("-9223372036854775808")));`);
    w.line("    }");
    w.line();
    w.line("    @Test");
    w.line('    @DisplayName("refuses an integer that no long holds")');
    w.line("    void refusesBeyondLong() {");
    w.line(`        assertThrows(${owner}.Mismatch.class, () -> ${owner}.integer64(json("9223372036854775808")));`);
    w.line(`        assertThrows(${owner}.Mismatch.class, () -> ${owner}.integer64(json("-9223372036854775809")));`);
    w.line("    }");
    w.line();
  }
  if (readers.number) {
    w.line("    @Test");
    w.line('    @DisplayName("reads a number as a double")');
    w.line("    void readsNumbers() throws " + owner + ".Mismatch {");
    w.line(`        assertEquals(1.5, ${owner}.number(json("1.5")));`);
    w.line(`        assertEquals(-2.0, ${owner}.number(json("-2")));`);
    w.line("    }");
    w.line();
  }
  if (finite) {
    w.line("    @Test");
    w.line('    @DisplayName("refuses NaN and the infinities as a finite number")');
    w.line("    void refusesNonFiniteNumbers() {");
    w.line(`        ${owner}.FiniteNumberCheck finite = new ${owner}.FiniteNumberCheck();`);
    w.line("        assertFalse(finite.isValid(Double.NaN, null));");
    w.line("        assertFalse(finite.isValid(Double.POSITIVE_INFINITY, null));");
    w.line("        assertFalse(finite.isValid(Double.NEGATIVE_INFINITY, null));");
    w.line("        assertTrue(finite.isValid(1.5, null));");
    w.line("        assertTrue(finite.isValid(null, null));");
    w.line("    }");
    w.line();
  }
  if (unique) {
    w.line("    @Test");
    w.line('    @DisplayName("takes 0.0 and -0.0 as equal elements")');
    w.line("    void comparesElements() {");
    w.line(`        ${owner}.UniqueItemsCheck unique = new ${owner}.UniqueItemsCheck();`);
    w.line("        assertFalse(unique.isValid(List.of(0.0, 1.0, -0.0), null));");
    w.line("        assertFalse(unique.isValid(List.of(1L, 2L, 1L), null));");
    w.line("        assertTrue(unique.isValid(List.of(0.0, 1.0), null));");
    w.line("        assertTrue(unique.isValid(null, null));");
    w.line("    }");
    w.line();
  }
  w.line("    @Test");
  w.line('    @DisplayName("accepts every input that meets all constraints")');
  w.line("    void acceptsEveryInputThatMeetsAllConstraints() {");
  w.line("        check(true, null, (input, random) -> input);");
  w.line("    }");

  for (const violation of plan.violations) {
    w.line();
    w.line("    @Test");
    if (violation.keyword === "required") {
      w.line(`    @DisplayName(${quote(`rejects an input without ${violation.node}`)})`);
      w.line(`    void ${methodNames.take(`rejectsAnInputWithout${upperCamel(violation.node) || "Item"}`)}() {`);
    } else {
      w.line(`    @DisplayName(${quote(`rejects an input whose ${violation.node} violates ${violation.keyword}`)})`);
      w.line(`    void ${methodNames.take(`rejectsAnInputWhose${upperCamel(violation.node) || "Item"}Violates${upperCamel(violation.keyword)}`)}() {`);
    }
    if (violation.gen === null) {
      w.line(`        check(false, ${quote(`required:${violation.node}`)}, (input, random) -> ${removeItem("input", violation.item)});`);
    } else {
      w.line(`        Gen invalid = ${generator(violation.gen, "        ")};`);
      // A value that a generator builds to break one keyword may break a keyword that comes before it, so the reason is checked where the input lacks an item.
      const reason = violation.keyword === "required" ? quote(`required:${violation.node}`) : "null";
      w.line(`        check(false, ${reason}, (input, random) -> ${setItem("input", violation.item, "invalid.next(random)")});`);
    }
    w.line("    }");
  }

  for (const { rule, options } of plan.rules) {
    w.line();
    w.line("    @Test");
    w.line(`    @DisplayName(${quote(`rejects an input that violates rule ${rule.id}`)})`);
    w.line(`    void ${methodNames.take(`rejectsAnInputThatViolatesRule${upperCamel(rule.id) || "Rule"}`)}() {`);
    w.line("        check(");
    w.line("            false,");
    w.line(`            ${quote(`rule:${rule.id}`)},`);
    w.line("            (input, random) -> {");
    w.line("                JsonNode changed = input;");
    for (const entry of rule.when) {
      const value = whenValue(spec, entry);
      const place = { location: locationOf(entry.item), name: entry.item };
      w.line(`                changed = ${value === undefined ? removeItem("changed", place) : setItem("changed", place, `json(${quote(toText(value))})`)};`);
    }
    w.line(`                int way = random.nextInt(${options.length});`);
    options.forEach((option, index) => {
      w.line(`                if (way == ${index}) {`);
      w.line(
        option.kind === "remove"
          ? `                    changed = ${removeItem("changed", option.item)};`
          : `                    changed = ${setItem("changed", option.item, `ITEMS.get(${quote(option.item.name)}).next(random)`)};`,
      );
      w.line("                }");
    });
    w.line("                return changed;");
    w.line("            });");
    w.line("    }");
  }
  w.line();
  if (setsBody) {
    w.block(["    private static JsonNode withBody(JsonNode input, JsonNode value) {", "        ObjectNode changed = (ObjectNode) input.deepCopy();", '        changed.set("body", value);', "        return changed;", "    }", ""]);
  }
  if (removesBody) {
    w.block(["    private static JsonNode withoutBody(JsonNode input) {", "        ObjectNode changed = (ObjectNode) input.deepCopy();", '        changed.remove("body");', "        return changed;", "    }", ""]);
  }
  w.block(TEST_HELPERS(wide));
  if (comparesExactly) {
    w.block([
      "",
      "    /** Compares as decimals: a double would round an integer above 2^53. */",
      "    private static boolean isExactly(JsonNode node, long value) {",
      "        return node != null && node.isNumber() && node.decimalValue().compareTo(BigDecimal.valueOf(value)) == 0;",
      "    }",
    ]);
  }
  if (plan.items.some(({ gen }) => usesUnique(gen))) w.block(UNIQUE_HELPERS);
  w.line("}");
  return w.file(`test/java/${PACKAGE_PATH}/${testClass}.java`);
}

export const javaEmitter: Emitter = {
  stubs: (spec, platform) => [validatorFile(spec, platform), ...(platform === undefined ? [] : entryFiles(spec, platform))],
  starter: serviceFiles,
  tests: (spec, patterns, platform, requests) => [
    testFile(spec, patterns, platform),
    { path: `test/resources/${PACKAGE_PATH}/${spec.endpoint}.patterns.json`, content: patterns },
    ...(platform === undefined ? [] : entryTestFiles(spec, platform, requests as string)),
  ],
  validatorPath: (spec) => `main/java/${PACKAGE_PATH}/${className(spec.endpoint)}Validator.java`,
};

/** What the handlers of `java-handler.ts` share with the validator file. */
export { header, lowerCamel, Names, PACKAGE, PACKAGE_PATH, quote, upperCamel };

const recordsOf = new WeakMap<Spec, { records: Array<{ target: string; record: string }>; replies: Map<string, string> }>();

function namesOf(spec: Spec): { records: Array<{ target: string; record: string }>; replies: Map<string, string> } {
  let found = recordsOf.get(spec);
  if (found === undefined) {
    const declared = declareTypes(spec, `${className(spec.endpoint)}Validator`);
    found = { records: declared.responses.map(({ target, record }) => ({ target, record })), replies: declared.replies };
    recordsOf.set(spec, found);
  }
  return found;
}

/** The record name of each rule with a response and of each other response, in that order. The files of one spec share the result. */
export function responseRecords(spec: Spec): Array<{ target: string; record: string }> {
  return namesOf(spec).records;
}

/**
 * The name of the reply type of each response, keyed by its target, and under the empty key the name of the interface
 * that the replies implement. Empty where the service returns bodies.
 */
export function replyNames(spec: Spec): Map<string, string> {
  return namesOf(spec).replies;
}
