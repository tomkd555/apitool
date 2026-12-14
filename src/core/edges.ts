import { decOf, MAX_SAFE } from "./decimal.js";
import { findViolation, isWellFormed } from "./judge.js";
import { compilePattern, parsePattern, type RegexAlt, type RegexNode } from "./regex.js";
import { numOf, toText } from "./json.js";
import { INT64_MAX, INT64_MIN, isInt64, type Json, type NumericSchema, type ObjectSchema, type Schema, type StringSchema } from "./schema.js";
import { baseValue, withProperty } from "./values.js";
import { type Choice, choices } from "./choices.js";
import { enter, holds, NO_WAY } from "./depth.js";

type Candidate = [kind: string, value: Json];

const pad = (value: number, width: number): string => String(value).padStart(width, "0");

const LAST_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Dates at the edges of the calendar rules and of the YYYY-MM-DD form. */
function dateCandidates(): Candidate[] {
  const out: Candidate[] = [
    ["first-day", "2023-01-01"],
    ["day-00", "2023-01-00"],
    ["month-00", "2023-00-10"],
    ["month-13", "2023-13-10"],
    ["leap-day", "2024-02-29"],
    ["day-after-leap-day", "2024-02-30"],
    ["leap-day-in-1900", "1900-02-29"],
    ["leap-day-in-2000", "2000-02-29"],
    ["year-0000", "0000-01-01"],
    ["year-9999", "9999-12-31"],
  ];
  LAST_DAYS.forEach((last, index) => {
    const month = pad(index + 1, 2);
    out.push([`month-${month}-last-day`, `2023-${month}-${last}`], [`month-${month}-day-after-last`, `2023-${month}-${last + 1}`]);
  });
  out.push(
    ["year-of-3-digits", "023-01-01"],
    ["year-of-5-digits", "12023-01-01"],
    ["month-of-1-digit", "2023-1-01"],
    ["month-of-3-digits", "2023-001-01"],
    ["day-of-1-digit", "2023-01-1"],
    ["day-of-3-digits", "2023-01-011"],
    ["letter-in-year", "2O23-01-01"],
    ["letter-in-month", "2023-O1-01"],
    ["letter-in-day", "2023-01-O1"],
    ["full-width-digits", "２０２３-01-01"],
    ["slashes", "2023/01/01"],
    ["no-separators", "20230101"],
    ["leading-space", " 2023-01-01"],
    ["trailing-space", "2023-01-01 "],
    ["trailing-newline", "2023-01-01\n"],
    ["empty", ""],
  );
  return out;
}

/** Date-times at the edges of the clock rules and of the form, then every date edge at midnight. */
function dateTimeCandidates(): Candidate[] {
  const day = "2023-01-01";
  const out: Candidate[] = [
    ["last-second", `${day}T23:59:59Z`],
    ["hour-24", `${day}T24:00:00Z`],
    ["minute-60", `${day}T00:60:00Z`],
    ["second-60", `${day}T00:00:60Z`],
    ["fraction-of-1-digit", `${day}T00:00:00.1Z`],
    ["fraction-of-9-digits", `${day}T00:00:00.123456789Z`],
    ["fraction-of-10-digits", `${day}T00:00:00.1234567890Z`],
    ["fraction-without-digits", `${day}T00:00:00.Z`],
    ["fraction-after-comma", `${day}T00:00:00,1Z`],
    ["offset-plus-00-00", `${day}T00:00:00+00:00`],
    ["offset-minus-00-00", `${day}T00:00:00-00:00`],
    ["offset-plus-23-59", `${day}T00:00:00+23:59`],
    ["offset-minus-23-59", `${day}T00:00:00-23:59`],
    ["offset-hour-24", `${day}T00:00:00+24:00`],
    ["offset-minute-60", `${day}T00:00:00+00:60`],
    ["offset-without-colon", `${day}T00:00:00+0000`],
    ["offset-without-sign", `${day}T00:00:0000:00`],
    ["offset-hour-of-1-digit", `${day}T00:00:00+0:00`],
    ["offset-minute-of-1-digit", `${day}T00:00:00+00:0`],
    ["offset-after-z", `${day}T00:00:00Z+00:00`],
    ["letter-in-offset", `${day}T00:00:00+0O:00`],
    ["no-offset", `${day}T00:00:00`],
    ["no-seconds", `${day}T00:00Z`],
    ["no-time", day],
    ["hour-of-1-digit", `${day}T0:00:00Z`],
    ["hour-of-3-digits", `${day}T000:00:00Z`],
    ["minute-of-1-digit", `${day}T00:0:00Z`],
    ["second-of-1-digit", `${day}T00:00:0Z`],
    ["letter-in-hour", `${day}TO0:00:00Z`],
    ["lower-case-t", `${day}t00:00:00Z`],
    ["lower-case-z", `${day}T00:00:00z`],
    ["space-for-t", `${day} 00:00:00Z`],
    ["leading-space", ` ${day}T00:00:00Z`],
    ["trailing-space", `${day}T00:00:00Z `],
    ["trailing-newline", `${day}T00:00:00Z\n`],
    ["empty", ""],
  ];
  for (const [kind, date] of dateCandidates()) {
    if (date !== "") out.push([`date-${kind}`, `${date}T00:00:00Z`]);
  }
  return out;
}

