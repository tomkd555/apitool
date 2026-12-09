import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

const STARTERS = [
  { lang: "typescript", platform: "aws-lambda", starter: "users.create.aws-lambda.handler.ts" },
  { lang: "python", platform: "azure-functions", starter: "users.create/service.py" },
  { lang: "java", platform: "google-cloud-functions", starter: "main/java/apitool/handlers/UsersCreateService.java" },
] as const;

/** A folder with the spec of users.create registered, and the arguments that name it for `lang` and `platform`. */
async function usersCreate(lang: string, platform: Platform): Promise<{ out: string; args: Record<string, unknown> }> {
  const dir = mkdtempSync(join("build", "tmp", "starter-")).replaceAll("\\", "/");
  const specDir = `${dir}/specs`;
  await runOperation("register_endpoint", { spec: fixtureText("users.create"), spec_dir: specDir });
  return { out: `${dir}/out`, args: { endpoint: "users.create", lang, platform, out: `${dir}/out`, spec_dir: specDir } };
}

describe("runOperation generate_stubs with a platform", () => {
  it.each(STARTERS)("lists the $lang starter file of $platform last on a first run", async ({ lang, platform, starter }) => {
    const { out, args } = await usersCreate(lang, platform);

    const result = await runOperation("generate_stubs", args);

    expect({ last: (result.files as string[]).at(-1), kept: result.kept }).toEqual({ last: `${out}/${starter}`, kept: undefined });
  });

  it.each(STARTERS)("keeps an edited $lang starter file of $platform on a second run", async ({ lang, platform, starter }) => {
    const { out, args } = await usersCreate(lang, platform);
    await runOperation("generate_stubs", args);
    writeFileSync(`${out}/${starter}`, "edited");

    const result = await runOperation("generate_stubs", args);

    expect({ kept: result.kept, listed: (result.files as string[]).includes(`${out}/${starter}`), content: readFileSync(`${out}/${starter}`, "utf8") }).toEqual({
      kept: [`${out}/${starter}`],
      listed: false,
      content: "edited",
    });
  });
});

describe("runOperation into the folder of another platform", () => {
  it.each<{ name: string; lang: string; first: Platform | undefined; second: Platform | undefined; validator: string }>([
    { name: "python azure-functions after aws-lambda", lang: "python", first: "aws-lambda", second: "azure-functions", validator: "users.create/validator.py" },
    { name: "java without a platform after google-cloud-functions", lang: "java", first: "google-cloud-functions", second: undefined, validator: "main/java/apitool/generated/UsersCreateValidator.java" },
    { name: "java aws-lambda after a run without a platform", lang: "java", first: undefined, second: "aws-lambda", validator: "main/java/apitool/generated/UsersCreateValidator.java" },
  ])("fails with the path of the validation file and changes no file for $name", async ({ lang, first, second, validator }) => {
    const { out, args } = await usersCreate(lang, "aws-lambda");
    const run = (platform: Platform | undefined) => ({ ...args, platform });
    await runOperation("generate_stubs", run(first));
    await runOperation("generate_tests", run(first));
    const before = filesUnder(out);

    const failures = await Promise.all(
      (["generate_stubs", "generate_tests"] as const).map((operation) =>
        runOperation(operation, run(second)).then(
          () => undefined,
          (error: { errors?: Array<{ code: string; message: string }> }) => error.errors?.map(({ code, message }) => ({ code, path: message.endsWith(`${out}/${validator}`) })),
        ),
      ),
    );

    expect({ failures, unchanged: filesUnder(out) }).toEqual({ failures: [[{ code: "argument", path: true }], [{ code: "argument", path: true }]], unchanged: before });
  });
});

describe("runOperation verify with a platform", () => {
  it.each([
    { name: "an edited starter file", change: (path: string) => writeFileSync(path, "edited") },
    { name: "no starter file", change: (path: string) => rmSync(path) },
  ])("returns a match with $name", async ({ change }) => {
    const { out, args } = await usersCreate("typescript", "aws-lambda");
    await runOperation("generate_stubs", args);
    await runOperation("generate_tests", args);
    change(`${out}/users.create.aws-lambda.handler.ts`);

    expect(await runOperation("verify", args)).toEqual({ match: true, differences: [] });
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
