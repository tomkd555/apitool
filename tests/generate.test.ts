import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { judgeInput } from "../src/core/judge.js";
import { buildMatrix } from "../src/core/matrix.js";
import { LANGS, runOperation } from "../src/core/operations.js";
import { buildPatterns, checkCoverage } from "../src/core/patterns.js";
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

describe("checkCoverage", () => {
  it.each(FIXTURES)("passes for the patterns of %s", async (name) => {
    const spec = fixtureSpec(name);
    const rows = buildMatrix(spec);

    expect(checkCoverage(spec, rows, await buildPatterns(spec, rows))).toEqual({ ok: true, missing: [] });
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
