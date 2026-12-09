// Registers every fixture spec and generates its code for each listed language: a run without a platform into
// build/generated/<lang>, and a run for each platform into build/generated/<lang>/<platform>.
// Usage: node scripts/generate-fixtures.mjs <typescript|python|java>...
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { runOperation } from "../dist/core/operations.js";

const PLATFORMS = ["aws-lambda", "azure-functions", "google-cloud-functions"];
const langs = process.argv.slice(2);
const specDir = "build/generated/specs";
const out = (lang) => `build/generated/${lang}`;
const fixtures = new URL("../tests/fixtures/specs/", import.meta.url);

for (const lang of langs) rmSync(out(lang), { recursive: true, force: true });
for (const name of readdirSync(fixtures).sort()) {
  const spec = readFileSync(new URL(name, fixtures), "utf8");
  const { endpoint } = await runOperation("register_endpoint", { spec, spec_dir: specDir });
  for (const lang of langs) {
    await runOperation("generate_stubs", { endpoint, lang, out: out(lang), spec_dir: specDir });
    await runOperation("generate_tests", { endpoint, lang, out: out(lang), spec_dir: specDir });
    for (const platform of PLATFORMS) {
      await runOperation("generate_stubs", { endpoint, lang, platform, out: `${out(lang)}/${platform}`, spec_dir: specDir });
      await runOperation("generate_tests", { endpoint, lang, platform, out: `${out(lang)}/${platform}`, spec_dir: specDir });
    }
    console.log(`${endpoint}: generated ${lang} code in ${out(lang)}`);
  }
}
