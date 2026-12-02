import { decOf } from "../core/decimal.js";
import { translatePattern } from "../core/regex.js";
import type { Rule, Schema, Spec } from "../core/schema.js";
import { type Gen, testPlan } from "../core/testplan.js";
import { CodeWriter, type Emitter, type GeneratedFile, KIND_OUTPUT } from "./code.js";

interface Line {
  text: string;
  kind: string;
}

const quote = (value: unknown): string => JSON.stringify(value);

const list = (values: readonly unknown[]): string => `[${values.map(quote).join(", ")}]`;

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

// `__proto__: value` in an object literal sets the prototype; the computed form defines a key.
const key = (name: string): string => (name === "__proto__" ? '["__proto__"]' : IDENTIFIER.test(name) ? name : quote(name));

const member = (name: string): string => (IDENTIFIER.test(name) ? `.${name}` : `[${quote(name)}]`);

function usesFormat(schema: Schema, format: string): boolean {
  if (schema.type === "string") return schema.format === format;
  if (schema.type === "array") return usesFormat(schema.items, format);
  if (schema.type === "object") return schema.properties.some((property) => usesFormat(property.schema, format));
  return false;
}

function usesDecimalMultiple(schema: Schema): boolean {
  if (schema.type === "number") return schema.multipleOf !== undefined;
  if (schema.type === "array") return usesDecimalMultiple(schema.items);
  if (schema.type === "object") return schema.properties.some((property) => usesDecimalMultiple(property.schema));
  return false;
}

function allSchemas(spec: Spec): Schema[] {
  return [
    ...spec.items.map((item) => item.schema),
    spec.output.accepted.schema,
    spec.output.rejected.schema,
    ...spec.rules.flatMap((rule) => (rule.response ? [rule.response.schema] : [])),
  ];
}

/**
 * The Zod expression of `schema` as lines. The first line carries no indent;
 * the following lines are indented from `indent`. `kind` names the constraint
 * kind of a keyword, or one fixed kind for an Output schema.
 */
function zodLines(schema: Schema, indent: string, kind: (keyword: string) => string): Line[] {
  const chain = (call: string, keyword: string): Line => ({ text: `${indent}  ${call}`, kind: kind(keyword) });
  switch (schema.type) {
    case "string": {
      if (schema.enum !== undefined) {
        return [{ text: `z.enum(${list(schema.enum)})`, kind: kind("enum") }];
      }
      const lines: Line[] = [{ text: "z.string()", kind: kind("type") }, chain(".refine(isWellFormed)", "type")];
      if (schema.minLength !== undefined) lines.push(chain(`.min(${schema.minLength})`, "minLength"));
      if (schema.maxLength !== undefined) lines.push(chain(`.max(${schema.maxLength})`, "maxLength"));
      if (schema.pattern !== undefined) {
        lines.push(chain(`.regex(new RegExp(${quote(translatePattern(schema.pattern, "js"))}, "u"))`, "pattern"));
      }
      if (schema.format === "date") lines.push(chain(".refine(isDate)", "format"));
      if (schema.format === "date-time") lines.push(chain(".refine(isDateTime)", "format"));
      if (schema.format === "uuid") lines.push(chain(".refine(isUuid)", "format"));
      return lines;
    }
    case "integer":
    case "number": {
      const lines: Line[] = [{ text: schema.type === "integer" ? "z.int()" : "z.number()", kind: kind("type") }];
      if (schema.minimum !== undefined) lines.push(chain(`.min(${schema.minimum})`, "minimum"));
      if (schema.exclusiveMinimum !== undefined) lines.push(chain(`.gt(${schema.exclusiveMinimum})`, "exclusiveMinimum"));
      if (schema.maximum !== undefined) lines.push(chain(`.max(${schema.maximum})`, "maximum"));
      if (schema.exclusiveMaximum !== undefined) lines.push(chain(`.lt(${schema.exclusiveMaximum})`, "exclusiveMaximum"));
      if (schema.multipleOf !== undefined) {
        if (schema.type === "integer") {
          lines.push(chain(`.multipleOf(${schema.multipleOf})`, "multipleOf"));
        } else {
          const unit = decOf(schema.multipleOf);
          lines.push(chain(`.refine((value) => isMultipleOf(value, ${unit.m}n, ${unit.s}))`, "multipleOf"));
        }
      }
      return lines;
    }
    case "boolean":
      return [{ text: "z.boolean()", kind: kind("type") }];
    case "array": {
      const inner = zodLines(schema.items, `${indent}  `, kind);
      const lines: Line[] = [
        { text: "z.array(", kind: kind("type") },
        { text: `${indent}  ${(inner[0] as Line).text}`, kind: (inner[0] as Line).kind },
        ...inner.slice(1),
        { text: `${indent})`, kind: kind("type") },
      ];
      if (schema.minItems !== undefined) lines.push(chain(`.min(${schema.minItems})`, "minItems"));
      if (schema.maxItems !== undefined) lines.push(chain(`.max(${schema.maxItems})`, "maxItems"));
      return lines;
    }
    case "object": {
      const lines: Line[] = [{ text: "z.object({", kind: kind("type") }];
      for (const property of schema.properties) {
        const inner = zodLines(property.schema, `${indent}  `, kind);
        if (!schema.required.includes(property.name)) {
          inner.push({ text: `${indent}    .optional()`, kind: kind("required") });
        }
        const first = inner[0] as Line;
        const last = inner[inner.length - 1] as Line;
        last.text += ",";
        lines.push({ text: `${indent}  ${key(property.name)}: ${first.text}`, kind: first.kind }, ...inner.slice(1));
      }
      lines.push({ text: `${indent}})`, kind: kind("type") });
      return lines;
    }
  }
}

