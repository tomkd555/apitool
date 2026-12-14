import { isBinary, type Item, partSchema, type Schema, styleElement } from "../core/schema.js";
import { member, quote } from "./typescript.js";

/** The parts of the shape of a value of `schema` beside `json`: the shapes of the places under it that are read as JSON or hold such a place. */
export function shapeParts(schema: Schema): string[] {
  const parts: string[] = [];
  if (schema.type === "array") {
    const items = shapeOf(schema.items);
    if (items !== undefined) parts.push(`items: ${items}`);
  }
  if (schema.type === "object") {
    const other = typeof schema.additionalProperties === "object" ? shapeOf(schema.additionalProperties) : undefined;
    const properties = propertyShapes(schema.properties, other !== undefined);
    if (properties !== undefined) parts.push(properties);
    if (other !== undefined) parts.push(`other: ${other}`);
  }
  return parts;
}

/**
 * The entry `properties` of a shape for the named schemas whose texts are read as JSON, or `undefined` when there is
 * none. With `all`, a string has an entry too: the other properties of its object are read as JSON.
 */
export function propertyShapes(properties: Array<{ name: string; schema: Schema }>, all = false): string | undefined {
  const shapes = properties.flatMap((property) => {
    const shape = shapeOf(property.schema) ?? (all ? "AS_TEXT" : undefined);
    return shape === undefined ? [] : [`[${quote(property.name)}, ${shape}]`];
  });
  return shapes.length === 0 ? undefined : `properties: new Map([${shapes.join(", ")}])`;
}

/** The shape by which the texts of a value of `schema` are read, or `undefined` for a string, whose text is read as received. */
function shapeOf(schema: Schema): string | undefined {
  if (schema.type === "string") return undefined;
  if (schema.definition !== undefined) return `${schema.definition}Shape`;
  const parts = shapeParts(schema);
  return parts.length === 0 ? "AS_JSON" : `{ json: true, ${parts.join(", ")} }`;
}

/** How the part of a multipart body of `item` is read: bytes become Base64 text, a string stays as received and any other value is read as JSON. */
export const partKind = (item: Item): "bytes" | "text" | "json" => {
  const schema = partSchema(item);
  return isBinary(schema) ? "bytes" : schema.type === "string" ? "text" : "json";
};

