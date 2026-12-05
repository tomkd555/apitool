import { describe, expect, it } from "vitest";
import * as judge from "../../src/core/judge.js";
import { parseSpec } from "../../src/core/load.js";
import type { Json, Schema } from "../../src/core/schema.js";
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

const keywords = fixtureSpec("schema.keywords");

describe("judgeInput with nullable schemas", () => {
  const input = (query: object, body: object) => ({ path: { id: 1 }, query, body });

  it.each([
    { name: "no reason for null as a nullable item", input: input({}, { name: null }), expected: [] },
    { name: "type for null as an item without nullable", input: input({}, { name: "a", note: null }), expected: ["type:note"] },
    { name: "no reason for null as a nullable array", input: input({}, { name: "a", flags: null }), expected: [] },
    { name: "no reason for null as a nullable element", input: input({}, { name: "a", flags: [true, null] }), expected: [] },
    { name: "type for a number as a nullable element", input: input({}, { name: "a", flags: [1] }), expected: ["type:flags[]"] },
    { name: "no reason for null as a nullable object", input: input({}, { name: "a", owner: null }), expected: [] },
    { name: "no reason for null as a required nullable property", input: input({}, { name: "a", owner: { email: null } }), expected: [] },
    { name: "required for a missing nullable property", input: input({}, { name: "a", owner: {} }), expected: ["required:owner.email"] },
    { name: "type for null as a property without nullable", input: input({}, { name: "a", owner: { email: "a", team: null } }), expected: ["type:owner.team"] },
    { name: "minimum for a value below the bound of a nullable integer", input: input({ limit: 0 }, { name: "a" }), expected: ["minimum:limit"] },
    { name: "enum for an outsider of a nullable enum", input: input({ mode: "slow" }, { name: "a" }), expected: ["enum:mode"] },
    { name: "no reason when the item of when is null", input: input({ mode: null }, { name: "a" }), expected: [] },
    { name: "the rule when the nullable item of when has its value", input: input({ mode: "safe" }, { name: "a" }), expected: ["rule:note-for-safe"] },
  ])("returns $name", ({ input, expected }) => {
    expect(judge.judgeInput(keywords, input)).toEqual(expected);
  });
});

describe("judgeInput with closed objects", () => {
  const body = (extra: object) => ({ path: { id: 1 }, query: {}, body: { name: "a", ...extra } });

  it.each([
    { name: "no reason for a closed object with its properties", input: body({ address: { city: "a", zip: "1" } }), expected: [] },
    { name: "additionalProperties for an undeclared property", input: body({ address: { city: "a", street: "b" } }), expected: ["additionalProperties:address"] },
    { name: "additionalProperties for the key __proto__", input: body({ address: JSON.parse('{ "city": "a", "__proto__": 1 }') }), expected: ["additionalProperties:address"] },
    { name: "the reason of a declared property before additionalProperties", input: body({ address: { city: "", street: "b" } }), expected: ["minLength:address.city"] },
    { name: "no reason for a closed object without properties", input: body({ extra: { data: 1, none: {} } }), expected: [] },
    { name: "additionalProperties for a key of a closed object without properties", input: body({ extra: { data: 1, none: { a: 1 } } }), expected: ["additionalProperties:extra.none"] },
    { name: "no reason for an undeclared property of an open object", input: body({ owner: { email: "a", other: 1 } }), expected: [] },
  ])("returns $name", ({ input, expected }) => {
    expect(judge.judgeInput(keywords, input)).toEqual(expected);
  });
});

