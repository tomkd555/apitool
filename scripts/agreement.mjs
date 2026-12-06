// Runs the validators generated for each listed language on the patterns of the fixture specs and
// the cases in tests/fixtures/<endpoint>.json, and exits with 1 when a verdict differs from `expected`.
// It reads the code that scripts/generate-fixtures.mjs wrote into build/generated and, for Java,
// the class path that scripts/java-build.mjs wrote. One process per language judges every endpoint.
// Usage: node scripts/agreement.mjs <typescript|python|java>...
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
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
const cases = jobs.map(({ files }) => files.flatMap((file) => JSON.parse(readFileSync(file, "utf8"))));

let failures = 0;
for (const lang of langs) {
  const [command, args] = RUNNERS[lang]();
  const verdicts = JSON.parse(execFileSync(command, args, { input: JSON.stringify(jobs), encoding: "utf8", maxBuffer: 1 << 28 }));
  cases.forEach((entries, job) => {
    const found = verdicts[job].flat();
    entries.forEach((entry, index) => {
      if (found[index] !== (entry.expected === "accept")) {
        failures += 1;
        console.error(`${lang}: ${entry.id} expected ${entry.expected}, got ${found[index] ? "accept" : "reject"}`);
      }
    });
  });
}
console.log(`${langs.join(", ")}: ${cases.flat().length} cases per language, ${failures} differing verdicts`);
process.exitCode = failures === 0 ? 0 : 1;
