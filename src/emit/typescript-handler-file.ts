import { shapedDefinitions } from "../core/depth.js";
import { BINARY_TYPE, decodedItems, hasReplies, type Item, JSON_TYPE, type Location, MULTIPART_TYPE, type Platform, responsesOf, rootItem, type Spec, TEXT_TYPE } from "../core/schema.js";
import { CodeWriter, featuresOf, type GeneratedFile, stylesOf } from "./code.js";
import { bytesParameter, itemsOf, platformFile, resultType, tableName } from "./typescript-handler.js";
import { ASCII_LOWER, BYTES_OF, collectLines, COOKIES, DECODE, FIELDS, LOOKUP, LOOKUP_HEADER, LOOKUP_PARAMS, MULTIPART, PAIR_TYPE, PAIRS_OF, PARSE_BODY, PARSE_BODY_BYTES, PARSE_FORM, PARSE_FORM_BYTES, parsing, PATH_TEXTS, pathPattern, QUERY_PAIRS, READ, SOURCE_TYPE, TO_TEXT, WRITTEN } from "./typescript-reading.js";
import { bodyForms, ownType, rejection, replyCall, replyTypes, responsesInterface, sendFunction } from "./typescript-replies.js";
import { multipartLines, partKind, propertyShapes, shapeParts, styledLines } from "./typescript-shapes.js";
import { hasInt64, header, PARSE_JSON, quote } from "./typescript.js";

