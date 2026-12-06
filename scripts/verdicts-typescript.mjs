// Prints the verdicts of the generated TypeScript validators as JSON. It reads from stdin a list of
// jobs, each an endpoint and its case files, and prints per job one array of booleans per case file.
// Usage: node scripts/verdicts-typescript.mjs <generated dir> < jobs.json
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { fromText } from "../dist/core/json.js";

const dir = process.argv[2];
const verdicts = [];
for (const { endpoint, files } of JSON.parse(readFileSync(0, "utf8"))) {
  const { validate } = await import(pathToFileURL(resolve(dir, `${endpoint}.validator.ts`)).href);
  // An input may hold an integer of 64 bits, which the reader keeps with every digit.
  verdicts.push(files.map((file) => fromText(readFileSync(file, "utf8")).map((entry) => validate(entry.input))));
}
console.log(JSON.stringify(verdicts));
