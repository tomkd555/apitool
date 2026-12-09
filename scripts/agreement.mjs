// Runs the validators generated for each listed language on the patterns of the fixture specs and
// the cases in tests/fixtures/<endpoint>.json, and exits with 1 when a verdict differs from `expected`.
// The Python and Java validators also give the list of reasons of each case, which must equal the list
// that judgeInput gives. It reads the code of the runs without a platform that
// scripts/generate-fixtures.mjs wrote into build/generated and, for Java, the class path that
// scripts/java-build.mjs wrote. One process per language judges every endpoint.
// Usage: node scripts/agreement.mjs <typescript|python|java>...
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { judgeInput } from "../dist/core/judge.js";
import { fromText } from "../dist/core/json.js";
import { parseSpec } from "../dist/core/load.js";
import { java } from "./java-env.mjs";

const langs = process.argv.slice(2);
const generated = (lang) => `build/generated/${lang}`;

const RUNNERS = {
  typescript: () => ["node", ["scripts/verdicts-typescript.mjs", generated("typescript")]],
  python: () => ["uv", ["run", "--no-project", "--with", "pydantic", "python", "scripts/verdicts_python.py", generated("python")]],
  java: () => [java, ["-cp", readFileSync(`${generated("java")}/target/classpath.txt`, "utf8").trim(), "apitool.generated.Verdicts"]],
};

const patterns = `${generated(langs[0])}/${langs[0] === "java" ? "test/resources/apitool/generated/" : ""}`;
const jobs = readdirSync("tests/fixtures/specs")
  .map((name) => name.replace(/\.yaml$/, ""))
  .sort()
  .map((endpoint) => {
    const files = [`${patterns}${endpoint}.patterns.json`];
    const extra = `tests/fixtures/${endpoint}.json`;
    if (existsSync(extra)) files.push(extra);
    return { endpoint, files };
  });
// An input may hold an integer of 64 bits, which the reader keeps with every digit.
const cases = jobs.map(({ files }) => files.flatMap((file) => fromText(readFileSync(file, "utf8"))));
const specs = jobs.map(({ endpoint }) => parseSpec(readFileSync(`tests/fixtures/specs/${endpoint}.yaml`, "utf8")));

let failures = 0;
let differences = 0;
for (const lang of langs) {
  const [command, args] = RUNNERS[lang]();
  const verdicts = JSON.parse(execFileSync(command, args, { input: JSON.stringify(jobs), encoding: "utf8", maxBuffer: 1 << 28 }));
  cases.forEach((entries, job) => {
    const found = verdicts[job].flat();
    entries.forEach((entry, index) => {
      // TypeScript gives a verdict, and Python and Java give the list of reasons, which is empty for an accepted input.
      const listed = Array.isArray(found[index]);
      const accepted = listed ? found[index].length === 0 : found[index];
      if (accepted !== (entry.expected === "accept")) {
        failures += 1;
        console.error(`${lang}: ${entry.id} expected ${entry.expected}, got ${accepted ? "accept" : "reject"}`);
      }
      const expected = JSON.stringify(judgeInput(specs[job], entry.input));
      if (listed && JSON.stringify(found[index]) !== expected) {
        differences += 1;
        console.error(`${lang}: ${entry.id} expected the reasons ${expected}, got ${JSON.stringify(found[index])}`);
      }
    });
  });
}
const listing = langs.filter((lang) => lang !== "typescript");
console.log(`${langs.join(", ")}: ${cases.flat().length} cases per language, ${failures} differing verdicts, ${differences} differing reason lists (${listing.join(", ") || "none"})`);
process.exitCode = failures === 0 && differences === 0 ? 0 : 1;