export function handlerFile(spec: Spec, platform: Platform): GeneratedFile {
  const w = new CodeWriter();
  const reading = readingOf(spec, platform);
  const { lambda, google } = reading;
  const replies = hasReplies(spec);
  writeHandlerHead(w, spec, reading);
  writeRequestReaders(w, spec, reading);
  writeReply(w, spec, platform, reading);

  const args = google ? "request" : "request, context";
  writeHandlerStart(w, spec, reading);
  writeBodyReading(w, spec, reading);
  w.line("    const result = inputSchema.safeParse(input);");
  w.line("    if (result.success) {");
  if (replies) {
    w.line(`      const answer = await responses.accepted(result.data, ${args});`);
    w.line("      return send(plans[answer.response], answer);");
  } else {
    w.line(`      return ${replyCall(spec.output.accepted, spec.output.accepted.status, `await responses.accepted(result.data, ${args})`)};`);
  }
  w.line("    }");
  rejection(w, spec, args);
  w.line("  };");
  if (google) {
    w.line("  return async (request, response) => {");
    w.line("    write(response, await respond(request));");
    w.line("  };");
  }
  w.line("}");

  if (!lambda && !google) {
    const route = spec.path.replace(/^\//, "");
    w.line();
    w.line("/** Returns the registration of the endpoint, to pass to `app.http` with the name of the function. */");
    w.line("export function options(responses: Responses): HttpFunctionOptions {");
    w.line(`  return { methods: [${quote(spec.method)}], route: ${quote(route)}, handler: handler(responses) };`);
    w.line("}");
  }
  return w.file(platformFile(spec, platform, ".ts"));
}

interface Reading {
  lambda: boolean;
  google: boolean;
  hasBody: boolean;
  multipart: boolean;
  binaryBody: boolean;
  plain: (location: Location) => Spec["items"];
  filled: Location[];
  styled: Item[];
  paired: boolean;
  deep: boolean;
  form: boolean;
  readsText: boolean;
  collected: Item[];
  typed: boolean;
  reads: boolean;
  wide: boolean;
  csv: boolean;
}

function readingOf(spec: Spec, platform: Platform): Reading {
  const lambda = platform === "aws-lambda";
  const hasBody = spec.locations.includes("body");
  const bodyType = hasBody ? spec.requestContentType : undefined;
  const multipart = bodyType === MULTIPART_TYPE;
  const binaryBody = bodyType === BINARY_TYPE;
  const plain = (location: Location): Spec["items"] => itemsOf(spec, location).filter((item) => item.style === undefined);
  const filled: Location[] = (["path", "query", "header", "cookie"] as const).filter((location) => spec.locations.includes(location) && plain(location).length > 0);
  // The pairs of the query serve the styles form and deepObject; the style csv reads the one text of its item.
  const { items: styled, paired, deep, form, read: readsText } = stylesOf(spec);
  const collected = filled.flatMap((location) => plain(location));
  const typed = collected.some((item) => item.schema.type !== "string");
  const reads = typed || readsText || (multipart && itemsOf(spec, "body").some((item) => partKind(item) === "json"));
  const wide = hasInt64(spec);
  const google = platform === "google-cloud-functions";
  const csv = styled.some((item) => item.style === "csv");
  return { lambda, google, hasBody, multipart, binaryBody, plain, filled, styled, paired, deep, form, readsText, collected, typed, reads, wide, csv };
}

function writeHandlerHead(w: CodeWriter, spec: Spec, reading: Reading): void {
  const { lambda, google } = reading;
  const requestType = lambda ? "LambdaEvent" : google ? "Request" : "HttpRequest";
  const contextType = lambda ? "Context" : google ? undefined : "InvocationContext";
  w.line(header(spec));
  if (lambda) {
    w.line('import type { APIGatewayProxyEvent, APIGatewayProxyEventV2, APIGatewayProxyResult, Context } from "aws-lambda";');
  } else if (google) {
    w.line('import type { HttpFunction, Request, Response } from "@google-cloud/functions-framework";');
  } else {
    w.line('import type { HttpFunctionOptions, HttpHandler, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";');
  }
  const replies = hasReplies(spec);
  const features = featuresOf(spec);
  const imported = [
    ...(spec.output.accepted.schema ? ["type Accepted"] : []),
    "type Input",
    "inputSchema",
    ...(spec.output.others.some((other) => other.schema) ? ["type OtherResponses"] : []),
    ...(spec.output.rejected.schema ? ["type Rejected"] : []),
    ...(spec.rules.some((rule) => rule.response?.schema) ? ["type RuleResponses"] : []),
  ];
  w.line(`import { ${imported.join(", ")} } from ${quote(`./${spec.endpoint}.validator.js`)};`);
  w.line();

  if (lambda) {
    w.line("/** The request of the three front ends of Lambda: REST API, HTTP API and function URL. */");
    w.line("export type LambdaEvent = APIGatewayProxyEvent | APIGatewayProxyEventV2;");
    w.line();
  }
  if (replies) replyTypes(w, spec, features);
  responsesInterface(w, spec, requestType, contextType);
}

function writeRequestReaders(w: CodeWriter, spec: Spec, reading: Reading): void {
  const { lambda, google, hasBody, multipart, binaryBody, plain, filled, paired, deep, form, collected, typed, reads, wide, csv } = reading;
  if (filled.length > 0) {
    if (typed) w.line("type Item = readonly [name: string, isText: boolean];").line();
    for (const location of filled) {
      const entries = plain(location).map((item) => (typed ? `[${quote(item.name)}, ${item.schema.type === "string"}]` : quote(item.name)));
      w.line(`const ${tableName(location)}: ${typed ? "Item[]" : "string[]"} = [${entries.join(", ")}];`);
    }
    w.line();
  }
  // The items of the location cookie are found in the text of the Cookie header, which the header lookup reads.
  // The reading of a multipart body finds the header `Content-Type` in the same way.
  const headed = filled.includes("header") || filled.includes("cookie") || (lambda && multipart);
  if (lambda && (filled.length > 0 || csv || multipart)) {
    if (headed) w.line(ASCII_LOWER).line();
    w.line(SOURCE_TYPE).line();
    if (filled.includes("path") || filled.includes("query") || csv) w.block(LOOKUP).line();
    if (headed) w.block(LOOKUP_HEADER).line();
  } else if (google && filled.includes("path")) {
    w.line("/** The raw paths of the template of the spec, with a group for the text of each path item. */");
    w.line(`const PATH = ${pathPattern(spec.path)};`).line();
    w.block(PATH_TEXTS).line();
  } else if (filled.includes("path")) {
    w.block(LOOKUP_PARAMS).line();
  }
  // The reader of JSON text serves the function `read` and the function `parseBody` that parses JSON text.
  if (wide && (reads || (hasBody && !multipart && !binaryBody && !form))) w.block(PARSE_JSON).line();
  if (reads) w.block(parsing(READ, wide)).line();
  if (filled.length > 0) w.block(collectLines(typed, collected.some((item) => !item.required))).line();
  if (filled.includes("cookie")) w.block(COOKIES).line();
  if (paired || form) w.line(PAIR_TYPE).line();
  if (lambda && paired) w.block(QUERY_PAIRS).line();
  if (deep || form) w.block(FIELDS).line();
  // A definition has one shape, which the places that refer to it hold. It takes its places once every shape has its name.
  const shaped = shapedDefinitions(spec).map((schema) => ({ schema, parts: shapeParts(schema) }));
  if ([propertyShapes(decodedItems(spec)), ...shaped.flatMap(({ parts }) => parts)].some((text) => text?.includes("AS_JSON"))) {
    w.line("/** The shape of a place whose text is read as JSON. */");
    w.line("const AS_JSON: Shape = { json: true };").line();
  }
  for (const { schema } of shaped) w.line(`const ${schema.definition}Shape: Shape = { json: true };`);
  for (const { schema, parts } of shaped) {
    if (parts.length > 0) w.line(`Object.assign(${schema.definition}Shape, { ${parts.join(", ")} });`);
  }
  if (shaped.length > 0) w.line();
  if (multipart) {
    if (!lambda) w.line(ASCII_LOWER).line();
    if (lambda) w.block(BYTES_OF).line();
    w.block(MULTIPART).line();
    w.block(multipartLines(itemsOf(spec, "body"))).line();
  } else if (binaryBody) {
    if (lambda) w.block(BYTES_OF).line();
  } else if (form) {
    const shapes = propertyShapes(itemsOf(spec, "body"));
    w.line("/** The shape of the fields of the body. */");
    w.line(`const BODY: Shape = {${shapes === undefined ? "" : ` ${shapes} `}};`).line();
    w.block(PAIRS_OF).line();
    w.block(lambda ? PARSE_FORM : bytesParameter(PARSE_FORM_BYTES, google)).line();
    if (lambda) w.block(DECODE).line();
  } else if (hasBody) {
    w.block(parsing(lambda ? PARSE_BODY : bytesParameter(PARSE_BODY_BYTES, google), wide)).line();
    if (lambda) w.block(DECODE).line();
  }
}

function writeReply(w: CodeWriter, spec: Spec, platform: Platform, reading: Reading): void {
  const { lambda, google, wide } = reading;
  const replies = hasReplies(spec);
  const features = featuresOf(spec);
  const forms = bodyForms(spec);
  if (wide && forms.includes("json")) w.block(TO_TEXT).line();
  if (google) w.block(WRITTEN).line();
  if (replies) {
    sendFunction(w, platform, features, forms, wide);
  } else {
    const status = lambda ? "statusCode" : "status";
    const result = resultType(platform);
    if (forms.includes("json")) {
      const typed = responsesOf(spec).some(({ def }) => ownType(def) !== "");
      const type = typed ? `, type = ${quote(JSON_TYPE)}` : "";
      w.line(`function reply(${status}: number, value: unknown${type}): ${result} {`);
      const contentType = typed ? "type" : '"application/json"';
      const value = lambda || google ? `body: ${wide ? "toText" : "JSON.stringify"}(value)` : wide ? "body: toText(value)" : "jsonBody: value";
      w.line(lambda || google || typed || wide ? `  return { ${status}, headers: { "content-type": ${contentType} }, ${value} };` : `  return { ${status}, ${value} };`);
      w.line("}");
      w.line();
    }
    if (forms.includes("text")) {
      w.line(`function replyText(${status}: number, value: string): ${result} {`);
      w.line(`  return { ${status}, headers: { "content-type": ${quote(`${TEXT_TYPE}; charset=utf-8`)} }, body: value };`);
      w.line("}");
      w.line();
    }
    if (forms.includes("binary")) {
      w.line(`function replyBytes(${status}: number, value: Uint8Array): ${result} {`);
      const body = lambda ? 'body: Buffer.from(value).toString("base64"), isBase64Encoded: true' : "body: value";
      w.line(`  return { ${status}, headers: { "content-type": ${quote(BINARY_TYPE)} }, ${body} };`);
      w.line("}");
      w.line();
    }
  }
}

function writeHandlerStart(w: CodeWriter, spec: Spec, reading: Reading): void {
  const { lambda, google, filled, styled, paired, csv } = reading;
  const find: Record<string, string> = lambda
    ? {
        path: "(name) => lookup(request.pathParameters, name)",
        query: "(name) => lookup(request.queryStringParameters, name)",
        header: "(name) => lookupHeader(request.headers, name)",
        cookie: "(name) => cookies.get(name)",
      }
    : google
      ? {
          path: "(name) => path.get(name)",
          query: "(name) => texts.get(name)",
          // Node.js gives the header names in lower case, and a list of texts for `set-cookie` alone.
          header: "(name) => request.headers[name.toLowerCase()] as string | undefined",
          cookie: "(name) => cookies.get(name)",
        }
      : {
          path: "(name) => lookup(request.params, name)",
          query: "(name) => request.query.get(name) ?? undefined",
          header: "(name) => request.headers.get(name) ?? undefined",
          cookie: "(name) => cookies.get(name)",
        };
  // Payload version 2.0 delivers the cookies in `cookies` and leaves them out of the headers.
  const cookieText = lambda ? 'lookupHeader(request.headers, "cookie") ?? (request as APIGatewayProxyEventV2).cookies?.join(";")' : google ? "request.headers.cookie" : 'request.headers.get("cookie")';
  w.line(`/** Returns the handler of the endpoint. It builds the validator input from the request, validates it and answers with a callback of \`responses\`. */`);
  if (lambda) {
    w.line("export function handler(responses: Responses): (request: LambdaEvent, context: Context) => Promise<APIGatewayProxyResult> {");
  } else if (google) {
    w.line("export function handler(responses: Responses): HttpFunction {");
  } else {
    w.line("export function handler(responses: Responses): HttpHandler {");
  }
  // The Functions Framework passes the response to write to: the answer is built first and written at the end.
  w.line(google ? "  const respond = async (request: Request): Promise<Written> => {" : "  return async (request, context) => {");
  w.line("    const input: { [location: string]: unknown } = {};");
  if (google && filled.includes("path")) w.line('    const path = pathTexts(request.url.split("?")[0]);');
  if (google && (filled.includes("query") || styled.length > 0)) {
    w.line("    const pairs = Array.from(new URLSearchParams(/\\?(.*)/s.exec(request.url)?.[1]));");
    // A map keeps the last text of a name that the query repeats.
    if (filled.includes("query") || csv) w.line("    const texts = new Map(pairs);");
  }
  for (const location of spec.locations) {
    if (location === "body") continue;
    if (location === "cookie" && filled.includes(location)) w.line(`    const cookies = cookiesOf(${cookieText});`);
    const collected = filled.includes(location) ? `collect(${tableName(location)}, ${find[location]})` : "{}";
    if (location !== "query" || styled.length === 0) {
      w.line(`    input.${location} = ${collected};`);
      continue;
    }
    w.line(`    const query: { [name: string]: unknown } = ${collected};`);
    if (paired && !google) w.line(`    const pairs${lambda ? " = queryPairs(request)" : ": Pair[] = Array.from(request.query)"};`);
    for (const item of styled) {
      const one = lambda ? `lookup(request.queryStringParameters, ${quote(item.name)})` : google ? `texts.get(${quote(item.name)})` : `request.query.get(${quote(item.name)})`;
      w.block(styledLines(item, one, lambda || google ? "undefined" : "null"));
    }
    w.line("    input.query = query;");
  }
}

function writeBodyReading(w: CodeWriter, spec: Spec, reading: Reading): void {
  const { lambda, google, hasBody, multipart, binaryBody, form } = reading;
  const root = rootItem(spec);
  if (multipart) {
    if (google) {
      w.line('    const parsed = parseBody(request.rawBody ?? Buffer.alloc(0), request.headers["content-type"]);');
    } else {
      w.line(
        lambda
          ? "    const bytes = request.body == null ? undefined : bytesOf(request.body, request.isBase64Encoded === true);"
          : "    const bytes = Buffer.from(await request.arrayBuffer());",
      );
      w.line(
        lambda
          ? '    const parsed = bytes === undefined ? undefined : parseBody(bytes, lookupHeader(request.headers, "content-type"));'
          : '    const parsed = parseBody(bytes, request.headers.get("content-type"));',
      );
    }
    if (itemsOf(spec, "body").some((item) => item.required)) {
      // A body that cannot be read is no value, which the schema rejects for the required item as it rejects a missing body.
      w.line("    input.body = parsed;");
    } else {
      w.line("    if (parsed !== undefined) {");
      w.line("      input.body = parsed;");
      w.line("    }");
    }
  } else if (binaryBody) {
    writeBodyRead(
      w,
      reading,
      [
        '    const encoded = bytesOf(request.body ?? "", request.isBase64Encoded === true)?.toString("base64");',
        '    const encoded = request.rawBody?.toString("base64");',
        '    const encoded = Buffer.from(await request.arrayBuffer()).toString("base64");',
      ],
      "encoded",
      "encoded",
    );
  } else if (form || root || itemsOf(spec, "body").some((item) => item.required)) {
    // Text without a pair holds no field and text without JSON holds no value, so a request without a body has no `body`.
    // The empty object that a request without a body would give is no input where a body item is required: both ways are rejected.
    writeBodyRead(
      w,
      reading,
      [
        '    const parsed = parseBody(request.body ?? "", request.isBase64Encoded === true);',
        "    const parsed = parseBody(request.rawBody ?? new Uint8Array());",
        "    const parsed = parseBody(await request.arrayBuffer());",
      ],
      "parsed !== undefined",
      "parsed.value",
    );
  } else if (hasBody) {
    if (lambda) {
      w.line('    if (request.body == null || request.body === "") {');
      w.line("      input.body = {};");
      w.line("    } else {");
      w.line("      const parsed = parseBody(request.body, request.isBase64Encoded === true);");
      w.line("      if (parsed !== undefined) {");
      w.line("        input.body = parsed.value;");
      w.line("      }");
      w.line("    }");
    } else {
      w.line(google ? "    const bytes = request.rawBody ?? new Uint8Array();" : "    const bytes = await request.arrayBuffer();");
      w.line("    if (bytes.byteLength === 0) {");
      w.line("      input.body = {};");
      w.line("    } else {");
      w.line("      const parsed = parseBody(bytes);");
      w.line("      if (parsed !== undefined) {");
      w.line("        input.body = parsed.value;");
      w.line("      }");
      w.line("    }");
    }
  }
}

function writeBodyRead(w: CodeWriter, reading: Reading, read: [string, string, string], found: string, value: string): void {
  const { lambda, google } = reading;
  w.line(lambda ? read[0] : google ? read[1] : read[2]);
  w.line(`    if (${found}) {`);
  w.line(`      input.body = ${value};`);
  w.line("    }");
}