function accessor(spec: Spec, name: string): string {
  const item = spec.items.find((candidate) => candidate.name === name);
  return `input.${item?.location}${member(name)}`;
}

/** A boolean expression that is true for an input that meets `rule`. */
function ruleExpression(spec: Spec, rule: Rule): string {
  const when = rule.when.map(({ item, value }) => `${accessor(spec, item)} === ${quote(value)}`);
  const then = [
    ...rule.require.map((name) => `${accessor(spec, name)} !== undefined`),
    ...rule.forbid.map((name) => `${accessor(spec, name)} === undefined`),
  ];
  return `!(${when.join(" && ")}) || (${then.join(" && ")})`;
}

const FORMAT_HELPERS: Record<string, string[]> = {
  calendar: [
    "function daysInMonth(year: number, month: number): number {",
    "  if (month === 2) {",
    "    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;",
    "  }",
    "  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;",
    "}",
    "",
    "/** Whether `text` is a calendar date written as YYYY-MM-DD. */",
    "function isDate(text: string): boolean {",
    "  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(text);",
    "  if (match === null) {",
    "    return false;",
    "  }",
    "  const month = Number(match[2]);",
    "  const day = Number(match[3]);",
    "  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(Number(match[1]), month);",
    "}",
  ],
  "date-time": [
    "/** Whether `text` is a date and time with an offset, written as YYYY-MM-DDThh:mm:ss. */",
    "function isDateTime(text: string): boolean {",
    "  const match = /^([0-9]{4}-[0-9]{2}-[0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(\\.[0-9]{1,9})?(Z|[+-]([0-9]{2}):([0-9]{2}))$/.exec(text);",
    "  if (match === null || !isDate(match[1] as string)) {",
    "    return false;",
    "  }",
    "  return (",
    "    Number(match[2]) <= 23 &&",
    "    Number(match[3]) <= 59 &&",
    "    Number(match[4]) <= 59 &&",
    '    Number(match[7] ?? "0") <= 23 &&',
    '    Number(match[8] ?? "0") <= 59',
    "  );",
    "}",
  ],
  uuid: [
    "/** Whether `text` is five groups of 8, 4, 4, 4 and 12 hexadecimal digits joined by hyphens. */",
    "function isUuid(text: string): boolean {",
    "  return /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(text);",
    "}",
  ],
};

const STRING_HELPER = [
  "/** Whether `text` holds no surrogate outside a pair. */",
  "function isWellFormed(text: string): boolean {",
  "  return !/\\p{Cs}/u.test(text);",
  "}",
];

function usesPlainString(schema: Schema): boolean {
  if (schema.type === "string") return schema.enum === undefined;
  if (schema.type === "array") return usesPlainString(schema.items);
  if (schema.type === "object") return schema.properties.some((property) => usesPlainString(property.schema));
  return false;
}

