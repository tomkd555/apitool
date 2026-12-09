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
- [Handlers](#handlers)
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
| `summary` | no | A short title of the endpoint for the documents |
| `description` | no | A longer text about the endpoint for the documents |
| `tags` | no | The tags that group the endpoint in the documents |
| `deprecated` | no | `true` or `false`: whether the endpoint is deprecated |
| `security` | no | The security schemes that grant access to the endpoint |
| `servers` | no | The URLs of the servers that offer the endpoint |
| `requestContentType` | no | The form of the request body: `application/json`, which is the default, `application/x-www-form-urlencoded`, `multipart/form-data` or `application/octet-stream` |
| `combination` | no | `2` or `3`; the default is `2` |
| `language` | no | `typescript`, `python` or `java`: the language of the generated code |
| `platform` | no | `aws-lambda`, `azure-functions` or `google-cloud-functions`: the platform of the generated handler |
| `definitions` | no | The schemas that the file names and refers to with `$ref` |
| `input` | no | The input items, grouped by location |
| `rules` | no | The conditions between input items |
| `output` | yes | The responses of the endpoint |

### `endpoint`

An identifier that matches `^[a-z][a-z0-9]*(\.[a-z0-9]+)*$`: it starts with a lower-case letter, and its parts of lower-case letters and digits are separated by single dots. `users.create` and `orders.update` are valid. `Users.create`, `users..create` and `users.` are errors.

The spec file and the generated files take their names from this identifier, and the OpenAPI document uses it as the `operationId`.

### `method`

An HTTP method in upper case, one of:

```text
GET  PUT  POST  DELETE  OPTIONS  HEAD  PATCH  TRACE  QUERY
```

`QUERY` is a method of OpenAPI 3.2. When a registered endpoint has it, `export-openapi` writes the document as OpenAPI 3.2.0.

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

### `summary`, `description`, `tags` and `deprecated`

These keys describe the endpoint in the OpenAPI and Markdown documents. The generated code is the same with and without them.

```yaml
summary: Read a record
description: Returns the record that has the id of the path.
tags: [records]
deprecated: true
```

| Key | Value |
| --- | --- |
| `summary` | A string of at least one character |
| `description` | A string of at least one character. The OpenAPI document writes it before the pattern table of the operation. |
| `tags` | A list of one or more strings of at least one character that differ from each other |
| `deprecated` | `true` or `false` |

### `security`

`security` lists the security schemes that grant access to the endpoint. A request needs one of them, as in the `security` of an OpenAPI operation. The key describes the endpoint in the documents, and the generated code is the same with and without it.

```yaml
security:
  - id: oauth
    type: oauth2
    flows:
      authorizationCode:
        authorizationUrl: https://auth.example.com/authorize
        tokenUrl: https://auth.example.com/token
        scopes:
          records.read: Read the records
    scopes: [records.read]
  - id: api_key
    type: apiKey
    in: header
    name: X-API-Key
```

A scheme has an `id` and a `type`. The documents refer to the scheme by its `id`. It holds letters, digits, `.`, `-` and `_`, and the ids of one spec differ from each other. The other keys depend on the `type`:

| `type` | Keys |
| --- | --- |
| `apiKey` | `in`: `header`, `query` or `cookie`. `name`: the name of the header, the query parameter or the cookie. |
| `http` | `scheme`: `basic` or `bearer`. `bearerFormat`, optional and for `bearer`: a hint about the format of the token, such as `JWT`. |
| `oauth2` | `flows`: one or more flows, as OpenAPI writes them. `scopes`, optional: the scopes that the endpoint requires. |
| `openIdConnect` | `openIdConnectUrl`: the URL of the discovery document. `scopes`, optional: the scopes that the endpoint requires. |

The flows of an `oauth2` scheme are `implicit`, `password`, `clientCredentials` and `authorizationCode`. A flow has these keys:

| Key | Flows | Value |
| --- | --- | --- |
| `authorizationUrl` | `implicit`, `authorizationCode` | Required: a string of at least one character |
| `tokenUrl` | `password`, `clientCredentials`, `authorizationCode` | Required: a string of at least one character |
| `refreshUrl` | Every flow | Optional: a string of at least one character |
| `scopes` | Every flow | Required: a mapping from each scope that the flow offers to its description, or `{}` for a flow without scopes |

Each scope under the `scopes` of an `oauth2` scheme is a scope that one of its flows offers.

`export-openapi` writes each scheme once under `components.securitySchemes`, and the `security` of the operation holds the schemes of the endpoint with their scopes. It fails when two endpoints define one `id` in different ways.

### `servers`

`servers` lists the URLs of the servers that offer the endpoint. The key goes to the documents, and the generated code is the same with and without it.

```yaml
servers:
  - https://api.example.com/v1
  - https://sandbox.example.com/v1
```

- The value is a list of one or more strings that differ from each other. A URL with white space, `{` or `}` is an error.
- `export-openapi` writes the URLs of all registered endpoints under `servers` of the OpenAPI document. Each URL appears once, in the order of the endpoints.
- The Markdown document lists the URLs of an endpoint in the section of that endpoint.

### `requestContentType`

The form of the request body. The default is `application/json`. The other values are these 3:

- `application/x-www-form-urlencoded`
- `multipart/form-data`
- `application/octet-stream`

A handler reads the body in the form of the value, and the validation code judges the same input under each value. A spec with this key has `body` under `input`.

```yaml
requestContentType: application/x-www-form-urlencoded
```

**Form text.** With `application/x-www-form-urlencoded`, a handler reads the body by this decoding rule:

| Part | Rule |
| --- | --- |
| Pairs | The text splits at `&`, and a pair splits at its first `=`. An empty part is left out. |
| Characters | `+` is a space, and a percent sequence is then read as UTF-8. |
| `a=1` | The field `a` |
| `a[b]=1` | The property `b` of the object `a` |
| `a[]=1` | The next element of the array `a` |
| `a[0][b]=1` | The property `b` of element 0 of the array `a` |

A text is read by the schema at its place. Under a schema of the type `string` the text stays as received, and so does the text of a field or a property that the spec doesn't declare. Under a schema of another type the text is read as JSON, so `amount=5` gives the number `5` for an integer item.

The rule cannot read these bodies, and the handler then answers as for a JSON body that fails to parse:

- a percent sequence that is broken or holds bytes outside UTF-8
- a place written twice, such as `a=1&a=2`
- a place written in two ways, such as `a=1&a[b]=2` or `a[b]=1&a[]=2`
- array indices with a gap, such as `a[1]=1` without `a[0]`

A name outside the bracket form, such as `a[b`, is a field with that whole name. A form body has no text for `null`, an empty array, an empty object, and a property name that is empty, that is a number or that holds `[` or `]`.

**Parts.** With `multipart/form-data`, each item under `body` is a part of the body, under the name of the item.

```yaml
requestContentType: multipart/form-data
input:
  body:
    file:
      required: true
      schema: { type: string, format: binary }
    title:
      required: true
      schema: { type: string }
    tags:
      required: false
      schema: { type: array, items: { type: string } }
```

- An item of bytes has the schema `{ type: string, format: binary }`, written without other keywords and without `nullable`. The validator input holds the bytes of its part as Base64 text.
- The content of another part is read as UTF-8 text by the schema of its item. Under the type `string` the text stays as received, and under another type it is read as JSON.
- An array item takes one element from each part of its name, in the order of the parts. Its `items` schema reads each part.
- A part whose name matches no item is left out.
- The item `$root` is an error in such a spec, and so is a header item named `Content-Type`.

A handler reads the body by this rule:

| Part | Rule |
| --- | --- |
| Boundary | The parameter `boundary` of the request header `Content-Type`, whose type is `multipart/form-data`. The type and the parameter name match without regard to case, and quotes around the boundary are removed. |
| Boundary line | A line that holds `--` and the boundary. The lines of the body end with CR LF. |
| Parts | A part starts after a boundary line and ends before the next one. The text before the first boundary line is left out, and so is the text after the boundary line that ends with `--`. |
| Headers of a part | The lines up to the first empty line. The first header `Content-Disposition` names `form-data` and holds the name of the part as `name="..."`. Its other parameters, such as `filename`, and the other headers are left out. |
| Content | The bytes after the empty line, up to the line end before the next boundary line |

The rule cannot read these bodies, and the handler then answers as for a JSON body that fails to parse:

- a request without the header `Content-Type`, with another type or without a boundary
- a request without a body, and a body without the boundary line that ends with `--`
- a boundary line with other text after the boundary
- a part without the header `Content-Disposition`, with another disposition than `form-data` or without a name in quotes
- a second part for an item of another type than array
- a part of text, or a name, whose bytes are no UTF-8 text

**Bytes.** With `application/octet-stream`, the body is bytes. The spec has the item [`$root`](#input) with the schema `{ type: string, format: binary }`, and the validator input holds the bytes as Base64 text under `body`. A request without a body, or with an empty one, has no `body`.

```yaml
requestContentType: application/octet-stream
input:
  body:
    $root:
      required: true
      schema: { type: string, format: binary }
```

### `combination`

The strength of the combination tests. With `2`, the generated test patterns hold every pair of values of two input items; with `3`, every triple of values of three items. The values combined are the valid test values of each item directly under a location and, for an optional item, its absence. A combination that the `rules` exclude is left out.

### `language`

The language that `generate-stubs`, `generate-tests` and `verify` write or compare: `typescript`, `python` or `java`.

```yaml
language: python
```

The `lang` argument (`--lang` in the CLI) wins over this key. When the argument and the key are both absent, the three operations fail with the `argument` error `Specify one of typescript, python, java for the argument "lang".`

Any other value is a `spec_format` error with the message `Write one of typescript, python and java for "language".`

### `platform`

The serverless platform of the generated [handler](#handlers). `aws-lambda` stands for AWS Lambda and `azure-functions` for Azure Functions. `google-cloud-functions` stands for Google Cloud Run functions.

```yaml
platform: aws-lambda
```

With a platform, `generate-stubs` also writes the [handler](#handlers) and the file that you edit: the [starter file](#the-starter-file-and-the-service-file) in TypeScript, the service file in Python and Java. `generate-tests` also writes the handler tests and the request case file. `verify` also compares the handler, its tests and the request case file. The `platform` argument (`--platform` in the CLI) wins over this key. When neither the argument nor the key specifies a platform, the operations write the validation code and the tests alone.

A spec with `platform` must also meet the conditions under [Specs that cannot have a handler](#specs-that-cannot-have-a-handler), and the key changes the [OpenAPI output](#openapi-output) of array and object parameters.

Any other value is a `spec_format` error with the message `Write one of aws-lambda, azure-functions and google-cloud-functions for "platform".`

## `input`

`input` maps a location to its items. The locations are `path`, `query`, `header`, `cookie` and `body`. A location maps an item name to an item definition, and a location with no items is written as `{}`.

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
| `description` | no | A text of one or more characters that describes the item |
| `deprecated` | no | `true` for an item that callers should stop sending |
| `style` | no | For an item under `query`: the written form of an array or an object. See [Styles of a query item](#styles-of-a-query-item). |

`description` and `deprecated` go to the documents, as the [keys for the documents](#keys-for-the-documents) of a schema do. For an item outside `body`, `export-openapi` writes them on the parameter. For an item under `body`, it writes them on the property of the body schema. Such an item therefore takes each of the two keys in one place, either on the item or on its schema.

An item under `cookie` is one cookie of the request. Its schema has the type `string`, `integer`, `number` or `boolean`. A spec with the location `cookie` writes the cookies as items of that location, and a `header` item named `Cookie` is an error in it.

```yaml
input:
  cookie:
    session:
      required: true
      schema: { type: string, minLength: 1 }
```

An item named `$root` under `body` stands for the whole body. Its schema judges the body value, whatever its JSON type, and the reasons use the name, as in `minItems:$root` and `required:$root[].name`.

```yaml
input:
  body:
    $root:
      required: true
      schema: { type: array, minItems: 1, items: { type: object } }
```

- `$root` is the one item under `body`, and its `required` is `true`.
- The name `$root` is an error under another location, and so is a `$root` with the `requestContentType` of a form.
- `$root` is an error in the `when` of a rule.
- The validator input holds the value of the item under `body` itself, as in `{ "body": [{ "name": "a" }] }`. An input without `body` is rejected with `required:$root`.
- `export-openapi` writes the schema of the item as the schema of the request body.

### Styles of a query item

`style` chooses how a request writes a query item of the type array or object. The validation code is the same for every style.

| `style` | Schema of the item | Written form |
| --- | --- | --- |
| `json` | Any schema | JSON text, such as `ids=[1,2]` in percent sequences. This is the default. |
| `form` | An array of strings, integers, numbers or booleans | One pair for each element: `ids=1&ids=2` |
| `csv` | An array of strings, integers, numbers or booleans | The elements between commas: `ids=1,2`. An empty text is an empty array, and every comma ends an element. |
| `deepObject` | An object or an array | Brackets after the item name, by the decoding rule of [`requestContentType`](#requestcontenttype): `filter[status]=open` and `expand[]=a` |

An element is read by its schema, as an item is: a string stays as received, and a value of another type is read as JSON. A pair under the item name alone, such as `filter=null`, is read as JSON by the schema of the item. When the decoding rule cannot read the pairs of a `deepObject` item, the item takes the first of their texts, which its schema rejects.

### Names

These rules apply to item names and to the property names of object schemas under `input`:

- A name has at least one character.
- An item name holds none of `.`, `[`, `]` and `:`. Generated reasons build on these characters, as in `minLength:tags[]` and `required:address.city`.
- A property name may hold these 4 characters. A reason then writes the name in brackets and quotes, as in `required:value["@odata.type"]`.
- An item name is unique in the whole file, across all locations. `rules` refer to an item by its name alone.

A name also differs from the names every JavaScript object inherits:

```text
constructor  hasOwnProperty  isPrototypeOf  propertyIsEnumerable
toLocaleString  toString  valueOf  __proto__
__defineGetter__  __defineSetter__  __lookupGetter__  __lookupSetter__
```

Hyphens, spaces and upper-case letters are valid, as in `X-Request-Date` and `free text`.

## Schemas

A schema is a mapping with a `type` and the keywords of that type. The keywords follow JSON Schema, and the set is limited to this table and the keys of the three sections after it. Any other keyword, such as `contains`, is an error.

| `type` | Keywords |
| --- | --- |
| `string` | `minLength`, `maxLength`, `enum`, `pattern`, `format`, `const` |
| `integer` | `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `multipleOf`, `enum`, `format`, `const` |
| `number` | `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `multipleOf`, `enum`, `format`, `const` |
| `boolean` | `const` |
| `array` | `items`, `minItems`, `maxItems`, `uniqueItems` |
| `object` | `properties`, `required`, `additionalProperties`, `patternProperties`, `minProperties`, `maxProperties` |
| `any` | none |

Schemas nest to any depth through `items` and `properties`. A schema is also written as a `$ref` to one of the [definitions](#definitions-and-ref) of the file, or as [`allOf`](#allof), [`anyOf` or `oneOf`](#anyof-and-oneof), or [`not`](#not).

### `title`

A schema of every type also takes the optional keyword `title`, the logical name of what the schema describes. An item, a property, an array element and a response can each have one. It is a string of one or more characters.

```yaml
age:
  required: true
  schema: { type: integer, title: Age, minimum: 18, maximum: 120 }
```

`export-openapi` writes `title` into the schema of the OpenAPI document and into the `Title` column of the item table of the Markdown document. A `title` changes neither the validation code nor the generated tests.

### Keys for the documents

A schema of every type takes the optional keys below. They go to the documents, and the verdict of a value is the same with and without them.

| Key | Value |
| --- | --- |
| `description` | A text of one or more characters |
| `default` | The value a server uses for a missing item. It is valid under the schema. |
| `example` | A sample value. It is valid under the schema. |
| `deprecated` | `true` or `false` |
| `readOnly` | `true` for a value that a server sends and a client leaves out |
| `writeOnly` | `true` for a value that a client sends and a server leaves out of its responses |

```yaml
limit:
  required: false
  schema: { type: integer, minimum: 1, maximum: 100, default: 20, description: The number of rows on a page }
```

- One schema takes `readOnly: true` or `writeOnly: true`, and both together are an error.
- `export-openapi` writes `example` as a member of `examples`, the keyword of OpenAPI 3.1. The other keys keep their names.
- The Markdown document shows `default`, `example`, `deprecated`, `readOnly` and `writeOnly` in the `Values` column. A spec with a `description` gets a `Description` column in its item table.
- The validators read none of these keys. A validator leaves a missing item missing, and the caller applies `default`.

### `nullable`

A schema of every type takes `nullable: true`. The value `null` is then valid, beside the values of the `type`.

```yaml
middle_name:
  required: true
  schema: { type: string, minLength: 1, nullable: true }
```

- A required item with `nullable: true` accepts `null` and rejects an input without its key.
- An `enum` holds strings or numbers. For a list that also takes `null`, write `nullable: true` beside the `enum`.
- `default` and `example` of a nullable schema take `null`.
- `export-openapi` writes a nullable schema with two types, as in `type: [string, "null"]`. A nullable `enum` gets `null` as one more member there.

### `string`

A string schema takes the keywords of the table below, alone or together. The validators accept a string that meets each keyword of the schema, and any string under a schema with no keyword.

| Keyword | Value |
| --- | --- |
| `minLength`, `maxLength` | Integers from 0 to 9007199254740991, with `minLength` at most `maxLength`. The length counts Unicode code points: `😀` has length 1. |
| `enum` | A list of one or more distinct strings. The value must equal one member exactly, including its case. |
| `pattern` | A regular expression in the subset under [Patterns](#patterns) |
| `format` | A string of one or more characters. The validators check `date`, `date-time` and `uuid`. |
| `const` | A string. The value must equal it exactly, including its case. |

Quote an `enum` member that YAML would read as another type, such as `"1"`, `"true"` and `"null"`.

In a schema under `input`, `maxLength: 0` needs `minLength: 0` beside it.

These rules hold for a schema with several keywords:

- Each member of `enum` meets the other keywords of the schema, and so does the `const`.
- A schema takes `enum` or `const`, and both together are an error.
- In a schema under `input`, the `valid` string of `examples` meets the other keywords too.
- A schema under `input` leaves at least one valid string: `{ type: string, format: date, maxLength: 9 }` is an error.
- A rejected value has the reason of the first keyword it breaks. The order is `minLength`, `maxLength`, `enum`, `pattern` and `format`, then `const`.

```yaml
code:
  required: true
  schema: { type: string, minLength: 2, maxLength: 4, pattern: "^[a-z]+$" }
  examples: { valid: ab, invalid: A1 }
```

A `format` outside the three checked ones, such as `email` or `uri`, is a note for the documents. The validators accept any string under it, and the Markdown document marks it as `not validated`.

The checked formats:

| `format` | Accepted strings |
| --- | --- |
| `date` | `YYYY-MM-DD` for a date that exists in the calendar. `2000-02-29` is valid. `2001-02-29` and `2000-04-31` are rejected. |
| `date-time` | `YYYY-MM-DDThh:mm:ss` with an optional fraction of 1 to 9 digits, followed by `Z` or by an offset written `+hh:mm` or `-hh:mm`. `T` and `Z` are upper case. The hour and the offset hour are at most 23. The minute, the second and the offset minute are at most 59. `2000-01-01T23:59:59.123+09:00` is valid. A value without seconds or without an offset is rejected. |
| `uuid` | Hexadecimal digits in either case, in hyphen-joined groups of 8, 4, 4, 4 and 12 |

A string value with a surrogate outside a pair violates `type` under every string schema.

### `integer` and `number`

An `integer` value is a number with no fraction whose absolute value is at most 9007199254740991. With `format: int64`, it is an integer from -9223372036854775808 to 9223372036854775807. A `number` value is any finite number.

| Keyword | Value |
| --- | --- |
| `minimum`, `maximum` | The bound; the bound itself is valid |
| `exclusiveMinimum`, `exclusiveMaximum` | The bound; the bound itself is rejected |
| `multipleOf` | A value above 0. The value under test must be a multiple of it. |
| `enum` | A list of one or more distinct numbers. The value must equal one member. `2` and `2.0` are the same number. |
| `format` | A string of one or more characters, such as `int32` or `double`. It is a note for the documents. The one exception is `int64` on an `integer`, which widens the range of the value. |
| `const` | A number. The value must equal it. `2` and `2.0` are the same number. |

- A schema takes one lower bound and one upper bound: `minimum` and `exclusiveMinimum` exclude each other, and so do `maximum` and `exclusiveMaximum`. The lower bound is at most the upper bound.
- Write bounds and `multipleOf` in decimal notation, such as `18`, `-1.5` and `1e3`. `0x10`, `.inf` and `.nan` are errors.
- For `integer`, each bound and `multipleOf` is an integer with an absolute value of at most 9007199254740991.
- With `format: int64`, a bound, a member of `enum` and the `const` are integers from -9223372036854775808 to 9223372036854775807. `multipleOf` keeps the limit of 9007199254740991.
- The generated code holds an integer of the format `int64` as a `bigint` in TypeScript, an `int` in Python and a `Long` in Java, and reads and writes it in JSON text with every digit. In TypeScript, the generated code of a spec with such an integer needs Node.js 22 or later.
- For `number`, each bound and `multipleOf` is written with at most 15 digits, counted from its first non-zero digit to its last one, and `multipleOf` has at most 6 decimal places.
- With `multipleOf`, every bound is itself a multiple of it: `{ type: integer, minimum: 1, multipleOf: 5 }` is an error.
- A schema under `input` leaves at least one valid value: `{ type: integer, exclusiveMinimum: 0, exclusiveMaximum: 1 }` is an error.
- Each member of `enum` meets the other keywords of the schema. A member of an `integer` schema is an integer.
- The `const` meets the other keywords of the schema and is written as a bound is. A schema takes `enum` or `const`, and both together are an error.
- A value other than the `const` is rejected with the reason `const:<name>`. A reason of another keyword of the schema comes first.

`multipleOf` is judged in exact decimal arithmetic on the shortest decimal form of the value. With `multipleOf: 0.1`, the value `0.3` is valid and `0.15` is rejected.

### `boolean`

The values are `true` and `false`. The number `1` and the string `"true"` violate `type`.

The keyword `const` takes `true` or `false`. The other value is then rejected with the reason `const:<name>`.

```yaml
agreed:
  required: true
  schema: { type: boolean, const: true }
```

With `nullable: true` beside a `const` of any type, `null` is valid too. `export-openapi` writes such a schema with an `enum` of the value and `null`.

The generated code gives a `const` a literal type in TypeScript, and in Python for a string. A `const` of another type in Python, and each `const` in Java, keeps the type of its schema.

### `array`

| Keyword | Required | Value |
| --- | --- | --- |
| `items` | yes | The schema of every element |
| `minItems`, `maxItems` | no | Integers from 0 to 9007199254740991, with `minItems` at most `maxItems` |
| `uniqueItems` | no | `true` rejects an array with two equal elements. `false` is the default. |

In a schema under `input`, `maxItems` is at least 1.

`uniqueItems: true` is for an array whose `items` has the type `string`, `integer`, `number` or `boolean`. On an array of arrays or of objects it is an error.

- Numbers are compared by value: `1` equals `1.0`, `100` equals `1e2`, and `0` equals `-0`.
- Strings are compared by their code points, so `a` and `A` differ.
- With nullable `items`, one `null` equals another.
- An array with two equal elements is rejected with the reason `uniqueItems:<name>`. A reason of an element or of `minItems` and `maxItems` comes first.
- In a schema under `input`, the `items` have at least `minItems` distinct values: `{ type: array, items: { type: boolean }, uniqueItems: true, minItems: 3 }` is an error.

### `object`

| Keyword | Required | Value |
| --- | --- | --- |
| `properties` | no | A mapping from a property name to its schema |
| `required` | no | A list of property names that must be present. Each name is a key of `properties` and appears once. |
| `additionalProperties` | no | `true`, `false` or a schema for the properties that `properties` leaves out. `true` is the default. |
| `patternProperties` | no | A mapping from a pattern to a schema, for the properties outside `properties` whose name matches the pattern |
| `minProperties`, `maxProperties` | no | Integers from 0 to 9007199254740991, with `minProperties` at most `maxProperties`. They bound the number of properties of a value. |

A property outside `required` is optional. `additionalProperties` decides the verdict of a property that `properties` leaves out:

| `additionalProperties` | A property outside `properties` |
| --- | --- |
| `true`, or no key | The validators ignore it. |
| `false` | It is rejected with the reason `additionalProperties:<name>`, where the name is the one of the object. |
| a schema | It is judged by that schema. A value that fails has the reason of its keyword and its key, as in `minLength:labels.env`. |

An object with a schema there and without `properties` is a map from a key to a value of that schema:

```yaml
labels:
  required: false
  schema:
    type: object
    additionalProperties: { type: string, minLength: 1, maxLength: 63 }
```

- The validators leave the key `__proto__` out of the properties that the schema judges, because Zod leaves it out of an object. A value under that key is accepted, and a handler passes the object on without it. The other names of JavaScript objects, such as `constructor`, are keys like the rest.
- In a schema under `input`, a `pattern` of that schema has its `examples` inside the schema.
- The generated code holds these properties as the remaining keys of the object in TypeScript, as a `dict` field in Python and as a `Map` component in Java.
- In Java, the `Map` component of a response record has the name `additionalProperties`. A Jackson mapper that reads such a record from JSON binds a key of that name to the component itself.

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

`minProperties` and `maxProperties` count every property of the value. A property outside `properties` counts too, and so does the key `__proto__`.

```yaml
changes:
  required: true
  schema:
    type: object
    minProperties: 1
    properties:
      name: { type: string }
      size: { type: integer }
```

- An object with fewer properties than `minProperties` is rejected with the reason `minProperties:<name>`. One with more than `maxProperties` has the reason `maxProperties:<name>`. Both come before a reason of a property.
- In a schema under `input`, `maxProperties` is at least the number of required properties. Where the schema has an optional property, it is at least one more.
- A schema under `input` leaves at least one valid object. With `additionalProperties: false`, a `minProperties` above the number of `properties` is an error.

A pattern of `patternProperties` is a regular expression in the subset under [Patterns](#patterns). It matches a name that holds a match at any place, as the `pattern` of a string does.

```yaml
attributes:
  required: false
  schema:
    type: object
    additionalProperties: false
    patternProperties:
      "^x-": { type: string, minLength: 1 }
```

- A value under a matching name is judged by the schema of the pattern. A value that fails has the reason of its keyword and its key, as in `minLength:attributes.x-id`.
- A name that 2 patterns match is judged by both schemas, in file order.
- `additionalProperties` decides the verdict of a name that `properties` leaves out and no pattern matches.
- A pattern that matches a name of `properties` is an error. So is a pattern that the empty name alone matches.
- The patterns leave some names to `additionalProperties`. Patterns that match every name, such as `.*`, are an error.
- The validators judge the key `__proto__` as a name outside the patterns.
- In a schema under `input`, a `pattern` of a schema under `patternProperties` has its `examples` inside that schema.
- An item of the style `deepObject` and a field of a form body take a schema without `patternProperties`.
- In TypeScript, the generated code holds the properties that matched a pattern as the remaining keys of the object, beside its other properties outside `properties`. Python holds a `dict` field for each pattern, named `pattern_1`, `pattern_2` and so on. Java holds one `Map` component named `patternProperties`, which also takes the properties that a schema of `additionalProperties` judged.
- In Java, the validator of the input checks `patternProperties`, `minProperties` and `maxProperties`. A record of a response holds its properties as given, and the generated tests give it the values that meet these keywords.

### `any`

A schema with `type: any` accepts a JSON value of each type, from a string or `null` to an array or an object. It takes the [keys for the documents](#keys-for-the-documents) alone, and `nullable` is an error because `null` is already a value.

```yaml
metadata:
  required: false
  schema: { type: any, description: Data that the server stores as it is }
```

- A required item or property of the type `any` accepts `null` and rejects an input without its key.
- An item of the type `any` is an error in the `when`, the `require` and the `forbid` of a rule.
- `export-openapi` writes the schema without a `type`.
- The generated code holds the value as `unknown` in TypeScript, as `Any` in Python and as a `JsonNode` in Java.

### Definitions and `$ref`

`definitions` at the top level gives names to schemas, and a schema written as `$ref` takes the schema of that name. One definition serves any number of items, properties and responses.

```yaml
definitions:
  Code:
    type: string
    pattern: "^[A-Z]{3}$"
    examples: { valid: ABC, invalid: abc }
  Folder:
    type: object
    required: [name]
    properties:
      name: { type: string, minLength: 1 }
      children:
        type: array
        items: { $ref: "#/definitions/Folder" }
input:
  query:
    code:
      required: false
      schema: { $ref: "#/definitions/Code" }
  body:
    folder:
      required: true
      schema: { $ref: "#/definitions/Folder", description: The folder to store }
```

- The name of a definition starts with an upper-case letter and holds letters and digits: it matches `^[A-Z][A-Za-z0-9]*$`.
- `$ref` is written as `"#/definitions/<Name>"` with the name of a definition of the same file. A name that `definitions` lacks is an error.
- Beside `$ref`, a schema takes `nullable` and the [keys for the documents](#keys-for-the-documents). Any other key is an error.
- A string definition with a `pattern` holds its `examples` inside the definition.
- A value is judged by the schema of the definition. A reason holds the name of the place that refers to it, such as `minLength:folder.name`.
- `export-openapi` writes the definitions under `components.schemas` and a `$ref` as `#/components/schemas/<Name>`. It reports an error when the schemas of one name differ between spec files.

In the generated code, each definition is written once under its name:

| Language | A definition of the type `object` | A definition of another type |
| --- | --- | --- |
| TypeScript | A constant and a type | A constant and a type |
| Python | A model class | A type alias |
| Java | A record | The method that reads the value. Java has no alias for a type. Such a definition that refers to itself is a record with the one component `value`. |

A definition may refer to itself. `Folder` does so directly, and a definition may also lead back to itself through other definitions. These rules hold for such a definition:

- A definition needs a value of finite size. It is an error when the definition leads back to itself through required properties alone, or through an array with a `minItems` of 1 or more.
- The test patterns follow a definition down to its second use on one way from an item. The second `Folder` inside a `Folder` has patterns of its own, and a third has none.
- The value of an item whose schema holds such a definition has 100 levels of arrays and objects at most, where a scalar has 0 levels and `[]` and `{}` have 1. Before the schema judges a value, a validator rejects one of more levels with the reason `depth:<name>`, and `<name>` is the item.
- The test patterns hold the row `value:<name>:levels-100` with an accepted value of 100 levels and the row `value:<name>:levels-101` with a rejected value of 101 levels.

### `allOf`

A schema written as `allOf` holds a list of 2 or more object schemas. It accepts a value that each member of the list accepts. `allOf` stands in place of `type`.

```yaml
definitions:
  Animal:
    type: object
    required: [id]
    properties:
      id: { type: integer, minimum: 1 }
  Dog:
    allOf:
      - { $ref: "#/definitions/Animal" }
      - type: object
        required: [name]
        properties:
          name: { type: string, minLength: 1 }
```

- A member is a schema of the type `object`, a `$ref` to such a schema, or a schema written as `allOf`.
- The property names of the members differ from each other. A property name in 2 members is an error.
- `nullable` and the [keys for the documents](#keys-for-the-documents) stand beside `allOf`. A member takes none of these keys, and each of them is an error there:
  - `nullable`
  - `additionalProperties`
  - `patternProperties`
  - `minProperties`
  - `maxProperties`
- apitool judges the value as one object with the properties and the required names of every member. A rejected value has the reason of the first member that rejects it, in the order of the list, such as `required:dog.name`.
- The generated code has one data type with the properties of every member, and `export-openapi` writes the members under `allOf`.

### `anyOf` and `oneOf`

A schema written as `anyOf` or `oneOf` holds a list of 2 or more schemas, in place of `type`. `anyOf` accepts a value that at least one member accepts, and `oneOf` accepts a value that exactly one member accepts.

```yaml
contact:
  required: false
  schema:
    anyOf:
      - { type: string, minLength: 3 }
      - { type: integer, minimum: 1 }
    nullable: true
```

- `nullable` and the [keys for the documents](#keys-for-the-documents) stand beside the list. With `nullable: true`, the schema accepts `null` before it judges a member.
- A rejected value has the reason `anyOf:<name>` or `oneOf:<name>`.
- The validators judge the members in the order of the list. `anyOf` stops at the first member that accepts, and `oneOf` stops at the second.
- A member of a `oneOf` needs a test value that this member alone accepts. A member whose test values all meet another member is an error, as an `integer` beside a `number` is. Add a `discriminator`, or a required property that the other members lack.
- A query, path or header item with one of these forms is read as JSON text, and text that fails to parse as JSON stays text. `ref=1` is therefore the number 1.
- A form field and an item of the style `deepObject` take a schema without these forms, and so does an item in the `when` of a rule.

The test patterns hold these rows for an item or a property with one of the forms.

| Row | Value | Expected |
| --- | --- | --- |
| `value:<name>:member-<n>` | A valid value of member `n` that the schema accepts | Accepted |
| `value:<name>:member-<n>:<kind>` | A further test value of member `n` | The verdict of the schema for that value |
| `value:<name>:member-<n>.<property>:<kind>` | A test value of a property or an element inside member `n` | The verdict of the schema for that value |
| `value:<name>:no-member` | The first of `"x"`, `0`, `true`, `[]` and `{}` that the members all reject | Rejected |
| `value:<name>:two-members` | For `oneOf`, the first test value of a member that 2 members accept | Rejected |

In the generated code, a callback receives the value of the member that accepted it:

| Language | Data type of the value | How a callback tells the members apart |
| --- | --- | --- |
| TypeScript | The union of the data types of the members | The property of the `discriminator`, or a check such as `typeof` |
| Python | The union of the data types of the members | `isinstance` or `match` |
| Java | A sealed interface | `switch` with a pattern for each record |

In Java, the interface has the name of the definition where the schema is a definition. Elsewhere it has the name that a nested record has, from the item and the property. A member that is a `$ref` to a definition of the type `object` is the record of that definition. Each other member is a record `Member<n>` inside the interface, where `<n>` is the place of the member in the list, from 1. A member of another type than `object` has the one component `value` there.

### `discriminator`

Beside `oneOf`, `discriminator` selects the member that judges a value by the text of one property.

```yaml
source:
  required: true
  schema:
    oneOf:
      - { $ref: "#/definitions/Card" }
      - { $ref: "#/definitions/Bank" }
    discriminator:
      propertyName: kind
      mapping: { card: "#/definitions/Card", bank: "#/definitions/Bank" }
```

- `propertyName` is the name of the property, and `mapping` leads from a text to the `$ref` of a member.
- A member is a `$ref` alone to a definition of the type `object`. In that definition the property is required, has the type `string` and accepts its keys of `mapping`.
- `mapping` covers the members exactly: each member is the value of at least one key, and each value is the `$ref` of a member.
- The member of the key alone judges the value, and a rejected value has the reason of that member, such as `minLength:source.number`.
- A value without the property, a text outside `mapping` and a value of another type than `object` are rejected with `discriminator:<name>`.

The test patterns hold the row `value:<name>:mapped-<key>` for each key, with the base value of its member. The row `value:<name>:not-mapped` holds the text `__invalid__` in the property, and `value:<name>:no-property` leaves the property out. Both rows take the base value of the first member, and each further member has the same 2 rows under `not-mapped:member-<n>` and `no-property:member-<n>`. The properties of the members have rows of their own under the name of the item, such as `value:source.number:min-1`.

### `not`

A schema written as `not` accepts a value of any type that fails the schema under the key. A value that meets that schema is rejected with the reason `not:<name>`.

```yaml
reference:
  required: false
  schema: { not: { type: string, enum: [none, unknown] } }
```

- The schema takes `not` and the [keys for the documents](#keys-for-the-documents). `type` and `nullable` beside `not` are errors.
- `null` is judged as the other values are. It is valid where the schema under `not` rejects it, and `nullable: true` in that schema rejects it.
- In a schema under `input`, a `pattern` under `not` has its `examples` inside its schema.
- A schema under `input` leaves a valid value among the test values: `{ not: { type: any } }` is an error.
- A schema under `not` that leads back to itself through a `$ref` is an error.
- An item of the style `deepObject` and a field of a form body take a schema without `not`.
- An item written as `not` is an error in the `when` of a rule.
- `export-openapi` writes the schema with the keyword `not`.
- The generated code holds the value as it holds a value of the type [`any`](#any). In Java, the validator of the input checks `not`, and a record of a response holds the value as given.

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
| `when` | yes | A mapping from an item name to a value or to `{ present: true }` or `{ present: false }`, with at least one entry |
| `require` | one of the two | A list of optional items that must be specified |
| `forbid` | one of the two | A list of optional items that must be left out |
| `response` | no | The response for an input that breaks this rule, with the keys of a response under [`output`](#output). Its `status` is an integer. The default is `output.rejected`. |

- A rule applies to an input in which every item of `when` is specified and equals the value written for it. When one of them is left out or has another value, the input meets the rule.
- An item in `when` has the type `string`, `integer`, `number` or `boolean`, and its value is valid under the item's schema.
- An entry of `when` written as `{ present: true }` holds for an input that specifies the item, and `{ present: false }` for an input that leaves it out. The item of such an entry has any type.

  ```yaml
  rules:
    - id: one-way-to-name-the-customer
      when: { customer: { present: true } }
      forbid: [customer_email]
  ```

- `require` and `forbid` together name at least one item. Each of their items is optional, that is, defined with `required: false`. The same holds for an item with `present` in `when`.
- An item of `require`, of `forbid` or with `present` has a schema that rejects `null`, because the generated code holds `null` and a missing item as one state there. An item with `nullable: true`, of the type `any` or written as `not` with a schema that leaves `null` valid is an error in these places.
- An item of `when` with `nullable: true` matches its written value alone. The value `null` leaves the rule unapplied.
- An item appears once in a rule, across `when`, `require` and `forbid`.
- An input that breaks one of the rules is rejected.

The rules must leave an acceptable input for every row of the pattern table. Registration fails with a `rule_conflict` error when, for example, one rule requires an item and another rule with the same `when` forbids it.

## `output`

`output` holds the responses of the endpoint. `accepted` and `rejected` are required. Every other key adds one more response under the name of the key.

| Key | Value |
| --- | --- |
| `accepted` | The response for an accepted input |
| `rejected` | The response for a rejected input |
| A name of your own | A response that your code selects for an accepted input, such as a 404 for a record that the server lacks |

A name of your own starts with a lower-case letter, and lower-case letters, digits and `_` follow it. The generated code gives each response a type with the name of the response, so the names of one spec differ apart from `_`: `not_found` beside `notfound` is an error.

A response has these keys:

| Key | Required | Value |
| --- | --- | --- |
| `status` | yes | The HTTP status code, an integer from 100 to 599. One response under a name of your own may have the word `default` here, and your code then gives the status code. |
| `description` | no | The words for the response in the documents, a string of at least one character. The default is a text that says which response it is, such as `Response for an accepted input`. |
| `schema` | no | The [schema](#schemas) of the response body. A response without `schema` has no body. |
| `headers` | no | The headers of the response. Each header name maps to `required`, which is `true` or `false`, and to a `schema` of the type `string`, `integer`, `number` or `boolean`. |
| `contentType` | no | The content type of the body. A response with `contentType` has a `schema`. The default is `application/json`. The other values are a type that ends in `+json`, such as `application/problem+json`, and the two types `text/plain` and `application/octet-stream`. |

```yaml
output:
  accepted:
    status: 201
    headers:
      Location: { required: true, schema: { type: string } }
    schema:
      type: object
      required: [id]
      properties: { id: { type: string, format: uuid } }
  rejected:
    status: 400
    contentType: application/problem+json
    schema: { type: object }
  not_found:
    status: 404
    schema: { type: object }
  gone:
    status: 410
```

These rules apply to the responses of one spec:

- The `status` of a response under a name of your own differs from every other `status` in `output`. `accepted` and `rejected` may share one status.
- A status range such as `4XX` is an error.
- A header name holds the characters of an HTTP header name, and the header names of one response differ without regard to case.
- `content-type` as a header name is an error. The handler writes that header from `contentType`.
- A response with the `contentType` `text/plain` has a text as its body. Its `schema` has the type `string` and is written without `nullable`.
- A response with the `contentType` `application/octet-stream` has bytes as its body. Its `schema` is `{ type: string }` or `{ type: string, format: binary }`.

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
- Values keep their JSON types. The string `"5"` for an `integer` item and the string `"true"` for a `boolean` item violate `type`. The caller converts query, header and path strings before validation. A generated [handler](#handlers) does this conversion.
- `null` violates `type` for every item without `nullable: true`, an optional one included. An optional item is left out by omitting its key.
- Locations, items and properties that the spec leaves out are ignored.

A rejected input has one reason for each item that fails and one for each rule it breaks:

| Reason | Meaning |
| --- | --- |
| `required:<name>` | A required item or property is missing |
| `<keyword>:<name>` | The value violates that keyword, such as `minimum:age` or `type:plan` |
| `additionalProperties:<name>` | The object has a property outside its `properties` |
| `uniqueItems:<name>` | The array has two equal elements |
| `anyOf:<name>` | No member of the `anyOf` accepts the value |
| `oneOf:<name>` | No member of the `oneOf` accepts the value, or 2 members accept it |
| `not:<name>` | The value meets the schema under `not` |
| `discriminator:<name>` | The property of the `discriminator` selects no member |
| `depth:<name>` | The value of an item with a definition that refers to itself has more than 100 levels of arrays and objects |
| `rule:<id>` | The input breaks that rule |

A name inside an item is written with `.` for a property and `[]` for an array element: `required:address.city`, `minLength:tags[]`, `enum:lines[].sku`.

## Handlers

A handler is generated code that sits between the HTTP request of a platform and the generated validator. It builds the validator input from the request, passes it to the validator and returns one of the responses of the spec.

- In TypeScript, the handler is one module. The body of each response comes from a callback that you write. apitool also writes a [starter file](#the-starter-file-and-the-service-file) with these callbacks, and you start writing the endpoint in that file.
- In Python and Java, the handler takes the shape of the official samples of each platform. The entry file is the function that the platform loads, with the name and the signature of the sample. The validation file reads the request of the platform and validates it. For an invalid input it raises an exception that holds the reasons of [Input validation](#input-validation). The entry file answers an invalid input itself and passes a valid input to the [service file](#the-starter-file-and-the-service-file), in which you write the processing of the endpoint.

### Choosing a platform

`generate-stubs` writes the handler and the starter file or the service file beside the validation code. `generate-tests` writes the handler tests and the request case file beside the test code. `verify` compares the handler, its tests and the request case file as well. These operations take the platform from the `platform` argument (`--platform` in the CLI), or else from the [`platform`](#platform) key of the spec. The language comes from `--lang`, or else from the [`language`](#language) key.

```bash
# The spec has language: typescript and platform: aws-lambda
apitool generate-stubs --endpoint users.create --out ./generated
apitool generate-tests --endpoint users.create --out ./generated

# The arguments choose the language and the platform
apitool generate-stubs --endpoint users.create --lang python --platform azure-functions --out ./generated
```

A `platform` argument outside the three values fails with the `argument` error `Specify one of aws-lambda, azure-functions, google-cloud-functions for the argument "platform".`

### From the request to the validator input

The handler builds the input object of [Input validation](#input-validation), with one key for each location the spec declares.

- `path`, `query` and `header` each become an object with the declared items found in the request. The handler looks up a path or query item by its exact name. For a header item, the lookup ignores ASCII case, and the value is stored under the name the spec writes. An item missing from the request is left out of the object.
- An item whose schema `type` is `string` takes the text as received. An item of any other type takes the text read as JSON: `limit=5` gives the number `5`, `dry_run=true` the boolean `true`, and `tags=["a","b"]` an array. When the text of such an item fails to parse as JSON, the item takes the text itself. The validator then rejects the item for `type`. An item of the type `any`, or one written as `not`, takes that text as a string value.
- `cookie` becomes an object with the declared items found in the `Cookie` header. The handler splits the text of the header at each `;` and removes the spaces and tabs around each part. A part is split at its first `=` into a name and a text, and the handler skips a part without `=`. The handler looks up a cookie by its exact name, and a name that the header repeats takes its last text. Quotes and percent sequences in a text stay as they are.
- The Google Cloud Run functions handler takes the path items from the path of the request. The Functions Framework sends every path to the function. The handler therefore matches the path against the `path` of the spec. Each `{name}` stands for any text without `/`. The handler reads that text as percent sequences of UTF-8. A path may differ from the `path` of the spec. A text may hold a `%` without two hexadecimal digits or bytes that are no UTF-8. In both cases the handler leaves every path item out, and the validator rejects the request.
- The AWS Lambda handler takes the cookies from `cookies` in payload version 2.0 and from the header `Cookie` in version 1.0.
- A query item with a [style](#styles-of-a-query-item) is read by its style. The styles `form` and `deepObject` read every pair of the query. The AWS Lambda handler takes the pairs from `rawQueryString` in payload version 2.0 and from `multiValueQueryStringParameters` in version 1.0. The Azure Functions handlers take them from the URL of the request. The Google Cloud Run functions handlers read every query item from the query text of the request. An item without a style takes the last text of a name that the query repeats.
- `body`: a request whose body is absent, `null` or empty text gives `{}`. Other body text is read as JSON, and the value is used as it is. When the text fails to parse as JSON, the handler omits the `body` key. The validator then rejects the input with `type:body`. In a spec with a required body item, the handler omits the `body` key for a request without a body as well: the input is rejected in both forms, for the missing item or for `type:body`.
- `body` with the item `$root`: the JSON value of the body text becomes the value of `body`. The handler leaves the `body` key out for a request whose body is absent, `null` or empty text, and for text that fails to parse as JSON. The validator then rejects the input with `required:$root`.
- `body` with the [`requestContentType`](#requestcontenttype) `application/x-www-form-urlencoded`: other body text is read by the decoding rule. A body that the rule cannot read counts as text that fails to parse as JSON.
- `body` with the `requestContentType` `multipart/form-data`: the bytes of the body are read by the rule for parts. A body that the rule cannot read counts as text that fails to parse as JSON, and so does a request without a body.
- `body` with the `requestContentType` `application/octet-stream`: the Base64 text of the bytes of the body becomes the value of `body`.
- For a body of parts or of bytes, the AWS Lambda handler takes the bytes that the Base64 text holds when `isBase64Encoded` is `true`, and the bytes of the body text in UTF-8 otherwise. The Azure Functions handlers of the three languages read such a body as bytes.
- AWS Lambda: when `isBase64Encoded` is `true`, the handler first decodes the body from Base64 and then decodes the bytes as UTF-8 text. The handler decodes text in the standard Base64 alphabet with padding, whose length is a multiple of 4. Any other text, and bytes that fail to decode as UTF-8, count as text that fails to parse as JSON.
- Azure Functions: the TypeScript and Python handlers read the body as bytes and decode them as UTF-8 text. Bytes that fail to decode as UTF-8 count as text that fails to parse as JSON. The Java handler takes the body as the `String` that the Azure Functions host has decoded, and doesn't run a UTF-8 check of its own.
- Google Cloud Run functions: the handlers of the three languages read the body as bytes. A body of zero bytes is a request without a body. The handlers decode a JSON body or a form body as UTF-8 text. Bytes that fail to decode as UTF-8 count as text that fails to parse as JSON. A body of parts or of bytes is used as its bytes.

The handlers that decode bytes keep a byte order mark at the start of the body as the character U+FEFF. The JSON parsers refuse this character, so a body that starts with a byte order mark is also rejected with `type:body`.

Text nested past the parser's limit, and the values `NaN`, `Infinity` and `-Infinity`, also count as text that fails to parse as JSON.

An array or object item outside the body without a `style` is therefore sent as JSON text, such as `tags=%5B%22a%22%5D` for `["a"]` in a query string.

The AWS Lambda handler reads the fields that the events of an API Gateway REST API (payload version 1.0), an API Gateway HTTP API and a function URL (payload version 2.0) share: `pathParameters`, `queryStringParameters`, `headers`, `body` and `isBase64Encoded`. Each of them may be `null` or absent.

### The response

The status and the code that gives the body follow from the validator result:

| Result | Status | TypeScript callback | Python and Java service |
| --- | --- | --- | --- |
| The input is accepted | `output.accepted.status` | `accepted`, which receives the typed input | `handle`, which receives the typed input |
| Every item meets its schema, and the first rule that the input breaks, in the order of `rules`, has a `response` | That `response`'s `status` | The callback of that rule | The function of that rule, which receives the reasons. A rule response with neither `schema` nor `headers` has no function, and the response has no body. |
| Any other rejected input, such as one whose first broken rule has no `response` | `output.rejected.status` | `rejected` | The entry file writes the body itself when the `rejected` schema is an object with exactly one property, an array of strings: that property holds the reasons. A `rejected` response without `schema` has no body. Otherwise `rejected`, which receives the reasons. |

Every TypeScript callback also receives the request object and the context of the platform, after its own arguments. A Google Cloud Run function has no context. Its callbacks receive the request object alone. A Python or Java service function receives the typed input or the list of reasons, and no type of the platform. What a callback or a service function returns depends on the responses of the spec: a body or a reply.

The reasons are the list of [Input validation](#input-validation) in its order, such as `["minimum:age", "rule:coupon-not-for-free"]`. Python and Java give the same list for the same input.

**A body.** The callbacks and the service functions return the body of their response when all of these conditions hold:

- `output` has `accepted` and `rejected` alone.
- Every response of the spec has a `schema`, the `response` of a rule included.
- The spec has no response with `headers`.

The response then has the status of the table, the header `content-type` with the `contentType` of the response, and a body with the return value. The handler writes that value as JSON, or as the text or the bytes of the two content types below.

**A reply.** In every other spec, the callbacks and the service functions return a reply. A reply holds these parts of its response:

- the body, for a response with a `schema`
- the header values under the header names of the spec, for a response with `headers`
- the status code, for the response with the status `default`

The reply of `accepted` (`handle` in Python and Java) also names its response: `accepted`, `rejected` or a response under a name of your own. `rejected` and the callback or the function of a rule answer with their own response. The handler writes a reply by these rules:

- A response with a `schema` has the body as JSON and the header `content-type` with its `contentType`. A response without a `schema` has no body, and the handler leaves `content-type` out. For such a response, the AWS Lambda handler returns `""` as `body`. The Azure Functions and Google Cloud Run functions handlers return a response without a body. In Python, the `azure-functions` library then adds the header `content-type: text/plain; charset=utf-8` to it.
- For a response of `text/plain`, the callback or the service function returns the text. In Java, it returns the record of the response, whose component `value` holds the text. The handler writes the text as the body in UTF-8, with the header `content-type: text/plain; charset=utf-8`.
- For a response of `application/octet-stream`, the callback or the service function returns the bytes: a `Uint8Array` in TypeScript, `bytes` in Python and `byte[]` in Java. The AWS Lambda handler returns them as Base64 text in `body` with `isBase64Encoded: true`. The Azure Functions and Google Cloud Run functions handlers return them as the body.
- A header value of the type string is written as it is. A value of another type is written as JSON text, such as `5` or `true`.
- A header may be missing from the reply, or the reply may hold `null` for it. When its `required` is `false`, the handler leaves the header out of the response. When its `required` is `true`, the handler raises an error.
- For the response with the status `default`, the handler raises an error for a status code outside the integers from 100 to 599.

In Python and Java, a property of a body whose value is `None` or `null` is left out of the JSON. A required property with `nullable: true` or the type `any` is the exception, and the handler writes it as `null`.

The handler doesn't check authentication. The AWS Lambda and Google Cloud Run functions handlers answer a request of any method. Restrict the method in front of the function or in your code. An exception thrown in a callback or a service function propagates to the platform. You write the deployment files, such as an AWS SAM template or `host.json`.

### Specs that cannot have a handler

A handler requires item names that the platform accepts in a URL path or a header. Each item that breaks one of these conditions gives one `spec_format` error at the location of the item, such as `input.header.X-Request-Date`:

| Condition | Message |
| --- | --- |
| A `path` item name matches `^[A-Za-z_][A-Za-z0-9_]*$` | `Name a path item with letters, digits and "_" for a handler: <name>` |
| A `header` item name holds only the characters of an HTTP header name: letters, digits and ``!#$%&'*+-.^_`\|~`` | `Name a header item with the characters of an HTTP header name for a handler: <name>` |
| Two `header` item names differ without regard to ASCII case | `Give header items names that differ without regard to case for a handler: <name>` |
| A `cookie` item name holds only the characters of a cookie name, which are the ones of an HTTP header name | `Name a cookie item with the characters of a cookie name for a handler: <name>` |

An Azure Functions handler also requires a method and a body that the platform accepts. Each condition that the spec breaks gives one `spec_format` error:

| Condition | Location | Message |
| --- | --- | --- |
| `method` is a method other than `TRACE` and `QUERY` | `method` | `Write a method other than <method> for an Azure Functions handler.` |
| A spec whose `method` is `GET` or `HEAD` leaves `body` out of `input` | `input.body` | `Leave "body" out of a GET or HEAD endpoint for an Azure Functions handler.` |

These two conditions apply to `azure-functions` alone. For `aws-lambda` and `google-cloud-functions`, a spec with `TRACE` or `QUERY`, or with `GET` or `HEAD` and a `body`, gets a handler.

A Google Cloud Run functions handler requires a `path` that writes each `{name}` once. The handler reads one text for each name from the path of a request. A spec that repeats a name gives one `spec_format` error at `path`. The message holds the first such name: `Write {<name>} once in "path" for a Google Cloud Run functions handler.`

The handler compares the path as the client sends it with the text of `path` outside the names. Write that text with letters, digits and the characters `-._~!$&'()*+,;=:@/`. Any other character gives one `spec_format` error at `path`. Its message is `Write the text of "path" outside {name} with letters, digits and "-._~!$&'()*+,;=:@/" for a Google Cloud Run functions handler.`

`register-endpoint` and every other operation that reads the spec check the conditions for the `platform` that the spec file declares, and they report the errors with `line`. When the `platform` argument chooses the platform, `generate-stubs`, `generate-tests` and `verify` check the conditions for that platform and report the errors without `line`.

### Generated files

`<snake>` is the endpoint identifier with `_` for each `.`, such as `users_create`. `<Class>` is the identifier in upper camel case, such as `UsersCreate`. Paths are relative to the `out` directory.

`<platform>` is the platform as the argument writes it, such as `aws-lambda`. "Regenerated" files are written on every run. "Written once" files are written when no file of that path exists: see [The starter file and the service file](#the-starter-file-and-the-service-file).

**TypeScript.** The handler and its files sit beside the validation code:

| File | Written | Role |
| --- | --- | --- |
| `<endpoint>.<platform>.ts` | regenerated | The handler |
| `<endpoint>.<platform>.handler.ts` | written once | The starter file |
| `<endpoint>.<platform>.test.ts` | regenerated | The handler tests |
| `<endpoint>.requests.json` | regenerated | The request case file |

**Python.** A run with a platform writes every file of the endpoint into the folder `<endpoint>/`, such as `users.create/`. A run without a platform writes `<snake>_validator.py` and its tests at the top of the `out` directory, as before. That file holds the models, `check` and `reasons`, and no `validate`.

| File | AWS Lambda | Azure Functions | Google Cloud Run functions | Written |
| --- | --- | --- | --- | --- |
| Entry file | `lambda_function.py` | `function_app.py` | `main.py` | regenerated |
| Validation file | `validator.py` | `validator.py` | `validator.py` | regenerated |
| Service file | `service.py` | `service.py` | `service.py` | written once |
| Validator tests | `test_validator.py` | `test_validator.py` | `test_validator.py` | regenerated |
| Entry tests | `test_lambda_function.py` | `test_function_app.py` | `test_main.py` | regenerated |
| Pattern and request case files | `<endpoint>.patterns.json`, `<endpoint>.requests.json` | same | same | regenerated |

**Java.** The Maven layout stays. Regenerated classes are in the package `apitool.generated`, and the service class, which you edit, is in `apitool.handlers`.

| File | AWS Lambda | Azure Functions | Google Cloud Run functions | Written |
| --- | --- | --- | --- | --- |
| Entry class | `main/java/apitool/generated/<Class>Handler.java` | `main/java/apitool/generated/<Class>Function.java` | `main/java/apitool/generated/<Class>Function.java` | regenerated |
| Validation class | `main/java/apitool/generated/<Class>Validator.java` | same | same | regenerated |
| Service class | `main/java/apitool/handlers/<Class>Service.java` | same | same | written once |
| Validator tests | `test/java/apitool/generated/<Class>ValidatorTest.java` | same | same | regenerated |
| Entry tests | `test/java/apitool/generated/<Class>HandlerTest.java` | `test/java/apitool/generated/<Class>FunctionTest.java` | `test/java/apitool/generated/<Class>FunctionTest.java` | regenerated |
| Pattern and request case files | `test/resources/apitool/generated/<endpoint>.patterns.json`, `<endpoint>.requests.json` | same | same | regenerated |

**One platform per output directory.** In Python and Java, the validation file reads the request of one platform, so one output directory holds the files of one platform. The first line of every generated Python and Java file names the spec, and a file of a platform run also names the platform: `# Generated by apitool from the spec of users.create for aws-lambda. Do not edit.` A run fails with an `argument` error when the validation file at its path exists and records another platform. A file without a platform counts as another platform for a run with a platform, and a file with a platform counts as another platform for a run without one. The message holds the path of that file, and the failed run changes no file. In Python a run without a platform writes `<snake>_validator.py` and a platform run writes `<endpoint>/validator.py`, so the check compares two platform runs alone. In Java both runs write `<Class>Validator.java`.

### The starter file and the service file

The file that you edit is written once. `generate-stubs` writes it when the output directory has no file of its name. A file that exists stays as it is. The result of the operation then lists its path under the key `kept`. `verify` leaves the file out of its comparison. Every other file of the handler is overwritten on every run.

**The starter file (TypeScript)** is the entry point that the platform loads. It imports the handler and declares one callback for each response of the spec. It passes these callbacks to the handler. The handler validates the input before it calls a callback. Each callback has the parameter types and the return type that the handler declares for it. Its body throws an `Error` whose message holds the name of the callback. Replace each body with the code of your endpoint. Start at the line `TODO: write the processing of the endpoint here.` in `accepted`.

| Platform | TypeScript starter file |
| --- | --- |
| AWS Lambda | exports `handler` |
| Azure Functions | calls `app.http` with the function name `<endpoint>` in lower camel case, such as `usersCreate` |
| Google Cloud Run functions | calls `functions.http` with the function name `<endpoint>` in lower camel case |

**The service file (Python and Java)** holds plain functions or methods with no platform type in their signatures. Request data reaches the service only through `Input`: the headers, cookies, path and query items that the spec declares are part of it.

| Function | Present when | Python | Java | Returns |
| --- | --- | --- | --- | --- |
| `handle` | always | `def handle(input: Input) -> Accepted` | `public <Class>Validator.Accepted handle(<Class>Validator.Input input)` | the body of `accepted`, or a reply where the spec needs replies |
| `rejected` | the `rejected` response has headers, or a schema that the entry file cannot fill | `def rejected(reasons: list[str]) -> Rejected` | `public <Class>Validator.Rejected rejected(List<String> reasons)` | the rejected body or reply |
| a rule function | for each rule whose `response` has a schema or headers | `def rule_<id>(reasons: list[str])` | `public <Class>Validator.<RuleRecord> rule<Id>(List<String> reasons)` | that rule's body or reply |

Each body raises `NotImplementedError` (Python) or throws `UnsupportedOperationException` (Java) with the name of the function. `handle` has the line `TODO: write the processing of the endpoint here.`. In Java, `<Class>Service` is a public class with a public constructor without parameters, and its methods are public instance methods, which a test overrides in a subclass.

The name of a rule function starts with `rule`. In Python, `rule_` is followed by the rule id with `_` for each run of characters other than ASCII letters and digits: `age-limit` gives `rule_age_limit`. In Java, `rule` is followed by the rule id in upper camel case, split into words at every character other than an ASCII letter or digit: `age-limit` gives `ruleAgeLimit`. A name already taken gets `_2` or `2`, then `_3` or `3`.

This is the TypeScript starter file of `users.create` for AWS Lambda:

```ts
// Written once by apitool for users.create. This file is yours to edit: apitool leaves an existing file as it is.
import type { Context } from "aws-lambda";
import * as generated from "./users.create.aws-lambda.js";
import type { Accepted, Input, Rejected } from "./users.create.validator.js";

export const handler = generated.handler({
  /** Returns the body of status 201 for an input that the validator accepted. */
  accepted(input: Input, request: generated.LambdaEvent, context: Context): Accepted | Promise<Accepted> {
    // TODO: write the processing of the endpoint here.
    throw new Error("Not implemented: accepted");
  },
  /** Returns the body of status 422 for an input that the validator rejected. */
  rejected(request: generated.LambdaEvent, context: Context): Rejected | Promise<Rejected> {
    throw new Error("Not implemented: rejected");
  },
});
```

### TypeScript

Each module exports an interface `Responses` with the callbacks `accepted(input, request, context)` and `rejected(request, context)`. When a rule has a `response`, `Responses` also has `rules`, which maps the rule's `id` to its callback `(request, context)`. The callbacks of the Google Cloud Run functions module take no `context`. A callback returns the `Accepted`, `Rejected` or `RuleResponses` type of the validation code, or a `Promise` of it.

**AWS Lambda** (`<endpoint>.aws-lambda.ts`): `handler(responses)` returns the Lambda function `(request: LambdaEvent, context: Context) => Promise<APIGatewayProxyResult>`. `LambdaEvent` is `APIGatewayProxyEvent | APIGatewayProxyEventV2`.

```ts
import * as usersCreate from "./users.create.aws-lambda.js";

export const handler = usersCreate.handler({
  accepted: (input) => ({ id: crypto.randomUUID() }),
  rejected: () => ({ errors: [] }),
});
```

**Azure Functions** (`<endpoint>.azure-functions.ts`): `handler(responses)` returns an `HttpHandler`. `options(responses)` returns `{ methods, route, handler }` with the method of the spec and its path without the leading `/`. Spread it into the options of `app.http`, and add other options such as `authLevel` beside it.

```ts
import { app } from "@azure/functions";
import { options } from "./users.create.azure-functions.js";

app.http("usersCreate", {
  authLevel: "anonymous",
  ...options({
    accepted: (input) => ({ id: crypto.randomUUID() }),
    rejected: () => ({ errors: [] }),
  }),
});
```

**Google Cloud Run functions** (`<endpoint>.google-cloud-functions.ts`): `handler(responses)` returns an `HttpFunction` of `@google-cloud/functions-framework`. Register it with `functions.http`. The handler reads `url`, `headers` and `rawBody` of the request. It writes the response with `statusCode`, `setHeader` and `end`.

```ts
import * as functions from "@google-cloud/functions-framework";
import { handler } from "./users.create.google-cloud-functions.js";

functions.http(
  "usersCreate",
  handler({
    accepted: (input) => ({ id: crypto.randomUUID() }),
    rejected: () => ({ errors: [] }),
  }),
);
```

The Functions Framework for Node.js parses a body before it calls the function. Its parser for the content type `application/json` refuses a body other than a JSON object or array. The framework answers such a request itself, and the function does not run.

For a spec with a rule response, `orders.update` for example, add `rules: { "address-for-real-run": () => ({ message: "..." }) }` to the callbacks.

When the callbacks return a reply, each module also exports the reply types:

| Type | Content |
| --- | --- |
| `Replies` | The reply of each response of `output`, by response name |
| `Reply` | What `accepted` returns: one member of `Replies` with `response`, the name of that response |
| `RuleReplies` | The reply of each rule with a `response`, by rule id |

`rejected` returns `Replies["rejected"]`, and the callback of a rule returns its member of `RuleReplies`. A reply has `body`, `headers` and `status` where its response has them. The body of a response under a name of your own has the type `OtherResponses["<name>"]` of the validation code. This example is for a spec with the response `not_found` and the header `Location` on `accepted`:

```ts
import * as jobsStart from "./jobs.start.aws-lambda.js";

export const handler = jobsStart.handler({
  accepted: async (input) => {
    const job = await find(input.path.id);
    if (job === undefined) {
      return { response: "not_found", body: { code: "missing" } };
    }
    return { response: "accepted", body: { id: job.id }, headers: { Location: `/jobs/${job.id}` } };
  },
  rejected: () => ({ body: { errors: [] } }),
});
```

### Python

The files of an endpoint import each other by their top-level names: `import service` and `from validator import reasons, validate`. The folder name holds a `.`, so Python cannot import the folder as a package. Deploy the folder as the root of the package, and run `pytest` with the folder as the working directory. Every endpoint folder holds modules named `validator`, `service` and `test_validator`, so a script that tests several endpoints runs one `pytest` process per folder.

The validation file `validator.py` holds these functions beside the models of the spec:

| Function | Does |
| --- | --- |
| `check(data: dict[str, Any]) -> Input` | Validates the input object of [Input validation](#input-validation) and returns the `Input` model. For an invalid input it raises `pydantic.ValidationError` with one line error for each reason, in order. |
| `validate(request) -> Input` | Reads the request of the platform into the input object and returns `check` of it. The request is the `event` dict on AWS Lambda, `func.HttpRequest` on Azure Functions and `flask.Request` on Google Cloud Run functions. |
| `reasons(error: ValidationError) -> list[str]` | The reasons that `error` holds, in order. |

The entry file follows the official sample of each platform, and its function calls `validate`, answers an invalid input as [The response](#the-response) describes, and answers a valid input with what `service.handle` returns. The entry file looks up `service.handle` at each call, so a test can replace it with `monkeypatch.setattr(service, "handle", fake)`. The entry file writes a value with `pydantic_core.to_json(value, exclude_none=True)`. By default, `to_json` writes a model with its aliases, which are the property names of the spec.

| Platform | Entry file | Function |
| --- | --- | --- |
| AWS Lambda | `lambda_function.py` | `def lambda_handler(event, context):`, which returns `{"statusCode", "headers", "body"}`, with `isBase64Encoded` for a body of bytes. The handler setting is `lambda_function.lambda_handler`. |
| Azure Functions (programming model v2) | `function_app.py` | `app = func.FunctionApp()` and the function `<snake>` with `@app.route(route=<path without the leading "/">, methods=[<method>])`, which takes `req: func.HttpRequest` and returns `func.HttpResponse`. `auth_level` stays at the default of `FunctionApp`. |
| Google Cloud Run functions | `main.py` | The function `<snake>` with `@functions_framework.http`, which takes `request: flask.Request`. The function target is `<snake>`. |

On Azure Functions and Google Cloud Run functions, the function takes the name `<snake>_2`, then `<snake>_3`, when `<snake>` is a Python keyword or a name that the entry file imports or defines, such as `service`, `validate` or `app`.

This is the entry file of `users.create` for AWS Lambda:

```python
# Generated by apitool from the spec of users.create for aws-lambda. Do not edit.
"""The AWS Lambda function of users.create. Generated by apitool; edit service.py."""

from typing import Any

from pydantic import ValidationError
from pydantic_core import to_json

import service
from validator import reasons, validate


def _refused(found: list[str]) -> tuple[int, Any]:
    """Return the status and the body value that answer an input with the reasons ``found``."""
    return 422, {"errors": found}


def _response(status: int, value: Any) -> dict[str, Any]:
    """Return the response of the status ``status`` with the body ``value`` as JSON."""
    return {"statusCode": status, "headers": {"content-type": "application/json"}, "body": to_json(value, exclude_none=True).decode()}


def lambda_handler(event, context):
    try:
        input = validate(event)
    except ValidationError as error:
        return _response(*_refused(reasons(error)))
    return _response(201, service.handle(input))
```

You write `service.py`:

```python
import uuid

from validator import Accepted, Input


def handle(input: Input) -> Accepted:
    return Accepted.model_validate({"id": str(uuid.uuid4())})
```

The Google Cloud Run functions validator takes the path of the request from `RAW_URI` in the WSGI environ. Gunicorn and the Werkzeug development server set that key. Under a server that leaves `RAW_URI` out, `validate` raises a `KeyError`. Werkzeug adds the header `Content-Length` to each response.

When the service returns a reply, `validator.py` also declares the reply classes, which are dataclasses with `frozen=True`:

- Each response of `output` has one class: `AcceptedReply`, `RejectedReply`, and `<Name>Reply` for a response under a name of your own, such as `NotFoundReply` for `not_found`.
- Each rule with a `response` has a class named after the rule, such as `AddressForRealRunReply`.

A reply class has these fields where its response has them, in this order: `status`, `body` and `headers`, a `dict` of the header values by header name. `headers` has the default `None` when every header of the response is optional. `handle` returns an instance of the class of its response, `rejected` returns a `RejectedReply`, and the function of a rule returns the class of its rule. The entry file raises a `ValueError` for a required header that the reply lacks and for a status code outside the integers from 100 to 599. This example is for a spec with the response `not_found` and the header `Location` on `accepted`:

```python
from validator import AcceptedReply, Input, NotFoundReply


def handle(input: Input) -> AcceptedReply | NotFoundReply:
    job_id = find(input)
    if job_id is None:
        return NotFoundReply(body={"code": "missing"})
    return AcceptedReply(body={"id": job_id}, headers={"Location": f"/jobs/{job_id}"})
```

### Java

The regenerated classes are in the package `apitool.generated`, and the service class `<Class>Service` is in `apitool.handlers`.

The validation class `<Class>Validator` holds the records of the spec and these members:

| Member | Does |
| --- | --- |
| `public static Input check(JsonNode input)` | Validates the input object of [Input validation](#input-validation) and returns the `Input` record. For an invalid input it throws `InvalidInputException`. |
| `public static Input validate(...)` | Reads the request of the platform into the input object and returns `check` of it. It takes `byte[] event` on AWS Lambda, as `handleRequest` reads it from the `InputStream`; `HttpRequestMessage<Optional<String>> request` and `Map<String, String> path` on Azure Functions, where `path` maps each path item to its `@BindingName` value and a body of bytes takes `Optional<byte[]>`; and `HttpRequest request` on Google Cloud Run functions. |
| `InvalidInputException` | A nested class that extends `jakarta.validation.ValidationException`. `List<String> reasons()` returns the reasons in order. |

The entry class follows the official sample of each platform. Each entry class has a public constructor without parameters, which the platform calls and which creates a new `<Class>Service`, and a package-private constructor that takes the service, which the tests call.

| Platform | Entry class |
| --- | --- |
| AWS Lambda | `public class <Class>Handler implements RequestStreamHandler` with `handleRequest(InputStream, OutputStream, Context)`. The Lambda handler setting is `apitool.generated.<Class>Handler::handleRequest`. `RequestStreamHandler` keeps the body and its numbers exactly as sent, which the checks of 64-bit integers and lone surrogates need. |
| Azure Functions | `public class <Class>Function` with `@FunctionName("<endpoint in lower camel case>") public HttpResponseMessage run(@HttpTrigger(name = "req", methods = {HttpMethod.<METHOD>}, route = "<path>") HttpRequestMessage<Optional<String>> request, final ExecutionContext context)`, with a `@BindingName` parameter for each path item. A multipart body and a body of bytes take `HttpRequestMessage<Optional<byte[]>>` and `dataType = "binary"`. |
| Google Cloud Run functions | `public class <Class>Function implements HttpFunction` with `service(HttpRequest request, HttpResponse response)`. The function target is `apitool.generated.<Class>Function`. The validation class takes the path from `HttpRequest.getPath()`. |

This is the entry class of `users.create` for AWS Lambda, without its imports and its writer of the response:

```java
public class UsersCreateHandler implements RequestStreamHandler {
    private final UsersCreateService service;

    public UsersCreateHandler() {
        this(new UsersCreateService());
    }

    UsersCreateHandler(UsersCreateService service) {
        this.service = service;
    }

    @Override
    public void handleRequest(InputStream inputStream, OutputStream outputStream, Context context) throws IOException {
        UsersCreateValidator.Input input;
        try {
            input = UsersCreateValidator.validate(inputStream.readAllBytes());
        } catch (UsersCreateValidator.InvalidInputException exception) {
            write(refused(exception.reasons()), outputStream);
            return;
        }
        write(new Plan(201, service.handle(input)), outputStream);
    }
}
```

You write the service class:

```java
package apitool.handlers;

import apitool.generated.UsersCreateValidator;
import java.util.UUID;

public class UsersCreateService {
    public UsersCreateValidator.Accepted handle(UsersCreateValidator.Input input) {
        return new UsersCreateValidator.Accepted(UUID.randomUUID().toString());
    }
}
```

When the service returns a reply, the validation class also declares the reply records:

- `Reply` is a sealed interface with one record for each response of `output`: `AcceptedReply`, `RejectedReply`, and `<Name>Reply` for a response under a name of your own, such as `NotFoundReply` for `not_found`.
- Each rule with a `response` has a record named after the rule, such as `AddressForRealRunReply`.

A reply record has these components where its response has them, in this order: `int status`, `body` with the output record of the validation class, and `Map<String, Object> headers`. `handle` returns a `<Class>Validator.Reply`, `rejected` returns a `RejectedReply`, and the method of a rule returns the record of its rule. The output record of a response under a name of your own is `<Class>Validator.<Name>Response`. The entry class throws an `IllegalArgumentException` for a required header that the reply lacks and for a status code outside 100 to 599. This example is for a spec with the response `not_found` and the header `Location` on `accepted`:

```java
public JobsStartValidator.Reply handle(JobsStartValidator.Input input) {
    Optional<String> id = find(input);
    if (id.isEmpty()) {
        return new JobsStartValidator.NotFoundReply(new JobsStartValidator.NotFoundResponse("missing"));
    }
    return new JobsStartValidator.AcceptedReply(new JobsStartValidator.Accepted(id.get()), Map.of("Location", "/jobs/" + id.get()));
}
```

### Libraries

A project that uses a handler needs the library of its platform, besides the libraries of the validation code. The generated code and its tests are checked with these versions:

| Language | AWS Lambda | Azure Functions | Google Cloud Run functions |
| --- | --- | --- | --- |
| TypeScript | `@types/aws-lambda` 8.10.164, for types only | `@azure/functions` 4.17.1 (programming model v4) | `@google-cloud/functions-framework` 5.0.5 |
| Python | Pydantic alone | `azure-functions` 2.4.0 (programming model v2) | `functions-framework` 3.10.3 |
| Java | `com.amazonaws:aws-lambda-java-core` 1.4.1 | `com.microsoft.azure.functions:azure-functions-java-library` 3.3.0 | `com.google.cloud.functions:functions-framework-api` 2.0.2 |

### The request case file and the handler tests

`<endpoint>.requests.json` holds the requests that the handler tests send and the answers they expect. The file is the same for every language and platform, so the handlers of all languages are tested against the same expectations. The tests read it at run time from beside the test file, or from the class path in Java.

```json
{
  "responses": { "accepted": { "id": "00000000-0000-4000-8000-000000000000" }, "rejected": { "errors": ["a"] } },
  "cases": [
    {
      "id": "users.create/R1",
      "request": { "path": {}, "query": {}, "header": {}, "body": "{\"age\":18,\"plan\":\"free\"}" },
      "status": 201,
      "response": "accepted",
      "input": { "body": { "age": 18, "plan": "free" } }
    }
  ]
}
```

- `responses` holds one sample body for each response of the spec that has a body: `accepted`, `rejected`, `rule:<id>` for each rule with a `response`, and each response under a name of your own by that name. The sample of a response of `application/octet-stream` is the Base64 text of its bytes.
- `headers`, present for a spec with response headers, holds one sample value for each header of each response, under the same names as `responses`.
- In each case, `request` holds the text of the path, query and header items by name, and `body` holds the body text or `null` for no body. The cookies of a request are the text of its header `Cookie`. In a spec with a styled query item, a query name that the request repeats has a list of texts. `base64: true` marks a case whose body is sent as Base64 text. With `bytes: true` in `request`, `body` holds the Base64 text of the bytes of a body that is no UTF-8 text. `status` is the status that the handler must give, and `response` names the callback that must answer. `input`, present on accepted cases, is the validator input the request must produce.
- `select`, present where the callbacks return a reply, names the response of `output` that `accepted` returns in the case.
- The cases start with the test patterns that can be sent as an HTTP request: the first pattern for each combination of the callback that answers and the type of each value the handler reads. A JSON body counts as one value, and an integer in it that no double holds sets it apart. The cases built for the handler follow in this order:
  - the first case rejected for header items alone, with the header name in upper case and in lower case
  - the text `abc` and the JSON string `"1"` for the first item outside the body whose type is other than `string`
  - when that item is required, the text `abc` for the first optional item outside the body whose type is other than `string`
  - the text `1` for the first item outside the body whose type is `string`
  - for each item outside the body whose type is `string`, its value in an accepted case written as a JSON string with its quotes, and the text `1`; each of them is kept when a handler that read the item as JSON would give another response
  - an unknown query parameter and an unknown header
  - for a spec with the location `cookie`, these forms of the `Cookie` header:
    - the header name in lower case
    - parts without spaces between them, and parts with spaces and tabs around them
    - empty parts, and a part without `=`
    - a name written twice
    - a text with `=`, with quotes and with a percent sequence
    - a name in another case, and the empty header
    - a text that is no JSON for a cookie of another type than `string`
  - the bodies `null`, empty text, `{` and `[]`, and a body in Base64
  - for a body of bytes, a body of text
  - for a spec with an integer of the format `int64`, an integer above 9007199254740991 as the text of an item of the type `number`
  - for a multipart body, one case for each row of its rule and for each kind of body that the rule cannot read, parts of other names, a second part of each item, and a body whose files hold text
  - the empty text for each query item of the style `csv`, and a place written twice for each query item of the style `deepObject`
  - the text `null` under the item name for each query item of the style `deepObject` whose schema has `nullable: true`
  - for each query item of the style `deepObject` and for a form body, one case for each row of the decoding rule. The cases start from a value that holds every declared property and 2 elements in each array. When the handler rejects a request with that value, they start from the value of the first accepted case.
  - for a form body, the first accepted body with every array element under its index, and a string field with a space written as `+` beside a percent sequence
  - one body for each kind that the decoding rule of a form body cannot read. The kinds are a broken percent sequence, a field written twice, an index after a gap and a field written in two ways.
  - a request that breaks a rule with a `response` and lacks a required item; it must take the `rejected` response
  - the case rejected for header items, with the header under a name that the spec doesn't declare; the case takes the response of the same request without that header
  - for each schema keyword other than `type` and `required`, a request that breaks a rule with a `response` while another item breaks that keyword; it must take the `rejected` response
  - where the callbacks return a reply, the first accepted case once more for `rejected` and for each response under a name of your own, with that response under `select`; the case of the response with the status `default` has the first status from 500 on that no response of `output` has

apitool doesn't add a case whose request an earlier case already holds.

apitool builds the cases from the header names to the body in Base64, and the case with the undeclared header name, when the test patterns give an accepted case. The header cases start from the case rejected for header items. Each rule case starts from the test pattern that breaks its rule alone. The remaining cases of the list start from the first accepted case.

For each case, the handler tests check these points:

- the status
- the response headers: `content-type` for a response with a body, and each sample header value as text
- the body, which must equal the sample that the callback or the service function returned. A response without a body must have none. In Python and Java, the body that the entry file fills for a rejected case must hold the reasons that `validate` gives for the same request. In Python, the replaced service functions return the sample as a JSON value. In the first case of each response they also return the sample as a model of the validator module when the response schema is an object.
- the callback or the service function: only the code of the expected response is called, and `accepted` or `handle` receives the typed input. In TypeScript, the request object and the context are passed on; on Google Cloud Run functions, the request object alone. In Python and Java, `rejected` and the function of a rule receive the reasons that `validate` gives for the request, and a response that the entry file writes itself calls no service function.

The AWS Lambda tests send each case in payload version 2.0. They also send these cases in version 1.0:

- the cases with path, query or header text
- the cases without a body
- the first accepted case and the first rejected case

The Java Azure Functions tests send each case with the header names as written. They send the cases of the list above again with lower-case header names and `null` for an empty map and for a missing body. The Azure Functions tests check the route and the method of the function. The Python Azure Functions tests also check the function name `<snake>` and the `auth_level` of the function, which is the default `FUNCTION` of `FunctionApp`. The function that `options` registers answers the first case in the TypeScript tests. The Python tests send every case to the function that `app` registers.

The Google Cloud Run functions tests build the path of each request from the `path` of the spec. Each byte of a path text outside `A-Za-z0-9-._~` is written as a percent sequence. A case without a path item has `/` in the place of that item. The path of such a case differs from the `path` of the spec. The Java tests send each case with headers once more with lower-case header names.

The tests also send requests that the test code builds from an accepted case. For a spec with `body`, these requests use the first accepted case, and each of them expects the `rejected` response:

- AWS Lambda in the three languages: the Base64 texts `*` and `/w==`. The first holds a character outside the alphabet, and the second decodes to the byte 0xFF.
- AWS Lambda in TypeScript: the Base64 text of the body preceded by `****`, or followed by `*`, `****` or an extra `=`
- AWS Lambda in TypeScript: the Base64 text of a byte order mark followed by the body
- AWS Lambda in TypeScript: the Base64 text of the body with an added property whose JSON string holds the byte 0xFF
- AWS Lambda in Python: the Base64 texts `AAA`, `AA=A` and `A`; the Base64 text of the body with `*` before it, a line feed after it or a space after it
- AWS Lambda in Java: the Base64 text of the body without its padding
- Azure Functions in TypeScript: the bytes `{"a":"`, 0xFF and `"}`; a byte order mark before the body
- Azure Functions in Python: the byte 0xFF, and the byte 0xC3 followed by `(`
- Azure Functions in TypeScript and Python: the body with an added property whose JSON string holds the byte 0xFF
- Google Cloud Run functions in TypeScript and Python: the bodies that the Azure Functions tests of the language send
- Google Cloud Run functions in Java: the bytes `{"a":"`, 0xFF and `"}`; a byte order mark before the body; the body with an added property whose JSON string holds the byte 0xFF
- Google Cloud Run functions in the three languages, for a spec with path items: a path with one more segment; a path whose text outside the items differs; the texts `%ZZ` and `%FF` for a path item
- Python on the three platforms: the body with an added property whose value is `NaN`, `Infinity` or `-Infinity`; a body of 100000 nested arrays

The AWS Lambda tests in TypeScript also send the Base64 text of the body with 0, 1 or 2 spaces after the JSON text, and expect the response of the accepted case.

The Python tests send these requests as well:

- a request for which `handle` returns a model with a property set to `None`; the body of the response leaves that property out
- for a spec without `body`, the accepted case with the body `{`; the handler ignores the body and gives the response of the case
- AWS Lambda: an accepted case with a header, plus a second header whose name differs in case alone; the handler reads the first of the two

A request case file without an accepted case gives tests without these requests.

Where the callbacks return a reply, the tests also change the reply of a case:

- For each header of each response, the reply of that response leaves the header out. A required header must raise an error, and an optional header must give a response without it.
- For the response with the status `default`, the statuses 100 and 599 must be written as the reply gives them, and the statuses 99 and 600 must raise an error. The TypeScript and Python tests also give 200.5, which must raise an error.

### OpenAPI output

When the spec declares `platform`, `export-openapi` writes a path, query or header parameter of type `array` or `object` with `content`, because the handler reads such a parameter as JSON text. A query item with a `style` is the exception and keeps `schema`:

```yaml
- name: tags
  in: query
  required: false
  content:
    application/json:
      schema:
        type: array
        maxItems: 3
        items:
          type: string
      examples:
        P2:
          summary: optional:tags
          value:
            - a
```

`schema` and `examples` move into the media type object. Every other parameter, and every parameter of a spec without `platform`, is written with `schema`.

The document is OpenAPI 3.1.0, or 3.2.0 when an endpoint has the method `QUERY`. Some keys of a spec take another form in it:

| In the spec | In the OpenAPI document |
| --- | --- |
| `nullable: true` | `type: [<type>, "null"]`, with `null` as one more member of an `enum` |
| `example` | A member of `examples` |
| `type: any` | A schema without `type` |
| `definitions` | `components.schemas`, with one schema for each name |
| `allOf` | `allOf` with the members. With `nullable: true`, the list is a member of `anyOf` beside `type: "null"`. |
| `anyOf` | `anyOf` with the members. With `nullable: true`, `type: "null"` is one more member. |
| `oneOf` | `oneOf` with the members. With `nullable: true`, the list is a member of `anyOf` beside `type: "null"`. |
| `discriminator` | `discriminator` beside `oneOf`, with each value of `mapping` as `#/components/schemas/<Name>` |
| `$ref` | `$ref: "#/components/schemas/<Name>"`, with the keys for the documents beside it. With `nullable: true`, the reference is a member of `anyOf` beside `type: "null"`. |
| `description` and `deprecated` of an item | The same keys of the parameter, or of the property for an item under `body` |
| A response without `schema` | A response without `content` |
| `headers` of a response | `headers` of the response, each with its `schema`, and with `required: true` for a required header |
| `contentType` of a response | The media type under `content` |
| `status: default` | The response `default` |
| `style` of a query item | `style` and `explode` of the parameter: `style: form` with `explode: true` for `form`, `style: form` with `explode: false` for `csv`, and `style: deepObject` with `explode: true` for `deepObject` |
| `requestContentType` | The media type of the request body. For a form body, each field of the type object or array has `style: deepObject` and `explode: true` in the `encoding` of that media type. A body that holds bytes is written without examples. |
| `summary`, `tags` and `deprecated` of the endpoint | The same keys of the operation |
| `description` of the endpoint | The start of the `description` of the operation, before the pattern table |
| `description` of a response | The `description` of the response |
| `security` | The `security` of the operation, and one entry for each `id` under `components.securitySchemes` |
| Responses that share a status | One response whose `description` joins theirs. Bodies of one content type that differ become the members of `oneOf`. |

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
