# apitool

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js Version](https://img.shields.io/badge/node-%3E%3D26.14.0-brightgreen.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.0-blue.svg)](https://www.typescriptlang.org/)
[![Python](https://img.shields.io/badge/Python-3.10+-blue.svg)](https://www.python.org/)
[![Java](https://img.shields.io/badge/Java-21+-orange.svg)](https://www.oracle.com/java/)

API の入出力仕様（YAML）から、仕様書・バリデーションコード・テストコードを決定論的に自動生成する CLI / MCP サーバーツールです。

## 特長

* **一元管理**: 単一の YAML 仕様から仕様書、型定義、テストコードを一括生成
* **マルチ言語対応**: TypeScript、Python、Java をサポート
* **網羅的なテスト**: PICT（組合せテストツール）を利用した全パターン網羅テストの自動生成
* **MCP 対応**: Claude Code や Codex から利用可能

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
```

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

## MCP サーバーとしての利用

Claude Code や Codex から直接ツールを利用できます。

```bash
# Claude Code への登録
claude mcp add apitool -- apitool mcp
```

## 生成物と対応ライブラリ

| 言語 | バリデーション / 型定義 | テストフレームワーク | 
| ----- | ----- | ----- | 
| **TypeScript** | Zod 4.6+ | Vitest / fast-check | 
| **Python** | Pydantic 2 | pytest / Hypothesis | 
| **Java** (21+) | Jakarta Validation / Jackson 3 | JUnit 6 | 

## 開発

```bash
npm test              # テスト実行
npm run agreement     # 3言語の判定一致検証
```

> **開発に必要な環境**: Node.js 26.14+, Python (uv), JDK 21+, Maven

## ライセンス

[MIT License](LICENSE)