import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, posix } from "node:path";
import type { Emitter, GeneratedFile } from "../emit/code.js";
import { documentFiles, type Endpoint } from "../emit/docs.js";
import { javaEmitter } from "../emit/java.js";
import { pythonEmitter } from "../emit/python.js";
import { typescriptEmitter } from "../emit/typescript.js";
import { ApitoolError, type ErrorItem, fail } from "./errors.js";
import { parseSpec } from "./load.js";
import { buildMatrix, type Row } from "./matrix.js";
import { buildPatterns, type Check, checkCoverage, type Missing, patternsJson } from "./patterns.js";
import { ENDPOINT_ID, type Json, type Spec } from "./schema.js";

export const LANGS = ["typescript", "python", "java"] as const;
export type Lang = (typeof LANGS)[number];

const EMITTERS: Record<Lang, Emitter> = {
  typescript: typescriptEmitter,
  python: pythonEmitter,
  java: javaEmitter,
};

export type ArgName = "spec_dir" | "spec" | "endpoint" | "lang" | "out" | "offset" | "limit";

export interface OperationInfo {
  /** Arguments besides `spec_dir`, which every operation takes. */
  args: ArgName[];
  writes: boolean;
  /** What the operation does, for the CLI help and the MCP tool list. */
  summary: string;
}

export const OPERATIONS = {
  register_endpoint: {
    args: ["spec"],
    writes: true,
    summary: "仕様の形式を検査し、パターン表を作成したうえで、仕様ファイルとして保存します。",
  },
  list_endpoints: { args: ["offset", "limit"], writes: false, summary: "登録済みのエンドポイントの一覧を返します。" },
  get_endpoint: { args: ["endpoint"], writes: false, summary: "指定したエンドポイントの仕様を返します。" },
  export_openapi: { args: ["out"], writes: true, summary: "openapi.yaml と api-spec.md を出力します。" },
  generate_matrix: {
    args: ["endpoint", "offset", "limit"],
    writes: false,
    summary: "パターン表、テストパターンの件数、出力前の確認の結果を返します。",
  },
  generate_stubs: {
    args: ["endpoint", "lang", "out"],
    writes: true,
    summary: "バリデーションコードと Output のデータ型の定義を出力します。",
  },
  generate_tests: { args: ["endpoint", "lang", "out"], writes: true, summary: "テストコードとテストパターンのファイルを出力します。" },
  verify: {
    args: ["endpoint", "lang", "out"],
    writes: false,
    summary: "登録されている仕様から生成したファイルを、出力済みのファイルと比較します。",
  },
} as const satisfies Record<string, OperationInfo>;

export type OperationName = keyof typeof OPERATIONS;

export const ARG_HELP: Record<ArgName, string> = {
  spec_dir: "仕様ファイルのディレクトリです（既定値: specs）。",
  spec: "仕様ファイルの内容です。YAML の文字列で指定します。",
  endpoint: "エンドポイントの識別子です。",
  lang: "typescript、python、java のいずれかです。",
  out: "生成物を出力するディレクトリです。",
  offset: "一覧の先頭から読み飛ばす件数です（既定値: 0）。",
  limit: "返す件数の上限です（既定値: 100）。",
};

interface Args {
  spec_dir: string;
  spec: string;
  endpoint: string;
  lang: Lang;
  out: string;
  offset: number;
  limit: number;
}

function toPosix(path: string): string {
  return path.replaceAll("\\", "/");
}

function readArgs(name: OperationName, raw: Record<string, unknown>): Args {
  const allowed: readonly ArgName[] = ["spec_dir", ...OPERATIONS[name].args];
  const errors: ErrorItem[] = [];
  const bad = (message: string): void => {
    errors.push({ code: "argument", message });
  };
  for (const key of Object.keys(raw)) {
    if (raw[key] !== undefined && !allowed.includes(key as ArgName)) bad(`「${key}」は、${name} では使用できない引数です。`);
  }
  const text = (key: "spec_dir" | "spec" | "endpoint" | "out", fallback?: string): string => {
    const value = raw[key] ?? fallback;
    if (!allowed.includes(key)) return "";
    if (typeof value !== "string" || value === "") {
      bad(`引数「${key}」を、1文字以上の文字列で指定してください。`);
      return "";
    }
    return value;
  };
  const count = (key: "offset" | "limit", fallback: number): number => {
    const value = raw[key] ?? fallback;
    if (!allowed.includes(key)) return fallback;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      bad(`引数「${key}」には、0 以上の整数を指定してください。`);
      return fallback;
    }
    return value;
  };
  const args: Args = {
    spec_dir: text("spec_dir", "specs"),
    spec: text("spec"),
    endpoint: text("endpoint"),
    lang: "typescript",
    out: text("out"),
    offset: count("offset", 0),
    limit: count("limit", 100),
  };
  if (allowed.includes("endpoint") && args.endpoint !== "" && !ENDPOINT_ID.test(args.endpoint)) {
    bad(`引数「endpoint」には、エンドポイントの識別子を指定してください: ${args.endpoint}`);
  }
  if (allowed.includes("lang")) {
    if (!LANGS.includes(raw.lang as Lang)) bad(`引数「lang」には、${LANGS.join("、")} のいずれかを指定してください。`);
    else args.lang = raw.lang as Lang;
  }
  if (errors.length > 0) throw new ApitoolError(errors);
  return args;
}

function specPath(specDir: string, endpoint: string): string {
  return posix.join(toPosix(specDir), `${endpoint}.yaml`);
}