/** UUIDs at the edges of the group lengths and of the hexadecimal digits. */
function uuidCandidates(): Candidate[] {
  const groups = ["01234567", "89ab", "cdef", "ABCD", "EF0123456789"];
  const join = (parts: string[]): string => parts.join("-");
  const withGroup = (index: number, group: string): string => join(groups.map((own, at) => (at === index ? group : own)));
  const out: Candidate[] = [["every-case", join(groups)]];
  groups.forEach((group, index) => {
    out.push(
      [`group-${index + 1}-short`, withGroup(index, group.slice(1))],
      [`group-${index + 1}-long`, withGroup(index, `${group}0`)],
      [`group-${index + 1}-not-hexadecimal`, withGroup(index, `z${group.slice(1)}`)],
    );
  });
  const neighbours: Array<[string, string]> = [
    ["before-0", "/"],
    ["after-9", ":"],
    ["before-A", "@"],
    ["after-F", "G"],
    ["before-a", "`"],
    ["after-f", "g"],
  ];
  for (const [name, char] of neighbours) {
    out.push([`character-${name}`, withGroup(4, `${char}${(groups[4] as string).slice(1)}`)]);
  }
  out.push(
    ["no-hyphens", groups.join("")],
    ["underscores", groups.join("_")],
    ["braces", `{${join(groups)}}`],
    ["urn", `urn:uuid:${join(groups)}`],
    ["leading-space", ` ${join(groups)}`],
    ["trailing-space", `${join(groups)} `],
    ["trailing-newline", `${join(groups)}\n`],
    ["empty", ""],
  );
  return out;
}

/** One change to the string that `render` builds for a pattern. */
type Change =
  /** The repetition `at` runs `count` times. */
  | { at: RegexNode; count: number }
  /** The element `at` becomes `text`. */
  | { at: RegexNode; text: string }
  | Record<string, never>;

/** The ranges of one class that the edges probe: all of them up to this count, else this many from each end. */
const PROBED_RANGES = 8;

const isScalar = (cp: number): boolean => cp >= 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff);

/** The scalar value beside `cp`, stepping over the surrogates. */
const below = (cp: number): number => (cp === 0xe000 ? 0xd7ff : cp - 1);
const above = (cp: number): number => (cp === 0xd7ff ? 0xe000 : cp + 1);

const inRanges = (ranges: Array<[number, number]>, cp: number): boolean => ranges.some(([from, to]) => cp >= from && cp <= to);

/** A character the class matches. */
function classMember(node: Extract<RegexNode, { t: "class" }>): string {
  if (!node.negated) return String.fromCodePoint((node.ranges[0] as [number, number])[0]);
  const outside = [..."a0A -~_"].map((char) => char.codePointAt(0) as number);
  for (const [from, to] of node.ranges) outside.push(above(to), below(from));
  const cp = outside.find((candidate) => isScalar(candidate) && !inRanges(node.ranges, candidate));
  return cp === undefined ? "" : String.fromCodePoint(cp);
}

/**
 * A string for the pattern: the branch `branches` selects in each alternation,
 * each class at its first character and each repetition at its minimum, or once
 * where `open` holds it and its minimum is 0, with `change` applied.
 */
function render(alt: RegexAlt, branches: Map<RegexAlt, number>, open: Set<RegexNode>, change: Change): string {
  const node = (own: RegexNode): string => {
    if ("text" in change && change.at === own) return change.text;
    switch (own.t) {
      case "char":
        return String.fromCodePoint(own.cp);
      case "any":
        return "a";
      case "class":
        return classMember(own);
      case "start":
      case "end":
        return "";
      case "group":
        return render(own.alt, branches, open, change);
      case "repeat": {
        const count = "count" in change && change.at === own ? change.count : open.has(own) ? Math.max(own.min, 1) : own.min;
        return node(own.node).repeat(count);
      }
    }
  };
  return (alt[branches.get(alt) ?? 0] as RegexNode[]).map(node).join("");
}

function classProbes(ranges: Array<[number, number]>): number[] {
  const probed = ranges.length <= 2 * PROBED_RANGES ? ranges : [...ranges.slice(0, PROBED_RANGES), ...ranges.slice(-PROBED_RANGES)];
  return probed.flatMap(([from, to]) => [below(from), from, to, above(to)].filter(isScalar));
}

