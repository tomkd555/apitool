import { describe, expect, it } from "vitest";
import * as depth from "../../src/core/depth.js";
import type { Json, Schema } from "../../src/core/schema.js";

describe("levelsOf", () => {
  it.each<{ name: string; value: Json; expected: number }>([
    { name: "0 for a scalar", value: "a", expected: 0 },
    { name: "0 for null", value: null, expected: 0 },
    { name: "1 for an empty array", value: [], expected: 1 },
    { name: "1 for an object of scalars", value: { a: 1, b: null }, expected: 1 },
    { name: "the levels of the deepest part", value: { a: [], b: [[1], [[]]] }, expected: 4 },
  ])("returns $name", ({ value, expected }) => {
    expect(depth.levelsOf(value)).toBe(expected);
  });
});

describe("refersToItself", () => {
  const text: Schema = { type: "string" };
  const folder: Extract<Schema, { type: "object" }> = { type: "object", definition: "Folder", required: [], properties: [] };
  folder.properties.push({ name: "children", schema: { type: "array", items: folder } });
  const tree: Extract<Schema, { type: "object" }> = { type: "object", definition: "Tree", required: [], properties: [] };
  tree.additionalProperties = tree;
  const shared: Schema = { type: "object", required: [], properties: [{ name: "a", schema: text }, { name: "b", schema: text }] };

  it.each<{ name: string; schema: Schema; expected: boolean }>([
    { name: "true for a definition under its own elements", schema: folder, expected: true },
    { name: "true for a definition under its other properties", schema: tree, expected: true },
    { name: "true for a schema that holds such a definition", schema: { type: "array", items: folder }, expected: true },
    { name: "false for a schema that holds one schema at 2 places", schema: shared, expected: false },
    { name: "false for a scalar", schema: text, expected: false },
  ])("returns $name", ({ schema, expected }) => {
    expect(depth.refersToItself(schema)).toBe(expected);
  });
});
