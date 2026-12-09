# apitool

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js Version](https://img.shields.io/badge/node-%3E%3D26.14.0-brightgreen.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.0-blue.svg)](https://www.typescriptlang.org/)
[![Python](https://img.shields.io/badge/Python-3.10+-blue.svg)](https://www.python.org/)
[![Java](https://img.shields.io/badge/Java-21+-orange.svg)](https://www.oracle.com/java/)

[English](README.md) | [日本語](README.ja.md)

apitool is a command-line tool and an MCP server. From a YAML spec of an API's input and output, it deterministically generates the API documents, the validation code and the test code.

## Features

* From one YAML spec, apitool generates the API documents, the type definitions and the test code.
* Generated code targets TypeScript, Python and Java.
* For AWS Lambda, Azure Functions and Google Cloud Run functions, apitool also generates the code that the platform runs. In Python and Java, this code follows each platform's official samples. It comes in three files. The entry file takes its file name and handler signature from the sample. The validation file reads the request and rejects an invalid input with reason codes. You write the logic of the endpoint in the service file.
* The entry file responds to an invalid input with the status that the spec defines and with reason codes such as `minimum:age`. It passes a valid input to `handle` in the service file. In TypeScript, the generated handler calls the callbacks that you write in a starter file.
* apitool uses PICT, a combinatorial testing tool, to choose test inputs that cover every pair of values of any two inputs, or every triple with `combination: 3`.
* Edge-case tests try boundary values for each data type, `format` and regex `pattern` in both the input and the output schema, such as 29 February and a lone surrogate.
* Claude Code and Codex can use apitool through MCP.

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

### 3. Generate code for a serverless platform

Add `--platform` to `generate-stubs` and `generate-tests`. Its value is `aws-lambda`, `azure-functions` or `google-cloud-functions`:

```bash
apitool generate-stubs --endpoint users.create --lang python --platform aws-lambda --out ./generated
apitool generate-tests --endpoint users.create --lang python --platform aws-lambda --out ./generated
```

For Python on AWS Lambda, the commands above write these files into the folder `generated/users.create/`:

| File | When written | Role |
| --- | --- | --- |
| `lambda_function.py` | on every run | The entry file. The platform calls `lambda_handler(event, context)`. It calls `validate`, responds to an invalid input, and passes a valid input to `service.handle`. |
| `validator.py` | on every run | The validation file. `validate(event)` parses the event into an `Input` and returns it, or raises `ValidationError`. `reasons(error)` lists the reason codes. |
| `service.py` | once | The service file, which you edit. `handle(input)` returns the body of the `accepted` response. |
| `test_validator.py`, `test_lambda_function.py`, `users.create.patterns.json`, `users.create.requests.json` | on every run | The tests and their data. |

The Python entry file is `function_app.py` on Azure Functions and `main.py` on Google Cloud Run functions. In Java, the entry class is `UsersCreateHandler` on AWS Lambda and `UsersCreateFunction` on the other two platforms. The entry class shares a package with the validation class `UsersCreateValidator`. The logic of the endpoint goes in the service class `apitool.handlers.UsersCreateService`. In TypeScript, `generate-stubs` writes the handler `generated/users.create.aws-lambda.ts` and the starter file `generated/users.create.aws-lambda.handler.ts`. You write the callbacks in the starter file.

A later run of `generate-stubs` overwrites the entry and validation files and leaves your service file or starter file unchanged. Use a separate output folder for each platform. A run fails when its output folder holds the validation file of another platform. Such a run leaves every file unchanged.

The keys `language` and `platform` in the spec file set the same choices as `--lang` and `--platform`. When the spec sets them, you can run the commands without those options:

```yaml
endpoint: users.create
method: POST
path: /users
combination: 2
language: typescript
platform: aws-lambda
# input and output as in step 1
```

[Handlers](docs/spec-format.md#handlers) describes how the generated code reads and responds to a request. It also shows what you write for each language and platform.

## Use as an MCP server

Register apitool as an MCP server so that Claude Code and Codex can call its commands as MCP tools.

```bash
# Register with Claude Code
claude mcp add apitool -- apitool mcp
```

## Desktop application

The `desktop` folder holds an Electron application. It writes a spec file from the values entered in its form, and from that spec it generates the same documents and code as the CLI. See [desktop/README.md](desktop/README.md).

## Generated code and libraries

The generated code depends on these libraries in each target language.

| Language | Validation and type library | Test library | AWS Lambda handler dependencies | Azure Functions handler dependencies | Google Cloud Run functions handler dependencies |
| ----- | ----- | ----- | ----- | ----- | ----- |
| **TypeScript** | Zod 4.6+ | Vitest / fast-check | @types/aws-lambda 8.10.164 | @azure/functions 4.17.1 | @google-cloud/functions-framework 5.0.5 |
| **Python** | Pydantic 2 | pytest / Hypothesis | Pydantic 2 | azure-functions 2.4.0 | functions-framework 3.10.3 |
| **Java** | Jakarta Validation / Jackson 3 | JUnit 6 | aws-lambda-java-core 1.4.1 | azure-functions-java-library 3.3.0 | functions-framework-api 2.0.2 |

## Development

```bash
npm test              # run the tests
npm run agreement     # check that the three languages give the same verdicts
npm run mutation      # run the mutation tests of the generated code
```

> **Development requirements**: Node.js 26.14+, Python (uv), JDK 21+, Maven

## License

[MIT License](LICENSE)
