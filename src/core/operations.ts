import { toText } from "./json.js";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, posix } from "node:path";
import type { Emitter, GeneratedFile } from "../emit/code.js";
import { documentFiles, type Endpoint } from "../emit/docs.js";
import { javaEmitter } from "../emit/java.js";
import { pythonEmitter } from "../emit/python.js";
import { typescriptEmitter } from "../emit/typescript.js";
import { ApitoolError, type ErrorItem, fail } from "./errors.js";
import { parseSpec } from "./load.js";
import { buildMatrix, type Row } from "./matrix.js";
import { buildPatterns, type Check, checkCoverage, type Missing, type Pattern, patternsJson } from "./patterns.js";
import { handlerProblems, requestsJson } from "./requests.js";
import { ENDPOINT_ID, type Json, LANGS, type Lang, PLATFORMS, type Platform, type Spec } from "./schema.js";

export { LANGS, type Lang };

const EMITTERS: Record<Lang, Emitter> = {
  typescript: typescriptEmitter,
  python: pythonEmitter,
  java: javaEmitter,
};

export type ArgName = "spec_dir" | "spec" | "endpoint" | "lang" | "platform" | "out" | "offset" | "limit";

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
    summary: "check the format of a spec, build its pattern table and save it as a spec file",
  },
  list_endpoints: { args: ["offset", "limit"], writes: false, summary: "return the list of registered endpoints" },
  get_endpoint: { args: ["endpoint"], writes: false, summary: "return the spec of an endpoint" },
  export_openapi: { args: ["out"], writes: true, summary: "write openapi.yaml and api-spec.md" },
  generate_matrix: {
    args: ["endpoint", "offset", "limit"],
    writes: false,
    summary: "return the pattern table, the number of test patterns and the result of the coverage check",
  },
  generate_stubs: {
    args: ["endpoint", "lang", "platform", "out"],
    writes: true,
    summary: "write the validation code and the Output type definitions, and for a platform the code that the platform runs and, where the file is absent, the file that you edit",
  },
  generate_tests: {
    args: ["endpoint", "lang", "platform", "out"],
    writes: true,
    summary: "write the test code and the test pattern file, and the tests of the code that a platform runs",
  },
  verify: {
    args: ["endpoint", "lang", "platform", "out"],
    writes: false,
    summary: "compare the files generated from the registered spec with the files already written",
  },
} as const satisfies Record<string, OperationInfo>;

export type OperationName = keyof typeof OPERATIONS;

export const ARG_HELP: Record<ArgName, string> = {
  spec_dir: "directory of the spec files (default: specs)",
  spec: "content of the spec file, as a YAML string",
  endpoint: "identifier of the endpoint",
  lang: "one of typescript, python and java (default: the language of the spec)",
  platform: "one of aws-lambda, azure-functions and google-cloud-functions (default: the platform of the spec)",
  out: "directory to write the generated files to",
  offset: "number of entries to skip from the start of the list (default: 0)",
  limit: "maximum number of entries to return (default: 100)",
};

interface Args {
  spec_dir: string;
  spec: string;
  endpoint: string;
  lang: Lang | undefined;
  platform: Platform | undefined;
  out: string;
  offset: number;
  limit: number;
}

function toPosix(path: string): string {
  return path.replaceAll("\\", "/");
}

/** `path` inside the folder `dir`, joined with "/"; a UNC folder such as `\\server\share` keeps its leading "//". */
function under(dir: string, path: string): string {
  const folder = toPosix(dir);
  // posix.join reduces the leading "//" to "/", which names a folder on the current drive.
  return folder.startsWith("//") ? `/${posix.join(folder, path)}` : posix.join(folder, path);
}