describe("judgeInput with the other schema keywords", () => {
  const body = (extra: object) => ({ path: { id: 1 }, query: {}, body: { name: "a", ...extra } });

  it.each([
    { name: "no reason for a string that meets its lengths and its pattern", input: body({ code: "abcd" }), expected: [] },
    { name: "minLength before pattern for a short string outside the pattern", input: body({ code: "A" }), expected: ["minLength:code"] },
    { name: "pattern for a string that meets the lengths alone", input: body({ code: "ab1" }), expected: ["pattern:code"] },
    { name: "minLength before format for a short text outside the format", input: body({ moment: "2000-01-01" }), expected: ["minLength:moment"] },
    { name: "maxLength for a date-time above the bound", input: body({ moment: "2000-01-01T00:00:00.12345+00:00" }), expected: ["maxLength:moment"] },
    { name: "format for a text of a valid length outside the format", input: body({ moment: "2000-13-01T00:00:00.12Z" }), expected: ["format:moment"] },
    { name: "no reason for a date-time at the lower bound", input: body({ moment: "2000-01-01T00:00:00Z" }), expected: [] },
    { name: "no reason for a date-time at the upper bound", input: body({ moment: "2000-01-01T00:00:00.123456789Z" }), expected: [] },
    { name: "no reason for a string under a format without a validator", input: body({ contact: "no at sign" }), expected: [] },
    { name: "maxLength beside a format without a validator", input: body({ contact: "a".repeat(21) }), expected: ["maxLength:contact"] },
    { name: "no reason for a member of an integer enum", input: body({ size: 5 }), expected: [] },
    { name: "enum for an integer outside the members", input: body({ size: 3 }), expected: ["enum:size"] },
    { name: "type before enum for a string as an integer", input: body({ size: "2" }), expected: ["type:size"] },
    { name: "no reason for a member of a number enum written as an integer", input: body({ ratio: 1 }), expected: [] },
    { name: "enum for a number outside the members", input: body({ ratio: 2 }), expected: ["enum:ratio"] },
    { name: "no reason for null under the type any", input: body({ meta: null }), expected: [] },
    { name: "no reason for a nested value under the type any", input: body({ meta: { a: [1, null] } }), expected: [] },
    { name: "required for a missing property of the type any", input: body({ extra: { none: {} } }), expected: ["required:extra.data"] },
    { name: "no reason for null as a required property of the type any", input: body({ extra: { data: null, none: {} } }), expected: [] },
  ])("returns $name", ({ input, expected }) => {
    expect(judge.judgeInput(keywords, input)).toEqual(expected);
  });
});

describe("judgeInput with distinct arrays", () => {
  const body = (extra: object) => ({ path: { id: 1 }, query: {}, body: { name: "a", ...extra } });

  it.each([
    { name: "no reason for strings that differ in case", input: body({ tags: ["a", "A"] }), expected: [] },
    { name: "uniqueItems for two equal strings", input: body({ tags: ["a", "b", "a"] }), expected: ["uniqueItems:tags"] },
    { name: "the reason of an element before uniqueItems", input: body({ tags: ["", ""] }), expected: ["minLength:tags[]"] },
    { name: "maxItems before uniqueItems", input: body({ tags: ["a", "a", "a", "a"] }), expected: ["maxItems:tags"] },
    { name: "uniqueItems for 100 beside 1e2", input: body({ weights: [100, 1e2] }), expected: ["uniqueItems:weights"] },
    { name: "uniqueItems for 0 beside -0", input: body({ weights: [0, -0] }), expected: ["uniqueItems:weights"] },
    { name: "uniqueItems for null twice", input: body({ weights: [null, null] }), expected: ["uniqueItems:weights"] },
    { name: "no reason for null beside 0", input: body({ weights: [null, 0] }), expected: [] },
    { name: "uniqueItems for two equal booleans", input: body({ switches: [true, true] }), expected: ["uniqueItems:switches"] },
  ])("returns $name", ({ input, expected }) => {
    expect(judge.judgeInput(keywords, input)).toEqual(expected);
  });
});

