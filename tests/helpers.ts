import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseSpec } from "../src/core/load.js";
import type { Spec } from "../src/core/schema.js";

export function fixturePath(name: string): string {
  return fileURLToPath(new URL(`./fixtures/specs/${name}.yaml`, import.meta.url));
}

export function fixtureText(name: string): string {
  return readFileSync(fixturePath(name), "utf8");
}

export function fixtureSpec(name: string): Spec {
  return parseSpec(fixtureText(name));
}
