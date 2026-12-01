import { type Document, isAlias, isMap, isScalar, isSeq, LineCounter, parseDocument } from "yaml";
import { decCmp, decIsMultiple, decOf, decParse, decSignificantDigits, MAX_SAFE } from "./decimal.js";
import { ApitoolError, type ErrorItem } from "./errors.js";
import { findViolation, isWellFormed } from "./judge.js";
import { compilePattern, parsePattern, PatternSyntaxError } from "./regex.js";
import {
  type ArraySchema,
  ENDPOINT_ID,
  FORMATS,
  type Item,
  type Location,
  LOCATIONS,
  METHODS,
  type NumericSchema,
  type ObjectSchema,
  type OutputDef,
  type Rule,
  type Scalar,
  type Schema,
  type Spec,
  type StringSchema,
} from "./schema.js";
import { hasValidBase } from "./values.js";

/** A key of a mapping, or the index of a sequence element. */
type Segment = string | number;
type Path = Segment[];
type YamlMap = Map<unknown, unknown>;

const TYPES = ["string", "integer", "number", "boolean", "array", "object"] as const;
const NAME_FORBIDDEN = /[.[\]:]/;
// A JavaScript object answers these names for a key it does not hold, so a validator cannot tell a missing item.
const INHERITED_NAMES = new Set(Object.getOwnPropertyNames(Object.prototype));
const DECIMAL = /^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$/;

