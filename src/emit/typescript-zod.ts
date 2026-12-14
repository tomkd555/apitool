import { decOf } from "../core/decimal.js";
import { translatePattern } from "../core/regex.js";
import { definitionSchema, isInt64, type Num, type NumericSchema, type ObjectSchema, type Schema, type Spec, type UnionSchema } from "../core/schema.js";
import { hasInt64, key, list, quote } from "./typescript.js";

/** The bigint literal of the integer `value`. */
export const big = (value: Num): string => `${value}n`;

/** The literal of the integer `value` of `schema`: a bigint where the schema is an integer of the format int64. */
const integerText = (schema: Schema, value: Num): string => (isInt64(schema) ? big(value) : String(value));

/** A regular expression literal with the `u` flag for a pattern source in JavaScript syntax. */
function regexLiteral(source: string): string {
  const body = source.replaceAll("/", "\\/").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
  return `/${body === "" ? "(?:)" : body}/u`;
}

/** The names that a validator module uses for itself, among the names a definition may have. */
const MODULE_NAMES = ["Input", "Accepted", "Rejected", "RuleResponses", "OtherResponses"];

/** Where a Zod expression is written. */
export interface Place {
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

export function placeOf(spec: Spec): Place {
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
export function zodLines(schema: Schema, indent: string, place: Place): string[] {
  if (schema.definition === undefined) return ownLines(schema, indent, place);
  const name = place.names.get(schema.definition) as string;
  // A constant below the place has its value when a value is judged. The whole expression still runs as the module loads, as each test of the module needs it to.
  const lines = [place.above.has(schema.definition) ? name : `z.lazy(() => ${name})`];
  if (addsNull(schema, place)) lines.push(`${indent}  .nullable()`);
  return lines;
}

/** The Zod expression of the constraints that `schema` holds itself. */
export function ownLines(schema: Schema, indent: string, place: Place): string[] {
  const lines = typedLines(schema, indent, place);
  if (schema.nullable) lines.push(`${indent}  .nullable()`);
  return lines;
}

/** The type of the values that the Zod expression of `schema` gives. */
function typeText(schema: Schema, place: Place): string {
  if (schema.definition === undefined) return ownType(schema, place);
  return `${place.names.get(schema.definition) as string}${addsNull(schema, place) ? " | null" : ""}`;
}

export function ownType(schema: Schema, place: Place): string {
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
export function shallowLines(judged: string[], indent: string): string[] {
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
      return numericLines(schema, indent, place);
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
      return checkedObjectLines(schema, indent, place);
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

function numericLines(schema: NumericSchema, indent: string, place: Place): string[] {
  const chain = (call: string): string => `${indent}  ${call}`;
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

function checkedObjectLines(schema: ObjectSchema, indent: string, place: Place): string[] {
  const chain = (call: string): string => `${indent}  ${call}`;
  const inside: Place = { names: place.names, roots: place.roots, above: place.above, wide: place.wide };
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
