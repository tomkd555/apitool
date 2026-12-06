#!/usr/bin/env node
import { toText } from "./core/json.js";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { ApitoolError, type ErrorItem } from "./core/errors.js";
import { ARG_HELP, type ArgName, OPERATIONS, type OperationName, runOperation } from "./core/operations.js";

const dashed = (name: string): string => name.replaceAll("_", "-");

function help(): string {
  const lines = [
    "usage: apitool <operation> [--<argument> <value>]...",
    "",
    "Generate API documents, validation code and test code from the input and output spec of an API.",
    "The result is printed to standard output as JSON.",
    "",
    "examples:",
    "  apitool register-endpoint --file users.create.yaml",
    "  apitool generate-tests --endpoint users.create --lang typescript --out ./generated",
    "",
    "operations:",
  ];
  for (const [name, info] of Object.entries(OPERATIONS)) {
    const args = info.args.map((arg) => (name === "register_endpoint" && arg === "spec" ? "--file" : `--${dashed(arg)}`));
    lines.push(`  ${dashed(name)} ${args.join(" ")}`, `      ${info.summary}`);
  }
  lines.push("  mcp", "      start the MCP server on standard input and output", "", "arguments:");
  lines.push("  --file PATH", "      path of the YAML file that holds the spec, for register-endpoint");
  for (const [name, text] of Object.entries(ARG_HELP)) {
    if (name === "spec") continue;
    lines.push(`  --${dashed(name)} ${name === "offset" || name === "limit" ? "N" : name === "lang" ? "LANG" : name === "platform" ? "PLATFORM" : name === "endpoint" ? "ID" : "PATH"}`, `      ${text}`);
  }
  lines.push("  -h, --help", "      show this help and exit");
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
    throw argumentError(`Could not read the arguments of ${dashed(name)}. ${(e as Error).message}`);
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
    if (typeof file !== "string") throw argumentError("Specify the path of the YAML file with --file for register-endpoint.");
    try {
      args.spec = readFileSync(file, "utf8");
    } catch {
      throw argumentError(`Could not read the file given with --file: ${file}`);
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
    throw argumentError(`There is no operation named "${command}". Run "apitool --help" to list the operations.`);
  }
  const result = await runOperation(name as OperationName, operationArgs(name as OperationName, rest));
  process.stdout.write(`${toText(result, 2)}\n`);
  return name === "verify" && result.match === false ? 1 : 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    const errors: ErrorItem[] = e instanceof ApitoolError ? e.errors : [{ code: "argument", message: e instanceof Error ? e.message : String(e) }];
    process.stderr.write(`${toText({ errors }, 2)}\n`);
    process.exitCode = 1;
  },
);
