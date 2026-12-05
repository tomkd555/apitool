import { stringify } from "yaml";
import { fail } from "../core/errors.js";
import { type ItemNode, itemNode, type Row } from "../core/matrix.js";
import { translatePattern } from "../core/regex.js";
import { contentTypeOf, type Definition, definitionSchema, hasFormBody, isBinary, type Item, JSON_TYPE, partSchema, type Json, type ResponseDef, responsesOf, rootItem, type Schema, type SecurityScheme, type Spec, targetParts } from "../core/schema.js";
import type { GeneratedFile } from "./code.js";

export interface Endpoint {
  spec: Spec;
  rows: Row[];
}

type JsonObject = { [key: string]: Json };

/** `out` with the distinct values of `samples` under `examples`, the keyword of JSON Schema 2020-12. */
function withExamples(out: JsonObject, samples: Array<Json | undefined>): JsonObject {
  const texts = samples.map((sample) => JSON.stringify(sample));
  const distinct = samples.filter((sample, index) => sample !== undefined && texts.indexOf(texts[index] as string) === index) as Json[];
  if (distinct.length > 0) out.examples = distinct;
  return out;
}

/** The JSON Schema of `schema`. A schema taken from one of `definitions` is a reference to that definition. */
export function jsonSchema(schema: Schema, definitions: Definition[] = []): JsonObject {
  const found = schema.definition === undefined ? undefined : definitions.find((definition) => definition.name === schema.definition);
  return found === undefined ? writtenSchema(schema, definitions) : reference(schema, definitionSchema(found));
}

/** Writes the keys for the documents that `schema` holds into `out`. */
function writeDocumentKeys(schema: Schema, out: JsonObject): void {
  for (const key of DOCUMENT_KEYS) {
    if (schema[key] !== undefined) out[key] = schema[key] as Json;
  }
}

/** A reference to the definition of `schema`, with the keys that `schema` holds beside the ones of `target`, its definition. */
function reference(schema: Schema, target: Schema): JsonObject {
  const ref = { $ref: `#/components/schemas/${schema.definition}` };
  const out: JsonObject = schema.nullable && !target.nullable ? { anyOf: [ref, { type: "null" }] } : ref;
  for (const key of DOCUMENT_KEYS) {
    if (schema[key] !== undefined && JSON.stringify(schema[key]) !== JSON.stringify(target[key])) out[key] = schema[key] as Json;
  }
  return schema.example !== undefined && JSON.stringify(schema.example) !== JSON.stringify(target.example) ? withExamples(out, [schema.example]) : out;
}

/** The JSON Schema of `schema` with its own keys, as a definition holds it. */
function writtenSchema(schema: Schema, definitions: Definition[]): JsonObject {
  const out = typedSchema(schema, definitions);
  delete out.definition;
  if (schema.formatHint !== undefined) {
    delete out.formatHint;
    out.format = schema.formatHint;
  }
  if (!schema.nullable) return out;
  delete out.nullable;
  if (schema.type === "object" && schema.allOf !== undefined) {
    // Without a type of its own, the schema takes null as one more choice beside its members.
    const { allOf, ...beside } = out;
    return { anyOf: [{ allOf: allOf as Json }, { type: "null" }], ...beside };
  }
  if (schema.type === "anyOf") return { ...out, anyOf: [...(out.anyOf as Json[]), { type: "null" }] };
  if (schema.type === "oneOf") {
    // Null is judged before the members, so it stands outside the list that takes exactly one of them.
    const { oneOf, discriminator, ...beside } = out;
    return { anyOf: [{ oneOf: oneOf as Json, ...(discriminator === undefined ? {} : { discriminator }) }, { type: "null" }], ...beside };
  }
  // OpenAPI 3.1 writes a nullable value as a second type, and a closed list of values names null itself.
  out.type = [schema.type, "null"];
  if (Array.isArray(out.enum)) out.enum = [...out.enum, null];
  if (out.const !== undefined) {
    out.enum = [out.const, null];
    delete out.const;
  }
  return out;
}

const DOCUMENT_KEYS = ["title", "description", "default", "deprecated", "readOnly", "writeOnly"] as const;

