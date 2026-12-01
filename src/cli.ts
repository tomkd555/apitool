#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { ApitoolError, type ErrorItem } from "./core/errors.js";
import { ARG_HELP, type ArgName, OPERATIONS, type OperationName, runOperation } from "./core/operations.js";

const dashed = (name: string): string => name.replaceAll("_", "-");

function help(): string {
  const lines = [
    "使い方: apitool <操作> [--<引数> <値>]...",
    "",
    "API の Input と Output の仕様から、仕様書、バリデーションコード、テストコードを生成します。",
    "結果は、JSON として標準出力に出力します。",
    "",
    "例:",
    "  apitool register-endpoint --file users.create.yaml",
    "  apitool generate-tests --endpoint users.create --lang typescript --out ./generated",
    "",
    "操作:",
  ];
  for (const [name, info] of Object.entries(OPERATIONS)) {
    const args = info.args.map((arg) => (name === "register_endpoint" && arg === "spec" ? "--file" : `--${dashed(arg)}`));
    lines.push(`  ${dashed(name)} ${args.join(" ")}`, `      ${info.summary}`);
  }
  lines.push("  mcp", "      MCP サーバーを、標準入出力で起動します。", "", "引数:");
  lines.push("  --file PATH", "      仕様を記述した YAML ファイルのパスです。register-endpoint で指定します。");
  for (const [name, text] of Object.entries(ARG_HELP)) {
    if (name === "spec") continue;
    lines.push(`  --${dashed(name)} ${name === "offset" || name === "limit" ? "N" : name === "lang" ? "LANG" : name === "endpoint" ? "ID" : "PATH"}`, `      ${text}`);
  }
  lines.push("  -h, --help", "      このヘルプを表示して終了します。");
  return `${lines.join("\n")}\n`;
}

function argumentError(message: string): ApitoolError {
  return new ApitoolError([{ code: "argument", message }]);
}

function operationArgs(name: OperationName, argv: string[]): Record<string, unknown> {
  const names: ArgName[] = ["spec_dir", ...OPERATIONS[name].args];
  const options: Record<string, { type: "string" }> = {};
  for (const arg of names) {
    options[name === "register_endpoint" && arg === "spec" ? "file" : dashed(arg)] = { type: "string" };
  }
  let values: Record<string, string | boolean | undefined>;
  try {
    values = parseArgs({ args: argv, options, strict: true, allowPositionals: false }).values;
  } catch (e) {
    throw argumentError(`${dashed(name)} の引数を読み取れません。${(e as Error).message}`);
  }
  const args: Record<string, unknown> = {};
  for (const arg of names) {
    const value = values[dashed(arg)];
    if (value === undefined) continue;
    if (arg === "offset" || arg === "limit") {
      args[arg] = /^[0-9]+$/.test(String(value)) ? Number(value) : Number.NaN;
    } else {
      args[arg] = value;
    }
  }
  if (name === "register_endpoint") {
    const file = values.file;
    if (typeof file !== "string") throw argumentError("register-endpoint には、--file で YAML ファイルのパスを指定してください。");
    try {
      args.spec = readFileSync(file, "utf8");
    } catch {
      throw argumentError(`--file のファイルを読み込めませんでした: ${file}`);
    }
  }
  return args;
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined || argv.includes("-h") || argv.includes("--help")) {
    process.stdout.write(help());
    return 0;
  }
  if (command === "mcp") {
    const { startServer } = await import("./mcp.js");
    await startServer();
    return 0;
  }
  const name = command.replaceAll("-", "_");
  if (!Object.hasOwn(OPERATIONS, name)) {
    throw argumentError(`「${command}」という操作はありません。apitool --help で操作の一覧を表示できます。`);
  }
  const result = await runOperation(name as OperationName, operationArgs(name as OperationName, rest));
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return name === "verify" && result.match === false ? 1 : 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    const errors: ErrorItem[] = e instanceof ApitoolError ? e.errors : [{ code: "argument", message: e instanceof Error ? e.message : String(e) }];
    process.stderr.write(`${JSON.stringify({ errors }, null, 2)}\n`);
    process.exitCode = 1;
  },
);
