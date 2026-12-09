// Runs Stryker, mutmut or PIT on the validators of the fixture specs with the generated tests and
// writes each tool's result to build/mutation/<lang>.json and build/mutation/report.md.
// Usage: node scripts/mutation-report.mjs <typescript|python|java>...
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";

const TOOLS = { typescript: "Stryker", python: "mutmut", java: "PIT" };
const PLATFORMS = ["aws-lambda", "azure-functions", "google-cloud-functions"];
/** The entry file of each platform in a Python endpoint folder. */
const PYTHON_ENTRIES = { "aws-lambda": "lambda_function.py", "azure-functions": "function_app.py", "google-cloud-functions": "main.py" };

const langs = process.argv.slice(2);
const generated = (lang) => `build/generated/${lang}`;
const run = (command, args, options = {}) => execFileSync(command, args, { stdio: "inherit", ...options });
const npx = process.platform === "win32" ? ["cmd.exe", ["/c", "npx"]] : ["npx", []];

/**
 * Each runner returns one entry per mutation: the name the tool gives it and its result,
 * one of `detected`, `undetected`, `no coverage`, `timeout` and `error`.
 */
const RUNNERS = {
  typescript() {
    const dir = generated("typescript");
    writeFileSync(
      `${dir}/stryker.config.json`,
      JSON.stringify({
        testRunner: "vitest",
        plugins: ["@stryker-mutator/vitest-runner"],
        // The run of each platform writes its handler into a folder of its own, beside a copy of the validator.
        mutate: ["*.validator.ts", ...PLATFORMS.map((platform) => `${platform}/*.${platform}.ts`)],
        reporters: ["json"],
        jsonReporter: { fileName: "reports/mutation.json" },
        tempDirName: ".stryker-tmp",
        // No mutation of the generated code loops, so a run that reaches the limit is a slow machine.
        timeoutMS: 60000,
      }),
    );
    run(npx[0], [...npx[1], "stryker", "run"], { cwd: dir });
    const report = JSON.parse(readFileSync(`${dir}/reports/mutation.json`, "utf8"));
    const results = { Killed: "detected", Survived: "undetected", NoCoverage: "no coverage", Timeout: "timeout" };
    const mutants = [];
    for (const [file, { mutants: found }] of Object.entries(report.files)) {
      for (const mutant of found) {
        if (mutant.status === "Ignored") continue;
        const { line, column } = mutant.location.start;
        mutants.push({ name: `${file}:${line}:${column} ${mutant.mutatorName}: ${mutant.replacement ?? ""}`, result: results[mutant.status] ?? "error" });
      }
    }
    return mutants;
  },

  python() {
    const dir = generated("python");
    const root = readdirSync(dir);
    const runs = [
      {
        cwd: dir,
        modules: root.filter((name) => name.endsWith("_validator.py") && !name.startsWith("test_")),
        copied: root.filter((name) => name.endsWith(".patterns.json")),
        prefix: "",
      },
    ];
    // Every endpoint folder of a platform holds modules of the same names, so mutmut runs once in each folder.
    for (const platform of PLATFORMS) {
      for (const endpoint of readdirSync(`${dir}/${platform}`).sort()) {
        const files = readdirSync(`${dir}/${platform}/${endpoint}`);
        runs.push({
          cwd: `${dir}/${platform}/${endpoint}`,
          modules: ["validator.py", PYTHON_ENTRIES[platform]],
          copied: [...files.filter((name) => name.endsWith(".json")), "service.py"],
          prefix: `${platform}/${endpoint}/`,
        });
      }
    }
    return runs.flatMap((entry) => mutmut(entry));
  },

  java() {
    // The root holds the validators of the runs without a platform, and each platform folder is a project of its own.
    const mutants = [];
    for (const [project, prefix] of [[generated("java"), ""], ...PLATFORMS.map((platform) => [`${generated("java")}/${platform}`, `${platform}/`])]) {
      run("node", ["scripts/java-build.mjs", project, "test-compile", "org.pitest:pitest-maven:mutationCoverage", `-Dthreads=${availableParallelism()}`]);
      const xml = readFileSync(`${project}/target/pit-reports/mutations.xml`, "utf8");
      const text = (body, tag) => new RegExp(`<${tag}>(.*?)</${tag}>`, "s").exec(body)[1];
      const results = { KILLED: "detected", SURVIVED: "undetected", NO_COVERAGE: "no coverage", TIMED_OUT: "timeout" };
      for (const [, status, body] of xml.matchAll(/<mutation detected='(?:true|false)' status='([A-Z_]+)'[^>]*>(.*?)<\/mutation>/gs)) {
        if (status === "NON_VIABLE") continue;
        const name = `${prefix}${text(body, "sourceFile")}:${text(body, "lineNumber")} ${text(body, "mutatedMethod")} ${text(body, "mutator").split(".").pop()}: ${text(body, "description")}`;
        mutants.push({ name, result: results[status] ?? "error" });
      }
    }
    return mutants;
  },
};

