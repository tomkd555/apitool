import { type Document, isAlias, isMap, isScalar, isSeq, LineCounter, parseDocument } from "yaml";
import { decCmp, decIsMultiple, decOf, decParse, decSignificantDigits, MAX_SAFE } from "./decimal.js";
import { numOf } from "./json.js";
import { ApitoolError, type ErrorItem } from "./errors.js";
import { findViolation, isWellFormed } from "./judge.js";
import { asciiLower, handlerProblems, HEADER_NAME } from "./requests.js";
import { compilePattern, parsePattern, PatternSyntaxError } from "./regex.js";
import {
  ANNOTATION_KEYS,
  API_KEY_PLACES,
  type AnySchema,
  type ArraySchema,
  type Common,
  type Definition,
  ENDPOINT_ID,
  FORM_TYPE,
  FORMATS,
  HTTP_SCHEMES,
  type Item,
  type Json,
  type Lang,
  LANGS,
  type Location,
  LOCATIONS,
  METHODS,
  NAME_FORBIDDEN,
  type NumericSchema,
  OAUTH_FLOWS,
  type OAuthFlow,
  type ObjectSchema,
  INT64_MAX,
  INT64_MIN,
  isInt64,
  JSON_TYPE,
  MULTIPART_TYPE,
  type Num,
  isBinary,
  partSchema,
  TEXT_TYPE,
  BINARY_TYPE,
  type NamedOutput,
  type OutputDef,
  type ResponseDef,
  type ResponseHeader,
  type Platform,
  PLATFORMS,
  ROOT,
  rootItem,
  type Rule,
  isScalarSchema,
  type Schema,
  type SecurityScheme,
  type Spec,
  type StringSchema,
  type Style,
  STYLES,
  type Discriminator,
  type UnionSchema,
  decodedItems,
} from "./schema.js";
import { fits, NO_WAY, schemasOf } from "./depth.js";
import { baseValue, hasValidBase, outsideName, validValues } from "./values.js";
import { patternCandidates } from "./edges.js";

/** A key of a mapping, or the index of a sequence element. */
type Segment = string | number;
type Path = Segment[];
type YamlMap = Map<unknown, unknown>;

