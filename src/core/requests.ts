import { fromText, toText } from "./json.js";
import type { ErrorItem } from "./errors.js";
import { formPairs, formSteps, type Pair, type Read, readFields, readText } from "./forms.js";
import { judgeInput } from "./judge.js";
import type { Pattern } from "./patterns.js";
import { BINARY_TYPE, isBinary, type Item, type Json, MULTIPART_TYPE, partSchema, type Platform, rootItem, type Spec, styleElement } from "./schema.js";
import { requestCases } from "./request-cases.js";
import { sampleHeaders, sampleResponses } from "./response-samples.js";
export { requestCases } from "./request-cases.js";

/**
 * The text a request carries, by location. A query name that the request repeats has its texts as a list.
 * `body` is the decoded text, or `null` for a request without a body.
 */
export interface WireRequest {
  path: { [name: string]: string };
  query: { [name: string]: string | string[] };
  header: { [name: string]: string };
  body: string | null;
  /** Present (true) when `body` is the Base64 text of the bytes of the body, which are no UTF-8 text. */
  bytes?: true;
}

export interface RequestCase {
  /** Such as `users.create/R1`. */
  id: string;
  request: WireRequest;
  /** Present (true) when the harness sends the body as Base64 text. */
  base64?: true;
  status: number;
  /** The callback that answers: `accepted`, `rejected` or `rule:<id>`. */
  response: string;
  /** The response of `output` that the callback `accepted` returns in this case, where that is another one than `accepted`. */
  select?: string;
  /** The validator input the reference decoder builds; present for `accepted` only. */
  input?: Json;
}

const PATH_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** The header that carries the items of the location `cookie`. */
export const COOKIE = "Cookie";
/** A text that a pair of the `Cookie` header carries as it is: visible ASCII without ";", and spaces inside. */
export const COOKIE_TEXT = /^(?:[!-:<-~](?:[ !-:<-~]*[!-:<-~])?)?$/;
export const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
export const HEADER_TEXT = /^[!-~](?:[!-~ ]*[!-~])?$/;

export const asciiLower = (text: string): string => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
export const asciiUpper = (text: string): string => text.replace(/[a-z]/g, (letter) => letter.toUpperCase());

