import { describe, expect, it } from "vitest";
import { parseSpec } from "../../src/core/load.js";
import type { Json } from "../../src/core/schema.js";
import { handlerFiles, modelEntries } from "../../src/emit/python-handler.js";

const SPEC = parseSpec(`endpoint: sample.models
method: POST
path: /models
input:
  body:
    plan: { required: true, schema: { type: string, enum: [free, pro] } }
    coupon: { required: false, schema: { type: string } }
rules:
  - id: no-coupon
    when: { plan: free }
    forbid: [coupon]
    response: { status: 409, schema: { type: object, required: [reason], properties: { reason: { type: string, minLength: 1 } } } }
output:
  accepted: { status: 200, schema: { type: object, required: [id], properties: { id: { type: string, minLength: 1 } } } }
  rejected: { status: 400, schema: { type: object } }
`);

const requestsWith = (responses: { [target: string]: Json }): string => JSON.stringify({ responses, cases: [] });

const ACCEPTED: [string, string] = ["accepted", "Accepted"];
const REJECTED: [string, string] = ["rejected", "Rejected"];
const RULE: [string, string] = ["rule:no-coupon", 'RULE_RESPONSES["no-coupon"]'];

describe("modelEntries", () => {
  it.each<{ name: string; responses: { [target: string]: Json }; expected: Array<[string, string]> }>([
    { name: "every response whose sample the schema accepts", responses: { accepted: { id: "a" }, rejected: {}, "rule:no-coupon": { reason: "a" } }, expected: [ACCEPTED, REJECTED, RULE] },
    { name: "no accepted response with a sample that misses a required property", responses: { accepted: {}, rejected: {}, "rule:no-coupon": { reason: "a" } }, expected: [REJECTED, RULE] },
    { name: "no accepted response with a sample that breaks a constraint", responses: { accepted: { id: "" }, rejected: {}, "rule:no-coupon": { reason: "a" } }, expected: [REJECTED, RULE] },
    { name: "no rule response with a sample that misses a required property", responses: { accepted: { id: "a" }, rejected: {}, "rule:no-coupon": {} }, expected: [ACCEPTED, REJECTED] },
    { name: "no response when no sample is valid", responses: { accepted: {}, rejected: 1, "rule:no-coupon": {} }, expected: [] },
  ])("returns $name", ({ responses, expected }) => {
    expect(modelEntries(SPEC, requestsWith(responses))).toEqual(expected);
  });
});

const UNION_SPEC = parseSpec(`endpoint: sample.union
method: GET
path: /union
input:
  query:
    aaa: { required: false, schema: { anyOf: [{ type: string }, { type: integer }] } }
    is_string: { required: false, schema: { type: string } }
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 400, schema: { type: object } }
`);

describe("handlerFiles", () => {
  it.each<{ name: string; platform: "aws-lambda" | "azure-functions" }>([
    { name: "aws-lambda", platform: "aws-lambda" },
    { name: "azure-functions", platform: "azure-functions" },
  ])("keeps an item named is_string in the item table of a module with a union item for $name", ({ platform }) => {
    const [module] = handlerFiles(UNION_SPEC, platform);
    expect(module?.content).toContain('("is_string", "text")');
  });
});
