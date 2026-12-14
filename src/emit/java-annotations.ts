import { refersToItself } from "../core/depth.js";
import { translatePattern } from "../core/regex.js";
import { type Definition, definitionSchema, isInt64, type Schema } from "../core/schema.js";
import { double, INT_MAX, long, Names, quote } from "./java.js";

export const int = (value: number): number => Math.min(value, INT_MAX);

const MAX_SAFE_LONG = "9007199254740991L";

/** What the code of a type serves: `read` the reader of the input, `write` the output records Jackson writes, `both` for a definition that both sides use. */
export type Mode = "read" | "write" | "both";

/** How a place that refers to a definition holds it. */
export interface Defined {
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
export const named = (schema: Schema): boolean => schema.type === "object" || schema.type === "anyOf" || schema.type === "oneOf";

export class TypeAnnotations {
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
  protected readonly ends = new Map<string, { lines: string[]; endLine: number }>();
  /** The unions that list each record of a definition as a member. */
  protected readonly implementors = new Map<string, string[]>();
  protected readonly names: Names;

  constructor(protected readonly owner: string) {
    this.names = new Names([
      owner,
      "Input", "Accepted", "Rejected", "Mismatch", "Reader", "PlainMessages", "Locale", "Rules", "RulesCheck", "OneOf", "OneOfCheck", "Matches", "MatchesCheck",
      "NoLoneSurrogate", "NoLoneSurrogateCheck", "FiniteNumber", "FiniteNumberCheck",
      "DateFormat", "DateFormatCheck", "DateTimeFormat", "DateTimeFormatCheck", "UuidFormat", "UuidFormatCheck",
      "MultipleOf", "MultipleOfCheck", "MultipleOfDecimal", "MultipleOfDecimalCheck",
      "OneOfIntegers", "OneOfIntegersCheck", "OneOfNumbers", "OneOfNumbersCheck", "UniqueItems", "UniqueItemsCheck",
      "String", "Long", "Double", "Boolean", "List", "Object", "Set", "Pattern", "Validator", "JsonNode",
      // The simple names that the validator file imports.
      "Map", "LinkedHashMap", "ArrayList", "Matcher", "Stream", "Collectors", "BigDecimal", "BigInteger", "LongStream", "DoubleStream", "Validation", "MessageInterpolator", "ConstraintViolation",
      "Judge", "AssertTrue", "AssertFalse",
      // The types that the validator file declares to find the reasons, to read the request of a platform and to report a rejected input.
      "InputItem", "Violation", "PlatformRequest", "InvalidInputException", "ValidationException", "ObjectMapper", "JsonMapper", "ObjectNode", "ArrayNode",
      "HashMap", "Comparator", "ConcurrentHashMap", "Objects", "Optional", "Base64", "StandardCharsets", "URLDecoder", "ByteBuffer", "IOException",
      "CharacterCodingException", "CodingErrorAction", "ByteArrayOutputStream", "DeserializationFeature", "SerializationFeature", "HttpRequestMessage", "HttpRequest",
      "Valid", "NotNull", "Size", "Min", "Max", "DecimalMin", "DecimalMax", "CodePointLength", "Constraint", "ConstraintValidator", "ConstraintValidatorContext", "Payload",
      "Documented", "ElementType", "Retention", "RetentionPolicy", "Target", "JsonProperty", "JsonValue", "JsonInclude", "JsonCreator", "JsonAnyGetter", "JsonAnySetter",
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

  protected constraint(name: string): void {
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
}