function readArgs(name: OperationName, raw: Record<string, unknown>): Args {
  const allowed: readonly ArgName[] = ["spec_dir", ...OPERATIONS[name].args];
  const errors: ErrorItem[] = [];
  const bad = (message: string): void => {
    errors.push({ code: "argument", message });
  };
  for (const key of Object.keys(raw)) {
    if (raw[key] !== undefined && !allowed.includes(key as ArgName)) bad(`${name} does not take the argument "${key}".`);
  }
  const text = (key: "spec_dir" | "spec" | "endpoint" | "out", fallback?: string): string => {
    // aislop-ignore-next-line ai-slop/hidden-fallback -- the argument default is the documented behaviour
    const value = raw[key] ?? fallback;
    if (!allowed.includes(key)) return "";
    if (typeof value !== "string" || value === "") {
      bad(`Specify the argument "${key}" as a string of at least one character.`);
      return "";
    }
    return value;
  };
  const count = (key: "offset" | "limit", fallback: number): number => {
    // aislop-ignore-next-line ai-slop/hidden-fallback -- the argument default is the documented behaviour
    const value = raw[key] ?? fallback;
    if (!allowed.includes(key)) return fallback;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      bad(`Specify the argument "${key}" as an integer of 0 or more.`);
      return fallback;
    }
    return value;
  };
  const args: Args = {
    spec_dir: text("spec_dir", "specs"),
    spec: text("spec"),
    endpoint: text("endpoint"),
    lang: undefined,
    platform: undefined,
    out: text("out"),
    offset: count("offset", 0),
    limit: count("limit", 100),
  };
  if (allowed.includes("endpoint") && args.endpoint !== "" && !ENDPOINT_ID.test(args.endpoint)) {
    bad(`Specify an endpoint identifier for the argument "endpoint": ${args.endpoint}`);
  }
  if (allowed.includes("lang") && raw.lang !== undefined) {
    if (!LANGS.includes(raw.lang as Lang)) bad(`Specify one of ${LANGS.join(", ")} for the argument "lang".`);
    else args.lang = raw.lang as Lang;
  }
  if (allowed.includes("platform") && raw.platform !== undefined) {
    if (!PLATFORMS.includes(raw.platform as Platform)) bad(`Specify one of ${PLATFORMS.join(", ")} for the argument "platform".`);
    else args.platform = raw.platform as Platform;
  }
  if (errors.length > 0) throw new ApitoolError(errors);
  return args;
}

function specPath(specDir: string, endpoint: string): string {
  return under(specDir, `${endpoint}.yaml`);
}

function loadSpec(specDir: string, endpoint: string): Spec {
  const path = specPath(specDir, endpoint);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    fail("not_found", `The spec file of the endpoint "${endpoint}" does not exist: ${path}`);
  }
  const spec = parseSpec(text);
  if (spec.endpoint !== endpoint) {
    fail("spec_format", `Write the same identifier in "endpoint" as the name of the spec file: ${path}`, "endpoint");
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
    const path = under(out, file.path);
    try {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, file.content);
    } catch (e) {
      fail("argument", `Could not write the file: ${path} (${(e as NodeJS.ErrnoException).code ?? String(e)})`);
    }
    return path;
  });
}

/** Writes each of `files` that does not exist yet. `kept` holds the paths of the files that exist, which stay as they are. */
function writeAbsent(out: string, files: GeneratedFile[]): { written: string[]; kept: string[] } {
  const written: string[] = [];
  const kept: string[] = [];
  for (const file of files) {
    const path = under(out, file.path);
    if (existsSync(path)) kept.push(path);
    else written.push(...writeFiles(out, [file]));
  }
  return { written, kept };
}

function describeMissing(missing: Missing): string {
  if (missing.type === "row") return `The row "${missing.row}" has no test pattern.`;
  if (missing.type === "accept") {
    return `The test pattern ${missing.id} expects accept, but its input violates the spec: ${(missing.reasons ?? []).join(", ")}`;
  }
  const values = (missing.combination ?? []).map((entry) => (entry.specified ? `${entry.item} = ${toText(entry.value)}` : `${entry.item} not specified`));
  return `No accept test pattern holds this combination of values: ${values.join(", ")}`;
}

async function prepare(spec: Spec): Promise<{ rows: Row[]; list: Pattern[]; patterns: string; total: number; check: Check }> {
  const rows = buildMatrix(spec);
  const list = await buildPatterns(spec, rows);
  return { rows, list, patterns: patternsJson(list), total: list.length, check: checkCoverage(spec, rows, list) };
}

