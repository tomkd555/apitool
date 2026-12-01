import { describe, expect, it } from "vitest";
import * as judge from "../../src/core/judge.js";
import { fixtureSpec } from "../helpers.js";

const conformance = fixtureSpec("conformance.cases");
const usersCreate = fixtureSpec("users.create");

describe("judgeInput", () => {
  it.each([
    { name: "no reason for a partial match", input: { body: { partial: "xabcy" } }, expected: [] },
    { name: "pattern for a newline after the anchored text", input: { body: { anchored: "abc\n" } }, expected: ["pattern:anchored"] },
    { name: "no reason for a carriage return as any character", input: { body: { any_char: "\r" } }, expected: [] },
    { name: "no reason for one emoji under maxLength 1", input: { body: { one_char: "\u{1F600}" } }, expected: [] },
    { name: "no reason for one emoji as any character", input: { body: { any_char: "\u{1F600}" } }, expected: [] },
    { name: "no reason for an integer written as 1.0", input: { body: { whole: 1.0 } }, expected: [] },
    { name: "type for 1.5 as an integer", input: { body: { whole: 1.5 } }, expected: ["type:whole"] },
    { name: "type for 9007199254740992 as an integer", input: { body: { whole: 9007199254740992 } }, expected: ["type:whole"] },
    { name: "no reason for 0.3 as a multiple of 0.1", input: { body: { tenth: 0.3 } }, expected: [] },
    { name: "multipleOf for 0.15 as a multiple of 0.1", input: { body: { tenth: 0.15 } }, expected: ["multipleOf:tenth"] },
    { name: "no reason for 29 February 2000", input: { body: { day: "2000-02-29" } }, expected: [] },
    { name: "format for 29 February 2001", input: { body: { day: "2001-02-29" } }, expected: ["format:day"] },
    { name: "format for a date-time without seconds", input: { body: { moment: "2000-01-01T00:00Z" } }, expected: ["format:moment"] },
    { name: "format for a date-time in lower case", input: { body: { moment: "2000-01-01t00:00:00z" } }, expected: ["format:moment"] },
    { name: "format for a date-time without an offset", input: { body: { moment: "2000-01-01T00:00:00" } }, expected: ["format:moment"] },
    { name: "format for a uuid of short groups", input: { body: { id: "1-1-1-1-1" } }, expected: ["format:id"] },
    { name: "format for a uuid without hyphens", input: { body: { id: "0123456789abcdef0123456789abcdef" } }, expected: ["format:id"] },
    { name: "type for an integer as a string", input: { body: { text: 0 } }, expected: ["type:text"] },
    { name: "type for an integer as a boolean", input: { body: { flag: 1 } }, expected: ["type:flag"] },
    { name: "type for a string as a boolean", input: { body: { flag: "true" } }, expected: ["type:flag"] },
    { name: "enum for a member in another case", input: { body: { plan: "FREE" } }, expected: ["enum:plan"] },
    { name: "no reason for a date-time with a fraction and an offset", input: { body: { moment: "2000-01-01T23:59:59.123456789+23:59" } }, expected: [] },
    { name: "format for hour 24", input: { body: { moment: "2000-01-01T24:00:00Z" } }, expected: ["format:moment"] },
    { name: "format for second 60", input: { body: { moment: "2000-01-01T00:00:60Z" } }, expected: ["format:moment"] },
    { name: "format for offset hour 24", input: { body: { moment: "2000-01-01T00:00:00+24:00" } }, expected: ["format:moment"] },
    { name: "format for a fraction of 10 digits", input: { body: { moment: "2000-01-01T00:00:00.1234567890Z" } }, expected: ["format:moment"] },
    { name: "no reason for 29 February of year 0000", input: { body: { day: "0000-02-29" } }, expected: [] },
    { name: "format for 29 February 1900", input: { body: { day: "1900-02-29" } }, expected: ["format:day"] },
    { name: "format for month 13", input: { body: { day: "2000-13-01" } }, expected: ["format:day"] },
    { name: "format for 31 April", input: { body: { day: "2000-04-31" } }, expected: ["format:day"] },
    { name: "no reason for a uuid in upper case", input: { body: { id: "ABCDEF01-2345-6789-ABCD-EF0123456789" } }, expected: [] },
  ])("returns $name", ({ input, expected }) => {
    expect(judge.judgeInput(conformance, input)).toEqual(expected);
  });

  it.each([
    { name: "required for a missing required item", input: { body: { plan: "free" } }, expected: ["required:age"] },
    { name: "the rule for a forbidden item", input: { body: { age: 18, plan: "free", coupon: "a" } }, expected: ["rule:coupon-not-for-free"] },
    { name: "no reason when the rule does not hold", input: { body: { age: 18, plan: "pro", coupon: "a" } }, expected: [] },
  ])("returns $name", ({ input, expected }) => {
    expect(judge.judgeInput(usersCreate, input)).toEqual(expected);
  });
});
