import { LineCounter, parseDocument } from "yaml";
import { ApitoolError, type ErrorItem } from "./errors.js";
import { asciiLower, handlerProblems } from "./requests.js";
import { BINARY_TYPE, decodedItems, type Definition, ENDPOINT_ID, FORM_TYPE, isBinary, JSON_TYPE, type Lang, LANGS, METHODS, MULTIPART_TYPE, type NamedOutput, type OutputDef, partSchema, type Platform, PLATFORMS, ROOT, rootItem, type Schema, type Spec } from "./schema.js";
import { schemasOf } from "./depth.js";
import { entries, FLAG_MESSAGE, lookup, type YamlMap } from "./load-reader.js";
import { ItemReader } from "./load-items.js";

const RESPONSE_NAME = /^[a-z][a-z0-9_]*$/;
const DEFINITION_NAME = /^[A-Z][A-Za-z0-9]*$/;
const ROOT_KEYS = [
  "endpoint",
  "method",
  "path",
  "summary",
  "description",
  "tags",
  "deprecated",
  "security",
  "servers",
  "requestContentType",
  "combination",
  "language",
  "platform",
  "definitions",
  "input",
  "rules",
  "output",
];

class Loader extends ItemReader {
  spec(): Spec | undefined {
    const rootValue: unknown = this.doc.toJS({ mapAsMap: true });
    this.surrogates(rootValue, []);
    if (this.errors.length > 0) return undefined;
    const root = this.map(rootValue, [], ROOT_KEYS);
    if (!root) return undefined;

    const endpoint = lookup(root, "endpoint");
    if (typeof endpoint !== "string" || !ENDPOINT_ID.test(endpoint)) {
      this.error(
        ["endpoint"],
        'Write "endpoint" as an identifier that starts with a lower-case letter and holds lower-case letters, digits and ".". Keep each "." single and away from the end.',
      );
    }
    const method = lookup(root, "method");
    if (!METHODS.includes(method as never)) {
      this.error(["method"], `Write one of ${METHODS.join(", ")} for "method".`);
    }
    const path = lookup(root, "path");
    if (typeof path !== "string" || !path.startsWith("/")) {
      this.error(["path"], 'Write a path that starts with "/" for "path".');
    }
    const rawCombination = lookup(root, "combination");
    const combination = rawCombination === undefined ? 2 : rawCombination;
    if (combination !== 2 && combination !== 3) {
      this.error(["combination"], 'Write 2 or 3 for "combination".');
    }
    const language = lookup(root, "language");
    if (language !== undefined && !LANGS.includes(language as never)) {
      this.error(["language"], `Write one of ${LANGS.slice(0, -1).join(", ")} and ${LANGS.at(-1)} for "language".`);
    }
    const platform = lookup(root, "platform");
    if (platform !== undefined && !PLATFORMS.includes(platform as never)) {
      this.error(["platform"], `Write one of ${PLATFORMS.slice(0, -1).join(", ")} and ${PLATFORMS.at(-1)} for "platform".`);
    }

    const summary = this.text(root, "summary", []);
    const description = this.text(root, "description", []);
    const tags = this.texts(root, "tags", []);
    if (tags?.length === 0) this.error(["tags"], 'Write one or more tags in "tags".');
    const deprecated = lookup(root, "deprecated");
    if (deprecated !== undefined && typeof deprecated !== "boolean") this.error(["deprecated"], FLAG_MESSAGE("deprecated"));
    const security = this.security(root);
    const servers = this.texts(root, "servers", []);
    if (servers?.length === 0) this.error(["servers"], 'Write one or more URLs in "servers".');
    servers?.forEach((url, index) => {
      if (/[\s{}]/.test(url)) this.error(["servers", index], 'Write a URL without white space, "{" and "}" in "servers".');
    });
    const requestContentType = lookup(root, "requestContentType") === undefined ? JSON_TYPE : this.member(root, "requestContentType", [], [JSON_TYPE, FORM_TYPE, MULTIPART_TYPE, BINARY_TYPE]);

    this.definitionSources(root);

    const { locations, items } = this.items(root, typeof path === "string" ? path : undefined);
    const rules = this.errors.length === 0 ? this.rules(root, items) : [];
    const { accepted, rejected, others } = this.outputs(root);
    const definitions = this.definitionList();

    if (this.errors.length > 0 || !accepted || !rejected) return undefined;
    const spec: Spec = {
      endpoint: endpoint as string,
      method: method as string,
      path: path as string,
      combination: combination as 2 | 3,
      locations,
      items,
      rules,
      output: { accepted, rejected, others },
    };
    if (summary !== undefined) spec.summary = summary;
    if (description !== undefined) spec.description = description;
    if (tags !== undefined) spec.tags = tags;
    if (typeof deprecated === "boolean") spec.deprecated = deprecated;
    if (security !== undefined) spec.security = security;
    if (servers !== undefined) spec.servers = servers;
    if (definitions.length > 0) spec.definitions = definitions;
    this.bodyType(spec, requestContentType);
    if (this.errors.length > 0) return undefined;
    if (language !== undefined) spec.language = language as Lang;
    if (platform !== undefined) {
      spec.platform = platform as Platform;
      for (const problem of handlerProblems(spec, platform as Platform)) this.error(problem.location?.split(".") ?? [], problem.message);
      if (this.errors.length > 0) return undefined;
    }
    return spec;
  }

