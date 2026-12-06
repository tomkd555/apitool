import { decOf } from "../core/decimal.js";
import { LEVEL_LIMIT, refersToItself, schemasOf } from "../core/depth.js";
import { translatePattern } from "../core/regex.js";
import { bodyForm, definitionSchema, isInt64, type Num, type ObjectSchema, type ResponseDef, responsesOf, rootItem, type Rule, type Schema, type Spec, targetParts, type UnionSchema } from "../core/schema.js";
import { outputRows, whenValue } from "../core/matrix.js";
import { type Gen, testPlan } from "../core/testplan.js";
import { CodeWriter, type Emitter, type GeneratedFile } from "./code.js";
import { handlerFiles, handlerTestFiles } from "./typescript-handler.js";

/** The literal of a JSON value in TypeScript; a bigint takes the suffix `n`. */
export function quote(value: unknown): string {
  if (typeof value === "bigint") return `${value}n`;
  if (Array.isArray(value)) return `[${value.map((element) => quote(element)).join(",")}]`;
  if (typeof value === "object" && value !== null) return `{${Object.entries(value).map(([name, inner]) => `${JSON.stringify(name)}:${quote(inner)}`).join(",")}}`;
  return JSON.stringify(value);
}

/** The bigint literal of the integer `value`. */
const big = (value: Num): string => `${value}n`;

/** The literal of the integer `value` of `schema`: a bigint where the schema is an integer of the format int64. */
const integerText = (schema: Schema, value: Num): string => (isInt64(schema) ? big(value) : String(value));

const list = (values: readonly unknown[]): string => `[${values.map(quote).join(", ")}]`;

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

// `__proto__: value` in an object literal sets the prototype; the computed form defines a key.
export const key = (name: string): string => (name === "__proto__" ? '["__proto__"]' : IDENTIFIER.test(name) ? name : quote(name));

export const member = (name: string): string => (IDENTIFIER.test(name) ? `.${name}` : `[${quote(name)}]`);

/** A regular expression literal with the `u` flag for a pattern source in JavaScript syntax. */
function regexLiteral(source: string): string {
  const body = source.replaceAll("/", "\\/").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
  return `/${body === "" ? "(?:)" : body}/u`;
}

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

/** The names that a validator module uses for itself, among the names a definition may have. */
const MODULE_NAMES = ["Input", "Accepted", "Rejected", "RuleResponses", "OtherResponses"];

/** Where a Zod expression is written. */
interface Place {
  /** The name of the constant of each definition. */
  names: Map<string, string>;
  /** The schema of each definition. */
  roots: Map<string, Schema>;
  /** The definitions whose constants stand above the place. */
  above: Set<string>;
  /** The spec has an integer of the format int64, so a `number` schema takes the bigint of a JSON text that a double cannot hold exactly. */
  wide: boolean;
  /** The properties whose values are checked for their levels before their schema judges them. */
  levelled?: Set<string>;
}

function placeOf(spec: Spec): Place {
  const definitions = spec.definitions ?? [];
  return {
    names: new Map(definitions.map(({ name }) => [name, MODULE_NAMES.includes(name) ? `${name}_` : name])),
    roots: new Map(definitions.map((definition) => [definition.name, definitionSchema(definition)])),
    above: new Set(definitions.map(({ name }) => name)),
    wide: hasInt64(spec),
  };
}

/**
 * The keys of `mapping` that select the member at `at` of a union, where the member needs them beside its own
 * schema: `undefined` without a discriminator, and for a member whose property takes its keys alone.
 */
function keysOf(schema: UnionSchema, at: number): string[] | undefined {
  if (schema.discriminator === undefined) return undefined;
  const { propertyName, mapping } = schema.discriminator;
  const keys = mapping.filter((entry) => entry.member === at).map((entry) => entry.key);
  const member = schema.members[at] as Schema;
  const property = member.type === "object" ? member.properties.find((candidate) => candidate.name === propertyName)?.schema : undefined;
  const closed = property?.type === "string" && property.enum !== undefined && property.enum.every((text) => keys.includes(text));
  return closed ? undefined : keys;
}

/** Whether a reference with `schema` accepts null where its definition refuses it. */
const addsNull = (schema: Schema, place: Place): boolean => schema.nullable === true && place.roots.get(schema.definition as string)?.nullable !== true;

/**
 * The Zod expression of `schema` as lines. The first line carries no indent;
 * the following lines are indented from `indent`.
 */
function zodLines(schema: Schema, indent: string, place: Place): string[] {
  if (schema.definition === undefined) return ownLines(schema, indent, place);
  const name = place.names.get(schema.definition) as string;
  // A constant below the place has its value when a value is judged. The whole expression still runs as the module loads, as each test of the module needs it to.
  const lines = [place.above.has(schema.definition) ? name : `z.lazy(() => ${name})`];
  if (addsNull(schema, place)) lines.push(`${indent}  .nullable()`);
  return lines;
}

