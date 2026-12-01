import { stringify } from "yaml";
import { fail } from "../core/errors.js";
import { type ItemNode, itemNode, type Row } from "../core/matrix.js";
import { translatePattern } from "../core/regex.js";
import type { Json, OutputDef, Schema, Spec } from "../core/schema.js";
import type { GeneratedFile } from "./code.js";

export interface Endpoint {
  spec: Spec;
  rows: Row[];
}

type JsonObject = { [key: string]: Json };

export function jsonSchema(schema: Schema): JsonObject {
  switch (schema.type) {
    case "string": {
      const { examples, ...rest } = schema;
      const out: JsonObject = examples ? { ...rest, examples: [examples.valid] } : { ...rest };
      // The JavaScript form matches what the validators decide: a `.` of the spec takes every character but a line feed.
      if (schema.pattern !== undefined) out.pattern = translatePattern(schema.pattern, "js");
      return out;
    }
    case "integer":
    case "number":
    case "boolean":
      return { ...schema };
    case "array": {
      const { items, ...rest } = schema;
      return { ...rest, items: jsonSchema(items) };
    }
    case "object": {
      const out: JsonObject = { type: "object" };
      if (schema.properties.length > 0) {
        out.properties = Object.fromEntries(schema.properties.map((property) => [property.name, jsonSchema(property.schema)]));
      }
      if (schema.required.length > 0) out.required = schema.required;
      return out;
    }
  }
}

function code(raw: string): string {
  if (raw === "") return "（空の文字列）";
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
    ["行", "行の種類と対象", "入力", "結果", "レスポンス"],
    rows.map((row) => [
      `P${row.no}`,
      code(row.row),
      code(JSON.stringify(row.input)),
      row.expected === "accept" ? "受理" : `拒否（${code(row.reason as string)}）`,
      String(row.status),
    ]),
  );
}

interface ResponseEntry {
  descriptions: string[];
  schemas: JsonObject[];
}

function responses(spec: Spec): JsonObject {
  const byStatus = new Map<number, ResponseEntry>();
  const add = (def: OutputDef, description: string): void => {
    const entry = byStatus.get(def.status) ?? { descriptions: [], schemas: [] };
    entry.descriptions.push(description);
    const schema = jsonSchema(def.schema);
    if (!entry.schemas.some((known) => JSON.stringify(known) === JSON.stringify(schema))) entry.schemas.push(schema);
    byStatus.set(def.status, entry);
  };
  add(spec.output.accepted, "受理した場合のレスポンス");
  add(spec.output.rejected, "拒否した場合のレスポンス");
  for (const rule of spec.rules) {
    if (rule.response) add(rule.response, `条件 ${rule.id} に違反した場合のレスポンス`);
  }
  const out: JsonObject = {};
  for (const status of [...byStatus.keys()].sort((a, b) => a - b)) {
    const entry = byStatus.get(status) as ResponseEntry;
    out[String(status)] = {
      description: entry.descriptions.join("、"),
      content: {
        "application/json": { schema: entry.schemas.length === 1 ? (entry.schemas[0] as JsonObject) : { oneOf: entry.schemas } },
      },
    };
  }
  return out;
}

function operation({ spec, rows }: Endpoint): JsonObject {
  const out: JsonObject = {
    operationId: spec.endpoint,
    description: ["パターン表", "", ...patternTable(rows)].join("\n"),
  };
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
    parameters.push({ name: item.name, in: item.location, required: item.required, schema: jsonSchema(item.schema), examples });
  }
  if (parameters.length > 0) out.parameters = parameters;
  if (spec.locations.includes("body")) {
    const items = spec.items.filter((item) => item.location === "body");
    out.requestBody = {
      required: items.some((item) => item.required),
      content: {
        "application/json": {
          schema: jsonSchema({
            type: "object",
            properties: items.map((item) => ({ name: item.name, schema: item.schema })),
            required: items.filter((item) => item.required).map((item) => item.name),
          }),
          examples: Object.fromEntries(rows.map((row) => [`P${row.no}`, { summary: row.row, value: row.input.body ?? {} }])),
        },
      },
    };
  }
  out.responses = responses(spec);
  return out;
}