describe("judgeInput with maps", () => {
  const body = (extra: object) => ({ path: { id: 1 }, query: {}, body: { name: "a", ...extra } });

  it.each([
    { name: "no reason for a map without a key", input: body({ labels: {} }), expected: [] },
    { name: "no reason for values that meet the schema", input: body({ labels: { a: "b", c: "ddddd" } }), expected: [] },
    { name: "the keyword and the key of a value outside the schema", input: body({ labels: { a: "b", c: "" } }), expected: ["minLength:labels.c"] },
    { name: "type for a value of another type", input: body({ labels: { a: 1 } }), expected: ["type:labels.a"] },
    { name: "type for null under a schema without nullable", input: body({ labels: { a: null } }), expected: ["type:labels.a"] },
    { name: "no reason for a value outside the schema under the key __proto__", input: body({ labels: JSON.parse('{ "__proto__": 1 }') }), expected: [] },
    { name: "the reason of a value under the key constructor", input: body({ labels: { constructor: 1 } }), expected: ["type:labels.constructor"] },
    { name: "no reason for null under a nullable schema", input: body({ counters: { total: 1, x: null } }), expected: [] },
    { name: "required before the other properties", input: body({ counters: { x: -1 } }), expected: ["required:counters.total"] },
    { name: "the reason of a declared property before the other properties", input: body({ counters: { x: -1, total: -1 } }), expected: ["minimum:counters.total"] },
    { name: "minimum for a value of the other properties", input: body({ counters: { total: 1, x: -1 } }), expected: ["minimum:counters.x"] },
  ])("returns $name", ({ input, expected }) => {
    expect(judge.judgeInput(keywords, input)).toEqual(expected);
  });
});

describe("judgeInput with property names that hold separators", () => {
  const names = fixtureSpec("property.names");
  const value = (fields: object) => ({ body: { value: { "@odata.type": "abc", ...fields } } });

  it.each([
    { name: "no reason for a value of each property", input: value({ "a.b": 0, a_b: 0, class: "m", "x[0]": [true], "p:q": { "r.s": "2000-01-01" } }), expected: [] },
    { name: "the name in brackets and quotes for a missing property with a dot", input: { body: { value: {} } }, expected: ['required:value["@odata.type"]'] },
    { name: "the name in brackets and quotes for a value of a property with a dot", input: value({ "a.b": -1 }), expected: ['minimum:value["a.b"]'] },
    { name: "the name after a dot for a property without a separator", input: value({ a_b: -1 }), expected: ["minimum:value.a_b"] },
    { name: "the element mark after a name in brackets", input: value({ "x[0]": [1] }), expected: ['type:value["x[0]"][]'] },
    { name: "a name in brackets inside another one", input: value({ "p:q": { "r.s": "abc" } }), expected: ['format:value["p:q"]["r.s"]'] },
    { name: "a missing property inside a name in brackets", input: value({ "p:q": {} }), expected: ['required:value["p:q"]["r.s"]'] },
  ])("returns $name", ({ input, expected }) => {
    expect(judge.judgeInput(names, input)).toEqual(expected);
  });
});

describe("judgeInput of an item with a definition that refers to itself", () => {
  const spec = parseSpec(`endpoint: sample.check
method: POST
path: /sample
definitions:
  Folder: { type: object, properties: { name: { type: string }, parent: { $ref: "#/definitions/Folder" } } }
input:
  body:
    folder: { required: false, schema: { $ref: "#/definitions/Folder" } }
    other: { required: false, schema: { type: any } }
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);
  /** A folder of `levels` levels, whose last folder holds `last`. */
  const folder = (levels: number, last: object = {}): object => (levels === 1 ? last : { parent: folder(levels - 1, last) });

  it.each([
    { name: "no reason for a value of 100 levels", body: { folder: folder(100) }, expected: [] },
    { name: "depth for a value of 101 levels", body: { folder: folder(101) }, expected: ["depth:folder"] },
    { name: "the reason of the schema for a value of 100 levels that breaks it", body: { folder: folder(100, { name: 1 }) }, expected: [`type:folder${".parent".repeat(99)}.name`] },
    { name: "depth alone for a value of 101 levels that breaks the schema", body: { folder: folder(101, { name: 1 }) }, expected: ["depth:folder"] },
    { name: "no reason for 101 levels in an item without such a definition", body: { other: folder(101) }, expected: [] },
  ])("returns $name", ({ body, expected }) => {
    expect(judge.judgeInput(spec, { body })).toEqual(expected);
  });
});

describe("judgeInput of a schema written as allOf", () => {
  const spec = parseSpec(`endpoint: sample.check
method: POST
path: /sample
input:
  body:
    pet:
      required: false
      schema:
        allOf:
          - { type: object, required: [id], properties: { id: { type: integer }, tag: { type: string } } }
          - { type: object, required: [name], properties: { name: { type: string } } }
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);

  it.each([
    { name: "no reason for a value that every member accepts", pet: { id: 1, name: "a" }, expected: [] },
    { name: "the reason of the second member for a value that the first accepts", pet: { id: 1 }, expected: ["required:pet.name"] },
    { name: "the reason of the first member for a value that both reject", pet: { tag: 1, name: 1 }, expected: ["required:pet.id"] },
    { name: "type for null", pet: null, expected: ["type:pet"] },
    { name: "no reason for a property outside the members", pet: { id: 1, name: "a", aaa: 1 }, expected: [] },
  ])("returns $name", ({ pet, expected }) => {
    expect(judge.judgeInput(spec, { body: { pet } })).toEqual(expected);
  });
});

