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
* AWS Lambda、Azure Functions、Google Cloud Run functions で実行するコードも生成します。Python と Java では、各プラットフォームの公式サンプルと同じ構成の、次のファイルを生成します。
  * エントリーファイル: ファイル名とハンドラーのシグネチャーが公式サンプルと同じです。
  * 検証ファイル: リクエストを読み取り、不正な入力を理由コード付きで拒否します。
  * サービスファイル: 開発者がエンドポイントの処理を記述します。
* Python と Java のエントリーファイルは、不正な入力には仕様に定義したステータスと `minimum:age` などの理由コードを返し、正しい入力はサービスファイルの `handle` に渡します。一方、TypeScript では、開発者がスターターファイルにコールバックを記述し、生成したハンドラーがそのコールバックを呼び出します。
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

### 3. サーバーレスのプラットフォームで実行するコードの生成

`generate-stubs` と `generate-tests` の `--platform` に、`aws-lambda`、`azure-functions`、`google-cloud-functions` のいずれかを指定します。

```bash
apitool generate-stubs --endpoint users.create --lang python --platform aws-lambda --out ./generated
apitool generate-tests --endpoint users.create --lang python --platform aws-lambda --out ./generated
```

上のコマンドは、AWS Lambda で実行する Python のコードとして、次のファイルを `generated/users.create/` フォルダーに出力します。

| ファイル | 出力のタイミング | 役割 |
| --- | --- | --- |
| `lambda_function.py` | 毎回 | エントリーファイル。プラットフォームが呼び出す `lambda_handler(event, context)` は、`validate` を呼び出し、不正な入力には仕様に定義したステータスと理由コードを返し、正しい入力を `service.handle` に渡します。 |
| `validator.py` | 毎回 | 検証ファイル。`validate(event)` はイベントを `Input` に変換して返し、不正な入力には `ValidationError` を送出します。`reasons(error)` は理由コードの一覧を返します。 |
| `service.py` | 初回のみ | 開発者が編集するサービスファイル。`handle(input)` は、レスポンス `accepted` のボディを返します。 |
| `test_validator.py`、`test_lambda_function.py`、`users.create.patterns.json`、`users.create.requests.json` | 毎回 | テストとそのデータ |

Python のエントリーファイルは、Azure Functions では `function_app.py`、Google Cloud Run functions では `main.py` です。Java のエントリークラスは、AWS Lambda では `UsersCreateHandler`、Azure Functions と Google Cloud Run functions では `UsersCreateFunction` です。このクラスは、検証クラス `UsersCreateValidator` と同じパッケージに出力されます。開発者は、処理を `apitool.handlers.UsersCreateService` に記述します。TypeScript では、`generate-stubs` がハンドラー `generated/users.create.aws-lambda.ts` とスターターファイル `generated/users.create.aws-lambda.handler.ts` を出力し、開発者はスターターファイルにコールバックを記述します。

`generate-stubs` をもう一度実行すると、エントリーファイルと検証ファイルは上書きされますが、サービスファイルとスターターファイルは上書きされません。1 つの出力フォルダーには、1 つのプラットフォームのファイルを出力します。そのため、別のプラットフォームの検証ファイルがあるフォルダーを `--out` に指定すると、コマンドは失敗し、どのファイルも変更されません。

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

生成したコードがリクエストを読み取って応答する方法は、[ハンドラー](docs/spec-format.ja.md#ハンドラー)で説明しています。同じ節には、言語とプラットフォームごとに開発者が記述するコードの例もあります。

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

| 言語 | バリデーションと型定義のライブラリ | テストのライブラリ | AWS Lambda のハンドラーが使うライブラリ | Azure Functions のハンドラーが使うライブラリ | Google Cloud Run functions のハンドラーが使うライブラリ |
| ----- | ----- | ----- | ----- | ----- | ----- |
| **TypeScript** | Zod 4.6+ | Vitest / fast-check | @types/aws-lambda 8.10.164 | @azure/functions 4.17.1 | @google-cloud/functions-framework 5.0.5 |
| **Python** | Pydantic 2 | pytest / Hypothesis | Pydantic 2 | azure-functions 2.4.0 | functions-framework 3.10.3 |
| **Java** | Jakarta Validation / Jackson 3 | JUnit 6 | aws-lambda-java-core 1.4.1 | azure-functions-java-library 3.3.0 | functions-framework-api 2.0.2 |

## 開発

```bash
npm test              # テスト実行
npm run agreement     # 3言語の判定一致検証
npm run mutation      # 生成コードのミューテーションテスト
```

> **開発に必要な環境**: Node.js 26.14+, Python (uv), JDK 21+, Maven

## ライセンス

[MIT License](LICENSE)