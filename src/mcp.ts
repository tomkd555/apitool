import { toText } from "./core/json.js";
import { createRequire } from "node:module";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { ApitoolError, type ErrorItem } from "./core/errors.js";
import { ARG_HELP, type ArgName, LANGS, OPERATIONS, type OperationName, runOperation } from "./core/operations.js";
import { PLATFORMS } from "./core/schema.js";

type JsonSchema = Record<string, unknown>;

const ARG_SCHEMAS: Record<ArgName, JsonSchema> = {
  spec_dir: { type: "string", description: ARG_HELP.spec_dir },
  spec: { type: "string", description: ARG_HELP.spec },
  endpoint: { type: "string", description: ARG_HELP.endpoint },
  lang: { type: "string", enum: [...LANGS], description: ARG_HELP.lang },
  platform: { type: "string", enum: [...PLATFORMS], description: ARG_HELP.platform },
  out: { type: "string", description: ARG_HELP.out },
  offset: { type: "integer", minimum: 0, description: ARG_HELP.offset },
  limit: { type: "integer", minimum: 0, description: ARG_HELP.limit },
};

const OPTIONAL_ARGS: ArgName[] = ["spec_dir", "lang", "platform", "offset", "limit"];

const strings: JsonSchema = { type: "array", items: { type: "string" } };

const rowSchema: JsonSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    row: { type: "string" },
    input: { type: "object" },
    expected: { type: "string", enum: ["accept", "reject"] },
    reason: { type: "string" },
    response: { type: "object", properties: { status: { type: "integer" } }, required: ["status"] },
  },
  required: ["id", "row", "input", "expected", "response"],
};

const checkSchema: JsonSchema = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    missing: {
      type: "array",
      items: {
        type: "object",
        properties: {
          type: { type: "string", enum: ["row", "accept", "combination"] },
          row: { type: "string" },
          id: { type: "string" },
          reasons: strings,
          combination: {
            type: "array",
            items: {
              type: "object",
              properties: { item: { type: "string" }, specified: { type: "boolean" }, value: {} },
              required: ["item", "specified"],
            },
          },
        },
        required: ["type"],
      },
    },
  },
  required: ["ok", "missing"],
};

function result(properties: Record<string, JsonSchema>): JsonSchema {
  return { type: "object", properties, required: Object.keys(properties) };
}

const filesResult = result({ files: strings });

const OUTPUT_SCHEMAS: Record<OperationName, JsonSchema> = {
  register_endpoint: result({ endpoint: { type: "string" }, path: { type: "string" } }),
  list_endpoints: result({ total: { type: "integer" }, endpoints: strings }),
  get_endpoint: result({ spec: { type: "string" } }),
  export_openapi: filesResult,
  generate_matrix: result({
    total_rows: { type: "integer" },
    total_patterns: { type: "integer" },
    rows: { type: "array", items: rowSchema },
    check: checkSchema,
  }),
  // `kept` is present when a starter file existed and stayed as it was.
  generate_stubs: { type: "object", properties: { files: strings, kept: strings }, required: ["files"] },
  generate_tests: filesResult,
  verify: result({ match: { type: "boolean" }, differences: strings }),
};

function tools(): unknown[] {
  return (Object.keys(OPERATIONS) as OperationName[]).map((name) => {
    const info = OPERATIONS[name];
    const args: ArgName[] = [...info.args, "spec_dir"];
    return {
      name,
      description: info.summary,
      inputSchema: {
        type: "object",
        properties: Object.fromEntries(args.map((arg) => [arg, ARG_SCHEMAS[arg]])),
        required: args.filter((arg) => !OPTIONAL_ARGS.includes(arg)),
      },
      outputSchema: OUTPUT_SCHEMAS[name],
      annotations: { readOnlyHint: !info.writes, idempotentHint: true, openWorldHint: false },
    };
  });
}

function errorResult(errors: ErrorItem[]): { content: Array<{ type: "text"; text: string }>; isError: true } {
  return { content: [{ type: "text", text: toText({ errors }, 2) }], isError: true };
}

export function createServer(): Server {
  const version = (createRequire(import.meta.url)("../package.json") as { version: string }).version;
  const server = new Server({ name: "apitool", version }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: tools() }) as never);
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    if (!Object.hasOwn(OPERATIONS, name)) {
      return errorResult([{ code: "argument", message: `There is no tool named "${name}".` }]);
    }
    try {
      const output = await runOperation(name as OperationName, request.params.arguments ?? {});
      return { content: [{ type: "text", text: toText(output, 2) }], structuredContent: output };
    } catch (e) {
      if (e instanceof ApitoolError) return errorResult(e.errors);
      return errorResult([{ code: "argument", message: e instanceof Error ? e.message : String(e) }]);
    }
  });
  return server;
}

export async function startServer(): Promise<void> {
  await createServer().connect(new StdioServerTransport());
}