describe("judgeInput of anyOf, oneOf and discriminator", () => {
  const spec = parseSpec(`endpoint: sample.check
method: POST
path: /sample
definitions:
  Card: { type: object, required: [kind, number], properties: { kind: { type: string }, number: { type: string, minLength: 3 } } }
  Bank: { type: object, required: [kind], properties: { kind: { type: string }, branch: { type: integer } } }
input:
  body:
    any: { required: false, schema: { anyOf: [{ type: string, minLength: 2 }, { type: integer }] } }
    one: { required: false, schema: { oneOf: [{ type: string, maxLength: 2 }, { type: string, minLength: 2, maxLength: 4 }, { type: integer }] } }
    open: { required: false, schema: { oneOf: [{ type: string }, { type: integer }], nullable: true } }
    source:
      required: false
      schema:
        oneOf: [{ $ref: "#/definitions/Card" }, { $ref: "#/definitions/Bank" }]
        discriminator: { propertyName: kind, mapping: { card: "#/definitions/Card", bank: "#/definitions/Bank" } }
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`);

  it.each([
    { name: "no reason for a value of the second member of anyOf", body: { any: 1 }, expected: [] },
    { name: "anyOf for a value that every member rejects", body: { any: "a" }, expected: ["anyOf:any"] },
    { name: "anyOf for null without nullable", body: { any: null }, expected: ["anyOf:any"] },
    { name: "no reason for a value of one member of oneOf", body: { one: "aaa" }, expected: [] },
    { name: "oneOf for a value of 2 members", body: { one: "aa" }, expected: ["oneOf:one"] },
    { name: "oneOf for a value that every member rejects", body: { one: "aaaaa" }, expected: ["oneOf:one"] },
    { name: "no reason for null under nullable beside oneOf", body: { open: null }, expected: [] },
    { name: "no reason for a value of the member that the property selects", body: { source: { kind: "bank" } }, expected: [] },
    { name: "the reason of the selected member", body: { source: { kind: "card", number: "aa" } }, expected: ["minLength:source.number"] },
    { name: "the reason of the selected member for a value that another member accepts", body: { source: { kind: "card" } }, expected: ["required:source.number"] },
    { name: "discriminator for a text outside mapping", body: { source: { kind: "aaa", number: "aaa" } }, expected: ["discriminator:source"] },
    { name: "discriminator for a value without the property", body: { source: { number: "aaa" } }, expected: ["discriminator:source"] },
    { name: "discriminator for a property that is no text", body: { source: { kind: 1 } }, expected: ["discriminator:source"] },
    { name: "discriminator for null", body: { source: null }, expected: ["discriminator:source"] },
    { name: "discriminator for an array", body: { source: ["card"] }, expected: ["discriminator:source"] },
  ])("returns $name", ({ body, expected }) => {
    expect(judge.judgeInput(spec, { body })).toEqual(expected);
  });
});

const small = fixtureSpec("small.keywords");