export function isObject(value: unknown): value is { [key: string]: Json } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The findings that keep a spec from having a handler for `platform`, one `spec_format` error each, without a line. */
export function handlerProblems(spec: Spec, platform: Platform): ErrorItem[] {
  const problems: ErrorItem[] = [];
  if (platform === "azure-functions") {
    // The HTTP trigger of the Azure Functions libraries lists its methods, and these two are outside the list of one language or more.
    if (spec.method === "TRACE" || spec.method === "QUERY") {
      problems.push({ code: "spec_format", message: `Write a method other than ${spec.method} for an Azure Functions handler.`, location: "method" });
    }
    if ((spec.method === "GET" || spec.method === "HEAD") && spec.locations.includes("body")) {
      problems.push({ code: "spec_format", message: 'Leave "body" out of a GET or HEAD endpoint for an Azure Functions handler.', location: "input.body" });
    }
  }
  if (platform === "google-cloud-functions") {
    // The handler matches the path of a request with one group for each {name}, which no second group can share.
    const names = Array.from(spec.path.matchAll(/\{([^{}]*)\}/g), (match) => match[1]);
    const repeated = names.find((name, index) => names.indexOf(name) !== index);
    if (repeated !== undefined) {
      problems.push({ code: "spec_format", message: `Write {${repeated}} once in "path" for a Google Cloud Run functions handler.`, location: "path" });
    }
    // The handler compares the path as the client sends it with the text outside the names, and a client sends these characters as they are.
    if (!/^[A-Za-z0-9\-._~!$&'()*+,;=:@/]*$/.test(spec.path.replace(/\{[^{}]*\}/g, ""))) {
      problems.push({ code: "spec_format", message: `Write the text of "path" outside {name} with letters, digits and "-._~!$&'()*+,;=:@/" for a Google Cloud Run functions handler.`, location: "path" });
    }
  }
  const add = (item: Item, message: string): void => {
    problems.push({ code: "spec_format", message, location: `input.${item.location}.${item.name}` });
  };
  const headers = new Set<string>();
  for (const item of spec.items) {
    if (item.location === "path" && !PATH_NAME.test(item.name)) {
      add(item, `Name a path item with letters, digits and "_" for a handler: ${item.name}`);
    }
    if (item.location === "cookie" && !HEADER_NAME.test(item.name)) {
      add(item, `Name a cookie item with the characters of a cookie name for a handler: ${item.name}`);
    }
    if (item.location !== "header") continue;
    if (!HEADER_NAME.test(item.name)) {
      add(item, `Name a header item with the characters of an HTTP header name for a handler: ${item.name}`);
    }
    const lowered = asciiLower(item.name);
    if (headers.has(lowered)) add(item, `Give header items names that differ without regard to case for a handler: ${item.name}`);
    headers.add(lowered);
  }
  return problems;
}

function parseJson(text: string): { ok: true; value: Json } | { ok: false } {
  try {
    return { ok: true, value: fromText(text) as Json };
  } catch {
    return { ok: false };
  }
}

const trimmed = (text: string): string => text.replace(/^[ \t]+|[ \t]+$/g, "");

/** The bytes of `text` in UTF-8, as a text with one character for each byte. */
export const toBytes = (text: string): string => Array.from(new TextEncoder().encode(text), (byte) => String.fromCharCode(byte)).join("");

/** The text that `bytes` hold in UTF-8, or `undefined` for bytes that are no UTF-8 text. */
function fromBytes(bytes: string): string | undefined {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Uint8Array.from(bytes, (byte) => byte.charCodeAt(0)));
  } catch {
    return undefined;
  }
}

/** The bytes of the body of `request`, as a text with one character for each byte. */
const bodyBytes = (request: WireRequest): string => (request.bytes ? atob(request.body as string) : toBytes(request.body as string));

/** Puts `bytes` into `request` as its body: as text where they are UTF-8 text, else as Base64 text. */
export function putBytes(request: WireRequest, bytes: string): void {
  const text = fromBytes(bytes);
  delete request.bytes;
  request.body = text ?? btoa(bytes);
  if (text === undefined) request.bytes = true;
}

/** The bytes that the Base64 text `text` holds, or `undefined` unless `text` is the Base64 text a handler writes for them. */
export function fromBase64(text: string): string | undefined {
  try {
    const bytes = atob(text);
    return btoa(bytes) === text ? bytes : undefined;
  } catch {
    return undefined;
  }
}

/** The header of the content type of a request. */
export const CONTENT_TYPE = "Content-Type";
/** The boundary that the built requests use. */
export const BOUNDARY = "apitool";

/** The boundary of a multipart body, from the text of the header `Content-Type`; `undefined` where the text names another type or no boundary. */
export function boundaryOf(type: string): string | undefined {
  const [media, ...parameters] = type.split(";").map(trimmed);
  if (asciiLower(media as string) !== MULTIPART_TYPE) return undefined;
  const found = parameters.find((parameter) => asciiLower(parameter).startsWith("boundary="));
  if (found === undefined) return undefined;
  const text = found.slice("boundary=".length);
  const boundary = text.length >= 2 && text.startsWith('"') && text.endsWith('"') ? text.slice(1, -1) : text;
  return boundary === "" ? undefined : boundary;
}

/** The name of a part, from the lines of its headers: the parameter `name` of the first header `Content-Disposition`, which names `form-data`. */
export function partName(head: string): string | undefined {
  for (const line of head.split("\r\n")) {
    const colon = line.indexOf(":");
    if (colon < 0 || asciiLower(line.slice(0, colon)) !== "content-disposition") continue;
    const [kind, ...parameters] = line
      .slice(colon + 1)
      .split(";")
      .map(trimmed);
    if (asciiLower(kind as string) !== "form-data") return undefined;
    const named = parameters.find((parameter) => parameter.length > 'name="'.length && parameter.startsWith('name="') && parameter.endsWith('"'));
    return named === undefined ? undefined : fromBytes(named.slice('name="'.length, -1));
  }
  return undefined;
}