export function openapiDocument(endpoints: Endpoint[]): string {
  const paths: { [path: string]: JsonObject } = {};
  for (const endpoint of endpoints) {
    const { spec } = endpoint;
    const method = spec.method.toLowerCase();
    const pathItem = (paths[spec.path] ??= {});
    if (Object.hasOwn(pathItem, method)) {
      const other = (pathItem[method] as JsonObject).operationId;
      fail("spec_format", `${spec.endpoint} と ${String(other)} の method と path が同じです。OpenAPI の文書には、どちらか一方を出力できます。`, "path");
    }
    pathItem[method] = operation(endpoint);
  }
  return stringify({ openapi: "3.1.0", info: { title: "API 仕様書", version: "1.0.0" }, paths }, { lineWidth: 0 });
}

function constraints(schema: Schema): string {
  const parts: string[] = [];
  switch (schema.type) {
    case "integer":
    case "number":
      if (schema.minimum !== undefined) parts.push(`${schema.minimum} 以上`);
      if (schema.exclusiveMinimum !== undefined) parts.push(`${schema.exclusiveMinimum} より大きい`);
      if (schema.maximum !== undefined) parts.push(`${schema.maximum} 以下`);
      if (schema.exclusiveMaximum !== undefined) parts.push(`${schema.exclusiveMaximum} 未満`);
      if (schema.multipleOf !== undefined) parts.push(`${schema.multipleOf} の倍数`);
      break;
    case "string":
      if (schema.minLength !== undefined) parts.push(`長さ ${schema.minLength} 以上`);
      if (schema.maxLength !== undefined) parts.push(`長さ ${schema.maxLength} 以下`);
      if (schema.enum !== undefined) parts.push(`${schema.enum.map((member) => code(JSON.stringify(member))).join("、")} のいずれか`);
      if (schema.pattern !== undefined) parts.push(`pattern ${code(schema.pattern)}`);
      if (schema.format !== undefined) parts.push(`format ${code(schema.format)}`);
      break;
    case "array":
      if (schema.minItems !== undefined) parts.push(`要素数 ${schema.minItems} 以上`);
      if (schema.maxItems !== undefined) parts.push(`要素数 ${schema.maxItems} 以下`);
      break;
    default:
      break;
  }
  return parts.join("、");
}

function itemRows(spec: Spec): string[][] {
  const rows: string[][] = [];
  for (const item of spec.items) {
    const walk = (node: ItemNode): void => {
      const required = node.required === null ? "" : node.required ? "必須" : "任意";
      rows.push([code(node.name), item.location, required, node.schema.type, constraints(node.schema)]);
      node.children.forEach(walk);
    };
    walk(itemNode(item));
  }
  return rows;
}

function ruleRows(spec: Spec): string[][] {
  return spec.rules.map((rule) => [
    code(rule.id),
    rule.when.map(({ item, value }) => `${code(item)} が ${code(JSON.stringify(value))}`).join("、"),
    rule.require.map((name) => code(name)).join("、"),
    rule.forbid.map((name) => code(name)).join("、"),
    String(rule.response?.status ?? spec.output.rejected.status),
  ]);
}

function outputSection(title: string, def: OutputDef): string[] {
  return [`${title}（ステータスコード ${def.status}）`, "", "```json", JSON.stringify(jsonSchema(def.schema), null, 2), "```", ""];
}

export function markdownDocument(endpoints: Endpoint[]): string {
  const lines: string[] = ["# API 仕様書", ""];
  for (const { spec, rows } of endpoints) {
    lines.push(`## ${spec.endpoint}`, "", code(`${spec.method} ${spec.path}`), "");
    lines.push("### 項目", "");
    lines.push(...table(["項目", "場所", "必須と任意", "データ型", "取りうる値"], itemRows(spec)), "");
    lines.push("### 条件", "");
    lines.push(...table(["id", "成立する場合", "必須になる項目", "指定できない項目", "違反した場合のステータスコード"], ruleRows(spec)), "");
    lines.push("### Output", "");
    lines.push(...outputSection("受理した場合のレスポンス", spec.output.accepted));
    lines.push(...outputSection("拒否した場合のレスポンス", spec.output.rejected));
    for (const rule of spec.rules) {
      if (rule.response) lines.push(...outputSection(`条件 ${code(rule.id)} に違反した場合のレスポンス`, rule.response));
    }
    lines.push("### パターン表", "");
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
