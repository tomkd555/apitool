import { describe, expect, it } from "vitest";
import { ApitoolError } from "../../src/core/errors.js";
import { parseSpec } from "../../src/core/load.js";
import * as matrix from "../../src/core/matrix.js";
import { fixtureSpec } from "../helpers.js";

const usersCreate = fixtureSpec("users.create");

function conflictingSpec() {
  return parseSpec(`
endpoint: conflict.sample
method: POST
path: /conflict
input:
  body:
    plan:
      required: true
      schema: { type: string, enum: [free] }
    coupon:
      required: false
      schema: { type: string, minLength: 1 }
rules:
  - id: coupon-required
    when: { plan: free }
    require: [coupon]
  - id: coupon-forbidden
    when: { plan: free }
    forbid: [coupon]
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);
}

function conflictAmongManyItems() {
  const names = Array.from({ length: 10 }, (_, index) => `i${index + 1}`);
  const items = names.map((name) => `    ${name}:\n      required: false\n      schema: { type: string, minLength: 1, maxLength: 9 }`).join("\n");
  const rules = names.map((name) => `  - id: h-${name}\n    when: { flag: false }\n    require: [${name}]`).join("\n");
  return parseSpec(`
endpoint: conflict.many
method: POST
path: /conflict
input:
  body:
    flag:
      required: true
      schema: { type: boolean }
    plan:
      required: true
      schema: { type: string, enum: [free, pro] }
${items}
    last:
      required: false
      schema: { type: string }
rules:
${rules}
  - id: c1
    when: { plan: free }
    require: [last]
  - id: c2
    when: { plan: free }
    forbid: [last]
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);
}

function forbidBeforeRequire() {
  return parseSpec(`
endpoint: order.sample
method: POST
path: /order
input:
  body:
    plan:
      required: true
      schema: { type: string, enum: [free, pro] }
    a:
      required: false
      schema: { type: string }
    z:
      required: false
      schema: { type: string }
rules:
  - id: r
    when: { plan: free }
    require: [z]
    forbid: [a]
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);
}

describe("buildMatrix", () => {
  it.each([
    { name: "the row count of the users.create fixture", spec: usersCreate, expected: 37 },
  ])("returns $name", ({ spec, expected }) => {
    expect(matrix.buildMatrix(spec)).toHaveLength(expected);
  });

  it.each([
    {
      name: "P1 base",
      no: 1,
      expected: { no: 1, row: "base", input: { body: { age: 18, plan: "free" } }, expected: "accept", status: 201 },
    },
    {
      name: "P2 missing age",
      no: 2,
      expected: { no: 2, row: "missing:age", input: { body: { plan: "free" } }, expected: "reject", reason: "required:age", status: 422 },
    },
    {
      name: "P4 optional coupon with plan adjusted",
      no: 4,
      expected: { no: 4, row: "optional:coupon", input: { body: { age: 18, plan: "pro", coupon: "a" } }, expected: "accept", status: 201 },
    },
    {
      name: "P6 age below the minimum",
      no: 6,
      expected: { no: 6, row: "value:age:min-1", input: { body: { age: 17, plan: "free" } }, expected: "reject", reason: "minimum:age", status: 422 },
    },
    {
      name: "P7 age at the minimum",
      no: 7,
      expected: { no: 7, row: "value:age:min", input: { body: { age: 18, plan: "free" } }, expected: "accept", status: 201 },
    },
    {
      name: "P11 age above the maximum",
      no: 11,
      expected: { no: 11, row: "value:age:max+1", input: { body: { age: 121, plan: "free" } }, expected: "reject", reason: "maximum:age", status: 422 },
    },
    {
      name: "P15 plan team with company added",
      no: 15,
      expected: { no: 15, row: "value:plan:member-3", input: { body: { age: 18, plan: "team", company: "a" } }, expected: "accept", status: 201 },
    },
    {
      name: "P16 plan outside the enum",
      no: 16,
      expected: { no: 16, row: "value:plan:not-member", input: { body: { age: 18, plan: "__invalid__" } }, expected: "reject", reason: "enum:plan", status: 422 },
    },
    {
      name: "P33 coupon given for plan free",
      no: 33,
      expected: {
        no: 33,
        row: "rule:coupon-not-for-free:violated:coupon",
        input: { body: { age: 18, plan: "free", coupon: "a" } },
        expected: "reject",
        reason: "rule:coupon-not-for-free",
        status: 422,
      },
    },
    {
      name: "P34 coupon rule with plan pro",
      no: 34,
      expected: { no: 34, row: "rule:coupon-not-for-free:not-applied", input: { body: { age: 18, plan: "pro", coupon: "a" } }, expected: "accept", status: 201 },
    },
    {
      name: "P35 company rule satisfied",
      no: 35,
      expected: { no: 35, row: "rule:company-for-team:satisfied", input: { body: { age: 18, plan: "team", company: "a" } }, expected: "accept", status: 201 },
    },
    {
      name: "P36 company missing for plan team",
      no: 36,
      expected: { no: 36, row: "rule:company-for-team:violated:company", input: { body: { age: 18, plan: "team" } }, expected: "reject", reason: "rule:company-for-team", status: 422 },
    },
  ])("returns $name", ({ no, expected }) => {
    expect(matrix.buildMatrix(usersCreate)[no - 1]).toEqual(expected);
  });

  it.each([
    { name: "the violated rows of one rule in the order of the items", spec: forbidBeforeRequire(), expected: ["rule:r:violated:a", "rule:r:violated:z"] },
  ])("returns $name", ({ spec, expected }) => {
    expect(
      matrix
        .buildMatrix(spec)
        .map((row) => row.row)
        .filter((row) => row.includes(":violated:")),
    ).toEqual(expected);
  });

  it.each([
    { name: "rule_conflict for two rules that require and forbid one item", spec: conflictingSpec(), error: ApitoolError },
    { name: "rule_conflict for a conflict among many linked items", spec: conflictAmongManyItems(), error: ApitoolError },
  ])("raises $name", ({ spec, error }) => {
    expect(() => matrix.buildMatrix(spec)).toThrow(error);
  });
});
