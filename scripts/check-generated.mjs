// Generates the code of every fixture spec for one language and runs the generated tests.
// Usage: node scripts/check-generated.mjs <typescript|python|java>
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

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
      include: ["*.ts"],
    }),
  );
  npx("tsc", "-p", `${dir}/tsconfig.json`);
  npx("vitest", "run", "--root", dir);
} else if (lang === "python") {
  run("uv", ["run", "--no-project", "--with", "pydantic", "--with", "azure-functions", "--with", "hypothesis", "--with", "pytest", "pytest", dir, "-q", "-p", "no:cacheprovider"]);
} else if (lang === "java") {
  run("node", ["scripts/java-build.mjs", "test"]);
} else {
  throw new Error(`unknown language: ${lang}`);
}
