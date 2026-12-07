import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, describe, expect, it } from "vitest";
import { fixtureText } from "./helpers.js";

const CLI = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

const dir = mkdtempSync(join("build", "tmp", "mcp-"));
const client = new Client({ name: "apitool-tests", version: "0.0.0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, "mcp"], cwd: dir }));

afterAll(async () => {
  await client.close();
});

function cli(argv: string[]): void {
  spawnSync(process.execPath, [CLI, ...argv], { cwd: dir, encoding: "utf8" });
}

const FILES = ["users.create.validator.ts", "users.create.validator.test.ts", "users.create.patterns.json"];

async function generatedThroughMcp(out: string): Promise<{ verify: unknown; files: string[] }> {
  const common = { endpoint: "users.create", lang: "typescript", out, spec_dir: "mcp-specs" };
  await client.callTool({ name: "register_endpoint", arguments: { spec: fixtureText("users.create"), spec_dir: "mcp-specs" } });
  await client.callTool({ name: "generate_stubs", arguments: common });
  await client.callTool({ name: "generate_tests", arguments: common });
  const verify = await client.callTool({ name: "verify", arguments: common });
  return { verify: verify.structuredContent, files: FILES.map((name) => readFileSync(join(dir, out, name), "utf8")) };
}

function generatedThroughCli(out: string): string[] {
  const common = ["--endpoint", "users.create", "--lang", "typescript", "--out", out, "--spec-dir", "cli-specs"];
  mkdirSync(join(dir, "cli-specs"), { recursive: true });
  cli(["register-endpoint", "--file", fileURLToPath(new URL("./fixtures/specs/users.create.yaml", import.meta.url)), "--spec-dir", "cli-specs"]);
  cli(["generate-stubs", ...common]);
  cli(["generate-tests", ...common]);
  return FILES.map((name) => readFileSync(join(dir, out, name), "utf8"));
}

describe("listTools", () => {
  it.each([
    { name: "register_endpoint as a writing tool", tool: "register_endpoint", expected: false },
    { name: "list_endpoints as a reading tool", tool: "list_endpoints", expected: true },
    { name: "get_endpoint as a reading tool", tool: "get_endpoint", expected: true },
    { name: "export_openapi as a writing tool", tool: "export_openapi", expected: false },
    { name: "generate_matrix as a reading tool", tool: "generate_matrix", expected: true },
    { name: "generate_stubs as a writing tool", tool: "generate_stubs", expected: false },
    { name: "generate_tests as a writing tool", tool: "generate_tests", expected: false },
    { name: "verify as a reading tool", tool: "verify", expected: true },
  ])("returns $name", async ({ tool, expected }) => {
    const { tools } = await client.listTools();

    expect(tools.find((candidate) => candidate.name === tool)?.annotations?.readOnlyHint).toBe(expected);
  });

  it.each([
    {
      name: "the eight tools, each with an output schema",
      expected: ["register_endpoint", "list_endpoints", "get_endpoint", "export_openapi", "generate_matrix", "generate_stubs", "generate_tests", "verify"],
    },
  ])("returns $name", async ({ expected }) => {
    const { tools } = await client.listTools();

    expect(tools.filter((tool) => tool.outputSchema?.type === "object").map((tool) => tool.name)).toEqual(expected);
  });

  it.each([
    { name: "the three languages as the values of lang", tool: "generate_stubs", expected: ["typescript", "python", "java"] },
  ])("returns $name", async ({ tool, expected }) => {
    const { tools } = await client.listTools();

    expect((tools.find((candidate) => candidate.name === tool)?.inputSchema.properties?.lang as { enum: string[] }).enum).toEqual(expected);
  });

  it.each([
    { name: "the three platforms as the values of platform on generate_stubs", tool: "generate_stubs", expected: ["aws-lambda", "azure-functions", "google-cloud-functions"] },
    { name: "the three platforms as the values of platform on generate_tests", tool: "generate_tests", expected: ["aws-lambda", "azure-functions", "google-cloud-functions"] },
    { name: "the three platforms as the values of platform on verify", tool: "verify", expected: ["aws-lambda", "azure-functions", "google-cloud-functions"] },
  ])("returns $name", async ({ tool, expected }) => {
    const { tools } = await client.listTools();

    expect((tools.find((candidate) => candidate.name === tool)?.inputSchema.properties?.platform as { enum: string[] }).enum).toEqual(expected);
  });

  it.each([
    { name: "only the endpoint and the output directory as required for generate_stubs", tool: "generate_stubs", expected: ["endpoint", "out"] },
    { name: "only the endpoint and the output directory as required for generate_tests", tool: "generate_tests", expected: ["endpoint", "out"] },
    { name: "only the endpoint and the output directory as required for verify", tool: "verify", expected: ["endpoint", "out"] },
  ])("returns $name", async ({ tool, expected }) => {
    const { tools } = await client.listTools();

    expect(tools.find((candidate) => candidate.name === tool)?.inputSchema.required).toEqual(expected);
  });
});

describe("callTool", () => {
  it.each([
    { name: "the files the CLI writes and a matching verify", out: "mcp-out", expected: { verify: { match: true, differences: [] }, files: generatedThroughCli("cli-out") } },
  ])("returns $name", async ({ out, expected }) => {
    expect(await generatedThroughMcp(out)).toEqual(expected);
  });

  it.each([
    { name: "not_found as a tool error", tool: "get_endpoint", args: { endpoint: "users.delete" }, expected: { isError: true, errors: [expect.objectContaining({ code: "not_found" })] } },
  ])("returns $name", async ({ tool, args, expected }) => {
    const result = await client.callTool({ name: tool, arguments: args });

    expect({ isError: result.isError, errors: JSON.parse((result.content as Array<{ text: string }>)[0]?.text ?? "{}").errors }).toEqual(expected);
  });
});