/** The Zod expression of the constraints that `schema` holds itself. */
function ownLines(schema: Schema, indent: string, place: Place): string[] {
  const lines = typedLines(schema, indent, place);
  if (schema.nullable) lines.push(`${indent}  .nullable()`);
  return lines;
}

/** The type of the values that the Zod expression of `schema` gives. */
function typeText(schema: Schema, place: Place): string {
  if (schema.definition === undefined) return ownType(schema, place);
  return `${place.names.get(schema.definition) as string}${addsNull(schema, place) ? " | null" : ""}`;
}

function ownType(schema: Schema, place: Place): string {
  const text = (): string => {
    switch (schema.type) {
      case "any":
        return "unknown";
      case "string":
        if (schema.const !== undefined) return quote(schema.const);
        return schema.enum === undefined ? "string" : schema.enum.map(quote).join(" | ");
      case "integer":
      case "number":
        if (isInt64(schema)) return schema.const === undefined ? "bigint" : big(schema.const);
        return schema.const === undefined ? "number" : String(schema.const);
      case "boolean":
        return schema.const === undefined ? "boolean" : String(schema.const);
      case "array":
        return `Array<${typeText(schema.items, place)}>`;
      case "object": {
        const fields = schema.properties.map((property) =>
          schema.required.includes(property.name) ? `${key(property.name)}: ${typeText(property.schema, place)}` : `${key(property.name)}?: ${typeText(property.schema, place)} | undefined`,
        );
        const declared = fields.length === 0 ? "{}" : `{ ${fields.join("; ")} }`;
        if (schema.patternProperties !== undefined) return `${declared} & { [key: string]: unknown }`;
        return typeof schema.additionalProperties === "object" ? `${declared} & { [key: string]: ${typeText(schema.additionalProperties, place)} }` : declared;
      }
      case "anyOf":
      case "oneOf": {
        const members = schema.members.map((part, at) => {
          const keys = keysOf(schema, at);
          return keys === undefined ? typeText(part, place) : `({ ${key(schema.discriminator?.propertyName as string)}: ${keys.map(quote).join(" | ")} } & ${typeText(part, place)})`;
        });
        return members.join(" | ");
      }
    }
  };
  return schema.nullable ? `${text()} | null` : text();
}

/** The Zod expression `judged` of a property of an object at `indent`, behind the check of the levels. */
function shallowLines(judged: string[], indent: string): string[] {
  // The check of the levels runs first, so that no schema walks a value of more levels.
  return [
    "z",
    `${indent}    .unknown()`,
    `${indent}    .refine(isShallow)`,
    ...(judged.length === 1
      ? [`${indent}    .pipe(${judged[0] as string})`]
      : [`${indent}    .pipe(`, `${indent}      ${judged[0] as string}`, ...judged.slice(1).map((line) => `    ${line}`), `${indent}    )`]),
  ];
}

/** The Zod object of `schema`, without the checks of the properties as received. */
function objectLines(schema: ObjectSchema, indent: string, place: Place): string[] {
  const inside: Place = { names: place.names, roots: place.roots, above: place.above, wide: place.wide };
  const lines: string[] = [schema.patternProperties !== undefined ? "z.looseObject({" : schema.additionalProperties === false ? "z.strictObject({" : "z.object({"];
  for (const property of schema.properties) {
    const judgedLines = zodLines(property.schema, `${indent}  `, inside);
    const inner = place.levelled?.has(property.name) ? shallowLines(judgedLines, indent) : judgedLines;
    if (!schema.required.includes(property.name)) {
      inner.push(`${indent}    .optional()`);
    }
    inner.push(`${inner.pop() as string},`);
    lines.push(`${indent}  ${key(property.name)}: ${inner[0] as string}`, ...inner.slice(1));
  }
  lines.push(`${indent}})`);
  const judged = schema.additionalProperties;
  if (judged !== undefined && judged !== false && schema.patternProperties === undefined) {
    const inner = zodLines(judged, `${indent}    `, inside);
    lines.push(`${indent}  .catchall(`, `${indent}    ${inner[0] as string}`, ...inner.slice(1), `${indent}  )`);
  }
  return lines;
}

