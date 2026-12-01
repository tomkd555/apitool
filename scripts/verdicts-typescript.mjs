// Prints the verdicts of a generated TypeScript validator as JSON: one array of booleans per case file.
// Usage: node scripts/verdicts-typescript.mjs <generated dir> <endpoint> <cases.json>...
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [dir, endpoint, ...caseFiles] = process.argv.slice(2);
const { validate } = await import(pathToFileURL(resolve(dir, `${endpoint}.validator.ts`)).href);
const verdicts = caseFiles.map((file) => JSON.parse(readFileSync(file, "utf8")).map((entry) => validate(entry.input)));
console.log(JSON.stringify(verdicts));
