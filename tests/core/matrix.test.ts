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

describe("edgeRows", () => {
  it.each([
    { name: "the 40 edges of the users.create fixture", spec: usersCreate, expected: 40 },
  ])("returns $name", ({ spec, expected }) => {
    expect(matrix.edgeRows(spec)).toHaveLength(expected);
  });

  it.each([
    {
      name: "a fraction for the integer age",
      row: "edge:age:fraction",
      expected: { row: "edge:age:fraction", input: { body: { age: 18.5, plan: "free" } }, expected: "reject", reason: "type:age", status: 422 },
    },
    {
      name: "null for the enumeration plan",
      row: "edge:plan:null",
      expected: { row: "edge:plan:null", input: { body: { age: 18, plan: null } }, expected: "reject", reason: "type:plan", status: 422 },
    },
    {
      name: "a surrogate pair in coupon with plan adjusted",
      row: "edge:coupon:surrogate-pair",
      expected: { row: "edge:coupon:surrogate-pair", input: { body: { age: 18, plan: "pro", coupon: "a\u{1F600}" } }, expected: "accept", status: 201 },
    },
    {
      name: "a lone surrogate in coupon",
      row: "edge:coupon:high-surrogate-at-end",
      expected: { row: "edge:coupon:high-surrogate-at-end", input: { body: { age: 18, plan: "pro", coupon: "a\uD83D" } }, expected: "reject", reason: "type:coupon", status: 422 },
    },
    {
      name: "a string in place of the input",
      row: "input:string",
      expected: { row: "input:string", input: "x", expected: "reject", reason: "type:input", status: 422 },
    },
    {
      name: "an input without the location body",
      row: "location:body:missing",
      expected: { row: "location:body:missing", input: {}, expected: "reject", reason: "type:body", status: 422 },
    },
    {
      name: "an array in place of the location body",
      row: "location:body:array",
      expected: { row: "location:body:array", input: { body: [] }, expected: "reject", reason: "type:body", status: 422 },
    },
  ])("returns $name", ({ row, expected }) => {
    expect(matrix.edgeRows(usersCreate).find((edge) => edge.row === row)).toEqual(expected);
  });
});

function outputSpec(accepted: string) {
  return parseSpec(`
endpoint: output.sample
method: GET
path: /sample
input:
  query:
    flag:
      required: false
      schema: { type: boolean }
output:
  accepted: { status: 200, schema: ${accepted} }
  rejected: { status: 422, schema: { type: object } }
`);
}

