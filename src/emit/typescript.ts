import { decOf } from "../core/decimal.js";
import { LEVEL_LIMIT, refersToItself, schemasOf } from "../core/depth.js";
import { bodyForm, definitionSchema, isInt64, type Num, type ResponseDef, responsesOf, rootItem, type Rule, type Schema, type Spec } from "../core/schema.js";
import { CodeWriter, type Emitter, type GeneratedFile } from "./code.js";
import { handlerFiles, handlerTestFiles, starterFiles } from "./typescript-handler.js";
import { big, ownLines, ownType, type Place, placeOf, shallowLines, zodLines } from "./typescript-zod.js";
import { testFile } from "./typescript-tests.js";

/** The literal of a JSON value in TypeScript; a bigint takes the suffix `n`. */
export function quote(value: unknown): string {
  if (typeof value === "bigint") return `${value}n`;
  if (Array.isArray(value)) return `[${value.map((element) => quote(element)).join(",")}]`;
  if (typeof value === "object" && value !== null) return `{${Object.entries(value).map(([name, inner]) => `${JSON.stringify(name)}:${quote(inner)}`).join(",")}}`;
  return JSON.stringify(value);
}

export const list = (values: readonly unknown[]): string => `[${values.map(quote).join(", ")}]`;

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

// `__proto__: value` in an object literal sets the prototype; the computed form defines a key.
export const key = (name: string): string => (name === "__proto__" ? '["__proto__"]' : IDENTIFIER.test(name) ? name : quote(name));

export const member = (name: string): string => (IDENTIFIER.test(name) ? `.${name}` : `[${quote(name)}]`);

const hasFormat = (format: string) => (part: Schema): boolean => part.type === "string" && part.format === format;

// A `const` is judged as a literal, so the checks of the multiple are not written.
const hasDecimalMultiple = (part: Schema): boolean => part.type === "number" && part.multipleOf !== undefined && part.const === undefined;

/** Whether a number schema has a `multipleOf` other than a power of ten. */
const hasMantissa = (part: Schema): boolean => part.type === "number" && hasDecimalMultiple(part) && decOf(part.multipleOf as number).m !== 1n;

/** Whether a schema of `spec` is an integer of the format int64, in the items, the bodies, the headers of the responses and the definitions. */
export function hasInt64(spec: Spec): boolean {
  const headers = responsesOf(spec).flatMap(({ def }) => (def.headers ?? []).map((header) => header.schema));
  return [...allSchemas(spec), ...headers].flatMap(schemasOf).some(isInt64);
}

function allSchemas(spec: Spec): Schema[] {
  return [...spec.items.map((item) => item.schema), ...responsesOf(spec).flatMap(({ def }) => (def.schema && bodyForm(def) !== "binary" ? [def.schema] : [])), ...(spec.definitions ?? []).map(definitionSchema)];
}

function accessor(spec: Spec, name: string): string {
  const item = spec.items.find((candidate) => candidate.name === name);
  return `input.${item?.location}${member(name)}`;
}

/** Whether the item `name` is an integer of the format int64. */
const isWideItem = (spec: Spec, name: string): boolean => {
  const schema = spec.items.find((candidate) => candidate.name === name)?.schema;
  return schema !== undefined && isInt64(schema);
};

/** The literal of `value`, which a rule compares with the item `name`: a bigint where the item is an integer of the format int64. */
export const scalar = (spec: Spec, name: string, value: unknown): string => (isWideItem(spec, name) ? big(value as Num) : quote(value));

/** The operator that compares the item `name` with a literal of `scalar` in a test: a generator draws a number or a bigint for an integer of the format int64, and the two are equal by `==`. */
export const compare = (spec: Spec, name: string): string => (isWideItem(spec, name) ? "==" : "===");