/** The language and the platform of a run: an argument wins over the spec file. */
function resolveTarget(args: Args, spec: Spec): { lang: Lang; platform: Platform | undefined } {
  const lang = args.lang ?? spec.language;
  if (lang === undefined) fail("argument", `Specify one of ${LANGS.join(", ")} for the argument "lang".`);
  const platform = args.platform ?? spec.platform;
  if (platform !== undefined) {
    const problems = handlerProblems(spec, platform);
    if (problems.length > 0) throw new ApitoolError(problems);
  }
  return { lang, platform };
}

function stubFiles(spec: Spec, lang: Lang, platform: Platform | undefined): GeneratedFile[] {
  return EMITTERS[lang].stubs(spec, platform);
}

/** The first line of a generated validation file of a platform run: it records the platform. */
const RECORDED = /^(?:#|\/\/) Generated by apitool from the spec of \S+ for (\S+)\. Do not edit\.$/;

/**
 * Fails when the validation file that a run writes exists and records another platform: the file of a run without a
 * platform records none. The validation file reads the request of one platform, so one output directory holds one.
 */
function checkPlatform(out: string, spec: Spec, lang: Lang, platform: Platform | undefined): void {
  const relative = EMITTERS[lang].validatorPath?.(spec, platform);
  if (relative === undefined) return;
  const path = under(out, relative);
  let first: string;
  try {
    first = readFileSync(path, "utf8").split(/\r?\n/, 1)[0] as string;
  } catch {
    return;
  }
  const recorded = RECORDED.exec(first)?.[1];
  if (recorded === platform) return;
  const owner = recorded === undefined ? "a run without a platform" : `the platform ${recorded}`;
  fail("argument", `Could not write the files: the output directory holds the validation file of ${owner}. Write each platform to a directory of its own: ${path}`);
}

/** @throws ApitoolError with `coverage` errors when the patterns miss a row or a combination. */
async function testFiles(spec: Spec, lang: Lang, platform: Platform | undefined): Promise<GeneratedFile[]> {
  const target = EMITTERS[lang];
  const { list, patterns, check } = await prepare(spec);
  if (!check.ok) {
    throw new ApitoolError(check.missing.map((missing) => ({ code: "coverage", message: describeMissing(missing) })));
  }
  return target.tests(spec, patterns, platform, platform === undefined ? undefined : requestsJson(spec, list));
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
        fail("not_found", `The spec file of the endpoint "${args.endpoint}" does not exist: ${path}`);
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
        // aislop-ignore-next-line ai-slop/double-type-assertion -- Check is a plain data record that has no index signature
        check: check as unknown as Json,
      };
    }
    case "generate_stubs": {
      const spec = loadSpec(args.spec_dir, args.endpoint);
      const { lang, platform } = resolveTarget(args, spec);
      checkPlatform(args.out, spec, lang, platform);
      const files = writeFiles(args.out, stubFiles(spec, lang, platform));
      if (platform === undefined) return { files };
      // The developer edits these files, so a run leaves an existing one as it is.
      const { written, kept } = writeAbsent(args.out, EMITTERS[lang].starter(spec, platform));
      return { files: [...files, ...written], ...(kept.length > 0 ? { kept } : {}) };
    }
    case "generate_tests": {
      const spec = loadSpec(args.spec_dir, args.endpoint);
      const { lang, platform } = resolveTarget(args, spec);
      const files = await testFiles(spec, lang, platform);
      checkPlatform(args.out, spec, lang, platform);
      return { files: writeFiles(args.out, files) };
    }
    case "verify": {
      const spec = loadSpec(args.spec_dir, args.endpoint);
      const { lang, platform } = resolveTarget(args, spec);
      const files = [...stubFiles(spec, lang, platform), ...(await testFiles(spec, lang, platform))];
      const differences: string[] = [];
      for (const file of files) {
        const path = under(args.out, file.path);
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