/**
 * The parts of the multipart body `body`, whose bytes are one character each: a part starts after a line that holds
 * "--" and the boundary, its headers end at the first empty line, and its content ends before the next such line.
 * The text before the first of these lines is left out, and so is the text after the line that ends with "--".
 * `undefined` for a body without that last line, and for a part without a name.
 */
export function multipartParts(body: string, boundary: string): Array<{ name: string; content: string }> | undefined {
  const parts: Array<{ name: string; content: string }> = [];
  for (const piece of `\r\n${body}`.split(`\r\n--${toBytes(boundary)}`).slice(1)) {
    if (piece.startsWith("--")) return parts;
    const end = piece.indexOf("\r\n\r\n");
    const name = piece.startsWith("\r\n") && end >= 0 ? partName(piece.slice(2, end)) : undefined;
    if (name === undefined) return undefined;
    parts.push({ name, content: piece.slice(end + 4) });
  }
  return undefined;
}

/**
 * The fields that the parts of a multipart body hold. A part belongs to the body item of its name, and a part of
 * another name is left out. The bytes of a part become Base64 text for an item of bytes, and are read as UTF-8 text
 * by the schema of the item otherwise. An array item takes one element from each of its parts. The rule cannot read
 * a second part of another item, and a part whose bytes are no UTF-8 text.
 */
function multipartFields(spec: Spec, parts: Array<{ name: string; content: string }>): Read {
  const fields = new Map<string, Json>();
  for (const { name, content } of parts) {
    const item = spec.items.find((candidate) => candidate.location === "body" && candidate.name === name);
    if (!item) continue;
    const schema = partSchema(item);
    const text = isBinary(schema) ? btoa(content) : fromBytes(content);
    if (text === undefined) return { ok: false };
    const value = isBinary(schema) ? text : readText(text, schema);
    if (item.schema.type === "array") fields.set(name, [...((fields.get(name) as Json[] | undefined) ?? []), value]);
    else if (fields.has(name)) return { ok: false };
    else fields.set(name, value);
  }
  return { ok: true, value: Object.fromEntries(fields) };
}

/** The pairs of the query of `request`, in order. */
function queryPairs(request: WireRequest): Pair[] {
  return Object.entries(request.query).flatMap(([name, texts]) => (typeof texts === "string" ? [texts] : texts).map((text): Pair => [name, text]));
}

/**
 * The pairs of the text of a `Cookie` header: the parts between ";" without the spaces and tabs around them, each
 * split at its first "=". A part without "=" holds no pair.
 */
export function cookiePairs(text: string): Pair[] {
  return text.split(";").flatMap((part): Pair[] => {
    const pair = part.replace(/^[ \t]+|[ \t]+$/g, "");
    const at = pair.indexOf("=");
    return at < 0 ? [] : [[pair.slice(0, at), pair.slice(at + 1)]];
  });
}

/** The text of each cookie of `request` by name. A name that the header repeats has its last text. */
export function cookieTexts(request: WireRequest): Map<string, string> {
  const key = Object.keys(request.header).find((name) => asciiLower(name) === asciiLower(COOKIE));
  return new Map(key === undefined ? [] : cookiePairs(request.header[key] as string));
}

/** The value of a query item with a style, or `undefined` when the query has no text for the item. */
function styledValue(item: Item, pairs: Pair[]): Json | undefined {
  const elements = styleElement(item);
  if (item.style === "deepObject") {
    const own = pairs.filter(([name]) => formSteps(name)[0] === item.name);
    if (own.length === 0) return undefined;
    const read = readFields(own, () => item.schema);
    // Pairs that the rule cannot read give the first text, which the schema of an object or an array rejects.
    return read.ok ? ((read.value as { [name: string]: Json })[item.name] as Json) : (own[0] as Pair)[1];
  }
  const texts = pairs.filter(([name]) => name === item.name).map(([, text]) => text);
  if (texts.length === 0) return undefined;
  if (item.style === "form") return texts.map((text) => readText(text, elements));
  const text = texts.at(-1) as string;
  return text === "" ? [] : text.split(",").map((element) => readText(element, elements));
}

