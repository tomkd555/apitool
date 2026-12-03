# Spec file format

[English](spec-format.md) | [日本語](spec-format.ja.md)

A spec file is one YAML file that describes one API endpoint: its input items with the conditions between them, and its responses. apitool reads the file to produce the OpenAPI and Markdown documents, the validation code and the tests.

This page defines every key a spec file accepts and the verdict the generated validators give an input under it.

## Contents

- [The file](#the-file)
- [A complete example](#a-complete-example)
- [Top-level keys](#top-level-keys)
- [`input`](#input)
- [Schemas](#schemas)
- [Patterns](#patterns)
- [`rules`](#rules)
- [`output`](#output)
- [Input validation](#input-validation)
- [Errors](#errors)

## The file

- The file is UTF-8 text and holds one YAML 1.2 document whose root is a mapping.
- `apitool register-endpoint --file <path>` checks the file and saves an unchanged copy as `<spec-dir>/<endpoint>.yaml`. The spec directory is `specs` by default, and `--spec-dir` selects another one.
- Every other operation reads `<spec-dir>/<endpoint>.yaml`. The `endpoint` value inside the file must equal the file name without `.yaml`.
- The set of keys is closed. A key this page leaves out is a `spec_format` error, at every level of the file.
- A mapping that repeats a key is an error. Anchors and aliases are resolved before the file is checked.
- YAML 1.2 reads `true` and `false` as booleans. `yes`, `no`, `on` and `off` are strings.
- Every string in the file must be well-formed Unicode. A string with a surrogate outside a pair is an error.

## A complete example

```yaml
endpoint: users.create
method: POST
path: /users
combination: 2
input:
  body:
    age:
      required: true
      schema: { type: integer, minimum: 18, maximum: 120 }
    plan:
      required: true
      schema: { type: string, enum: [free, pro, team] }
    coupon:
      required: false
      schema: { type: string, minLength: 1, maxLength: 20 }
    company:
      required: false
      schema: { type: string, minLength: 1, maxLength: 100 }
rules:
  - id: coupon-not-for-free
    when: { plan: free }
    forbid: [coupon]
  - id: company-for-team
    when: { plan: team }
    require: [company]
output:
  accepted:
    status: 201
    schema:
      type: object
      required: [id]
      properties:
        id: { type: string, format: uuid }
  rejected:
    status: 422
    schema:
      type: object
      required: [errors]
      properties:
        errors: { type: array, items: { type: string } }
```

## Top-level keys

| Key | Required | Value |
| --- | --- | --- |
| `endpoint` | yes | The identifier of the endpoint |
| `method` | yes | The HTTP method |
| `path` | yes | The URL path |
| `combination` | no | `2` or `3`; the default is `2` |
| `input` | no | The input items, grouped by location |
| `rules` | no | The conditions between input items |
| `output` | yes | The accepted and the rejected response |

### `endpoint`

An identifier that matches `^[a-z][a-z0-9]*(\.[a-z0-9]+)*$`: it starts with a lower-case letter, and its parts of lower-case letters and digits are separated by single dots. `users.create` and `orders.update` are valid. `Users.create`, `users..create` and `users.` are errors.

The spec file and the generated files take their names from this identifier, and the OpenAPI document uses it as the `operationId`.

### `method`

An HTTP method in upper case, one of:

```text
GET  PUT  POST  DELETE  OPTIONS  HEAD  PATCH  TRACE
```

### `path`

A string that starts with `/`. Write a path parameter as `{name}`:

```yaml
path: /orders/{order_id}
input:
  path:
    order_id:
      required: true
      schema: { type: string, format: uuid }
```

Each `{name}` in `path` needs an item of that name under `input.path`, and each item under `input.path` needs its `{name}` in `path`.

`export-openapi` writes one document for all registered endpoints, and it fails when a second endpoint has the same `method` and `path`.

### `combination`

The strength of the combination tests. With `2`, the generated test patterns hold every pair of values of two input items; with `3`, every triple of values of three items. The values combined are the valid test values of each item directly under a location and, for an optional item, its absence. A combination that the `rules` exclude is left out.

## `input`

`input` maps a location to its items. The locations are `path`, `query`, `header` and `body`. A location maps an item name to an item definition, and a location with no items is written as `{}`.

```yaml
input:
  query:
    limit:
      required: false
      schema: { type: integer, minimum: 0, maximum: 100 }
  header:
    X-Request-Date:
      required: false
      schema: { type: string, format: date }
```

An item definition has these keys:

| Key | Required | Value |
| --- | --- | --- |
| `required` | yes | `true` for a required item, `false` for an optional one. An item under `path` takes `true`. |
| `schema` | yes | The [schema](#schemas) of the item's value |
| `examples` | with `pattern` | A matching and a non-matching string for a `pattern`; see [Examples for a pattern](#examples-for-a-pattern) |

### Names

These rules apply to item names and to the property names of object schemas under `input`:

- A name has at least one character and holds none of `.`, `[`, `]` and `:`. Generated reasons build on these characters, as in `minLength:tags[]` and `required:address.city`.
- An item name is unique in the whole file, across all locations. `rules` refer to an item by its name alone.

A name also differs from the names every JavaScript object inherits:

```text
constructor  hasOwnProperty  isPrototypeOf  propertyIsEnumerable
toLocaleString  toString  valueOf  __proto__
__defineGetter__  __defineSetter__  __lookupGetter__  __lookupSetter__
```

Hyphens, spaces and upper-case letters are valid, as in `X-Request-Date` and `free text`.

## Schemas

A schema is a mapping with a `type` and the keywords of that type. The keywords follow JSON Schema, and the set is limited to this table and [`title`](#title). Any other keyword, such as `uniqueItems`, is an error.

| `type` | Keywords |
| --- | --- |
| `string` | `minLength`, `maxLength`, `enum`, `pattern`, `format` |
| `integer` | `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `multipleOf` |
| `number` | `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `multipleOf` |
| `boolean` | none |
| `array` | `items`, `minItems`, `maxItems` |
| `object` | `properties`, `required` |

Schemas nest to any depth through `items` and `properties`.

### `title`

A schema of every type also takes the optional keyword `title`, the logical name of what the schema describes. An item, a property, an array element and a response can each have one. It is a string of one or more characters.

```yaml
age:
  required: true
  schema: { type: integer, title: Age, minimum: 18, maximum: 120 }
```

`export-openapi` writes `title` into the schema of the OpenAPI document and into the `Title` column of the item table of the Markdown document. A `title` changes neither the validation code nor the generated tests.

### `string`

A string schema takes one kind of constraint from the table below, where `minLength` and `maxLength` count as one kind. A schema with no constraint accepts any string.

| Keyword | Value |
| --- | --- |
| `minLength`, `maxLength` | Integers from 0 to 9007199254740991, with `minLength` at most `maxLength`. The length counts Unicode code points: `😀` has length 1. |
| `enum` | A list of one or more distinct strings. The value must equal one member exactly, including its case. |
| `pattern` | A regular expression in the subset under [Patterns](#patterns) |
| `format` | `date`, `date-time` or `uuid` |

Quote an `enum` member that YAML would read as another type, such as `"1"`, `"true"` and `"null"`.

In a schema under `input`, `maxLength: 0` needs `minLength: 0` beside it.

The formats:

| `format` | Accepted strings |
| --- | --- |
| `date` | `YYYY-MM-DD` for a date that exists in the calendar. `2000-02-29` is valid. `2001-02-29` and `2000-04-31` are rejected. |
| `date-time` | `YYYY-MM-DDThh:mm:ss` with an optional fraction of 1 to 9 digits, followed by `Z` or by an offset written `+hh:mm` or `-hh:mm`. `T` and `Z` are upper case. The hour and the offset hour are at most 23. The minute, the second and the offset minute are at most 59. `2000-01-01T23:59:59.123+09:00` is valid. A value without seconds or without an offset is rejected. |
| `uuid` | Hexadecimal digits in either case, in hyphen-joined groups of 8, 4, 4, 4 and 12 |

A string value with a surrogate outside a pair violates `type` under every string schema.

### `integer` and `number`

An `integer` value is a number with no fraction whose absolute value is at most 9007199254740991. A `number` value is any finite number.

| Keyword | Value |
| --- | --- |
| `minimum`, `maximum` | The bound; the bound itself is valid |
| `exclusiveMinimum`, `exclusiveMaximum` | The bound; the bound itself is rejected |
| `multipleOf` | A value above 0. The value under test must be a multiple of it. |

- A schema takes one lower bound and one upper bound: `minimum` and `exclusiveMinimum` exclude each other, and so do `maximum` and `exclusiveMaximum`. The lower bound is at most the upper bound.
- Write bounds and `multipleOf` in decimal notation, such as `18`, `-1.5` and `1e3`. `0x10`, `.inf` and `.nan` are errors.
- For `integer`, each bound and `multipleOf` is an integer with an absolute value of at most 9007199254740991.
- For `number`, each bound and `multipleOf` is written with at most 15 digits, counted from its first non-zero digit to its last one, and `multipleOf` has at most 6 decimal places.
- With `multipleOf`, every bound is itself a multiple of it: `{ type: integer, minimum: 1, multipleOf: 5 }` is an error.
- A schema under `input` leaves at least one valid value: `{ type: integer, exclusiveMinimum: 0, exclusiveMaximum: 1 }` is an error.

`multipleOf` is judged in exact decimal arithmetic on the shortest decimal form of the value. With `multipleOf: 0.1`, the value `0.3` is valid and `0.15` is rejected.

### `boolean`

The values are `true` and `false`. The number `1` and the string `"true"` violate `type`.

### `array`

| Keyword | Required | Value |
| --- | --- | --- |
| `items` | yes | The schema of every element |
| `minItems`, `maxItems` | no | Integers from 0 to 9007199254740991, with `minItems` at most `maxItems` |

In a schema under `input`, `maxItems` is at least 1.

### `object`

| Keyword | Required | Value |
| --- | --- | --- |
| `properties` | no | A mapping from a property name to its schema |
| `required` | no | A list of property names that must be present. Each name is a key of `properties` and appears once. |

A property outside `required` is optional. The validators ignore a property that `properties` leaves out.

```yaml
address:
  required: false
  schema:
    type: object
    required: [city]
    properties:
      city: { type: string, minLength: 1 }
      geo:
        type: object
        required: [lat]
        properties:
          lat: { type: number, minimum: -90, maximum: 90 }
```

## Patterns

A `pattern` is a regular expression in the subset below. apitool translates it for each target language so that the TypeScript, Python and Java validators decide the same matches.

A pattern matches when any part of the string matches it. Anchor it with `^` and `$` to match the whole string: `abc` matches `xabcy`, and `^abc$` matches `abc` alone.

| Syntax | Meaning |
| --- | --- |
| a character | That character |
| `.` | Any character except a line feed |
| `[abc]`, `[a-z]` | One of the listed characters or of the range |
| `[^abc]` | Any character outside the list |
| `^` | The start of the string |
| `$` | The end of the string. A line feed before the end leaves it unmatched: `^abc$` rejects `abc` followed by a line feed. |
| `(...)` | A group |
| `a\|b` | Either side |
| `*`, `+`, `?` | Zero or more, one or more, zero or one of the preceding element |
| `{n}`, `{n,}`, `{n,m}` | Exactly `n`, at least `n`, from `n` to `m` of the preceding element |
| `\` and a special character | That character as a literal |

The rules of the subset:

- The special characters are `\ ^ $ . * + ? ( ) [ ] { } |`. Each one needs a `\` before it to stand for itself, the closing `)`, `]` and `}` included.
- Inside `[...]`, the same characters and `-` need a `\`: write `[\+\-]` for a plus or a minus sign. A `^` directly after `[` negates the class. A range runs from the lower code point to the higher one.
- An element takes one repetition. `a+?` and `a**` are errors, and so is a repetition of `^` or `$`.
- A `\` is followed by a special character. `\d`, `\w`, `\s` and `\n` are errors: write `[0-9]` for a digit.
- `(?:...)`, lookahead, lookbehind, back-references and flags are errors.
- A character is one Unicode code point: `^.$` matches `😀`.
- The pattern, with every bounded repetition written out, matches at most 1000 characters: `^.{12000}$` is an error. Groups, repetitions and classes nest at most 100 levels deep.

In YAML, single quotes keep a backslash as it is:

```yaml
schema: { type: string, pattern: '^[0-9]+\.[0-9]{2}$' }
```

### Examples for a pattern

A string schema under `input` that has a `pattern` needs `examples` with two strings: `valid` matches the pattern, and `invalid` does not. The generated tests send `valid` as the accepted value and `invalid` as the rejected one. apitool checks both strings against the pattern when it reads the file.

For an item directly under a location, `examples` stands beside `schema`. For a property or an array element, it stands inside the schema:

```yaml
body:
  code:
    required: true
    schema: { type: string, pattern: "^[A-Z]{3}-[0-9]+$" }
    examples: { valid: "ABC-1", invalid: "abc" }
  address:
    required: false
    schema:
      type: object
      properties:
        zip:
          type: string
          pattern: "^[0-9]{3}-[0-9]{4}$"
          examples: { valid: "123-4567", invalid: "1234567" }
```

`examples` on a schema without a `pattern` is an error.

## `rules`

`rules` is a list of conditions between the items directly under the locations. A rule states that when certain items have certain values, some optional items must be specified and others must be left out.

```yaml
rules:
  - id: address-for-real-run
    when: { dry_run: false }
    require: [address]
    response:
      status: 409
      schema:
        type: object
        required: [message]
        properties:
          message: { type: string }
  - id: no-note-on-empty-dry-run
    when: { limit: 0, dry_run: true }
    forbid: [note, ratio]
```

| Key | Required | Value |
| --- | --- | --- |
| `id` | yes | A string of at least one character without `:`, unique among the rules. Quote an id that YAML would read as a number. |
| `when` | yes | A mapping from an item name to a value, with at least one entry |
| `require` | one of the two | A list of optional items that must be specified |
| `forbid` | one of the two | A list of optional items that must be left out |
| `response` | no | The response for an input that breaks this rule, with `status` and `schema` as under [`output`](#output). The default is `output.rejected`. |

- A rule applies to an input in which every item of `when` is specified and equals the value written for it. When one of them is left out or has another value, the input meets the rule.
- An item in `when` has the type `string`, `integer`, `number` or `boolean`, and its value is valid under the item's schema.
- `require` and `forbid` together name at least one item. Each of their items is optional, that is, defined with `required: false`.
- An item appears once in a rule, across `when`, `require` and `forbid`.
- An input that breaks one of the rules is rejected.

The rules must leave an acceptable input for every row of the pattern table. Registration fails with a `rule_conflict` error when, for example, one rule requires an item and another rule with the same `when` forbids it.

## `output`

`output` holds the two responses of the endpoint, and both are required.

| Key | Value |
| --- | --- |
| `accepted` | The response for an accepted input |
| `rejected` | The response for a rejected input |

Each response has two required keys:

| Key | Value |
| --- | --- |
| `status` | The HTTP status code, an integer from 100 to 599 |
| `schema` | The [schema](#schemas) of the response body |

The schemas become the response sections of the OpenAPI and Markdown documents and the output types in the generated code. The generated tests give each output type a valid value and values that violate its constraints. The tool generates this test for each output type that has at least one valid value. Each generated test pattern records the `status` of the response it expects.

A schema under `output`, or under the `response` of a rule, differs from a schema under `input` in these points:

- A `pattern` is written without `examples`, and the `examples` key is an error.
- A property name may hold `.`, `[`, `]` and `:`. The inherited JavaScript names stay excluded.
- `maxLength: 0` without `minLength`, `maxItems: 0` and a numeric range with no valid value are accepted.

## Input validation

The generated validators take the input as one object with a key for each location the spec declares:

```json
{
  "path": { "order_id": "00000000-0000-4000-8000-000000000000" },
  "query": { "dry_run": true, "limit": 5 },
  "header": {},
  "body": { "code": "ABC-1", "price": 0.3, "lines": [{ "sku": "A" }] }
}
```

- Each declared location is present as an object, an empty one included. A missing location is rejected with the reason `type:<location>`.
- Values keep their JSON types. The string `"5"` for an `integer` item and the string `"true"` for a `boolean` item violate `type`. The caller converts query, header and path strings before validation.
- `null` violates `type` for every item, an optional one included. An optional item is left out by omitting its key.
- Locations, items and properties that the spec leaves out are ignored.

A rejected input has one reason for each item that fails and one for each rule it breaks:

| Reason | Meaning |
| --- | --- |
| `required:<name>` | A required item or property is missing |
| `<keyword>:<name>` | The value violates that keyword, such as `minimum:age` or `type:plan` |
| `rule:<id>` | The input breaks that rule |

A name inside an item is written with `.` for a property and `[]` for an array element: `required:address.city`, `minLength:tags[]`, `enum:lines[].sku`.

## Errors

A spec file that breaks this format fails with one entry for each finding. The CLI prints the entries to standard error as JSON and exits with 1. The MCP server returns the same entries as a tool error.

```json
{
  "errors": [
    {
      "code": "spec_format",
      "message": "Write \"rejected\" in \"output\".",
      "location": "output",
      "line": 13
    }
  ]
}
```

| Field | Value |
| --- | --- |
| `code` | `spec_format` for a file that breaks this format; `rule_conflict` for rules that contradict each other |
| `message` | What to write at that place |
| `location` | The position in the file, such as `input.body.age.schema.minimum` or `rules[0].when.plan` |
| `line` | The line number in the file, starting at 1 |