const TYPES = ["string", "integer", "number", "boolean", "array", "object", "any"] as const;
// A JavaScript object answers these names for a key it does not hold, so a validator cannot tell a missing item.
const INHERITED_NAMES = new Set(Object.getOwnPropertyNames(Object.prototype));
const RESPONSE_NAME = /^[a-z][a-z0-9_]*$/;
const RESPONSE_KEYS = ["status", "description", "schema", "headers", "contentType"];
const SCHEME_ID = /^[A-Za-z0-9._-]+$/;
const SCHEME_KEYS = {
  apiKey: ["id", "type", "in", "name"],
  http: ["id", "type", "scheme", "bearerFormat"],
  oauth2: ["id", "type", "flows", "scopes"],
  openIdConnect: ["id", "type", "openIdConnectUrl", "scopes"],
} as const;
const SCHEME_TYPES = Object.keys(SCHEME_KEYS) as Array<keyof typeof SCHEME_KEYS>;
/** The URLs that each flow of an `oauth2` scheme needs. */
const FLOW_URLS = {
  implicit: ["authorizationUrl"],
  password: ["tokenUrl"],
  clientCredentials: ["tokenUrl"],
  authorizationCode: ["authorizationUrl", "tokenUrl"],
} as const;
const JSON_SUFFIX_TYPE = /^[a-z0-9][a-z0-9!#$&^_.-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*\+json$/;
const REFERENCE = /^#\/definitions\/([A-Z][A-Za-z0-9]*)$/;
const DEFINITION_NAME = /^[A-Z][A-Za-z0-9]*$/;
const DECIMAL = /^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$/;

const SCHEMA_KEYS: Record<(typeof TYPES)[number], string[]> = {
  string: ["type", "minLength", "maxLength", "enum", "pattern", "format", "const"],
  integer: ["type", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "enum", "format", "const"],
  number: ["type", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "enum", "format", "const"],
  boolean: ["type", "const"],
  array: ["type", "minItems", "maxItems", "uniqueItems", "items"],
  object: ["type", "properties", "required", "additionalProperties", "patternProperties", "minProperties", "maxProperties"],
  any: ["type"],
};
const TEXT_MESSAGE = (key: string): string => `Write "${key}" as a string of at least one character.`;
const FLAG_MESSAGE = (key: string): string => `Write true or false for "${key}".`;
const CONST_MESSAGE = 'Write a "const" that meets the other keywords of the schema.';
const ONE_OF_TWO_MESSAGE = 'Write either "enum" or "const" in one schema.';

function formatLocation(path: Path): string {
  let out = "";
  for (const segment of path) {
    out += typeof segment === "number" ? `[${segment}]` : out === "" ? segment : `.${segment}`;
  }
  return out;
}

/** The decimal that the text of a numeric scalar writes. */
function written(source: string) {
  const text = source.replace(/^\+/, "").replace(/^(-?)\./, "$10.").replace(/\.(?=$|[eE])/, "");
  return decParse(text);
}

function isMapValue(value: unknown): value is YamlMap {
  return value instanceof Map;
}

function entries(map: YamlMap): Array<[string, unknown]> {
  return [...map].map(([key, value]) => [String(key), value]);
}

function lookup(map: YamlMap, key: string): unknown {
  return entries(map).find(([name]) => name === key)?.[1];
}

/** The JSON value of a YAML value that was read with mappings as maps. */
function plain(value: unknown): Json {
  if (Array.isArray(value)) return value.map(plain);
  if (isMapValue(value)) return Object.fromEntries(entries(value).map(([key, inner]) => [key, plain(inner)]));
  return value as Json;
}

interface SchemaContext {
  /** Whether the schema describes an input item, which needs a base value, and `examples` when it has `pattern`. */
  input: boolean;
  /** Present inside a definition, where a string schema takes `examples` on the output side too. */
  inDefinition?: true;
  /** For an item directly under a location: the `examples` beside its `schema`, and their path. */
  itemExamples?: { value: unknown; path: Path };
}

class Loader {
  readonly errors: ErrorItem[] = [];
  /** The definitions of the file by name, as written. */
  private readonly sources = new Map<string, unknown>();
  /** The schema of each definition read so far, by side; `null` for a definition with an error. */
  private readonly resolved = { input: new Map<string, Schema | null>(), output: new Map<string, Schema | null>() };
  /** The number of definitions whose schema is under way: a reference to one of them gets an object without keys so far. */
  private underWay = 0;
  private readonly pending: Array<() => void> = [];
  /** The step that gives a schema the keys it takes from other schemas, for each schema that waits for them. */
  private readonly fills = new Map<Schema, () => void>();
  /** The definitions read since no definition was under way. */
  private readonly batch: string[] = [];

  constructor(
    private readonly doc: Document.Parsed,
    private readonly lines: LineCounter,
  ) {}

  error(path: Path, message: string): void {
    const item: ErrorItem = { code: "spec_format", message, location: formatLocation(path) };
    // A definition is read once for each side, and both readings report an error of its own keys.
    if (this.errors.some((known) => known.location === item.location && known.message === message)) return;
    const line = this.lineOf(path);
    if (line !== undefined) item.line = line;
    this.errors.push(item);
  }

  /** The text of the scalar at `path` as the file writes it. */
  private source(path: Path): string | undefined {
    let node: unknown = this.doc.contents;
    for (const segment of path) {
      if (isAlias(node)) node = node.resolve(this.doc);
      if (typeof segment === "number" && isSeq(node)) node = node.items[segment];
      else if (typeof segment === "string" && isMap(node)) node = node.items.find((p) => String(isScalar(p.key) ? p.key.value : p.key) === segment)?.value;
      else return undefined;
    }
    if (isAlias(node)) node = node.resolve(this.doc);
    return isScalar(node) ? node.source : undefined;
  }

  /** The line of the deepest node on `path` that exists in the document. */
  private lineOf(path: Path): number | undefined {
    let node: unknown = this.doc.contents;
    let offset: number | undefined = isMap(node) || isSeq(node) || isScalar(node) ? node.range?.[0] : undefined;
    for (const segment of path) {
      if (isAlias(node)) node = node.resolve(this.doc);
      if (typeof segment === "number" && isSeq(node)) {
        node = node.items[segment];
        if (isMap(node) || isSeq(node) || isScalar(node) || isAlias(node)) offset = node.range?.[0] ?? offset;
        else break;
      } else if (typeof segment === "string" && isMap(node)) {
        const pair = node.items.find((p) => String(isScalar(p.key) ? p.key.value : p.key) === segment);
        if (!pair) break;
        if (isScalar(pair.key)) offset = pair.key.range?.[0] ?? offset;
        node = pair.value;
      } else {
        break;
      }
    }
    return offset === undefined ? undefined : this.lines.linePos(offset).line;
  }

  /** Reports each string of the file with a surrogate outside a pair: Pydantic cannot take such text. */
  private surrogates(value: unknown, path: Path): void {
    const message = "A string with a surrogate outside a pair cannot be used.";
    if (typeof value === "string" && !isWellFormed(value)) {
      this.error(path, message);
    } else if (Array.isArray(value)) {
      value.forEach((element, index) => this.surrogates(element, [...path, index]));
    } else if (isMapValue(value)) {
      for (const [key, element] of entries(value)) {
        if (isWellFormed(key)) this.surrogates(element, [...path, key]);
        else this.error(path, message);
      }
    }
  }

  private map(value: unknown, path: Path, allowed?: readonly string[]): YamlMap | undefined {
    if (!isMapValue(value)) {
      this.error(path, "Write a mapping of keys and values here.");
      return undefined;
    }
    if (allowed) {
      for (const [key] of entries(value)) {
        if (!allowed.includes(key)) this.error([...path, key], `The key "${key}" cannot be used here.`);
      }
    }
    return value;
  }

  private integer(map: YamlMap, key: string, path: Path, min: number, max: number): number | undefined {
    const value = lookup(map, key);
    if (value === undefined) return undefined;
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
      this.error([...path, key], `Write an integer from ${min} to ${max} for "${key}".`);
      return undefined;
    }
    return value;
  }

  /** The text under `key`, or `undefined` for a missing key and after an error. */
  private text(map: YamlMap, key: string, path: Path): string | undefined {
    const value = lookup(map, key);
    if (value === undefined) return undefined;
    if (typeof value === "string" && value !== "") return value;
    this.error([...path, key], TEXT_MESSAGE(key));
    return undefined;
  }

  /** The text under `key`, which the mapping must hold. */
  private needed(map: YamlMap, key: string, path: Path): string | undefined {
    if (lookup(map, key) === undefined) this.error(path, `Write "${key}".`);
    return this.text(map, key, path);
  }

  /** The list of distinct texts under `key`, or `undefined` for a missing key and after an error. */
  private texts(map: YamlMap, key: string, path: Path): string[] | undefined {
    const value = lookup(map, key);
    if (value === undefined) return undefined;
    if (Array.isArray(value) && value.every((entry) => typeof entry === "string" && entry !== "") && new Set(value).size === value.length) {
      return value as string[];
    }
    this.error([...path, key], `Write "${key}" as a list of strings of at least one character that differ from each other.`);
    return undefined;
  }

  /** The member of `members` under `key`. */
  private member<T extends string>(map: YamlMap, key: string, path: Path, members: readonly T[]): T | undefined {
    const value = lookup(map, key);
    if (members.includes(value as T)) return value as T;
    this.error([...path, key], `Write one of ${members.join(", ")} for "${key}".`);
    return undefined;
  }

  private name(name: string, path: Path, kind: "item" | "property" | "output"): void {
    if (kind === "item" && (name === "" || NAME_FORBIDDEN.test(name))) {
      this.error(path, 'Write an item name as a string of at least one character without ".", "[", "]" and ":".');
    } else if (kind === "property" && name === "") {
      this.error(path, "Write a property name as a string of at least one character.");
    } else if (INHERITED_NAMES.has(name)) {
      this.error(path, `"${name}" cannot be an item name or a property name, because every JavaScript object inherits that name.`);
    }
  }

  /** Keeps a `format` that has no validator as a note for the documents. */
  private formatHint(schema: Schema, format: unknown, path: Path): void {
    if (format === undefined) return;
    if (typeof format !== "string" || format === "") this.error([...path, "format"], TEXT_MESSAGE("format"));
    else schema.formatHint = format;
  }

  private numericSchema(map: YamlMap, type: "integer" | "number", path: Path, ctx: SchemaContext): NumericSchema {
    const schema: NumericSchema = { type };
    const before = this.errors.length;
    this.formatHint(schema, lookup(map, "format"), path);
    const keys = ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "const"] as const;
    const wide = isInt64(schema);
    for (const key of keys) {
      const value = lookup(map, key);
      if (value === undefined) continue;
      // YAML hands over a double; the text tells whether the double is the number the file writes.
      const text = this.source([...path, key]);
      const exact = text !== undefined && DECIMAL.test(text) ? written(text) : undefined;
      if (typeof value !== "number" || !Number.isFinite(value)) {
        this.error([...path, key], `Write a number for "${key}".`);
      } else if (wide && key !== "multipleOf") {
        // The text gives the integer itself, where the double of YAML holds the nearest one.
        if (exact === undefined || exact.s !== 0 || exact.m < INT64_MIN || exact.m > INT64_MAX) this.error([...path, key], `Write "${key}" of an integer of the format int64 as a decimal integer from ${INT64_MIN} to ${INT64_MAX}.`);
        else schema[key] = numOf(exact.m);
      } else if (type === "integer" && (!Number.isInteger(value) || Math.abs(value) > MAX_SAFE || exact === undefined || decCmp(exact, decOf(value)) !== 0)) {
        this.error([...path, key], `Write "${key}" of an integer as a decimal integer with an absolute value of at most ${MAX_SAFE}.`);
      } else if (type === "number" && (exact === undefined || decCmp(exact, decOf(value)) !== 0 || decSignificantDigits(exact) > 15)) {
        this.error([...path, key], `Write "${key}" of a number as a decimal with at most 15 significant digits.`);
      } else {
        schema[key] = value;
      }
    }
    if (schema.minimum !== undefined && schema.exclusiveMinimum !== undefined) {
      this.error([...path, "exclusiveMinimum"], "Write the lower bound with either minimum or exclusiveMinimum.");
    }
    if (schema.maximum !== undefined && schema.exclusiveMaximum !== undefined) {
      this.error([...path, "exclusiveMaximum"], "Write the upper bound with either maximum or exclusiveMaximum.");
    }
    const multipleOf = schema.multipleOf;
    if (multipleOf !== undefined) {
      if (multipleOf <= 0) {
        this.error([...path, "multipleOf"], 'Write a positive value for "multipleOf".');
        delete schema.multipleOf;
      } else if (type === "number" && decOf(multipleOf).s > 6) {
        this.error([...path, "multipleOf"], 'Write "multipleOf" of a number as a decimal with at most 6 decimal places.');
        delete schema.multipleOf;
      } else {
        for (const key of ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum"] as const) {
          const bound = schema[key];
          if (bound !== undefined && !decIsMultiple(decOf(bound), decOf(multipleOf))) {
            this.error([...path, key], `Write a multiple of multipleOf for "${key}".`);
          }
        }
      }
    }
    const lower = schema.minimum ?? schema.exclusiveMinimum;
    const upper = schema.maximum ?? schema.exclusiveMaximum;
    const listed = lookup(map, "enum");
    // A member of an integer of the format int64 is the integer that the file writes.
    const members =
      wide && Array.isArray(listed)
        ? listed.map((member: unknown, index): unknown => {
            const text = this.source([...path, "enum", index]);
            const exact = typeof member === "number" && text !== undefined && DECIMAL.test(text) ? written(text) : undefined;
            return exact !== undefined && exact.s === 0 ? numOf(exact.m) : member;
          })
        : listed;
    if (members !== undefined) {
      if (!Array.isArray(members) || members.length === 0 || members.some((member) => typeof member !== "number" && typeof member !== "bigint") || new Set(members).size !== members.length) {
        this.error([...path, "enum"], `Write "enum" as a list of one or more distinct ${type === "integer" ? "integers" : "numbers"}.`);
      } else if (this.errors.length === before && schema.const === undefined && !(lower !== undefined && upper !== undefined && lower > upper)) {
        (members as Num[]).forEach((member, index) => {
          if (findViolation(schema, member) !== null) this.error([...path, "enum", index], 'Write members of "enum" that meet the other keywords of the schema.');
        });
        schema.enum = members as Num[];
      }
    }
    if (schema.const !== undefined && members !== undefined) {
      this.error([...path, "const"], ONE_OF_TWO_MESSAGE);
    } else if (schema.const !== undefined && this.errors.length === before && findViolation({ ...schema, const: undefined }, schema.const) !== null) {
      this.error([...path, "const"], CONST_MESSAGE);
    }
    if (lower !== undefined && upper !== undefined && lower > upper) {
      this.error(path, "Write an upper bound that is at least the lower bound.");
    } else if (ctx.input && this.errors.length === before && !hasValidBase(schema)) {
      this.error(path, "No value between the lower and the upper bound meets the constraints.");
    }
    return schema;
  }

  private examples(schema: StringSchema, source: { value: unknown; path: Path }, pattern: RegExp | undefined): void {
    const map = this.map(source.value, source.path, ["valid", "invalid"]);
    if (!map) return;
    const valid = lookup(map, "valid");
    const invalid = lookup(map, "invalid");
    if (typeof valid !== "string") {
      this.error([...source.path, "valid"], 'Write a string that matches the pattern for "valid".');
    } else if (pattern && !pattern.test(valid)) {
      this.error([...source.path, "valid"], `The value of "valid" does not match the pattern: ${JSON.stringify(valid)}`);
    }
    if (typeof invalid !== "string") {
      this.error([...source.path, "invalid"], 'Write a string that does not match the pattern for "invalid".');
    } else if (pattern?.test(invalid)) {
      this.error([...source.path, "invalid"], `The value of "invalid" matches the pattern: ${JSON.stringify(invalid)}`);
    }
    if (typeof valid === "string" && typeof invalid === "string") {
      schema.examples = { valid, invalid };
    }
  }

  private stringSchema(map: YamlMap, path: Path, ctx: SchemaContext): StringSchema {
    const schema: StringSchema = { type: "string" };
    const before = this.errors.length;
    const minLength = this.integer(map, "minLength", path, 0, MAX_SAFE);
    const maxLength = this.integer(map, "maxLength", path, 0, MAX_SAFE);
    if (minLength !== undefined) schema.minLength = minLength;
    if (maxLength !== undefined) schema.maxLength = maxLength;
    if (minLength !== undefined && maxLength !== undefined && minLength > maxLength) {
      this.error([...path, "maxLength"], 'Write a value of at least minLength for "maxLength".');
    }

    const members = lookup(map, "enum");
    if (members !== undefined) {
      if (
        !Array.isArray(members) ||
        members.length === 0 ||
        members.some((member) => typeof member !== "string") ||
        new Set(members).size !== members.length
      ) {
        this.error([...path, "enum"], 'Write "enum" as a list of one or more distinct strings.');
      } else {
        schema.enum = members as string[];
      }
    }

    let compiled: RegExp | undefined;
    const pattern = lookup(map, "pattern");
    if (pattern !== undefined) {
      if (typeof pattern !== "string") {
        this.error([...path, "pattern"], 'Write a string for "pattern".');
      } else {
        try {
          parsePattern(pattern);
          compiled = compilePattern(pattern);
          schema.pattern = pattern;
        } catch (e) {
          const detail = e instanceof PatternSyntaxError ? `At character ${e.index + 1}: ${e.message}` : String(e);
          this.error([...path, "pattern"], `"pattern" uses syntax outside the supported subset. ${detail}`);
        }
      }
    }

    const format = lookup(map, "format");
    if (FORMATS.includes(format as never)) schema.format = format as StringSchema["format"];
    else this.formatHint(schema, format, path);

    const fixed = lookup(map, "const");
    if (fixed !== undefined) {
      if (typeof fixed !== "string") this.error([...path, "const"], 'Write a string for "const" of a string.');
      else if (members !== undefined) this.error([...path, "const"], ONE_OF_TWO_MESSAGE);
      else if (this.errors.length === before && findViolation(schema, fixed) !== null) this.error([...path, "const"], CONST_MESSAGE);
      else schema.const = fixed;
    }

    const read = this.errors.length === before;
    (schema.enum ?? []).forEach((member, index) => {
      if (read && findViolation({ ...schema, enum: [member] }, member) !== null) {
        this.error([...path, "enum", index], 'Write members of "enum" that meet the other keywords of the schema.');
      }
    });

    if (ctx.input) {
      const source = ctx.itemExamples ?? { value: lookup(map, "examples"), path: [...path, "examples"] };
      if (pattern !== undefined && source.value === undefined) {
        this.error(source.path, 'Write valid and invalid in "examples" for an item that has a pattern.');
      } else if (pattern === undefined && source.value !== undefined) {
        this.error(source.path, 'Write "examples" for an item that has a pattern.');
      } else if (source.value !== undefined) {
        this.examples(schema, source, compiled);
      }
      if (minLength === undefined && maxLength === 0) {
        this.error([...path, "maxLength"], 'Write 0 for "minLength" when "maxLength" is 0.');
      } else if (this.errors.length === before && schema.examples !== undefined && findViolation(schema, schema.examples.valid) !== null) {
        this.error([...source.path, "valid"], 'Write a value for "valid" that meets the other keywords of the schema.');
      } else if (this.errors.length === before && !hasValidBase(schema)) {
        this.error(path, "No string meets the keywords of the schema together.");
      }
    }
    return schema;
  }

  private booleanSchema(map: YamlMap, path: Path): Schema {
    const fixed = lookup(map, "const");
    if (fixed !== undefined && typeof fixed !== "boolean") this.error([...path, "const"], FLAG_MESSAGE("const"));
    return typeof fixed === "boolean" ? { type: "boolean", const: fixed } : { type: "boolean" };
  }

  /** The context of a schema inside the schema of `ctx`. */
  private inner(ctx: SchemaContext): SchemaContext {
    return ctx.inDefinition ? { input: ctx.input, inDefinition: true } : { input: ctx.input };
  }

  private arraySchema(map: YamlMap, path: Path, ctx: SchemaContext): ArraySchema | undefined {
    const minItems = this.integer(map, "minItems", path, 0, MAX_SAFE);
    const maxItems = this.integer(map, "maxItems", path, 0, MAX_SAFE);
    if (minItems !== undefined && maxItems !== undefined && minItems > maxItems) {
      this.error([...path, "maxItems"], 'Write a value of at least minItems for "maxItems".');
    }
    if (ctx.input && maxItems === 0) {
      this.error([...path, "maxItems"], 'Write a value of at least 1 for "maxItems".');
    }
    const rawItems = lookup(map, "items");
    if (rawItems === undefined) {
      this.error(path, 'Write "items" for an array.');
      return undefined;
    }
    const items = this.schema(rawItems, [...path, "items"], this.inner(ctx));
    if (!items) return undefined;
    const schema: ArraySchema = { type: "array", items };
    if (minItems !== undefined) schema.minItems = minItems;
    if (maxItems !== undefined) schema.maxItems = maxItems;
    const unique = lookup(map, "uniqueItems");
    if (unique !== undefined && typeof unique !== "boolean") {
      this.error([...path, "uniqueItems"], FLAG_MESSAGE("uniqueItems"));
    } else if (unique === true && !isScalarSchema(items)) {
      this.error([...path, "uniqueItems"], 'Write "uniqueItems" for an array of strings, integers, numbers or booleans.');
    } else if (unique === true) {
      schema.uniqueItems = true;
      if (ctx.input && !hasValidBase(schema)) this.error(path, "No array of distinct elements meets the constraints of the schema.");
    }
    return schema;
  }

  private objectSchema(map: YamlMap, path: Path, ctx: SchemaContext): ObjectSchema | undefined {
    const schema: ObjectSchema = { type: "object", properties: [], required: [] };
    let complete = true;
    const rawProperties = lookup(map, "properties");
    if (rawProperties !== undefined) {
      const properties = this.map(rawProperties, [...path, "properties"]);
      for (const [name, raw] of properties ? entries(properties) : []) {
        const propertyPath = [...path, "properties", name];
        this.name(name, propertyPath, ctx.input ? "property" : "output");
        const property = this.schema(raw, propertyPath, this.inner(ctx));
        if (property) schema.properties.push({ name, schema: property });
        else complete = false;
      }
    }
    const required = lookup(map, "required");
    if (required !== undefined) {
      if (!Array.isArray(required) || required.some((name) => typeof name !== "string")) {
        this.error([...path, "required"], 'Write "required" as a list of property names.');
      } else {
        (required as string[]).forEach((name, index) => {
          if (complete && !schema.properties.some((property) => property.name === name)) {
            this.error([...path, "required", index], `"${name}" in "required" is missing from properties.`);
          } else if (schema.required.includes(name)) {
            this.error([...path, "required", index], `"${name}" appears more than once in "required".`);
          } else {
            schema.required.push(name);
          }
        });
      }
    }
    const additional = lookup(map, "additionalProperties");
    if (isMapValue(additional)) {
      const judged = this.schema(additional, [...path, "additionalProperties"], this.inner(ctx));
      if (judged) schema.additionalProperties = judged;
      else complete = false;
    } else if (additional !== undefined && typeof additional !== "boolean") {
      this.error([...path, "additionalProperties"], 'Write true, false or a schema for "additionalProperties".');
    } else if (additional === false) {
      schema.additionalProperties = false;
    }
    const rawPatterns = lookup(map, "patternProperties");
    if (rawPatterns !== undefined) {
      const patterns = this.patternProperties(rawPatterns, [...path, "patternProperties"], schema, ctx);
      if (patterns) schema.patternProperties = patterns;
      else complete = false;
    }
    const minProperties = this.integer(map, "minProperties", path, 0, MAX_SAFE);
    const maxProperties = this.integer(map, "maxProperties", path, 0, MAX_SAFE);
    if (minProperties !== undefined) schema.minProperties = minProperties;
    if (maxProperties !== undefined) schema.maxProperties = maxProperties;
    if (minProperties !== undefined && maxProperties !== undefined && minProperties > maxProperties) {
      this.error([...path, "maxProperties"], 'Write a value of at least minProperties for "maxProperties".');
    } else if (complete && ctx.input && (minProperties !== undefined || maxProperties !== undefined)) {
      // The test values hold each optional property beside the required ones, and the base value needs its properties read.
      this.later(() => {
        const optional = schema.properties.length > schema.required.length ? 1 : 0;
        const held = schema.required.length + optional;
        if (maxProperties !== undefined && held > maxProperties) {
          this.error([...path, "maxProperties"], `Write a value of at least ${held} for "maxProperties": the required properties${optional === 1 ? " and one optional property" : ""} of the schema.`);
        } else if (!hasValidBase(schema)) {
          this.error(path, "No object meets the keywords of the schema together.");
        }
      });
    }
    return complete ? schema : undefined;
  }

  /** Reads `patternProperties` of the object `holder`: a pattern maps to the schema of the properties whose name matches it. */
  private patternProperties(raw: unknown, path: Path, holder: ObjectSchema, ctx: SchemaContext): ObjectSchema["patternProperties"] | undefined {
    const before = this.errors.length;
    const map = this.map(raw, path);
    if (map?.size === 0) this.error(path, 'Write one or more patterns in "patternProperties".');
    const out: NonNullable<ObjectSchema["patternProperties"]> = [];
    for (const [pattern, rawSchema] of map ? entries(map) : []) {
      const at = [...path, pattern];
      const schema = this.schema(rawSchema, at, this.inner(ctx));
      let compiled: RegExp;
      try {
        parsePattern(pattern);
        compiled = compilePattern(pattern);
      } catch (e) {
        const detail = e instanceof PatternSyntaxError ? `At character ${e.index + 1}: ${e.message}` : String(e);
        this.error(at, `A pattern of "patternProperties" uses syntax outside the supported subset. ${detail}`);
        continue;
      }
      const declared = holder.properties.find((property) => compiled.test(property.name));
      // The name stands for the pattern in the test values: the key `__proto__` matches no pattern for the validators.
      const sample = patternCandidates(pattern).map(([, text]) => text as string).find((text) => text !== "" && text !== "__proto__" && isWellFormed(text) && compiled.test(text));
      if (declared !== undefined) {
        this.error(at, `Write patterns that match no name of "properties". This one matches "${declared.name}".`);
      } else if (sample === undefined) {
        this.error(at, "apitool finds no property name that matches this pattern. Write a pattern that a name of one or more characters matches.");
      } else if (schema) {
        out.push({ pattern, schema, sample });
      }
    }
    if (this.errors.length === before && outsideName({ ...holder, patternProperties: out }) === undefined) {
      this.error(path, 'The patterns match every property name that apitool tries. Write the schema of every other property under "additionalProperties".');
    }
    return this.errors.length === before ? out : undefined;
  }

  /** Runs `step`, which judges a value by a schema, once no definition is under way and every schema has its keys. */
  private later(step: () => void): void {
    if (this.underWay === 0) step();
    else this.pending.push(step);
  }

  /**
   * Has `step` give `schema` the keys it takes from other schemas, once no definition is under way: the schema of a
   * reference back has its keys then. A step calls `fill` for each schema it takes keys from.
   */
  private join(schema: Schema, step: () => void): void {
    this.fills.set(schema, step);
    if (this.underWay === 0) this.fill(schema);
  }

  /** Runs the step that `schema` waits for, where it has one. */
  private fill(schema: Schema): void {
    const step = this.fills.get(schema);
    // A schema that takes keys from itself finds no step on the way back.
    this.fills.delete(schema);
    step?.();
  }

  /** The schema of the definition `name` on one side, or `undefined` for a definition with an error. */
  private definition(name: string, input: boolean): Schema | undefined {
    const side = input ? this.resolved.input : this.resolved.output;
    const known = side.get(name);
    if (known !== undefined) return known ?? undefined;
    // The object stands for the definition while its schema is read, so that a reference back has a target.
    const holder = { definition: name } as Schema;
    side.set(name, holder);
    this.underWay += 1;
    const schema = this.schema(this.sources.get(name), ["definitions", name], { input, inDefinition: true });
    this.underWay -= 1;
    if (schema) {
      this.fills.set(holder, () => {
        this.fill(schema);
        Object.assign(holder, schema, { definition: name });
      });
    } else {
      side.set(name, null);
    }
    this.batch.push(name);
    if (this.underWay === 0) {
      // aislop-ignore-next-line unicorn/no-useless-spread -- the copy keeps the loop apart from fills that fill() changes
      for (const waiting of [...this.fills.keys()]) this.fill(waiting);
      // Before a step walks a schema: a definition that every one of its values holds once more has no end.
      const batch = this.batch.splice(0);
      for (const done of [...this.sources.keys()].filter((known) => batch.includes(known))) {
        const read = side.get(done);
        if (read && !fits(read, NO_WAY, 1)) this.error(["definitions", done], "No value of finite size meets the definition. Take a property that leads back to it out of \"required\", or write 0 for \"minItems\".");
        // A value would meet such a schema exactly when it fails it.
        const circular = read && schemasOf(read).some((part) => part.type === "any" && part.not !== undefined && schemasOf(part.not).includes(part));
        if (circular) this.error(["definitions", done], 'A schema under "not" leads back to itself. Write the schema under "not" without the "$ref" that leads back.');
        // No step may judge a value by such a schema: the verdict would never end.
        if (circular) this.pending.splice(0);
      }
      this.pending.splice(0).forEach((step) => step());
    }
    return schema ? holder : undefined;
  }

  /** Reads a schema written as `$ref`, with `nullable` and the keys for the documents beside it. */
  private reference(raw: YamlMap, path: Path, ctx: SchemaContext): Schema | undefined {
    const before = this.errors.length;
    this.map(raw, path, ["$ref", "nullable", ...ANNOTATION_KEYS]);
    const text = lookup(raw, "$ref");
    const name = typeof text === "string" ? REFERENCE.exec(text)?.[1] : undefined;
    if (name === undefined || !this.sources.has(name)) {
      this.error([...path, "$ref"], 'Write "$ref" as "#/definitions/<Name>" with the name of a definition of this file.');
      return undefined;
    }
    const target = this.definition(name, ctx.input);
    if (!target) return undefined;
    const beside = entries(raw).filter(([key]) => key !== "$ref");
    if (beside.length === 0) return this.errors.length === before ? target : undefined;
    // A copy holds the keys beside the reference; the keys of the definition arrive once it is read.
    const copy = {} as Schema;
    const own = this.annotations(raw, path, copy);
    this.join(copy, () => {
      this.fill(target);
      Object.assign(copy, target, own, target.nullable || own.nullable ? { nullable: true } : {});
    });
    this.later(() => this.values(raw, path, copy));
    return this.errors.length === before ? copy : undefined;
  }

  /**
   * Reads a schema written as `allOf`: one object schema with the properties and the required names of every member.
   * A value then has one verdict however a language judges the members.
   */
  private allOf(raw: YamlMap, path: Path, ctx: SchemaContext): Schema | undefined {
    const before = this.errors.length;
    this.map(raw, path, ["allOf", "nullable", ...ANNOTATION_KEYS]);
    if (ctx.itemExamples?.value !== undefined) this.error(ctx.itemExamples.path, 'Write "examples" for an item that has a pattern.');
    const list = lookup(raw, "allOf");
    if (!Array.isArray(list) || list.length < 2) {
      this.error([...path, "allOf"], 'Write "allOf" as a list of 2 or more object schemas.');
      return undefined;
    }
    const members = list.map((member, index) => this.schema(member, [...path, "allOf", index], this.inner(ctx)));
    const schema: ObjectSchema = { type: "object", properties: [], required: [] };
    this.annotations(raw, path, schema);
    if (this.errors.length > before) return undefined;
    // The members that refer to a definition under way have their keys once it is read.
    this.join(schema, () => {
      const joined: ObjectSchema[] = [];
      (members as Schema[]).forEach((member, index) => {
        this.fill(member);
        const at = [...path, "allOf", index];
        if (member.type !== "object") this.error(at, 'Write an object schema, or a "$ref" to one, for a member of "allOf".');
        else if (member.nullable) this.error(at, 'Write "nullable" beside "allOf". A member of "allOf" takes none.');
        else if (member.additionalProperties !== undefined) this.error(at, 'Leave "additionalProperties" out of a member of "allOf".');
        else if (member.minProperties !== undefined || member.maxProperties !== undefined) this.error(at, 'Leave "minProperties" and "maxProperties" out of a member of "allOf".');
        else if (member.patternProperties !== undefined) this.error(at, 'Leave "patternProperties" out of a member of "allOf".');
        else joined.push(member);
      });
      for (const member of joined) {
        for (const property of member.properties) {
          if (schema.properties.some((known) => known.name === property.name)) {
            this.error([...path, "allOf"], `Give the members of "allOf" property names that differ: ${property.name}`);
          } else {
            schema.properties.push(property);
          }
        }
        schema.required.push(...member.required);
      }
      schema.allOf = joined;
    });
    this.later(() => this.values(raw, path, schema));
    return this.errors.length === before ? schema : undefined;
  }

  /** Reads a schema written as `anyOf` or `oneOf`, with `discriminator` beside `oneOf`. */
  private union(raw: YamlMap, type: "anyOf" | "oneOf", path: Path, ctx: SchemaContext): Schema | undefined {
    const before = this.errors.length;
    this.map(raw, path, [type, "nullable", ...ANNOTATION_KEYS, ...(type === "oneOf" ? ["discriminator"] : [])]);
    if (ctx.itemExamples?.value !== undefined) this.error(ctx.itemExamples.path, 'Write "examples" for an item that has a pattern.');
    const list = lookup(raw, type);
    if (!Array.isArray(list) || list.length < 2) {
      this.error([...path, type], `Write "${type}" as a list of 2 or more schemas.`);
      return undefined;
    }
    const members = list.map((member, index) => this.schema(member, [...path, type, index], this.inner(ctx)));
    const schema: UnionSchema = { type, members: [] };
    this.annotations(raw, path, schema);
    if (this.errors.length > before) return undefined;
    schema.members = members as Schema[];
    const selecting = lookup(raw, "discriminator");
    if (selecting !== undefined) this.discriminator(selecting, list, schema, path);
    this.later(() => {
      if (schema.discriminator !== undefined) this.mapped(schema, path);
      else if (type === "oneOf" && selecting === undefined) this.apart(schema, path);
      if (this.errors.length === before) this.values(raw, path, schema);
    });
    return this.errors.length === before ? schema : undefined;
  }

  /** Each member of a `oneOf` needs a test value that it alone accepts: the tests show the member by that value. */
  private apart(schema: UnionSchema, path: Path): void {
    schema.members.forEach((member, index) => {
      const own = [baseValue(member), ...validValues(member)].filter((value) => findViolation(member, value) === null);
      const alone = own.some((value) => schema.members.every((other) => other === member || findViolation(other, value) !== null));
      if (!alone) {
        this.error([...path, "oneOf", index], 'A test value of this member of "oneOf" meets another member as well. Add "discriminator", or a required property that the other members lack.');
      }
    });
  }

  /** Reads `discriminator`: `propertyName`, and `mapping` from a text to the `$ref` of a member, which covers the members exactly. */
  private discriminator(raw: unknown, members: unknown[], schema: UnionSchema, path: Path): void {
    const at = [...path, "discriminator"];
    const map = this.map(raw, at, ["propertyName", "mapping"]);
    if (!map) return;
    const propertyName = lookup(map, "propertyName");
    if (typeof propertyName !== "string" || propertyName === "") this.error([...at, "propertyName"], 'Write the name of a property for "propertyName".');
    const rawMapping = lookup(map, "mapping") === undefined ? undefined : this.map(lookup(map, "mapping"), [...at, "mapping"]);
    if (!rawMapping) {
      if (lookup(map, "mapping") === undefined) this.error(at, 'Write "mapping" from a text to the "$ref" of each member.');
      return;
    }
    const references = members.map((member) => (isMapValue(member) && entries(member).length === 1 ? lookup(member, "$ref") : undefined));
    const mapping: Array<{ key: string; member: number }> = [];
    for (const [key, target] of entries(rawMapping)) {
      const member = typeof target === "string" ? references.indexOf(target) : -1;
      if (member < 0) this.error([...at, "mapping", key], 'Write the "$ref" of a member of "oneOf" as the value of a key of "mapping". A member under "discriminator" is a "$ref" alone.');
      else mapping.push({ key, member });
    }
    if (references.some((_, index) => !mapping.some((entry) => entry.member === index))) {
      this.error([...at, "mapping"], 'Write a key of "mapping" for each member of "oneOf".');
    }
    if (typeof propertyName === "string") schema.discriminator = { propertyName, mapping };
  }

  /** A member that a `discriminator` maps to is an object definition whose required property is a string that takes the key. */
  private mapped(schema: UnionSchema, path: Path): void {
    const { propertyName, mapping } = schema.discriminator as Discriminator;
    for (const { key, member } of mapping) {
      const target = schema.members[member] as Schema;
      const property = target.type === "object" && target.required.includes(propertyName) ? target.properties.find((candidate) => candidate.name === propertyName)?.schema : undefined;
      if (target.nullable || property?.type !== "string" || findViolation(property, key) !== null) {
        this.error([...path, "oneOf", member], `Write a member under "discriminator" as an object definition without "nullable" whose required property "${propertyName}" is a string that takes its key of "mapping": ${key}`);
      }
    }
  }

  /** Reads a schema written as `not`: a value of any type that fails the schema under the key. */
  private not(raw: YamlMap, path: Path, ctx: SchemaContext): Schema | undefined {
    const before = this.errors.length;
    this.map(raw, path, ["not", ...ANNOTATION_KEYS]);
    if (ctx.itemExamples?.value !== undefined) this.error(ctx.itemExamples.path, 'Write "examples" for an item that has a pattern.');
    const inner = this.schema(lookup(raw, "not"), [...path, "not"], this.inner(ctx));
    const schema: AnySchema = { type: "any" };
    this.annotations(raw, path, schema);
    if (!inner || this.errors.length > before) return undefined;
    schema.not = inner;
    this.later(() => {
      if (ctx.input && !hasValidBase(schema)) this.error(path, 'Each value that apitool tries meets the schema under "not", so the schema has no test value.');
      else this.values(raw, path, schema);
    });
    return schema;
  }

  /** Reads `title`, `description`, the marks and `nullable` of `raw`, and returns the ones the file holds. */
  private annotations(raw: YamlMap, path: Path, schema: Schema): Partial<Common> {
    const own: Partial<Common> = {};
    for (const key of ["title", "description"] as const) {
      const text = this.text(raw, key, path);
      if (text !== undefined) own[key] = text;
    }
    for (const key of ["deprecated", "readOnly", "writeOnly"] as const) {
      const flag = lookup(raw, key);
      if (flag === undefined) continue;
      if (typeof flag !== "boolean") this.error([...path, key], FLAG_MESSAGE(key));
      else own[key] = flag;
    }
    const nullable = lookup(raw, "nullable");
    if (nullable !== undefined && typeof nullable !== "boolean") this.error([...path, "nullable"], FLAG_MESSAGE("nullable"));
    else if (nullable === true) own.nullable = true;
    if (lookup(raw, "readOnly") === true && lookup(raw, "writeOnly") === true) {
      this.error([...path, "writeOnly"], 'Write true for one of "readOnly" and "writeOnly".');
    }
    Object.assign(schema, own);
    return own;
  }

  /** Reads `default` and `example` of `raw`, each a valid value of `schema`. */
  private values(raw: YamlMap, path: Path, schema: Schema): void {
    for (const key of ["default", "example"] as const) {
      const value = lookup(raw, key);
      if (value === undefined) continue;
      if (findViolation(schema, plain(value)) !== null) this.error([...path, key], `Write a valid value of this schema for "${key}".`);
      else schema[key] = plain(value);
    }
  }

  /** Reads one schema. Returns `undefined` when the schema has an error. */
  schema(raw: unknown, path: Path, ctx: SchemaContext): Schema | undefined {
    const before = this.errors.length;
    if (!isMapValue(raw)) {
      this.error(path, "Write a schema as a mapping of keys and values.");
      return undefined;
    }
    if (lookup(raw, "$ref") !== undefined) return this.reference(raw, path, ctx);
    if (lookup(raw, "allOf") !== undefined) return this.allOf(raw, path, ctx);
    const union = (["anyOf", "oneOf"] as const).find((key) => lookup(raw, key) !== undefined);
    if (union !== undefined) return this.union(raw, union, path, ctx);
    if (lookup(raw, "not") !== undefined) return this.not(raw, path, ctx);
    const type = lookup(raw, "type");
    if (!TYPES.includes(type as never)) {
      this.error(
        [...path, "type"],
        'Write one of string, integer, number, boolean, array, object and any for "type".',
      );
      return undefined;
    }
    const typeName = type as (typeof TYPES)[number];
    // A value of any type includes null, so the type takes no `nullable`.
    const allowed = [...SCHEMA_KEYS[typeName], ...ANNOTATION_KEYS, ...(typeName === "any" ? [] : ["nullable"])];
    if (typeName === "string" && (ctx.input || ctx.inDefinition) && !ctx.itemExamples) allowed.push("examples");
    this.map(raw, path, allowed);

    if (typeName !== "string" && ctx.itemExamples?.value !== undefined) {
      this.error(ctx.itemExamples.path, 'Write "examples" for an item that has a pattern.');
    }

    let schema: Schema | undefined;
    if (typeName === "string") schema = this.stringSchema(raw, path, ctx);
    else if (typeName === "integer" || typeName === "number") schema = this.numericSchema(raw, typeName, path, ctx);
    else if (typeName === "boolean") schema = this.booleanSchema(raw, path);
    else if (typeName === "array") schema = this.arraySchema(raw, path, ctx);
    else if (typeName === "any") schema = { type: "any" };
    else schema = this.objectSchema(raw, path, ctx);
    this.annotations(raw, path, schema ?? ({} as Schema));
    if (this.errors.length > before || !schema) return undefined;
    const complete = schema;
    this.later(() => this.values(raw, path, complete));
    return this.errors.length === before ? schema : undefined;
  }

  /** The headers of a response: a name maps to `required` and a schema of a scalar type. */
  private responseHeaders(raw: unknown, path: Path): ResponseHeader[] {
    const headers: ResponseHeader[] = [];
    const names = new Set<string>();
    for (const [name, rawHeader] of entries(this.map(raw, path) ?? new Map())) {
      const at = [...path, name];
      const lowered = asciiLower(name);
      if (!HEADER_NAME.test(name)) {
        this.error(at, `Name a response header with the characters of an HTTP header name: ${name}`);
      } else if (lowered === "content-type") {
        this.error(at, 'Write the content type of a response under "contentType". The handler writes the header "content-type" from it.');
      } else if (names.has(lowered)) {
        this.error(at, `Give the headers of a response names that differ without regard to case: ${name}`);
      }
      names.add(lowered);
      const map = this.map(rawHeader, at, ["required", "schema"]);
      if (!map) continue;
      const required = lookup(map, "required");
      if (typeof required !== "boolean") this.error([...at, "required"], 'Write true or false for "required".');
      if (lookup(map, "schema") === undefined) {
        this.error(at, 'Write "schema".');
        continue;
      }
      const schema = this.schema(lookup(map, "schema"), [...at, "schema"], { input: false });
      if (!schema) continue;
      if (!isScalarSchema(schema)) {
        this.error([...at, "schema", "type"], "Write string, integer, number or boolean for the type of a response header.");
      } else if (typeof required === "boolean") {
        headers.push({ name, required, schema });
      }
    }
    return headers;
  }

  /** What a response carries apart from its status, or `undefined` after an error. */
  private responseDef(map: YamlMap, path: Path): ResponseDef | undefined {
    const before = this.errors.length;
    const def: ResponseDef = {};
    const description = this.text(map, "description", path);
    if (description !== undefined) def.description = description;
    const rawSchema = lookup(map, "schema");
    if (rawSchema !== undefined) {
      const schema = this.schema(rawSchema, [...path, "schema"], { input: false });
      if (schema) def.schema = schema;
    }
    const rawHeaders = lookup(map, "headers");
    const headers = rawHeaders === undefined ? [] : this.responseHeaders(rawHeaders, [...path, "headers"]);
    if (headers.length > 0) def.headers = headers;
    const contentType = lookup(map, "contentType");
    if (contentType !== undefined) {
      const plain = contentType === TEXT_TYPE || contentType === BINARY_TYPE;
      if (typeof contentType !== "string" || !(contentType === JSON_TYPE || JSON_SUFFIX_TYPE.test(contentType) || plain)) {
        this.error([...path, "contentType"], `Write ${JSON_TYPE}, a media type that ends in +json, ${TEXT_TYPE} or ${BINARY_TYPE} for "contentType".`);
      } else if (rawSchema === undefined) {
        this.error([...path, "contentType"], 'Write "contentType" for a response with a "schema".');
      } else {
        def.contentType = contentType;
        const body = def.schema;
        // The callback returns the text or the bytes themselves, so the schema holds nothing that JSON alone can write.
        const keywords = body?.type === "string" && (body.minLength ?? body.maxLength ?? body.enum ?? body.pattern ?? body.format ?? body.const) !== undefined;
        if (contentType === TEXT_TYPE && body && (body.type !== "string" || body.nullable)) {
          this.error([...path, "schema"], `Write a schema of the type string without "nullable" for a response of the content type ${TEXT_TYPE}.`);
        } else if (contentType === BINARY_TYPE && body && (body.type !== "string" || body.nullable || keywords || (body.formatHint ?? "binary") !== "binary")) {
          this.error([...path, "schema"], `Write "{ type: string }" or "{ type: string, format: binary }" as the schema of a response of the content type ${BINARY_TYPE}.`);
        }
      }
    }
    return this.errors.length === before ? def : undefined;
  }

  private outputDef(raw: unknown, path: Path): OutputDef | undefined {
    const map = this.map(raw, path, RESPONSE_KEYS);
    if (!map) return undefined;
    const status = this.integer(map, "status", path, 100, 599);
    if (lookup(map, "status") === undefined) this.error(path, 'Write "status".');
    const def = this.responseDef(map, path);
    return status !== undefined && def ? { status, ...def } : undefined;
  }

  /** A response of `output` beside `accepted` and `rejected`: its status is an integer or the word `default`. */
  private namedOutput(name: string, raw: unknown, path: Path): NamedOutput | undefined {
    const map = this.map(raw, path, RESPONSE_KEYS);
    if (!map) return undefined;
    const rawStatus = lookup(map, "status");
    let status: number | "default" | undefined;
    if (rawStatus === undefined) {
      this.error(path, 'Write "status".');
    } else if (rawStatus === "default") {
      status = "default";
    } else if (typeof rawStatus === "number" && Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599) {
      status = rawStatus;
    } else {
      this.error([...path, "status"], 'Write an integer from 100 to 599 or the word default for "status".');
    }
    const def = this.responseDef(map, path);
    return status !== undefined && def ? { name, status, ...def } : undefined;
  }

  /** The flows of an `oauth2` scheme, or `undefined` after an error. */
  private flows(raw: unknown, path: Path): { [Flow in (typeof OAUTH_FLOWS)[number]]?: OAuthFlow } | undefined {
    const before = this.errors.length;
    const map = this.map(raw, path, OAUTH_FLOWS);
    if (!map) return undefined;
    const flows: { [Flow in (typeof OAUTH_FLOWS)[number]]?: OAuthFlow } = {};
    for (const name of OAUTH_FLOWS) {
      const rawFlow = lookup(map, name);
      if (rawFlow === undefined) continue;
      const at: Path = [...path, name];
      const flowMap = this.map(rawFlow, at, [...FLOW_URLS[name], "refreshUrl", "scopes"]);
      if (!flowMap) continue;
      const flow: OAuthFlow = { scopes: {} };
      for (const key of FLOW_URLS[name]) {
        const url = this.needed(flowMap, key, at);
        if (url !== undefined) flow[key] = url;
      }
      const refreshUrl = this.text(flowMap, "refreshUrl", at);
      if (refreshUrl !== undefined) flow.refreshUrl = refreshUrl;
      const rawScopes = lookup(flowMap, "scopes");
      if (rawScopes === undefined) this.error(at, 'Write "scopes".');
      const scopes = rawScopes === undefined ? undefined : this.map(rawScopes, [...at, "scopes"]);
      for (const [scope, description] of scopes ? entries(scopes) : []) {
        if (typeof description === "string") flow.scopes[scope] = description;
        else this.error([...at, "scopes", scope], `Write the description of the scope "${scope}" as a string.`);
      }
      // The documents write the URLs before the scopes.
      const { scopes: offered, ...urls } = flow;
      flows[name] = { ...urls, scopes: offered };
    }
    if (this.errors.length === before && Object.keys(flows).length === 0) {
      this.error(path, `Write one or more of ${OAUTH_FLOWS.join(", ")} in "flows".`);
    }
    return this.errors.length === before ? flows : undefined;
  }

  /** The security schemes of the endpoint, or `undefined` for a spec without the key. */
  private security(root: YamlMap): SecurityScheme[] | undefined {
    const raw = lookup(root, "security");
    if (raw === undefined) return undefined;
    if (!Array.isArray(raw) || raw.length === 0) {
      this.error(["security"], 'Write "security" as a list of one or more schemes.');
      return undefined;
    }
    const schemes: SecurityScheme[] = [];
    const ids = new Set<string>();
    raw.forEach((rawScheme, index) => {
      const path: Path = ["security", index];
      const map = this.map(rawScheme, path);
      if (!map) return;
      const before = this.errors.length;
      const id = lookup(map, "id");
      if (typeof id !== "string" || !SCHEME_ID.test(id)) {
        this.error([...path, "id"], 'Write "id" as a string of letters, digits, ".", "-" and "_".');
        return;
      }
      if (ids.has(id)) this.error([...path, "id"], `The scheme id "${id}" appears more than once.`);
      ids.add(id);
      const type = this.member(map, "type", path, SCHEME_TYPES);
      if (type === undefined) return;
      this.map(map, path, SCHEME_KEYS[type]);
      let scheme: SecurityScheme | undefined;
      if (type === "apiKey") {
        const place = this.member(map, "in", path, API_KEY_PLACES);
        const name = this.needed(map, "name", path);
        if (place !== undefined && name !== undefined) scheme = { id, type, in: place, name };
      } else if (type === "http") {
        const httpScheme = this.member(map, "scheme", path, HTTP_SCHEMES);
        const bearerFormat = this.text(map, "bearerFormat", path);
        if (bearerFormat !== undefined && httpScheme === "basic") this.error([...path, "bearerFormat"], 'Write "bearerFormat" for the scheme bearer.');
        if (httpScheme !== undefined) scheme = { id, type, scheme: httpScheme, ...(bearerFormat === undefined ? {} : { bearerFormat }) };
      } else if (type === "oauth2") {
        const rawFlows = lookup(map, "flows");
        if (rawFlows === undefined) this.error(path, 'Write "flows".');
        const flows = rawFlows === undefined ? undefined : this.flows(rawFlows, [...path, "flows"]);
        const scopes = this.texts(map, "scopes", path) ?? [];
        if (flows) {
          const offered = new Set(Object.values(flows).flatMap((flow) => Object.keys(flow.scopes)));
          for (const scope of scopes) {
            if (!offered.has(scope)) this.error([...path, "scopes"], `Write scopes that a flow of the scheme offers. No flow offers "${scope}".`);
          }
          scheme = { id, type, flows, scopes };
        }
      } else {
        const openIdConnectUrl = this.needed(map, "openIdConnectUrl", path);
        const scopes = this.texts(map, "scopes", path) ?? [];
        if (openIdConnectUrl !== undefined) scheme = { id, type, openIdConnectUrl, scopes };
      }
      if (scheme && this.errors.length === before) schemes.push(scheme);
    });
    return schemes;
  }

  private items(root: YamlMap, pathTemplate: string | undefined): { locations: Location[]; items: Item[] } {
    const locations: Location[] = [];
    const items: Item[] = [];
    const rawInput = lookup(root, "input");
    const input = rawInput === undefined ? undefined : this.map(rawInput, ["input"], LOCATIONS);
    const seen = new Set<string>();
    for (const [location, rawItems] of input ? entries(input) : []) {
      if (!LOCATIONS.includes(location as Location)) continue;
      const itemMap = this.map(rawItems, ["input", location]);
      if (!itemMap) continue;
      locations.push(location as Location);
      for (const [name, rawItem] of entries(itemMap)) {
        const path: Path = ["input", location, name];
        this.name(name, path, "item");
        if (seen.has(name)) this.error(path, `The item name "${name}" appears more than once. Keep each item name unique in the spec file.`);
        seen.add(name);
        const itemDef = this.map(rawItem, path, ["required", "schema", "examples", "description", "deprecated", ...(location === "query" ? ["style"] : [])]);
        if (!itemDef) continue;
        const style = lookup(itemDef, "style") === undefined ? "json" : this.member(itemDef, "style", path, STYLES);
        const description = lookup(itemDef, "description");
        if (description !== undefined && (typeof description !== "string" || description === "")) {
          this.error([...path, "description"], TEXT_MESSAGE("description"));
        }
        const deprecated = lookup(itemDef, "deprecated");
        if (deprecated !== undefined && typeof deprecated !== "boolean") this.error([...path, "deprecated"], FLAG_MESSAGE("deprecated"));
        const rawSchema = lookup(itemDef, "schema");
        for (const key of ["description", "deprecated"] as const) {
          // The document of a body holds one schema per item, which has one place for the key.
          if (location === "body" && lookup(itemDef, key) !== undefined && isMapValue(rawSchema) && lookup(rawSchema, key) !== undefined) {
            this.error([...path, key], `Write "${key}" either on the item or on its schema for an item under body.`);
          }
        }
        const required = lookup(itemDef, "required");
        if (typeof required !== "boolean") {
          this.error([...path, "required"], 'Write true or false for "required".');
        } else if (location === "path" && !required) {
          this.error([...path, "required"], 'Write true for "required" of an item under path.');
        }
        if (location === "path" && pathTemplate !== undefined && !pathTemplate.includes(`{${name}}`)) {
          this.error(path, `The item "${name}" under path has no {${name}} in "path".`);
        }
        if (lookup(itemDef, "schema") === undefined) {
          this.error(path, 'Write "schema".');
          continue;
        }
        const schema = this.schema(lookup(itemDef, "schema"), [...path, "schema"], {
          input: true,
          itemExamples: { value: lookup(itemDef, "examples"), path: [...path, "examples"] },
        });
        if (name === ROOT && location !== "body") {
          this.error(path, 'Write the item "$root" under body: its schema is the schema of the whole body.');
        } else if (name === ROOT && required === false) {
          this.error([...path, "required"], 'Write true for "required" of the item "$root".');
        }
        if (schema && location === "cookie" && !isScalarSchema(schema)) {
          this.error([...path, "schema"], "Write a schema of the type string, integer, number or boolean for an item under cookie.");
        } else if (schema && typeof required === "boolean") {
          const item: Item = { name, location: location as Location, required, schema };
          if (typeof description === "string") item.description = description;
          if (typeof deprecated === "boolean") item.deprecated = deprecated;
          if (style !== undefined && style !== "json") {
            const scalars = schema.type === "array" && isScalarSchema(schema.items);
            if (style === "deepObject" ? schema.type !== "object" && schema.type !== "array" : !scalars) {
              this.error(
                [...path, "style"],
                style === "deepObject"
                  ? 'Write the style deepObject for an item of the type object or array.'
                  : `Write the style ${style} for an array of strings, integers, numbers or booleans.`,
              );
            } else {
              item.style = style as Style;
            }
          }
          items.push(item);
        }
      }
    }
    const beside = items.filter((item) => item.location === "body" && item.name !== ROOT);
    if (beside.length > 0 && items.some((item) => item.location === "body" && item.name === ROOT)) {
      this.error(["input", "body", (beside[0] as Item).name], 'Write the item "$root" as the one item under body.');
    }
    // The handlers read the items of the location cookie from that header.
    const cookieHeader = locations.includes("cookie") ? items.find((item) => item.location === "header" && asciiLower(item.name) === "cookie") : undefined;
    if (cookieHeader) this.error(["input", "header", cookieHeader.name], 'Write the cookies of the header "Cookie" as items under "cookie".');
    if (pathTemplate !== undefined && this.errors.length === 0) {
      for (const match of pathTemplate.matchAll(/\{([^{}]*)\}/g)) {
        if (!items.some((item) => item.location === "path" && item.name === match[1])) {
          this.error(["path"], `{${match[1]}} in "path" has no item under input.path.`);
        }
      }
    }
    return { locations, items };
  }

  private rules(root: YamlMap, items: Item[]): Rule[] {
    const raw = lookup(root, "rules");
    if (raw === undefined) return [];
    if (!Array.isArray(raw)) {
      this.error(["rules"], 'Write "rules" as a list of rules.');
      return [];
    }
    const rules: Rule[] = [];
    const ids = new Set<string>();
    raw.forEach((rawRule, index) => {
      const path: Path = ["rules", index];
      const map = this.map(rawRule, path, ["id", "when", "require", "forbid", "response"]);
      if (!map) return;
      const before = this.errors.length;
      const id = lookup(map, "id");
      if (typeof id !== "string" || id === "" || id.includes(":")) {
        this.error([...path, "id"], 'Write "id" as a string of at least one character without ":".');
      } else if (ids.has(id)) {
        this.error([...path, "id"], `The rule id "${id}" appears more than once.`);
      } else {
        ids.add(id);
      }

      const used = new Set<string>();
      const use = (name: string, at: Path): void => {
        if (used.has(name)) this.error(at, `The item "${name}" appears more than once in one rule.`);
        used.add(name);
      };

      const when: Rule["when"] = [];
      const rawWhen = lookup(map, "when");
      const whenMap = isMapValue(rawWhen) ? rawWhen : undefined;
      if (!whenMap || whenMap.size === 0) {
        this.error([...path, "when"], 'Write one or more pairs of an item name and a value in "when".');
      }
      for (const [name, value] of whenMap ? entries(whenMap) : []) {
        const at: Path = [...path, "when", name];
        const item = items.find((candidate) => candidate.name === name);
        if (!item) {
          this.error(at, `"${name}" in "when" matches no item directly under a location.`);
        } else if (name === ROOT) {
          this.error(at, 'Write items other than "$root" in "when".');
        } else if (isMapValue(value)) {
          this.map(value, at, ["present"]);
          const present = lookup(value, "present");
          if (typeof present !== "boolean") {
            this.error([...at, "present"], FLAG_MESSAGE("present"));
          } else if (item.required) {
            this.error(at, `Write an optional item with "present" in "when". "${name}" is a required item.`);
          } else if (findViolation(item.schema, null) === null) {
            this.error(at, `Write an item whose schema rejects null with "present" in "when". "${name}" takes null.`);
          } else {
            use(name, at);
            when.push({ item: name, present });
          }
        } else if (!isScalarSchema(item.schema)) {
          this.error(at, 'Write an item of type string, integer, number or boolean in "when".');
        } else {
          // The value of an integer of the format int64 is the integer that the file writes.
          const text = isInt64(item.schema) && typeof value === "number" ? this.source(at) : undefined;
          const exact = text !== undefined && DECIMAL.test(text) ? written(text) : undefined;
          const read: unknown = exact !== undefined && exact.s === 0 ? numOf(exact.m) : value;
          if ((typeof read !== "string" && typeof read !== "number" && typeof read !== "bigint" && typeof read !== "boolean") || findViolation(item.schema, read) !== null) {
            this.error(at, `Write a valid value of the item "${name}" in "when".`);
          } else {
            use(name, at);
            when.push({ item: name, value: read });
          }
        }
      }

      const list = (key: "require" | "forbid"): string[] => {
        const rawList = lookup(map, key);
        if (rawList === undefined) return [];
        if (!Array.isArray(rawList) || rawList.some((name) => typeof name !== "string")) {
          this.error([...path, key], `Write "${key}" as a list of item names.`);
          return [];
        }
        const names: string[] = [];
        (rawList as string[]).forEach((name, position) => {
          const at: Path = [...path, key, position];
          const item = items.find((candidate) => candidate.name === name);
          if (!item) {
            this.error(at, `"${name}" in "${key}" matches no item directly under a location.`);
          } else if (item.required) {
            this.error(at, `Write optional items in "${key}". "${name}" is a required item.`);
          } else if (item.schema.nullable) {
            this.error(at, `Write items without "nullable" in "${key}". "${name}" is a nullable item.`);
          } else if (findViolation(item.schema, null) === null) {
            // A validator cannot tell null from a missing item, so the item of a rule has a schema that rejects null.
            this.error(at, `Write items whose schema rejects null in "${key}". "${name}" takes null.`);
          } else {
            use(name, at);
            names.push(name);
          }
        });
        return names;
      };
      const beforeLists = this.errors.length;
      const require = list("require");
      const forbid = list("forbid");
      if (require.length === 0 && forbid.length === 0 && this.errors.length === beforeLists) {
        this.error(path, 'Write one or more items in "require" or "forbid" of a rule.');
      }

      const rawResponse = lookup(map, "response");
      const response = rawResponse === undefined ? undefined : this.outputDef(rawResponse, [...path, "response"]);
      if (this.errors.length === before) {
        const rule: Rule = { id: id as string, when, require, forbid };
        if (response) rule.response = response;
        rules.push(rule);
      }
    });
    return rules;
  }

  spec(): Spec | undefined {
    const rootValue: unknown = this.doc.toJS({ mapAsMap: true });
    this.surrogates(rootValue, []);
    if (this.errors.length > 0) return undefined;
    const root = this.map(rootValue, [], [
      "endpoint",
      "method",
      "path",
      "summary",
      "description",
      "tags",
      "deprecated",
      "security",
      "servers",
      "requestContentType",
      "combination",
      "language",
      "platform",
      "definitions",
      "input",
      "rules",
      "output",
    ]);
    if (!root) return undefined;

    const endpoint = lookup(root, "endpoint");
    if (typeof endpoint !== "string" || !ENDPOINT_ID.test(endpoint)) {
      this.error(
        ["endpoint"],
        'Write "endpoint" as an identifier that starts with a lower-case letter and holds lower-case letters, digits and ".". Keep each "." single and away from the end.',
      );
    }
    const method = lookup(root, "method");
    if (!METHODS.includes(method as never)) {
      this.error(["method"], `Write one of ${METHODS.join(", ")} for "method".`);
    }
    const path = lookup(root, "path");
    if (typeof path !== "string" || !path.startsWith("/")) {
      this.error(["path"], 'Write a path that starts with "/" for "path".');
    }
    const rawCombination = lookup(root, "combination");
    const combination = rawCombination === undefined ? 2 : rawCombination;
    if (combination !== 2 && combination !== 3) {
      this.error(["combination"], 'Write 2 or 3 for "combination".');
    }
    const language = lookup(root, "language");
    if (language !== undefined && !LANGS.includes(language as never)) {
      this.error(["language"], `Write one of ${LANGS.slice(0, -1).join(", ")} and ${LANGS.at(-1)} for "language".`);
    }
    const platform = lookup(root, "platform");
    if (platform !== undefined && !PLATFORMS.includes(platform as never)) {
      this.error(["platform"], `Write one of ${PLATFORMS.slice(0, -1).join(", ")} and ${PLATFORMS.at(-1)} for "platform".`);
    }

    const summary = this.text(root, "summary", []);
    const description = this.text(root, "description", []);
    const tags = this.texts(root, "tags", []);
    if (tags?.length === 0) this.error(["tags"], 'Write one or more tags in "tags".');
    const deprecated = lookup(root, "deprecated");
    if (deprecated !== undefined && typeof deprecated !== "boolean") this.error(["deprecated"], FLAG_MESSAGE("deprecated"));
    const security = this.security(root);
    const servers = this.texts(root, "servers", []);
    if (servers?.length === 0) this.error(["servers"], 'Write one or more URLs in "servers".');
    servers?.forEach((url, index) => {
      if (/[\s{}]/.test(url)) this.error(["servers", index], 'Write a URL without white space, "{" and "}" in "servers".');
    });
    const requestContentType = lookup(root, "requestContentType") === undefined ? JSON_TYPE : this.member(root, "requestContentType", [], [JSON_TYPE, FORM_TYPE, MULTIPART_TYPE, BINARY_TYPE]);

    const rawDefinitions = lookup(root, "definitions");
    const written = rawDefinitions === undefined ? undefined : this.map(rawDefinitions, ["definitions"]);
    for (const [name, raw] of written ? entries(written) : []) {
      if (DEFINITION_NAME.test(name)) this.sources.set(name, raw);
      else this.error(["definitions", name], "Write the name of a definition with an upper-case letter first, then letters and digits.");
    }

    const { locations, items } = this.items(root, typeof path === "string" ? path : undefined);
    const rules = this.errors.length === 0 ? this.rules(root, items) : [];

    let accepted: OutputDef | undefined;
    let rejected: OutputDef | undefined;
    const others: NamedOutput[] = [];
    const rawOutput = lookup(root, "output");
    if (rawOutput === undefined) {
      this.error([], 'Write "output".');
    } else {
      const output = this.map(rawOutput, ["output"]);
      for (const key of output ? (["accepted", "rejected"] as const) : []) {
        const raw = lookup(output as YamlMap, key);
        if (raw === undefined) {
          this.error(["output"], `Write "${key}" in "output".`);
        } else if (key === "accepted") {
          accepted = this.outputDef(raw, ["output", key]);
        } else {
          rejected = this.outputDef(raw, ["output", key]);
        }
      }
      // The generated code names a type after each response, so two names that differ by "_" alone would share one.
      const taken = new Map<string, string>([["accepted", "accepted"], ["rejected", "rejected"]]);
      const statuses = new Map<number | "default", string>();
      if (accepted) statuses.set(accepted.status, "accepted");
      if (rejected) statuses.set(rejected.status, "rejected");
      for (const [name, raw] of output ? entries(output) : []) {
        if (name === "accepted" || name === "rejected") continue;
        const path = ["output", name];
        const stem = name.replaceAll("_", "");
        if (!RESPONSE_NAME.test(name)) {
          this.error(path, `Name a response with a lower-case letter first, then lower-case letters, digits and "_": ${name}`);
          continue;
        }
        if (taken.has(stem)) {
          this.error(path, `Give responses names that differ apart from "_". "${name}" and "${taken.get(stem)}" differ by "_" alone.`);
          continue;
        }
        taken.set(stem, name);
        const def = this.namedOutput(name, raw, path);
        if (!def) continue;
        const same = statuses.get(def.status);
        if (same !== undefined) {
          this.error([...path, "status"], `Give the response "${name}" a status that no other response of "output" has. "${same}" has ${def.status}.`);
          continue;
        }
        statuses.set(def.status, name);
        others.push(def);
      }
    }

    // A definition that no schema refers to is read as a schema of `output`, so that its errors are reported.
    for (const name of this.sources.keys()) {
      if (!this.resolved.input.has(name) && !this.resolved.output.has(name)) this.definition(name, false);
    }
    const definitions: Definition[] = [...this.sources.keys()].map((name) => {
      const definition: Definition = { name };
      const input = this.resolved.input.get(name);
      const output = this.resolved.output.get(name);
      if (input) definition.input = input;
      if (output) definition.output = output;
      return definition;
    });

    if (this.errors.length > 0 || !accepted || !rejected) return undefined;
    const spec: Spec = {
      endpoint: endpoint as string,
      method: method as string,
      path: path as string,
      combination: combination as 2 | 3,
      locations,
      items,
      rules,
      output: { accepted, rejected, others },
    };
    if (summary !== undefined) spec.summary = summary;
    if (description !== undefined) spec.description = description;
    if (tags !== undefined) spec.tags = tags;
    if (typeof deprecated === "boolean") spec.deprecated = deprecated;
    if (security !== undefined) spec.security = security;
    if (servers !== undefined) spec.servers = servers;
    if (definitions.length > 0) spec.definitions = definitions;
    if (requestContentType === FORM_TYPE) {
      if (rootItem(spec)) this.error(["input", "body", ROOT], 'Write the item "$root" for a body of JSON. A form body has its fields as items.');
      else if (locations.includes("body")) spec.requestContentType = FORM_TYPE;
      else this.error(["requestContentType"], 'Write "requestContentType" for a spec with "body" under "input".');
    }
    const bodyItems = items.filter((item) => item.location === "body");
    // A handler gives the bytes of a part or of a body as Base64 text, which the keywords of a string cannot judge.
    const bytes = (schema: Schema): boolean =>
      isBinary(schema) && schema.type === "string" && !schema.nullable && (schema.minLength ?? schema.maxLength ?? schema.enum ?? schema.pattern ?? schema.format ?? schema.const) === undefined;
    const BYTES_MESSAGE = 'Write "{ type: string, format: binary }" without other keywords for bytes.';
    if (requestContentType === MULTIPART_TYPE) {
      const typed = items.find((item) => item.location === "header" && asciiLower(item.name) === "content-type");
      if (rootItem(spec)) this.error(["input", "body", ROOT], 'Write the parts of a multipart body as items. The item "$root" stands for a body of JSON or of bytes.');
      else if (!locations.includes("body")) this.error(["requestContentType"], 'Write "requestContentType" for a spec with "body" under "input".');
      else if (typed) this.error(["input", "header", typed.name], 'Leave the header "Content-Type" out of the items of a spec with a multipart body. The handler reads the boundary from it.');
      else spec.requestContentType = MULTIPART_TYPE;
      for (const item of bodyItems) {
        if (isBinary(partSchema(item)) && !bytes(partSchema(item))) this.error(["input", "body", item.name, "schema"], BYTES_MESSAGE);
      }
    }
    if (requestContentType === BINARY_TYPE) {
      const whole = rootItem(spec);
      if (!whole) this.error(["requestContentType"], `Write the item "$root" under "body" for the "requestContentType" ${BINARY_TYPE}.`);
      else if (!bytes(whole.schema)) this.error(["input", "body", ROOT, "schema"], BYTES_MESSAGE);
      else spec.requestContentType = BINARY_TYPE;
    }
    // The decoding rule reads the text of a place by the one type of its schema.
    for (const item of decodedItems(spec)) {
      const read = (part: Schema): boolean => part.type === "anyOf" || part.type === "oneOf" || (part.type === "any" && part.not !== undefined) || (part.type === "object" && part.patternProperties !== undefined);
      if (schemasOf(item.schema).some(read)) {
        this.error(["input", item.location, item.name, "schema"], 'Write the schema of a form field and of an item of the style deepObject without "anyOf", "oneOf", "not" and "patternProperties".');
      }
    }
    if (this.errors.length > 0) return undefined;
    if (language !== undefined) spec.language = language as Lang;
    if (platform !== undefined) {
      spec.platform = platform as Platform;
      for (const problem of handlerProblems(spec, platform as Platform)) this.error(problem.location?.split(".") ?? [], problem.message);
      if (this.errors.length > 0) return undefined;
    }
    return spec;
  }
}

/** @throws ApitoolError with one `spec_format` error per finding. */
export function parseSpec(text: string): Spec {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines });
  if (doc.errors.length > 0) {
    throw new ApitoolError(
      doc.errors.map((e) => {
        const item: ErrorItem = { code: "spec_format", message: `Could not read the file as YAML. ${e.message}`, location: "" };
        const line = e.linePos?.[0].line;
        if (line !== undefined) item.line = line;
        return item;
      }),
    );
  }
  const loader = new Loader(doc, lines);
  const spec = loader.spec();
  if (!spec) {
    throw new ApitoolError(loader.errors);
  }
  return spec;
}
