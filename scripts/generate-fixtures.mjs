// Registers every fixture spec and generates its code, and the handlers of both platforms, for one language into build/generated.
// Usage: node scripts/generate-fixtures.mjs <typescript|python|java>
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { runOperation } from "../dist/core/operations.js";

const PLATFORMS = ["aws-lambda", "azure-functions"];
const lang = process.argv[2];
const specDir = "build/generated/specs";
const out = `build/generated/${lang}`;
const fixtures = new URL("../tests/fixtures/specs/", import.meta.url);

rmSync(out, { recursive: true, force: true });
for (const name of readdirSync(fixtures).sort()) {
  const spec = readFileSync(new URL(name, fixtures), "utf8");
  const { endpoint } = await runOperation("register_endpoint", { spec, spec_dir: specDir });
  await runOperation("generate_stubs", { endpoint, lang, out, spec_dir: specDir });
  await runOperation("generate_tests", { endpoint, lang, out, spec_dir: specDir });
  for (const platform of PLATFORMS) {
    await runOperation("generate_stubs", { endpoint, lang, platform, out, spec_dir: specDir });
    await runOperation("generate_tests", { endpoint, lang, platform, out, spec_dir: specDir });
  }
  console.log(`${endpoint}: generated ${lang} code in ${out}`);
}
