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
