import { describe, expect, it } from "vitest";
import { parseSpec } from "../../src/core/load.js";
import * as testplan from "../../src/core/testplan.js";

describe("testPlan of a definition that refers to itself", () => {
  const spec = () =>
    parseSpec(`endpoint: sample.check\nmethod: POST\npath: /sample\ndefinitions:
  Folder:
    type: object
    required: [name]
    properties:
      name: { type: string }
      children: { type: array, items: { $ref: "#/definitions/Folder" } }
      parent: { $ref: "#/definitions/Folder" }
input:
  body:
    folder:
      required: false
      schema: { $ref: "#/definitions/Folder" }
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);
  const name = { name: "name", gen: { g: "string", minLength: 0 }, required: true };
  const second = { g: "object", fields: [name, { name: "children", gen: { g: "const", value: [] }, required: false }] };

  it("returns a generator that leaves out the third folder on a way", () => {
    expect(testplan.testPlan(spec()).items[0]?.gen).toEqual({
      g: "object",
      fields: [name, { name: "children", gen: { g: "array", item: second, minLength: 0 }, required: false }, { name: "parent", gen: second, required: false }],
    });
  });

  it("returns the violation of a property of the second folder inside the first", () => {
    expect(testplan.testPlan(spec()).violations.find((violation) => violation.node === "folder.parent.name" && violation.keyword === "type")?.gen).toEqual({
      g: "object",
      fields: [
        name,
        { name: "children", gen: { g: "array", item: second, minLength: 0 }, required: false },
        { name: "parent", gen: { g: "object", fields: [{ name: "name", gen: { g: "const", value: 0 }, required: true }, { name: "children", gen: { g: "const", value: [] }, required: false }] }, required: true },
      ],
    });
  });
});