function loadSpec(specDir: string, endpoint: string): Spec {
  const path = specPath(specDir, endpoint);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    fail("not_found", `エンドポイント「${endpoint}」の仕様ファイルがありません: ${path}`);
  }
  const spec = parseSpec(text);
  if (spec.endpoint !== endpoint) {
    fail("spec_format", `「endpoint」には、仕様ファイルの名前と同じ識別子を記述してください: ${path}`, "endpoint");
  }
  return spec;
}

function endpointIds(specDir: string): string[] {
  let names: string[];
  try {
    names = readdirSync(specDir);
  } catch {
    return [];
  }
  return names
    .filter((name) => name.endsWith(".yaml"))
    .map((name) => name.slice(0, -".yaml".length))
    .filter((id) => ENDPOINT_ID.test(id))
    .sort();
}

function writeFiles(out: string, files: GeneratedFile[]): string[] {
  return files.map((file) => {
    const path = posix.join(toPosix(out), file.path);
    try {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, file.content);
    } catch (e) {
      fail("argument", `ファイルを書き込めませんでした: ${path}（${(e as NodeJS.ErrnoException).code ?? String(e)}）`);
    }
    return path;
  });
}

function describeMissing(missing: Missing): string {
  if (missing.type === "row") return `行「${missing.row}」のテストパターンがありません。`;
  if (missing.type === "accept") {
    return `テストパターン ${missing.id} は accept を期待していますが、入力が仕様に違反しています: ${(missing.reasons ?? []).join("、")}`;
  }
  const values = (missing.combination ?? []).map((entry) => (entry.specified ? `${entry.item} = ${JSON.stringify(entry.value)}` : `${entry.item} の指定なし`));
  return `値の組を含む accept のテストパターンがありません: ${values.join("、")}`;
}

async function prepare(spec: Spec): Promise<{ rows: Row[]; patterns: string; total: number; check: Check }> {
  const rows = buildMatrix(spec);
  const patterns = await buildPatterns(spec, rows);
  return { rows, patterns: patternsJson(patterns), total: patterns.length, check: checkCoverage(spec, rows, patterns) };
}

/** @throws ApitoolError with `coverage` errors when the patterns miss a row or a combination. */
async function testFiles(spec: Spec, lang: Lang): Promise<GeneratedFile[]> {
  const target = EMITTERS[lang];
  const { patterns, check } = await prepare(spec);
  if (!check.ok) {
    throw new ApitoolError(check.missing.map((missing) => ({ code: "coverage", message: describeMissing(missing) })));
  }
  return target.tests(spec, patterns);
}

function rowResult(row: Row): Json {
  const out: { [key: string]: Json } = { id: `P${row.no}`, row: row.row, input: row.input, expected: row.expected };
  if (row.reason !== undefined) out.reason = row.reason;
  out.response = { status: row.status };
  return out;
}

/**
 * @param raw The arguments by name. `offset` and `limit` are numbers; the others are strings.
 * @throws ApitoolError when the operation fails.
 */
export async function runOperation(name: OperationName, raw: Record<string, unknown>): Promise<{ [key: string]: Json }> {
  const args = readArgs(name, raw);
  switch (name) {
    case "register_endpoint": {
      const spec = parseSpec(args.spec);
      buildMatrix(spec);
      const [path] = writeFiles(args.spec_dir, [{ path: `${spec.endpoint}.yaml`, content: args.spec }]);
      return { endpoint: spec.endpoint, path: path as string };
    }
    case "list_endpoints": {
      const ids = endpointIds(args.spec_dir);
      return { total: ids.length, endpoints: ids.slice(args.offset, args.offset + args.limit) };
    }
    case "get_endpoint": {
      const path = specPath(args.spec_dir, args.endpoint);
      try {
        return { spec: readFileSync(path, "utf8") };
      } catch {
        fail("not_found", `エンドポイント「${args.endpoint}」の仕様ファイルがありません: ${path}`);
      }
    }
    case "export_openapi": {
      const endpoints: Endpoint[] = endpointIds(args.spec_dir).map((id) => {
        try {
          const spec = loadSpec(args.spec_dir, id);
          return { spec, rows: buildMatrix(spec) };
        } catch (e) {
          if (e instanceof ApitoolError) {
            throw new ApitoolError(e.errors.map((error) => ({ ...error, message: `${id}: ${error.message}` })));
          }
          throw e;
        }
      });
      return { files: writeFiles(args.out, documentFiles(endpoints)) };
    }
    case "generate_matrix": {
      const { rows, total, check } = await prepare(loadSpec(args.spec_dir, args.endpoint));
      return {
        total_rows: rows.length,
        total_patterns: total,
        rows: rows.slice(args.offset, args.offset + args.limit).map(rowResult),
        check: check as unknown as Json,
      };
    }
    case "generate_stubs": {
      const target = EMITTERS[args.lang];
      return { files: writeFiles(args.out, target.stubs(loadSpec(args.spec_dir, args.endpoint))) };
    }
    case "generate_tests":
      return { files: writeFiles(args.out, await testFiles(loadSpec(args.spec_dir, args.endpoint), args.lang)) };
    case "verify": {
      const spec = loadSpec(args.spec_dir, args.endpoint);
      const files = [...EMITTERS[args.lang].stubs(spec), ...(await testFiles(spec, args.lang))];
      const differences: string[] = [];
      for (const file of files) {
        const path = posix.join(toPosix(args.out), file.path);
        let current: string | undefined;
        try {
          current = readFileSync(path, "utf8").replaceAll("\r\n", "\n");
        } catch {
          current = undefined;
        }
        if (current !== file.content) differences.push(path);
      }
      return { match: differences.length === 0, differences };
    }
  }
}
