// Generates the code of every fixture spec for one language and runs the generated tests.
// Usage: node scripts/check-generated.mjs <typescript|python|java>
import { execFileSync } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";

const PLATFORMS = ["aws-lambda", "azure-functions", "google-cloud-functions"];
const lang = process.argv[2];
const dir = `build/generated/${lang}`;
const run = (command, args) => execFileSync(command, args, { stdio: "inherit" });
const npx = (...args) => (process.platform === "win32" ? run("cmd.exe", ["/c", "npx", ...args]) : run("npx", args));

run("node", ["scripts/generate-fixtures.mjs", lang]);
if (lang === "typescript") {
  writeFileSync(
    `${dir}/tsconfig.json`,
    JSON.stringify({
      compilerOptions: { target: "ES2022", module: "ESNext", moduleResolution: "Bundler", strict: true, noEmit: true, skipLibCheck: true, types: ["node"] },
      include: ["**/*.ts"],
    }),
  );
  npx("tsc", "-p", `${dir}/tsconfig.json`);
  npx("vitest", "run", "--root", dir);
} else if (lang === "python") {
  const uv = ["run", "--no-project", "--with", "pydantic", "--with", "azure-functions", "--with", "functions-framework", "--with", "hypothesis", "--with", "pytest"];
  const tests = readdirSync(dir).filter((name) => /^test_.*\.py$/.test(name)).map((name) => `${dir}/${name}`);
  run("uv", [...uv, "pytest", ...tests, "-q", "-p", "no:cacheprovider"]);
  // Every endpoint folder of a platform holds modules of the same names, so pytest runs once in each folder.
  for (const platform of PLATFORMS) {
    for (const endpoint of readdirSync(`${dir}/${platform}`).sort()) {
      execFileSync("uv", [...uv, "pytest", "-q", "-p", "no:cacheprovider"], { stdio: "inherit", cwd: `${dir}/${platform}/${endpoint}` });
    }
  }
} else if (lang === "java") {
  // A run without a platform and each platform write a validation class of the same name, so each directory is built apart.
  for (const project of [dir, ...PLATFORMS.map((platform) => `${dir}/${platform}`)]) run("node", ["scripts/java-build.mjs", project, "test"]);
} else {
  throw new Error(`unknown language: ${lang}`);
}