describe("outputRows", () => {
  it.each([
    {
      name: "the base value of the accepted response first",
      target: "accepted",
      row: "base",
      expected: { id: "users.create/O1", target: "accepted", row: "base", value: { id: "00000000-0000-4000-8000-000000000000" }, expected: "accept" },
    },
    {
      name: "the accepted response without its required id",
      target: "accepted",
      row: "missing:accepted.id",
      expected: { target: "accepted", row: "missing:accepted.id", value: {}, expected: "reject", reason: "required:accepted.id" },
    },
    {
      name: "the accepted response with a UUID one digit short",
      target: "accepted",
      row: "edge:accepted.id:group-1-short",
      expected: { target: "accepted", row: "edge:accepted.id:group-1-short", value: { id: "1234567-89ab-cdef-ABCD-EF0123456789" }, expected: "reject", reason: "format:accepted.id" },
    },
    {
      name: "a string in place of the accepted response",
      target: "accepted",
      row: "value:accepted:wrong-type",
      expected: { target: "accepted", row: "value:accepted:wrong-type", value: "x", expected: "reject", reason: "type:accepted" },
    },
    {
      name: "the base value of the rejected response",
      target: "rejected",
      row: "base",
      expected: { target: "rejected", row: "base", value: { errors: ["a"] }, expected: "accept" },
    },
    {
      name: "a number as an element of errors",
      target: "rejected",
      row: "value:rejected.errors[]:wrong-type",
      expected: { target: "rejected", row: "value:rejected.errors[]:wrong-type", value: { errors: [0] }, expected: "reject", reason: "type:rejected.errors[]" },
    },
    {
      name: "a surrogate pair in an element of errors",
      target: "rejected",
      row: "edge:rejected.errors[]:surrogate-pair",
      expected: { target: "rejected", row: "edge:rejected.errors[]:surrogate-pair", value: { errors: ["a\u{1F600}"] }, expected: "accept" },
    },
  ])("returns $name", ({ target, row, expected }) => {
    expect(matrix.outputRows(usersCreate).find((output) => output.target === target && output.row === row)).toMatchObject(expected);
  });

  it.each([
    {
      name: "a matching string as the base value of a pattern without examples",
      spec: outputSpec('{ type: string, pattern: "^[A-Z]{2}$" }'),
      expected: { id: "output.sample/O1", target: "accepted", row: "base", value: "AA", expected: "accept" },
    },
  ])("returns $name", ({ spec, expected }) => {
    expect(matrix.outputRows(spec)[0]).toEqual(expected);
  });

  it.each([
    {
      name: "no row for a number that no value meets",
      spec: outputSpec("{ type: number, exclusiveMinimum: 0, exclusiveMaximum: 0.1, multipleOf: 0.1 }"),
      expected: [],
    },
    {
      name: "the rows of an object alone when no value meets its optional integer",
      spec: outputSpec("{ type: object, properties: { i: { type: integer, exclusiveMinimum: 0, exclusiveMaximum: 2, multipleOf: 2 } } }"),
      expected: [
        ["base", {}, "accept"],
        ["value:accepted:wrong-type", "x", "reject"],
        ["edge:accepted:array", [], "reject"],
        ["edge:accepted:null", null, "reject"],
      ],
    },
    {
      name: "an empty array as the base value of an array of at most 0 items",
      spec: outputSpec("{ type: array, maxItems: 0, items: { type: string } }"),
      expected: [
        ["base", [], "accept"],
        ["value:accepted:max+1", ["a"], "reject"],
        ["value:accepted:wrong-type", "x", "reject"],
        ["edge:accepted:object", {}, "reject"],
        ["edge:accepted:null", null, "reject"],
      ],
    },
    {
      name: "no row for a string longer than a string can be",
      spec: outputSpec("{ type: string, minLength: 9007199254740991 }"),
      expected: [],
    },
  ])("returns $name", ({ spec, expected }) => {
    const rows = matrix.outputRows(spec).filter((output) => output.target === "accepted");

    expect(rows.map((output) => [output.row, output.value, output.expected])).toEqual(expected);
  });

  it.each([
    {
      name: "an empty array for an optional array whose items no value meets",
      spec: outputSpec("{ type: object, properties: { p: { type: array, maxItems: 2, items: { type: integer, exclusiveMinimum: 0, exclusiveMaximum: 1 } } } }"),
      row: "optional:accepted.p",
      expected: { row: "optional:accepted.p", value: { p: [] }, expected: "accept" },
    },
  ])("returns $name", ({ spec, row, expected }) => {
    expect(matrix.outputRows(spec).find((output) => output.row === row)).toMatchObject(expected);
  });
});

describe("outputRows of the other responses", () => {
  const spec = parseSpec(`endpoint: sample.others
method: GET
path: /others
output:
  accepted: { status: 200, schema: { type: boolean } }
  rejected: { status: 400, schema: { type: boolean } }
  not_found: { status: 404, schema: { type: object, required: [code], properties: { code: { type: string, enum: [abc] } } } }
`);
  const rows = () => matrix.outputRows(spec).filter((output) => output.target === "not_found");

  it.each([
    { name: "the base value of another response", row: "base", expected: { value: { code: "abc" }, expected: "accept" } },
    { name: "the value without a required property of another response", row: "missing:not_found.code", expected: { value: {}, expected: "reject", reason: "required:not_found.code" } },
  ])("returns $name", ({ row, expected }) => {
    expect(rows().find((output) => output.row === row)).toMatchObject(expected);
  });
});

