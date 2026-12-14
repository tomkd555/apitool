import type { Gen } from "../core/testplan.js";
import { literal, quote } from "./python.js";

function keywordArgs(entries: Array<[string, unknown]>): string {
  return entries
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(", ");
}

/** The Hypothesis strategy of `gen`. Lines after the first are indented from `indent`. */
export function strategy(gen: Gen, indent: string): string {
  switch (gen.g) {
    case "int": {
      const k = `st.integers(${gen.min}, ${gen.max})`;
      if (gen.plus) {
        return `st.tuples(${k}, st.integers(${gen.plus[0]}, ${gen.plus[1]})).map(lambda pair: pair[0] * ${gen.times} + pair[1])`;
      }
      return gen.times === 1 ? k : `${k}.map(lambda k: k * ${gen.times})`;
    }
    case "double":
      return `st.floats(${keywordArgs([
        ["min_value", gen.min],
        ["max_value", gen.max],
        ["allow_nan", "False"],
        ["allow_infinity", "False"],
      ])})`;
    case "decimal": {
      const multiplier = gen.odd ? "(2 * k + 1)" : "k";
      return `st.integers(${gen.min}, ${gen.max}).map(lambda k: float(f"{${multiplier} * ${gen.mantissa}}e-${gen.scale}"))`;
    }
    case "string":
      return `st.text(${keywordArgs([
        ["min_size", gen.minLength],
        ["max_size", gen.maxLength],
      ])})`;
    case "notIn":
      return `st.text().filter(lambda text: text not in ${literal(gen.members)})`;
    case "const":
      return `st.just(${literal(gen.value)})`;
    case "oneOf":
      return `st.sampled_from(${literal(gen.values)})`;
    case "date":
      return "DATES";
    case "dateTime":
      return "DATE_TIMES";
    case "uuid":
      return "UUIDS";
    case "bool":
      return "st.booleans()";
    case "array": {
      const rest = `st.lists(${strategy(gen.item, indent)}, ${keywordArgs([
        ["min_size", gen.minLength],
        ["max_size", gen.maxLength],
        ["unique", gen.unique ? "True" : undefined],
      ])})`;
      if (!gen.head) return rest;
      return `st.tuples(${strategy(gen.head, indent)}, ${rest}).map(lambda pair: [pair[0], *pair[1]])`;
    }
    case "object": {
      const part = (required: boolean): string[] =>
        gen.fields.filter((field) => field.required === required).map((field) => `${indent}        ${quote(field.name)}: ${strategy(field.gen, `${indent}        `)},`);
      const required = part(true);
      const optional = part(false);
      const first = required.length === 0 ? [`${indent}    {},`] : [`${indent}    {`, ...required, `${indent}    },`];
      const second = optional.length === 0 ? [] : [`${indent}    optional={`, ...optional, `${indent}    },`];
      return ["st.fixed_dictionaries(", ...first, ...second, `${indent})`].join("\n");
    }
  }
}

export function usesGen(gen: Gen | null, kind: Gen["g"]): boolean {
  if (gen === null) return false;
  if (gen.g === kind) return true;
  if (gen.g === "array") return usesGen(gen.item, kind) || usesGen(gen.head ?? null, kind);
  if (gen.g === "object") return gen.fields.some((field) => usesGen(field.gen, kind));
  return false;
}

export const STRATEGY_HELPERS = {
  dates: [
    "DATES = st.builds(",
    '    lambda year, month, day: f"{year:04d}-{month:02d}-{day:02d}", st.integers(0, 9999), st.integers(1, 12), st.integers(1, 28)',
    ")",
  ],
  dateTimes: [
    "OFFSETS = st.one_of(",
    '    st.just("Z"),',
    '    st.builds(lambda sign, hour, minute: f"{sign}{hour:02d}:{minute:02d}", st.sampled_from("+-"), st.integers(0, 23), st.integers(0, 59)),',
    ")",
    'FRACTIONS = st.one_of(st.just(""), st.text("0123456789", min_size=1, max_size=9).map(lambda digits: f".{digits}"))',
    "DATE_TIMES = st.builds(",
    '    lambda date, hour, minute, second, fraction, offset: f"{date}T{hour:02d}:{minute:02d}:{second:02d}{fraction}{offset}",',
    "    DATES,",
    "    st.integers(0, 23),",
    "    st.integers(0, 59),",
    "    st.integers(0, 59),",
    "    FRACTIONS,",
    "    OFFSETS,",
    ")",
  ],
  uuids: [
    "",
    "def _hex(length: int) -> st.SearchStrategy[str]:",
    '    return st.text("0123456789abcdefABCDEF", min_size=length, max_size=length)',
    "",
    "",
    'UUIDS = st.tuples(_hex(8), _hex(4), _hex(4), _hex(4), _hex(12)).map("-".join)',
  ],
};