/**
 * The validator input a handler builds from `request`. A body marked Base64 is already decoded in `request`.
 * An item takes the text as received when its schema type is string, else the text read as JSON, else the text.
 * A query item with a style takes the value its style reads, and a form body takes the fields of the decoding rule.
 */
export function decodeRequest(spec: Spec, request: WireRequest): Json {
  const input: { [location: string]: Json } = {};
  const queried = queryPairs(request);
  for (const location of spec.locations) {
    if (location === "body") {
      if (request.body === null || request.body === "") {
        // A request without a body holds no value for the item `$root`, and no last boundary line of a multipart body.
        if (rootItem(spec) === undefined && spec.requestContentType !== MULTIPART_TYPE) input.body = {};
      } else if (spec.requestContentType === BINARY_TYPE) {
        input.body = btoa(bodyBytes(request));
      } else if (spec.requestContentType === MULTIPART_TYPE) {
        const header = Object.keys(request.header).find((name) => asciiLower(name) === asciiLower(CONTENT_TYPE));
        const boundary = header === undefined ? undefined : boundaryOf(request.header[header] as string);
        const parts = boundary === undefined ? undefined : multipartParts(bodyBytes(request), boundary);
        const read = parts && multipartFields(spec, parts);
        if (read?.ok) input.body = read.value;
      } else if (spec.requestContentType === undefined) {
        const parsed = parseJson(request.body);
        if (parsed.ok) input.body = parsed.value;
      } else {
        const pairs = formPairs(request.body);
        const read = pairs && readFields(pairs, (field) => spec.items.find((item) => item.location === "body" && item.name === field)?.schema);
        if (read?.ok) input.body = read.value;
      }
      continue;
    }
    const container: { [name: string]: Json } = {};
    for (const item of spec.items) {
      if (item.location !== location) continue;
      if (item.style !== undefined) {
        const value = styledValue(item, queried);
        if (value !== undefined) container[item.name] = value;
        continue;
      }
      const received = location === "cookie" ? Object.fromEntries(cookieTexts(request)) : request[location];
      const key = location === "header" ? Object.keys(received).find((name) => asciiLower(name) === asciiLower(item.name)) : item.name;
      if (key === undefined || !Object.hasOwn(received, key)) continue;
      const texts = received[key] as string | string[];
      container[item.name] = readText(typeof texts === "string" ? texts : (texts.at(-1) as string), item.schema);
    }
    input[location] = container;
  }
  return input;
}

/** The response a handler gives for a validator input: `accepted`, `rejected` or `rule:<id>`, with its status. */
export function responseOf(spec: Spec, input: Json): { response: string; status: number } {
  const reasons = judgeInput(spec, input);
  if (reasons.length === 0) return { response: "accepted", status: spec.output.accepted.status };
  if (reasons.every((reason) => reason.startsWith("rule:"))) {
    const rule = spec.rules.find((candidate) => `rule:${candidate.id}` === reasons[0]);
    if (rule?.response) return { response: `rule:${rule.id}`, status: rule.response.status };
  }
  return { response: "rejected", status: spec.output.rejected.status };
}

/** The content of a `<endpoint>.requests.json` file. The key `headers` is present for a spec with response headers. */
export function requestsJson(spec: Spec, patterns: Pattern[]): string {
  const headers = sampleHeaders(spec);
  const file = { responses: sampleResponses(spec), ...(Object.keys(headers).length > 0 ? { headers } : {}), cases: requestCases(spec, patterns) };
  return `${toText(file, 2)}\n`;
}
