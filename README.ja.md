# apitool

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js Version](https://img.shields.io/badge/node-%3E%3D26.14.0-brightgreen.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.0-blue.svg)](https://www.typescriptlang.org/)
[![Python](https://img.shields.io/badge/Python-3.10+-blue.svg)](https://www.python.org/)
[![Java](https://img.shields.io/badge/Java-21+-orange.svg)](https://www.oracle.com/java/)

[English](README.md) | [日本語](README.ja.md)

API の入出力仕様（YAML）から、仕様書・バリデーションコード・テストコードを決定論的に自動生成する CLI / MCP サーバーツールです。

## 特長

* 単一の YAML 仕様から、仕様書、型定義、テストコードを一括で生成します。
* TypeScript、Python、Java に対応しています。
* AWS Lambda と Azure Functions のハンドラーも生成します。ハンドラーは HTTP リクエストをバリデーションコードに渡し、仕様のレスポンスを返します。
* PICT（組合せテストツール）を利用して、全パターンを網羅するテストを自動生成します。
* 生成されるテストは、データ型、フォーマット、パターンの境界値（2月29日や、対になっていないサロゲートなど）も、Input と Output のデータ型に入力します。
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

仕様ファイルのすべてのキーは、[仕様ファイルの形式](docs/spec-format.ja.md) で定義しています。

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

2つの生成コマンドに、`--platform aws-lambda` または `--platform azure-functions` を追加します。

```bash
apitool generate-stubs --endpoint users.create --lang typescript --platform aws-lambda --out ./generated
apitool generate-tests --endpoint users.create --lang typescript --platform aws-lambda --out ./generated
```

このとき、`generate-stubs` は `generated/users.create.aws-lambda.ts` も出力します。また、`generate-tests` は `generated/users.create.aws-lambda.test.ts` と `generated/users.create.requests.json` も出力します。レスポンスのボディを返すコールバックは、開発者が記述します。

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

Claude Code や Codex から直接ツールを利用できます。

```bash
# Claude Code への登録
claude mcp add apitool -- apitool mcp
```

## デスクトップアプリ

`desktop` フォルダーには、フォームから仕様ファイルを作成し、同じ仕様書とコードを生成する Electron アプリがあります。詳しくは [desktop/README.ja.md](desktop/README.ja.md) を参照してください。

## 生成物と対応ライブラリ

| 言語 | バリデーション / 型定義 | テストフレームワーク | AWS Lambda のハンドラー | Azure Functions のハンドラー |
| ----- | ----- | ----- | ----- | ----- |
| **TypeScript** | Zod 4.6+ | Vitest / fast-check | @types/aws-lambda 8.10.164 | @azure/functions 4.17.1 |
| **Python** | Pydantic 2 | pytest / Hypothesis | Pydantic 2 | azure-functions 2.4.0 |
| **Java** (21+) | Jakarta Validation / Jackson 3 | JUnit 6 | aws-lambda-java-core 1.4.1 | azure-functions-java-library 3.3.0 |

## 開発

```bash
npm test              # テスト実行
npm run agreement     # 3言語の判定一致検証
npm run mutation      # 生成コードのミューテーションテスト
```

> **開発に必要な環境**: Node.js 26.14+, Python (uv), JDK 21+, Maven

## ライセンス

[MIT License](LICENSE)