describe("buildMatrix with property names that hold separators", () => {
  const rows = () => matrix.buildMatrix(fixtureSpec("property.names"));

  it.each([
    { name: "a missing required property with a dot", row: 'missing:value["@odata.type"]', expected: { expected: "reject", reason: 'required:value["@odata.type"]' } },
    { name: "an optional property with a dot", row: 'optional:value["a.b"]', expected: { expected: "accept" } },
    { name: "an optional property without a separator", row: "optional:value.a_b", expected: { expected: "accept" } },
    { name: "an element of an array under a name in brackets", row: 'value:value["x[0]"][]:wrong-type', expected: { expected: "reject", reason: 'type:value["x[0]"][]' } },
    { name: "a property inside a name in brackets", row: 'missing:value["p:q"]["r.s"]', expected: { expected: "reject", reason: 'required:value["p:q"]["r.s"]' } },
  ])("returns the row of $name", ({ row, expected }) => {
    expect(rows().find((entry) => entry.row === row)).toMatchObject(expected);
  });
});

describe("itemNode of a definition that refers to itself", () => {
  const recursive = (definition: string) =>
    parseSpec(`endpoint: sample.check\nmethod: POST\npath: /sample\ndefinitions:\n  Folder: ${definition}\ninput:\n  body:\n    folder:\n      required: false\n      schema: { $ref: "#/definitions/Folder" }
output:\n  accepted: { status: 200, schema: { type: object } }\n  rejected: { status: 422, schema: { type: object } }\n`);
  const names = (node: matrix.ItemNode): string[] => [node.name, ...node.children.flatMap(names)];
  const SELF = '{ $ref: "#/definitions/Folder" }';

  it.each([
    {
      name: "an array of the definition",
      definition: `{ type: object, required: [name], properties: { name: { type: string }, children: { type: array, items: ${SELF} } } }`,
      expected: ["folder", "folder.name", "folder.children", "folder.children[]", "folder.children[].name", "folder.children[].children"],
    },
    {
      name: "an optional property of the definition",
      definition: `{ type: object, properties: { parent: ${SELF} } }`,
      expected: ["folder", "folder.parent"],
    },
  ])("returns the nodes down to the second time the way holds the definition: $name", ({ definition, expected }) => {
    expect(names(matrix.itemNode(recursive(definition).items[0] as never))).toEqual(expected);
  });

  it("returns the row of a property of the second folder", () => {
    const spec = recursive(`{ type: object, required: [name], properties: { name: { type: string }, children: { type: array, items: ${SELF} } } }`);

    expect(matrix.buildMatrix(spec).find((entry) => entry.row === "missing:folder.children[].name")).toMatchObject({ expected: "reject", reason: "required:folder.children[].name" });
  });
});

