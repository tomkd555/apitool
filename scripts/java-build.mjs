// Compiles the Java code of one generated project directory and writes its class path to target/classpath.txt.
// The directory is build/generated/java (the run without a platform, which also gets the Verdicts class) unless the
// first argument names another one, such as build/generated/java/aws-lambda.
// Usage: node scripts/java-build.mjs [project directory] [extra Maven goals...]
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { delimiter, resolve } from "node:path";
import { env, mvn } from "./java-env.mjs";

const ROOT = "build/generated/java";
const given = process.argv[2] !== undefined && existsSync(process.argv[2]) && statSync(process.argv[2]).isDirectory();
const project = given ? process.argv[2] : ROOT;
mkdirSync(`${project}/main/java/apitool/generated`, { recursive: true });
copyFileSync("tests/java/pom.xml", `${project}/pom.xml`);
if (resolve(project) === resolve(ROOT)) copyFileSync("tests/java/Verdicts.java", `${project}/main/java/apitool/generated/Verdicts.java`);

const goals = process.argv.slice(given ? 3 : 2);
const args = ["-q", "-B", "-f", `${project}/pom.xml`, ...(goals.length > 0 ? goals : ["test-compile"]), "dependency:build-classpath", "-Dmdep.outputFile=target/deps.txt"];
// A .cmd file runs through cmd.exe on Windows.
const [command, commandArgs] = process.platform === "win32" ? ["cmd.exe", ["/c", mvn, ...args]] : [mvn, args];
execFileSync(command, commandArgs, { stdio: "inherit", env });
const deps = readFileSync(`${project}/target/deps.txt`, "utf8").trim();
writeFileSync(`${project}/target/classpath.txt`, [resolve(project, "target/classes"), deps].join(delimiter));