const MULTIPLE_HELPER = [
  "/** Whether `value`, written as its shortest decimal, is a multiple of mantissa * 10^-scale. */",
  "function isMultipleOf(value: number, mantissa: bigint, scale: number): boolean {",
  "  const match = /^(-?)([0-9]+)(?:\\.([0-9]+))?(?:e([+-][0-9]+))?$/.exec(String(value));",
  "  if (match === null) {",
  "    return false;",
  "  }",
  '  const fraction = match[3] ?? "";',
  "  const digits = BigInt(`${match[1]}${match[2]}${fraction}`);",
  '  const shift = fraction.length - Number(match[4] ?? "0") - scale;',
  "  return shift >= 0 ? digits % (mantissa * 10n ** BigInt(shift)) === 0n : (digits * 10n ** BigInt(-shift)) % mantissa === 0n;",
  "}",
];

function header(spec: Spec): string {
  return `// Generated by apitool from the spec of ${spec.endpoint}. Do not edit.`;
}

function validatorFile(spec: Spec): GeneratedFile {
  const w = new CodeWriter();
  const schemas = allSchemas(spec);
  const inputKind = (keyword: string): string => keyword;
  const outputKind = (): string => KIND_OUTPUT;

  w.line(header(spec));
  w.line('import { z } from "zod";');
  w.line();
  if (schemas.some(usesPlainString)) w.block(STRING_HELPER, "type").line();
  const needsDate = schemas.some((schema) => usesFormat(schema, "date") || usesFormat(schema, "date-time"));
  if (needsDate) w.block(FORMAT_HELPERS.calendar as string[], "format").line();
  if (schemas.some((schema) => usesFormat(schema, "date-time"))) w.block(FORMAT_HELPERS["date-time"] as string[], "format").line();
  if (schemas.some((schema) => usesFormat(schema, "uuid"))) w.block(FORMAT_HELPERS.uuid as string[], "format").line();
  if (schemas.some(usesDecimalMultiple)) w.block(MULTIPLE_HELPER, "multipleOf").line();

  w.line("/** The input of the endpoint: each location with its items. */");
  w.line("export const inputSchema = z");
  w.line("  .object({", "type");
  for (const location of spec.locations) {
    const items = spec.items.filter((item) => item.location === location);
    const lines = zodLines(
      { type: "object", properties: items.map((item) => ({ name: item.name, schema: item.schema })), required: items.filter((item) => item.required).map((item) => item.name) },
      "    ",
      inputKind,
    );
    const first = lines[0] as Line;
    (lines[lines.length - 1] as Line).text += ",";
    w.line(`    ${location}: ${first.text}`, first.kind);
    for (const line of lines.slice(1)) w.line(line.text, line.kind);
  }
  w.line(spec.rules.length === 0 ? "  });" : "  })", "type");
  spec.rules.forEach((rule, index) => {
    w.line(`  .refine((input) => ${ruleExpression(spec, rule)}, {`, "rule");
    w.line(`    message: ${quote(`rule:${rule.id}`)},`, "rule");
    w.line(index === spec.rules.length - 1 ? "  });" : "  })", "rule");
  });
  w.line();
  w.line("export type Input = z.infer<typeof inputSchema>;");
  w.line();

  const output = (name: string, typeName: string, comment: string, schema: Schema): void => {
    const lines = zodLines(schema, "", outputKind);
    (lines[lines.length - 1] as Line).text += ";";
    w.line(`/** ${comment} */`);
    w.line(`export const ${name} = ${(lines[0] as Line).text}`, KIND_OUTPUT);
    for (const line of lines.slice(1)) w.line(line.text, KIND_OUTPUT);
    w.line();
    w.line(`export type ${typeName} = z.infer<typeof ${name}>;`);
    w.line();
  };
  output("acceptedSchema", "Accepted", `The response body of status ${spec.output.accepted.status} for an accepted input.`, spec.output.accepted.schema);
  output("rejectedSchema", "Rejected", `The response body of status ${spec.output.rejected.status} for a rejected input.`, spec.output.rejected.schema);

  const withResponse = spec.rules.filter((rule) => rule.response);
  if (withResponse.length > 0) {
    w.line("/** The response bodies of rules that answer a violation with their own response, keyed by rule id. */");
    w.line("export const ruleResponseSchemas = {", KIND_OUTPUT);
    for (const rule of withResponse) {
      const lines = zodLines((rule.response as NonNullable<Rule["response"]>).schema, "  ", outputKind);
      (lines[lines.length - 1] as Line).text += ",";
      w.line(`  ${key(rule.id)}: ${(lines[0] as Line).text}`, KIND_OUTPUT);
      for (const line of lines.slice(1)) w.line(line.text, KIND_OUTPUT);
    }
    w.line("};", KIND_OUTPUT);
    w.line();
    w.line("export type RuleResponses = { [Id in keyof typeof ruleResponseSchemas]: z.infer<(typeof ruleResponseSchemas)[Id]> };");
    w.line();
  }

  w.line("/** Returns whether `input` meets every constraint and rule of the spec. */");
  w.line("export function validate(input: unknown): boolean {");
  w.line("  return inputSchema.safeParse(input).success;", "validate");
  w.line("}");
  return w.file(`${spec.endpoint}.validator.ts`);
}