describe("buildMatrix for an item with a definition that refers to itself", () => {
  const spec = parseSpec(`endpoint: sample.check
method: POST
path: /sample
definitions:
  Folder: { type: object, properties: { parent: { $ref: "#/definitions/Folder" } } }
input:
  body:
    folder: { required: false, schema: { $ref: "#/definitions/Folder" } }
    plain: { required: false, schema: { type: object, properties: { parent: { type: object } } } }
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);
  const folder = (levels: number): object => (levels === 1 ? {} : { parent: folder(levels - 1) });
  const row = (name: string) => matrix.buildMatrix(spec).find((entry) => entry.row === name);

  it("returns an accepted row with a value of 100 levels", () => {
    expect(row("value:folder:levels-100")).toMatchObject({ input: { body: { folder: folder(100) } }, expected: "accept", status: 200 });
  });

  it("returns a rejected row with a value of 101 levels", () => {
    expect(row("value:folder:levels-101")).toMatchObject({ input: { body: { folder: folder(101) } }, expected: "reject", reason: "depth:folder", status: 422 });
  });

  it("returns no row of levels for an item without such a definition", () => {
    expect(matrix.buildMatrix(spec).filter((entry) => entry.row.startsWith("value:plain:levels-"))).toEqual([]);
  });
});

describe("itemNode of a definition that holds itself under a required nullable property", () => {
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
  const names = (node: matrix.ItemNode): string[] => [node.name, ...node.children.flatMap(names)];

  it("returns the nodes down to the property of the second node, which takes null", () => {
    expect(names(matrix.itemNode(spec.items[0] as never))).toEqual(["node", "node.next", "node.next.next"]);
  });

  it("returns a base row whose value ends in null", () => {
    expect(matrix.buildMatrix(spec).find((entry) => entry.row === "optional:node")).toMatchObject({ input: { body: { node: { next: null } } }, expected: "accept" });
  });
});

describe("itemNode of a union", () => {
  const spec = parseSpec(`endpoint: sample.check
method: POST
path: /sample
definitions:
  Card: { type: object, required: [kind, number], properties: { kind: { type: string }, number: { type: string, minLength: 3 } } }
  Bank: { type: object, required: [kind], properties: { kind: { type: string }, branch: { type: integer } } }
input:
  body:
    any: { required: false, schema: { anyOf: [{ type: object, required: [a], properties: { a: { type: string } } }, { type: integer }] } }
    source:
      required: false
      schema:
        oneOf: [{ $ref: "#/definitions/Card" }, { $ref: "#/definitions/Bank" }]
        discriminator: { propertyName: kind, mapping: { card: "#/definitions/Card", bank: "#/definitions/Bank" } }
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);
  const names = (node: matrix.ItemNode): string[] => [node.name, ...node.children.flatMap(names)];
  const row = (name: string) => matrix.buildMatrix(spec).find((entry) => entry.row === name);

  it("returns no node inside a member of anyOf", () => {
    expect(names(matrix.itemNode(spec.items[0] as never))).toEqual(["any"]);
  });

  it("returns the nodes of each member under a discriminator, without the property that selects", () => {
    expect(names(matrix.itemNode(spec.items[1] as never))).toEqual(["source", "source.number", "source.branch"]);
  });

  it.each([
    { name: "a missing property of the first member", row: "missing:source.number", expected: { input: { body: { source: { kind: "card" } } }, expected: "reject", reason: "required:source.number" } },
    { name: "an optional property of the second member under its key", row: "optional:source.branch", expected: { input: { body: { source: { kind: "bank", branch: 0 } } }, expected: "accept" } },
    { name: "a value of a property of the first member", row: "value:source.number:min-1", expected: { input: { body: { source: { kind: "card", number: "aa" } } }, expected: "reject", reason: "minLength:source.number" } },
    { name: "a value that no member of anyOf accepts", row: "value:any:no-member", expected: { input: { body: { any: "x" } }, expected: "reject", reason: "anyOf:any" } },
  ])("returns the row of $name", ({ row: name, expected }) => {
    expect(row(name)).toMatchObject(expected);
  });
});

describe("buildMatrix for the item $root", () => {
  const spec = fixtureSpec("root.body");
  const row = (name: string) => matrix.buildMatrix(spec).find((entry) => entry.row === name)?.input;

  it.each([
    { name: "the value of the item as the body", row: "base", expected: { path: { group: "a" }, body: [{ name: "a" }] } },
    { name: "an input without body for the missing item", row: "missing:$root", expected: { path: { group: "a" } } },
    { name: "a value of another type as the body", row: "value:$root:wrong-type", expected: { path: { group: "a" }, body: "x" } },
  ])("returns $name", ({ row: name, expected }) => {
    expect(row(name)).toEqual(expected);
  });

  it("returns no edge row for the location of the item", () => {
    expect(matrix.edgeRows(spec).filter((edge) => edge.row.startsWith("location:body"))).toEqual([]);
  });
});