describe("judgeInput with const", () => {
  const input = (query: object, body: object) => ({ query, body: { kind: "aaa", ...body } });

  it.each([
    { name: "no reason for the value of a string const", input: input({}, {}), expected: [] },
    { name: "const for another string", input: input({}, { kind: "aab" }), expected: ["const:kind"] },
    { name: "const for the value in another case", input: input({}, { kind: "AAA" }), expected: ["const:kind"] },
    { name: "type for a number under a string const", input: input({}, { kind: 0 }), expected: ["type:kind"] },
    { name: "no reason for an integer const written as 2.0", input: input({ version: 2.0 }, {}), expected: [] },
    { name: "const for another integer", input: input({ version: 3 }, {}), expected: ["const:version"] },
    { name: "no reason for the value of a boolean const", input: input({ dry: true }, {}), expected: [] },
    { name: "const for the other boolean", input: input({ dry: false }, {}), expected: ["const:dry"] },
    { name: "minLength before const for a short string", input: input({}, { code: "a" }), expected: ["minLength:code"] },
    { name: "pattern before const for a string outside the pattern", input: input({}, { code: "A1" }), expected: ["pattern:code"] },
    { name: "const for a string that meets the other keywords", input: input({}, { code: "abc" }), expected: ["const:code"] },
    { name: "no reason for null under nullable beside const", input: input({}, { code: null }), expected: [] },
    { name: "minimum before const for a number below the bound", input: input({}, { ratio: -0.5 }), expected: ["minimum:ratio"] },
    { name: "multipleOf before const for a number between two multiples", input: input({}, { ratio: 0.25 }), expected: ["multipleOf:ratio"] },
    { name: "const for a number that meets the other keywords", input: input({}, { ratio: 1 }), expected: ["const:ratio"] },
  ])("returns $name", ({ input, expected }) => {
    expect(judge.judgeInput(small, input)).toEqual(expected);
  });
});

describe("judgeInput with minProperties and maxProperties", () => {
  const body = (extra: object) => ({ query: {}, body: { kind: "aaa", ...extra } });

  it.each([
    { name: "no reason for an object at minProperties", input: body({ patch: { name: "a" } }), expected: [] },
    { name: "minProperties for an object below the bound", input: body({ patch: {} }), expected: ["minProperties:patch"] },
    { name: "no reason when a property outside properties meets minProperties", input: body({ patch: { other: 1 } }), expected: [] },
    { name: "no reason for an object at maxProperties", input: body({ bag: { a: 1, b: 2 } }), expected: [] },
    { name: "maxProperties for an object above the bound", input: body({ bag: { a: 1, b: 2, c: 3 } }), expected: ["maxProperties:bag"] },
    { name: "maxProperties before additionalProperties", input: body({ choice: { a: "a", c: 0 } }), expected: ["maxProperties:choice"] },
    { name: "minProperties before required", input: body({ counted: { note: "a" } }), expected: ["minProperties:counted"] },
    { name: "required for an object that meets minProperties", input: body({ counted: { note: "a", x: 0 } }), expected: ["required:counted.id"] },
    { name: "maxProperties before the reason of a property", input: body({ counted: { id: "x", note: "a", x: 0, y: 0 } }), expected: ["maxProperties:counted"] },
    { name: "the reason of a property for an object within the bounds", input: body({ counted: { id: "x", note: "a", x: 0 } }), expected: ["type:counted.id"] },
    { name: "maxProperties when the key __proto__ is one property too many", input: body({ counted: JSON.parse('{ "id": 0, "note": "a", "x": 0, "__proto__": 0 }') }), expected: ["maxProperties:counted"] },
  ])("returns $name", ({ input, expected }) => {
    expect(judge.judgeInput(small, input)).toEqual(expected);
  });
});

