// Compiles the Java code in build/generated/java and writes its class path to target/classpath.txt.
// Usage: node scripts/java-build.mjs [extra Maven goals...]
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, resolve } from "node:path";
import { env, mvn } from "./java-env.mjs";

const project = "build/generated/java";
mkdirSync(`${project}/main/java/apitool/generated`, { recursive: true });
copyFileSync("tests/java/pom.xml", `${project}/pom.xml`);
copyFileSync("tests/java/Verdicts.java", `${project}/main/java/apitool/generated/Verdicts.java`);

const goals = process.argv.slice(2);
const args = ["-q", "-B", "-f", `${project}/pom.xml`, ...(goals.length > 0 ? goals : ["test-compile"]), "dependency:build-classpath", "-Dmdep.outputFile=target/deps.txt"];
// A .cmd file runs through cmd.exe on Windows.
const [command, commandArgs] = process.platform === "win32" ? ["cmd.exe", ["/c", mvn, ...args]] : [mvn, args];
execFileSync(command, commandArgs, { stdio: "inherit", env });
const deps = readFileSync(`${project}/target/deps.txt`, "utf8").trim();
writeFileSync(`${project}/target/classpath.txt`, [resolve(project, "target/classes"), deps].join(delimiter));
