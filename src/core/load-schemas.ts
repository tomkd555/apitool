import { MAX_SAFE } from "./decimal.js";
import { patternCandidates } from "./edges.js";
import { isWellFormed } from "./judge.js";
import { CompositeReader } from "./load-composites.js";
import { entries, FLAG_MESSAGE, isMapValue, lookup, type Path, type YamlMap } from "./load-reader.js";
import type { SchemaContext } from "./load-scalars.js";
import { compilePattern, parsePattern, PatternSyntaxError } from "./regex.js";
import { ANNOTATION_KEYS, type ArraySchema, isScalarSchema, type ObjectSchema, type Schema } from "./schema.js";
import { hasValidBase, outsideName } from "./values.js";

const TYPES = ["string", "integer", "number", "boolean", "array", "object", "any"] as const;

const SCHEMA_KEYS: Record<(typeof TYPES)[number], string[]> = {
  string: ["type", "minLength", "maxLength", "enum", "pattern", "format", "const"],
  integer: ["type", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "enum", "format", "const"],
  number: ["type", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "enum", "format", "const"],
  boolean: ["type", "const"],
  array: ["type", "minItems", "maxItems", "uniqueItems", "items"],
  object: ["type", "properties", "required", "additionalProperties", "patternProperties", "minProperties", "maxProperties"],
  any: ["type"],
};

export class SchemaReader extends CompositeReader {
  /** The context of a schema inside the schema of `ctx`. */
  protected inner(ctx: SchemaContext): SchemaContext {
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
}