describe("judgeInput with patternProperties", () => {
  const body = (extra: object) => ({ query: {}, body: { kind: "aaa", ...extra } });

  it.each([
    { name: "no reason for a valid value under a matching name", input: body({ headers: { "x-a": "b" } }), expected: [] },
    { name: "the keyword and the key for an invalid value under a matching name", input: body({ headers: { "x-a": "" } }), expected: ["minLength:headers.x-a"] },
    { name: "the key in brackets for a matching name with a separator", input: body({ headers: { "x-a.b": "" } }), expected: ['minLength:headers["x-a.b"]'] },
    { name: "the schema of the second pattern for a name that it matches", input: body({ headers: { _n: -1 } }), expected: ["minimum:headers._n"] },
    { name: "no reason for a name that holds the text of an anchored pattern after its start", input: body({ headers: { "ax-": "" } }), expected: [] },
    { name: "no reason for the key __proto__, which matches no pattern", input: body({ headers: JSON.parse('{ "__proto__": -1 }') }), expected: [] },
    { name: "no reason for a matching name in a closed object", input: body({ strict: { id: 0, created_at: "2000-01-01" } }), expected: [] },
    { name: "the keyword of the pattern schema in a closed object", input: body({ strict: { id: 0, created_at: "a" } }), expected: ["minLength:strict.created_at"] },
    { name: "additionalProperties for a name that no pattern matches", input: body({ strict: { id: 0, created: "2000-01-01" } }), expected: ["additionalProperties:strict"] },
    { name: "additionalProperties for the key __proto__ in a closed object", input: body({ strict: JSON.parse('{ "id": 0, "__proto__": "2000-01-01" }') }), expected: ["additionalProperties:strict"] },
    { name: "the pattern schema before the schema of the other properties", input: body({ mixed: { n1: true } }), expected: ["type:mixed.n1"] },
    { name: "no reason for null under a nullable pattern schema", input: body({ mixed: { n1: null } }), expected: [] },
    { name: "the schema of the other properties for a name that no pattern matches", input: body({ mixed: { n10: 1 } }), expected: ["type:mixed.n10"] },
  ])("returns $name", ({ input, expected }) => {
    expect(judge.judgeInput(small, input)).toEqual(expected);
  });
});

describe("judgeInput with not", () => {
  const input = (query: object, body: object) => ({ query, body: { kind: "aaa", ...body } });

  it.each([
    { name: "not for a value that meets the schema under not", input: input({}, { other: "a" }), expected: ["not:other"] },
    { name: "no reason for a value of another type", input: input({}, { other: 0 }), expected: [] },
    { name: "no reason for null where the schema under not rejects null", input: input({}, { other: null }), expected: [] },
    { name: "not for a member of the enum under not", input: input({}, { unlisted: "aaa" }), expected: ["not:unlisted"] },
    { name: "no reason for a string outside the enum under not", input: input({}, { unlisted: "ccc" }), expected: [] },
    { name: "not for null where the schema under not is nullable", input: input({}, { filled: null }), expected: ["not:filled"] },
    { name: "not for an object at the bound of the schema under not", input: input({}, { filled: {} }), expected: ["not:filled"] },
    { name: "no reason for an object above the bound of the schema under not", input: input({}, { filled: { a: 1 } }), expected: [] },
    { name: "not for a number at the bound of the schema under not", input: input({ marker: 0 }, {}), expected: ["not:marker"] },
    { name: "no reason for a number below the bound of the schema under not", input: input({ marker: -1 }, {}), expected: [] },
  ])("returns $name", ({ input, expected }) => {
    expect(judge.judgeInput(small, input)).toEqual(expected);
  });
});

describe("judgeInput with the item $root", () => {
  const rooted = fixtureSpec("root.body");
  const path = { group: "a" };

  it.each([
    { name: "no reason for a body that meets the schema of the item", input: { path, body: [{ name: "a" }] }, expected: [] },
    { name: "required with the name of the item for an input without body", input: { path }, expected: ["required:$root"] },
    { name: "type with the name of the item for an object as the body", input: { path, body: {} }, expected: ["type:$root"] },
    { name: "type with the name of the item for null as the body", input: { path, body: null }, expected: ["type:$root"] },
    { name: "the keyword of the schema with the name of the item", input: { path, body: [] }, expected: ["minItems:$root"] },
    { name: "the place of a property under the name of the item", input: { path, body: [{}] }, expected: ["required:$root[].name"] },
  ])("returns $name", ({ input, expected }) => {
    expect(judge.judgeInput(rooted, input)).toEqual(expected);
  });
});

