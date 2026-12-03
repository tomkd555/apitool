# apitool

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js Version](https://img.shields.io/badge/node-%3E%3D26.14.0-brightgreen.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.0-blue.svg)](https://www.typescriptlang.org/)
[![Python](https://img.shields.io/badge/Python-3.10+-blue.svg)](https://www.python.org/)
[![Java](https://img.shields.io/badge/Java-21+-orange.svg)](https://www.oracle.com/java/)

[English](README.md) | [日本語](README.ja.md)

API の入出力仕様（YAML）から、仕様書・バリデーションコード・テストコードを決定論的に自動生成する CLI ツールと MCP サーバーです。

## 特長

* YAML で書いた仕様ファイル 1 つから、仕様書、型定義、テストコードを一括で生成します。
* TypeScript、Python、Java に対応しています。
* AWS Lambda と Azure Functions のハンドラーも生成します。ハンドラーは HTTP リクエストをバリデーションコードに渡し、仕様に定義したレスポンスを返します。
* PICT（組合せテストツール）を利用して、どの 2 つの入力項目についても値の組合せをすべて網羅するテストを自動生成します（`combination: 3` では 3 項目の組合せ）。
* 生成されるテストでは、データ型、`format`、正規表現の `pattern` ごとの境界値（2月29日、対になっていないサロゲートなど）も、入力値と出力値に使います。
* Claude Code や Codex から、MCP で利用できます。

## インストール

> **動作要件**: Node.js 26.14 以上

```bash
git clone <repository-url>
cd apitool
npm install
npm run build
npm link
```

## クイックスタート

### 1. 仕様ファイルの作成 (`specs/users.create.yaml`)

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

仕様ファイルで使えるすべてのキーは、[仕様ファイルの形式](docs/spec-format.ja.md) で説明しています。

### 2. コマンド実行

```bash
# 仕様の登録
apitool register-endpoint --file specs/users.create.yaml

# 仕様書（OpenAPI / Markdown）の出力
apitool export-openapi --out ./docs

# コードおよびテストの生成 (TypeScript / Python / Java)
apitool generate-stubs --endpoint users.create --lang typescript --out ./generated
apitool generate-tests --endpoint users.create --lang typescript --out ./generated
```

### 3. サーバーレスのハンドラーの生成

`generate-stubs` と `generate-tests` に、`--platform` で `aws-lambda` または `azure-functions` を指定します。

```bash
apitool generate-stubs --endpoint users.create --lang typescript --platform aws-lambda --out ./generated
apitool generate-tests --endpoint users.create --lang typescript --platform aws-lambda --out ./generated
```

このとき、`generate-stubs` は `generated/users.create.aws-lambda.ts` も出力します。`generate-tests` は、`generated/users.create.aws-lambda.test.ts` も出力します。リクエストケースファイル `generated/users.create.requests.json` も、`generate-tests` が出力します。ただし、レスポンスのボディを返すコールバックは、開発者が記述します。

仕様ファイルにキー `language` と `platform` を記述すると、`--lang` と `--platform` を省略できます。

```yaml
endpoint: users.create
method: POST
path: /users
combination: 2
language: typescript
platform: aws-lambda
# input と output は手順 1 と同じ
```

ハンドラーがリクエストを処理する方法は、[ハンドラー](docs/spec-format.ja.md#ハンドラー)で説明しています。同じ節には、言語とプラットフォームごとに開発者が記述するコードの例もあります。

## MCP サーバーとしての利用

Claude Code や Codex に apitool を MCP サーバーとして登録すると、apitool の機能を MCP のツールとして利用できます。

```bash
# Claude Code への登録
claude mcp add apitool -- apitool mcp
```

## デスクトップアプリ

`desktop` フォルダーには Electron アプリがあります。このアプリでは、フォームに入力して仕様ファイルを作成し、CLI と同じ仕様書とコードを生成できます。詳しくは [desktop/README.ja.md](desktop/README.ja.md) を参照してください。

## 生成物と対応ライブラリ

生成されるコードは、言語ごとに次のライブラリを使います。

| 言語 | バリデーションと型定義のライブラリ | テストのライブラリ | AWS Lambda のハンドラーが使うライブラリ | Azure Functions のハンドラーが使うライブラリ |
| ----- | ----- | ----- | ----- | ----- |
| **TypeScript** | Zod 4.6+ | Vitest / fast-check | @types/aws-lambda 8.10.164 | @azure/functions 4.17.1 |
| **Python** | Pydantic 2 | pytest / Hypothesis | Pydantic 2 | azure-functions 2.4.0 |
| **Java** | Jakarta Validation / Jackson 3 | JUnit 6 | aws-lambda-java-core 1.4.1 | azure-functions-java-library 3.3.0 |

## 開発

```bash
npm test              # テスト実行
npm run agreement     # 3言語の判定一致検証
npm run mutation      # 生成コードのミューテーションテスト
```

> **開発に必要な環境**: Node.js 26.14+, Python (uv), JDK 21+, Maven

## ライセンス

[MIT License](LICENSE)