import { describe, expect, it } from "vitest";
import * as regex from "../../src/core/regex.js";

describe("translatePattern", () => {
  it.each([
    { name: "a dot as a class without newline for JavaScript", pattern: "^a.c$", target: "js" as const, expected: "^a[^\\n]c$" },
    { name: "a dot as a class without newline for Python", pattern: "^a.c$", target: "rust" as const, expected: "^a[^\\n]c$" },
    { name: "the end as \\z for Java", pattern: "^a.c$", target: "java" as const, expected: "^a[^\\n]c\\z" },
    { name: "groups, alternation and repetition unchanged", pattern: "(ab|c)*d+e?f{2}g{2,}h{2,3}", target: "js" as const, expected: "(ab|c)*d+e?f{2}g{2,}h{2,3}" },
    { name: "escapes and classes unchanged", pattern: "\\.\\$[a-z0-9\\-][^abc]", target: "java" as const, expected: "\\.\\$[a-z0-9\\-][^abc]" },
  ])("returns $name", ({ pattern, target, expected }) => {
    expect(regex.translatePattern(pattern, target)).toBe(expected);
  });
});

describe("parsePattern", () => {
  it.each([
    { name: "a digit class escape", source: "\\d+", error: regex.PatternSyntaxError },
    { name: "a lookahead", source: "(?=a)b", error: regex.PatternSyntaxError },
    { name: "a lazy repetition", source: "a+?", error: regex.PatternSyntaxError },
    { name: "a backreference", source: "(a)\\1", error: regex.PatternSyntaxError },
    { name: "an unescaped closing brace", source: "a}", error: regex.PatternSyntaxError },
    { name: "an unescaped hyphen at the end of a class", source: "[a-]", error: regex.PatternSyntaxError },
    { name: "an unclosed group", source: "(ab", error: regex.PatternSyntaxError },
  ])("raises $name", ({ source, error }) => {
    expect(() => regex.parsePattern(source)).toThrow(error);
  });
});

describe("compilePattern", () => {
  it.each([
    { name: "a partial match", pattern: "abc", text: "xabcy", expected: true },
    { name: "no end before a trailing newline", pattern: "^abc$", text: "abc\n", expected: false },
    { name: "a carriage return for a dot", pattern: "^.$", text: "\r", expected: true },
    { name: "one emoji for a dot", pattern: "^.$", text: "\u{1F600}", expected: true },
    { name: "no newline for a dot", pattern: "^.$", text: "\n", expected: false },
    { name: "a newline for a negated class", pattern: "^[^abc]$", text: "\n", expected: true },
    { name: "no match in another case", pattern: "^[A-Z]{3}$", text: "abc", expected: false },
    { name: "a match for a repetition of 1000 characters", pattern: "^.{1000}$", text: "a".repeat(1000), expected: true },
  ])("returns $name", ({ pattern, text, expected }) => {
    expect(regex.compilePattern(pattern).test(text)).toBe(expected);
  });
});
