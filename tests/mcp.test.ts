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
    { name: "the two platforms as the values of platform on generate_stubs", tool: "generate_stubs", expected: ["aws-lambda", "azure-functions"] },
    { name: "the two platforms as the values of platform on generate_tests", tool: "generate_tests", expected: ["aws-lambda", "azure-functions"] },
    { name: "the two platforms as the values of platform on verify", tool: "verify", expected: ["aws-lambda", "azure-functions"] },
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
    { name: "the language of the spec for generate_stubs", keys: "language: python\n", args: { out: "mcp-lang" }, head: ["mcp-lang/users_create_validator.py"], last: undefined },
    {
      name: "the request case file last for generate_tests with a platform argument",
      keys: "",
      args: { lang: "typescript", platform: "aws-lambda", out: "mcp-tests" },
      head: ["mcp-tests/users.create.validator.test.ts", "mcp-tests/users.create.patterns.json"],
      last: "mcp-tests/users.create.requests.json",
    },
    {
      name: "the request case file last for generate_tests with the platform of the spec",
      keys: "language: typescript\nplatform: azure-functions\n",
      args: { out: "mcp-spec-tests" },
      head: ["mcp-spec-tests/users.create.validator.test.ts", "mcp-spec-tests/users.create.patterns.json"],
      last: "mcp-spec-tests/users.create.requests.json",
    },
  ])("returns $name", async ({ keys, args, head, last }) => {
    const specDir = `mcp-keys-${args.out}`;
    await client.callTool({ name: "register_endpoint", arguments: { spec: `${fixtureText("users.create")}${keys}`, spec_dir: specDir } });
    const tool = last === undefined ? "generate_stubs" : "generate_tests";

    const files = (await client.callTool({ name: tool, arguments: { endpoint: "users.create", spec_dir: specDir, ...args } })).structuredContent?.files as string[];

    expect(files.slice(0, head.length)).toEqual(head);
    expect(last === undefined || files.at(-1) === last).toBe(true);
  });

  it.each([
    { name: "the request case file among the differences of verify with a platform argument", expected: ["mcp-verify/users.create.requests.json"] },
  ])("returns $name", async ({ expected }) => {
    const common = { endpoint: "users.create", lang: "typescript", platform: "aws-lambda", out: "mcp-verify", spec_dir: "mcp-verify-specs" };
    await client.callTool({ name: "register_endpoint", arguments: { spec: fixtureText("users.create"), spec_dir: "mcp-verify-specs" } });

    const result = await client.callTool({ name: "verify", arguments: common });

    expect((result.structuredContent as { differences: string[] }).differences).toEqual(expect.arrayContaining(expected));
  });

  it.each([
    { name: "the total with an empty page for list_endpoints", tool: "list_endpoints", args: { spec_dir: "cli-specs", offset: 5 }, expected: { total: 1, endpoints: [] } },
  ])("returns $name", async ({ tool, args, expected }) => {
    expect((await client.callTool({ name: tool, arguments: args })).structuredContent).toEqual(expected);
  });

  it.each([
    { name: "not_found as a tool error", tool: "get_endpoint", args: { endpoint: "users.delete" }, expected: { isError: true, errors: [expect.objectContaining({ code: "not_found" })] } },
    { name: "argument as a tool error for an unknown language", tool: "generate_stubs", args: { endpoint: "users.create", lang: "ruby", out: "x" }, expected: { isError: true, errors: [expect.objectContaining({ code: "argument" })] } },
  ])("returns $name", async ({ tool, args, expected }) => {
    const result = await client.callTool({ name: tool, arguments: args });

    expect({ isError: result.isError, errors: JSON.parse((result.content as Array<{ text: string }>)[0]?.text ?? "{}").errors }).toEqual(expected);
  });

  it.each([
    { name: "argument as a tool error for an unknown platform", args: { endpoint: "users.create", lang: "typescript", platform: "gcp", out: "x" } },
    { name: "argument as a tool error for a spec without a language and no lang", args: { endpoint: "users.create", out: "x", spec_dir: "mcp-no-language-specs" } },
  ])("returns $name", async ({ args }) => {
    await client.callTool({ name: "register_endpoint", arguments: { spec: fixtureText("users.create"), spec_dir: "mcp-no-language-specs" } });

    const result = await client.callTool({ name: "generate_stubs", arguments: args });

    expect({ isError: result.isError, errors: JSON.parse((result.content as Array<{ text: string }>)[0]?.text ?? "{}").errors }).toEqual({ isError: true, errors: [expect.objectContaining({ code: "argument" })] });
  });
});
