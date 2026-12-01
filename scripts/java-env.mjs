// Locates Maven and the JDK: the copies under .tools when they exist, else the ones on PATH.
import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

const tools = resolve(".tools");
const find = (prefix) => (existsSync(tools) ? readdirSync(tools).find((name) => name.startsWith(prefix)) : undefined);
const jdk = find("jdk-");
const maven = find("apache-maven-");
const windows = process.platform === "win32";

export const env = jdk ? { ...process.env, JAVA_HOME: resolve(tools, jdk) } : process.env;
export const java = jdk ? resolve(tools, jdk, "bin", windows ? "java.exe" : "java") : "java";
export const mvn = maven ? resolve(tools, maven, "bin", windows ? "mvn.cmd" : "mvn") : windows ? "mvn.cmd" : "mvn";
