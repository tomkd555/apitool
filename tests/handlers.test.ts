import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LANGS, runOperation } from "../src/core/operations.js";
import { PLATFORMS, type Platform } from "../src/core/schema.js";
import { fixtureText } from "./helpers.js";

const FIXTURES = ["conformance.cases", "edge.cases", "orders.update", "users.create", "response.media", "response.mixed", "request.multipart", "request.binary"];

const TARGETS = LANGS.flatMap((lang) => PLATFORMS.map((platform) => ({ lang, platform })));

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

async function generateAll(lang: string, platform: Platform): Promise<Map<string, string>> {
  const dir = mkdtempSync(join("build", "tmp", "handlers-"));
  const specDir = join(dir, "specs");
  const out = join(dir, "out");
  for (const name of FIXTURES) {
    await runOperation("register_endpoint", { spec: fixtureText(name), spec_dir: specDir });
    await runOperation("generate_stubs", { endpoint: name, lang, platform, out, spec_dir: specDir });
    await runOperation("generate_tests", { endpoint: name, lang, platform, out, spec_dir: specDir });
  }
  return filesUnder(out);
}

describe("runOperation with a platform", () => {
  it.each(TARGETS)("writes the same $lang files for $platform on a second generation", async ({ lang, platform }) => {
    const first = await generateAll(lang, platform);
    const second = await generateAll(lang, platform);

    expect(first.size).toBeGreaterThan(0);
    expect(second).toEqual(first);
  });
});

const OUTPUT = `output:
  accepted: { status: 200, schema: { type: object } }
  rejected: { status: 400, schema: { type: object } }
`;

/** A POST spec whose header "X-Lang" holds one valid value that no request can send, so no case is accepted. */
const NO_ACCEPTED_CASE = `endpoint: sample.nocase
method: POST
path: /n
input:
  header:
    X-Lang: { required: true, schema: { type: string, enum: ["日本"] } }
  body:
    a: { required: true, schema: { type: boolean } }
${OUTPUT}`;

const WITH_BODY = NO_ACCEPTED_CASE.replace("sample.nocase", "sample.body").replace('enum: ["日本"]', "enum: [abc]");

async function generatedTest(spec: string, endpoint: string, platform: Platform): Promise<string> {
  const dir = mkdtempSync(join("build", "tmp", "handlers-"));
  const specDir = join(dir, "specs");
  await runOperation("register_endpoint", { spec, spec_dir: specDir });
  await runOperation("generate_tests", { endpoint, lang: "typescript", platform, out: dir, spec_dir: specDir });
  return readFileSync(join(dir, `${endpoint}.${platform}.test.ts`), "utf8");
}

describe("generate_tests for typescript with a body", () => {
  it.each([
    { name: "aws-lambda", platform: "aws-lambda" as const, hand: "Base64 text outside the alphabet" },
    { name: "azure-functions", platform: "azure-functions" as const, hand: "a byte order mark before the JSON text" },
  ])("writes the hand-built $name tests when a case is accepted", async ({ platform, hand }) => {
    expect(await generatedTest(WITH_BODY, "sample.body", platform)).toContain(hand);
  });

  it.each([
    { name: "aws-lambda", platform: "aws-lambda" as const, hand: "Base64 text outside the alphabet" },
    { name: "azure-functions", platform: "azure-functions" as const, hand: "a byte order mark before the JSON text" },
  ])("writes no hand-built $name test when no case is accepted", async ({ platform, hand }) => {
    expect(await generatedTest(NO_ACCEPTED_CASE, "sample.nocase", platform)).not.toContain(hand);
  });
});