describe("judgeInput with present in when", () => {
  const cookies = fixtureSpec("request.cookies");
  const input = (query: object, cookie: object) => ({ query, cookie: { session: "a", ...cookie } });

  it.each([
    { name: "the rule when the input lacks the item of present false", input: input({}, { visits: 0 }), expected: ["rule:limit-for-visits"] },
    { name: "no reason when the input holds the item of present false", input: input({ limit: 1 }, { visits: 0 }), expected: [] },
    { name: "the rule when the input holds the item of present true beside the value of the other entry", input: input({ limit: 1 }, { visits: 0, beta: false }), expected: ["rule:theme-with-visits"] },
    { name: "no reason when the required item stands beside the item of present true", input: input({ limit: 1 }, { visits: 0, beta: false, theme: "dark" }), expected: [] },
    { name: "no reason when the input lacks the item of present true", input: input({}, { beta: false }), expected: [] },
  ])("returns $name", ({ input, expected }) => {
    expect(judge.judgeInput(cookies, input)).toEqual(expected);
  });
});

describe("findViolation for an integer with the format int64", () => {
  const wide: Schema = { type: "integer", formatHint: "int64" };
  const bounded: Schema = { type: "integer", formatHint: "int64", minimum: 9007199254740993n, maximum: 9223372036854775806n };

  it.each<{ name: string; schema: Schema; value: Json; expected: string | null }>([
    { name: "null for the largest integer of 64 bits", schema: wide, value: 9223372036854775807n, expected: null },
    { name: "null for the smallest integer of 64 bits", schema: wide, value: -9223372036854775808n, expected: null },
    { name: "type above the largest integer of 64 bits", schema: wide, value: 9223372036854775808n, expected: "type" },
    { name: "type below the smallest integer of 64 bits", schema: wide, value: -9223372036854775809n, expected: "type" },
    { name: "null for a number above the integers of a double", schema: wide, value: 9007199254740992, expected: null },
    { name: "type for a number with a fraction", schema: wide, value: 0.5, expected: "type" },
    { name: "type for a number above the range", schema: wide, value: 1e300, expected: "type" },
    { name: "type for a bigint under an integer without the format", schema: { type: "integer" }, value: 9007199254740993n, expected: "type" },
    { name: "null for a bigint under the type number", schema: { type: "number" }, value: 9007199254740993n, expected: null },
    { name: "maximum for a bigint above the bound of a number", schema: { type: "number", maximum: 1e15 }, value: 9007199254740993n, expected: "maximum" },
    { name: "null at a lower bound above the integers of a double", schema: bounded, value: 9007199254740993n, expected: null },
    { name: "minimum one below that bound", schema: bounded, value: 9007199254740992, expected: "minimum" },
    { name: "null at the upper bound", schema: bounded, value: 9223372036854775806n, expected: null },
    { name: "maximum one above the upper bound", schema: bounded, value: 9223372036854775807n, expected: "maximum" },
    { name: "enum for an integer beside a member", schema: { type: "integer", formatHint: "int64", enum: [9007199254740993n] }, value: 9007199254740992, expected: "enum" },
    { name: "null for a member above the integers of a double", schema: { type: "integer", formatHint: "int64", enum: [9007199254740993n] }, value: 9007199254740993n, expected: null },
    { name: "const for another integer", schema: { type: "integer", formatHint: "int64", const: 9007199254740993n }, value: 9007199254740995n, expected: "const" },
    { name: "multipleOf for an integer that is no multiple", schema: { type: "integer", formatHint: "int64", multipleOf: 5 }, value: 9007199254740993n, expected: "multipleOf" },
    { name: "null for a multiple above the integers of a double", schema: { type: "integer", formatHint: "int64", multipleOf: 5 }, value: 9007199254740995n, expected: null },
  ])("returns $name", ({ schema, value, expected }) => {
    expect(judge.findViolation(schema, value)?.keyword ?? null).toBe(expected);
  });
});