/** A boolean expression that is true for an input that meets `rule`. */
function ruleExpression(spec: Spec, rule: Rule): string {
  const when = rule.when.map(({ item, value, present }) => (present === undefined ? `${accessor(spec, item)} === ${scalar(spec, item, value)}` : `${accessor(spec, item)} ${present ? "!==" : "==="} undefined`));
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
    "    Number(match[7] ?? 0) <= 23 &&",
    "    Number(match[8] ?? 0) <= 59",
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

const hasPlainString = (part: Schema): boolean => part.type === "string" && part.enum === undefined;

const WIDEN_HELPER = [
  "/** The bigint of `value` where it is a number that is an integer; any other value stays. */",
  "function widen(value: unknown): unknown {",
  "  return Number.isInteger(value) ? BigInt(value as number) : value;",
  "}",
];

const NARROW_HELPER = [
  "/** The number of `value` where it is a bigint; any other value stays. */",
  "function narrow(value: unknown): unknown {",
  '  return typeof value === "bigint" ? Number(value) : value;',
  "}",
];

/**
 * The reader of JSON text for the code of a spec with an integer of the format int64; it keeps every digit of an integer that a double cannot hold.
 * The source text of a string and of `true`, `false` and `null` is no integer text, and an array or an object has no source, so only a number is read as a bigint.
 */
export const PARSE_JSON = [
  "/** The JSON value of `text`. An integer whose double shows other digits is a bigint. */",
  "function parseJson(text: string): unknown {",
  "  // The third argument of a reviver holds the source text of a primitive value.",
  "  const revive = (_key: string, value: unknown, context: { source: string }): unknown =>",
  "    /^-?[0-9]+$/.test(context.source) && String(value) !== String(BigInt(context.source)) ? BigInt(context.source) : value;",
  "  return JSON.parse(text, revive as (key: string, value: unknown) => unknown);",
  "}",
];

const LEVELS_HELPER = [
  "/** The arrays and objects among `values`. */",
  "function holders(values: unknown[]): object[] {",
  '  return values.filter((value): value is object => typeof value === "object" && value !== null);',
  "}",
  "",
  "/** Whether `value` holds 100 levels of arrays and objects at most. */",
  "function isShallow(value: unknown): boolean {",
  "  const under = (row: object[]): object[] => holders(row.flatMap((holder) => Object.values(holder)));",
  `  return Array.from({ length: ${LEVEL_LIMIT} }).reduce<object[]>(under, holders([value])).length === 0;`,
  "}",
];

const NAMES_HELPER = [
  "/** Whether each property of `value` outside `declared` meets the schemas of the patterns its name matches, or `rest` where none matches. */",
  "function judgesNames(value: unknown, patterns: Array<[RegExp, z.ZodType]>, rest: boolean | z.ZodType, declared?: string[]): boolean {",
  "  const object = Object(value) as Record<string, unknown>;",
  "  return Object.keys(object).every((name) => {",
  "    if (declared?.includes(name)) return true;",
  '    const matching = name === "__proto__" ? [] : patterns.filter(([pattern]) => pattern.test(name));',
  "    if (matching.length > 0) return matching.every(([, schema]) => schema.safeParse(object[name]).success);",
  '    return typeof rest === "boolean" ? rest : name === "__proto__" || rest.safeParse(object[name]).success;',
  "  });",
  "}",
];

const PLACES_HELPER = [
  "/** The digits after the point in the shortest decimal of `value`, less the exponent that decimal is printed with. */",
  "function decimalPlaces(value: number): number {",
  '  const [coefficient, exponent] = String(value).split("e");',
  '  const [, fraction = ""] = (coefficient as string).split(".");',
  "  return fraction.length - Number(exponent ?? 0);",
  "}",
];

const MULTIPLE_HELPER = [
  "/** Whether `value`, written as its shortest decimal, is a multiple of mantissa * 10^-scale. */",
  "function isMultipleOf(value: number, mantissa: bigint, scale: number): boolean {",
  "  const places = decimalPlaces(value);",
  "  if (places > scale) {",
  "    return false;",
  "  }",
  '  const digits = (String(value).split("e")[0] as string).replace(".", "");',
  '  return BigInt(`${digits}${"0".repeat(scale - places)}`) % mantissa === 0n;',
  "}",
];

export function header(spec: Spec): string {
  return `// Generated by apitool from the spec of ${spec.endpoint}. Do not edit.`;
}

function validatorFile(spec: Spec): GeneratedFile {
  const w = new CodeWriter();

  w.line(header(spec));
  w.line('import { z } from "zod";');
  w.line();
  writeHelpers(w, spec);
  const place = placeOf(spec);
  writeDefinitions(w, spec, place);
  writeInputSchema(w, spec, place);
  writeOutputSchemas(w, spec, place);

  w.line("/** Returns whether `input` meets every constraint and rule of the spec. */");
  w.line("export function validate(input: unknown): boolean {");
  w.line("  return inputSchema.safeParse(input).success;");
  w.line("}");
  return w.file(`${spec.endpoint}.validator.ts`);
}

function writeHelpers(w: CodeWriter, spec: Spec): void {
  const reachable = [...new Set(allSchemas(spec).flatMap(schemasOf))];
  const helper = (lines: string[], uses: (part: Schema) => boolean): void => {
    if (reachable.some(uses)) w.block(lines).line();
  };
  helper(STRING_HELPER, hasPlainString);
  helper(FORMAT_HELPERS.calendar as string[], (part) => hasFormat("date")(part) || hasFormat("date-time")(part));
  helper(FORMAT_HELPERS["date-time"] as string[], hasFormat("date-time"));
  helper(FORMAT_HELPERS.uuid as string[], hasFormat("uuid"));
  helper(PLACES_HELPER, hasDecimalMultiple);
  helper(MULTIPLE_HELPER, hasMantissa);
  helper(WIDEN_HELPER, isInt64);
  helper(NARROW_HELPER, (part) => part.type === "number" && hasInt64(spec));
  helper(NAMES_HELPER, (part) => part.type === "object" && part.patternProperties !== undefined);
  if (spec.items.some((item) => refersToItself(item.schema))) w.block(LEVELS_HELPER).line();
}

function writeDefinitions(w: CodeWriter, spec: Spec, place: Place): void {
  const above = new Set<string>();
  for (const definition of spec.definitions ?? []) {
    const name = place.names.get(definition.name) as string;
    const lines = ownLines(definitionSchema(definition), "", { ...place, above });
    lines.push(`${lines.pop() as string};`);
    // TypeScript infers no type for a constant that refers below through `z.lazy`, so its type is written out.
    const written = lines.some((line) => line.includes("z.lazy("));
    w.line(`/** The definition \`${definition.name}\` of the spec. */`);
    if (written) w.line(`export type ${name} = ${ownType(definitionSchema(definition), place)};`);
    w.line(`export const ${name}${written ? `: z.ZodType<${name}>` : ""} = ${lines[0] as string}`);
    for (const line of lines.slice(1)) w.line(line);
    if (!written) w.line().line(`export type ${name} = z.infer<typeof ${name}>;`);
    w.line();
    above.add(definition.name);
  }
}

function writeInputSchema(w: CodeWriter, spec: Spec, place: Place): void {
  w.line("/** The input of the endpoint: each location with its items. */");
  w.line("export const inputSchema = z");
  w.line("  .object({");
  const root = rootItem(spec);
  for (const location of spec.locations) {
    const items = spec.items.filter((item) => item.location === location);
    // The schema of the item `$root` judges the value of its location itself.
    let lines: string[];
    if (root?.location === location) {
      lines = zodLines(root.schema, "    ", place);
      if (refersToItself(root.schema)) lines = shallowLines(lines, "  ");
    } else {
      lines = zodLines(
        { type: "object", properties: items.map((item) => ({ name: item.name, schema: item.schema })), required: items.filter((item) => item.required).map((item) => item.name) },
        "    ",
        { ...place, levelled: new Set(items.filter((item) => refersToItself(item.schema)).map((item) => item.name)) },
      );
    }
    lines.push(`${lines.pop() as string},`);
    w.line(`    ${location}: ${lines[0] as string}`);
    for (const line of lines.slice(1)) w.line(line);
  }
  w.line(spec.rules.length === 0 ? "  });" : "  })");
  spec.rules.forEach((rule, index) => {
    w.line(`  .refine((input) => ${ruleExpression(spec, rule)}, {`);
    w.line(`    message: ${quote(`rule:${rule.id}`)},`);
    w.line(index === spec.rules.length - 1 ? "  });" : "  })");
  });
  w.line();
  w.line("export type Input = z.infer<typeof inputSchema>;");
  w.line();
}

function writeOutputSchemas(w: CodeWriter, spec: Spec, place: Place): void {
  const output = (name: string, typeName: string, comment: string, schema: Schema, binary: boolean): void => {
    const lines = binary ? ["z.instanceof(Uint8Array)"] : zodLines(schema, "", place);
    lines.push(`${lines.pop() as string};`);
    w.line(`/** ${comment} */`);
    w.line(`export const ${name} = ${lines[0] as string}`);
    for (const line of lines.slice(1)) w.line(line);
    w.line();
    w.line(`export type ${typeName} = z.infer<typeof ${name}>;`);
    w.line();
  };
  const { accepted, rejected } = spec.output;
  if (accepted.schema) output("acceptedSchema", "Accepted", `The response body of status ${accepted.status} for an accepted input.`, accepted.schema, bodyForm(accepted) === "binary");
  if (rejected.schema) output("rejectedSchema", "Rejected", `The response body of status ${rejected.status} for a rejected input.`, rejected.schema, bodyForm(rejected) === "binary");

  /** A table of output types, with one entry for each response of `entries` that has a body. */
  const table = (name: string, typeName: string, index: string, comment: string, entries: Array<[string, ResponseDef]>): void => {
    const withBody = entries.filter((entry): entry is [string, ResponseDef & { schema: Schema }] => entry[1].schema !== undefined);
    if (withBody.length === 0) return;
    w.line(`/** ${comment} */`);
    w.line(`export const ${name} = {`);
    for (const [id, def] of withBody) {
      const lines = bodyForm(def) === "binary" ? ["z.instanceof(Uint8Array)"] : zodLines(def.schema, "  ", place);
      lines.push(`${lines.pop() as string},`);
      w.line(`  ${key(id)}: ${lines[0] as string}`);
      for (const line of lines.slice(1)) w.line(line);
    }
    w.line("};");
    w.line();
    w.line(`export type ${typeName} = { [${index} in keyof typeof ${name}]: z.infer<(typeof ${name})[${index}]> };`);
    w.line();
  };
  table(
    "ruleResponseSchemas",
    "RuleResponses",
    "Id",
    "The response bodies of rules that answer a violation with their own response, keyed by rule id.",
    spec.rules.flatMap((rule): Array<[string, ResponseDef]> => (rule.response ? [[rule.id, rule.response]] : [])),
  );
  table(
    "otherResponseSchemas",
    "OtherResponses",
    "Name",
    "The response bodies of the responses beside `accepted` and `rejected`, keyed by response name.",
    spec.output.others.map((other): [string, ResponseDef] => [other.name, other]),
  );
}

export const typescriptEmitter: Emitter = {
  stubs: (spec, platform) => [validatorFile(spec), ...(platform === undefined ? [] : handlerFiles(spec, platform))],
  starter: starterFiles,
  tests: (spec, patterns, platform, requests) => [
    testFile(spec),
    { path: `${spec.endpoint}.patterns.json`, content: patterns },
    ...(platform === undefined ? [] : handlerTestFiles(spec, platform, requests as string)),
  ],
};
