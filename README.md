# apitool

API の Input と Output の仕様を1か所に登録し、その仕様から次の3つを生成するツールです。

- 仕様書（OpenAPI 3.1 と Markdown）
- Input のバリデーションコードと、Output のデータ型の定義（TypeScript、Python、Java）
- Input のバリデーションを対象にしたテストコード（TypeScript、Python、Java）

生成は決定論的に行います。同じ仕様からは、常に同じ生成物を出力します。CLI と MCP サーバーの2つの方法で利用できます。MCP サーバーは、Claude Code と Codex から呼び出せます。

## 全パターン網羅

apitool は、仕様ファイルからパターン表を作ります。パターン表の各行は、入力の条件と、その結果（受理または拒否、理由、レスポンス）の組です。全パターン網羅は、パターン表のすべての行を、1件以上のテストパターンで実行することです。

パターン表の行は、次の種類で構成します。

| 行の種類 | 入力 | 結果 |
|---|---|---|
| 基本 | 必須項目がすべて基本の値で、任意項目の指定がない | 受理 |
| 必須項目の欠落 | 基本の入力から、必須項目を1つ除く | 拒否 |
| 任意項目の指定 | 基本の入力に、任意項目を1つ追加する | 受理 |
| 値 | 1項目の値を、境界値、列挙のメンバー、別のデータ型の値などに置き換える | 有効な値は受理、無効な値は拒否 |
| 条件（規則を満たす） | 条件が成立し、規則を満たす | 受理 |
| 条件（規則に違反する） | 条件が成立し、規則に1か所違反する | 拒否 |
| 条件（成立しない） | 条件が成立しない | 受理 |

apitool は、テストパターンを出力する前に次の3点を確認します。いずれかを満たさない場合は、不足している内容をエラーとして表示し、出力を行いません。

- パターン表のすべての行に、テストパターンが1件以上ある。
- 受理を期待するすべてのテストパターンの入力が、項目の制約、必須と任意、条件の規則をすべて満たす。
- 有効な値の組合せのうち、条件の規則を満たす入力に含めることができる組のすべてが、受理を期待するテストパターンに1件以上含まれている。

有効な値の組合せは、PICT（Microsoft が公開している、組合せテストのテストケース生成ツール）で作ります。組み合わせる項目の数は、仕様ファイルの `combination` で 2 または 3 を指定します。

## インストール

Node.js 26 以降が必要です。

```text
git clone <このリポジトリーの URL>
cd apitool
npm install
npm run build
npm link
```

`npm link` の後は、`apitool` コマンドを実行できます。

```text
apitool --help
```

## 使い方

### 仕様ファイル

仕様ファイルは、エンドポイントごとに1ファイルの YAML です。`register-endpoint` で登録すると、`specs/<エンドポイントの識別子>.yaml` に保存されます。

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

`input` の直下には、項目が属する場所として `path`、`query`、`header`、`body` を記述できます。エンドポイントの識別子は、英小文字で始め、英小文字、数字、`.` で記述します。項目名は、1つの仕様ファイルの中で重複させません。項目名とプロパティ名には、`.`、`[`、`]`、`:` を使用できません。`__proto__` や `toString` のように、JavaScript のオブジェクトが初めから持つ名前も使用できません。

仕様ファイルに使用できる記述は、3言語のバリデーターが同じ判定を返す範囲です。範囲にない記述がある場合は、該当箇所と行番号をエラーとして表示します。

