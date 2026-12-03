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
| `combination` | 任意 | `2` または `3`。既定値は `2` です。 |
| `input` | 任意 | 場所ごとの入力の項目 |
| `rules` | 任意 | 項目の間の条件 |
| `output` | 必須 | 受理した場合と拒否した場合のレスポンス |

### `endpoint`

`^[a-z][a-z0-9]*(\.[a-z0-9]+)*$` に一致する識別子を記述します。この識別子は英小文字で始まり、英小文字と数字で構成した部分を「.」1つで区切ります。そのため、`users.create` と `orders.update` は有効ですが、`Users.create`、`users..create`、`users.` はエラーになります。

また、この識別子は、仕様ファイルと生成されるファイルの名前、および OpenAPI の文書の `operationId` に使用されます。

### `method`

次のいずれかの HTTP メソッドを、英大文字で記述します。

```text
GET  PUT  POST  DELETE  OPTIONS  HEAD  PATCH  TRACE
```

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

### `combination`

組合せテストの強度を指定します。`2` を指定すると、生成されるテストパターンは2つの項目の値の組をすべて含み、`3` を指定すると、3つの項目の値の組をすべて含みます。この組に使用する値は、場所の直下の各項目の有効なテスト値で、任意項目では「指定なし」も値の1つになります。ただし、`rules` の条件に違反する組は、対象から除かれます。

## `input`

`input` には場所ごとに項目を記述し、場所には `path`、`query`、`header`、`body` の4つがあります。各場所には項目名と項目の定義の組を記述しますが、項目のない場所は `{}` と記述します。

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

### 名前

項目名と、`input` の `object` スキーマのプロパティ名には、次の規則があります。

- 名前は1文字以上の文字列ですが、「.」「[」「]」「:」は拒否の理由の表記に使用するため、名前には使用できません。この表記は、`minLength:tags[]` や `required:address.city` のようになります。
- `rules` は項目を項目名で参照するため、項目名は、すべての場所を通して、ファイルの中で重複させられません。

また、JavaScript のオブジェクトが初めから持つ次の名前は、項目名とプロパティ名に使用できません。

```text
constructor  hasOwnProperty  isPrototypeOf  propertyIsEnumerable
toLocaleString  toString  valueOf  __proto__
__defineGetter__  __defineSetter__  __lookupGetter__  __lookupSetter__
```

一方、`X-Request-Date` や `free text` のように、ハイフン、空白、英大文字は使用できます。

## スキーマ