function options(entries: Array<[string, unknown]>): string {
  const body = entries.filter(([, value]) => value !== undefined).map(([key, value]) => `${key}: ${String(value)}`);
  return body.length === 0 ? "" : `{ ${body.join(", ")} }`;
}

/** The fast-check expression of `gen`. Lines after the first are indented from `indent`. */
function arbitrary(gen: Gen, indent: string): string {
  switch (gen.g) {
    case "int": {
      const k = `fc.integer({ min: ${gen.min}, max: ${gen.max} })`;
      if (gen.plus) {
        return `fc.tuple(${k}, fc.integer({ min: ${gen.plus[0]}, max: ${gen.plus[1]} })).map(([k, r]) => k * ${gen.times} + r)`;
      }
      return gen.times === 1 ? k : `${k}.map((k) => k * ${gen.times})`;
    }
    case "double":
      return `fc.double(${options([
        ["min", gen.min],
        ["max", gen.max],
        ["noNaN", true],
        ["noDefaultInfinity", true],
      ])})`;
    case "decimal": {
      const multiplier = gen.odd ? "(2 * k + 1)" : "k";
      return `fc.integer({ min: ${gen.min}, max: ${gen.max} }).map((k) => Number(\`\${${multiplier} * ${gen.mantissa}}e-${gen.scale}\`))`;
    }
    case "string":
      return `fc.string(${options([
        ["minLength", gen.minLength],
        ["maxLength", gen.maxLength],
      ])})`;
    case "notIn":
      return `fc.string().filter((text) => !${list(gen.members)}.includes(text))`;
    case "const":
      return `fc.constant(${quote(gen.value)})`;
    case "oneOf":
      return `fc.constantFrom(${gen.values.map(quote).join(", ")})`;
    case "date":
      return "dateArbitrary";
    case "dateTime":
      return "dateTimeArbitrary";
    case "uuid":
      return "uuidArbitrary";
    case "bool":
      return "fc.boolean()";
    case "array": {
      const rest = `fc.array(${arbitrary(gen.item, indent)}, ${options([
        ["minLength", gen.minLength],
        ["maxLength", gen.maxLength],
      ])})`;
      if (!gen.head) return rest;
      return `fc.tuple(${arbitrary(gen.head, indent)}, ${rest}).map(([head, rest]) => [head, ...rest])`;
    }
    case "object": {
      if (gen.fields.length === 0) return "fc.constant({})";
      const fields = gen.fields.map((field) => `${indent}  ${key(field.name)}: ${arbitrary(field.gen, `${indent}  `)},`);
      const required = gen.fields.filter((field) => field.required).map((field) => field.name);
      return [`fc.record(`, `${indent}  {`, ...fields.map((field) => `  ${field}`), `${indent}  },`, `${indent}  { requiredKeys: ${list(required)} },`, `${indent})`].join("\n");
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

const ARBITRARY_HELPERS = {
  digits: [
    "const padded = (max: number, width: number) => fc.integer({ min: 0, max }).map((n) => String(n).padStart(width, \"0\"));",
    "const dateArbitrary = fc",
    "  .tuple(padded(9999, 4), fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1, max: 28 }))",
    "  .map(([year, month, day]) => `${year}-${String(month).padStart(2, \"0\")}-${String(day).padStart(2, \"0\")}`);",
  ],
  dateTime: [
    "const offsetArbitrary = fc.oneof(",
    "  fc.constant(\"Z\"),",
    "  fc.tuple(fc.constantFrom(\"+\", \"-\"), padded(23, 2), padded(59, 2)).map(([sign, hour, minute]) => `${sign}${hour}:${minute}`),",
    ");",
    "const fractionArbitrary = fc.oneof(",
    "  fc.constant(\"\"),",
    "  fc.string({ unit: fc.constantFrom(...\"0123456789\"), minLength: 1, maxLength: 9 }).map((digits) => `.${digits}`),",
    ");",
    "const dateTimeArbitrary = fc",
    "  .tuple(dateArbitrary, padded(23, 2), padded(59, 2), padded(59, 2), fractionArbitrary, offsetArbitrary)",
    "  .map(([date, hour, minute, second, fraction, offset]) => `${date}T${hour}:${minute}:${second}${fraction}${offset}`);",
  ],
  uuid: [
    "const hex = (length: number) => fc.string({ unit: fc.constantFrom(...\"0123456789abcdefABCDEF\"), minLength: length, maxLength: length });",
    "const uuidArbitrary = fc.tuple(hex(8), hex(4), hex(4), hex(4), hex(12)).map((groups) => groups.join(\"-\"));",
  ],
};

function testFile(spec: Spec): GeneratedFile {
  const plan = testPlan(spec);
  const w = new CodeWriter();
  const hasRules = spec.rules.length > 0;
  const locationOf = (name: string): string => spec.items.find((item) => item.name === name)?.location as string;
  const pre = (): void => {
    if (hasRules) w.line("        fc.pre(satisfiesRules(input));");
  };

  w.line(header(spec));
  w.line('import { readFileSync } from "node:fs";');
  w.line('import fc from "fast-check";');
  w.line('import { describe, expect, it } from "vitest";');
  w.line(`import { validate } from ${quote(`./${spec.endpoint}.validator.js`)};`);
  w.line();
  w.line("interface Pattern {");
  w.line("  id: string;");
  w.line("  input: unknown;");
  w.line('  expected: "accept" | "reject";');
  w.line("}");
  w.line();
  w.line("type Input = Record<string, Record<string, unknown>>;");
  w.line();
  w.line(`const patterns = JSON.parse(readFileSync(new URL(${quote(`./${spec.endpoint}.patterns.json`)}, import.meta.url), "utf8")) as Pattern[];`);
  w.line("const settings = { seed: 0, numRuns: 100 };");
  w.line();

  const gens = [...plan.items.map((entry) => entry.gen), ...plan.violations.map((violation) => violation.gen)];
  const uses = (kind: Gen["g"]): boolean => gens.some((gen) => usesGen(gen, kind));
  if (uses("date") || uses("dateTime")) w.block(ARBITRARY_HELPERS.digits);
  if (uses("dateTime")) w.block(ARBITRARY_HELPERS.dateTime);
  if (uses("uuid")) w.block(ARBITRARY_HELPERS.uuid);
  if (uses("date") || uses("dateTime") || uses("uuid")) w.line();

  w.line("/** Valid values of each item. */");
  w.line("const items = {");
  for (const { item, gen } of plan.items) {
    w.line(`  ${key(item.name)}: ${arbitrary(gen, "  ")},`);
  }
  w.line("};");
  w.line();
  w.line("/** Inputs that meet the constraints of every item. */");
  w.line("const validInput: fc.Arbitrary<Input> = fc.record({");
  for (const location of spec.locations) {
    const own = spec.items.filter((item) => item.location === location);
    if (own.length === 0) {
      w.line(`  ${location}: fc.constant({}),`);
      continue;
    }
    w.line(`  ${location}: fc.record(`);
    w.line("    {");
    for (const item of own) w.line(`      ${key(item.name)}: items${member(item.name)},`);
    w.line("    },");
    w.line(`    { requiredKeys: ${list(own.filter((item) => item.required).map((item) => item.name))} },`);
    w.line("  ),");
  }
  w.line("});");
  w.line();

  if (hasRules) {
    w.line("function satisfiesRules(input: Input): boolean {");
    w.line("  return (");
    spec.rules.forEach((rule, index) => {
      const at = (name: string): string => `input.${locationOf(name)}?.[${quote(name)}]`;
      const when = rule.when.map(({ item, value }) => `${at(item)} === ${quote(value)}`);
      const then = [...rule.require.map((name) => `${at(name)} !== undefined`), ...rule.forbid.map((name) => `${at(name)} === undefined`)];
      w.line(`    (!(${when.join(" && ")}) || (${then.join(" && ")}))${index === spec.rules.length - 1 ? "" : " &&"}`);
    });
    w.line("  );");
    w.line("}");
    w.line();
  }
  w.line("function withItem(input: Input, location: string, name: string, value: unknown): Input {");
  w.line("  return { ...input, [location]: { ...input[location], [name]: value } };");
  w.line("}");
  w.line();
  w.line("function withoutItem(input: Input, location: string, name: string): Input {");
  w.line("  const { [name]: _removed, ...rest } = input[location] ?? {};");
  w.line("  return { ...input, [location]: rest };");
  w.line("}");
  w.line();

  w.line('describe("validate", () => {');
  w.line('  it.each(patterns)("decides $id as $expected", ({ input, expected }) => {');
  w.line('    expect(validate(input)).toBe(expected === "accept");');
  w.line("  });");
  w.line();
  w.line('  it("accepts every input that meets all constraints", () => {');
  w.line("    fc.assert(");
  w.line("      fc.property(validInput, (input) => {");
  pre();
  w.line("        expect(validate(input)).toBe(true);");
  w.line("      }),");
  w.line("      settings,");
  w.line("    );");
  w.line("  });");

  for (const violation of plan.violations) {
    const location = quote(violation.item.location);
    const name = quote(violation.item.name);
    w.line();
    if (violation.gen === null) {
      w.line(`  it(${quote(`rejects an input without ${violation.node}`)}, () => {`);
      w.line("    fc.assert(");
      w.line("      fc.property(validInput, (input) => {");
      pre();
      w.line(`        expect(validate(withoutItem(input, ${location}, ${name}))).toBe(false);`);
      w.line("      }),");
      w.line("      settings,");
      w.line("    );");
      w.line("  });");
      continue;
    }
    const title =
      violation.keyword === "required"
        ? `rejects an input without ${violation.node}`
        : `rejects an input whose ${violation.node} violates ${violation.keyword}`;
    w.line(`  it(${quote(title)}, () => {`);
    w.line(`    const invalid = ${arbitrary(violation.gen, "    ")};`);
    w.line("    fc.assert(");
    w.line("      fc.property(validInput, invalid, (input, value) => {");
    pre();
    w.line(`        expect(validate(withItem(input, ${location}, ${name}, value))).toBe(false);`);
    w.line("      }),");
    w.line("      settings,");
    w.line("    );");
    w.line("  });");
  }

  for (const { rule, options: ways } of plan.rules) {
    const added = ways.filter((way) => way.kind === "add");
    w.line();
    w.line(`  it(${quote(`rejects an input that violates rule ${rule.id}`)}, () => {`);
    w.line(`    const way = fc.integer({ min: 0, max: ${ways.length - 1} });`);
    w.line(`    const added = fc.tuple(${added.map((way) => `items${member(way.item.name)}`).join(", ")});`);
    w.line("    fc.assert(");
    w.line("      fc.property(validInput, way, added, (input, chosen, values) => {");
    pre();
    w.line("        let changed = input;");
    for (const { item, value } of rule.when) {
      w.line(`        changed = withItem(changed, ${quote(locationOf(item))}, ${quote(item)}, ${quote(value)});`);
    }
    ways.forEach((way, index) => {
      const location = quote(way.item.location);
      const name = quote(way.item.name);
      const change =
        way.kind === "remove" ? `withoutItem(changed, ${location}, ${name})` : `withItem(changed, ${location}, ${name}, values[${added.indexOf(way)}])`;
      w.line(`        if (chosen === ${index}) changed = ${change};`);
    });
    w.line("        expect(validate(changed)).toBe(false);");
    w.line("      }),");
    w.line("      settings,");
    w.line("    );");
    w.line("  });");
  }
  w.line("});");
  const file = w.file(`${spec.endpoint}.validator.test.ts`);
  delete file.kinds;
  return file;
}

export const typescriptEmitter: Emitter = {
  stubs: (spec) => [validatorFile(spec)],
  tests: (spec, patterns) => [testFile(spec), { path: `${spec.endpoint}.patterns.json`, content: patterns }],
};
