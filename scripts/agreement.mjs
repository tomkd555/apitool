// Runs the validators generated for each listed language on the patterns of the fixture specs and
// the cases in tests/fixtures/<endpoint>.json, and exits with 1 when a verdict differs from `expected`.
// Usage: node scripts/agreement.mjs <typescript|python|java>...
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { java } from "./java-env.mjs";

const langs = process.argv.slice(2);
const generated = (lang) => `build/generated/${lang}`;

const RUNNERS = {
  typescript: (endpoint, files) => ["node", ["scripts/verdicts-typescript.mjs", generated("typescript"), endpoint, ...files]],
  python: (endpoint, files) => [
    "uv",
    ["run", "--no-project", "--with", "pydantic", "python", "scripts/verdicts_python.py", generated("python"), endpoint, ...files],
  ],
  java: (endpoint, files) => [
    java,
    ["-cp", readFileSync(`${generated("java")}/target/classpath.txt`, "utf8").trim(), "apitool.generated.Verdicts", endpoint, ...files],
  ],
};

for (const lang of langs) {
  execFileSync("node", ["scripts/generate-fixtures.mjs", lang], { stdio: "inherit" });
}
if (langs.includes("java")) {
  execFileSync("node", ["scripts/java-build.mjs"], { stdio: "inherit" });
}

let failures = 0;
let total = 0;
const endpoints = readdirSync("tests/fixtures/specs").map((name) => name.replace(/\.yaml$/, "")).sort();
for (const endpoint of endpoints) {
  const files = [`${generated(langs[0])}/${langs[0] === "java" ? "test/resources/apitool/generated/" : ""}${endpoint}.patterns.json`];
  const extra = `tests/fixtures/${endpoint}.json`;
  if (existsSync(extra)) files.push(extra);
  const cases = files.flatMap((file) => JSON.parse(readFileSync(file, "utf8")));
  total += cases.length;
  for (const lang of langs) {
    const [command, args] = RUNNERS[lang](endpoint, files);
    const verdicts = JSON.parse(execFileSync(command, args, { encoding: "utf8", maxBuffer: 1 << 28 })).flat();
    cases.forEach((entry, index) => {
      if (verdicts[index] !== (entry.expected === "accept")) {
        failures += 1;
        console.error(`${lang}: ${entry.id} expected ${entry.expected}, got ${verdicts[index] ? "accept" : "reject"}`);
      }
    });
  }
}
console.log(`${langs.join(", ")}: ${total} cases per language, ${failures} differing verdicts`);
process.exitCode = failures === 0 ? 0 : 1;
