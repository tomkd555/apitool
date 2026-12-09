# 仕様ファイルの形式

[English](spec-format.md) | [日本語](spec-format.ja.md)

仕様ファイルは、1つの API エンドポイントについて、入力の項目、項目の間の条件、レスポンスを記述する YAML ファイルです。apitool はこのファイルを読み込み、OpenAPI と Markdown の仕様書、バリデーションコード、テストコードを生成します。

このページでは、仕様ファイルに記述できるすべてのキーと、生成されるバリデーションコードが入力を判定する方法を定義します。

## 目次

- [ファイル](#ファイル)
- [記述例](#記述例)
- [最上位のキー](#最上位のキー)
- [`input`](#input)
- [スキーマ](#スキーマ)
- [パターン](#パターン)
- [`rules`](#rules)
- [`output`](#output)
- [入力の判定](#入力の判定)
- [ハンドラー](#ハンドラー)
- [エラー](#エラー)

## ファイル

- ファイルは UTF-8 のテキストで、最上位がキーと値の組である YAML 1.2 の文書を1つ記述します。
- `apitool register-endpoint --file <path>` は、ファイルの形式を確認し、同じ内容を仕様ファイルのディレクトリに保存します。その保存先は `<spec-dir>/<endpoint>.yaml` で、ディレクトリの既定値は `specs` ですが、`--spec-dir` で変更できます。
- ほかの操作はこの保存先のファイルを読み込むため、ファイル内の `endpoint` の値は、`.yaml` を除いたファイル名と同じにしてください。
- 記述できるキーはこのページに記載したキーで、ほかのキーは、ファイルのどの階層でも `spec_format` のエラーになります。
- 1つのキーと値の組の中で同じキーを繰り返すとエラーになりますが、アンカーとエイリアスは使用でき、形式の確認の前に展開されます。
- YAML 1.2 では `true` と `false` が真偽値で、`yes`、`no`、`on`、`off` は文字列として読み込まれます。
- また、ファイル内の文字列に、対になっていないサロゲートは使用できません。

## 記述例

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

## 最上位のキー

| キー | 必須と任意 | 値 |
| --- | --- | --- |
| `endpoint` | 必須 | エンドポイントの識別子 |
| `method` | 必須 | HTTP メソッド |
| `path` | 必須 | URL のパス |
| `summary` | 任意 | 文書に出力する、エンドポイントの短い表題 |
| `description` | 任意 | 文書に出力する、エンドポイントの説明 |
| `tags` | 任意 | 文書でエンドポイントを分類するタグ |
| `deprecated` | 任意 | 呼び出し側が使用をやめるべきエンドポイントは `true` |
| `security` | 任意 | エンドポイントへのアクセスを許可するセキュリティスキーム |
| `servers` | 任意 | エンドポイントを提供するサーバーの URL |
| `requestContentType` | 任意 | リクエストボディの形式。既定値は `application/json` です。ほかに、`application/x-www-form-urlencoded`、`multipart/form-data`、`application/octet-stream` を記述できます。 |
| `combination` | 任意 | `2` または `3`。既定値は `2` です。 |
| `language` | 任意 | `typescript`、`python`、`java` のいずれか。生成するコードの言語です。 |
| `platform` | 任意 | `aws-lambda`、`azure-functions`、`google-cloud-functions` のいずれか。生成するハンドラーのプラットフォームです。 |
| `definitions` | 任意 | ファイルで名前を付け、`$ref` で参照するスキーマ |
| `input` | 任意 | 場所ごとの入力の項目 |
| `rules` | 任意 | 項目の間の条件 |
| `output` | 必須 | エンドポイントのレスポンス |

### `endpoint`

`^[a-z][a-z0-9]*(\.[a-z0-9]+)*$` に一致する識別子を記述します。この識別子は英小文字で始まり、英小文字と数字で構成した部分を「.」1つで区切ります。そのため、`users.create` と `orders.update` は有効ですが、`Users.create`、`users..create`、`users.` はエラーになります。

また、この識別子は、仕様ファイルと生成されるファイルの名前、および OpenAPI の文書の `operationId` に使用されます。

### `method`

次のいずれかの HTTP メソッドを、英大文字で記述します。

```text
GET  PUT  POST  DELETE  OPTIONS  HEAD  PATCH  TRACE  QUERY
```

`QUERY` は、OpenAPI 3.2 のメソッドです。そのため、登録したエンドポイントに `QUERY` がある場合、`export-openapi` は OpenAPI 3.2.0 の文書を出力します。

### `path`

「/」で始まる文字列を記述し、パスパラメーターは `{name}` の形式で記述します。

```yaml
path: /orders/{order_id}
input:
  path:
    order_id:
      required: true
      schema: { type: string, format: uuid }
```

`path` の `{name}` には同じ名前の項目が `input.path` に必要で、`input.path` の項目にも、対応する `{name}` が `path` に必要です。

なお、`export-openapi` は登録済みのすべてのエンドポイントを1つの文書に出力するため、`method` と `path` が同じエンドポイントが2つあると失敗します。

### `summary`、`description`、`tags`、`deprecated`

これらのキーには、OpenAPI と Markdown の文書に出力するエンドポイントの説明を記述します。なお、これらのキーを記述しても、生成されるコードは同じです。

```yaml
summary: Read a record
description: Returns the record that has the id of the path.
tags: [records]
deprecated: true
```

| キー | 値 |
| --- | --- |
| `summary` | 1文字以上の文字列 |
| `description` | 1文字以上の文字列。OpenAPI の文書では、オペレーションのパターン表の前に出力されます。 |
| `tags` | 重複のない1つ以上の文字列の配列。各要素は1文字以上の文字列です。 |
| `deprecated` | `true` または `false` |

### `security`

`security` には、エンドポイントへのアクセスを許可するセキュリティスキームを列挙します。リクエストは、OpenAPI のオペレーションの `security` と同じく、そのうちの1つを満たす必要があります。なお、このキーは文書に出力する説明で、記述しても、生成されるコードは同じです。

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

スキームには、`id` と `type` を記述します。このうち `id` は、文書がスキームを参照する名前で、使用できる文字は、英字、数字、`.`、`-`、`_` です。また、1つの仕様の `id` は互いに異なる必要があります。一方、それ以外のキーは、`type` によって決まります。

| `type` | キー |
| --- | --- |
| `apiKey` | `in` には、`header`、`query`、`cookie` のいずれかを記述します。`name` には、ヘッダー、クエリパラメーター、Cookie の名前を記述します。 |
| `http` | `scheme` には、`basic` または `bearer` を記述します。`bearerFormat` は任意のキーで、`bearer` の場合に、`JWT` のようなトークンの形式を記述します。 |
| `oauth2` | `flows` には、1つ以上のフローを OpenAPI と同じ形式で記述します。`scopes` は任意のキーで、エンドポイントが要求するスコープを記述します。 |
| `openIdConnect` | `openIdConnectUrl` には、ディスカバリードキュメントの URL を記述します。`scopes` は任意のキーで、エンドポイントが要求するスコープを記述します。 |

`oauth2` のスキームのフローは、`implicit`、`password`、`clientCredentials`、`authorizationCode` の4つです。このうち使用するフローに、次のキーを記述します。

| キー | フロー | 値 |
| --- | --- | --- |
| `authorizationUrl` | `implicit`、`authorizationCode` | 必須。1文字以上の文字列です。 |
| `tokenUrl` | `password`、`clientCredentials`、`authorizationCode` | 必須。1文字以上の文字列です。 |
| `refreshUrl` | すべてのフロー | 任意。1文字以上の文字列です。 |
| `scopes` | すべてのフロー | 必須。フローが提供する各スコープと、その説明を対応づけるマップです。スコープのないフローでは `{}` と記述します。 |

また、`oauth2` のスキームの `scopes` には、そのスキームのいずれかのフローが提供するスコープを記述します。

`export-openapi` は、各スキームを `components.securitySchemes` に1回出力します。また、オペレーションの `security` には、エンドポイントのスキームとスコープを出力します。ただし、2つのエンドポイントが同じ `id` を異なる内容で定義している場合、`export-openapi` は失敗します。

### `servers`

`servers` には、エンドポイントを提供するサーバーの URL を列挙します。このキーは文書に出力され、生成されるコードは、キーの有無で変わりません。

```yaml
servers:
  - https://api.example.com/v1
  - https://sandbox.example.com/v1
```

- 値は、重複のない1つ以上の文字列の配列です。また、URL には、空白文字、`{`、`}` を記述できません。
- `export-openapi` は、登録したすべてのエンドポイントの URL を、OpenAPI の文書の `servers` に出力します。このとき、各 URL は、エンドポイントの順に1回ずつ出力されます。
- 一方、Markdown の文書は、エンドポイントの URL を、そのエンドポイントの節に列挙します。

### `requestContentType`

リクエストボディの形式を指定します。既定値は `application/json` です。ほかに、次の3つの値を記述できます。

- `application/x-www-form-urlencoded`
- `multipart/form-data`
- `application/octet-stream`

ハンドラーは、記述した値の形式でボディを読み取ります。一方、バリデーションコードは、どの値でも同じ入力を判定します。なお、このキーを記述する仕様には、`input` に `body` が必要です。

```yaml
requestContentType: application/x-www-form-urlencoded
```

**フォーム形式。** `application/x-www-form-urlencoded` を記述すると、ハンドラーは、ボディを次の読み取り規則で読み取ります。

| 対象 | 規則 |
| --- | --- |
| 組 | 文字列を `&` で分割し、それぞれを最初の `=` で名前と値の組に分割します。空の部分は読み飛ばします。 |
| 文字 | `+` は空白として読み取り、その後にパーセントエンコードを UTF-8 として読み取ります。 |
| `a=1` | フィールド `a` |
| `a[b]=1` | オブジェクト `a` のプロパティ `b` |
| `a[]=1` | 配列 `a` の次の要素 |
| `a[0][b]=1` | 配列 `a` の要素 0 のプロパティ `b` |

値の文字列は、その位置のスキーマに従って読み取ります。スキーマの `type` が `string` の位置では、受け取った文字列をそのまま値にします。また、仕様が宣言していないフィールドとプロパティの文字列も、そのまま値にします。それ以外のデータ型の位置では、文字列を JSON として読み込むため、整数の項目に対する `amount=5` は数値の `5` になります。

次のボディは、この規則で読み取れません。その場合、ハンドラーは、JSON として読み込めないボディと同じ応答を返します。

- パーセントエンコードが不正なボディと、UTF-8 として読み取れないバイト列を含むボディ
- `a=1&a=2` のように、同じ位置を2回記述したボディ
- `a=1&a[b]=2` や `a[b]=1&a[]=2` のように、同じ位置を2通りの形で記述したボディ
- `a[0]` を伴わない `a[1]=1` を記述したボディのように、配列のインデックスが 0 から連続していないボディ

`a[b` のように角括弧の形になっていない名前は、その名前全体を1つのフィールドとして読み取ります。なお、フォーム形式には、`null`、空の配列、空のオブジェクトの表記がありません。空の名前、数字だけの名前、`[` または `]` を含む名前のプロパティも、フォーム形式では表記できません。

**パート。** `multipart/form-data` を記述すると、`body` の各項目が、項目名を名前とするボディのパートになります。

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

- バイト列の項目には、スキーマ `{ type: string, format: binary }` を記述します。このスキーマには、ほかのキーワードと `nullable` を記述できません。また、入力では、パートのバイト列を Base64 の文字列で保持します。
- そのほかのパートの内容は、UTF-8 の文字列として、項目のスキーマで読み取られます。データ型が `string` の場合は文字列をそのまま値にし、ほかのデータ型の場合は JSON として読み込みます。
- 配列の項目は、同じ名前の各パートを、パートの順に1つずつ要素にします。このとき、各パートは `items` のスキーマで読み取られます。
- 一方、どの項目にも一致しない名前のパートは、読み飛ばされます。
- なお、この形式の仕様に項目 `$root` を記述した場合と、`Content-Type` という名前のヘッダー項目を記述した場合は、エラーになります。

ハンドラーは、ボディを次の規則で読み取ります。

| 対象 | 規則 |
| --- | --- |
| 境界文字列 | リクエストの `Content-Type` ヘッダーの `boundary` パラメーター。ヘッダーのタイプは `multipart/form-data` です。タイプとパラメーター名では、大文字と小文字が区別されません。また、境界文字列を囲む引用符は取り除かれます。 |
| 境界行 | `--` と境界文字列で構成される行。ボディの行は、CR LF で終わります。 |
| パート | パートは、境界行の次から、次の境界行の前までです。最初の境界行より前の部分と、`--` で終わる境界行より後の部分は、読み飛ばされます。 |
| パートのヘッダー | 最初の空行までの行。最初の `Content-Disposition` ヘッダーには、`form-data` と、`name="..."` の形式のパートの名前が必要です。`filename` などのほかのパラメーターと、ほかのヘッダーは、読み飛ばされます。 |
| 内容 | 空行の次から、次の境界行の直前の行末までのバイト列 |

この規則で読み取れないボディは次のとおりで、ハンドラーは、JSON として読み込めないボディと同じ応答を返します。

- `Content-Type` ヘッダーがないリクエスト、タイプが異なるリクエスト、境界文字列のないリクエスト
- ボディのないリクエストと、`--` で終わる境界行のないボディ
- 境界文字列の後にほかの文字がある境界行
- `Content-Disposition` ヘッダーのないパート、`form-data` 以外のパート、引用符で囲んだ名前のないパート
- データ型が配列以外の項目の、2つ目のパート
- 文字列のパートの内容または名前が、UTF-8 として読み取れないバイト列の場合

**バイト列。** `application/octet-stream` を記述すると、ボディはバイト列になります。この仕様には、スキーマが `{ type: string, format: binary }` の項目 [`$root`](#input) を記述します。入力では、バイト列を Base64 の文字列にして、`body` の値として保持します。一方、ボディがないリクエストと、ボディが空のリクエストでは、`body` のキーが省略されます。

```yaml
requestContentType: application/octet-stream
input:
  body:
    $root:
      required: true
      schema: { type: string, format: binary }
```

### `combination`

組合せテストの強度を指定します。`2` を指定すると、生成されるテストパターンは2つの項目の値の組をすべて含み、`3` を指定すると、3つの項目の値の組をすべて含みます。この組に使用する値は、場所の直下の各項目の有効なテスト値で、任意項目では「指定なし」も値の1つになります。ただし、`rules` の条件に違反する組は、対象から除かれます。

### `language`

`generate-stubs`、`generate-tests`、`verify` が出力または比較するコードの言語を、`typescript`、`python`、`java` のいずれかで指定します。

```yaml
language: python
```

引数 `lang`（CLI では `--lang`）を指定すると、このキーより引数が優先されます。引数とこのキーのどちらもない場合、3つの操作は `argument` のエラーで失敗します。そのメッセージは `Specify one of typescript, python, java for the argument "lang".` です。

ほかの値は `spec_format` のエラーになります。そのメッセージは `Write one of typescript, python and java for "language".` です。

### `platform`

生成する[ハンドラー](#ハンドラー)のサーバーレスプラットフォームを指定します。AWS Lambda は `aws-lambda`、Azure Functions は `azure-functions` です。Google Cloud Run functions は `google-cloud-functions` です。

```yaml
platform: aws-lambda
```

プラットフォームを指定すると、`generate-stubs` は[ハンドラー](#ハンドラー)と、開発者が編集するファイルも出力します。開発者が編集するファイルは、TypeScript では[スターターファイル](#スターターファイルとサービスファイル)、Python と Java ではサービスファイルです。`generate-tests` は、ハンドラーのテストとリクエストケースファイルも出力します。また、`verify` は、ハンドラー、ハンドラーのテスト、リクエストケースファイルも比較します。引数 `platform`（CLI では `--platform`）は、このキーより優先されます。引数とこのキーのどちらもプラットフォームを指定しない場合は、3つの操作がハンドラーのファイルを出力せず、バリデーションコードとテストコードを出力します。

`platform` を記述した仕様は、[ハンドラーを生成できない仕様](#ハンドラーを生成できない仕様)の条件も満たす必要があります。また、このキーを記述すると、配列とオブジェクトのパラメーターの [OpenAPI の出力](#openapi-の出力)が変わります。

ほかの値は `spec_format` のエラーになります。そのメッセージは `Write one of aws-lambda, azure-functions and google-cloud-functions for "platform".` です。

## `input`

`input` には場所ごとに項目を記述し、場所には `path`、`query`、`header`、`cookie`、`body` の5つがあります。各場所には項目名と項目の定義の組を記述しますが、項目のない場所は `{}` と記述します。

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

項目の定義には、次のキーを記述します。

| キー | 必須と任意 | 値 |
| --- | --- | --- |
| `required` | 必須 | 必須項目は `true`、任意項目は `false`。`path` の項目には `true` を記述します。 |
| `schema` | 必須 | 項目の値の[スキーマ](#スキーマ) |
| `examples` | `pattern` がある場合は必須 | `pattern` に一致する文字列と、一致しない文字列。[パターンの例](#パターンの例)を参照してください。 |
| `description` | 任意 | 項目を説明する1文字以上の文字列 |
| `deprecated` | 任意 | 呼び出し側が送信をやめるべき項目は `true` |
| `style` | 任意 | `query` の項目で、配列またはオブジェクトの値の表記を指定します。[クエリ項目のスタイル](#クエリ項目のスタイル)を参照してください。 |

`description` と `deprecated` は、スキーマの[文書用のキー](#文書用のキー)と同じく、文書に出力されます。`export-openapi` は、`body` 以外の項目ではパラメーターに、`body` の項目ではボディのスキーマのプロパティに出力します。そのため、`body` の項目では、この2つのキーをそれぞれ、項目とスキーマのどちらか一方に記述します。

`cookie` の項目は、リクエストの Cookie 1つを表し、スキーマのデータ型は `string`、`integer`、`number`、`boolean` のいずれかです。場所 `cookie` のある仕様では、Cookie をこの場所の項目として記述します。そのため、`header` に `Cookie` という名前の項目を記述するとエラーになります。

```yaml
input:
  cookie:
    session:
      required: true
      schema: { type: string, minLength: 1 }
```

`body` に記述した `$root` という名前の項目は、ボディ全体を表します。この項目のスキーマは、JSON のデータ型を問わず、ボディの値を判定します。また、理由には、`minItems:$root` や `required:$root[].name` のように、この名前が使用されます。

```yaml
input:
  body:
    $root:
      required: true
      schema: { type: array, minItems: 1, items: { type: object } }
```

- `$root` は、`body` に記述する唯一の項目で、`required` は `true` にします。
- また、`$root` をほかの場所に記述した場合と、フォームの `requestContentType` と組み合わせた場合は、エラーになります。
- 同様に、`$root` を条件の `when` に記述すると、エラーになります。
- 入力では、`{ "body": [{ "name": "a" }] }` のように、項目の値を `body` の値として指定します。そのため、`body` のない入力は、理由 `required:$root` で拒否の判定になります。
- なお、`export-openapi` は、この項目のスキーマを、リクエストボディのスキーマとして出力します。

### クエリ項目のスタイル

`style` は、データ型が配列またはオブジェクトのクエリ項目を、リクエストでどう表記するかを指定します。なお、どのスタイルでも、生成されるバリデーションコードは同じです。

| `style` | 項目のスキーマ | 表記 |
| --- | --- | --- |
| `json` | すべてのスキーマ | JSON の文字列。`ids=[1,2]` をパーセントエンコードした形になります。既定値です。 |
| `form` | 文字列、整数、数値、真偽値のいずれかを要素とする配列 | 要素ごとに1つの組を記述します。例: `ids=1&ids=2` |
| `csv` | 文字列、整数、数値、真偽値のいずれかを要素とする配列 | 要素をコンマで区切ります。例: `ids=1,2`。空の文字列は空の配列になり、コンマは必ず要素の区切りとして読み取られます。 |
| `deepObject` | オブジェクトまたは配列 | 項目名の後に角括弧を記述し、[`requestContentType`](#requestcontenttype) の読み取り規則で読み取ります。例: `filter[status]=open`、`expand[]=a` |

要素は、項目と同じく、そのスキーマに従って読み取ります。文字列の要素は受け取った文字列をそのまま値にし、それ以外のデータ型の要素は JSON として読み込みます。`filter=null` のように項目名だけを名前とする組は、項目のスキーマに従って JSON として読み込みます。また、`deepObject` の項目の組を読み取り規則で読み取れない場合、項目の値は、その組の最初の文字列になります。バリデーションコードは、この値を項目のスキーマに違反する値として拒否します。

### 名前

項目名と、`input` の `object` スキーマのプロパティ名には、次の規則があります。

- 名前は、1文字以上の文字列です。
- 「.」「[」「]」「:」は拒否の理由の表記に使用するため、項目名には使用できません。この表記は、`minLength:tags[]` や `required:address.city` のようになります。
- 一方、プロパティ名には、この4つの文字を使用できます。その場合、拒否の理由は、`required:value["@odata.type"]` のように、名前を角括弧と引用符で囲んで表記します。
- `rules` は項目を項目名で参照するため、項目名は、すべての場所を通して、ファイルの中で重複させられません。

また、JavaScript のオブジェクトが初めから持つ次の名前は、項目名とプロパティ名に使用できません。

```text
constructor  hasOwnProperty  isPrototypeOf  propertyIsEnumerable
toLocaleString  toString  valueOf  __proto__
__defineGetter__  __defineSetter__  __lookupGetter__  __lookupSetter__
```

一方、`X-Request-Date` や `free text` のように、ハイフン、空白、英大文字は使用できます。

## スキーマ

スキーマは、`type` と、そのデータ型のキーワードを持つキーと値の組です。キーワードは JSON Schema に従いますが、使用できるのは、次の表のキーワードと、表に続く3つの節のキーです。そのため、`contains` のようなほかのキーワードはエラーになります。

| `type` | キーワード |
| --- | --- |
| `string` | `minLength`、`maxLength`、`enum`、`pattern`、`format`、`const` |
| `integer` | `minimum`、`maximum`、`exclusiveMinimum`、`exclusiveMaximum`、`multipleOf`、`enum`、`format`、`const` |
| `number` | `minimum`、`maximum`、`exclusiveMinimum`、`exclusiveMaximum`、`multipleOf`、`enum`、`format`、`const` |
| `boolean` | `const` |
| `array` | `items`、`minItems`、`maxItems`、`uniqueItems` |
| `object` | `properties`、`required`、`additionalProperties`、`patternProperties`、`minProperties`、`maxProperties` |
| `any` | なし |

また、スキーマは、`items` と `properties` を通して、何階層でも入れ子にできます。ファイルの[定義](#定義と-ref)への `$ref`、[`allOf`](#allof)、[`anyOf` と `oneOf`](#anyof-と-oneof)、[`not`](#not) としても記述できます。

### `title`

どのデータ型のスキーマにも、表のキーワードに加えて、任意のキーワード `title` を記述できます。`title` は、そのスキーマが表す項目、プロパティ、配列の要素、レスポンスの論理名で、1文字以上の文字列です。

```yaml
age:
  required: true
  schema: { type: integer, title: 年齢, minimum: 18, maximum: 120 }
```

`export-openapi` は、`title` を OpenAPI の文書のスキーマと、Markdown の仕様書の項目の表の `Title` 列に出力します。`title` を記述しても、バリデーションコードと生成されるテストは変わりません。

### 文書用のキー

どのデータ型のスキーマにも、次の任意のキーを記述できます。これらのキーは文書に出力され、記述しても値の判定は変わりません。

| キー | 値 |
| --- | --- |
| `description` | 1文字以上の文字列 |
| `default` | 項目がない場合にサーバーが使用する値。スキーマで有効な値を記述します。 |
| `example` | 値の例。スキーマで有効な値を記述します。 |
| `deprecated` | `true` または `false` |
| `readOnly` | サーバーが送信し、クライアントが送信しない値は `true` |
| `writeOnly` | クライアントが送信し、サーバーがレスポンスに含めない値は `true` |

```yaml
limit:
  required: false
  schema: { type: integer, minimum: 1, maximum: 100, default: 20, description: The number of rows on a page }
```

- 1つのスキーマに記述できるのは、`readOnly: true` と `writeOnly: true` のどちらか一方で、両方を記述するとエラーになります。
- `export-openapi` は、`example` を OpenAPI 3.1 のキーワード `examples` の要素として出力し、ほかのキーは同じ名前で出力します。
- Markdown の仕様書では、`default`、`example`、`deprecated`、`readOnly`、`writeOnly` が `Values` 列に出力されます。また、`description` のある仕様では、項目の表に `Description` 列が追加されます。
- バリデーションコードはこれらのキーを読み取らないため、指定されていない項目はそのまま扱われ、`default` の値は呼び出し側が適用します。

### `nullable`

どのデータ型のスキーマにも、`nullable: true` を記述できます。記述すると、`type` の値に加えて、`null` も有効な値になります。

```yaml
middle_name:
  required: true
  schema: { type: string, minLength: 1, nullable: true }
```

- `nullable: true` のある必須項目は、`null` を受理しますが、キーのない入力は拒否します。
- `enum` の要素は文字列または数値のため、`null` も受理する場合は、`enum` と一緒に `nullable: true` を記述します。
- また、`nullable: true` のあるスキーマでは、`default` と `example` に `null` を記述できます。
- `export-openapi` は、このスキーマを `type: [string, "null"]` のように2つのデータ型で出力します。また、`enum` がある場合は、その要素に `null` を追加します。

### `string`

`string` のスキーマには、次の表のキーワードを単独でも組み合わせても記述できます。バリデーションコードは、スキーマの各キーワードを満たす文字列を受理し、キーワードのないスキーマではすべての文字列を受理します。

| キーワード | 値 |
| --- | --- |
| `minLength`、`maxLength` | 0 以上 9007199254740991 以下の整数。`minLength` は `maxLength` 以下にします。長さは Unicode のコードポイントで数えるため、`😀` の長さは 1 です。 |
| `enum` | 重複のない1つ以上の文字列の配列。値は、大文字と小文字を含めて、いずれかの要素と一致する必要があります。 |
| `pattern` | [パターン](#パターン)の構文で記述した正規表現 |
| `format` | 1文字以上の文字列。バリデーションコードが判定するのは、`date`、`date-time`、`uuid` です。 |
| `const` | 文字列。値は、大文字と小文字を含めて、この文字列と一致する必要があります。 |

`"1"`、`"true"`、`"null"` のように、YAML が別のデータ型として読み込む `enum` の要素は、引用符で囲んで記述してください。

また、`input` のスキーマで `maxLength: 0` を記述する場合は、`minLength: 0` も記述してください。

複数のキーワードを記述したスキーマには、次の規則が適用されます。

- `enum` の各要素と `const` の値は、スキーマのほかのキーワードを満たす必要があります。
- 1つのスキーマに記述できるのは `enum` と `const` のどちらか一方で、両方を記述するとエラーになります。
- また、`input` のスキーマでは、`examples` の `valid` の文字列も、ほかのキーワードを満たす必要があります。
- `input` のスキーマには有効な文字列が1つ以上必要なため、`{ type: string, format: date, maxLength: 9 }` はエラーになります。
- 拒否の判定になった値の理由は、最初に違反したキーワードで、判定の順序は `minLength`、`maxLength`、`enum`、`pattern`、`format`、`const` です。

```yaml
code:
  required: true
  schema: { type: string, minLength: 2, maxLength: 4, pattern: "^[a-z]+$" }
  examples: { valid: ab, invalid: A1 }
```

`email` や `uri` のように、上の3つ以外の `format` は、文書用の注記として扱われます。この場合、バリデーションコードはすべての文字列を受理し、Markdown の仕様書には `not validated` と出力されます。

判定される `format` の値と、その値で受理される文字列は次のとおりです。

| `format` | 受理される文字列 |
| --- | --- |
| `date` | 実在する日付を表す `YYYY-MM-DD`。`2000-02-29` は有効で、`2001-02-29` と `2000-04-31` は無効です。 |
| `date-time` | `YYYY-MM-DDThh:mm:ss` の後に、`Z`、または `+hh:mm` か `-hh:mm` のオフセットを付けた形式。秒の後には、1桁から9桁の小数部を記述できます。`T` と `Z` は英大文字です。時とオフセットの時は 23 以下、分、秒、オフセットの分は 59 以下です。`2000-01-01T23:59:59.123+09:00` は有効で、秒またはオフセットのない値は無効です。 |
| `uuid` | 8桁、4桁、4桁、4桁、12桁の16進数をハイフンでつないだ形式。英大文字と英小文字のどちらも使用できます。 |

なお、対になっていないサロゲートを含む文字列は、どの `string` のスキーマでも `type` の違反になります。

### `integer` と `number`

`integer` の値は、小数部がなく、絶対値が 9007199254740991 以下の数値です。ただし、`format: int64` を記述した場合は、-9223372036854775808 以上 9223372036854775807 以下の整数になります。一方、`number` の値は有限の数値です。

| キーワード | 値 |
| --- | --- |
| `minimum`、`maximum` | 下限と上限。境界の値は有効です。 |
| `exclusiveMinimum`、`exclusiveMaximum` | 下限と上限。境界の値は無効です。 |
| `multipleOf` | 0 より大きい値。項目の値は、この値の倍数である必要があります。 |
| `enum` | 重複のない1つ以上の数値の配列。値は、いずれかの要素と等しい必要があります。`2` と `2.0` は同じ数値です。 |
| `format` | `int32` や `double` のような1文字以上の文字列。文書用の注記として扱われます。ただし、`integer` に記述した `int64` は、値の範囲を広げます。 |
| `const` | 数値。値は、この数値と等しい必要があります。`2` と `2.0` は同じ数値です。 |

- 下限は `minimum` と `exclusiveMinimum` のどちらか一方で記述し、上限も `maximum` と `exclusiveMaximum` のどちらか一方で記述します。また、下限は上限以下にします。
- 下限、上限、`multipleOf` は `18`、`-1.5`、`1e3` のように10進数で記述し、`0x10`、`.inf`、`.nan` はエラーになります。
- `integer` では、これらの値に、絶対値が 9007199254740991 以下の整数を記述します。
- `format: int64` を記述した場合は、境界値、`enum` の要素、`const` に記述できる整数の範囲が広がります。下限は -9223372036854775808、上限は 9223372036854775807 です。一方、`multipleOf` の上限は 9007199254740991 のままです。
- 生成されるコードは、`format: int64` の整数を、TypeScript では `bigint`、Python では `int`、Java では `Long` として扱います。また、JSON の文字列では、すべての桁を読み書きします。なお、TypeScript では、この整数がある仕様の生成コードに、Node.js 22 以降が必要です。
- `number` では、これらの値を有効数字15桁以下で記述し、`multipleOf` は小数点以下6桁までです。
- `multipleOf` を記述すると、下限と上限もその倍数で記述します。そのため、`{ type: integer, minimum: 1, multipleOf: 5 }` はエラーになります。
- `input` のスキーマには、制約を満たす値が1つ以上必要です。そのため、`{ type: integer, exclusiveMinimum: 0, exclusiveMaximum: 1 }` はエラーになります。
- また、`enum` の各要素は、スキーマのほかのキーワードを満たす必要があり、`integer` のスキーマの要素は整数です。
- `const` の値は、スキーマのほかのキーワードを満たす必要があり、下限や上限と同じ形式で記述します。1つのスキーマに記述できるのは `enum` と `const` のどちらか一方で、両方を記述するとエラーになります。
- `const` と異なる値は、理由 `const:<name>` で拒否の判定になります。ただし、スキーマのほかのキーワードの違反が先に判定されます。

`multipleOf` は、値を最短の10進表記にしたうえで、誤差のない10進数の計算で判定されます。そのため、`multipleOf: 0.1` の場合、`0.3` は有効で、`0.15` は無効です。

### `boolean`

値は `true` と `false` で、数値の `1` と文字列の `"true"` は `type` の違反になります。

キーワード `const` には、`true` か `false` を記述します。この場合、もう一方の値は、理由 `const:<name>` で拒否の判定になります。

```yaml
agreed:
  required: true
  schema: { type: boolean, const: true }
```

どのデータ型でも、`const` と `nullable: true` を記述したスキーマでは、`null` も有効です。この場合、`export-openapi` は、このスキーマを、`const` の値と `null` を要素とする `enum` で出力します。

生成されるコードでは、TypeScript のすべての `const` と、Python の文字列の `const` が、リテラル型になります。一方、Python のほかのデータ型の `const` と、Java の `const` は、スキーマのデータ型のままです。

### `array`

| キーワード | 必須と任意 | 値 |
| --- | --- | --- |
| `items` | 必須 | 各要素のスキーマ |
| `minItems`、`maxItems` | 任意 | 0 以上 9007199254740991 以下の整数。`minItems` は `maxItems` 以下にします。 |
| `uniqueItems` | 任意 | `true` を記述すると、等しい要素が2つある配列を拒否します。既定値は `false` です。 |

`input` のスキーマでは、`maxItems` を 1 以上にします。

`uniqueItems: true` を記述できるのは、`items` のデータ型が `string`、`integer`、`number`、`boolean` の配列です。一方、配列の配列と、オブジェクトの配列ではエラーになります。

- 数値は値で比較されるため、`1` と `1.0`、`100` と `1e2`、`0` と `-0` はそれぞれ等しい要素です。
- 文字列はコードポイントで比較されるため、`a` と `A` は異なる要素です。
- `items` に `nullable` がある場合、2つの `null` は等しい要素です。
- 等しい要素が2つある配列は、理由 `uniqueItems:<name>` で拒否の判定になります。ただし、要素の違反と、`minItems`、`maxItems` の違反が先に判定されます。
- `input` のスキーマでは、`items` に `minItems` 個以上の異なる値が必要です。そのため、`{ type: array, items: { type: boolean }, uniqueItems: true, minItems: 3 }` はエラーになります。

### `object`

| キーワード | 必須と任意 | 値 |
| --- | --- | --- |
| `properties` | 任意 | プロパティ名とスキーマの組 |
| `required` | 任意 | 必須のプロパティ名の配列。各名前は `properties` のキーで、記述できるのは1回です。 |
| `additionalProperties` | 任意 | `properties` にないプロパティの扱いを決める `true`、`false`、またはスキーマ。既定値は `true` です。 |
| `patternProperties` | 任意 | パターンとスキーマの組。`properties` にないプロパティのうち、名前がパターンに一致するものに適用されます。 |
| `minProperties`、`maxProperties` | 任意 | 0 以上 9007199254740991 以下の整数。`minProperties` は `maxProperties` 以下にします。値が持つプロパティの数の下限と上限です。 |

`required` にないプロパティは任意です。また、`properties` にないプロパティの判定は、`additionalProperties` の値で次のように決まります。

| `additionalProperties` | `properties` にないプロパティ |
| --- | --- |
| `true`、またはキーなし | バリデーションコードが無視します。 |
| `false` | 理由 `additionalProperties:<name>` で拒否の判定になります。この名前は、オブジェクトの名前です。 |
| スキーマ | そのスキーマで判定されます。違反した値の理由は、`minLength:labels.env` のように、キーワードとキーで表されます。 |

`properties` がなく、`additionalProperties` にスキーマを記述したオブジェクトは、キーとそのスキーマの値を対応づけるマップになります。

```yaml
labels:
  required: false
  schema:
    type: object
    additionalProperties: { type: string, minLength: 1, maxLength: 63 }
```

- Zod がオブジェクトからキー `__proto__` を除くため、バリデーションコードは、このキーをスキーマの判定の対象から除きます。そのため、このキーの値は受理され、ハンドラーはこのキーのないオブジェクトを渡します。一方、`constructor` のような JavaScript のオブジェクトのほかの名前は、通常のキーとして判定されます。
- また、`input` のスキーマでは、このスキーマの `pattern` に対する `examples` を、スキーマの中に記述します。
- なお、生成されるコードは、これらのプロパティを言語ごとの形式で保持します。その形式は、TypeScript ではオブジェクトの残りのキー、Python では `dict` のフィールド、Java では `Map` のコンポーネントです。
- Java では、レスポンスのレコードの `Map` のコンポーネントの名前は `additionalProperties` です。そのため、Jackson でこのレコードを JSON から読み込むと、この名前のキーはコンポーネント自体に対応づけられます。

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

`minProperties` と `maxProperties` は、値が持つすべてのプロパティを数えます。そのため、`properties` にないプロパティと、キー `__proto__` も数に含まれます。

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

- プロパティの数が `minProperties` より少ないオブジェクトは、理由 `minProperties:<name>` で拒否の判定になります。また、`maxProperties` より多いオブジェクトの理由は `maxProperties:<name>` です。この2つは、プロパティの違反より先に判定されます。
- `input` のスキーマでは、`maxProperties` を必須のプロパティの数以上にします。さらに、任意のプロパティを持つスキーマでは、その数に 1 を加えた値以上にします。
- `input` のスキーマには、有効なオブジェクトが1つ以上必要です。そのため、`additionalProperties: false` のスキーマで、`minProperties` が `properties` の数を超えるとエラーになります。

`patternProperties` のパターンは、[パターン](#パターン)の構文で記述した正規表現です。`string` の `pattern` と同じく、名前のどこかにパターンと一致する部分があれば、その名前は一致します。

```yaml
attributes:
  required: false
  schema:
    type: object
    additionalProperties: false
    patternProperties:
      "^x-": { type: string, minLength: 1 }
```

- 名前がパターンに一致するプロパティの値は、そのパターンのスキーマで判定されます。この判定に違反した値の理由は、`minLength:attributes.x-id` のように、キーワードとキーで表されます。
- 2 つのパターンに一致する名前の値は、両方のスキーマで判定されます。その順序は、ファイルの記述順です。
- 一方、`properties` になく、どのパターンにも一致しない名前の判定は、`additionalProperties` の値で決まります。
- なお、`properties` の名前に一致するパターンと、空の名前だけに一致するパターンは、エラーになります。
- パターンに一致しない名前は、`additionalProperties` の対象として残す必要があります。そのため、`.*` のようにすべての名前に一致するパターンはエラーになります。
- また、バリデーションコードは、キー `__proto__` を、パターンの対象外の名前として扱います。
- `input` のスキーマでは、`patternProperties` のスキーマに `pattern` を記述する場合、そのスキーマの中に `examples` を記述します。
- 一方、スタイル `deepObject` の項目と、フォームのボディのフィールドには、`patternProperties` のないスキーマを記述します。
- 生成されるコードは、パターンに一致したプロパティを、TypeScript ではオブジェクトの残りのキーとして扱います。このとき、`properties` にないほかのプロパティも、そのまま残ります。Python では、パターンごとに `pattern_1`、`pattern_2` のような名前の `dict` のフィールドとして扱います。Java では、`patternProperties` という名前の `Map` のコンポーネント1つとして扱います。また、`additionalProperties` のスキーマで判定したプロパティも、この `Map` に含めます。
- Java では、入力のバリデーションコードが `patternProperties`、`minProperties`、`maxProperties` を判定します。一方、レスポンスのレコードは、プロパティを受け取ったまま保持します。そのため、生成されるテストは、これらのキーワードを満たす値をレコードに指定します。

### `any`

`type: any` のスキーマは、文字列や `null` から配列やオブジェクトまで、どのデータ型の JSON の値も受理します。記述できるのは[文書用のキー](#文書用のキー)です。また、`null` は最初から有効な値のため、`nullable` はエラーになります。

```yaml
metadata:
  required: false
  schema: { type: any, description: Data that the server stores as it is }
```

- データ型が `any` の必須の項目とプロパティは、`null` を受理しますが、キーのない入力は拒否します。
- データ型が `any` の項目を、条件の `when`、`require`、`forbid` に記述すると、エラーになります。
- また、`export-openapi` は、このスキーマを `type` なしで出力します。
- なお、生成されるコードは、この値を TypeScript では `unknown`、Python では `Any`、Java では `JsonNode` として扱います。

### 定義と `$ref`

トップレベルの `definitions` でスキーマに名前を付けると、`$ref` を記述したスキーマは、その名前のスキーマになります。1 つの定義は、複数の項目、プロパティ、レスポンスから参照できます。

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

- 定義の名前は、英大文字で始まり、英字と数字で構成します。`^[A-Z][A-Za-z0-9]*$` に一致する名前です。
- `$ref` は、同じファイルの定義の名前を使用して、`"#/definitions/<Name>"` の形式で記述します。`definitions` にない名前を記述すると、エラーになります。
- `$ref` と同じ階層には、`nullable` と[文書用のキー](#文書用のキー)を記述できます。ほかのキーを記述すると、エラーになります。
- `pattern` のある `string` の定義では、`examples` を定義の中に記述します。
- 値は、定義のスキーマで判定されます。また、理由には、定義を参照している場所の名前が入り、`minLength:folder.name` のようになります。
- `export-openapi` は、定義を `components.schemas` に、`$ref` を `#/components/schemas/<Name>` として出力します。なお、同じ名前のスキーマが仕様ファイルの間で異なる場合は、エラーを報告します。

生成されるコードでは、定義ごとに、その名前のコードが 1 つ作成されます。

| 言語 | データ型が `object` の定義 | そのほかのデータ型の定義 |
| --- | --- | --- |
| TypeScript | 定数とデータ型 | 定数とデータ型 |
| Python | モデルクラス | データ型の別名 |
| Java | レコード | 値を読み取るメソッド。Java にはデータ型の別名がないためです。なお、この種類の定義が自分自身を参照する場合は、コンポーネント `value` を 1 つ持つレコードになります。 |

定義は、自分自身を参照できます。`Folder` は直接参照していますが、ほかの定義を経由した参照も記述できます。このような定義には、次の規則が適用されます。

- 定義には、大きさが有限の値が必要です。そのため、自分自身に戻る参照がすべて必須のプロパティを通る定義は、エラーになります。`minItems` が 1 以上の配列を通る場合も同じです。
- テストパターンは、1 つの項目の中で入れ子になった同じ定義を、2 つ目まで対象にします。たとえば、`Folder` の中の 2 つ目の `Folder` にはテストパターンがあります。一方、3 つ目の `Folder` にはありません。
- このような定義を持つ項目の値は、配列とオブジェクトを 100 階層まで入れ子にできます。階層数は、スカラー値が 0、`[]` と `{}` が 1 です。バリデーションコードは、スキーマで判定する前に、階層数が 100 を超える値を理由 `depth:<name>` で拒否します。`<name>` は項目の名前です。
- テストパターンの行 `value:<name>:levels-100` は、100 階層の値を受理します。また、行 `value:<name>:levels-101` は、101 階層の値を拒否します。

### `allOf`

`allOf` を記述したスキーマは、2 つ以上のオブジェクトのスキーマのリストを持ちます。このスキーマは、リストのすべてのメンバーが受理する値を受理します。`allOf` は、`type` の代わりに記述します。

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

- メンバーには、データ型が `object` のスキーマ、そのスキーマへの `$ref`、`allOf` を記述したスキーマを指定できます。
- プロパティ名は、メンバーの間で重複しないように指定します。2 つのメンバーに同じプロパティ名があると、エラーになります。
- `nullable` と[文書用のキー](#文書用のキー)は、`allOf` と同じ階層に記述します。メンバーには、次のキーを記述できず、記述するとエラーになります。
  - `nullable`
  - `additionalProperties`
  - `patternProperties`
  - `minProperties`
  - `maxProperties`
- apitool は、すべてのメンバーのプロパティと必須の名前を持つ 1 つのオブジェクトとして、値を判定します。拒否する値の理由は、リストの順で最初に拒否するメンバーの理由で、`required:dog.name` のようになります。
- 生成されるコードは、すべてのメンバーのプロパティを持つ 1 つのデータ型になります。また、`export-openapi` は、メンバーを `allOf` に出力します。

### `anyOf` と `oneOf`

`anyOf` または `oneOf` を記述したスキーマは、`type` の代わりに、2 つ以上のスキーマのリストを持ちます。`anyOf` は 1 つ以上のメンバーが受理する値を受理し、`oneOf` はちょうど 1 つのメンバーが受理する値を受理します。

```yaml
contact:
  required: false
  schema:
    anyOf:
      - { type: string, minLength: 3 }
      - { type: integer, minimum: 1 }
    nullable: true
```

- `nullable` と[文書用のキー](#文書用のキー)は、リストと同じ階層に記述します。`nullable: true` がある場合、スキーマは、メンバーを判定する前に `null` を受理します。
- 拒否する値の理由は、`anyOf:<name>` または `oneOf:<name>` です。
- バリデーションコードは、リストの順にメンバーを判定します。`anyOf` は最初に受理したメンバーで判定を終了し、`oneOf` は 2 つ目に受理したメンバーで判定を終了します。
- `oneOf` のメンバーには、そのメンバーだけが受理するテスト値が必要です。テスト値がすべてほかのメンバーにも受理されるメンバーは、エラーになります。たとえば、`number` と並べた `integer` が該当します。この場合は、`discriminator` を追加するか、ほかのメンバーにない必須のプロパティを追加してください。
- この形式のクエリ、パス、ヘッダーの項目は、JSON のテキストとして読み取られます。また、JSON として解析できないテキストは、文字列のまま扱われます。そのため、`ref=1` は数値の 1 になります。
- フォームのフィールドと、スタイルが `deepObject` の項目には、この形式を含まないスキーマを記述します。条件の `when` に記述する項目も同じです。

テストパターンには、この形式の項目とプロパティについて、次の行があります。

| 行 | 値 | 期待する結果 |
| --- | --- | --- |
| `value:<name>:member-<n>` | スキーマが受理する、メンバー `n` の有効な値 | 受理 |
| `value:<name>:member-<n>:<kind>` | メンバー `n` のそのほかのテスト値 | その値に対するスキーマの判定 |
| `value:<name>:member-<n>.<property>:<kind>` | メンバー `n` の中のプロパティまたは要素のテスト値 | その値に対するスキーマの判定 |
| `value:<name>:no-member` | `"x"`、`0`、`true`、`[]`、`{}` のうち、すべてのメンバーが拒否する最初の値 | 拒否 |
| `value:<name>:two-members` | `oneOf` で、2 つのメンバーが受理する最初のテスト値 | 拒否 |

生成されるコードでは、コールバックは、値を受理したメンバーの値を受け取ります。

| 言語 | 値のデータ型 | コールバックでメンバーを区別する方法 |
| --- | --- | --- |
| TypeScript | メンバーのデータ型のユニオン | `discriminator` のプロパティ、または `typeof` などのチェック |
| Python | メンバーのデータ型のユニオン | `isinstance` または `match` |
| Java | シールインターフェース | レコードごとのパターンを使用した `switch` |

Java のインターフェースは、スキーマが定義の場合、その定義の名前になります。そのほかの場合は、入れ子のレコードと同じ規則で、項目とプロパティから名前が決まります。データ型が `object` の定義への `$ref` のメンバーは、その定義のレコードです。それ以外のメンバーは、インターフェースの中のレコード `Member<n>` になり、`<n>` はリストでの順番で、1 から始まります。なお、データ型が `object` 以外のメンバーのレコードは、コンポーネント `value` を 1 つ持ちます。

### `discriminator`

`oneOf` と同じ階層に `discriminator` を記述すると、1 つのプロパティのテキストで、値を判定するメンバーが決まります。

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

- `propertyName` にはプロパティの名前を記述し、`mapping` にはテキストとメンバーの `$ref` の対応を記述します。
- メンバーには、データ型が `object` の定義への `$ref` を、ほかのキーなしで記述します。その定義では、このプロパティを必須にし、データ型を `string` にして、`mapping` のキーを受理するようにします。
- `mapping` は、メンバーと過不足なく対応させます。各メンバーを 1 つ以上のキーの値にし、各値をメンバーの `$ref` にしてください。
- 値は、キーに対応するメンバーで判定されます。拒否する値の理由は、そのメンバーの理由で、`minLength:source.number` のようになります。
- バリデーションコードは、プロパティのない値、`mapping` にないテキスト、データ型が `object` 以外の値を、`discriminator:<name>` で拒否します。

テストパターンには、キーごとに行 `value:<name>:mapped-<key>` があり、そのメンバーの基本の値を使用します。行 `value:<name>:not-mapped` は、プロパティにテキスト `__invalid__` を持ちます。一方、行 `value:<name>:no-property` は、プロパティを持ちません。この 2 つの行は、最初のメンバーの基本の値を使用します。2 つ目以降のメンバーには、同じ 2 つの行が `not-mapped:member-<n>` と `no-property:member-<n>` の名前であります。また、メンバーのプロパティには、項目の名前を使用した専用の行があり、`value:source.number:min-1` のようになります。

### `not`

`not` で記述したスキーマは、`not` のスキーマに違反する値を、データ型を問わず受理します。一方、`not` のスキーマを満たす値は、理由 `not:<name>` で拒否の判定になります。

```yaml
reference:
  required: false
  schema: { not: { type: string, enum: [none, unknown] } }
```

- このスキーマに記述できるのは、`not` と[文書用のキー](#文書用のキー)です。そのため、`type` と `nullable` を `not` と同じ階層に記述すると、エラーになります。
- `null` は、ほかの値と同じ方法で判定されます。そのため、`not` のスキーマが `null` を拒否する場合は有効で、そのスキーマに `nullable: true` を記述すると無効になります。
- `input` のスキーマでは、`not` の下に `pattern` を記述する場合、そのスキーマの中に `examples` を記述します。
- `input` のスキーマには、テスト値の中に有効な値が1つ以上必要です。そのため、`{ not: { type: any } }` はエラーになります。
- また、`not` のスキーマから `$ref` をたどって同じスキーマに戻る記述は、エラーになります。
- 同様に、スタイル `deepObject` の項目と、フォームのボディのフィールドには、`not` のないスキーマを記述します。
- さらに、`not` で記述した項目を条件の `when` に記述すると、エラーになります。
- なお、`export-openapi` は、このスキーマをキーワード `not` で出力します。
- 生成されるコードは、この値を、データ型が [`any`](#any) の値と同じ方法で扱います。また、Java では、入力のバリデーションコードが `not` を判定し、レスポンスのレコードは値を受け取ったまま保持します。

## パターン

`pattern` には、次の表の構文で正規表現を記述します。apitool は、TypeScript、Python、Java のバリデーションコードが同じ判定をするように、このパターンを各言語の構文に変換します。

パターンは、文字列の一部に一致すれば一致と判定されるため、文字列の全体に一致させる場合は `^` と `$` を付けてください。たとえば、`abc` は `xabcy` に一致しますが、`^abc$` は `xabcy` に一致しません。

| 構文 | 意味 |
| --- | --- |
| 文字 | その文字 |
| `.` | ラインフィードを除く任意の1文字 |
| `[abc]`、`[a-z]` | 列挙した文字、または範囲の文字のいずれか1文字 |
| `[^abc]` | 列挙した文字を除く任意の1文字 |
| `^` | 文字列の先頭 |
| `$` | 文字列の末尾。末尾のラインフィードの手前には一致しません。`^abc$` は、`abc` の後にラインフィードが続く文字列に一致しません。 |
| `(...)` | グループ |
| `a\|b` | `a` または `b` |
| `*`、`+`、`?` | 直前の要素の0回以上、1回以上、0回または1回の繰り返し |
| `{n}`、`{n,}`、`{n,m}` | 直前の要素の `n` 回、`n` 回以上、`n` 回以上 `m` 回以下の繰り返し |
| `\` と特殊文字 | リテラルとしての特殊文字 |

この構文には、次の規則があります。

- 特殊文字は `\ ^ $ . * + ? ( ) [ ] { } |` で、リテラルとして使用する場合は、閉じる側の `)`、`]`、`}` も含めて、前に `\` を付けます。
- `[...]` の中では、特殊文字に加えて `-` にも `\` を付けるため、正負の符号は `[\+\-]` と記述します。また、`[` の直後の `^` は文字クラスを否定し、文字の範囲はコードポイントの小さい文字から記述します。
- 1つの要素に指定できる繰り返しは1つで、`a+?` と `a**` はエラーになり、`^` と `$` には繰り返しを指定できません。
- `\` の後には特殊文字を記述するため、`\d`、`\w`、`\s`、`\n` はエラーになり、数字は `[0-9]` と記述します。
- `(?:...)` とフラグのほか、先読み、後読み、後方参照もエラーになります。
- 1文字は Unicode の1コードポイントで、`^.$` は `😀` に一致します。
- 繰り返しを展開したパターンの長さは 1000 文字までで、`^.{12000}$` はエラーになります。また、グループ、繰り返し、文字クラスの入れ子は 100 階層までです。

YAML では、単一引用符で囲むと `\` をそのまま記述できます。

```yaml
schema: { type: string, pattern: '^[0-9]+\.[0-9]{2}$' }
```

### パターンの例

`input` の `string` のスキーマに `pattern` を記述すると、`examples` に2つの文字列が必要になります。`valid` はパターンに一致する文字列、`invalid` は一致しない文字列で、生成されるテストは、`valid` を受理する値、`invalid` を拒否する値として使用します。apitool は、ファイルを読み込むときに、この2つの文字列がパターンに一致するかどうかを確認します。

場所の直下の項目では `examples` を `schema` と同じ階層に記述しますが、プロパティと配列の要素では、スキーマの中に記述します。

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

なお、`pattern` のないスキーマに `examples` を記述すると、エラーになります。

## `rules`

`rules` には、場所の直下の項目の間の条件を、配列で記述します。1つの条件は、特定の項目が特定の値の場合に、指定が必須になる任意項目と、指定できない任意項目を定めます。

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

| キー | 必須と任意 | 値 |
| --- | --- | --- |
| `id` | 必須 | 「:」を含まない1文字以上の文字列。条件の間で重複させられません。YAML が数値として読み込む id は、引用符で囲んでください。 |
| `when` | 必須 | 項目名と、値、`{ present: true }`、`{ present: false }` のいずれかとの組。1つ以上記述します。 |
| `require` | どちらか一方が必須 | 指定が必須になる任意項目の配列 |
| `forbid` | どちらか一方が必須 | 指定できない任意項目の配列 |
| `response` | 任意 | この条件に違反した入力へのレスポンス。[`output`](#output) のレスポンスと同じキーを記述します。`status` には整数を記述します。既定値は `output.rejected` です。 |

- 条件は、`when` のすべての項目が指定され、それぞれの値が記述した値と等しい入力に適用されます。そのため、指定されていない項目や、値の異なる項目が1つでもある入力は、その条件を満たします。
- `when` に記述できる項目のデータ型は `string`、`integer`、`number`、`boolean` で、値には、その項目のスキーマで有効な値を記述します。
- `when` に `{ present: true }` と記述した項目は、その項目を指定した入力で一致します。一方、`{ present: false }` は、その項目を指定しない入力で一致します。この書き方では、項目のデータ型を問いません。

  ```yaml
  rules:
    - id: one-way-to-name-the-customer
      when: { customer: { present: true } }
      forbid: [customer_email]
  ```

- `require` と `forbid` には、合わせて1つ以上の項目を記述しますが、記述できる項目は `required: false` の任意項目です。また、`when` に `present` で記述する項目も、任意項目にします。
- `require`、`forbid`、`present` の項目には、`null` を拒否するスキーマが必要です。これらの箇所では、バリデーションコードが `null` と未指定の項目を区別できないためです。そのため、`nullable: true` のある項目、データ型が `any` の項目、`null` が有効になる `not` の項目を記述すると、エラーになります。
- `when` に記述した `nullable: true` のある項目は、記述した値と等しい場合に一致します。そのため、値が `null` の入力には、その条件は適用されません。
- 1つの条件の中で1つの項目を記述できるのは、`when`、`require`、`forbid` を通して1か所です。
- 入力は、これらの条件をすべて満たすと受理されます。

また、パターン表の各行で、すべての条件を満たす入力を作れる必要があります。たとえば、`when` が同じ2つの条件の一方がある項目を必須にし、もう一方がその項目を禁止すると、登録は `rule_conflict` のエラーで失敗します。

## `output`

`output` には、エンドポイントのレスポンスを記述します。`accepted` と `rejected` は必須です。それ以外のキーを記述すると、そのキーの名前でレスポンスが1つ追加されます。

| キー | 値 |
| --- | --- |
| `accepted` | 入力を受理した場合のレスポンス |
| `rejected` | 入力を拒否した場合のレスポンス |
| 任意の名前 | 受理した入力に対して、開発者のコードが選択するレスポンス。サーバーにないレコードへの 404 などです。 |

任意の名前は、英小文字で始め、英小文字、数字、`_` を続けます。生成されるコードは、レスポンスごとに、その名前を付けたデータ型を持ちます。そのため、1つの仕様の中の名前は、`_` を除いても互いに異なる必要があり、`not_found` と `notfound` を両方記述するとエラーになります。

レスポンスには、次のキーを記述します。

| キー | 必須 | 値 |
| --- | --- | --- |
| `status` | 必須 | HTTP のステータスコード。100 以上 599 以下の整数です。任意の名前のレスポンスの1つには、整数の代わりに `default` と記述できます。その場合、ステータスコードは開発者のコードが指定します。 |
| `description` | 任意 | 文書に出力する、レスポンスの説明。1文字以上の文字列です。既定値は、`Response for an accepted input` のように、どのレスポンスかを表す文です。 |
| `schema` | 任意 | レスポンスボディの[スキーマ](#スキーマ)。`schema` のないレスポンスには、ボディがありません。 |
| `headers` | 任意 | レスポンスのヘッダー。ヘッダー名ごとに、`true` または `false` の `required` と `schema` を記述します。この `schema` のデータ型は、`string`、`integer`、`number`、`boolean` のいずれかです。 |
| `contentType` | 任意 | ボディのコンテンツタイプ。`contentType` を記述するレスポンスには、`schema` が必要です。既定値は `application/json` です。ほかに、`application/problem+json` のように `+json` で終わるタイプと、`text/plain`、`application/octet-stream` を記述できます。 |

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

1つの仕様のレスポンスには、次の規則があります。

- 任意の名前のレスポンスの `status` は、`output` のほかのどの `status` とも異なる値にします。`accepted` と `rejected` には、同じステータスを記述できます。
- `4XX` のようなステータスの範囲を記述すると、エラーになります。
- ヘッダー名には、HTTP のヘッダー名に使用できる文字を使います。1つのレスポンスのヘッダー名は、大文字と小文字の違いを除いても互いに異なる必要があります。
- ヘッダー名に `content-type` を記述すると、エラーになります。このヘッダーは、ハンドラーが `contentType` から出力します。
- `contentType` が `text/plain` のレスポンスでは、文字列がボディになります。そのため、`schema` には、`nullable` のないデータ型 `string` のスキーマを記述します。
- 一方、`contentType` が `application/octet-stream` のレスポンスでは、バイト列がボディになります。この場合の `schema` は、`{ type: string }` か `{ type: string, format: binary }` です。

このスキーマは、OpenAPI と Markdown の仕様書のレスポンスの節と、生成されるコードの Output のデータ型になります。生成されるテストは、Output の各データ型に、有効な値と制約に違反する値を入力します。このテストは、有効な値が1つ以上あるデータ型について生成されます。また、生成される各テストパターンには、期待するレスポンスの `status` が記録されます。

`output` のスキーマと、条件の `response` のスキーマは、`input` のスキーマと同じ形式ですが、次の点が異なります。

- `pattern` に `examples` は不要で、`examples` キーを記述するとエラーになります。
- プロパティ名に「.」「[」「]」「:」を使用できますが、JavaScript のオブジェクトが初めから持つ名前は、ここでも使用できません。
- `minLength` のない `maxLength: 0`、`maxItems: 0`、有効な値のない数値の範囲を記述できます。

## 入力の判定

生成されるバリデーションコードは、仕様が宣言した場所ごとにキーを持つ1つのオブジェクトとして、入力を受け取ります。

```json
{
  "path": { "order_id": "00000000-0000-4000-8000-000000000000" },
  "query": { "dry_run": true, "limit": 5 },
  "header": {},
  "body": { "code": "ABC-1", "price": 0.3, "lines": [{ "sku": "A" }] }
}
```

- 宣言した場所は、項目が空の場合も含めてオブジェクトとして指定する必要があり、場所のない入力は、理由 `type:<location>` で拒否の判定になります。
- 値は、JSON のデータ型のまま判定されます。そのため、`integer` の項目への文字列 `"5"` と、`boolean` の項目への文字列 `"true"` は、`type` の違反になります。この違反を避けるには、クエリ、ヘッダー、パスの文字列を、呼び出し側がバリデーションの前に変換してください。生成される[ハンドラー](#ハンドラー)は、この変換をします。
- `null` は、`nullable: true` のない項目では、任意項目を含めて `type` の違反になります。そのため、任意項目を指定しない場合はキーを省略します。
- 一方、仕様にない場所、項目、プロパティは無視されます。

バリデーションコードは、入力を拒否する場合、違反した項目ごとに1つ、違反した条件ごとに1つの理由を返します。

| 理由 | 意味 |
| --- | --- |
| `required:<name>` | 必須の項目またはプロパティの不足 |
| `<keyword>:<name>` | そのキーワードへの違反。`minimum:age` や `type:plan` のようになります。 |
| `additionalProperties:<name>` | `properties` にないプロパティを持つオブジェクト |
| `uniqueItems:<name>` | 等しい要素が2つある配列 |
| `anyOf:<name>` | `anyOf` のどのメンバーも受理しない値 |
| `oneOf:<name>` | `oneOf` のどのメンバーも受理しない値、または 2 つのメンバーが受理する値 |
| `not:<name>` | `not` のスキーマを満たす値 |
| `discriminator:<name>` | `discriminator` のプロパティでメンバーが決まらない値 |
| `depth:<name>` | 自分自身を参照する定義を持つ項目で、配列とオブジェクトの入れ子が 100 階層を超える値 |
| `rule:<id>` | その条件への違反 |

項目の中の名前は、プロパティを「.」、配列の要素を `[]` で表します。たとえば、`required:address.city`、`minLength:tags[]`、`enum:lines[].sku` と表記されます。

## ハンドラー

ハンドラーは、プラットフォームの HTTP リクエストを、生成されたバリデーションコードに渡すコードで、apitool が生成します。ハンドラーはリクエストから入力を作成して判定し、仕様のレスポンスのいずれかを返します。

- TypeScript のハンドラーは、1つのモジュールです。各レスポンスのボディは、開発者の記述するコールバックが返します。apitool は、これらのコールバックを宣言した[スターターファイル](#スターターファイルとサービスファイル)も出力します。開発者は、このファイルからエンドポイントの処理を書き始められます。
- Python と Java のハンドラーは、各プラットフォームの公式サンプルと同じ構成です。エントリーファイルは、プラットフォームが読み込む関数で、公式サンプルと同じ名前とシグネチャーを持ちます。検証ファイルは、プラットフォームのリクエストを読み取って検証します。不正な入力には、[入力の判定](#入力の判定)の理由を保持する例外を送出します。エントリーファイルは、不正な入力に自ら応答し、正しい入力を[サービスファイル](#スターターファイルとサービスファイル)に渡します。開発者は、サービスファイルにエンドポイントの処理を記述します。

### プラットフォームの指定

`generate-stubs` は、バリデーションコードと同じ場所に、ハンドラーと、スターターファイルまたはサービスファイルを出力します。`generate-tests` は、テストコードと同じ場所にハンドラーのテストとリクエストケースファイルを出力します。`verify` は、ハンドラー、ハンドラーのテスト、リクエストケースファイルも比較します。プラットフォームは引数 `platform`（CLI では `--platform`）で指定し、引数がない場合は仕様の [`platform`](#platform) キーが使用されます。言語も同様に、`--lang` がない場合は [`language`](#language) キーが使用されます。

```bash
# 仕様に language: typescript と platform: aws-lambda を記述した場合
apitool generate-stubs --endpoint users.create --out ./generated
apitool generate-tests --endpoint users.create --out ./generated

# 引数で言語とプラットフォームを指定する場合
apitool generate-stubs --endpoint users.create --lang python --platform azure-functions --out ./generated
```

引数 `platform` に3つの値以外を指定すると、操作は `argument` のエラーで失敗します。そのメッセージは `Specify one of aws-lambda, azure-functions, google-cloud-functions for the argument "platform".` です。

### リクエストから入力を作成する方法

ハンドラーは、[入力の判定](#入力の判定)で説明した入力のオブジェクトを、仕様が宣言した場所ごとにキーを持つ形で作成します。

- `path`、`query`、`header` は、リクエストに含まれる宣言済みの項目を持つオブジェクトになります。パスとクエリの項目は、大文字と小文字も含めて名前が同じ項目を探しますが、ヘッダーの項目は ASCII の大文字と小文字を区別せずに探し、仕様に記述した名前で格納します。リクエストにない項目は、オブジェクトに含まれません。
- スキーマの `type` が `string` の項目は、受け取った文字列をそのまま値にし、ほかのデータ型の項目は、文字列を JSON として読み込んだ値にします。たとえば、`limit=5` は数値の `5`、`dry_run=true` は真偽値の `true`、`tags=["a","b"]` は配列になります。これらの項目の文字列を JSON として読み込めない場合は、文字列がそのまま値になります。そのため、バリデーションコードは、その項目を `type` の違反として拒否します。ただし、データ型が `any` の項目と、`not` で記述した項目では、この値が文字列として判定されます。
- `cookie` は、`Cookie` ヘッダーに含まれる宣言済みの項目を持つオブジェクトになります。ハンドラーは、ヘッダーの文字列を `;` で分割し、各部分の前後にある空白とタブを取り除きます。その後、各部分は、最初の `=` で名前と文字列に分割され、`=` のない部分は Cookie として扱われません。また、Cookie は大文字と小文字も含めて名前が同じ項目に対応し、ヘッダーに同じ名前が複数ある場合は、最後の文字列が使用されます。なお、文字列の引用符とパーセントエンコードは、変換されません。
- Google Cloud Run functions のハンドラーは、パスの項目をリクエストのパスから読み取ります。Functions Framework がすべてのパスのリクエストを関数に渡すので、ハンドラーは、リクエストのパスが仕様の `path` に一致するかを確認します。`path` の `{name}` は、「/」を含まない任意の文字列に対応します。ハンドラーは、この文字列のパーセントエンコードを UTF-8 としてデコードします。リクエストのパスが仕様の `path` と一致しない場合、ハンドラーはパスの項目をすべて省略するので、バリデーションコードがリクエストを拒否します。2桁の16進数が続かない `%` を含む文字列と、UTF-8 としてデコードできない文字列の場合も同様です。
- AWS Lambda のハンドラーは、ペイロードバージョン 2.0 では `cookies` から Cookie を取得します。一方、バージョン 1.0 では、`Cookie` ヘッダーから取得します。
- [スタイル](#クエリ項目のスタイル)のあるクエリ項目は、そのスタイルに従って読み取ります。このうち `form` と `deepObject` は、クエリのすべての組を読み取ります。AWS Lambda のハンドラーは、ペイロードバージョン 2.0 では `rawQueryString` から組を取得します。バージョン 1.0 では、`multiValueQueryStringParameters` から取得します。一方、Azure Functions のハンドラーは、リクエストの URL から取得します。Google Cloud Run functions のハンドラーは、すべてのクエリ項目をリクエストのクエリ文字列から読み取ります。スタイルのない項目は、クエリに同じ名前が複数ある場合、最後の文字列を使用します。
- ボディがない場合と、ボディが `null` または空の文字列の場合、`body` は `{}` です。それ以外のボディは JSON として読み込み、その値をそのまま使用します。読み込めない場合は `body` キーが省略されるので、バリデーションコードが `type:body` で拒否します。なお、ボディに必須項目がある仕様では、ボディがないリクエストでも、ハンドラーが `body` キーを省略します。この入力は、必須項目の不足と `type:body` のどちらの形でも、拒否の判定になるためです。
- 項目 `$root` のある仕様では、ボディの文字列を JSON として読み取った値が、`body` の値になります。一方、ボディがないリクエスト、ボディが `null` または空の文字列のリクエスト、JSON として読み取れないボディでは、`body` のキーが省略されます。この場合、バリデーションコードは、理由 `required:$root` で入力を拒否します。
- [`requestContentType`](#requestcontenttype) が `application/x-www-form-urlencoded` の仕様では、それ以外のボディを読み取り規則で読み取ります。この規則で読み取れないボディは、JSON として読み込めない場合と同じ扱いになります。
- `requestContentType` が `multipart/form-data` の仕様では、ボディのバイト列を、パートの規則で読み取ります。この規則で読み取れないボディと、ボディのないリクエストは、JSON として読み込めない場合と同じ扱いになります。
- `requestContentType` が `application/octet-stream` の仕様では、ボディのバイト列を Base64 にした文字列が、`body` の値になります。
- パートまたはバイト列のボディでは、AWS Lambda のハンドラーは、`isBase64Encoded` が `true` の場合に、Base64 からデコードしたバイト列を使用します。それ以外の場合は、ボディの文字列を UTF-8 にしたバイト列を使用します。一方、Azure Functions のハンドラーは、3つの言語とも、このボディをバイト列として読み込みます。
- AWS Lambda では、`isBase64Encoded` が `true` の場合、ボディを Base64 からバイト列にデコードします。次に、そのバイト列を UTF-8 の文字列にデコードしてから読み込みます。デコードの対象は、標準の Base64 の文字とパディングで記述し、長さが4の倍数の文字列です。それ以外の文字列と、UTF-8 としてデコードできないバイト列は、JSON として読み込めない場合と同じ扱いになります。
- Azure Functions では、TypeScript と Python のハンドラーがボディをバイト列として読み込み、UTF-8 の文字列にデコードします。UTF-8 としてデコードできないバイト列は、JSON として読み込めない場合と同じ扱いになります。Java のハンドラーは、Azure Functions のホストがデコードした `String` をボディとして受け取り、UTF-8 の確認は行いません。
- Google Cloud Run functions では、3つの言語のハンドラーがボディをバイト列として読み込み、0 バイトのボディをボディのないリクエストとして扱います。JSON のボディとフォーム形式のボディは、UTF-8 の文字列にデコードします。UTF-8 としてデコードできないバイト列は、JSON として読み込めない場合と同じ扱いになります。パートまたはバイト列のボディは、バイト列のまま使用します。

バイト列をデコードするハンドラーは、ボディの先頭のバイトオーダーマークを、文字 U+FEFF として残します。JSON のパーサーはこの文字を受け付けないので、先頭にバイトオーダーマークがあるボディも、バリデーションコードが `type:body` で拒否します。

入れ子が深すぎる文字列と、`NaN`、`Infinity`、`-Infinity` の値も、JSON として読み込めない場合と同じ扱いになります。

そのため、ボディ以外の配列とオブジェクトの項目のうち、`style` のない項目は、JSON の文字列として送信してください。たとえば、クエリ文字列では、`["a"]` を `tags=%5B%22a%22%5D` と記述します。

AWS Lambda のハンドラーは、次のイベントに共通する5つのフィールドを読み込みます。

- API Gateway の REST API（ペイロードバージョン 1.0）
- API Gateway の HTTP API（ペイロードバージョン 2.0）
- 関数 URL（ペイロードバージョン 2.0）

読み込むのは、`pathParameters`、`queryStringParameters`、`headers`、`body`、`isBase64Encoded` です。これらのフィールドは、`null` の場合も、ない場合もあります。

### レスポンス

ハンドラーは、判定の結果に応じて、ステータスと、ボディを返すコードを次のように選択します。

| 判定の結果 | ステータス | TypeScript のコールバック | Python と Java のサービス |
| --- | --- | --- | --- |
| 入力を受理した場合 | `output.accepted.status` | `accepted`。型付きの入力を受け取ります。 | `handle`。型付きの入力を受け取ります。 |
| すべての項目がスキーマを満たし、`rules` の順で最初に違反した条件に `response` がある場合 | その `response` の `status` | その条件のコールバック | その条件の関数。理由の一覧を受け取ります。`schema` も `headers` もない条件のレスポンスには関数がなく、レスポンスにボディはありません。 |
| それ以外の拒否。最初に違反した条件に `response` がない場合も含みます。 | `output.rejected.status` | `rejected` | `rejected` のスキーマが、文字列の配列のプロパティを1つだけ持つオブジェクトの場合は、エントリーファイルがボディを作成し、そのプロパティに理由の一覧を設定します。`schema` のない `rejected` のレスポンスには、ボディがありません。それ以外の場合は、理由の一覧を受け取る `rejected` が応答します。 |

TypeScript の各コールバックは、それぞれの引数の後に、プラットフォームのリクエストオブジェクトとコンテキストも受け取ります。Google Cloud Run functions の関数にはコンテキストがないので、コールバックが受け取るのはリクエストオブジェクトです。Python と Java のサービスの関数は、型付きの入力か理由の一覧を受け取り、プラットフォームのデータ型は受け取りません。コールバックとサービスの関数の戻り値は、仕様のレスポンスに応じて、ボディまたはリプライのどちらかになります。

理由の一覧は、[入力の判定](#入力の判定)の理由を同じ順に並べたもので、`["minimum:age", "rule:coupon-not-for-free"]` のようになります。同じ入力に対して、Python と Java は同じ一覧を返します。

**ボディ。** 次の条件をすべて満たす仕様では、コールバックとサービスの関数は、自分のレスポンスのボディを返します。

- `output` のレスポンスは、`accepted` と `rejected` だけです。
- 条件の `response` を含め、仕様のすべてのレスポンスに `schema` があります。
- `headers` のあるレスポンスは、仕様に1つもありません。

この場合のレスポンスには、表のステータスと `content-type` ヘッダーが付き、ヘッダーの値はそのレスポンスの `contentType` です。また、ボディは戻り値を JSON で表した文字列になります。ただし、後述の2つのコンテンツタイプでは、戻り値の文字列またはバイト列がボディになります。

**リプライ。** それ以外の仕様では、コールバックとサービスの関数はリプライを返します。リプライは、レスポンスの次の内容をまとめた値です。

- `schema` のあるレスポンスでは、ボディ
- `headers` のあるレスポンスでは、仕様のヘッダー名ごとのヘッダーの値
- `status` が `default` のレスポンスでは、ステータスコード

`accepted`（Python と Java では `handle`）のリプライでは、レスポンスの名前も指定し、指定できる名前は、`accepted`、`rejected`、任意の名前のレスポンスです。一方、`rejected` と、条件のコールバックまたは関数は、自分のレスポンスで応答します。ハンドラーは、これらのリプライを次の規則で出力します。

- `schema` のあるレスポンスでは、ボディを JSON で出力し、`content-type` ヘッダーにそのレスポンスの `contentType` を設定します。`schema` のないレスポンスにはボディがなく、ハンドラーは `content-type` を出力しません。この場合、AWS Lambda のハンドラーは、`body` に空文字列の `""` を返します。一方、Azure Functions と Google Cloud Run functions のハンドラーは、ボディのないレスポンスを返します。なお、Python では、`azure-functions` ライブラリーがこのレスポンスにヘッダーを追加します。追加されるヘッダーは、`content-type: text/plain; charset=utf-8` です。
- `text/plain` のレスポンスでは、コールバックまたはサービスの関数が文字列を返します。Java では、コンポーネント `value` に文字列を保持する、レスポンスのレコードを返します。ハンドラーは、この文字列を UTF-8 のボディとして出力し、ヘッダーに `content-type: text/plain; charset=utf-8` を設定します。
- `application/octet-stream` のレスポンスでは、コールバックまたはサービスの関数がバイト列を返します。戻り値は、TypeScript では `Uint8Array`、Python では `bytes`、Java では `byte[]` です。AWS Lambda のハンドラーは、このバイト列を Base64 の文字列にして `body` に設定し、`isBase64Encoded: true` を付けて返します。一方、Azure Functions と Google Cloud Run functions のハンドラーは、バイト列をそのままボディとして返します。
- データ型が文字列のヘッダーの値は、そのまま出力されます。それ以外のデータ型の値は、`5` や `true` のように JSON の文字列で出力されます。
- リプライにヘッダーがない場合と、ヘッダーの値が `null` の場合、`required` が `false` のヘッダーはレスポンスに出力されません。`required` が `true` のヘッダーでは、ハンドラーがエラーを発生させます。
- `status` が `default` のレスポンスでは、ステータスコードが 100 以上 599 以下の整数以外の場合に、ハンドラーがエラーを発生させます。

Python と Java では、ボディのプロパティのうち、値が `None` または `null` のものは JSON に出力されません。ただし、`nullable: true` のある必須のプロパティと、データ型が `any` の必須のプロパティは、`null` として出力されます。

ハンドラーは認証を確認せず、コールバックやサービスの関数で発生した例外は、そのままプラットフォームに渡ります。AWS Lambda と Google Cloud Run functions のハンドラーは、どのメソッドのリクエストにも応答します。メソッドは、関数の手前か、開発者のコードで制限してください。AWS SAM のテンプレートや `host.json` などのデプロイ用のファイルは、開発者が作成してください。

### ハンドラーを生成できない仕様

ハンドラーを生成するには、項目名が次の条件を満たす必要があります。条件を満たさない項目ごとに、`spec_format` のエラーが1件返ります。エラーの場所は、`input.header.X-Request-Date` のような項目の場所です。

| 条件 | メッセージ |
| --- | --- |
| `path` の項目名が `^[A-Za-z_][A-Za-z0-9_]*$` に一致すること | `Name a path item with letters, digits and "_" for a handler: <name>` |
| `header` の項目名が、HTTP のヘッダー名に使用できる文字（英字、数字、``!#$%&'*+-.^_`\|~``）で構成されていること | `Name a header item with the characters of an HTTP header name for a handler: <name>` |
| `header` の項目名が、ASCII の大文字と小文字を区別しない比較でも互いに異なること | `Give header items names that differ without regard to case for a handler: <name>` |
| `cookie` の項目名が、Cookie の名前に使用できる文字（HTTP のヘッダー名と同じ文字）で構成されていること | `Name a cookie item with the characters of a cookie name for a handler: <name>` |

Azure Functions のハンドラーを生成するには、メソッドとボディも次の条件を満たす必要があります。仕様が違反した条件ごとに、`spec_format` のエラーが1件返ります。

| 条件 | 場所 | メッセージ |
| --- | --- | --- |
| `method` が `TRACE` と `QUERY` 以外のメソッドであること | `method` | `Write a method other than <method> for an Azure Functions handler.` |
| `method` が `GET` または `HEAD` の仕様は、`input` に `body` を記述しないこと | `input.body` | `Leave "body" out of a GET or HEAD endpoint for an Azure Functions handler.` |

この2つの条件は、`azure-functions` の場合に適用されます。`aws-lambda` と `google-cloud-functions` の場合は、`TRACE` または `QUERY` の仕様からも、ハンドラーが生成されます。`GET` または `HEAD` で `body` を持つ仕様も同様です。

Google Cloud Run functions のハンドラーを生成する仕様では、`path` の各 `{name}` を1回ずつ記述してください。ハンドラーが、リクエストのパスから名前ごとに1つの文字列を読み取るためです。同じ名前を複数回記述した仕様では、場所 `path` の `spec_format` のエラーが1件返ります。メッセージは `Write {<name>} once in "path" for a Google Cloud Run functions handler.` です。`<name>` には、最初に重複した名前が入ります。

ハンドラーは、クライアントが送信したままのパスを、`path` の `{name}` 以外の部分と比較します。そのため、この部分には、英字、数字、記号 `-._~!$&'()*+,;=:@/` を記述してください。ほかの文字を記述した仕様では、場所 `path` の `spec_format` のエラーが1件返ります。メッセージは `Write the text of "path" outside {name} with letters, digits and "-._~!$&'()*+,;=:@/" for a Google Cloud Run functions handler.` です。

`register-endpoint` をはじめ、仕様を読み込むすべての操作は、仕様ファイルに記述した `platform` の条件を確認し、エラーを `line` 付きで返します。引数 `platform` でプラットフォームを指定した場合は、`generate-stubs`、`generate-tests`、`verify` がそのプラットフォームの条件を確認します。このエラーには `line` がありません。

### 生成されるファイル

`<snake>` は、エンドポイントの識別子の「.」を「_」に置き換えた名前で、`users_create` のようになります。`<Class>` は、識別子をアッパーキャメルケースにした名前で、`UsersCreate` のようになります。パスは、`out` に指定したディレクトリからの相対パスです。

`<platform>` は、引数に指定するプラットフォームの値で、`aws-lambda` のようになります。表の「毎回」のファイルは、実行のたびに出力されます。「初回のみ」のファイルは、同じパスのファイルがない場合に出力されます（[スターターファイルとサービスファイル](#スターターファイルとサービスファイル)を参照）。

**TypeScript。** ハンドラーとそのファイルは、バリデーションコードと同じ場所に出力されます。

| ファイル | 出力 | 役割 |
| --- | --- | --- |
| `<endpoint>.<platform>.ts` | 毎回 | ハンドラー |
| `<endpoint>.<platform>.handler.ts` | 初回のみ | スターターファイル |
| `<endpoint>.<platform>.test.ts` | 毎回 | ハンドラーのテスト |
| `<endpoint>.requests.json` | 毎回 | リクエストケースファイル |

**Python。** プラットフォームを指定した実行は、エンドポイントのすべてのファイルを、`users.create/` のようなフォルダー `<endpoint>/` に出力します。プラットフォームを指定しない実行は、`<snake>_validator.py` とそのテストを、これまでどおり `out` ディレクトリの直下に出力します。このファイルには、モデル、`check`、`reasons` があり、`validate` はありません。

| ファイル | AWS Lambda | Azure Functions | Google Cloud Run functions | 出力 |
| --- | --- | --- | --- | --- |
| エントリーファイル | `lambda_function.py` | `function_app.py` | `main.py` | 毎回 |
| 検証ファイル | `validator.py` | `validator.py` | `validator.py` | 毎回 |
| サービスファイル | `service.py` | `service.py` | `service.py` | 初回のみ |
| 検証ファイルのテスト | `test_validator.py` | `test_validator.py` | `test_validator.py` | 毎回 |
| エントリーファイルのテスト | `test_lambda_function.py` | `test_function_app.py` | `test_main.py` | 毎回 |
| パターンファイルとリクエストケースファイル | `<endpoint>.patterns.json`、`<endpoint>.requests.json` | 同じ | 同じ | 毎回 |

**Java。** Maven のレイアウトは変わりません。毎回出力するクラスはパッケージ `apitool.generated` に、開発者が編集するサービスクラスはパッケージ `apitool.handlers` に出力されます。

| ファイル | AWS Lambda | Azure Functions | Google Cloud Run functions | 出力 |
| --- | --- | --- | --- | --- |
| エントリークラス | `main/java/apitool/generated/<Class>Handler.java` | `main/java/apitool/generated/<Class>Function.java` | `main/java/apitool/generated/<Class>Function.java` | 毎回 |
| 検証クラス | `main/java/apitool/generated/<Class>Validator.java` | 同じ | 同じ | 毎回 |
| サービスクラス | `main/java/apitool/handlers/<Class>Service.java` | 同じ | 同じ | 初回のみ |
| 検証クラスのテスト | `test/java/apitool/generated/<Class>ValidatorTest.java` | 同じ | 同じ | 毎回 |
| エントリークラスのテスト | `test/java/apitool/generated/<Class>HandlerTest.java` | `test/java/apitool/generated/<Class>FunctionTest.java` | `test/java/apitool/generated/<Class>FunctionTest.java` | 毎回 |
| パターンファイルとリクエストケースファイル | `test/resources/apitool/generated/<endpoint>.patterns.json`、`<endpoint>.requests.json` | 同じ | 同じ | 毎回 |

**1つの出力ディレクトリには1つのプラットフォーム。** Python と Java の検証ファイルは、1つのプラットフォームのリクエストを読み取ります。そのため、1つの出力ディレクトリには、1つのプラットフォームのファイルを出力します。生成される Python と Java のファイルの1行目には、仕様の名前が記録されます。プラットフォームを指定した実行のファイルには、プラットフォームも記録されます。

```text
# Generated by apitool from the spec of users.create for aws-lambda. Do not edit.
```

出力先の検証ファイルに別のプラットフォームが記録されている場合、実行は `argument` のエラーで失敗します。プラットフォームを指定した実行では、プラットフォームの記録がないファイルも、別のプラットフォームのファイルとして扱います。プラットフォームを指定しない実行では、プラットフォームの記録があるファイルを、別のプラットフォームのファイルとして扱います。エラーメッセージには、そのファイルのパスが含まれ、失敗した実行はどのファイルも変更しません。Python では、プラットフォームを指定しない実行が `<snake>_validator.py` を、指定した実行が `<endpoint>/validator.py` を出力します。そのため、Python でこの確認が働くのは、プラットフォームを指定した実行どうしです。Java では、どちらの実行も `<Class>Validator.java` を出力します。

### スターターファイルとサービスファイル

開発者が編集するファイルは、初回だけ出力されます。`generate-stubs` は、出力先に同じ名前のファイルがない場合に、このファイルを出力します。同じ名前のファイルがある場合は、そのファイルを上書きしません。このとき、操作の結果のキー `kept` に、そのファイルのパスが返ります。`verify` は、このファイルを比較しません。ハンドラーのほかのファイルは、実行のたびに上書きされます。

**スターターファイル（TypeScript）** は、プラットフォームが読み込むエントリーポイントです。このファイルは、ハンドラーをインポートし、仕様のレスポンスごとにコールバックを1つ宣言して、ハンドラーに渡します。ハンドラーは、コールバックを呼び出す前に入力をバリデーションします。各コールバックの引数と戻り値のデータ型は、ハンドラーが宣言したデータ型と同じです。コールバックの本体は、コールバックの名前をメッセージに含む `Error` を発生させます。各コールバックの本体を、エンドポイントの処理に書き換えてください。`accepted` の `TODO: write the processing of the endpoint here.` の行が、書き始める場所です。

| プラットフォーム | TypeScript のスターターファイル |
| --- | --- |
| AWS Lambda | エクスポートする `handler` |
| Azure Functions | `app.http` の呼び出し。関数名は、`<endpoint>` をローワーキャメルケースにした `usersCreate` のような名前 |
| Google Cloud Run functions | `functions.http` の呼び出し。関数名は Azure Functions と同じ名前 |

**サービスファイル（Python と Java）** には、シグネチャーにプラットフォームのデータ型を含まない関数またはメソッドがあります。リクエストのデータは、`Input` だけを通じてサービスに渡ります。仕様に宣言したヘッダー、Cookie、パス、クエリの項目は、`Input` に含まれます。

| 関数 | ある場合 | Python | Java | 戻り値 |
| --- | --- | --- | --- | --- |
| `handle` | 常に | `def handle(input: Input) -> Accepted` | `public <Class>Validator.Accepted handle(<Class>Validator.Input input)` | `accepted` のボディ。リプライが必要な仕様ではリプライ |
| `rejected` | `rejected` のレスポンスにヘッダーがある場合と、エントリーファイルがボディを作成できないスキーマがある場合 | `def rejected(reasons: list[str]) -> Rejected` | `public <Class>Validator.Rejected rejected(List<String> reasons)` | 拒否のボディまたはリプライ |
| 条件の関数 | `response` にスキーマかヘッダーがある条件ごと | `def rule_<id>(reasons: list[str])` | `public <Class>Validator.<RuleRecord> rule<Id>(List<String> reasons)` | その条件のボディまたはリプライ |

各関数の本体は、関数の名前をメッセージに含む例外を発生させます。例外は、Python では `NotImplementedError`、Java では `UnsupportedOperationException` です。`handle` には、`TODO: write the processing of the endpoint here.` の行があります。Java の `<Class>Service` は、引数のない public のコンストラクターを持つ public のクラスです。メソッドは public のインスタンスメソッドで、テストはサブクラスでこれらのメソッドをオーバーライドします。

条件の関数の名前は `rule` で始まります。Python では、`rule_` の後に条件の id が続きます。id のうち、ASCII の英字と数字以外の文字が続く部分は、`_` 1文字になります。たとえば、`age-limit` は `rule_age_limit` になります。Java では、`rule` の後に、条件の id をアッパーキャメルケースにした名前が続きます。id は、ASCII の英字と数字以外の文字で単語に分かれ、`age-limit` は `ruleAgeLimit` になります。すでに使われている名前には、`_2` または `2`、次に `_3` または `3` が付きます。

次のコードは、`users.create` の AWS Lambda 用の TypeScript のスターターファイルです。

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

各モジュールは、インターフェース `Responses` をエクスポートします。Google Cloud Run functions のモジュールのコールバックは、`context` を受け取りません。`Responses` には、コールバック `accepted(input, request, context)` と `rejected(request, context)` があります。`response` のある条件がある場合は、条件の `id` とコールバック `(request, context)` の組を持つ `rules` も含まれます。コールバックは、バリデーションコードの `Accepted`、`Rejected`、`RuleResponses` のデータ型の値か、その値の `Promise` を返します。

**AWS Lambda**（`<endpoint>.aws-lambda.ts`）

`handler(responses)` は Lambda 関数を返します。そのデータ型は `(request: LambdaEvent, context: Context) => Promise<APIGatewayProxyResult>` です。`LambdaEvent` は `APIGatewayProxyEvent | APIGatewayProxyEventV2` です。

```ts
import * as usersCreate from "./users.create.aws-lambda.js";

export const handler = usersCreate.handler({
  accepted: (input) => ({ id: crypto.randomUUID() }),
  rejected: () => ({ errors: [] }),
});
```

**Azure Functions**（`<endpoint>.azure-functions.ts`）

`handler(responses)` は `HttpHandler` を返します。`options(responses)` は `{ methods, route, handler }` を返し、その値には仕様のメソッドと、先頭の「/」を除いた仕様のパスが入ります。この値を `app.http` のオプションに展開し、`authLevel` などのほかのオプションは、同じオブジェクトに記述してください。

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

**Google Cloud Run functions**（`<endpoint>.google-cloud-functions.ts`）

`handler(responses)` は、`@google-cloud/functions-framework` の `HttpFunction` を返します。この値を `functions.http` で登録してください。ハンドラーは、リクエストの `url`、`headers`、`rawBody` を読み取り、`statusCode`、`setHeader`、`end` でレスポンスを出力します。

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

Node.js の Functions Framework は、関数を呼び出す前に、パーサーでボディを解析します。コンテンツタイプが `application/json` の場合、このパーサーは、JSON のオブジェクトと配列以外のボディを受け付けません。このリクエストには Functions Framework が応答し、関数は実行されません。

`orders.update` のように、`response` のある条件を持つ仕様では、コールバックに `rules` を追加します。たとえば、`rules: { "address-for-real-run": () => ({ message: "..." }) }` のように記述します。

コールバックがリプライを返す仕様では、各モジュールが、リプライのデータ型をエクスポートします。

| データ型 | 内容 |
| --- | --- |
| `Replies` | `output` の各レスポンスのリプライ。キーはレスポンスの名前です。 |
| `Reply` | `accepted` の戻り値。`Replies` の要素の1つに、レスポンスの名前を表す `response` を加えた値です。 |
| `RuleReplies` | `response` のある各条件のリプライ。キーは条件の id です。 |

`rejected` は `Replies["rejected"]` を返し、条件のコールバックは `RuleReplies` のその条件の要素を返します。また、リプライは、レスポンスに応じて `body`、`headers`、`status` を持ちます。なお、任意の名前のレスポンスのボディのデータ型は、バリデーションコードの `OtherResponses["<name>"]` です。次の例は、レスポンス `not_found` があり、`accepted` にヘッダー `Location` がある仕様のものです。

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

エンドポイントのファイルは、互いをトップレベルの名前でインポートします（`import service`、`from validator import reasons, validate`）。フォルダー名には「.」が含まれるため、Python はこのフォルダーをパッケージとしてインポートできません。フォルダーをデプロイするパッケージのルートにし、フォルダーを作業ディレクトリにして `pytest` を実行してください。どのエンドポイントのフォルダーにも、`validator`、`service`、`test_validator` という名前のモジュールがあります。そのため、複数のエンドポイントのテストでは、フォルダーごとに `pytest` を実行します。

検証ファイル `validator.py` には、仕様のモデルのほかに、次の関数があります。

| 関数 | 処理 |
| --- | --- |
| `check(data: dict[str, Any]) -> Input` | [入力の判定](#入力の判定)の入力オブジェクトを検証し、`Input` モデルを返します。不正な入力には、理由ごとに1つの行エラーを理由の順に持つ `pydantic.ValidationError` を送出します。 |
| `validate(request) -> Input` | プラットフォームのリクエストを入力オブジェクトに変換し、`check` の結果を返します。リクエストは、AWS Lambda では `event` の `dict`、Azure Functions では `func.HttpRequest`、Google Cloud Run functions では `flask.Request` です。 |
| `reasons(error: ValidationError) -> list[str]` | `error` が保持する理由を順に返します。 |

エントリーファイルは、各プラットフォームの公式サンプルと同じ構成です。エントリーファイルの関数は、`validate` を呼び出し、不正な入力には[レスポンス](#レスポンス)の規則で応答します。正しい入力には、`service.handle` の戻り値で応答します。エントリーファイルは、呼び出しのたびに `service.handle` を参照します。そのため、テストは `monkeypatch.setattr(service, "handle", fake)` でこの関数を置き換えられます。エントリーファイルは、値を `pydantic_core.to_json(value, exclude_none=True)` で JSON にします。`to_json` は、`by_alias` を省略してもモデルを別名で出力し、この別名は仕様のプロパティ名です。

| プラットフォーム | エントリーファイル | 関数 |
| --- | --- | --- |
| AWS Lambda | `lambda_function.py` | `def lambda_handler(event, context):`。`{"statusCode", "headers", "body"}` を返し、バイト列のボディには `isBase64Encoded` も付けます。ハンドラーの設定は `lambda_function.lambda_handler` です。 |
| Azure Functions（プログラミングモデル v2） | `function_app.py` | `app = func.FunctionApp()` と、`@app.route(route=<先頭の「/」を除いたパス>, methods=[<メソッド>])` を付けた関数 `<snake>`。関数は `req: func.HttpRequest` を受け取り、`func.HttpResponse` を返します。`auth_level` は、`FunctionApp` の既定値のままです。 |
| Google Cloud Run functions | `main.py` | `@functions_framework.http` を付けた関数 `<snake>`。関数は `request: flask.Request` を受け取ります。関数のターゲットは `<snake>` です。 |

Azure Functions と Google Cloud Run functions では、`<snake>` が Python のキーワードと同じ場合、関数名は `<snake>_2`、次に `<snake>_3` になります。`service`、`validate`、`app` など、エントリーファイルがインポートまたは定義する名前と同じ場合も同様です。

次のコードは、`users.create` の AWS Lambda 用のエントリーファイルです。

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

開発者は、`service.py` を次のように記述します。

```python
import uuid

from validator import Accepted, Input


def handle(input: Input) -> Accepted:
    return Accepted.model_validate({"id": str(uuid.uuid4())})
```

Google Cloud Run functions の検証ファイルは、リクエストのパスを WSGI の環境変数 `RAW_URI` から取得します。`RAW_URI` は、Gunicorn と Werkzeug の開発用サーバーが設定します。`RAW_URI` を設定しないサーバーでは、`validate` が `KeyError` を発生させます。なお、Werkzeug は各レスポンスに `Content-Length` ヘッダーを追加します。

サービスがリプライを返す仕様では、`validator.py` に、リプライのクラスが宣言されます。これらは、`frozen=True` を指定したデータクラスです。

- `output` のレスポンスごとに、クラスが1つあります。クラスは、`AcceptedReply`、`RejectedReply` と、任意の名前のレスポンスの `<Name>Reply` です。たとえば、`not_found` のクラスは `NotFoundReply` です。
- `response` のある条件には、条件の名前を付けたクラスがあります。たとえば、`AddressForRealRunReply` です。

リプライのクラスは、レスポンスに応じて、`status`、`body`、`headers` のフィールドをこの順に持ちます。このうち `headers` は、ヘッダー名とヘッダーの値の `dict` です。また、レスポンスのヘッダーがすべて任意の場合、`headers` の既定値は `None` になります。`handle` は応答するレスポンスのクラスのインスタンスを、`rejected` は `RejectedReply` を、条件の関数はその条件のクラスを返します。リプライに必須のヘッダーがない場合と、ステータスコードが 100 以上 599 以下の整数以外の場合、エントリーファイルは `ValueError` を発生させます。次の例は、レスポンス `not_found` があり、`accepted` にヘッダー `Location` がある仕様のものです。

```python
from validator import AcceptedReply, Input, NotFoundReply


def handle(input: Input) -> AcceptedReply | NotFoundReply:
    job_id = find(input)
    if job_id is None:
        return NotFoundReply(body={"code": "missing"})
    return AcceptedReply(body={"id": job_id}, headers={"Location": f"/jobs/{job_id}"})
```

### Java

毎回出力するクラスはパッケージ `apitool.generated` に、サービスクラス `<Class>Service` はパッケージ `apitool.handlers` にあります。

検証クラス `<Class>Validator` には、仕様のレコードのほかに、次のメンバーがあります。

| メンバー | 処理 |
| --- | --- |
| `public static Input check(JsonNode input)` | [入力の判定](#入力の判定)の入力オブジェクトを検証し、`Input` のレコードを返します。不正な入力には、`InvalidInputException` を送出します。 |
| `public static Input validate(...)` | プラットフォームのリクエストを入力オブジェクトに変換し、`check` の結果を返します。引数は、プラットフォームごとに異なります（次の段落を参照）。 |
| `InvalidInputException` | `jakarta.validation.ValidationException` を継承する入れ子のクラスです。`List<String> reasons()` は、理由を順に返します。 |

`validate` の引数は、AWS Lambda では `byte[] event` です。この値は、`handleRequest` が `InputStream` から読み取ったイベントです。Azure Functions では、`HttpRequestMessage<Optional<String>> request` と `Map<String, String> path` です。`path` は、パスの項目ごとに `@BindingName` の値を保持します。バイト列のボディでは、`request` が `Optional<byte[]>` になります。Google Cloud Run functions では、`HttpRequest request` です。

エントリークラスは、各プラットフォームの公式サンプルと同じ構成です。どのエントリークラスにも、コンストラクターが2つあります。引数のない public のコンストラクターは、プラットフォームが呼び出し、新しい `<Class>Service` を作成します。サービスを受け取るパッケージプライベートのコンストラクターは、テストが呼び出します。

| プラットフォーム | エントリークラス |
| --- | --- |
| AWS Lambda | `RequestStreamHandler` を実装する `public class <Class>Handler`。メソッドは `handleRequest(InputStream, OutputStream, Context)` です。Lambda のハンドラーの設定は `apitool.generated.<Class>Handler::handleRequest` です。`RequestStreamHandler` は、ボディと数値を送信されたとおりに保持します。64 ビットの整数と、対になっていないサロゲートの判定には、この形が必要です。 |
| Azure Functions | `public class <Class>Function`。メソッドは、`@FunctionName("<ローワーキャメルケースのエンドポイント>") public HttpResponseMessage run(@HttpTrigger(name = "req", methods = {HttpMethod.<METHOD>}, route = "<パス>") HttpRequestMessage<Optional<String>> request, final ExecutionContext context)` です。パスの項目ごとに `@BindingName` の引数があります。multipart のボディとバイト列のボディでは、`HttpRequestMessage<Optional<byte[]>>` と `dataType = "binary"` になります。 |
| Google Cloud Run functions | `HttpFunction` を実装する `public class <Class>Function`。メソッドは `service(HttpRequest request, HttpResponse response)` です。関数のターゲットは `apitool.generated.<Class>Function` です。検証クラスは、パスを `HttpRequest.getPath()` から取得します。 |

次のコードは、`users.create` の AWS Lambda 用のエントリークラスから、インポートとレスポンスの出力処理を除いたものです。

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

開発者は、サービスクラスを次のように記述します。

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

サービスがリプライを返す仕様では、検証クラスに、リプライのレコードも宣言されます。

- `Reply` は sealed インターフェースで、`output` のレスポンスごとに1つのレコードを持ちます。レコードは、`AcceptedReply`、`RejectedReply` と、任意の名前のレスポンスの `<Name>Reply` です。たとえば、`not_found` のレコードは `NotFoundReply` です。
- `response` のある条件には、条件の名前を付けたレコードがあります。たとえば、`AddressForRealRunReply` です。

リプライのレコードは、レスポンスに応じて、`int status`、`body`、`Map<String, Object> headers` をこの順に持ちます。このうち `body` は、バリデーションコードのクラスの出力レコードです。また、`handle` は `<Class>Validator.Reply` を、`rejected` は `RejectedReply` を、条件のメソッドはその条件のレコードを返します。なお、任意の名前のレスポンスの出力レコードは、`<Class>Validator.<Name>Response` です。リプライに必須のヘッダーがない場合と、ステータスコードが 100 以上 599 以下の範囲外の場合、エントリークラスは `IllegalArgumentException` を発生させます。次の例は、レスポンス `not_found` があり、`accepted` にヘッダー `Location` がある仕様のものです。

```java
public JobsStartValidator.Reply handle(JobsStartValidator.Input input) {
    Optional<String> id = find(input);
    if (id.isEmpty()) {
        return new JobsStartValidator.NotFoundReply(new JobsStartValidator.NotFoundResponse("missing"));
    }
    return new JobsStartValidator.AcceptedReply(new JobsStartValidator.Accepted(id.get()), Map.of("Location", "/jobs/" + id.get()));
}
```

### ライブラリー

ハンドラーを使用するプロジェクトには、バリデーションコードのライブラリーに加えて、プラットフォームのライブラリーが必要です。生成されるコードとそのテストは、次のバージョンで確認しています。

| 言語 | AWS Lambda | Azure Functions | Google Cloud Run functions |
| --- | --- | --- | --- |
| TypeScript | `@types/aws-lambda` 8.10.164。型定義だけに使用します。 | `@azure/functions` 4.17.1（プログラミングモデル v4） | `@google-cloud/functions-framework` 5.0.5 |
| Python | Pydantic のほかには不要 | `azure-functions` 2.4.0（プログラミングモデル v2） | `functions-framework` 3.10.3 |
| Java | `com.amazonaws:aws-lambda-java-core` 1.4.1 | `com.microsoft.azure.functions:azure-functions-java-library` 3.3.0 | `com.google.cloud.functions:functions-framework-api` 2.0.2 |

### リクエストケースファイルとハンドラーのテスト

`<endpoint>.requests.json` には、ハンドラーのテストが送信するリクエストと、期待する応答が記録されます。このファイルはすべての言語とプラットフォームで同じ内容のため、どの言語のハンドラーも、同じ期待値でテストされます。テストは実行時に、テストファイルと同じ場所からこのファイルを読み込みますが、Java ではクラスパスから読み込みます。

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

- `responses` には、ボディのあるレスポンスごとに1つ、ボディの見本が記録されます。キーは `accepted`、`rejected`、`response` のある条件ごとの `rule:<id>`、任意の名前のレスポンスの名前です。なお、`application/octet-stream` のレスポンスの見本は、バイト列を Base64 で表した文字列です。
- `headers` は、レスポンスのヘッダーがある仕様に記録され、レスポンスの各ヘッダーの値の見本を、`responses` と同じキーで保持します。
- 各ケースの `request` には、パス、クエリ、ヘッダーの項目の文字列が名前ごとに記録されます。リクエストの Cookie は、`Cookie` ヘッダーの文字列として記録されます。スタイルのあるクエリ項目を持つ仕様では、リクエストに複数回現れるクエリの名前に、文字列の配列が記録されます。`body` は、ボディの文字列か、ボディがないことを表す `null` です。
- `base64: true` は、ボディを Base64 の文字列で送信するケースを表します。
- `request` に `bytes: true` があるケースでは、`body` は、UTF-8 の文字列にならないボディのバイト列を Base64 にした文字列です。
- `status` はハンドラーが返す必要のあるステータスで、`response` は応答する必要のあるコールバックを表します。受理するケースの `input` は、リクエストから作成される必要のある入力です。
- `select` は、コールバックがリプライを返す仕様に記録され、そのケースで `accepted` が返す `output` のレスポンスの名前を表します。
- ケースは、HTTP リクエストとして送信できるテストパターンから始まります。テストパターンは、応答するコールバックと、ハンドラーが読み取る各値のデータ型の組み合わせごとに、最初の 1 つを記録します。JSON のボディは全体を 1 つの値として扱い、倍精度浮動小数点数で表せない整数を含むかどうかも区別します。その後に、ハンドラー用に作成した次のケースがこの順に続きます。
  - ヘッダーの項目だけを理由に拒否する最初のケースについて、ヘッダー名を大文字にしたケースと小文字にしたケース
  - ボディ以外で、データ型が `string` 以外の最初の項目に、文字列 `abc` と JSON の文字列 `"1"` を指定したケース
  - その項目が必須の場合に、ボディ以外で、データ型が `string` 以外の最初の任意項目に、文字列 `abc` を指定したケース
  - ボディ以外で、データ型が `string` の最初の項目に、文字列 `1` を指定したケース
  - ボディ以外で、データ型が `string` の各項目に、受理するケースでの値を引用符付きの JSON の文字列にして指定したケースと、文字列 `1` を指定したケース。どちらのケースも、項目を JSON として読み込むとレスポンスが変わる場合に作成されます。
  - 仕様にないクエリパラメーターとヘッダーを追加したケース
  - 場所 `cookie` のある仕様では、`Cookie` ヘッダーの次の書式のケース
    - ヘッダー名を小文字にしたケース
    - 各部分の間に空白がないケースと、各部分の前後に空白とタブがあるケース
    - 空の部分があるケースと、`=` のない部分があるケース
    - 同じ名前を2回記述したケース
    - 文字列に `=`、引用符、パーセントエンコードを含むケース
    - 名前の大文字と小文字を変えたケースと、ヘッダーが空のケース
    - データ型が `string` 以外の Cookie に、JSON として読み込めない文字列を指定したケース
  - ボディが `null`、空の文字列、`{`、`[]` のケースと、ボディを Base64 で送信するケース
  - バイト列のボディでは、文字列のボディのケース
  - `format: int64` の整数がある仕様では、データ型が `number` の項目に、9007199254740991 を超える整数の文字列を指定するケース
  - パートのボディでは、規則の各行のケースと、規則で読み取れないボディの種類ごとのケース。ほかに、項目にない名前のパート、各項目の2つ目のパート、ファイルの内容が文字列のボディのケースがあります。
  - スタイルが `csv` のクエリ項目ごとに、空の文字列を指定したケース。また、スタイルが `deepObject` のクエリ項目ごとに、同じ位置を2回記述したケース
  - スタイルが `deepObject` で、スキーマに `nullable: true` があるクエリ項目ごとに、項目名に文字列 `null` を指定したケース
  - スタイルが `deepObject` のクエリ項目ごとと、フォーム形式のボディについて、読み取り規則の行ごとに 1 つのケース。これらのケースは、宣言したプロパティをすべて持ち、各配列に 2 つの要素を持つ値から作成します。その値でリクエストが受理されない場合は、最初の受理するケースの値を使用します。
  - フォーム形式のボディの仕様で、最初の受理するボディの配列の要素を、すべてインデックス付きで記述したケース
  - フォーム形式のボディの仕様で、文字列のフィールドの空白を `+` で記述し、パーセントエンコードも含めたケース
  - フォーム形式のボディの仕様で、読み取り規則で読み取れないボディのケース。不正なパーセントエンコード、2回記述したフィールド、連続していないインデックス、2通りの形で記述したフィールドの4つです。
  - `response` のある条件に違反し、必須項目もないリクエスト。このケースの応答は、`rejected` のレスポンスである必要があります。
  - ヘッダーの項目を理由に拒否するケースで、そのヘッダーの名前を、仕様で宣言していない名前へ変えたケース。このケースの応答は、そのヘッダーを除いた同じリクエストへの応答と同じです。
  - `type` と `required` 以外のスキーマのキーワードごとに、`response` のある条件に違反し、別の項目がそのキーワードに違反するリクエスト。このケースの応答は、`rejected` のレスポンスである必要があります。
  - コールバックがリプライを返す仕様で、最初の受理するケースを、`rejected` と任意の名前のレスポンスごとに繰り返したケース。`select` にそのレスポンスの名前が記録されます。`status` が `default` のレスポンスのケースでは、500 以降で `output` のどのレスポンスにもない最初のステータスが使用されます。

前のケースと同じリクエストを持つケースは、追加されません。

ヘッダー名のケースからボディを Base64 で送信するケースまでと、仕様にないヘッダー名のケースは、テストパターンに受理するケースがある場合に作成されます。ヘッダー名のケースは、ヘッダーの項目を理由に拒否するケースをもとに作成されます。条件のケースは、その条件だけに違反するテストパターンをもとに作成されます。一覧のほかのケースは、最初の受理するケースをもとに作成されます。

ハンドラーのテストは、各ケースで次の点を確認します。

- ステータス
- レスポンスのヘッダー。ボディのあるレスポンスの `content-type` と、各ヘッダーの見本の値を文字列にしたものです。
- ボディが、コールバックまたはサービスの関数の返した見本と等しいこと。ボディのないレスポンスでは、ボディがないこと。Python と Java では、エントリーファイルの作成する拒否のボディに、同じリクエストに対する `validate` の理由が入っていること。Python のテストで置き換えたサービスの関数は、見本を JSON の値として返します。また、レスポンスごとの最初のケースでは、スキーマが `object` のレスポンスの見本を、バリデーションコードのモジュールのモデルとしても返します。
- コールバックまたはサービスの関数: 期待するレスポンスのコードだけが呼び出されること、`accepted` または `handle` が型付きの入力を受け取ること。TypeScript では、リクエストオブジェクトとコンテキストがそのまま渡されること（Google Cloud Run functions ではリクエストオブジェクトだけ）。Python と Java では、`rejected` と条件の関数が、そのリクエストで `validate` が返す理由を受け取ること。エントリーファイルが自ら作成するレスポンスでは、サービスの関数が呼び出されないこと

AWS Lambda のテストは、各ケースをペイロードバージョン 2.0 で送信します。次のケースは、バージョン 1.0 でも送信します。

- パス、クエリ、ヘッダーの文字列を持つケース
- ボディのないケース
- 最初の受理するケースと、最初の拒否するケース

Java の Azure Functions のテストは、各ケースをヘッダー名がケースに記録された形のまま送信します。上の一覧のケースは、ヘッダー名を小文字にし、空のマップとボディのない場合を `null` にして、もう一度送信します。Azure Functions のテストは、関数のルートとメソッドを確認します。Python の Azure Functions のテストは、関数名 `<snake>` と、関数の `auth_level` も確認します。`auth_level` は、`FunctionApp` の既定値の `FUNCTION` です。`options` が登録した関数には、TypeScript のテストが最初のケースを送信します。Python のテストは、`app` が登録した関数にすべてのケースを送信します。

Google Cloud Run functions のテストは、各リクエストのパスを仕様の `path` から作成します。パスの項目の文字列は、`A-Za-z0-9-._~` 以外の各バイトをパーセントエンコードして記述します。パスの項目がないケースでは、その項目の位置に「/」を記述するので、リクエストのパスは仕様の `path` と一致しません。Java のテストは、ヘッダーを持つ各ケースを、ヘッダー名を小文字にしてもう一度送信します。

テストは、テストコードの中で受理するケースをもとに作成したリクエストも送信します。`body` のある仕様では、これらのリクエストは最初の受理するケースをもとに作成され、テストはどのリクエストにも `rejected` のレスポンスを期待します。

- 3つの言語の AWS Lambda: Base64 の文字列 `*` と `/w==`。前者は Base64 で使用しない文字を含み、後者はバイト 0xFF にデコードされます。
- TypeScript の AWS Lambda: ボディを Base64 にした文字列の前に `****` を付けたものと、後ろに `*`、`****`、余分な `=` のいずれかを付けたもの
- TypeScript の AWS Lambda: バイトオーダーマークの後にボディを続けて、Base64 にした文字列
- TypeScript の AWS Lambda: 値の文字列にバイト 0xFF を含むプロパティをボディに追加して、Base64 にした文字列
- Python の AWS Lambda: Base64 の文字列 `AAA`、`AA=A`、`A`。ボディを Base64 にした文字列の前に `*` を付けたものと、後ろに改行または空白を付けたもの
- Java の AWS Lambda: ボディを Base64 にした文字列から、パディングを除いたもの
- TypeScript の Azure Functions: `{"a":"`、0xFF、`"}` を並べたバイト列と、ボディの前にバイトオーダーマークを付けたバイト列
- Python の Azure Functions: バイト 0xFF と、バイト 0xC3 の後に `(` が続くバイト列
- TypeScript と Python の Azure Functions: 値の文字列にバイト 0xFF を含むプロパティを、ボディに追加したバイト列
- TypeScript と Python の Google Cloud Run functions: 同じ言語の Azure Functions のテストが送信するボディ
- Java の Google Cloud Run functions: `{"a":"`、0xFF、`"}` を並べたバイト列と、ボディの前にバイトオーダーマークを付けたバイト列。ほかに、値の文字列にバイト 0xFF を含むプロパティをボディに追加したバイト列
- パスの項目を持つ仕様での、3つの言語の Google Cloud Run functions: セグメントが1つ多いパスと、項目以外の部分を変えたパス。ほかに、パスの項目に文字列 `%ZZ` または `%FF` を指定したパス
- 3つのプラットフォームの Python: 値が `NaN`、`Infinity`、`-Infinity` のプロパティをボディに追加したものと、配列を 100000 段入れ子にしたボディ

TypeScript の AWS Lambda のテストは、ボディの JSON の後に空白を 0 個、1 個、2 個付けて Base64 にした文字列も送信します。テストは、これらのリクエストに受理するケースの応答を期待します。

Python のテストは、次のリクエストも送信します。

- 値が `None` のプロパティを持つモデルを `handle` が返すリクエスト。レスポンスのボディには、そのプロパティが出力されません。
- `body` のない仕様で、受理するケースにボディ `{` を付けたリクエスト。ハンドラーはボディを無視し、そのケースの応答を返します。
- AWS Lambda: ヘッダーを持つ受理するケースに、大文字と小文字だけが異なる名前の2つ目のヘッダーを追加したリクエスト。ハンドラーは、2つのうち最初のヘッダーを読み込みます。

リクエストケースファイルに受理するケースがない場合、テストはこれらのリクエストを送信しません。

コールバックがリプライを返す仕様では、テストは、ケースのリプライを変更したリクエストも送信します。

- レスポンスのヘッダーごとに、そのレスポンスのリプライからヘッダーを除きます。必須のヘッダーを除くとエラーになり、任意のヘッダーを除くと、そのヘッダーのないレスポンスになることを確認します。
- `status` が `default` のレスポンスでは、ステータス 100 と 599 をリプライのとおりに出力し、99 と 600 でエラーになることを確認します。TypeScript と Python のテストは 200.5 も指定し、同じくエラーになることを確認します。

### OpenAPI の出力

仕様に `platform` を記述すると、`export-openapi` は、データ型が `array` または `object` のパラメーターを `content` で出力します。対象はパス、クエリ、ヘッダーのパラメーターです。ハンドラーがこれらを JSON の文字列として読み込むので、`content` を使用します。ただし、`style` のあるクエリ項目は、`schema` で出力されます。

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

`schema` と `examples` は、メディアタイプのオブジェクトに移ります。ほかのパラメーターと、`platform` のない仕様のパラメーターは、`schema` で出力されます。

出力される文書は OpenAPI 3.1.0 で、`QUERY` のエンドポイントがある場合は 3.2.0 です。仕様の次のキーは、別の形式で出力されます。

| 仕様の記述 | OpenAPI の文書での形式 |
| --- | --- |
| `nullable: true` | `type: [<type>, "null"]`。`enum` がある場合は、その要素に `null` が追加されます。 |
| `example` | `examples` の要素 |
| `type: any` | `type` のないスキーマ |
| `definitions` | `components.schemas`。名前ごとに 1 つのスキーマになります。 |
| `allOf` | メンバーを持つ `allOf`。`nullable: true` がある場合は、このリストが `type: "null"` と並ぶ `anyOf` の要素になります。 |
| `anyOf` | メンバーを持つ `anyOf`。`nullable: true` がある場合は、`type: "null"` がメンバーに追加されます。 |
| `oneOf` | メンバーを持つ `oneOf`。`nullable: true` がある場合は、このリストが `type: "null"` と並ぶ `anyOf` の要素になります。 |
| `discriminator` | `oneOf` と同じ階層の `discriminator`。`mapping` の各値は `#/components/schemas/<Name>` になります。 |
| `$ref` | `$ref: "#/components/schemas/<Name>"`。文書用のキーは、同じ階層に出力されます。`nullable: true` がある場合は、この参照が `type: "null"` と並ぶ `anyOf` の要素になります。 |
| 項目の `description` と `deprecated` | パラメーターの同じキー。`body` の項目では、プロパティの同じキーです。 |
| `schema` のないレスポンス | `content` のないレスポンス |
| レスポンスの `headers` | レスポンスの `headers`。各ヘッダーに `schema` が出力され、必須のヘッダーには `required: true` も出力されます。 |
| レスポンスの `contentType` | `content` の下のメディアタイプ |
| `status: default` | `default` のレスポンス |
| クエリ項目の `style` | パラメーターの `style` と `explode`。`form` は `style: form` と `explode: true`、`csv` は `style: form` と `explode: false`、`deepObject` は `style: deepObject` と `explode: true` になります。 |
| `requestContentType` | リクエストボディのメディアタイプ。フォーム形式では、データ型がオブジェクトまたは配列のフィールドに対して、そのメディアタイプの `encoding` に `style: deepObject` と `explode: true` が出力されます。また、バイト列を含むボディは、例のない形で出力されます。 |
| エンドポイントの `summary`、`tags`、`deprecated` | オペレーションの同じキー |
| エンドポイントの `description` | オペレーションの `description` の先頭。パターン表の前に出力されます。 |
| レスポンスの `description` | レスポンスの `description` |
| `security` | オペレーションの `security`。`components.securitySchemes` には、`id` ごとに定義が1つ出力されます。 |
| ステータスが同じ複数のレスポンス | 1つのレスポンス。`description` は各レスポンスの説明をつないだもので、コンテンツタイプが同じで内容の異なるボディは `oneOf` の要素になります。 |

## エラー

この形式に違反した仕様ファイルは、指摘ごとに1件のエラーを返して失敗します。CLI は、このエラーを JSON として標準エラー出力に出力し、終了コード 1 で終了します。一方、MCP サーバーは同じ内容をツールのエラーとして返し、どちらのメッセージも英語です。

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

| フィールド | 値 |
| --- | --- |
| `code` | 形式に違反したファイルは `spec_format`、互いに矛盾する条件は `rule_conflict` |
| `message` | その位置に記述する内容 |
| `location` | ファイル内の位置。`input.body.age.schema.minimum` や `rules[0].when.plan` のようになります。 |
| `line` | ファイルの行番号。1 から始まります。 |
