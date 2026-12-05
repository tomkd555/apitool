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

describe("testPlan of a map and an array that hold their own definitions", () => {
  const spec = (definition: string) =>
    parseSpec(`endpoint: sample.check
method: POST
path: /sample
definitions:
  Tree: ${definition}
input:
  body:
    tree:
      required: false
      schema: { $ref: "#/definitions/Tree" }
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);
  const violation = (definition: string, node: string, keyword: string) => testplan.testPlan(spec(definition)).violations.find((entry) => entry.node === node && entry.keyword === keyword)?.gen;

  it("returns the violation of the type of the second tree under an undeclared key", () => {
    expect(violation('{ type: object, additionalProperties: { $ref: "#/definitions/Tree" } }', "tree.additional", "type")).toEqual({
      g: "object",
      fields: [{ name: "additional", gen: { g: "const", value: "x" }, required: true }],
    });
  });

  it("returns the violation of maxItems with elements of the second tree", () => {
    expect(violation('{ type: array, maxItems: 1, items: { $ref: "#/definitions/Tree" } }', "tree", "maxItems")).toEqual({
      g: "array",
      item: { g: "const", value: [] },
      minLength: 2,
      maxLength: 4,
    });
  });
});

describe("testPlan of a definition that holds itself under a required nullable property", () => {
  const spec = parseSpec(`endpoint: sample.check
method: POST
path: /sample
definitions:
  Node: { type: object, required: [next], properties: { next: { $ref: "#/definitions/Node", nullable: true } } }
input:
  body:
    node: { required: false, schema: { $ref: "#/definitions/Node" } }
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);
  const ending = { g: "object", fields: [{ name: "next", gen: { g: "const", value: null }, required: true }] };

  it("returns a generator that gives null where a third node would stand", () => {
    expect(testplan.testPlan(spec).items[0]?.gen).toEqual({ g: "object", fields: [{ name: "next", gen: ending, required: true }] });
  });
});