function typedSchema(schema: Schema, definitions: Definition[]): JsonObject {
  switch (schema.type) {
    case "any": {
      // A schema without a type accepts a value of any type.
      const out: JsonObject = schema.not === undefined ? {} : { not: jsonSchema(schema.not, definitions) };
      writeDocumentKeys(schema, out);
      return withExamples(out, [schema.example]);
    }
    case "string": {
      const { examples, example, ...rest } = schema;
      const out = withExamples({ ...rest }, [example, examples?.valid]);
      // The JavaScript form matches what the validators decide: a `.` of the spec takes every character but a line feed.
      if (schema.pattern !== undefined) out.pattern = translatePattern(schema.pattern, "js");
      return out;
    }
    case "integer":
    case "number":
    case "boolean": {
      const { example, ...rest } = schema;
      return withExamples({ ...rest }, [example]);
    }
    case "array": {
      const { items, example, ...rest } = schema;
      return withExamples({ ...rest, items: jsonSchema(items, definitions) }, [example]);
    }
    case "object": {
      const out: JsonObject = schema.allOf === undefined ? { type: "object" } : { allOf: schema.allOf.map((member) => jsonSchema(member, definitions)) };
      writeDocumentKeys(schema, out);
      withExamples(out, [schema.example]);
      // The members hold the properties of a schema written as `allOf`.
      if (schema.allOf !== undefined) return out;
      if (schema.properties.length > 0) {
        out.properties = Object.fromEntries(schema.properties.map((property) => [property.name, jsonSchema(property.schema, definitions)]));
      }
      if (schema.required.length > 0) out.required = schema.required;
      if (schema.additionalProperties === false) out.additionalProperties = false;
      else if (schema.additionalProperties !== undefined) out.additionalProperties = jsonSchema(schema.additionalProperties, definitions);
      if (schema.patternProperties !== undefined) {
        // The JavaScript form, as the `pattern` of a string has it.
        out.patternProperties = Object.fromEntries(schema.patternProperties.map((entry) => [translatePattern(entry.pattern, "js"), jsonSchema(entry.schema, definitions)]));
      }
      if (schema.minProperties !== undefined) out.minProperties = schema.minProperties;
      if (schema.maxProperties !== undefined) out.maxProperties = schema.maxProperties;
      return out;
    }
    case "anyOf":
    case "oneOf": {
      const out: JsonObject = { [schema.type]: schema.members.map((member) => jsonSchema(member, definitions)) };
      if (schema.discriminator !== undefined) {
        const { propertyName, mapping } = schema.discriminator;
        const target = (member: number): string => `#/components/schemas/${(schema.members[member] as Schema).definition}`;
        out.discriminator = { propertyName, mapping: Object.fromEntries(mapping.map(({ key, member }) => [key, target(member)])) };
      }
      writeDocumentKeys(schema, out);
      return withExamples(out, [schema.example]);
    }
  }
}