スキーマは、`type` と、そのデータ型のキーワードを持つキーと値の組です。キーワードは JSON Schema に従いますが、使用できるキーワードは次の表のキーワードと [`title`](#title) で、`uniqueItems` のようなほかのキーワードはエラーになります。

| `type` | キーワード |
| --- | --- |
| `string` | `minLength`、`maxLength`、`enum`、`pattern`、`format` |
| `integer` | `minimum`、`maximum`、`exclusiveMinimum`、`exclusiveMaximum`、`multipleOf` |
| `number` | `minimum`、`maximum`、`exclusiveMinimum`、`exclusiveMaximum`、`multipleOf` |
| `boolean` | なし |
| `array` | `items`、`minItems`、`maxItems` |
| `object` | `properties`、`required` |

また、スキーマは、`items` と `properties` を通して、何階層でも入れ子にできます。

### `title`

どのデータ型のスキーマにも、表のキーワードに加えて、任意のキーワード `title` を記述できます。`title` は、そのスキーマが表す項目、プロパティ、配列の要素、レスポンスの論理名で、1文字以上の文字列です。

```yaml
age:
  required: true
  schema: { type: integer, title: 年齢, minimum: 18, maximum: 120 }
```

`export-openapi` は、`title` を OpenAPI の文書のスキーマと、Markdown の仕様書の項目の表の `Title` 列に出力します。`title` を記述しても、バリデーションコードと生成されるテストは変わりません。

### `string`

`string` のスキーマには、長さ、`enum`、`pattern`、`format` のうち1種類の制約を記述でき、制約のないスキーマはすべての文字列を受理します。

| キーワード | 値 |
| --- | --- |
| `minLength`、`maxLength` | 0 以上 9007199254740991 以下の整数。`minLength` は `maxLength` 以下にします。長さは Unicode のコードポイントで数えるため、`😀` の長さは 1 です。 |
| `enum` | 重複のない1つ以上の文字列の配列。値は、大文字と小文字を含めて、いずれかの要素と一致する必要があります。 |
| `pattern` | [パターン](#パターン)の構文で記述した正規表現 |
| `format` | `date`、`date-time`、`uuid` のいずれか |

`"1"`、`"true"`、`"null"` のように、YAML が別のデータ型として読み込む `enum` の要素は、引用符で囲んで記述してください。

また、`input` のスキーマで `maxLength: 0` を記述する場合は、`minLength: 0` も記述してください。

`format` の値と、その値で受理される文字列は次のとおりです。

| `format` | 受理される文字列 |
| --- | --- |
| `date` | 実在する日付を表す `YYYY-MM-DD`。`2000-02-29` は有効で、`2001-02-29` と `2000-04-31` は無効です。 |
| `date-time` | `YYYY-MM-DDThh:mm:ss` の後に、`Z`、または `+hh:mm` か `-hh:mm` のオフセットを付けた形式。秒の後には、1桁から9桁の小数部を記述できます。`T` と `Z` は英大文字です。時とオフセットの時は 23 以下、分、秒、オフセットの分は 59 以下です。`2000-01-01T23:59:59.123+09:00` は有効で、秒またはオフセットのない値は無効です。 |
| `uuid` | 8桁、4桁、4桁、4桁、12桁の16進数をハイフンでつないだ形式。英大文字と英小文字のどちらも使用できます。 |

なお、対になっていないサロゲートを含む文字列は、どの `string` のスキーマでも `type` の違反になります。

### `integer` と `number`

`integer` の値は、小数部がなく、絶対値が 9007199254740991 以下の数値で、`number` の値は有限の数値です。

| キーワード | 値 |
| --- | --- |
| `minimum`、`maximum` | 下限と上限。境界の値は有効です。 |
| `exclusiveMinimum`、`exclusiveMaximum` | 下限と上限。境界の値は無効です。 |
| `multipleOf` | 0 より大きい値。項目の値は、この値の倍数である必要があります。 |

- 下限は `minimum` と `exclusiveMinimum` のどちらか一方で記述し、上限も `maximum` と `exclusiveMaximum` のどちらか一方で記述します。また、下限は上限以下にします。
- 下限、上限、`multipleOf` は `18`、`-1.5`、`1e3` のように10進数で記述し、`0x10`、`.inf`、`.nan` はエラーになります。
- `integer` では、これらの値に、絶対値が 9007199254740991 以下の整数を記述します。
- `number` では、これらの値を有効数字15桁以下で記述し、`multipleOf` は小数点以下6桁までです。
- `multipleOf` を記述すると、下限と上限もその倍数で記述します。そのため、`{ type: integer, minimum: 1, multipleOf: 5 }` はエラーになります。
- `input` のスキーマには、制約を満たす値が1つ以上必要です。そのため、`{ type: integer, exclusiveMinimum: 0, exclusiveMaximum: 1 }` はエラーになります。

`multipleOf` は、値を最短の10進表記にしたうえで、誤差のない10進数の計算で判定されます。そのため、`multipleOf: 0.1` の場合、`0.3` は有効で、`0.15` は無効です。

### `boolean`

値は `true` と `false` で、数値の `1` と文字列の `"true"` は `type` の違反になります。

### `array`

| キーワード | 必須と任意 | 値 |
| --- | --- | --- |
| `items` | 必須 | 各要素のスキーマ |
| `minItems`、`maxItems` | 任意 | 0 以上 9007199254740991 以下の整数。`minItems` は `maxItems` 以下にします。 |

`input` のスキーマでは、`maxItems` を 1 以上にします。

### `object`

| キーワード | 必須と任意 | 値 |
| --- | --- | --- |
| `properties` | 任意 | プロパティ名とスキーマの組 |
| `required` | 任意 | 必須のプロパティ名の配列。各名前は `properties` のキーで、記述できるのは1回です。 |

`required` にないプロパティは任意で、`properties` にないプロパティは、バリデーションコードが無視します。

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
| `when` | 必須 | 項目名と値の組。1つ以上記述します。 |
| `require` | どちらか一方が必須 | 指定が必須になる任意項目の配列 |
| `forbid` | どちらか一方が必須 | 指定できない任意項目の配列 |
| `response` | 任意 | この条件に違反した入力へのレスポンス。[`output`](#output) と同じ `status` と `schema` を記述します。既定値は `output.rejected` です。 |

- 条件は、`when` のすべての項目が指定され、それぞれの値が記述した値と等しい入力に適用されます。そのため、指定されていない項目や、値の異なる項目が1つでもある入力は、その条件を満たします。
- `when` に記述できる項目のデータ型は `string`、`integer`、`number`、`boolean` で、値には、その項目のスキーマで有効な値を記述します。
- `require` と `forbid` には、合わせて1つ以上の項目を記述しますが、記述できる項目は `required: false` の任意項目です。
- 1つの条件の中で1つの項目を記述できるのは、`when`、`require`、`forbid` を通して1か所です。
- 入力は、これらの条件をすべて満たすと受理されます。

また、パターン表の各行で、すべての条件を満たす入力を作れる必要があります。たとえば、`when` が同じ2つの条件の一方がある項目を必須にし、もう一方がその項目を禁止すると、登録は `rule_conflict` のエラーで失敗します。

## `output`

`output` には、エンドポイントの2つのレスポンスを記述し、どちらも必須です。

| キー | 値 |
| --- | --- |
| `accepted` | 入力を受理した場合のレスポンス |
| `rejected` | 入力を拒否した場合のレスポンス |

各レスポンスには、次の2つのキーが必要です。

| キー | 値 |
| --- | --- |
| `status` | HTTP のステータスコード。100 以上 599 以下の整数です。 |
| `schema` | レスポンスボディの[スキーマ](#スキーマ) |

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
- 値は、JSON のデータ型のまま判定されます。そのため、`integer` の項目への文字列 `"5"` と、`boolean` の項目への文字列 `"true"` は、`type` の違反になります。この違反を避けるには、クエリ、ヘッダー、パスの文字列を、呼び出し側がバリデーションの前に変換してください。
- `null` は、任意項目を含むすべての項目で `type` の違反になるため、任意項目を指定しない場合はキーを省略します。
- 一方、仕様にない場所、項目、プロパティは無視されます。

バリデーションコードは、入力を拒否する場合、違反した項目ごとに1つ、違反した条件ごとに1つの理由を返します。

| 理由 | 意味 |
| --- | --- |
| `required:<name>` | 必須の項目またはプロパティの不足 |
| `<keyword>:<name>` | そのキーワードへの違反。`minimum:age` や `type:plan` のようになります。 |
| `rule:<id>` | その条件への違反 |

項目の中の名前は、プロパティを「.」、配列の要素を `[]` で表します。たとえば、`required:address.city`、`minLength:tags[]`、`enum:lines[].sku` と表記されます。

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
