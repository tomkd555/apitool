import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { judgeInput } from "../src/core/judge.js";
import { buildMatrix } from "../src/core/matrix.js";
import { LANGS, runOperation } from "../src/core/operations.js";
import { fixtureSpec, fixtureText } from "./helpers.js";

const FIXTURES = ["conformance.cases", "edge.cases", "orders.update", "users.create"];

function filesUnder(dir: string): Map<string, string> {
  const files = new Map<string, string>();
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) {
      const path = join(entry.parentPath, entry.name);
      files.set(path.slice(dir.length), readFileSync(path, "utf8"));
    }
  }
  return files;
}

async function generateAll(lang: string): Promise<Map<string, string>> {
  const dir = mkdtempSync(join("build", "tmp", "generate-"));
  const specDir = join(dir, "specs");
  const out = join(dir, "out");
  for (const name of FIXTURES) {
    await runOperation("register_endpoint", { spec: fixtureText(name), spec_dir: specDir });
    await runOperation("generate_stubs", { endpoint: name, lang, out, spec_dir: specDir });
    await runOperation("generate_tests", { endpoint: name, lang, out, spec_dir: specDir });
  }
  await runOperation("export_openapi", { out, spec_dir: specDir });
  return filesUnder(out);
}

describe("buildMatrix", () => {
  it.each(FIXTURES)("gives every row of %s the result its input has under the spec", (name) => {
    const spec = fixtureSpec(name);

    for (const row of buildMatrix(spec)) {
      expect({ row: row.row, reasons: judgeInput(spec, row.input) }).toEqual({
        row: row.row,
        reasons: row.reason === undefined ? [] : [row.reason],
      });
    }
  });
});

describe("runOperation", () => {
  it.each(LANGS)("writes the same %s files on a second generation", async (lang) => {
    const first = await generateAll(lang);
    const second = await generateAll(lang);

    expect(first.size).toBeGreaterThan(0);
    expect(second).toEqual(first);
  });
});

// A UNC path and a drive path name the same folder through the administrative share \\localhost\<drive>$, which Windows alone has.
describe.runIf(process.platform === "win32")("runOperation with a UNC folder", () => {
  const localDir = (prefix: string): string => resolve(mkdtempSync(join("build", "tmp", prefix)));
  const unc = (path: string): string => `\\\\localhost\\${path[0]}$${path.slice(2)}`;

  it.each(["export_openapi", "generate_stubs", "generate_tests"] as const)("writes the files of %s into the folder a UNC out names", async (name) => {
    const specDir = localDir("unc-spec-");
    const byDrive = localDir("unc-drive-");
    const byUnc = localDir("unc-share-");
    await runOperation("register_endpoint", { spec: fixtureText("users.create"), spec_dir: specDir });
    const args = name === "export_openapi" ? {} : { endpoint: "users.create", lang: "typescript" };

    await runOperation(name, { ...args, out: byDrive, spec_dir: specDir });
    await runOperation(name, { ...args, out: unc(byUnc), spec_dir: specDir });

    expect(filesUnder(byDrive).size).toBeGreaterThan(0);
    expect(filesUnder(byUnc)).toEqual(filesUnder(byDrive));
  });

  it("registers the spec in the folder a UNC spec_dir names", async () => {
    const specDir = localDir("unc-spec-");

    await runOperation("register_endpoint", { spec: fixtureText("users.create"), spec_dir: unc(specDir) });

    expect(await runOperation("list_endpoints", { spec_dir: specDir })).toEqual({ total: 1, endpoints: ["users.create"] });
  });

  it("verify reads the files in the folder a UNC out names", async () => {
    const specDir = localDir("unc-spec-");
    const out = localDir("unc-drive-");
    await runOperation("register_endpoint", { spec: fixtureText("users.create"), spec_dir: specDir });
    await runOperation("generate_stubs", { endpoint: "users.create", lang: "typescript", out, spec_dir: specDir });
    await runOperation("generate_tests", { endpoint: "users.create", lang: "typescript", out, spec_dir: specDir });

    const result = await runOperation("verify", { endpoint: "users.create", lang: "typescript", out: unc(out), spec_dir: specDir });

    expect(result).toEqual({ match: true, differences: [] });
  });
});
