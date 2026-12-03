import { spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runOperation } from "../src/core/operations.js";
import { fixturePath, fixtureText } from "./helpers.js";

const CLI = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

const CONFLICT = `
endpoint: conflict.sample
method: POST
path: /conflict
input:
  body:
    plan:
      required: true
      schema: { type: string, enum: [free] }
    coupon:
      required: false
      schema: { type: string, minLength: 1 }
rules:
  - id: coupon-required
    when: { plan: free }
    require: [coupon]
  - id: coupon-forbidden
    when: { plan: free }
    forbid: [coupon]
output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 422, schema: { type: object } }
`;

type Given = "empty" | "registered" | "generated" | "edited";

/** A new working directory in the state `given` names. */
async function workspace(given: Given): Promise<string> {
  const dir = mkdtempSync(join("build", "tmp", "cli-"));
  copyFileSync(fixturePath("users.create"), join(dir, "users.create.yaml"));
  writeFileSync(join(dir, "conflict.yaml"), CONFLICT);
  writeFileSync(join(dir, "broken.yaml"), fixtureText("users.create").replace("type: integer", "type: int"));
  if (given === "empty") return dir;
  const specDir = join(dir, "specs");
  await runOperation("register_endpoint", { spec: fixtureText("users.create"), spec_dir: specDir });
  if (given === "registered") return dir;
  const out = join(dir, "out");
  await runOperation("generate_stubs", { endpoint: "users.create", lang: "typescript", out, spec_dir: specDir });
  await runOperation("generate_tests", { endpoint: "users.create", lang: "typescript", out, spec_dir: specDir });
  if (given === "edited") appendFileSync(join(out, "users.create.validator.ts"), "// edited\n");
  return dir;
}