function typedLines(schema: Schema, indent: string, place: Place): string[] {
  const chain = (call: string): string => `${indent}  ${call}`;
  const inside: Place = { names: place.names, roots: place.roots, above: place.above, wide: place.wide };
  switch (schema.type) {
    case "any": {
      if (schema.not === undefined) return ["z.unknown()"];
      const inner = zodLines(schema.not, `${indent}    `, inside);
      return ["z.unknown()", chain(".refine((value) => !("), `${indent}    ${inner[0] as string}`, ...inner.slice(1), chain(").safeParse(value).success)")];
    }
    case "string": {
      if (schema.const !== undefined) return [`z.literal(${quote(schema.const)})`];
      if (schema.enum !== undefined) {
        return [`z.enum(${list(schema.enum)})`];
      }
      const lines: string[] = ["z.string()", chain(".refine(isWellFormed)")];
      if (schema.minLength !== undefined) lines.push(chain(`.min(${schema.minLength})`));
      if (schema.maxLength !== undefined) lines.push(chain(`.max(${schema.maxLength})`));
      if (schema.pattern !== undefined) {
        lines.push(chain(`.regex(${regexLiteral(translatePattern(schema.pattern, "js"))})`));
      }
      if (schema.format === "date") lines.push(chain(".refine(isDate)"));
      if (schema.format === "date-time") lines.push(chain(".refine(isDateTime)"));
      if (schema.format === "uuid") lines.push(chain(".refine(isUuid)"));
      return lines;
    }
    case "integer":
    case "number": {
      const wide = isInt64(schema);
      // The function that gives the schema the number that a value stands for: a number that is an integer becomes a bigint, and a bigint becomes a number.
      const step = wide ? "widen" : place.wide && schema.type === "number" ? "narrow" : undefined;
      const num = (value: Num): string => integerText(schema, value);
      if (schema.const !== undefined) return [step ? `z.preprocess(${step}, z.literal(${num(schema.const)}))` : `z.literal(${schema.const})`];
      const lines: string[] = [wide ? "z.int64()" : schema.type === "integer" ? "z.int()" : "z.number()"];
      if (schema.minimum !== undefined) lines.push(chain(`.min(${num(schema.minimum)})`));
      if (schema.exclusiveMinimum !== undefined) lines.push(chain(`.gt(${num(schema.exclusiveMinimum)})`));
      if (schema.maximum !== undefined) lines.push(chain(`.max(${num(schema.maximum)})`));
      if (schema.exclusiveMaximum !== undefined) lines.push(chain(`.lt(${num(schema.exclusiveMaximum)})`));
      if (schema.multipleOf !== undefined) {
        if (schema.type === "integer") {
          lines.push(chain(`.multipleOf(${num(schema.multipleOf)})`));
        } else {
          const unit = decOf(schema.multipleOf);
          // A multiple of a power of ten is decided by its decimal places alone.
          const check = unit.m === 1n ? `decimalPlaces(value) <= ${unit.s}` : `isMultipleOf(value, ${unit.m}n, ${unit.s})`;
          lines.push(chain(`.refine((value) => ${check})`));
        }
      }
      if (schema.enum !== undefined) lines.push(chain(`.refine((value) => [${schema.enum.map(num).join(", ")}].includes(value))`));
      if (step === undefined) return lines;
      if (lines.length === 1) return [`z.preprocess(${step}, ${lines[0] as string})`];
      return ["z.preprocess(", `${indent}  ${step},`, `${indent}  ${lines[0] as string}`, ...lines.slice(1).map((line) => `  ${line}`), `${indent})`];
    }
    case "boolean":
      return [schema.const === undefined ? "z.boolean()" : `z.literal(${schema.const})`];
    case "array": {
      const inner = zodLines(schema.items, `${indent}  `, inside);
      const lines: string[] = ["z.array(", `${indent}  ${inner[0] as string}`, ...inner.slice(1), `${indent})`];
      if (schema.minItems !== undefined) lines.push(chain(`.min(${schema.minItems})`));
      if (schema.maxItems !== undefined) lines.push(chain(`.max(${schema.maxItems})`));
      if (schema.uniqueItems) lines.push(chain(".refine((items) => new Set(items).size === items.length)"));
      return lines;
    }
    case "object": {
      const patterns = schema.patternProperties;
      if (schema.minProperties === undefined && schema.maxProperties === undefined && patterns === undefined) return objectLines(schema, indent, place);
      // The checks run on the value as received, before the object drops the properties it does not declare.
      const lines = ["z.unknown()"];
      if (schema.minProperties !== undefined) lines.push(chain(`.refine((value) => Object.keys(Object(value)).length >= ${schema.minProperties})`));
      if (schema.maxProperties !== undefined) lines.push(chain(`.refine((value) => Object.keys(Object(value)).length <= ${schema.maxProperties})`));
      if (patterns !== undefined) {
        const rest = schema.additionalProperties === undefined ? ["true"] : schema.additionalProperties === false ? ["false"] : zodLines(schema.additionalProperties, `${indent}      `, inside);
        lines.push(chain(".refine((value) =>"), `${indent}    judgesNames(`, `${indent}      value,`, `${indent}      [`);
        for (const entry of patterns) {
          const judged = zodLines(entry.schema, `${indent}        `, inside);
          judged.push(`${judged.pop() as string}],`);
          lines.push(`${indent}        [${regexLiteral(translatePattern(entry.pattern, "js"))}, ${judged[0] as string}`, ...judged.slice(1));
        }
        // The names of the declared properties follow the other arguments, and are left out where there is none.
        if (schema.properties.length > 0) rest.push(`${rest.pop() as string},`);
        lines.push(`${indent}      ],`, `${indent}      ${rest[0] as string}`, ...rest.slice(1));
        if (schema.properties.length > 0) lines.push(`${indent}      ${list(schema.properties.map((property) => property.name))}`);
        lines.push(`${indent}    ),`, chain(")"));
      }
      const inner = objectLines(schema, `${indent}    `, place);
      lines.push(chain(".pipe("), `${indent}    ${inner[0] as string}`, ...inner.slice(1), chain(")"));
      return lines;
    }
    case "anyOf":
    case "oneOf": {
      if (schema.discriminator !== undefined) {
        const { propertyName } = schema.discriminator;
        // Each member stands behind its keys: one member at most takes a value, the one that the property selects.
        const guarded = schema.members.map((part, at) => {
          const keys = keysOf(schema, at);
          // A member under a discriminator is a reference alone, which is one line.
          const own = zodLines(part, indent, inside)[0] as string;
          return `${indent}  ${keys === undefined ? own : `z.object({ ${key(propertyName)}: z.enum(${list(keys)}) }).and(${own})`},`;
        });
        return ["z.union([", ...guarded, `${indent}])`];
      }
      const lines: string[] = [schema.type === "anyOf" ? "z.union([" : "z.xor(["];
      for (const part of schema.members) {
        const inner = zodLines(part, `${indent}  `, inside);
        inner.push(`${inner.pop() as string},`);
        lines.push(`${indent}  ${inner[0] as string}`, ...inner.slice(1));
      }
      lines.push(`${indent}])`);
      return lines;
    }
  }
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
const scalar = (spec: Spec, name: string, value: unknown): string => (isWideItem(spec, name) ? big(value as Num) : quote(value));

/** The operator that compares the item `name` with a literal of `scalar` in a test: a generator draws a number or a bigint for an integer of the format int64, and the two are equal by `==`. */
const compare = (spec: Spec, name: string): string => (isWideItem(spec, name) ? "==" : "===");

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
  const reachable = [...new Set(allSchemas(spec).flatMap(schemasOf))];

  w.line(header(spec));
  w.line('import { z } from "zod";');
  w.line();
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

  const place = placeOf(spec);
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

  w.line("/** Returns whether `input` meets every constraint and rule of the spec. */");
  w.line("export function validate(input: unknown): boolean {");
  w.line("  return inputSchema.safeParse(input).success;");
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

function testFile(spec: Spec): GeneratedFile {
  const plan = testPlan(spec);
  const w = new CodeWriter();
  const hasRules = spec.rules.length > 0;
  const root = rootItem(spec);
  const locationOf = (name: string): string => spec.items.find((item) => item.name === name)?.location as string;
  const pre = (): void => {
    if (hasRules) w.line("        fc.pre(satisfiesRules(input));");
  };

  w.line(header(spec));
  w.line('import { readFileSync } from "node:fs";');
  w.line('import fc from "fast-check";');
  w.line('import { describe, expect, it } from "vitest";');
  const outputs = outputRows(spec);
  const outputSchemas = new Map<string, string>();
  const others = spec.output.others.map((other) => other.name);
  for (const { target } of outputs) {
    const { kind, name } = targetParts(target);
    if (others.includes(target)) outputSchemas.set(target, `otherResponseSchemas[${quote(target)}]`);
    else outputSchemas.set(target, kind === "rule" ? `ruleResponseSchemas[${quote(name)}]` : `${target}Schema`);
  }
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
  if (wide) w.block(PARSE_JSON).line();
  w.line(`const patterns = ${wide ? "parseJson" : "JSON.parse"}(readFileSync(new URL(${quote(`./${spec.endpoint}.patterns.json`)}, import.meta.url), "utf8")) as Pattern[];`);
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

  if (hasRules) {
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

  w.line("/** The patterns whose input no earlier pattern holds: the same input gets the same verdict. */");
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
  w.line("});");
  if (outputs.length > 0) {
    w.line();
    w.line("/** Values for the Output data types, each with the result the spec gives it. */");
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
  return w.file(`${spec.endpoint}.validator.test.ts`);
}

export const typescriptEmitter: Emitter = {
  stubs: (spec) => [validatorFile(spec)],
  tests: (spec, patterns) => [testFile(spec), { path: `${spec.endpoint}.patterns.json`, content: patterns }],
  handler: handlerFiles,
  handlerTests: handlerTestFiles,
};