  private definitionSources(root: YamlMap): void {
    const rawDefinitions = lookup(root, "definitions");
    const written = rawDefinitions === undefined ? undefined : this.map(rawDefinitions, ["definitions"]);
    for (const [name, raw] of written ? entries(written) : []) {
      if (DEFINITION_NAME.test(name)) this.sources.set(name, raw);
      else this.error(["definitions", name], "Write the name of a definition with an upper-case letter first, then letters and digits.");
    }
  }

  private outputs(root: YamlMap): { accepted: OutputDef | undefined; rejected: OutputDef | undefined; others: NamedOutput[] } {
    let accepted: OutputDef | undefined;
    let rejected: OutputDef | undefined;
    const others: NamedOutput[] = [];
    const rawOutput = lookup(root, "output");
    if (rawOutput === undefined) {
      this.error([], 'Write "output".');
    } else {
      const output = this.map(rawOutput, ["output"]);
      for (const key of output ? (["accepted", "rejected"] as const) : []) {
        const raw = lookup(output as YamlMap, key);
        if (raw === undefined) {
          this.error(["output"], `Write "${key}" in "output".`);
        } else if (key === "accepted") {
          accepted = this.outputDef(raw, ["output", key]);
        } else {
          rejected = this.outputDef(raw, ["output", key]);
        }
      }
      // The generated code names a type after each response, so two names that differ by "_" alone would share one.
      const taken = new Map<string, string>([["accepted", "accepted"], ["rejected", "rejected"]]);
      const statuses = new Map<number | "default", string>();
      if (accepted) statuses.set(accepted.status, "accepted");
      if (rejected) statuses.set(rejected.status, "rejected");
      for (const [name, raw] of output ? entries(output) : []) {
        if (name === "accepted" || name === "rejected") continue;
        const path = ["output", name];
        const stem = name.replaceAll("_", "");
        if (!RESPONSE_NAME.test(name)) {
          this.error(path, `Name a response with a lower-case letter first, then lower-case letters, digits and "_": ${name}`);
          continue;
        }
        if (taken.has(stem)) {
          this.error(path, `Give responses names that differ apart from "_". "${name}" and "${taken.get(stem)}" differ by "_" alone.`);
          continue;
        }
        taken.set(stem, name);
        const def = this.namedOutput(name, raw, path);
        if (!def) continue;
        const same = statuses.get(def.status);
        if (same !== undefined) {
          this.error([...path, "status"], `Give the response "${name}" a status that no other response of "output" has. "${same}" has ${def.status}.`);
          continue;
        }
        statuses.set(def.status, name);
        others.push(def);
      }
    }
    return { accepted, rejected, others };
  }