| 対象 | 使用できる範囲 |
|---|---|
| データ型 | `string`、`integer`、`number`、`boolean`、`array`、`object`。バリデーターは、別のデータ型の値を変換せずに拒否します。`integer` は、小数部が 0 の数値を受理します |
| 数値 | `minimum`、`maximum`、`exclusiveMinimum`、`exclusiveMaximum`、`multipleOf`。`integer` の値と制限は、絶対値が 9007199254740991 以下の整数です。`number` の制限は、有効数字15桁以下の10進数で記述します。`multipleOf` は正の値とし、`number` では小数点以下6桁までです。`multipleOf` を記述する場合、下限と上限はその倍数にします。制限は、10進数の表記で記述します |
| 文字列 | `minLength`、`maxLength`、`enum`、`pattern`、`format`。長さは、Unicode のコードポイントの数で数えます。長さの制約、`enum`、`pattern`、`format` は、1つの項目にいずれか1種類を記述します。仕様ファイルの文字列には、対になっていないサロゲートを使用できません。バリデーターは、対になっていないサロゲートを含む文字列を拒否します |
| `pattern` | 下の正規表現の構文です。判定は部分一致で行います。`pattern` を記述した項目には、`examples` に、一致する文字列 `valid` と、一致しない文字列 `invalid` を記述します。繰り返しを展開した長さは 1000 文字以下、グループ、繰り返し、選択の入れ子は 100 段以下にします |
| `format` | `date`、`date-time`、`uuid` |
| 配列 | `minItems`、`maxItems`、`items` |
| オブジェクト | `properties`、`required` |
| 条件 | `when` に、項目名と値の組を1つ以上記述します。入力が `when` のすべての項目を記述した値で指定している場合に、条件が成立します。`require` に必須となる項目を、`forbid` に指定できない項目を、合わせて1つ以上記述します。`response` に、条件に違反した場合のレスポンスを記述できます |
| `combination` | テストパターンで値を組み合わせる項目の数です。2 または 3 を記述します。省略した場合は 2 です |

`pattern` に使用できる正規表現の構文は、次のとおりです。

| 構文 | 記述 |
|---|---|
| 文字 | リテラルと、改行を除く任意の1文字を表す `.` |
| エスケープ | `\` の後に `\`、`^`、`$`、`.`、`*`、`+`、`?`、`(`、`)`、`[`、`]`、`{`、`}`、`\|` を記述できます。文字クラスの中では、`-` も記述できます |
| 文字クラス | `[abc]`、`[a-z]`、`[^abc]` |
| 位置 | 文字列の先頭を表す `^`、文字列の末尾を表す `$` |
| グループと選択 | `( )`、`\|` |
| 繰り返し | `*`、`+`、`?`、`{n}`、`{n,}`、`{n,m}` |

`pattern` を記述した項目の記述例は、次のとおりです。

```yaml
code:
  required: true
  schema: { type: string, pattern: "^[A-Z]{3}$" }
  examples: { valid: "ABC", invalid: "abc" }