const SCHEMA_KEYS: Record<(typeof TYPES)[number], string[]> = {
  string: ["type", "minLength", "maxLength", "enum", "pattern", "format"],
  integer: ["type", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"],
  number: ["type", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"],
  boolean: ["type"],
  array: ["type", "minItems", "maxItems", "items"],
  object: ["type", "properties", "required"],
};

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

interface SchemaContext {
  /** Whether the schema describes an input item, which needs a base value, and `examples` when it has `pattern`. */
  input: boolean;
  /** For an item directly under a location: the `examples` beside its `schema`, and their path. */
  itemExamples?: { value: unknown; path: Path };
}

class Loader {
  readonly errors: ErrorItem[] = [];

  constructor(
    private readonly doc: Document.Parsed,
    private readonly lines: LineCounter,
  ) {}

  error(path: Path, message: string): void {
    const item: ErrorItem = { code: "spec_format", message, location: formatLocation(path) };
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
    const message = "対になっていないサロゲートを含む文字列は使用できません。";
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
      this.error(path, "キーと値の組で記述してください。");
      return undefined;
    }
    if (allowed) {
      for (const [key] of entries(value)) {
        if (!allowed.includes(key)) this.error([...path, key], `「${key}」は、ここでは使用できないキーです。`);
      }
    }
    return value;
  }

  private integer(map: YamlMap, key: string, path: Path, min: number, max: number): number | undefined {
    const value = lookup(map, key);
    if (value === undefined) return undefined;
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
      this.error([...path, key], `「${key}」には、${min} 以上 ${max} 以下の整数を記述してください。`);
      return undefined;
    }
    return value;
  }

  private name(name: string, path: Path, input: boolean): void {
    if (input && (name === "" || NAME_FORBIDDEN.test(name))) {
      this.error(path, "項目名とプロパティ名には、「.」「[」「]」「:」を除く1文字以上の文字列を記述してください。");
    } else if (INHERITED_NAMES.has(name)) {
      this.error(path, `「${name}」は、JavaScript のオブジェクトが初めから持つ名前のため、項目名とプロパティ名に使用できません。`);
    }
  }

  private numericSchema(map: YamlMap, type: "integer" | "number", path: Path, ctx: SchemaContext): NumericSchema {
    const schema: NumericSchema = { type };
    const before = this.errors.length;
    const keys = ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"] as const;
    for (const key of keys) {
      const value = lookup(map, key);
      if (value === undefined) continue;
      // YAML hands over a double; the text tells whether the double is the number the file writes.
      const text = this.source([...path, key]);
      const exact = text !== undefined && DECIMAL.test(text) ? written(text) : undefined;
      if (typeof value !== "number" || !Number.isFinite(value)) {
        this.error([...path, key], `「${key}」には数値を記述してください。`);
      } else if (type === "integer" && (!Number.isInteger(value) || Math.abs(value) > MAX_SAFE || exact === undefined || decCmp(exact, decOf(value)) !== 0)) {
        this.error([...path, key], `integer の「${key}」には、絶対値が ${MAX_SAFE} 以下の整数を、10進数で記述してください。`);
      } else if (type === "number" && (exact === undefined || decCmp(exact, decOf(value)) !== 0 || decSignificantDigits(exact) > 15)) {
        this.error([...path, key], `number の「${key}」には、有効数字15桁以下の10進数を記述してください。`);
      } else {
        schema[key] = value;
      }
    }
    if (schema.minimum !== undefined && schema.exclusiveMinimum !== undefined) {
      this.error([...path, "exclusiveMinimum"], "下限は、minimum と exclusiveMinimum のどちらか一方で記述してください。");
    }
    if (schema.maximum !== undefined && schema.exclusiveMaximum !== undefined) {
      this.error([...path, "exclusiveMaximum"], "上限は、maximum と exclusiveMaximum のどちらか一方で記述してください。");
    }
    const multipleOf = schema.multipleOf;
    if (multipleOf !== undefined) {
      if (multipleOf <= 0) {
        this.error([...path, "multipleOf"], "「multipleOf」には正の値を記述してください。");
        delete schema.multipleOf;
      } else if (type === "number" && decOf(multipleOf).s > 6) {
        this.error([...path, "multipleOf"], "number の「multipleOf」には、小数点以下6桁までの10進数を記述してください。");
        delete schema.multipleOf;
      } else {
        for (const key of ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum"] as const) {
          const bound = schema[key];
          if (bound !== undefined && !decIsMultiple(decOf(bound), decOf(multipleOf))) {
            this.error([...path, key], `「${key}」には、multipleOf の倍数を記述してください。`);
          }
        }
      }
    }
    const lower = schema.minimum ?? schema.exclusiveMinimum;
    const upper = schema.maximum ?? schema.exclusiveMaximum;
    if (lower !== undefined && upper !== undefined && lower > upper) {
      this.error(path, "上限には、下限以上の値を記述してください。");
    } else if (ctx.input && this.errors.length === before && !hasValidBase(schema)) {
      this.error(path, "下限と上限の間に、制約を満たす値がありません。");
    }
    return schema;
  }

  private examples(schema: StringSchema, source: { value: unknown; path: Path }, pattern: RegExp | undefined): void {
    const map = this.map(source.value, source.path, ["valid", "invalid"]);
    if (!map) return;
    const valid = lookup(map, "valid");
    const invalid = lookup(map, "invalid");
    if (typeof valid !== "string") {
      this.error([...source.path, "valid"], "「valid」には、pattern に一致する文字列を記述してください。");
    } else if (pattern && !pattern.test(valid)) {
      this.error([...source.path, "valid"], `「valid」の値が pattern に一致しません: ${JSON.stringify(valid)}`);
    }
    if (typeof invalid !== "string") {
      this.error([...source.path, "invalid"], "「invalid」には、pattern に一致しない文字列を記述してください。");
    } else if (pattern?.test(invalid)) {
      this.error([...source.path, "invalid"], `「invalid」の値が pattern に一致します: ${JSON.stringify(invalid)}`);
    }
    if (typeof valid === "string" && typeof invalid === "string") {
      schema.examples = { valid, invalid };
    }
  }

  private stringSchema(map: YamlMap, path: Path, ctx: SchemaContext): StringSchema {
    const schema: StringSchema = { type: "string" };
    const minLength = this.integer(map, "minLength", path, 0, MAX_SAFE);
    const maxLength = this.integer(map, "maxLength", path, 0, MAX_SAFE);
    if (minLength !== undefined) schema.minLength = minLength;
    if (maxLength !== undefined) schema.maxLength = maxLength;
    if (minLength !== undefined && maxLength !== undefined && minLength > maxLength) {
      this.error([...path, "maxLength"], "「maxLength」には、minLength 以上の値を記述してください。");
    }

    const members = lookup(map, "enum");
    if (members !== undefined) {
      if (
        !Array.isArray(members) ||
        members.length === 0 ||
        members.some((member) => typeof member !== "string") ||
        new Set(members).size !== members.length
      ) {
        this.error([...path, "enum"], "「enum」には、重複のない文字列を1つ以上、配列で記述してください。");
      } else {
        schema.enum = members as string[];
      }
    }

    let compiled: RegExp | undefined;
    const pattern = lookup(map, "pattern");
    if (pattern !== undefined) {
      if (typeof pattern !== "string") {
        this.error([...path, "pattern"], "「pattern」には文字列を記述してください。");
      } else {
        try {
          parsePattern(pattern);
          compiled = compilePattern(pattern);
          schema.pattern = pattern;
        } catch (e) {
          const detail = e instanceof PatternSyntaxError ? `${e.index + 1} 文字目: ${e.message}` : String(e);
          this.error([...path, "pattern"], `「pattern」に使用できない記述があります。${detail}`);
        }
      }
    }

    const format = lookup(map, "format");
    if (format !== undefined) {
      if (!FORMATS.includes(format as never)) {
        this.error([...path, "format"], "「format」には date、date-time、uuid のいずれかを記述してください。");
      } else {
        schema.format = format as StringSchema["format"];
      }
    }

    const kinds = [
      lookup(map, "minLength") !== undefined || lookup(map, "maxLength") !== undefined,
      members !== undefined,
      pattern !== undefined,
      format !== undefined,
    ].filter(Boolean).length;
    if (kinds > 1) {
      this.error(path, "長さの制約、enum、pattern、format は、1つの項目にいずれか1種類を記述してください。");
    }

    if (ctx.input) {
      const source = ctx.itemExamples ?? { value: lookup(map, "examples"), path: [...path, "examples"] };
      if (pattern !== undefined && source.value === undefined) {
        this.error(source.path, "pattern を記述した項目には、「examples」に valid と invalid を記述してください。");
      } else if (pattern === undefined && source.value !== undefined) {
        this.error(source.path, "「examples」は、pattern を記述した項目に記述してください。");
      } else if (source.value !== undefined) {
        this.examples(schema, source, compiled);
      }
      if (minLength === undefined && maxLength === 0) {
        this.error([...path, "maxLength"], "「maxLength」が 0 の場合は、「minLength」に 0 を記述してください。");
      }
    }
    return schema;
  }

  private arraySchema(map: YamlMap, path: Path, ctx: SchemaContext): ArraySchema | undefined {
    const minItems = this.integer(map, "minItems", path, 0, MAX_SAFE);
    const maxItems = this.integer(map, "maxItems", path, 0, MAX_SAFE);
    if (minItems !== undefined && maxItems !== undefined && minItems > maxItems) {
      this.error([...path, "maxItems"], "「maxItems」には、minItems 以上の値を記述してください。");
    }
    if (ctx.input && maxItems === 0) {
      this.error([...path, "maxItems"], "「maxItems」には、1 以上の値を記述してください。");
    }
    const rawItems = lookup(map, "items");
    if (rawItems === undefined) {
      this.error(path, "array には「items」を記述してください。");
      return undefined;
    }
    const items = this.schema(rawItems, [...path, "items"], { input: ctx.input });
    if (!items) return undefined;
    const schema: ArraySchema = { type: "array", items };
    if (minItems !== undefined) schema.minItems = minItems;
    if (maxItems !== undefined) schema.maxItems = maxItems;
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
        this.name(name, propertyPath, ctx.input);
        const property = this.schema(raw, propertyPath, { input: ctx.input });
        if (property) schema.properties.push({ name, schema: property });
        else complete = false;
      }
    }
    const required = lookup(map, "required");
    if (required !== undefined) {
      if (!Array.isArray(required) || required.some((name) => typeof name !== "string")) {
        this.error([...path, "required"], "「required」には、プロパティ名を配列で記述してください。");
      } else {
        (required as string[]).forEach((name, index) => {
          if (complete && !schema.properties.some((property) => property.name === name)) {
            this.error([...path, "required", index], `「required」の「${name}」が properties にありません。`);
          } else if (schema.required.includes(name)) {
            this.error([...path, "required", index], `「required」に「${name}」が重複しています。`);
          } else {
            schema.required.push(name);
          }
        });
      }
    }
    return complete ? schema : undefined;
  }

  /** Reads one schema. Returns `undefined` when the schema has an error. */
  schema(raw: unknown, path: Path, ctx: SchemaContext): Schema | undefined {
    const before = this.errors.length;
    if (!isMapValue(raw)) {
      this.error(path, "スキーマは、キーと値の組で記述してください。");
      return undefined;
    }
    const type = lookup(raw, "type");
    if (!TYPES.includes(type as never)) {
      this.error(
        [...path, "type"],
        "「type」には string、integer、number、boolean、array、object のいずれかを記述してください。",
      );
      return undefined;
    }
    const typeName = type as (typeof TYPES)[number];
    const allowed = [...SCHEMA_KEYS[typeName]];
    if (typeName === "string" && ctx.input && !ctx.itemExamples) allowed.push("examples");
    this.map(raw, path, allowed);

    if (typeName !== "string" && ctx.itemExamples?.value !== undefined) {
      this.error(ctx.itemExamples.path, "「examples」は、pattern を記述した項目に記述してください。");
    }

    let schema: Schema | undefined;
    if (typeName === "string") schema = this.stringSchema(raw, path, ctx);
    else if (typeName === "integer" || typeName === "number") schema = this.numericSchema(raw, typeName, path, ctx);
    else if (typeName === "boolean") schema = { type: "boolean" };
    else if (typeName === "array") schema = this.arraySchema(raw, path, ctx);
    else schema = this.objectSchema(raw, path, ctx);
    return this.errors.length === before ? schema : undefined;
  }

  private outputDef(raw: unknown, path: Path): OutputDef | undefined {
    const map = this.map(raw, path, ["status", "schema"]);
    if (!map) return undefined;
    const status = this.integer(map, "status", path, 100, 599);
    if (lookup(map, "status") === undefined) this.error(path, "「status」を記述してください。");
    let schema: Schema | undefined;
    if (lookup(map, "schema") === undefined) this.error(path, "「schema」を記述してください。");
    else schema = this.schema(lookup(map, "schema"), [...path, "schema"], { input: false });
    return status !== undefined && schema ? { status, schema } : undefined;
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
        this.name(name, path, true);
        if (seen.has(name)) this.error(path, `項目名「${name}」が重複しています。項目名は、仕様ファイルの中で重複させないでください。`);
        seen.add(name);
        const itemDef = this.map(rawItem, path, ["required", "schema", "examples"]);
        if (!itemDef) continue;
        const required = lookup(itemDef, "required");
        if (typeof required !== "boolean") {
          this.error([...path, "required"], "「required」には true または false を記述してください。");
        } else if (location === "path" && !required) {
          this.error([...path, "required"], "path の項目の「required」には true を記述してください。");
        }
        if (location === "path" && pathTemplate !== undefined && !pathTemplate.includes(`{${name}}`)) {
          this.error(path, `path の項目「${name}」が、「path」の {${name}} にありません。`);
        }
        if (lookup(itemDef, "schema") === undefined) {
          this.error(path, "「schema」を記述してください。");
          continue;
        }
        const schema = this.schema(lookup(itemDef, "schema"), [...path, "schema"], {
          input: true,
          itemExamples: { value: lookup(itemDef, "examples"), path: [...path, "examples"] },
        });
        if (schema && typeof required === "boolean") {
          items.push({ name, location: location as Location, required, schema });
        }
      }
    }
    if (pathTemplate !== undefined && this.errors.length === 0) {
      for (const match of pathTemplate.matchAll(/\{([^{}]*)\}/g)) {
        if (!items.some((item) => item.location === "path" && item.name === match[1])) {
          this.error(["path"], `「path」の {${match[1]}} に対応する項目が、input.path にありません。`);
        }
      }
    }
    return { locations, items };
  }

  private rules(root: YamlMap, items: Item[]): Rule[] {
    const raw = lookup(root, "rules");
    if (raw === undefined) return [];
    if (!Array.isArray(raw)) {
      this.error(["rules"], "「rules」には、条件を配列で記述してください。");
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
        this.error([...path, "id"], "「id」には、「:」を含まない1文字以上の文字列を記述してください。");
      } else if (ids.has(id)) {
        this.error([...path, "id"], `条件の id「${id}」が重複しています。`);
      } else {
        ids.add(id);
      }

      const used = new Set<string>();
      const use = (name: string, at: Path): void => {
        if (used.has(name)) this.error(at, `1つの条件の中に、項目「${name}」を2か所以上記述しています。`);
        used.add(name);
      };

      const when: Rule["when"] = [];
      const rawWhen = lookup(map, "when");
      const whenMap = isMapValue(rawWhen) ? rawWhen : undefined;
      if (!whenMap || whenMap.size === 0) {
        this.error([...path, "when"], "「when」には、項目名と値の組を1つ以上記述してください。");
      }
      for (const [name, value] of whenMap ? entries(whenMap) : []) {
        const at: Path = [...path, "when", name];
        const item = items.find((candidate) => candidate.name === name);
        if (!item) {
          this.error(at, `「when」の「${name}」が、場所の直下の項目にありません。`);
        } else if (item.schema.type === "array" || item.schema.type === "object") {
          this.error(at, "「when」には、string、integer、number、boolean の項目を記述してください。");
        } else if (
          (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") ||
          findViolation(item.schema, value) !== null
        ) {
          this.error(at, `「when」の値には、項目「${name}」の有効な値を記述してください。`);
        } else {
          use(name, at);
          when.push({ item: name, value: value as Scalar });
        }
      }

      const list = (key: "require" | "forbid"): string[] => {
        const rawList = lookup(map, key);
        if (rawList === undefined) return [];
        if (!Array.isArray(rawList) || rawList.some((name) => typeof name !== "string")) {
          this.error([...path, key], `「${key}」には、項目名を配列で記述してください。`);
          return [];
        }
        const names: string[] = [];
        (rawList as string[]).forEach((name, position) => {
          const at: Path = [...path, key, position];
          const item = items.find((candidate) => candidate.name === name);
          if (!item) {
            this.error(at, `「${key}」の「${name}」が、場所の直下の項目にありません。`);
          } else if (item.required) {
            this.error(at, `「${key}」には任意項目を記述してください。「${name}」は必須項目です。`);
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
        this.error(path, "条件には、「require」または「forbid」に、項目を1つ以上記述してください。");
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
    const root = this.map(rootValue, [], ["endpoint", "method", "path", "combination", "input", "rules", "output"]);
    if (!root) return undefined;

    const endpoint = lookup(root, "endpoint");
    if (typeof endpoint !== "string" || !ENDPOINT_ID.test(endpoint)) {
      this.error(
        ["endpoint"],
        "「endpoint」には、英小文字で始まり、英小文字、数字、「.」で構成する識別子を記述してください。「.」は連続させず、末尾には記述しないでください。",
      );
    }
    const method = lookup(root, "method");
    if (!METHODS.includes(method as never)) {
      this.error(["method"], `「method」には ${METHODS.join("、")} のいずれかを記述してください。`);
    }
    const path = lookup(root, "path");
    if (typeof path !== "string" || !path.startsWith("/")) {
      this.error(["path"], "「path」には、「/」で始まるパスを記述してください。");
    }
    const rawCombination = lookup(root, "combination");
    const combination = rawCombination === undefined ? 2 : rawCombination;
    if (combination !== 2 && combination !== 3) {
      this.error(["combination"], "「combination」には 2 または 3 を記述してください。");
    }

    const { locations, items } = this.items(root, typeof path === "string" ? path : undefined);
    const rules = this.errors.length === 0 ? this.rules(root, items) : [];

    let accepted: OutputDef | undefined;
    let rejected: OutputDef | undefined;
    const rawOutput = lookup(root, "output");
    if (rawOutput === undefined) {
      this.error([], "「output」を記述してください。");
    } else {
      const output = this.map(rawOutput, ["output"], ["accepted", "rejected"]);
      for (const key of output ? (["accepted", "rejected"] as const) : []) {
        const raw = lookup(output as YamlMap, key);
        if (raw === undefined) {
          this.error(["output"], `「output」には「${key}」を記述してください。`);
        } else if (key === "accepted") {
          accepted = this.outputDef(raw, ["output", key]);
        } else {
          rejected = this.outputDef(raw, ["output", key]);
        }
      }
    }

    if (this.errors.length > 0 || !accepted || !rejected) return undefined;
    return {
      endpoint: endpoint as string,
      method: method as string,
      path: path as string,
      combination: combination as 2 | 3,
      locations,
      items,
      rules,
      output: { accepted, rejected },
    };
  }
}

/** @throws ApitoolError with one `spec_format` error per finding. */
export function parseSpec(text: string): Spec {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines });
  if (doc.errors.length > 0) {
    throw new ApitoolError(
      doc.errors.map((e) => {
        const item: ErrorItem = { code: "spec_format", message: `YAML として読み込めません。${e.message}`, location: "" };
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
