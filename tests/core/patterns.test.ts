import { describe, expect, it } from "vitest";
import { buildMatrix } from "../../src/core/matrix.js";
import * as patterns from "../../src/core/patterns.js";
import { fixtureSpec } from "../helpers.js";

const usersCreate = fixtureSpec("users.create");
const rows = buildMatrix(usersCreate);
const built = await patterns.buildPatterns(usersCreate, rows);

describe("necessaryTuples", () => {
  it.each([
    { name: "102 of 107 tuples for the users.create fixture", spec: usersCreate, expected: { all: 107, necessary: 102 } },
  ])("returns $name", ({ spec, expected }) => {
    const result = patterns.necessaryTuples(spec);

    expect({ all: result.all, necessary: result.necessary.length }).toEqual(expected);
  });
});

describe("buildPatterns", () => {
  it.each([
    {
      name: "the pattern of row P33",
      index: 32,
      expected: {
        id: "users.create/P33",
        row: "rule:coupon-not-for-free:violated:coupon",
        input: { body: { age: 18, plan: "free", coupon: "a" } },
        expected: "reject",
        reason: "rule:coupon-not-for-free",
        response: { status: 422 },
      },
    },
  ])("returns $name", async ({ index, expected }) => {
    expect((await patterns.buildPatterns(usersCreate, rows))[index]).toEqual(expected);
  });

  it.each([
    { name: "a combination pattern right after the 37 row patterns", index: 37, expected: { id: "users.create/C1", row: "combination", expected: "accept" } },
  ])("returns $name", async ({ index, expected }) => {
    expect((await patterns.buildPatterns(usersCreate, rows))[index]).toMatchObject(expected);
  });

  it.each([
    {
      name: "the last edge pattern at the end",
      expected: { id: "users.create/E40", row: "location:body:null", input: { body: null }, expected: "reject", reason: "type:body", response: { status: 422 } },
    },
  ])("returns $name", async ({ expected }) => {
    expect((await patterns.buildPatterns(usersCreate, rows)).at(-1)).toEqual(expected);
  });

  it.each([
    { name: "the first edge pattern right after the combination patterns", expected: { id: "users.create/E1", row: "edge:age:boolean", expected: "reject" } },
  ])("returns $name", async ({ expected }) => {
    const all = await patterns.buildPatterns(usersCreate, rows);

    expect(all[all.findLastIndex((pattern) => pattern.row === "combination") + 1]).toMatchObject(expected);
  });
});

describe("checkCoverage", () => {
  it.each([
    { name: "ok for the built patterns", given: built, expected: { ok: true, missing: [] } },
    {
      name: "the missing row when one row pattern is removed",
      given: built.filter((pattern) => pattern.id !== "users.create/P2"),
      expected: { ok: false, missing: [{ type: "row", row: "missing:age" }] },
    },
    {
      name: "an accepted pattern whose input breaks a rule",
      given: [...built, { id: "users.create/C999", row: "combination", input: { body: { age: 18, plan: "free", coupon: "a" } }, expected: "accept" as const, response: { status: 201 } }],
      expected: { ok: false, missing: [{ type: "accept", id: "users.create/C999", reasons: ["rule:coupon-not-for-free"] }] },
    },
  ])("returns $name", ({ given, expected }) => {
    expect(patterns.checkCoverage(usersCreate, rows, given)).toEqual(expected);
  });

  it.each([
    { name: "missing combinations when only row patterns are given", given: built.filter((pattern) => pattern.row !== "combination"), expected: false },
  ])("returns $name", ({ given, expected }) => {
    expect(patterns.checkCoverage(usersCreate, rows, given).ok).toBe(expected);
  });
});

describe("checkCoverage for the item $root", () => {
  it("returns ok for the patterns built from the rows of the spec", async () => {
    const spec = fixtureSpec("root.body");
    const matrixRows = buildMatrix(spec);

    expect(patterns.checkCoverage(spec, matrixRows, await patterns.buildPatterns(spec, matrixRows))).toEqual({ ok: true, missing: [] });
  });
});

describe("checkCoverage for rules with present in when", () => {
  it("returns ok for the patterns built from the rows of the spec", async () => {
    const spec = fixtureSpec("request.cookies");
    const matrixRows = buildMatrix(spec);

    expect(patterns.checkCoverage(spec, matrixRows, await patterns.buildPatterns(spec, matrixRows))).toEqual({ ok: true, missing: [] });
  });
});