function cli(argv: string[], cwd: string): { code: number | null; out: string; err: string } {
  const result = spawnSync(process.execPath, [CLI, ...argv], { cwd, encoding: "utf8" });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

const GENERATE = ["--endpoint", "users.create", "--lang", "typescript", "--out", "out"];

describe("apitool", () => {
  it.each<{ name: string; given: Given; argv: string[]; expected_code: number; expected_out: unknown }>([
    {
      name: "the endpoint and the saved path for register-endpoint",
      given: "empty",
      argv: ["register-endpoint", "--file", "users.create.yaml"],
      expected_code: 0,
      expected_out: { endpoint: "users.create", path: "specs/users.create.yaml" },
    },
    { name: "the registered endpoints for list-endpoints", given: "registered", argv: ["list-endpoints"], expected_code: 0, expected_out: { total: 1, endpoints: ["users.create"] } },
    { name: "the total with the skipped endpoints left out", given: "registered", argv: ["list-endpoints", "--offset", "1"], expected_code: 0, expected_out: { total: 1, endpoints: [] } },
    { name: "the spec text for get-endpoint", given: "registered", argv: ["get-endpoint", "--endpoint", "users.create"], expected_code: 0, expected_out: { spec: fixtureText("users.create") } },
    { name: "the two documents for export-openapi", given: "registered", argv: ["export-openapi", "--out", "docs"], expected_code: 0, expected_out: { files: ["docs/openapi.yaml", "docs/api-spec.md"] } },
    { name: "the validator file for generate-stubs", given: "registered", argv: ["generate-stubs", ...GENERATE], expected_code: 0, expected_out: { files: ["out/users.create.validator.ts"] } },
    {
      name: "the test file and the pattern file for generate-tests",
      given: "registered",
      argv: ["generate-tests", ...GENERATE],
      expected_code: 0,
      expected_out: { files: ["out/users.create.validator.test.ts", "out/users.create.patterns.json"] },
    },
    { name: "a match for verify on unchanged files", given: "generated", argv: ["verify", ...GENERATE], expected_code: 0, expected_out: { match: true, differences: [] } },
    { name: "the changed file for verify on an edited file", given: "edited", argv: ["verify", ...GENERATE], expected_code: 1, expected_out: { match: false, differences: ["out/users.create.validator.ts"] } },
    {
      name: "every file for verify on an empty directory",
      given: "registered",
      argv: ["verify", ...GENERATE],
      expected_code: 1,
      expected_out: { match: false, differences: ["out/users.create.validator.ts", "out/users.create.validator.test.ts", "out/users.create.patterns.json"] },
    },
  ])("returns $name", async ({ given, argv, expected_code, expected_out }) => {
    const result = cli(argv, await workspace(given));

    expect(result.code).toBe(expected_code);
    expect(JSON.parse(result.out)).toEqual(expected_out);
  });

  it.each<{ name: string; argv: string[]; expected: unknown }>([
    {
      name: "the row count, the selected rows and the check for generate-matrix",
      argv: ["generate-matrix", "--endpoint", "users.create", "--offset", "1", "--limit", "1"],
      expected: {
        total_rows: 37,
        rows: [{ id: "P2", row: "missing:age", input: { body: { plan: "free" } }, expected: "reject", reason: "required:age", response: { status: 422 } }],
        check: { ok: true, missing: [] },
      },
    },
  ])("returns $name", async ({ argv, expected }) => {
    const result = cli(argv, await workspace("registered"));

    expect(JSON.parse(result.out)).toMatchObject(expected as object);
  });

  it.each<{ name: string; given: Given; argv: string[]; expected_code: number; expected_out: string; expected_error: unknown }>([
    {
      name: "not_found for an endpoint without a spec file",
      given: "registered",
      argv: ["get-endpoint", "--endpoint", "users.delete"],
      expected_code: 1,
      expected_out: "",
      expected_error: { errors: [expect.objectContaining({ code: "not_found" })] },
    },
    {
      name: "argument for a language outside the list",
      given: "registered",
      argv: ["generate-stubs", "--endpoint", "users.create", "--lang", "ruby", "--out", "out"],
      expected_code: 1,
      expected_out: "",
      expected_error: { errors: [expect.objectContaining({ code: "argument" })] },
    },
    {
      name: "argument for generate-tests without out",
      given: "registered",
      argv: ["generate-tests", "--endpoint", "users.create", "--lang", "typescript"],
      expected_code: 1,
      expected_out: "",
      expected_error: { errors: [expect.objectContaining({ code: "argument" })] },
    },
    {
      name: "spec_format with the location and the line",
      given: "empty",
      argv: ["register-endpoint", "--file", "broken.yaml"],
      expected_code: 1,
      expected_out: "",
      expected_error: { errors: [expect.objectContaining({ code: "spec_format", location: "input.body.age.schema.type", line: 9 })] },
    },
    {
      name: "rule_conflict for rules that no input can meet",
      given: "empty",
      argv: ["register-endpoint", "--file", "conflict.yaml"],
      expected_code: 1,
      expected_out: "",
      expected_error: { errors: expect.arrayContaining([expect.objectContaining({ code: "rule_conflict", location: "rules[0]" })]) },
    },
  ])("returns $name", async ({ given, argv, expected_code, expected_out, expected_error }) => {
    const result = cli(argv, await workspace(given));

    expect(result.code).toBe(expected_code);
    expect(result.out).toBe(expected_out);
    expect(JSON.parse(result.err)).toEqual(expected_error);
  });

  it.each([
    { name: "no spec file after a rule conflict", argv: ["register-endpoint", "--file", "conflict.yaml"], path: "specs/conflict.sample.yaml", expected: false },
    { name: "no spec file after a format error", argv: ["register-endpoint", "--file", "broken.yaml"], path: "specs/users.create.yaml", expected: false },
    { name: "the spec file under the given spec_dir", argv: ["register-endpoint", "--file", "users.create.yaml", "--spec-dir", "other"], path: "other/users.create.yaml", expected: true },
  ])("leaves $name", async ({ argv, path, expected }) => {
    const dir = await workspace("empty");

    cli(argv, dir);

    expect(existsSync(join(dir, path))).toBe(expected);
  });
});

const HEADER = "input:\n  header:\n    X@Y:\n      required: false\n      schema: { type: string }\n";

/** A working directory whose spec specs/users.create.yaml is the users.create fixture with `change` applied. */
async function workspaceWith(change: (text: string) => string): Promise<string> {
  const dir = mkdtempSync(join("build", "tmp", "cli-"));
  await runOperation("register_endpoint", { spec: change(fixtureText("users.create")), spec_dir: join(dir, "specs") });
  return dir;
}

const withKeys = (keys: string) => (text: string) => `${text}${keys}`;

describe("apitool language and platform", () => {
  it.each<{ name: string; change: (text: string) => string; argv: string[]; expected: unknown }>([
    { name: "the language of the spec for generate-stubs", change: withKeys("language: python\n"), argv: ["generate-stubs", "--endpoint", "users.create", "--out", "out"], expected: ["out/users_create_validator.py"] },
    {
      name: "the language argument over the language of the spec",
      change: withKeys("language: python\n"),
      argv: ["generate-stubs", "--endpoint", "users.create", "--lang", "typescript", "--out", "out"],
      expected: ["out/users.create.validator.ts"],
    },
    {
      name: "no handler file for a spec without a platform",
      change: withKeys("language: typescript\n"),
      argv: ["generate-tests", "--endpoint", "users.create", "--out", "out"],
      expected: ["out/users.create.validator.test.ts", "out/users.create.patterns.json"],
    },
  ])("returns $name", async ({ change, argv, expected }) => {
    const result = cli(argv, await workspaceWith(change));

    expect(JSON.parse(result.out).files).toEqual(expected);
  });

  it.each<{ name: string; change: (text: string) => string; argv: string[]; head: string[]; last: string | undefined; names: string; absent: string }>([
    {
      name: "the validator file first and the handler of the spec platform for generate-stubs",
      change: withKeys("language: typescript\nplatform: aws-lambda\n"),
      argv: ["generate-stubs", "--endpoint", "users.create", "--out", "out"],
      head: ["out/users.create.validator.ts"],
      last: undefined,
      names: "aws-lambda",
      absent: "azure-functions",
    },
    {
      name: "the test files first and the request case file last for generate-tests",
      change: withKeys("language: typescript\nplatform: aws-lambda\n"),
      argv: ["generate-tests", "--endpoint", "users.create", "--out", "out"],
      head: ["out/users.create.validator.test.ts", "out/users.create.patterns.json"],
      last: "out/users.create.requests.json",
      names: "aws-lambda",
      absent: "azure-functions",
    },
    {
      name: "the platform argument over the platform of the spec",
      change: withKeys("platform: aws-lambda\n"),
      argv: ["generate-tests", "--endpoint", "users.create", "--lang", "typescript", "--platform", "azure-functions", "--out", "out"],
      head: ["out/users.create.validator.test.ts", "out/users.create.patterns.json"],
      last: "out/users.create.requests.json",
      names: "azure-functions",
      absent: "aws-lambda",
    },
    {
      name: "the platform argument for a spec without a platform",
      change: (text) => text,
      argv: ["generate-stubs", "--endpoint", "users.create", "--lang", "python", "--platform", "aws-lambda", "--out", "out"],
      head: ["out/users_create_validator.py"],
      last: undefined,
      names: "aws_lambda",
      absent: "azure_functions",
    },
    {
      name: "the request case file of the Java layout",
      change: withKeys("platform: azure-functions\n"),
      argv: ["generate-tests", "--endpoint", "users.create", "--lang", "java", "--out", "out"],
      head: ["out/test/java/apitool/generated/UsersCreateValidatorTest.java", "out/test/resources/apitool/generated/users.create.patterns.json"],
      last: "out/test/resources/apitool/generated/users.create.requests.json",
      names: "AzureFunctions",
      absent: "AwsLambda",
    },
  ])("returns $name", async ({ change, argv, head, last, names, absent }) => {
    const files: string[] = JSON.parse(cli(argv, await workspaceWith(change)).out).files;
    const rest = files.slice(head.length, last === undefined ? undefined : -1);

    expect(files.slice(0, head.length)).toEqual(head);
    expect(last === undefined || files.at(-1) === last).toBe(true);
    expect(rest.every((file) => file.includes(names) && !file.includes(absent))).toBe(true);
  });

  it.each<{ name: string; change: (text: string) => string; argv: string[]; expected: unknown }>([
    {
      name: "the request case file among the differences of verify on an empty directory",
      change: withKeys("language: typescript\nplatform: aws-lambda\n"),
      argv: ["verify", "--endpoint", "users.create", "--out", "out"],
      expected: expect.arrayContaining(["out/users.create.validator.ts", "out/users.create.requests.json"]),
    },
  ])("returns $name", async ({ change, argv, expected }) => {
    const result = cli(argv, await workspaceWith(change));

    expect({ code: result.code, differences: JSON.parse(result.out).differences }).toEqual({ code: 1, differences: expected });
  });

  it.each<{ name: string; change: (text: string) => string; argv: string[]; expected: unknown }>([
    {
      name: "argument for a spec without a language and no lang argument",
      change: (text) => text,
      argv: ["generate-stubs", "--endpoint", "users.create", "--out", "out"],
      expected: { errors: [expect.objectContaining({ code: "argument" })] },
    },
    {
      name: "argument for a platform outside the list",
      change: (text) => text,
      argv: ["generate-stubs", "--endpoint", "users.create", "--lang", "typescript", "--platform", "gcp", "--out", "out"],
      expected: { errors: [expect.objectContaining({ code: "argument", message: expect.stringContaining('"platform"') })] },
    },
    {
      name: "spec_format without a line for a platform argument and a header name a handler cannot use",
      change: (text) => text.replace(/input:\r?\n/, HEADER),
      argv: ["generate-tests", "--endpoint", "users.create", "--lang", "typescript", "--platform", "aws-lambda", "--out", "out"],
      expected: { errors: [{ code: "spec_format", location: "input.header.X@Y", message: expect.stringContaining("X@Y") }] },
    },
    {
      name: "spec_format for the method TRACE and a platform argument azure-functions",
      change: (text) => text.replace("method: POST", "method: TRACE"),
      argv: ["generate-tests", "--endpoint", "users.create", "--lang", "typescript", "--platform", "azure-functions", "--out", "out"],
      expected: { errors: [{ code: "spec_format", location: "method", message: expect.stringContaining("TRACE") }] },
    },
    {
      name: "spec_format for a body of a GET endpoint and a platform argument azure-functions",
      change: (text) => text.replace("method: POST", "method: GET"),
      argv: ["generate-stubs", "--endpoint", "users.create", "--lang", "python", "--platform", "azure-functions", "--out", "out"],
      expected: { errors: [{ code: "spec_format", location: "input.body", message: expect.stringContaining("GET or HEAD") }] },
    },
  ])("returns $name", async ({ change, argv, expected }) => {
    const result = cli(argv, await workspaceWith(change));

    expect({ code: result.code, out: result.out, err: JSON.parse(result.err) }).toEqual({ code: 1, out: "", err: expected });
  });

  it.each<{ name: string; text: string; expected: unknown }>([
    {
      name: "spec_format with the location and the line for a platform in the spec and a header name a handler cannot use",
      text: fixtureText("users.create").replace(/input:\r?\n/, HEADER).concat("platform: aws-lambda\n"),
      expected: { errors: [expect.objectContaining({ code: "spec_format", location: "input.header.X@Y", line: 7 })] },
    },
    {
      name: "spec_format for a language outside the list",
      text: `${fixtureText("users.create")}language: ruby\n`,
      expected: { errors: [expect.objectContaining({ code: "spec_format", location: "language" })] },
    },
  ])("returns $name when registering", async ({ text, expected }) => {
    const dir = await workspace("empty");
    writeFileSync(join(dir, "given.yaml"), text);

    const result = cli(["register-endpoint", "--file", "given.yaml"], dir);

    expect(JSON.parse(result.err)).toEqual(expected);
  });
});
