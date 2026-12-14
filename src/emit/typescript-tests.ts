import { whenValue } from "../core/matrix.js";
import { type OutputRow, outputRows } from "../core/output-rows.js";
import { rootItem, type Spec, targetParts } from "../core/schema.js";
import { type Gen, testPlan, type TestPlan } from "../core/testplan.js";
import { CodeWriter, type GeneratedFile } from "./code.js";
import { compare, hasInt64, header, key, list, member, PARSE_JSON, quote, scalar } from "./typescript.js";

function options(entries: Array<[string, unknown]>): string {
  const body = entries.filter(([, value]) => value !== undefined).map(([key, value]) => `${key}: ${String(value)}`);
  return body.length === 0 ? "" : `{ ${body.join(", ")} }`;
}

/** The fast-check expression of `gen`. Lines after the first are indented from `indent`. */
function arbitrary(gen: Gen, indent: string): string {
  switch (gen.g) {
    case "int": {
      // A range whose values a double cannot hold exactly draws bigints.
      const low = BigInt(gen.min);
      const high = BigInt(gen.max);
      const peak = (-low > high ? -low : high) * BigInt(gen.times) + BigInt(gen.plus?.[1] ?? 0);
      const wide = peak > BigInt(Number.MAX_SAFE_INTEGER);
      const [draw, suffix] = wide ? ["bigInt", "n"] : ["integer", ""];
      const k = `fc.${draw}({ min: ${gen.min}${suffix}, max: ${gen.max}${suffix} })`;
      if (gen.plus) {
        return `fc.tuple(${k}, fc.${draw}({ min: ${gen.plus[0]}${suffix}, max: ${gen.plus[1]}${suffix} })).map(([k, r]) => k * ${gen.times}${suffix} + r)`;
      }
      return gen.times === 1 ? k : `${k}.map((k) => k * ${gen.times}${suffix})`;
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
      const rest = `fc.${gen.unique ? "uniqueArray" : "array"}(${arbitrary(gen.item, indent)}, ${options([
        ["minLength", gen.minLength],
        ["maxLength", gen.maxLength],
        ["comparator", gen.unique ? '"SameValueZero"' : undefined],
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

export function testFile(spec: Spec): GeneratedFile {
  const plan = testPlan(spec);
  const w = new CodeWriter();
  const hasRules = spec.rules.length > 0;
  const pre = (): void => {
    if (hasRules) w.line("        fc.pre(satisfiesRules(input));");
  };

  const outputs = outputRows(spec);
  const outputSchemas = outputSchemaNames(spec, outputs);
  writeTestHead(w, spec, outputSchemas);
  writeArbitraries(w, spec, plan);
  writeInputHelpers(w, spec);

  w.line("// The same input gets the same verdict, so a pattern whose input an earlier pattern holds is left out.");
  w.line("const inputs = new Set<string>();");
  w.line("const decided = patterns.filter((pattern) => {");
  w.line("  // A string and an integer of 64 bits take a mark of their own, so that no two inputs share a key.");
  w.line('  const key = JSON.stringify(pattern.input, (_key, value: unknown) => (typeof value === "string" ? `s${value}` : typeof value === "bigint" ? `b${value}` : value));');
  w.line("  if (inputs.has(key)) return false;");
  w.line("  inputs.add(key);");
  w.line("  return true;");
  w.line("});");
  w.line();
  w.line('describe("validate", () => {');
  w.line('  it.each(decided)("decides $id as $expected", ({ input, expected }) => {');
  w.line('    expect(validate(input)).toBe(expected === "accept");');
  w.line("  });");
  w.line();
  if (hasRules) {
    w.line('  it.each(patterns.filter((pattern) => pattern.reason?.startsWith("rule:")))("reports $reason for $id", ({ input, reason }) => {');
    w.line("    const result = inputSchema.safeParse(input);");
    w.line("    expect(result.success ? [] : result.error.issues.map((issue) => issue.message)).toEqual([reason]);");
    w.line("  });");
    w.line();
  }
  w.line('  it("accepts every input that meets all constraints", () => {');
  w.line("    fc.assert(");
  w.line("      fc.property(validInput, (input) => {");
  pre();
  w.line("        expect(validate(input)).toBe(true);");
  w.line("      }),");
  w.line("      settings,");
  w.line("    );");
  w.line("  });");

  writeViolationTests(w, plan, pre);
  writeRuleTests(w, spec, plan, pre);
  w.line("});");
  if (outputs.length > 0) writeOutputTests(w, outputs, outputSchemas);
  return w.file(`${spec.endpoint}.validator.test.ts`);
}

function outputSchemaNames(spec: Spec, outputs: OutputRow[]): Map<string, string> {
  const outputSchemas = new Map<string, string>();
  const others = spec.output.others.map((other) => other.name);
  for (const { target } of outputs) {
    const { kind, name } = targetParts(target);
    if (others.includes(target)) outputSchemas.set(target, `otherResponseSchemas[${quote(target)}]`);
    else outputSchemas.set(target, kind === "rule" ? `ruleResponseSchemas[${quote(name)}]` : `${target}Schema`);
  }
  return outputSchemas;
}

function writeTestHead(w: CodeWriter, spec: Spec, outputSchemas: Map<string, string>): void {
  const hasRules = spec.rules.length > 0;
  const root = rootItem(spec);
  w.line(header(spec));
  w.line('import { readFileSync } from "node:fs";');
  w.line('import fc from "fast-check";');
  w.line('import { describe, expect, it } from "vitest";');
  const others = spec.output.others.map((other) => other.name);
  const imported = [
    ...(outputSchemas.has("accepted") ? ["acceptedSchema"] : []),
    ...(hasRules ? ["inputSchema"] : []),
    ...([...outputSchemas.keys()].some((target) => others.includes(target)) ? ["otherResponseSchemas"] : []),
    ...(outputSchemas.has("rejected") ? ["rejectedSchema"] : []),
    ...([...outputSchemas.keys()].some((target) => targetParts(target).kind === "rule") ? ["ruleResponseSchemas"] : []),
    "validate",
  ];
  w.line(`import { ${imported.join(", ")} } from ${quote(`./${spec.endpoint}.validator.js`)};`);
  w.line();
  w.line("interface Pattern {");
  w.line("  id: string;");
  w.line("  input: unknown;");
  w.line('  expected: "accept" | "reject";');
  if (hasRules) w.line("  reason?: string;");
  w.line("}");
  w.line();
  // The value of the item `$root` is no object, so the location that holds it takes any value.
  w.line(root === undefined ? "type Input = Record<string, Record<string, unknown>>;" : "type Input = Record<string, any>;");
  w.line();
  const wide = hasInt64(spec);
  if (wide) w.block(PARSE_JSON.slice(1)).line();
  w.line(`const patterns = ${wide ? "parseJson" : "JSON.parse"}(readFileSync(new URL(${quote(`./${spec.endpoint}.patterns.json`)}, import.meta.url), "utf8")) as Pattern[];`);
  w.line("const settings = { seed: 0, numRuns: 100 };");
  w.line();
}

function writeArbitraries(w: CodeWriter, spec: Spec, plan: TestPlan): void {
  const root = rootItem(spec);
  const gens = [...plan.items.map((entry) => entry.gen), ...plan.violations.map((violation) => violation.gen)];
  const uses = (kind: Gen["g"]): boolean => gens.some((gen) => usesGen(gen, kind));
  if (uses("date") || uses("dateTime")) w.block(ARBITRARY_HELPERS.digits);
  if (uses("dateTime")) w.block(ARBITRARY_HELPERS.dateTime);
  if (uses("uuid")) w.block(ARBITRARY_HELPERS.uuid);
  if (uses("date") || uses("dateTime") || uses("uuid")) w.line();

  w.line("const items = {");
  for (const { item, gen } of plan.items) {
    w.line(`  ${key(item.name)}: ${arbitrary(gen, "  ")},`);
  }
  w.line("};");
  w.line();
  w.line("const validInput: fc.Arbitrary<Input> = fc.record({");
  for (const location of spec.locations) {
    const own = spec.items.filter((item) => item.location === location);
    if (own.length === 0) {
      w.line(`  ${location}: fc.constant({}),`);
      continue;
    }
    if (root?.location === location) {
      w.line(`  ${location}: items${member(root.name)},`);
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
}

function writeInputHelpers(w: CodeWriter, spec: Spec): void {
  const root = rootItem(spec);
  const locationOf = (name: string): string => spec.items.find((item) => item.name === name)?.location as string;
  if (spec.rules.length > 0) {
    w.line("function satisfiesRules(input: Input): boolean {");
    w.line("  return (");
    spec.rules.forEach((rule, index) => {
      const at = (name: string): string => `input.${locationOf(name)}?.[${quote(name)}]`;
      const when = rule.when.map(({ item, value, present }) => (present === undefined ? `${at(item)} ${compare(spec, item)} ${scalar(spec, item, value)}` : `${at(item)} ${present ? "!==" : "==="} undefined`));
      const then = [...rule.require.map((name) => `${at(name)} !== undefined`), ...rule.forbid.map((name) => `${at(name)} === undefined`)];
      w.line(`    (!(${when.join(" && ")}) || (${then.join(" && ")}))${index === spec.rules.length - 1 ? "" : " &&"}`);
    });
    w.line("  );");
    w.line("}");
    w.line();
  }
  const beside = spec.items.some((item) => item !== root);
  const placed = "{ ...input[location], [name]: value }";
  w.line("function withItem(input: Input, location: string, name: string, value: unknown): Input {");
  w.line(`  return { ...input, [location]: ${root === undefined ? placed : beside ? `name === ${quote(root.name)} ? value : ${placed}` : "value"} };`);
  w.line("}");
  w.line();
  w.line("function withoutItem(input: Input, location: string, name: string): Input {");
  if (root === undefined) {
    w.line("  const { [name]: _removed, ...rest } = input[location] ?? {};");
    w.line("  return { ...input, [location]: rest };");
  } else {
    // The item `$root` is the value of its location, so removing it removes the location.
    if (beside) {
      w.line(`  if (name !== ${quote(root.name)}) {`);
      w.line("    const { [name]: _removed, ...rest } = input[location] ?? {};");
      w.line("    return { ...input, [location]: rest };");
      w.line("  }");
    }
    w.line("  const { [location]: _body, ...rest } = input;");
    w.line("  return rest;");
  }
  w.line("}");
  w.line();
}

function writeViolationTests(w: CodeWriter, plan: TestPlan, pre: () => void): void {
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
}

function writeRuleTests(w: CodeWriter, spec: Spec, plan: TestPlan, pre: () => void): void {
  const locationOf = (name: string): string => spec.items.find((item) => item.name === name)?.location as string;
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
    for (const entry of rule.when) {
      const value = whenValue(spec, entry);
      const place = `${quote(locationOf(entry.item))}, ${quote(entry.item)}`;
      w.line(`        changed = ${value === undefined ? `withoutItem(changed, ${place})` : `withItem(changed, ${place}, ${quote(value)})`};`);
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
}

function writeOutputTests(w: CodeWriter, outputs: OutputRow[], outputSchemas: Map<string, string>): void {
  w.line();
  w.line('const outputs: Array<{ id: string; target: string; value: unknown; expected: "accept" | "reject" }> = [');
  for (const row of outputs) {
    // `"__proto__": value` in an object literal sets the prototype; the computed form defines a key.
    const value = quote(row.value).replaceAll('"__proto__":', '["__proto__"]:');
    w.line(`  { id: ${quote(row.id)}, target: ${quote(row.target)}, value: ${value}, expected: ${quote(row.expected)} },`);
  }
  w.line("];");
  w.line();
  w.line("const outputSchemas: Record<string, { safeParse(value: unknown): { success: boolean } }> = {");
  for (const [target, schema] of outputSchemas) w.line(`  ${key(target)}: ${schema},`);
  w.line("};");
  w.line();
  w.line('describe("output data types", () => {');
  w.line('  it.each(outputs)("decide $id as $expected", ({ target, value, expected }) => {');
  w.line('    expect(outputSchemas[target]?.safeParse(value).success).toBe(expected === "accept");');
  w.line("  });");
  w.line("});");
}
