# apitool

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js Version](https://img.shields.io/badge/node-%3E%3D26.14.0-brightgreen.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.0-blue.svg)](https://www.typescriptlang.org/)
[![Python](https://img.shields.io/badge/Python-3.10+-blue.svg)](https://www.python.org/)
[![Java](https://img.shields.io/badge/Java-21+-orange.svg)](https://www.oracle.com/java/)

[English](README.md) | [日本語](README.ja.md)

apitool is a CLI and MCP server that deterministically generates API documents, validation code and test code from an API's input and output spec written in YAML.

## Features

* One YAML spec produces the API documents, the type definitions and the test code.
* The generated code targets TypeScript, Python and Java.
* The tool also generates a handler for AWS Lambda or Azure Functions that passes each HTTP request to the validation code and answers with the response of the spec.
* The tool generates exhaustive pattern tests with PICT, a combinatorial testing tool.
* The generated tests also try the edges of each data type, format and pattern, such as 29 February and a lone surrogate, on the input and on the output data types.
* Claude Code and Codex can use the tool through MCP.

## Installation

> **Requirement**: Node.js 26.14 or later

```bash
git clone <repository-url>
cd apitool
npm install
npm run build
npm link
```

## Quick start

### 1. Write a spec file (`specs/users.create.yaml`)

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
output:
  accepted:
    status: 201
    schema:
      type: object
      required: [id]
      properties: { id: { type: string, format: uuid } }
  rejected:
    status: 422
    schema:
      type: object
      required: [errors]
      properties: { errors: { type: array, items: { type: string } } }
```

[Spec file format](docs/spec-format.md) defines every key of the spec file.

### 2. Run the commands

```bash
# Register the spec
apitool register-endpoint --file specs/users.create.yaml

# Export the API documents (OpenAPI / Markdown)
apitool export-openapi --out ./docs

# Generate the code and the tests (TypeScript / Python / Java)
apitool generate-stubs --endpoint users.create --lang typescript --out ./generated
apitool generate-tests --endpoint users.create --lang typescript --out ./generated
```

### 3. Generate a serverless handler

Add `--platform aws-lambda` or `--platform azure-functions` to the two generate commands:

```bash
apitool generate-stubs --endpoint users.create --lang typescript --platform aws-lambda --out ./generated
apitool generate-tests --endpoint users.create --lang typescript --platform aws-lambda --out ./generated
```

`generate-stubs` then also writes `generated/users.create.aws-lambda.ts`, and `generate-tests` also writes `generated/users.create.aws-lambda.test.ts` and `generated/users.create.requests.json`. You write the callbacks that return the response bodies.

The keys `language` and `platform` in the spec file set the same choices, and the commands then work without `--lang` and `--platform`:

```yaml
endpoint: users.create
method: POST
path: /users
combination: 2
language: typescript
platform: aws-lambda
# input and output as in step 1
```

[Handlers](docs/spec-format.md#handlers) describes what the handler does with a request and the code you write for each language and platform.

## Use as an MCP server

Claude Code and Codex can call the tools directly.

```bash
# Register with Claude Code
claude mcp add apitool -- apitool mcp
```

## Desktop application

The `desktop` folder holds an Electron application that writes a spec file from a form and generates the same documents and code. See [desktop/README.md](desktop/README.md).

## Generated code and libraries

| Language | Validation / type definitions | Test framework | AWS Lambda handler | Azure Functions handler |
| ----- | ----- | ----- | ----- | ----- |
| **TypeScript** | Zod 4.6+ | Vitest / fast-check | @types/aws-lambda 8.10.164 | @azure/functions 4.17.1 |
| **Python** | Pydantic 2 | pytest / Hypothesis | Pydantic 2 | azure-functions 2.4.0 |
| **Java** (21+) | Jakarta Validation / Jackson 3 | JUnit 6 | aws-lambda-java-core 1.4.1 | azure-functions-java-library 3.3.0 |

## Development

```bash
npm test              # run the tests
npm run agreement     # check that the three languages give the same verdicts
npm run mutation      # run the mutation tests of the generated code
```

> **Development requirements**: Node.js 26.14+, Python (uv), JDK 21+, Maven

## License

[MIT License](LICENSE)