describe("buildMatrix for a rule with present in when", () => {
  const spec = fixtureSpec("request.cookies");
  const row = (name: string) => matrix.buildMatrix(spec).find((entry) => entry.row === name)?.input;

  it.each([
    { name: "an input without the item of present false as the satisfied row", row: "rule:limit-for-visits:satisfied", expected: { query: {}, cookie: { session: "a" } } },
    { name: "the forbidden item without the item of present false as the violated row", row: "rule:limit-for-visits:violated:visits", expected: { query: {}, cookie: { session: "a", visits: 0 } } },
    { name: "the item of present false with its base value as the row where the rule stays out of force", row: "rule:limit-for-visits:not-applied", expected: { query: { limit: 1 }, cookie: { session: "a", visits: 0 } } },
    { name: "an input without the item of present true as the row where the rule stays out of force", row: "rule:theme-with-visits:not-applied", expected: { query: {}, cookie: { session: "a", beta: false } } },
  ])("returns $name", ({ row: name, expected }) => {
    expect(row(name)).toEqual(expected);
  });
});

describe("outputRows of responses with text and bytes", () => {
  const targets = (name: string) => [...new Set(matrix.outputRows(fixtureSpec(name)).map((row) => row.target))];

  it.each([
    { name: "rows of the text response and none of the response of bytes", fixture: "response.media", expected: ["rejected"] },
    { name: "rows of each response with a JSON value or a text", fixture: "response.mixed", expected: ["accepted", "rejected", "rule:no-note-for-raw", "table"] },
  ])("returns $name", ({ fixture, expected }) => {
    expect(targets(fixture)).toEqual(expected);
  });
});

describe("buildMatrix and edgeRows for integers with the format int64", () => {
  const spec = fixtureSpec("numbers.int64");
  const body = (name: string) => (matrix.buildMatrix(spec).find((entry) => entry.row === name)?.input as { body: object }).body;
  const edge = (name: string) => matrix.edgeRows(spec).find((entry) => entry.row === name);

  it.each([
    { name: "the upper bound of 64 bits as a bigint", row: "value:amount:max", expected: { amount: 9223372036854775807n } },
    { name: "the integer below it", row: "value:amount:max-1", expected: { amount: 9223372036854775806n } },
    { name: "the integer above the lower bound of 64 bits", row: "value:amount:min+1", expected: { amount: -9223372036854775807n } },
    { name: "the integer above a bound past the integers of a double", row: "value:limit:max+1", expected: { amount: -9223372036854775808n, limit: 9007199254740994 } },
    { name: "the next multiple above an exclusive bound", row: "value:step:min+1", expected: { amount: -9223372036854775808n, step: 9007199254740995n } },
    { name: "a member above the integers of a double", row: "value:kind:member-2", expected: { amount: -9223372036854775808n, kind: 9223372036854775807n } },
  ])("returns $name", ({ row, expected }) => {
    expect(body(row)).toEqual(expected);
  });

  it.each([
    { name: "the largest integer of 64 bits as an accepted edge", row: "edge:after:largest-integer", value: 9223372036854775807n, expected: "accept" },
    { name: "the integer above it as a rejected edge", row: "edge:after:above-largest-integer", value: 9223372036854775808n, expected: "reject" },
    { name: "the smallest integer of 64 bits as an accepted edge", row: "edge:after:smallest-integer", value: -9223372036854775808n, expected: "accept" },
    { name: "the integer below it as a rejected edge", row: "edge:after:below-smallest-integer", value: -9223372036854775809n, expected: "reject" },
  ])("returns $name", ({ row, value, expected }) => {
    expect([(edge(row)?.input as { query: { after: unknown } }).query.after, edge(row)?.expected]).toEqual([value, expected]);
  });
});