  private definitionList(): Definition[] {
    // A definition that no schema refers to is read as a schema of `output`, so that its errors are reported.
    for (const name of this.sources.keys()) {
      if (!this.resolved.input.has(name) && !this.resolved.output.has(name)) this.definition(name, false);
    }
    const definitions: Definition[] = [...this.sources.keys()].map((name) => {
      const definition: Definition = { name };
      const input = this.resolved.input.get(name);
      const output = this.resolved.output.get(name);
      if (input) definition.input = input;
      if (output) definition.output = output;
      return definition;
    });
    return definitions;
  }

  private bodyType(spec: Spec, requestContentType: string | undefined): void {
    const { locations, items } = spec;
    if (requestContentType === FORM_TYPE) {
      if (rootItem(spec)) this.error(["input", "body", ROOT], 'Write the item "$root" for a body of JSON. A form body has its fields as items.');
      else if (locations.includes("body")) spec.requestContentType = FORM_TYPE;
      else this.error(["requestContentType"], 'Write "requestContentType" for a spec with "body" under "input".');
    }
    const bodyItems = items.filter((item) => item.location === "body");
    // A handler gives the bytes of a part or of a body as Base64 text, which the keywords of a string cannot judge.
    const bytes = (schema: Schema): boolean =>
      isBinary(schema) && schema.type === "string" && !schema.nullable && (schema.minLength ?? schema.maxLength ?? schema.enum ?? schema.pattern ?? schema.format ?? schema.const) === undefined;
    const BYTES_MESSAGE = 'Write "{ type: string, format: binary }" without other keywords for bytes.';
    if (requestContentType === MULTIPART_TYPE) {
      const typed = items.find((item) => item.location === "header" && asciiLower(item.name) === "content-type");
      if (rootItem(spec)) this.error(["input", "body", ROOT], 'Write the parts of a multipart body as items. The item "$root" stands for a body of JSON or of bytes.');
      else if (!locations.includes("body")) this.error(["requestContentType"], 'Write "requestContentType" for a spec with "body" under "input".');
      else if (typed) this.error(["input", "header", typed.name], 'Leave the header "Content-Type" out of the items of a spec with a multipart body. The handler reads the boundary from it.');
      else spec.requestContentType = MULTIPART_TYPE;
      for (const item of bodyItems) {
        if (isBinary(partSchema(item)) && !bytes(partSchema(item))) this.error(["input", "body", item.name, "schema"], BYTES_MESSAGE);
      }
    }
    if (requestContentType === BINARY_TYPE) {
      const whole = rootItem(spec);
      if (!whole) this.error(["requestContentType"], `Write the item "$root" under "body" for the "requestContentType" ${BINARY_TYPE}.`);
      else if (!bytes(whole.schema)) this.error(["input", "body", ROOT, "schema"], BYTES_MESSAGE);
      else spec.requestContentType = BINARY_TYPE;
    }
    // The decoding rule reads the text of a place by the one type of its schema.
    for (const item of decodedItems(spec)) {
      const read = (part: Schema): boolean => part.type === "anyOf" || part.type === "oneOf" || (part.type === "any" && part.not !== undefined) || (part.type === "object" && part.patternProperties !== undefined);
      if (schemasOf(item.schema).some(read)) {
        this.error(["input", item.location, item.name, "schema"], 'Write the schema of a form field and of an item of the style deepObject without "anyOf", "oneOf", "not" and "patternProperties".');
      }
    }
  }
}

/** @throws ApitoolError with one `spec_format` error per finding. */
export function parseSpec(text: string): Spec {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines });
  if (doc.errors.length > 0) {
    throw new ApitoolError(
      doc.errors.map((e) => {
        const item: ErrorItem = { code: "spec_format", message: `Could not read the file as YAML. ${e.message}`, location: "" };
        const line = e.linePos?.[0].line;
        if (line !== undefined) item.line = line;
        return item;
      }),
    );
  }
  const loader = new Loader(doc, lines);
  const spec = loader.spec();
  if (!spec) {
    throw new ApitoolError(loader.errors);
  }
  return spec;
}
