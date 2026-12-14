import { decCmp, decIsMultiple, decOf, decParse, decSignificantDigits, MAX_SAFE } from "./decimal.js";
import { numOf } from "./json.js";
import { findViolation } from "./judge.js";
import { FLAG_MESSAGE, lookup, type Path, type YamlMap, YamlReader } from "./load-reader.js";
import { compilePattern, parsePattern, PatternSyntaxError } from "./regex.js";
import { FORMATS, INT64_MAX, INT64_MIN, isInt64, type Num, type NumericSchema, type Schema, type StringSchema } from "./schema.js";
import { hasValidBase } from "./values.js";

export const DECIMAL = /^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$/;
const CONST_MESSAGE = 'Write a "const" that meets the other keywords of the schema.';
const ONE_OF_TWO_MESSAGE = 'Write either "enum" or "const" in one schema.';

/** The decimal that the text of a numeric scalar writes. */
export function written(source: string) {
  const text = source.replace(/^\+/, "").replace(/^(-?)\./, "$10.").replace(/\.(?=$|[eE])/, "");
  return decParse(text);
}

export interface SchemaContext {
  /** Whether the schema describes an input item, which needs a base value, and `examples` when it has `pattern`. */
  input: boolean;
  /** Present inside a definition, where a string schema takes `examples` on the output side too. */
  inDefinition?: true;
  /** For an item directly under a location: the `examples` beside its `schema`, and their path. */
  itemExamples?: { value: unknown; path: Path };
}

export class ScalarReader extends YamlReader {
  protected numericSchema(map: YamlMap, type: "integer" | "number", path: Path, ctx: SchemaContext): NumericSchema {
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

  protected stringSchema(map: YamlMap, path: Path, ctx: SchemaContext): StringSchema {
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

  protected booleanSchema(map: YamlMap, path: Path): Schema {
    const fixed = lookup(map, "const");
    if (fixed !== undefined && typeof fixed !== "boolean") this.error([...path, "const"], FLAG_MESSAGE("const"));
    return typeof fixed === "boolean" ? { type: "boolean", const: fixed } : { type: "boolean" };
  }
}