function code(raw: string): string {
  if (raw === "") return "(empty string)";
  // A table cell holds one line, and the fence outgrows the longest run of backticks inside.
  const text = raw.replaceAll("\r", "\\r").replaceAll("\n", "\\n");
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text.replaceAll("|", "\\|")}${pad}${fence}`;
}

function table(headers: string[], rows: string[][]): string[] {
  return [`| ${headers.join(" | ")} |`, `|${headers.map(() => "---").join("|")}|`, ...rows.map((row) => `| ${row.join(" | ")} |`)];
}

export function patternTable(rows: Row[]): string[] {
  return table(
    ["Row", "Row kind and target", "Input", "Result", "Response"],
    rows.map((row) => [
      `P${row.no}`,
      code(row.row),
      code(JSON.stringify(row.input)),
      row.expected === "accept" ? "Accepted" : `Rejected (${code(row.reason as string)})`,
      String(row.status),
    ]),
  );
}

interface ResponseEntry {
  descriptions: string[];
  /** The body schemas of the responses with this status, by content type. */
  schemas: Map<string, JsonObject[]>;
  headers: JsonObject;
}

/** The JSON Schema of each definition of `spec` by name. A definition of both sides is written as `input` holds it, with its `examples`. */
function definitionSchemas(spec: Spec): Array<[string, JsonObject]> {
  const definitions = spec.definitions ?? [];
  return definitions.map((definition) => [definition.name, writtenSchema(definitionSchema(definition), definitions)]);
}

/** The words that describe a response of the spec in the documents, with the id of its rule or its name as `named` writes it. */
function responseTitle(target: string, named: (name: string) => string = (name) => name): string {
  const { kind, name } = targetParts(target);
  if (kind === "accepted") return "Response for an accepted input";
  if (kind === "rejected") return "Response for a rejected input";
  return kind === "rule" ? `Response for an input that breaks the rule ${named(name)}` : `Response ${named(name)}`;
}

function responses(spec: Spec): JsonObject {
  const byStatus = new Map<number | "default", ResponseEntry>();
  for (const { target, def, status } of responsesOf(spec)) {
    const entry = byStatus.get(status) ?? { descriptions: [], schemas: new Map<string, JsonObject[]>(), headers: {} };
    entry.descriptions.push(def.description ?? responseTitle(target));
    if (def.schema) {
      const type = contentTypeOf(def);
      const schema = jsonSchema(def.schema, spec.definitions);
      const known = entry.schemas.get(type) ?? [];
      if (!known.some((other) => JSON.stringify(other) === JSON.stringify(schema))) known.push(schema);
      entry.schemas.set(type, known);
    }
    for (const header of def.headers ?? []) {
      entry.headers[header.name] = { ...(header.required ? { required: true } : {}), schema: jsonSchema(header.schema) };
    }
    byStatus.set(status, entry);
  }
  const out: JsonObject = {};
  const numbered = [...byStatus.keys()].filter((status) => status !== "default").sort((a, b) => a - b);
  for (const status of [...numbered, ...(byStatus.has("default") ? ["default" as const] : [])]) {
    const entry = byStatus.get(status) as ResponseEntry;
    const content = Object.fromEntries([...entry.schemas].map(([type, schemas]) => [type, { schema: schemas.length === 1 ? (schemas[0] as JsonObject) : { oneOf: schemas } }]));
    out[String(status)] = {
      description: entry.descriptions.join(", "),
      ...(Object.keys(entry.headers).length > 0 ? { headers: entry.headers } : {}),
      ...(entry.schemas.size > 0 ? { content } : {}),
    };
  }
  return out;
}

function operation({ spec, rows }: Endpoint): JsonObject {
  const out: JsonObject = { operationId: spec.endpoint };
  if (spec.summary !== undefined) out.summary = spec.summary;
  out.description = [...(spec.description === undefined ? [] : [spec.description, ""]), "Pattern table", "", ...patternTable(rows)].join("\n");
  if (spec.tags !== undefined) out.tags = spec.tags;
  if (spec.deprecated !== undefined) out.deprecated = spec.deprecated;
  const parameters: Json[] = [];
  for (const item of spec.items) {
    if (item.location === "body") continue;
    const examples: JsonObject = {};
    for (const row of rows) {
      const container = row.input[item.location] ?? {};
      if (Object.hasOwn(container, item.name)) {
        examples[`P${row.no}`] = { summary: row.row, value: container[item.name] as Json };
      }
    }
    const schema = jsonSchema(item.schema, spec.definitions);
    // A handler reads an array or object parameter without a style as JSON text, which OpenAPI writes as a media type.
    const asJson = item.style === undefined && spec.platform !== undefined && (item.schema.type === "array" || item.schema.type === "object");
    const parameter: JsonObject = { name: item.name, in: item.location, required: item.required };
    if (item.description !== undefined) parameter.description = item.description;
    if (item.deprecated !== undefined) parameter.deprecated = item.deprecated;
    if (item.style !== undefined) {
      parameter.style = item.style === "deepObject" ? "deepObject" : "form";
      parameter.explode = item.style !== "csv";
    }
    parameters.push(asJson ? { ...parameter, content: { "application/json": { schema, examples } } } : { ...parameter, schema, examples });
  }
  if (parameters.length > 0) out.parameters = parameters;
  if (spec.locations.includes("body")) {
    const items = spec.items.filter((item) => item.location === "body");
    // The fields of a form body that hold an object or an array are written with brackets.
    const bracketed = hasFormBody(spec) ? items.filter((item) => item.schema.type === "object" || item.schema.type === "array") : [];
    const described = (item: Item): Schema => {
      const schema = { ...item.schema };
      if (item.description !== undefined) schema.description = item.description;
      if (item.deprecated !== undefined) schema.deprecated = item.deprecated;
      return schema;
    };
    const root = rootItem(spec);
    const whole: Schema = root ? described(root) : { type: "object", properties: items.map((item) => ({ name: item.name, schema: described(item) })), required: items.filter((item) => item.required).map((item) => item.name) };
    // A row without the item `$root` is a request without a body, which has no example.
    const shown = root ? rows.filter((row) => Object.hasOwn(row.input, "body")) : rows;
    // Bytes have no JSON value that an example could show.
    const binary = items.some((item) => isBinary(partSchema(item)));
    out.requestBody = {
      required: items.some((item) => item.required),
      content: {
        [spec.requestContentType ?? JSON_TYPE]: {
          schema: jsonSchema(whole, spec.definitions),
          ...(binary ? {} : { examples: Object.fromEntries(shown.map((row) => [`P${row.no}`, { summary: row.row, value: row.input.body ?? {} }])) }),
          ...(bracketed.length === 0 ? {} : { encoding: Object.fromEntries(bracketed.map((item) => [item.name, { style: "deepObject", explode: true }])) }),
        },
      },
    };
  }
  out.responses = responses(spec);
  if (spec.security !== undefined) out.security = spec.security.map((scheme) => ({ [scheme.id]: "scopes" in scheme ? scheme.scopes : [] }));
  return out;
}

/** The security scheme object of OpenAPI for a scheme of a spec. */
function schemeObject(scheme: SecurityScheme): JsonObject {
  switch (scheme.type) {
    case "apiKey":
      return { type: scheme.type, in: scheme.in, name: scheme.name };
    case "http":
      return { type: scheme.type, scheme: scheme.scheme, ...(scheme.bearerFormat === undefined ? {} : { bearerFormat: scheme.bearerFormat }) };
    case "oauth2":
      return { type: scheme.type, flows: scheme.flows as JsonObject };
    case "openIdConnect":
      return { type: scheme.type, openIdConnectUrl: scheme.openIdConnectUrl };
  }
}

/** The objects that the endpoints of a document share, by name, each with the endpoint that wrote it first. */
type Shared = Map<string, { owner: string; object: JsonObject; text: string }>;

/** Keeps `object` under `name` for the first endpoint that writes it. Returns the endpoint that wrote another object under the name, where one did. */
function claim(shared: Shared, name: string, owner: string, object: JsonObject): string | undefined {
  const text = JSON.stringify(object);
  const first = shared.get(name);
  if (first === undefined) shared.set(name, { owner, object, text });
  return first !== undefined && first.text !== text ? first.owner : undefined;
}

export function openapiDocument(endpoints: Endpoint[]): string {
  const paths: { [path: string]: JsonObject } = {};
  const schemes: Shared = new Map();
  const schemas: Shared = new Map();
  for (const endpoint of endpoints) {
    const { spec } = endpoint;
    for (const [name, object] of definitionSchemas(spec)) {
      const other = claim(schemas, name, spec.endpoint, object);
      if (other !== undefined) {
        fail("spec_format", `${spec.endpoint} and ${other} write the definition "${name}" in different ways. An OpenAPI document can hold one schema under a name.`, "definitions");
      }
    }
    for (const scheme of spec.security ?? []) {
      const other = claim(schemes, scheme.id, spec.endpoint, schemeObject(scheme));
      if (other !== undefined) {
        fail("spec_format", `${spec.endpoint} and ${other} define the security scheme "${scheme.id}" in different ways. An OpenAPI document can hold one definition of a scheme.`, "security");
      }
    }
    const method = spec.method.toLowerCase();
    const pathItem = (paths[spec.path] ??= {});
    if (Object.hasOwn(pathItem, method)) {
      const other = (pathItem[method] as JsonObject).operationId;
      fail("spec_format", `${spec.endpoint} and ${String(other)} have the same method and path. An OpenAPI document can hold one of them.`, "path");
    }
    pathItem[method] = operation(endpoint);
  }
  const parts: JsonObject = {};
  if (schemas.size > 0) parts.schemas = Object.fromEntries([...schemas].map(([name, { object }]) => [name, object]));
  if (schemes.size > 0) parts.securitySchemes = Object.fromEntries([...schemes].map(([id, { object }]) => [id, object]));
  const components = Object.keys(parts).length === 0 ? {} : { components: parts };
  const urls = [...new Set(endpoints.flatMap(({ spec }) => spec.servers ?? []))];
  const servers = urls.length === 0 ? {} : { servers: urls.map((url) => ({ url })) };
  // A path item holds the method QUERY from OpenAPI 3.2 on.
  const openapi = endpoints.some(({ spec }) => spec.method === "QUERY") ? "3.2.0" : "3.1.0";
  return stringify({ openapi, info: { title: "API specification", version: "1.0.0" }, ...servers, paths, ...components }, { lineWidth: 0, aliasDuplicateObjects: false });
}

function constraints(schema: Schema): string {
  const parts: string[] = [];
  switch (schema.type) {
    case "integer":
    case "number":
      if (schema.minimum !== undefined) parts.push(`at least ${schema.minimum}`);
      if (schema.exclusiveMinimum !== undefined) parts.push(`greater than ${schema.exclusiveMinimum}`);
      if (schema.maximum !== undefined) parts.push(`at most ${schema.maximum}`);
      if (schema.exclusiveMaximum !== undefined) parts.push(`less than ${schema.exclusiveMaximum}`);
      if (schema.multipleOf !== undefined) parts.push(`a multiple of ${schema.multipleOf}`);
      if (schema.enum !== undefined) parts.push(`one of ${schema.enum.map((member) => code(JSON.stringify(member))).join(", ")}`);
      if (schema.const !== undefined) parts.push(`always ${code(JSON.stringify(schema.const))}`);
      break;
    case "boolean":
      if (schema.const !== undefined) parts.push(`always ${code(JSON.stringify(schema.const))}`);
      break;
    case "string":
      if (schema.minLength !== undefined) parts.push(`length at least ${schema.minLength}`);
      if (schema.maxLength !== undefined) parts.push(`length at most ${schema.maxLength}`);
      if (schema.enum !== undefined) parts.push(`one of ${schema.enum.map((member) => code(JSON.stringify(member))).join(", ")}`);
      if (schema.pattern !== undefined) parts.push(`pattern ${code(schema.pattern)}`);
      if (schema.format !== undefined) parts.push(`format ${code(schema.format)}`);
      if (schema.const !== undefined) parts.push(`always ${code(JSON.stringify(schema.const))}`);
      break;
    case "array":
      if (schema.minItems !== undefined) parts.push(`at least ${schema.minItems} items`);
      if (schema.maxItems !== undefined) parts.push(`at most ${schema.maxItems} items`);
      if (schema.uniqueItems) parts.push("distinct items");
      break;
    case "object":
      if (schema.minProperties !== undefined) parts.push(`at least ${schema.minProperties} properties`);
      if (schema.maxProperties !== undefined) parts.push(`at most ${schema.maxProperties} properties`);
      for (const entry of schema.patternProperties ?? []) parts.push(`properties named like ${code(entry.pattern)} of type ${entry.schema.type}`);
      if (schema.additionalProperties === false) parts.push("no other properties");
      else if (schema.additionalProperties !== undefined) parts.push(`other properties of type ${schema.additionalProperties.type}`);
      break;
    case "any":
      if (schema.not !== undefined) parts.push(`no value of ${code(JSON.stringify(jsonSchema(schema.not)))}`);
      break;
    default:
      break;
  }
  if (schema.formatHint !== undefined) parts.push(`format ${code(schema.formatHint)} (not validated)`);
  if (schema.nullable) parts.push("nullable");
  if (schema.default !== undefined) parts.push(`default ${code(JSON.stringify(schema.default))}`);
  if (schema.example !== undefined) parts.push(`example ${code(JSON.stringify(schema.example))}`);
  if (schema.readOnly) parts.push("read-only");
  if (schema.writeOnly) parts.push("write-only");
  return parts.join(", ");
}

/** A cell of prose: one line, with the pipes escaped. */
function prose(text: string): string {
  return text.replaceAll("\r", " ").replaceAll("\n", " ").replaceAll("|", "\\|");
}

/** The rows of the item table. The last cell of a row is the description, which is empty for a node without one. */
function itemRows(spec: Spec): string[][] {
  const rows: string[][] = [];
  for (const item of spec.items) {
    const walk = (node: ItemNode): void => {
      const required = node.required === null ? "" : node.required ? "required" : "optional";
      const own = node.path.length === 0 ? item : undefined;
      const style = own?.style === undefined ? "" : `style ${code(own.style)}`;
      const values = [constraints(node.schema), style, node.schema.deprecated || own?.deprecated ? "deprecated" : ""].filter((part) => part !== "").join(", ");
      const title = node.schema.title === undefined ? "" : code(node.schema.title);
      rows.push([code(node.name), item.location, required, node.schema.type, values, title, prose(own?.description ?? node.schema.description ?? "")]);
      node.children.forEach(walk);
    };
    walk(itemNode(item));
  }
  return rows;
}

function ruleRows(spec: Spec): string[][] {
  return spec.rules.map((rule) => [
    code(rule.id),
    rule.when.map((entry) => `${code(entry.item)} is ${entry.present === undefined ? code(JSON.stringify(entry.value)) : entry.present ? "present" : "absent"}`).join(", "),
    rule.require.map((name) => code(name)).join(", "),
    rule.forbid.map((name) => code(name)).join(", "),
    String(rule.response?.status ?? spec.output.rejected.status),
  ]);
}

/** The section of one response: its status, its content type where the spec writes one, its headers and the schema of its body. */
function outputSection(title: string, def: ResponseDef, status: number | "default", definitions: Definition[] = []): string[] {
  const lines = [`${title} (status code ${status === "default" ? "given by the handler callback" : status})`, ""];
  if (def.description !== undefined) lines.push(def.description, "");
  if (def.contentType !== undefined) lines.push(`Content type: ${code(def.contentType)}`, "");
  if (def.headers) {
    const rows = def.headers.map((header) => [code(header.name), header.required ? "required" : "optional", header.schema.type, constraints(header.schema)]);
    lines.push(...table(["Header", "Required", "Type", "Values"], rows), "");
  }
  if (def.schema) lines.push("```json", JSON.stringify(jsonSchema(def.schema, definitions), null, 2), "```", "");
  else lines.push("No body.", "");
  return lines;
}

/** The table row of a security scheme: its id, its type, what the type needs and the scopes the endpoint requires. */
function securityRow(scheme: SecurityScheme): string[] {
  const scopes = "scopes" in scheme ? scheme.scopes.map((scope) => code(scope)).join(", ") : "";
  switch (scheme.type) {
    case "apiKey":
      return [code(scheme.id), scheme.type, `${code(scheme.name)} in ${scheme.in}`, scopes];
    case "http":
      return [code(scheme.id), scheme.type, scheme.bearerFormat === undefined ? scheme.scheme : `${scheme.scheme}, ${code(scheme.bearerFormat)}`, scopes];
    case "oauth2":
      return [code(scheme.id), scheme.type, Object.keys(scheme.flows).join(", "), scopes];
    case "openIdConnect":
      return [code(scheme.id), scheme.type, code(scheme.openIdConnectUrl), scopes];
  }
}

export function markdownDocument(endpoints: Endpoint[]): string {
  const lines: string[] = ["# API specification", ""];
  for (const { spec, rows } of endpoints) {
    lines.push(`## ${spec.endpoint}`, "", code(`${spec.method} ${spec.path}`), "");
    if (spec.summary !== undefined) lines.push(spec.summary, "");
    if (spec.description !== undefined) lines.push(spec.description, "");
    if (spec.tags !== undefined) lines.push(`Tags: ${spec.tags.map((tag) => code(tag)).join(", ")}`, "");
    if (spec.deprecated === true) lines.push("Deprecated.", "");
    if (spec.servers !== undefined) lines.push(`Servers: ${spec.servers.map((url) => code(url)).join(", ")}`, "");
    if (spec.requestContentType !== undefined) lines.push(`Request body: ${code(spec.requestContentType)}`, "");
    if (spec.security !== undefined) {
      lines.push("### Security", "", "Any one of these schemes grants access.", "");
      lines.push(...table(["Scheme", "Type", "Details", "Scopes"], spec.security.map(securityRow)), "");
    }
    lines.push("### Items", "");
    const items = itemRows(spec);
    // The Description column is present for a spec that describes an item, a property or an element.
    const described = items.some((row) => row.at(-1) !== "");
    const headers = ["Item", "Location", "Required", "Type", "Values", "Title", "Description"];
    lines.push(...table(described ? headers : headers.slice(0, -1), described ? items : items.map((row) => row.slice(0, -1))), "");
    lines.push("### Rules", "");
    lines.push(...table(["id", "When", "Required items", "Forbidden items", "Status code on violation"], ruleRows(spec)), "");
    lines.push("### Output", "");
    for (const { target, def, status } of responsesOf(spec)) lines.push(...outputSection(responseTitle(target, code), def, status, spec.definitions));
    if (spec.definitions !== undefined) {
      lines.push("### Definitions", "");
      for (const [name, schema] of definitionSchemas(spec)) lines.push(code(name), "", "```json", JSON.stringify(schema, null, 2), "```", "");
    }
    lines.push("### Pattern table", "");
    lines.push(...patternTable(rows), "");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

export function documentFiles(endpoints: Endpoint[]): GeneratedFile[] {
  return [
    { path: "openapi.yaml", content: openapiDocument(endpoints) },
    { path: "api-spec.md", content: markdownDocument(endpoints) },
  ];
}
