import { mkdirSync, rmSync } from "node:fs";

/** Empties the directory in which the tests create their working directories. */
export default function setup(): void {
  rmSync("build/tmp", { recursive: true, force: true });
  mkdirSync("build/tmp", { recursive: true });
}
