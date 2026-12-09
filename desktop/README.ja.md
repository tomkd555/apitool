# apitool デスクトップアプリ

[English](README.md) | [日本語](README.ja.md)

apitool のデスクトップアプリでは、1つの API エンドポイントの仕様をフォームに入力して、仕様ファイル（YAML）を作成します。アプリは、そのファイルから仕様書、バリデーションコード、テストコードを生成します。

このアプリは `../src` にある apitool 本体を実行するため、`apitool` コマンドと同じファイルを出力します。

## 使い方

1. フォームの左の一覧で「基本情報」「インプット」「バリデーション」「レスポンス」から表示する項目を選び、それぞれの内容を入力します。入力した内容は、YAML として右のパネルに表示されます。
2. 入力した仕様を `<endpoint>.yaml` として保存します。既存の仕様ファイルも、開いて編集できます。
3. リボンの「生成」を選択し、生成対象、言語、出力先フォルダーを指定します。

仕様書は出力先フォルダーの `docs` に出力され、各言語のコードは `typescript`、`python`、`java` に出力されます。

「基本情報」には「言語」と「プラットフォーム」の欄もあり、選択した値は仕様ファイルのキー `language` と `platform` に記述されます。各欄で「選択してください」を選ぶと、そのキーは仕様ファイルに記述されません。

- 「言語」（TypeScript、Python、Java）: 生成のダイアログを開いたときに言語が1つも選択されていない場合は、この欄で選択した言語が選択された状態になります。
- 「プラットフォーム」（AWS Lambda、Azure Functions、Google Cloud Run functions）: 生成対象で「バリデーションコード」を選ぶと、選択した各言語について、そのプラットフォームが実行する次のファイルも生成されます。
  - TypeScript: ハンドラー `typescript/<endpoint>.<platform>.ts` とスターターファイル `typescript/<endpoint>.<platform>.handler.ts`。`<platform>` は `aws-lambda`、`azure-functions` または `google-cloud-functions`
  - Python: フォルダー `python/<endpoint>/` に出力されるエントリーファイル、`validator.py`、`service.py`。エントリーファイルは、AWS Lambda では `lambda_function.py`、Azure Functions では `function_app.py`、Google Cloud Run functions では `main.py`
  - Java: エントリークラスとサービスクラス `<Class>Service.java`。エントリークラスは、AWS Lambda では `<Class>Handler.java`、ほかの 2 つのプラットフォームでは `<Class>Function.java`

  出力先にスターターファイル、`service.py` または `<Class>Service.java` がすでにある場合、そのファイルは上書きされません。生成対象で「テストコード」を選ぶと、プラットフォームが実行するコードのテストと、リクエストケースファイル `<endpoint>.requests.json` も生成されます。

ハンドラーと、生成されるファイルの詳細は、「仕様ファイルの形式」の「[ハンドラー](../docs/spec-format.ja.md#ハンドラー)」を参照してください。

仕様に関するエラーメッセージは、apitool が出力する英語のまま表示されます。一方、画面は日本語または英語で表示でき、表示言語は「ファイル」の「オプション」で選択します。

フォームに入力欄のないキーや値を含む仕様ファイルは開かれず、該当する場所が一覧で表示されます。また、仕様ファイルのコメントはフォームで保存すると削除されるため、コメントのあるファイルを開く前に確認のダイアログが表示されます。

## 開発

このフォルダーをビルドするときはリポジトリーのルートにあるファイルも参照するため、リポジトリー全体をクローンしてください。

```bash
cd desktop
npm install
npm run dev
```

開発で使う npm のコマンドは次のとおりです。

| コマンド | 実行する処理 |
| --- | --- |
| `npm run dev` | 開発用にアプリを起動します。 |
| `npm run typecheck` | TypeScript のコードをチェックします。 |
| `npm test` | 単体テストを実行します。 |
| `npm run test:e2e` | アプリをビルドし、ウィンドウを表示せずに E2E テストを実行します。 |
| `npm run notices` | 同梱するライブラリーのライセンス表記を `THIRD-PARTY-NOTICES.txt` に出力します。 |
| `npm run package` | `dist` にポータブル版の exe を作成します。 |
| `npm run package:test` | `dist-test` に、E2E テスト用のビルドを作成します。 |

## 配布

`dist` の `apitool-<バージョン>-portable.exe` を配布します。利用者はインストールせずに exe を実行でき、更新するときは古い exe を新しい exe に置き換えます。

表示言語の設定は、`%APPDATA%\apitool\settings.json` に保存されます。
