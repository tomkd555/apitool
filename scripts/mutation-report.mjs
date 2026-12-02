// Runs Stryker, mutmut or PIT on the validators of the fixture specs and writes the detected share per
// entry of KINDS to build/mutation/<lang>.json and build/mutation/report.md.
// Usage: node scripts/mutation-report.mjs <typescript|python|java>...
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseSpec } from "../dist/core/load.js";
import { javaEmitter } from "../dist/emit/java.js";
import { pythonEmitter } from "../dist/emit/python.js";
import { typescriptEmitter } from "../dist/emit/typescript.js";

const EMITTERS = { typescript: typescriptEmitter, python: pythonEmitter, java: javaEmitter };
const TOOLS = { typescript: "Stryker", python: "mutmut", java: "PIT" };
const KINDS = [
  "required",
  "type",
  "minimum",
  "exclusiveMinimum",
  "maximum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "enum",
  "pattern",
  "format",
  "minItems",
  "maxItems",
  "rule",
  "validate",
  "other",
];
// The generated tests exercise the Input; the lines of the Output data types stay out of the report.
const LEFT_OUT = "output";

const langs = process.argv.slice(2);
const generated = (lang) => `build/generated/${lang}`;
const run = (command, args, options = {}) => execFileSync(command, args, { stdio: "inherit", ...options });
const npx = process.platform === "win32" ? ["cmd.exe", ["/c", "npx"]] : ["npx", []];

/** The constraint kind of each line of each validator file, keyed by the path under the generated directory. */
function lineKinds(lang) {
  const kinds = new Map();
  for (const name of readdirSync("tests/fixtures/specs").sort()) {
    const spec = parseSpec(readFileSync(`tests/fixtures/specs/${name}`, "utf8"));
    for (const file of EMITTERS[lang].stubs(spec)) kinds.set(file.path, file.kinds);
  }
  return kinds;
}

/** Each runner returns one entry per mutant: the file, the line and whether a test detected it. */
const RUNNERS = {
  typescript() {
    const dir = generated("typescript");
    writeFileSync(
      `${dir}/stryker.config.json`,
      JSON.stringify({
        testRunner: "vitest",
        plugins: ["@stryker-mutator/vitest-runner"],
        mutate: ["*.validator.ts"],
        reporters: ["json"],
        jsonReporter: { fileName: "reports/mutation.json" },
        tempDirName: ".stryker-tmp",
      }),
    );
    run(npx[0], [...npx[1], "stryker", "run"], { cwd: dir });
    const report = JSON.parse(readFileSync(`${dir}/reports/mutation.json`, "utf8"));
    const mutants = [];
    for (const [file, { mutants: found }] of Object.entries(report.files)) {
      for (const mutant of found) {
        if (["Killed", "Timeout"].includes(mutant.status)) mutants.push({ file, line: mutant.location.start.line, detected: true });
        if (["Survived", "NoCoverage"].includes(mutant.status)) mutants.push({ file, line: mutant.location.start.line, detected: false });
      }
    }
    return mutants;
  },

  python() {
    const dir = generated("python");
    const files = readdirSync(dir);
    const modules = files.filter((name) => name.endsWith("_validator.py") && !name.startsWith("test_"));
    const patterns = files.filter((name) => name.endsWith(".patterns.json"));
    const list = (names) => `[${names.map((name) => JSON.stringify(name)).join(", ")}]`;
    writeFileSync(
      `${dir}/pyproject.toml`,
      `[tool.mutmut]
source_paths = ${list(modules)}
pytest_add_cli_args_test_selection = ["."]
also_copy = ${list(patterns)}
`,
    );
    const uv = ["run", "--no-project", "--with", "mutmut", "--with", "pydantic", "--with", "hypothesis", "--with", "pytest"];
    run("uv", [...uv, "mutmut", "run"], { cwd: dir });
    run("uv", [...uv, "python", "../../../scripts/mutmut_lines.py", "mutants.json"], { cwd: dir });
    return JSON.parse(readFileSync(`${dir}/mutants.json`, "utf8"));
  },

  java() {
    run("node", ["scripts/java-build.mjs", "test-compile", "org.pitest:pitest-maven:mutationCoverage"]);
    const xml = readFileSync(`${generated("java")}/target/pit-reports/mutations.xml`, "utf8");
    const mutants = [];
    for (const [, detected, body] of xml.matchAll(/<mutation detected='(true|false)'[^>]*>(.*?)<\/mutation>/gs)) {
      const file = /<sourceFile>(.*?)<\/sourceFile>/.exec(body)[1];
      const line = Number(/<lineNumber>(.*?)<\/lineNumber>/.exec(body)[1]);
      if (!/status='NON_VIABLE'/.test(body)) mutants.push({ file: `main/java/apitool/generated/${file}`, line, detected: detected === "true" });
    }
    return mutants;
  },
};

mkdirSync("build/mutation", { recursive: true });
for (const lang of langs) {
  run("node", ["scripts/generate-fixtures.mjs", lang]);
  const kinds = lineKinds(lang);
  const counts = Object.fromEntries(KINDS.map((kind) => [kind, { mutants: 0, detected: 0 }]));
  for (const mutant of RUNNERS[lang]()) {
    const kind = kinds.get(mutant.file.replaceAll("\\", "/"))?.get(mutant.line) ?? "other";
    if (kind === LEFT_OUT) continue;
    counts[kind].mutants += 1;
    if (mutant.detected) counts[kind].detected += 1;
  }
  writeFileSync(`build/mutation/${lang}.json`, `${JSON.stringify(counts, null, 2)}\n`);
}

// The report holds every language measured so far, so that a language measured on another
// machine keeps its section.
const percent = ({ mutants, detected }) => (mutants === 0 ? "-" : `${((detected / mutants) * 100).toFixed(1)} %`);
const lines = [
  "# Mutation test report",
  "",
  "For each kind of constraint, the tables give the share of mutations of the generated validation code that the generated tests detected.",
  "A kind with 0 mutations is decided by code that the tool leaves unmutated, such as a Java annotation.",
  "The Output type definitions are outside the tests, so the counts leave them out.",
  "",
];
for (const lang of Object.keys(EMITTERS)) {
  if (!existsSync(`build/mutation/${lang}.json`)) continue;
  const counts = JSON.parse(readFileSync(`build/mutation/${lang}.json`, "utf8"));
  const total = Object.values(counts).reduce((sum, entry) => ({ mutants: sum.mutants + entry.mutants, detected: sum.detected + entry.detected }), { mutants: 0, detected: 0 });
  lines.push(`## ${lang} (${TOOLS[lang]})`, "", "| Kind of constraint | Mutations | Detected | Share detected |", "|---|---|---|---|");
  for (const kind of KINDS) {
    lines.push(`| ${kind} | ${counts[kind].mutants} | ${counts[kind].detected} | ${percent(counts[kind])} |`);
  }
  lines.push(`| Total | ${total.mutants} | ${total.detected} | ${percent(total)} |`, "");
}
writeFileSync("build/mutation/report.md", lines.join("\n"));
console.log(lines.join("\n"));