/** The tables and functions that build the fields of a multipart body from its parts, with the function `parseBody` that reads the bytes of a body. */
export function multipartLines(items: Item[]): string[] {
  const arrays = items.filter((item) => item.schema.type === "array");
  // A text item has no kind of its own: the reading of the part falls to the text where no kind holds the name.
  const named = (kind: "bytes" | "text" | "json"): Item[] => items.filter((item) => partKind(item) === kind);
  const [bytes, texts, jsons] = [named("bytes"), named("text"), named("json")];
  const kinds = [...(bytes.length > 0 ? ["bytes"] : []), ...(jsons.length > 0 ? ["json"] : [])];
  const lines: string[] = [];
  if (kinds.length > 0) {
    const entries = [...bytes.map((item) => [item.name, "bytes"]), ...jsons.map((item) => [item.name, "json"])].map(([name, kind]) => `[${quote(name)}, ${quote(kind)}]`);
    lines.push(
      "/** The body items whose part is read as bytes, which become Base64 text, or as JSON. */",
      `const KINDS = new Map<string, ${kinds.map((kind) => quote(kind)).join(" | ")}>([${entries.join(", ")}]);`,
      "",
    );
  }
  if (texts.length > 0) {
    lines.push("/** The body items whose part is read as text that stays as received. */", `const TEXTS = new Set([${texts.map((item) => quote(item.name)).join(", ")}]);`, "");
  }
  if (arrays.length > 0) {
    lines.push("/** The body items that collect one element from each of their parts. */", `const ARRAYS = new Set([${arrays.map((item) => quote(item.name)).join(", ")}]);`, "");
  }
  lines.push(
    "/** The fields that `parts` hold, or `undefined` where a part holds no UTF-8 text for its item or a second part names an item that is no array. */",
    "function fieldsOf(parts: Array<{ name: string; content: string }>): { [field: string]: unknown } | undefined {",
    "  const fields = new Map<string, unknown>();",
    "  for (const { name, content } of parts) {",
  );
  if (kinds.length > 0) lines.push("    const kind = KINDS.get(name);");
  lines.push(`    if (${[...(kinds.length > 0 ? ["kind === undefined"] : []), ...(texts.length > 0 ? ["!TEXTS.has(name)"] : [])].join(" && ")}) {`, "      continue;", "    }");
  const text = jsons.length > 0 ? (texts.length > 0 ? 'kind === "json" ? read(text) : text' : "read(text)") : "text";
  const decode = ["const text = utf8(content);", "if (text === undefined) {", "  return undefined;", "}"];
  if (bytes.length === 0) {
    lines.push(...decode.map((line) => `    ${line}`), `    const value = ${text};`);
  } else if (texts.length === 0 && jsons.length === 0) {
    lines.push('    const value = Buffer.from(content, "latin1").toString("base64");');
  } else {
    lines.push(
      "    let value: unknown;",
      '    if (kind === "bytes") {',
      '      value = Buffer.from(content, "latin1").toString("base64");',
      "    } else {",
      ...decode.map((line) => `      ${line}`),
      `      value = ${text};`,
      "    }",
    );
  }
  const append = "fields.set(name, [...((fields.get(name) as unknown[] | undefined) ?? []), value]);";
  if (arrays.length === items.length) {
    lines.push(`    ${append}`);
  } else {
    const plain = ["if (fields.has(name)) {", "  return undefined;", "}", "fields.set(name, value);"];
    if (arrays.length === 0) {
      lines.push(...plain.map((line) => `    ${line}`));
    } else {
      lines.push("    if (ARRAYS.has(name)) {", `      ${append}`, "    } else if (fields.has(name)) {", "      return undefined;", "    } else {", "      fields.set(name, value);", "    }");
    }
  }
  lines.push(
    "  }",
    "  return Object.fromEntries(fields);",
    "}",
    "",
    "/** The fields of the multipart body that `bytes` hold, whose boundary the header text `type` names. `undefined` for a body that cannot be read. */",
    "function parseBody(bytes: Buffer, type: string | null | undefined): { [field: string]: unknown } | undefined {",
    "  const boundary = type == null ? undefined : boundaryOf(type);",
    '  const parts = boundary === undefined ? undefined : partsOf(bytes.toString("latin1"), boundary);',
    "  return parts && fieldsOf(parts);",
    "}",
  );
  return lines;
}

/** The lines that put the value of a query item with a style into `query`; `find` is the expression of its one text. */
export function styledLines(item: Item, find: string, missing: string): string[] {
  const target = `query${member(item.name)}`;
  const elements = styleElement(item);
  if (item.style === "deepObject") {
    return [
      "    {",
      `      const own = pairs.filter(([name]) => steps(name)[0] === ${quote(item.name)});`,
      "      if (own.length > 0) {",
      `        const held = fields(own, { ${propertyShapes([item]) as string} });`,
      "        // Pairs that the rule cannot read give the first text, which the schema rejects.",
      `        ${target} = held === undefined ? own[0][1] : held${member(item.name)};`,
      "      }",
      "    }",
    ];
  }
  if (item.style === "form") {
    return [
      "    {",
      `      const elements = pairs.filter(([name]) => name === ${quote(item.name)}).map(([, text]) => ${elements.type === "string" ? "text" : "read(text)"});`,
      "      if (elements.length > 0) {",
      `        ${target} = elements;`,
      "      }",
      "    }",
    ];
  }
  return [
    "    {",
    `      const text = ${find};`,
    `      if (text !== ${missing}) {`,
    `        ${target} = text === "" ? [] : text.split(",")${elements.type === "string" ? "" : ".map(read)"};`,
    "      }",
    "    }",
  ];
}