/**
 * Strings at the edges of a pattern: each alternation branch, each repetition one
 * below, at and one above its bounds, each character class at and beside the ends of its
 * ranges, each literal character replaced or left out, and text added around a match.
 * A repetition around the changed element runs once or more, so that the change shows.
 * A class with more than twice PROBED_RANGES ranges is probed at that many from each end.
 */
export function patternCandidates(pattern: string): Candidate[] {
  const root = parsePattern(pattern);
  const texts: string[] = [];
  const walk = (alt: RegexAlt, branches: Map<RegexAlt, number>, open: Set<RegexNode>): void => {
    alt.forEach((sequence, branch) => {
      const chosen = new Map(branches).set(alt, branch);
      texts.push(render(root, chosen, open, {}));
      const visit = (node: RegexNode, around: Set<RegexNode>): void => {
        const changed = (text: string): number => texts.push(render(root, chosen, around, { at: node, text }));
        switch (node.t) {
          case "char":
            changed("");
            if (isScalar(above(node.cp))) changed(String.fromCodePoint(above(node.cp)));
            break;
          case "any":
            for (const text of ["\n", "\r", "\u{1F600}", ""]) changed(text);
            break;
          case "class":
            for (const cp of classProbes(node.ranges)) changed(String.fromCodePoint(cp));
            changed("");
            break;
          case "group":
            walk(node.alt, chosen, around);
            break;
          case "repeat": {
            const counts = [node.min - 1, node.min, node.min + 1];
            if (node.max !== null) counts.push(node.max - 1, node.max, node.max + 1);
            for (const count of counts) {
              if (count >= 0) texts.push(render(root, chosen, around, { at: node, count }));
            }
            visit(node.node, new Set(around).add(node));
            break;
          }
          default:
            break;
        }
      };
      for (const node of sequence) visit(node, open);
    });
  };
  walk(root, new Map(), new Set());
  const match = render(root, new Map(), new Set(), {});
  texts.push(`x${match}`, `${match}x`, `x${match}x`, `${match}\n`, `\n${match}`, "");
  return [...new Set(texts)].map((text, index) => [`pattern-${index + 1}`, text]);
}

/**
 * Strings with surrogates in and out of pairs, each as long as the length limits ask,
 * then strings whose length in code points and in UTF-16 units fall on opposite sides of a limit.
 */
function surrogateCandidates(schema: StringSchema): Candidate[] {
  const out: Candidate[] = [];
  const length = Math.max(schema.minLength ?? 0, 2);
  if (schema.maxLength === undefined || schema.maxLength >= length) {
    const fill = "a".repeat(length - 2);
    out.push(
      ["surrogate-pair", `${fill}a\u{1F600}`],
      ["two-surrogate-pairs", `${fill}\u{1F600}\u{1F600}`],
      ["high-surrogate-at-end", `${fill}a\uD83D`],
      ["high-surrogate-before-letter", `${fill}\uD83Da`],
      ["low-surrogate-at-start", `${fill}\uDE00a`],
      ["low-surrogate-before-high", `${fill}\uDE00\uD83D`],
      ["two-high-surrogates", `${fill}\uD83D\uD83D`],
      ["first-surrogate", `${fill}a\uD800`],
      ["last-surrogate", `${fill}a\uDFFF`],
      ["character-before-surrogates", `${fill}a\uD7FF`],
      ["character-after-surrogates", `${fill}a\uE000`],
    );
  }
  if (schema.maxLength !== undefined && schema.maxLength >= 1) {
    out.push(["max-length-with-surrogate-pair", `${"a".repeat(schema.maxLength - 1)}\u{1F600}`]);
  }
  if (schema.minLength !== undefined && schema.minLength >= 2) {
    out.push(["below-min-length-with-surrogate-pair", `${"a".repeat(schema.minLength - 2)}\u{1F600}`]);
  }
  return out;
}

function numericCandidates(schema: NumericSchema): Candidate[] {
  const out: Candidate[] = [["boolean", true]];
  if (schema.type === "integer") {
    const [low, high] = isInt64(schema) ? [INT64_MIN, INT64_MAX] : [-BigInt(MAX_SAFE), BigInt(MAX_SAFE)];
    out.push(
      // Beside the base value where a double holds the half, else a fixed fraction.
      ["fraction", Number.isInteger(Number(baseValue(schema)) + 0.5) ? 0.5 : Number(baseValue(schema)) + 0.5],
      ["largest-integer", numOf(high)],
      ["above-largest-integer", numOf(high + 1n)],
      ["smallest-integer", numOf(low)],
      ["below-smallest-integer", numOf(low - 1n)],
      ["power-of-ten", 1e300],
    );
    return out;
  }
  out.push(["whole-number", Math.trunc(baseValue(schema) as number) + 1]);
  if (schema.multipleOf !== undefined) {
    // The shortest decimals of these take an exponent, a long fraction or a sign.
    for (const factor of [1e21, 1e-7, 123456789012, 0.5, 3]) {
      const value = schema.multipleOf * factor;
      if (Number.isFinite(value)) out.push([`multiple-times-${factor}`, value], [`multiple-times-minus-${factor}`, -value]);
    }
    const last = Number(`1e-${decOf(schema.multipleOf).s}`);
    out.push(["one-in-the-last-place", last], ["minus-one-in-the-last-place", -last]);
    out.push(["exponent-21", 1e21], ["exponent-minus-7", 1e-7], ["exponent-minus-21", 1e-21]);
  }
  return out;
}