```

`format` ごとに受理する文字列は、次のとおりです。

| `format` | 受理する文字列 |
|---|---|
| `date` | `YYYY-MM-DD` の形式で、暦に存在する日付 |
| `date-time` | `YYYY-MM-DDThh:mm:ss` に、省略できる小数部と、省略できないオフセット（`Z`、`+hh:mm`、`-hh:mm` のいずれか）を続けた形式 |
| `uuid` | 16進数の8桁、4桁、4桁、4桁、12桁を `-` でつないだ形式 |

### CLI

CLI は、`apitool <操作> --<引数> <値>` の形式で操作を提供します。結果は、JSON として標準出力に出力します。終了コードは、成功の場合は 0、失敗の場合と `verify` が不一致の場合は 1 です。失敗の場合は、`errors` を JSON として標準エラー出力に出力します。

```text
apitool register-endpoint --file users.create.yaml
apitool generate-stubs --endpoint users.create --lang typescript --out ./generated
apitool generate-tests --endpoint users.create --lang typescript --out ./generated
apitool verify --endpoint users.create --lang typescript --out ./generated
```

| 操作 | 動作 | 引数 |
|---|---|---|
| `register-endpoint` | 仕様の形式を検査し、パターン表を作成したうえで、仕様ファイルとして保存します | `--file` |
| `list-endpoints` | 登録済みのエンドポイントの一覧を返します | `--offset`、`--limit` |
| `get-endpoint` | 指定したエンドポイントの仕様を返します | `--endpoint` |
| `export-openapi` | `openapi.yaml` と `api-spec.md` を出力します | `--out` |
| `generate-matrix` | パターン表、テストパターンの件数、出力前の確認の結果を返します | `--endpoint`、`--offset`、`--limit` |
| `generate-stubs` | バリデーションコードと Output のデータ型の定義を出力します | `--endpoint`、`--lang`、`--out` |
| `generate-tests` | テストコードとテストパターンのファイルを出力します | `--endpoint`、`--lang`、`--out` |
| `verify` | 登録されている仕様から生成したファイルを、出力済みのファイルと比較します | `--endpoint`、`--lang`、`--out` |

すべての操作は、仕様ファイルのディレクトリを指定する `--spec-dir` を受け取ります。省略した場合は `specs` です。`--lang` には、`typescript`、`python`、`java` のいずれかを指定します。

エラーの `code` は、次のいずれかです。

| `code` | 失敗の内容 |
|---|---|
| `spec_format` | 仕様の形式の誤り。`location` と `line` に、仕様ファイルの中の位置を示します |
| `rule_conflict` | 条件の規則をすべて満たす入力を作れない行があります |
| `coverage` | テストパターンの出力前の確認の失敗 |
| `not_found` | 指定した識別子の仕様ファイルがありません |
| `argument` | 引数の誤り |

### MCP サーバー

`apitool mcp` で、MCP サーバーを標準入出力で起動します。サーバーは、CLI の操作を、`register_endpoint` や `generate_tests` のように `-` を `_` に置き換えた名前のツールとして提供します。`register_endpoint` は、`--file` に代えて、YAML の文字列を指定する `spec` を受け取ります。

Claude Code に登録する場合は、次のコマンドを実行します。

```text
claude mcp add apitool -- apitool mcp
```

Codex に登録する場合は、`~/.codex/config.toml` に次の設定を追加します。

```toml
[mcp_servers.apitool]
command = "apitool"
args = ["mcp"]
```

## 生成物

`<識別子>` はエンドポイントの識別子です。`<名前>` は、識別子の `.` を `_` に置き換えた文字列です。`<クラス名>` は、識別子を `.` で区切り、各部分の先頭を大文字にしてつないだ文字列です。

| 言語 | バリデーションコードと Output のデータ型の定義 | テストコード | テストパターン |
|---|---|---|---|
| TypeScript | `<out>/<識別子>.validator.ts` | `<out>/<識別子>.validator.test.ts` | `<out>/<識別子>.patterns.json` |
| Python | `<out>/<名前>_validator.py` | `<out>/test_<名前>_validator.py` | `<out>/<識別子>.patterns.json` |
| Java | `<out>/main/java/apitool/generated/<クラス名>Validator.java` | `<out>/test/java/apitool/generated/<クラス名>ValidatorTest.java` | `<out>/test/resources/apitool/generated/<識別子>.patterns.json` |

バリデーターは、テストパターンの `input` と同じ構造の値（場所ごとの、項目名と値の組）を受け取り、受理または拒否を返します。生成したコードは、次のライブラリを使用します。

| 言語 | バリデーションコード | テストコード |
|---|---|---|
| TypeScript | Zod 4.6.7 以降 | Vitest、fast-check |
| Python | Pydantic 2 | pytest、Hypothesis |
| Java 21 以降 | Jakarta Validation（Hibernate Validator）、Jackson 3 | JUnit 6 |

テストコードは、次の3種類のテストで構成します。

- テストパターンのファイルを読み込み、1件ずつバリデーターに与えて、判定が `expected` と一致することを確認するテスト
- 仕様ファイルの制約をすべて満たす入力を生成し、バリデーターがすべて受理することを確認するプロパティベーステスト
- 仕様ファイルの制約を1つ違反させた入力を生成し、バリデーターがすべて拒否することを確認するプロパティベーステスト

## 開発

テストの実行には、Node.js に加えて次のツールが必要です。

- uv（Python のテストを実行します）
- JDK 21 以降と Maven（Java のテストを実行します）

JDK と Maven は、PATH にあるものを使用します。プロジェクト直下の `.tools/` に JDK と Maven を展開した場合は、`.tools/` のものを優先して使用します。

| コマンド | 内容 |
|---|---|
| `npm test` | apitool のテストを実行します |
| `npm run check:typescript`、`npm run check:python`、`npm run check:java` | 言語ごとに、生成したテストを実行します |
| `npm run agreement` | 3言語のバリデーターの判定が一致することを確認します |
| `npm run mutation` | ミューテーションテストを実行し、`build/mutation/report.md` にレポートを出力します |

## ライセンス

MIT License です。組合せの計算には、PICT の WebAssembly 版（[@takeyaqa/pict-wasm](https://github.com/takeyaqa/pict-wasm)、MIT License）を使用しています。