/** Runs mutmut on `modules` in the folder `cwd` with the tests there; each name starts with `prefix`. */
function mutmut({ cwd, modules, copied, prefix }) {
  const list = (names) => `[${names.map((name) => JSON.stringify(name)).join(", ")}]`;
  // mutmut names each test of a mutation in its own argument, and pytest resolves the arguments one at a time.
  // The hooks collect the files of those tests once and keep the named tests in the order given.
  writeFileSync(
    `${cwd}/conftest.py`,
    `"""Collects the test files that the arguments of a run name, and keeps the tests that they name."""

import pytest

NAMED = {}


def pytest_configure(config):
    named = [arg for arg in config.args if "::" in arg]
    NAMED.update((nodeid, at) for at, nodeid in enumerate(named))
    if named:
        config.args[:] = list(dict.fromkeys(arg.split("::")[0] for arg in config.args))


def pytest_collection_modifyitems(config, items):
    if not NAMED:
        return
    missing = NAMED.keys() - {item.nodeid for item in items}
    if missing:
        raise pytest.UsageError(f"not found: {sorted(missing)[:3]}")
    config.hook.pytest_deselected(items=[item for item in items if item.nodeid not in NAMED])
    items[:] = sorted((item for item in items if item.nodeid in NAMED), key=lambda item: NAMED[item.nodeid])
`,
  );
  writeFileSync(
    `${cwd}/pyproject.toml`,
    `[tool.mutmut]
source_paths = ${list(modules)}
pytest_add_cli_args_test_selection = ["."]
# Each mutation runs in its own process, and none reads the cache of an earlier run.
pytest_add_cli_args = ["-p", "no:cacheprovider"]
also_copy = ${list([...copied, "conftest.py"])}
# No mutation of the generated code loops, so a run that reaches the limit is a slow machine:
# the limit is (the time of the tests + timeout_constant) * timeout_multiplier seconds.
timeout_constant = 20.0
timeout_multiplier = 15.0
`,
  );
  const uv = ["run", "--no-project", "--with", "mutmut", "--with", "pydantic", "--with", "azure-functions", "--with", "functions-framework", "--with", "hypothesis", "--with", "pytest"];
  run("uv", [...uv, "mutmut", "run"], { cwd });
  const listing = execFileSync("uv", [...uv, "mutmut", "results", "--all", "true"], { cwd, encoding: "utf8" });
  const results = { killed: "detected", "caught by type check": "detected", survived: "undetected", "no tests": "no coverage", timeout: "timeout" };
  return [...listing.matchAll(/^[ \t]+(\S+): (.+?)[ \t]*$/gm)].map(([, name, status]) => ({ name: `${prefix}${name}`, result: results[status] ?? "error" }));
}

mkdirSync("build/mutation", { recursive: true });
for (const lang of langs) {
  run("node", ["scripts/generate-fixtures.mjs", lang]);
  const mutants = RUNNERS[lang]();
  const names = (result) => mutants.filter((mutant) => mutant.result === result).map((mutant) => mutant.name);
  const result = {
    mutations: mutants.length,
    detected: names("detected").length,
    undetected: names("undetected"),
    noCoverage: names("no coverage").length,
    timeouts: names("timeout"),
    errors: names("error"),
  };
  writeFileSync(`build/mutation/${lang}.json`, `${JSON.stringify(result, null, 2)}\n`);
}

// The report holds every language measured so far, so that a language measured on another
// machine keeps its row.
const percent = (part, whole) => (whole === 0 ? "-" : `${((part / whole) * 100).toFixed(1)} %`);
const lines = [
  "# Mutation test report",
  "",
  "Each row is the result of one mutation tool on the validation code and the code that each platform runs, generated from the fixture specs and tested by the generated tests.",
  "The score is the share of all mutations that a test detected.",
  "The score of covered code leaves out the mutations in code that no test runs, such as a helper that only an Output data type calls.",
  "",
  "| Language | Tool | Mutations | Detected | Undetected | No coverage | Timed out | Errors | Score | Score of covered code |",
  "|---|---|---|---|---|---|---|---|---|---|",
];
const details = [];
for (const lang of Object.keys(TOOLS)) {
  if (!existsSync(`build/mutation/${lang}.json`)) continue;
  const result = JSON.parse(readFileSync(`build/mutation/${lang}.json`, "utf8"));
  if (result.mutations === undefined) continue;
  const covered = result.detected + result.undetected.length;
  lines.push(
    `| ${lang} | ${TOOLS[lang]} | ${result.mutations} | ${result.detected} | ${result.undetected.length} | ${result.noCoverage} | ${result.timeouts.length} | ${result.errors.length} | ${percent(result.detected, result.mutations)} | ${percent(result.detected, covered)} |`,
  );
  for (const [title, found] of [
    ["Undetected", result.undetected],
    ["Timed out", result.timeouts],
    ["Errors", result.errors],
  ]) {
    if (found.length > 0) details.push(`## ${title} in ${lang}`, "", ...found.map((name) => `- \`${name}\``), "");
  }
}
lines.push("", ...details);
writeFileSync("build/mutation/report.md", lines.join("\n"));
console.log(lines.join("\n"));