/**
 * Objects with one property whose name is at an edge of a pattern of `patternProperties`. The value of the property is one that the
 * schema of the pattern and the judgement of a property outside the patterns treat differently, so that the verdict tells which of
 * the two judged the name. A name that `properties` declares or that a second pattern matches is left out.
 */
function patternedObjects(schema: ObjectSchema): Candidate[] {
  const patterns = schema.patternProperties ?? [];
  const rest = schema.additionalProperties;
  const outside = (value: Json): boolean => rest === undefined || (rest !== false && findViolation(rest, value) === null);
  return patterns.flatMap((entry, index): Candidate[] => {
    if (!holds(entry.schema, enter(NO_WAY, schema))) return [];
    const differing = choices(entry.schema).find((choice) => choice.valid !== outside(choice.value));
    if (differing === undefined) return [];
    const others = patterns.filter((other) => other !== entry).map((other) => compilePattern(other.pattern));
    return patternCandidates(entry.pattern)
      .map(([, text]) => text as string)
      .filter((name) => name !== "" && name !== "__proto__" && isWellFormed(name))
      .filter((name) => !schema.properties.some((property) => property.name === name) && !others.some((other) => other.test(name)))
      .map((name, at): Candidate => [`pattern-${index + 1}:name-${at + 1}`, withProperty(schema, name, differing.value)]);
  });
}

function candidates(schema: Schema): Candidate[] {
  switch (schema.type) {
    case "any":
      return [];
    case "string": {
      if (schema.enum !== undefined || schema.const !== undefined) return [];
      const lengths = schema.minLength !== undefined || schema.maxLength !== undefined;
      const out: Candidate[] = [];
      if (schema.pattern !== undefined) out.push(...patternCandidates(schema.pattern));
      if (schema.format === "date") out.push(...dateCandidates());
      if (schema.format === "date-time") out.push(...dateTimeCandidates());
      if (schema.format === "uuid") out.push(...uuidCandidates());
      if (lengths || out.length === 0) out.push(...surrogateCandidates(schema));
      return out;
    }
    case "integer":
    case "number":
      return numericCandidates(schema);
    case "boolean":
      return [["number", 1]];
    case "array":
      return [["object", {}]];
    case "object":
      return [["array", []], ...patternedObjects(schema)];
    case "anyOf":
    case "oneOf":
      return [];
  }
}

/** The constraints an edge value of `schema` may violate beside the data type: the ones its candidates probe. */
function probed(schema: Schema): string[] {
  if (schema.type === "string") {
    const kinds = [schema.pattern !== undefined, schema.format !== undefined, schema.minLength !== undefined || schema.maxLength !== undefined].filter(Boolean).length;
    // With several kinds of constraint, a candidate of one kind may break the keyword of another.
    if (kinds > 1) return ["minLength", "maxLength", "pattern", "format"];
    return schema.pattern !== undefined ? ["pattern"] : schema.format !== undefined ? ["format"] : ["minLength"];
  }
  if (schema.type === "number" && schema.multipleOf !== undefined) return ["multipleOf"];
  return [];
}

/**
 * Values at the edges of the checks a validator makes for `schema`, beside the
 * values of `choices`: each is accepted, or violates the data type or a
 * constraint its candidates probe. The pattern table tries each one; the combinations of
 * valid values leave them out.
 */
export function edgeChoices(schema: Schema): Choice[] {
  const seen = new Set(choices(schema).map((choice) => toText(choice.value)));
  const out: Choice[] = [];
  for (const [kind, value] of [...candidates(schema), ["null", null] as Candidate]) {
    const key = toText(value);
    if (seen.has(key)) continue;
    seen.add(key);
    const violation = findViolation(schema, value);
    if (violation === null) out.push({ kind, value, valid: true });
    // A candidate of an object holds one property beside its base value, and the violation is the one of that property.
    else if (violation.keyword === "type" || schema.type === "object" || probed(schema).includes(violation.keyword)) {
      out.push({ kind, value, valid: false, keyword: violation.keyword, ...(violation.at === "" ? {} : { at: violation.at }) });
    }
  }
  return out;
}
