import { fromText, toText } from "./json.js";
import type { ErrorItem } from "./errors.js";
import { fieldText, formPairs, formSteps, formText, INDEX, type Pair, type Read, readFields, readText, writePairs } from "./forms.js";
import { findViolation, isWellFormed, judgeInput } from "./judge.js";
import { outputRows, validBase } from "./matrix.js";
import type { Pattern } from "./patterns.js";
import {
  BINARY_SAMPLE,
  BINARY_TYPE,
  bodyForm,
  FORM_TYPE,
  hasReplies,
  isBinary,
  isInt64,
  type Item,
  type Json,
  MULTIPART_TYPE,
  partSchema,
  type Platform,
  responsesOf,
  rootItem,
  type Schema,
  type Spec,
  styleElement,
} from "./schema.js";
import { baseValue, lonePatterns, undeclaredName } from "./values.js";
import { enter, holds, NO_WAY, schemasOf, type Way } from "./depth.js";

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
const COOKIE = "Cookie";
/** A text that a pair of the `Cookie` header carries as it is: visible ASCII without ";", and spaces inside. */
const COOKIE_TEXT = /^(?:[!-:<-~](?:[ !-:<-~]*[!-:<-~])?)?$/;
export const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const HEADER_TEXT = /^[!-~](?:[!-~ ]*[!-~])?$/;

export const asciiLower = (text: string): string => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
const asciiUpper = (text: string): string => text.replace(/[a-z]/g, (letter) => letter.toUpperCase());

function isObject(value: unknown): value is { [key: string]: Json } {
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
const toBytes = (text: string): string => Array.from(new TextEncoder().encode(text), (byte) => String.fromCharCode(byte)).join("");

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
function putBytes(request: WireRequest, bytes: string): void {
  const text = fromBytes(bytes);
  delete request.bytes;
  request.body = text ?? btoa(bytes);
  if (text === undefined) request.bytes = true;
}

/** The bytes that the Base64 text `text` holds, or `undefined` unless `text` is the Base64 text a handler writes for them. */
function fromBase64(text: string): string | undefined {
  try {
    const bytes = atob(text);
    return btoa(bytes) === text ? bytes : undefined;
  } catch {
    return undefined;
  }
}

/** The header of the content type of a request. */
const CONTENT_TYPE = "Content-Type";
/** The boundary that the built requests use. */
const BOUNDARY = "apitool";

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
function partName(head: string): string | undefined {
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

/** One part of a multipart body: the lines of its headers and its content, with one character for each byte. */
interface Part {
  head: string;
  content: string;
}

/** The bytes of a multipart body with `parts`, one character each. */
const multipartBody = (parts: Part[], boundary = BOUNDARY): string => `${parts.map((part) => `--${boundary}\r\n${part.head}\r\n\r\n${part.content}\r\n`).join("")}--${boundary}--\r\n`;

/** The lines of the headers of a part named `name`; a part of bytes is written as a file. */
const partHead = (name: string, file = false): string =>
  `Content-Disposition: form-data; name="${toBytes(name)}"${file ? `; filename="${toBytes(name)}"\r\nContent-Type: ${BINARY_TYPE}` : ""}`;

/** The parts that carry the fields `body` of a multipart body, or `undefined` where no part can carry a name or a value. */
function fieldParts(spec: Spec, body: Json): Part[] | undefined {
  if (!isObject(body)) return undefined;
  const parts: Part[] = [];
  for (const [name, value] of Object.entries(body)) {
    const item = spec.items.find((candidate) => candidate.location === "body" && candidate.name === name);
    const schema = item && partSchema(item);
    if (!isWellFormed(name) || /["\r\n;]/.test(name)) return undefined;
    for (const element of item?.schema.type === "array" && Array.isArray(value) ? value : [value]) {
      const bytes = schema && isBinary(schema) && typeof element === "string" ? fromBase64(element) : undefined;
      const text = schema?.type === "string" && typeof element === "string" ? element : toText(element);
      if (bytes === undefined && !isWellFormed(text)) return undefined;
      const content = bytes ?? toBytes(text);
      if (`\r\n${content}`.includes(`\r\n--${BOUNDARY}`)) return undefined;
      parts.push({ head: partHead(name, schema !== undefined && isBinary(schema)), content });
    }
  }
  return parts;
}

/** The pairs of the query of `request`, in order. */
function queryPairs(request: WireRequest): Pair[] {
  return Object.entries(request.query).flatMap(([name, texts]) => (typeof texts === "string" ? [texts] : texts).map((text): Pair => [name, text]));
}

/** Adds `text` under `name` in `query`. A name that the query repeats has its texts as a list, and with `listed` a first text is a list too. */
function addQuery(query: WireRequest["query"], name: string, text: string, listed = false): void {
  const earlier = query[name];
  query[name] = earlier === undefined ? (listed ? [text] : text) : [...(typeof earlier === "string" ? [earlier] : earlier), text];
}

/** Removes the pairs of the item `item` from `query`. */
function dropItem(query: WireRequest["query"], item: string): void {
  for (const name of Object.keys(query)) if (formSteps(name)[0] === item) delete query[name];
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
function cookieTexts(request: WireRequest): Map<string, string> {
  const key = Object.keys(request.header).find((name) => asciiLower(name) === asciiLower(COOKIE));
  return new Map(key === undefined ? [] : cookiePairs(request.header[key] as string));
}

/** `request` with `text` as the text of the item `item`, which stands outside the body. */
function withText(request: WireRequest, item: Item, text: string): WireRequest {
  const out = structuredClone(request);
  if (item.location === "cookie") {
    const pairs = [...cookieTexts(request)].filter(([name]) => name !== item.name);
    out.header[COOKIE] = [...pairs, [item.name, text]].map((pair) => pair.join("=")).join("; ");
  } else {
    out[item.location as "path" | "query" | "header"][item.name] = text;
  }
  return out;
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

/** The request that carries `input`, or `undefined` when no HTTP request can carry it. */
function buildRequest(spec: Spec, input: Json): WireRequest | undefined {
  if (!isObject(input)) return undefined;
  const request: WireRequest = { path: {}, query: {}, header: {}, body: null };
  for (const location of ["path", "query", "header"] as const) {
    if (!spec.locations.includes(location)) continue;
    const container = input[location];
    if (container === undefined) continue;
    if (!isObject(container)) return undefined;
    for (const [name, value] of Object.entries(container)) {
      const item = spec.items.find((candidate) => candidate.location === location && candidate.name === name);
      if (item?.style !== undefined) {
        const pairs = styledPairs(item, value);
        if (!pairs || pairs.some((pair) => !pair.every(isWellFormed))) return undefined;
        for (const [pairName, text] of pairs) addQuery(request.query, pairName, text, item.style === "form");
        continue;
      }
      const text = item?.schema.type === "string" && typeof value === "string" ? value : toText(value);
      if (!isWellFormed(name) || !isWellFormed(text)) return undefined;
      if (location === "header" && !(HEADER_NAME.test(name) && HEADER_TEXT.test(text))) return undefined;
      request[location][name] = text;
    }
  }
  if (spec.locations.includes("cookie") && input.cookie !== undefined) {
    if (!isObject(input.cookie)) return undefined;
    const pairs = Object.entries(input.cookie).map(([name, value]): Pair => {
      const item = spec.items.find((candidate) => candidate.location === "cookie" && candidate.name === name);
      return [name, item?.schema.type === "string" && typeof value === "string" ? value : toText(value)];
    });
    if (pairs.some(([name, text]) => !HEADER_NAME.test(name) || !COOKIE_TEXT.test(text))) return undefined;
    if (pairs.length > 0) request.header[COOKIE] = pairs.map((pair) => pair.join("=")).join("; ");
  }
  if (spec.locations.includes("body") && Object.hasOwn(input, "body")) {
    if (spec.requestContentType === BINARY_TYPE) {
      const text = typeof input.body === "string" ? input.body : toText(input.body);
      if (!isWellFormed(text)) return undefined;
      putBytes(request, (typeof input.body === "string" ? fromBase64(input.body) : undefined) ?? toBytes(text));
    } else if (spec.requestContentType === MULTIPART_TYPE) {
      const parts = fieldParts(spec, input.body as Json);
      if (parts === undefined) return undefined;
      putBytes(request, multipartBody(parts));
      request.header[CONTENT_TYPE] = `${MULTIPART_TYPE}; boundary=${BOUNDARY}`;
    } else if (spec.requestContentType === undefined) {
      request.body = toText(input.body);
    } else {
      const text = formBody(input.body as Json);
      if (text === undefined) return undefined;
      request.body = text;
    }
  }
  return request;
}

/** The query pairs that write `value` in the style of `item`, or `undefined` for a value without a text in that style. */
function styledPairs(item: Item, value: Json): Pair[] | undefined {
  if (item.style === "deepObject") return writePairs(item.name, value);
  if (!Array.isArray(value)) return [[item.name, fieldText(value)]];
  const texts = value.map(fieldText);
  if (item.style === "form") return texts.length === 0 ? undefined : texts.map((text): Pair => [item.name, text]);
  return texts.some((text) => text.includes(",") || text === "") && texts.length > 0 ? undefined : [[item.name, texts.join(",")]];
}

/** The form text of the body `body`, or `undefined` for a body without a form text. With `indexed`, every array element takes its index. */
function formBody(body: Json, indexed = false): string | undefined {
  if (!isObject(body)) return undefined;
  const pairs: Pair[] = [];
  for (const [field, value] of Object.entries(body)) {
    const own = formSteps(field).length === 1 && !/[[\]]/.test(field) ? writePairs(field, value, indexed) : undefined;
    if (!own || own.some((pair) => !pair.every(isWellFormed))) return undefined;
    pairs.push(...own);
  }
  return formText(pairs);
}

/** A valid value of `schema` that holds each place the schema declares: every property, one key of a map and 2 elements where the bounds allow them. */
function fullValue(schema: Schema, way: Way = NO_WAY): Json {
  if (schema.nullable && !holds(schema, way)) return null;
  const here = enter(way, schema);
  // A part that would hold a definition above the bound is left out, and so is an array of such parts.
  const stands = (part: Schema): boolean => holds(part, here) && (part.type !== "array" || holds(part.items, enter(here, part)));
  let value: Json | undefined;
  if (schema.type === "object") {
    const judged = schema.additionalProperties;
    const held = schema.properties.filter((property) => schema.required.includes(property.name) || stands(property.schema));
    value = Object.fromEntries([
      ...held.map((property): [string, Json] => [property.name, fullValue(property.schema, here)]),
      ...lonePatterns(schema).filter((entry) => stands(entry.schema)).map((entry): [string, Json] => [entry.sample, fullValue(entry.schema, here)]),
      ...(judged === undefined || judged === false || !stands(judged) ? [] : [[undeclaredName(schema), fullValue(judged, here)] as [string, Json]]),
    ]);
  } else if (schema.type === "array" && !schema.uniqueItems && holds(schema.items, here)) {
    const size = Math.min(Math.max(2, schema.minItems ?? 0), schema.maxItems ?? 2);
    value = Array.from({ length: size }, () => fullValue(schema.items, here));
  }
  return value !== undefined && findViolation(schema, value) === null ? value : baseValue(schema, way);
}

/**
 * The lists of pairs that try each row of the decoding rule on `pairs`, which write a value with its array elements
 * under `[]`; `indexed` writes the same value with every element under its index. `root` says that the pairs are the
 * fields of a form body, where a name may be empty.
 */
function ruleVariants(pairs: Pair[], indexed: Pair[], root: boolean, values: { [field: string]: Json }): Pair[][] {
  const out: Pair[][] = [pairs, indexed, [...indexed].reverse()];
  const more = (...added: Pair[]): void => void out.push([...pairs, ...added]);
  const place = (steps: string[], length: number): string => `${steps[0]}${steps.slice(1, length).map((step) => `[${step}]`).join("")}`;
  let objectPlace: string | undefined;
  let arrayPlace: string | undefined;
  for (const [name] of indexed) {
    const steps = formSteps(name);
    for (let at = 1; at < steps.length; at += 1) {
      if (INDEX.test(steps[at] as string)) arrayPlace ??= place(steps, at);
      else objectPlace ??= place(steps, at);
    }
  }
  const [first] = indexed as [Pair, ...Pair[]];
  const again = (...added: Pair[]): void => void out.push([...indexed, ...added]);
  const bracketed = pairs.find(([name]) => formSteps(name).length > 1)?.[0];
  // A name outside the bracket form is one field, whatever it holds.
  if (bracketed !== undefined) more([`apitool]${bracketed}`, "1"]);
  if (bracketed !== undefined) more([`${bracketed}apitool`, "1"]);
  // A place that holds a text holds no property, one step down or two.
  again([`${first[0]}[apitool_x]`, "1"]);
  again([`${first[0]}[apitool_x][apitool_y]`, "1"]);
  // A place written twice.
  again(first);
  if (objectPlace !== undefined) {
    // Under an object, an index asks for an array, and a step with a leading zero or a letter is a property.
    for (const step of ["1", "10", "01", "1a"]) more([`${objectPlace}[${step}]`, "1"]);
  }
  // An object and an array at a place that the schemas leave out.
  const outside = objectPlace !== undefined ? `${objectPlace}[apitool_u]` : root ? "apitool_u" : undefined;
  if (outside !== undefined) more([`${outside}[apitool_v]`, "1"]);
  if (outside !== undefined) more([`${outside}[]`, "1"]);
  // Each object and each array as one JSON text under its name. Of the elements of an array, the first is written so.
  const whole = new Map<string, Json>();
  for (const [name] of indexed) {
    const steps = formSteps(name);
    let value = values[steps[0] as string] as Json;
    for (let at = 1; at < steps.length && (at === 1 || !/^[1-9]/.test(steps[at - 1] as string)); at += 1) {
      whole.set(place(steps, at), value);
      value = (value as { [step: string]: Json })[steps[at] as string] as Json;
    }
  }
  for (const [name, value] of whole) out.push([...indexed.filter(([other]) => !other.startsWith(`${name}[`)), [name, toText(value)]]);
  if (arrayPlace !== undefined) {
    // Under an array, a property asks for an object, and an index after a gap has no element before it.
    more([`${arrayPlace}[apitool_x]`, "1"]);
    more([`${arrayPlace}[99]`, "1"]);
    // `[]` after the elements under their indices is the next element: the last scalar element of the array takes it.
    const last = indexed.findLast(([name]) => name.startsWith(`${arrayPlace}[`) && formSteps(name).length === formSteps(arrayPlace).length + 1)?.[0];
    if (last !== undefined) out.push(indexed.map((pair): Pair => (pair[0] === last ? [`${arrayPlace}[]`, pair[1]] : pair)));
    const elements = whole.get(arrayPlace);
    if (last === undefined && Array.isArray(elements)) {
      // The last element of an array of objects or arrays takes `[]` as one JSON text.
      const own = `${arrayPlace}[${elements.length - 1}][`;
      out.push([...indexed.filter(([name]) => !name.startsWith(own)), [`${arrayPlace}[]`, toText(elements.at(-1))]]);
    }
  }
  if (root) {
    more(["", "1"]);
    more(["", "1"], ["", "2"]);
  }
  return out;
}

function reasonItems(reasons: string[]): string[] {
  return reasons.map((reason) => (reason.slice(reason.indexOf(":") + 1).split(/[.[]/)[0] as string));
}

/** `stem`, with "_" appended until no declared item of `location` has that name without regard to case. */
function unusedName(spec: Spec, location: "query" | "header", stem: string): string {
  let name = stem;
  while (spec.items.some((item) => item.location === location && asciiLower(item.name) === asciiLower(name))) name += "_";
  return name;
}

/**
 * The kind of each value a handler decodes from a request, and the callback that answers it: two requests of one
 * signature take the same path through a handler. A JSON body is read whole, so it counts as one value.
 */
function handlerSignature(spec: Spec, input: Json, response: string): string {
  const wide = (value: Json): boolean =>
    typeof value === "bigint" || (Array.isArray(value) ? value.some(wide) : isObject(value) && Object.values(value).some(wide));
  const kind = (value: Json): string => {
    if (value === null) return "null";
    if (typeof value === "bigint") return "wide";
    if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
    if (Array.isArray(value)) return `[${[...new Set(value.map(kind))].sort().join(",")}]`;
    if (isObject(value)) return `{${Object.entries(value).map(([name, inner]) => `${JSON.stringify(name)}:${kind(inner)}`).join(",")}}`;
    return typeof value;
  };
  const read = isObject(input) ? input : {};
  const parts = Object.entries(read).map(([location, value]) =>
    location === "body" && spec.requestContentType === undefined ? [location, value === null ? "null" : Array.isArray(value) ? "array" : typeof value, wide(value)] : [location, kind(value)],
  );
  return toText([response, ...parts]);
}

/**
 * The cases of the request case file, in the order of the plan: the first pattern of each handler signature that can be
 * sent, then the cases of the wire. The cases of the wire are derived from every pattern that can be sent.
 */
export function requestCases(spec: Spec, patterns: Pattern[]): RequestCase[] {
  const cases: RequestCase[] = [];
  // Every request sent or derived so far, the patterns that share a signature with a case included.
  const pool: Array<{ request: WireRequest; input: Json; response: string }> = [];
  const seen = new Set<string>();
  const pooled = new Set<string>();
  const signatures = new Set<string>();
  const add = (request: WireRequest, base64 = false, signed = false): void => {
    const key = toText([request, base64]);
    if (seen.has(key)) return;
    const input = decodeRequest(spec, request);
    const { response, status } = responseOf(spec, input);
    if (!pooled.has(key)) {
      pooled.add(key);
      pool.push({ request, input, response });
    }
    if (signed) {
      const signature = handlerSignature(spec, input, response);
      // A dropped pattern stays out of `seen`, so a case of the wire that sends the same request is still kept.
      if (signatures.has(signature)) return;
      signatures.add(signature);
    }
    seen.add(key);
    const id = `${spec.endpoint}/R${cases.length + 1}`;
    cases.push({
      id,
      request: structuredClone(request),
      ...(base64 ? { base64: true as const } : {}),
      status,
      response,
      ...(response === "accepted" ? { input } : {}),
    });
  };
  const derive = (from: WireRequest, change: (request: WireRequest) => void): WireRequest => {
    const request = structuredClone(from);
    change(request);
    return request;
  };

  for (const pattern of patterns) {
    const request = buildRequest(spec, pattern.input);
    if (request) add(request, false, true);
  }

  const base = pool.find((entry) => entry.response === "accepted")?.request;
  // Cases that follow the cases of the rules.
  const last: WireRequest[] = [];
  if (base) {
    const rejectedOnHeader = pool.find((entry) => {
      if (entry.response === "accepted") return false;
      const reasons = judgeInput(spec, entry.input);
      const names = reasonItems(reasons);
      const onHeader = (name: string): boolean => spec.items.some((item) => item.location === "header" && item.name === name);
      return reasons.length > 0 && names.every(onHeader) && names.some((name) => Object.hasOwn(entry.request.header, name));
    });
    if (rejectedOnHeader) {
      const names = reasonItems(judgeInput(spec, decodeRequest(spec, rejectedOnHeader.request)));
      const name = names.find((candidate) => Object.hasOwn(rejectedOnHeader.request.header, candidate)) as string;
      // A header name of the same length as a declared one, with its last character changed, names no declared header.
      const declared = spec.items.filter((item) => item.location === "header").map((item) => asciiLower(item.name));
      const other = ["x", "y", "z"].map((letter) => name.slice(0, -1) + letter).find((candidate) => !declared.includes(asciiLower(candidate)));
      if (other !== undefined) {
        last.push(derive(rejectedOnHeader.request, (request) => void (request.header = Object.fromEntries(Object.entries(request.header).map(([key, text]) => [key === name ? other : key, text])))));
      }
      for (const renamed of [asciiUpper(name), asciiLower(name)]) {
        add(
          derive(rejectedOnHeader.request, (request) => {
            request.header = Object.fromEntries(Object.entries(request.header).map(([key, text]) => [key === name ? renamed : key, text]));
          }),
        );
      }
    }

    const wire = (item: Item, text: string): WireRequest => withText(base, item, text);
    const outsideBody = spec.items.filter((item) => item.location !== "body");
    const typed = outsideBody.find((item) => item.schema.type !== "string");
    if (typed) {
      add(wire(typed, "abc"));
      add(wire(typed, '"1"'));
    }
    // An integer that no double holds, as the text of a number item: a reader that keeps every digit for the integers of 64 bits hands it over as such an integer.
    const wide = spec.items.some((item) => schemasOf(item.schema).some(isInt64));
    const float = wide ? outsideBody.find((item) => item.schema.type === "number") : undefined;
    if (float) {
      add(wire(float, "9007199254740993"));
      // A number with a fraction is no integer text, so a reader that keeps every digit leaves it as a number.
      add(wire(float, "1.5"));
    }
    // When the first typed item is required, its missing text and its text that is no JSON both give a rejected response, so an optional typed item carries the text `abc` too.
    const optionalTyped = typed?.required ? outsideBody.find((item) => item.schema.type !== "string" && !item.required) : undefined;
    if (optionalTyped) add(wire(optionalTyped, "abc"));
    const text = outsideBody.find((item) => item.schema.type === "string");
    if (text) add(wire(text, "1"));
    // The text of a string item that a reader of JSON would turn into another value: kept only where that gives another response.
    for (const item of outsideBody) {
      if (item.schema.type !== "string") continue;
      const location = item.location as "path" | "query" | "header" | "cookie";
      const carried = (request: WireRequest): string | string[] | undefined =>
        location === "cookie" ? cookieTexts(request).get(item.name) : Object.hasOwn(request[location], item.name) ? request[location][item.name] : undefined;
      const sampled = pool.find((entry) => entry.response === "accepted" && carried(entry.request) !== undefined);
      const sample = sampled && carried(sampled.request);
      for (const candidate of [sample === undefined ? undefined : toText(sample), "1"]) {
        if (candidate === undefined) continue;
        const request = wire(item, candidate);
        const input = decodeRequest(spec, request) as { [location: string]: { [name: string]: Json } };
        const asJson = structuredClone(input);
        (asJson[location] as { [name: string]: Json })[item.name] = fromText(candidate) as Json;
        if (responseOf(spec, asJson).response !== responseOf(spec, input).response) add(request);
      }
    }
    if (spec.locations.includes("query")) {
      add(derive(base, (request) => void (request.query[unusedName(spec, "query", "apitool_unknown")] = "abc")));
    }
    if (spec.locations.includes("header")) {
      add(derive(base, (request) => void (request.header[unusedName(spec, "header", "X-Apitool-Unknown")] = "abc")));
    }
    // The forms of the `Cookie` header, on the first of the accepted requests that carry the most cookies.
    const sent = pool.filter((entry) => entry.response === "accepted").map((entry) => entry.request);
    const most = Math.max(...sent.map((request) => cookieTexts(request).size));
    const cookied = spec.locations.includes("cookie") ? sent.find((request) => cookieTexts(request).size === most) : undefined;
    if (cookied) {
      const put = (text: string | undefined, name = COOKIE): WireRequest =>
        derive(cookied, (request) => {
          delete request.header[COOKIE];
          if (text !== undefined) request.header[name] = text;
        });
      const parts = [...cookieTexts(cookied)].map((pair) => pair.join("="));
      const [first] = [...cookieTexts(cookied)];
      if (first !== undefined) {
        const [name, text] = first;
        const others = parts.slice(1);
        add(put(parts.join("; "), asciiLower(COOKIE)));
        // No space after ";", spaces and tabs around the parts, and empty parts.
        add(put(parts.join(";")));
        add(put(` ${parts.join(" ;\t")}\t`));
        add(put(`;${parts.join(";;")};`));
        // More than one space or tab around a part, and spaces inside a text.
        add(put(`  \t ${parts.join(" \t ; \t ")} \t  `));
        add(put([`${name}=${text} ${text}`, ...others].join("; ")));
        // A part without "=" holds no cookie, and leaves the cookie of its name as it is.
        add(put([...parts, "apitool"].join("; ")));
        add(put([name, ...others].join("; ")));
        add(put([...parts, name].join("; ")));
        // Another header before the one that holds the cookies.
        add(derive(put(parts.join("; ")), (request) => void (request.header = { [unusedName(spec, "header", "X-Apitool-Unknown")]: "abc", ...request.header })));
        // The last text of a name that the header repeats.
        add(put([`${name}=apitool_x`, ...parts].join("; ")));
        add(put([...parts, `${name}=apitool_x`].join("; ")));
        // The text after the first "=", with quotes and a percent sequence as they are.
        add(put([`${name}=${text}=`, ...others].join("; ")));
        add(put([`${name}="${text}"`, ...others].join("; ")));
        add(put([`${name}=${text}%41`, ...others].join("; ")));
        // A header name of the length of `Cookie` that is another name holds no cookie.
        add(put(parts.join("; "), `${COOKIE.slice(0, -1)}z`));
        // A name in another case is another cookie.
        const recased = [asciiUpper(name), asciiLower(name)].find((other) => other !== name);
        if (recased !== undefined) add(put([`${recased}=${text}`, ...others].join("; ")));
        // A vertical tab or a letter before the name of the first part.
        add(put([`\u000b${name}=${text}`, ...others].join("; ")));
        add(put([`X${name}=${text}`, ...others].join("; ")));
      }
      add(put(undefined));
      add(put(""));
      // A text that is no JSON for a cookie of another type than string.
      const typedCookie = spec.items.find((item) => item.location === "cookie" && item.schema.type !== "string");
      if (typedCookie) add(withText(cookied, typedCookie, "abc"));
    }
    if (spec.locations.includes("body")) {
      for (const body of [null, "", "{", "[]"]) {
        add(
          derive(base, (request) => {
            delete request.bytes;
            request.body = body;
          }),
        );
      }
      if (base.body !== null && !base.bytes) add(base, true);
    }
    for (const item of spec.items) {
      // An empty text, which the style csv reads as an empty array.
      if (item.style === "csv") add(wire(item, ""));
      // A place written twice, which the decoding rule cannot read.
      if (item.style === "deepObject") add(derive(base, (request) => void (request.query[`${item.name}[apitool_x]`] = ["1", "1"])));
      // The text `null` under the name of the item, which the decoding rule reads as JSON.
      if (item.style === "deepObject" && item.schema.nullable === true) {
        add(
          derive(base, (request) => {
            dropItem(request.query, item.name);
            request.query[item.name] = "null";
          }),
        );
      }
    }
    const accepts = (request: WireRequest): boolean => responseOf(spec, decodeRequest(spec, request)).response === "accepted";
    for (const item of spec.items) {
      if (item.style !== "deepObject") continue;
      const put = (pairs: Pair[]): WireRequest =>
        derive(base, (request) => {
          dropItem(request.query, item.name);
          for (const [name, text] of pairs) addQuery(request.query, name, text);
        });
      // The rows of the decoding rule, on a value that holds each place of the item where the request stays accepted with it.
      const value = [fullValue(item.schema), baseValue(item.schema)].find((candidate) => {
        const pairs = writePairs(item.name, candidate);
        return pairs !== undefined && accepts(put(pairs));
      });
      if (value === undefined) continue;
      for (const pairs of ruleVariants(writePairs(item.name, value) as Pair[], writePairs(item.name, value, true) as Pair[], false, { [item.name]: value })) add(put(pairs));
    }
    const fields = (decodeRequest(spec, base) as { body?: Json }).body;
    if (spec.requestContentType === FORM_TYPE && typeof base.body === "string" && isObject(fields)) {
      const full = Object.fromEntries(spec.items.filter((item) => item.location === "body").map((item): [string, Json] => [item.name, fullValue(item.schema)]));
      const written = (body: Json, indexed: boolean): Pair[] | undefined => {
        const text = formBody(body, indexed);
        return text === undefined ? undefined : formPairs(text);
      };
      const put = (pairs: Pair[]): WireRequest => derive(base, (request) => void (request.body = formText(pairs)));
      // The rows of the decoding rule, on a body that holds each place of the items where the request stays accepted with it.
      const body = [full, fields].find((candidate) => {
        const pairs = written(candidate, false);
        return pairs !== undefined && pairs.length > 0 && accepts(put(pairs));
      });
      if (body !== undefined) {
        const pairs = written(body, false) as Pair[];
        for (const variant of ruleVariants(pairs, written(body, true) as Pair[], true, body)) add(put(variant));
        // Two empty parts between pairs, which hold no field.
        add(derive(base, (request) => void (request.body = formText(pairs).replace("&", "&&&"))));
        // A part without "=" is a field with the empty text: the first field whose name has no brackets is written so.
        const texts = spec.items.filter((item) => item.location === "body" && item.schema.type === "string").map((item) => item.name);
        const plain = pairs.find(([name]) => texts.includes(name)) ?? pairs.find(([name]) => formSteps(name).length === 1);
        if (plain) add(derive(base, (request) => void (request.body = formText(pairs.filter((pair) => pair !== plain).concat([[plain[0], ""]])).slice(0, -1))));
      }
      const indexed = formBody(fields, true);
      if (indexed !== undefined) add(derive(base, (request) => void (request.body = indexed)));
      const text = spec.items.find((item) => item.location === "body" && item.schema.type === "string");
      const spaced = text && formBody({ ...fields, [text.name]: "a b\u00e9" });
      // A space written as "+", beside a character outside ASCII written as a percent sequence.
      if (spaced !== undefined) add(derive(base, (request) => void (request.body = spaced.replace("a%20b", "a+b"))));
      // Bodies that the decoding rule cannot read: a broken percent sequence, a field written twice, an index after a gap and a field of two kinds.
      for (const broken of ["apitool_x=%zz", "apitool_x=1&apitool_x=2", "apitool_x[1]=a", "apitool_x[a]=1&apitool_x[]=2"]) {
        add(derive(base, (request) => void (request.body = `${base.body}&${broken}`)));
      }
    }
  }

  if (base && spec.requestContentType === BINARY_TYPE) {
    // A body sent as text, whose bytes are those of the text in UTF-8.
    const text = derive(base, (request) => putBytes(request, toBytes("aé")));
    add(text);
    add(text, true);
    // A header whose name has the length of a declared name and another letter at the end is no declared header.
    const declared = spec.items.filter((item) => item.location === "header").map((item) => asciiLower(item.name));
    for (const item of spec.items.filter((entry) => entry.location === "header")) {
      const other = ["x", "y", "z"].map((letter) => item.name.slice(0, -1) + letter).find((candidate) => !declared.includes(asciiLower(candidate)));
      if (other !== undefined) add(derive(base, (request) => void (request.header[other] = "abc")));
    }
  }
  if (base && spec.requestContentType === MULTIPART_TYPE) {
    const sent = multipartCases(spec, base);
    for (const request of sent) add(request);
    // Bodies of text, which a platform may deliver as they are or as Base64 text: the last of the requests where it is text, and a body without a part.
    const text = sent.at(-1);
    if (text && !text.bytes) add(text, true);
    add(derive(base, (request) => putBytes(request, multipartBody([]))), true);
  }

  for (const rule of spec.rules) {
    if (!rule.response) continue;
    const pattern = patterns.find((candidate) => {
      const reasons = judgeInput(spec, candidate.input);
      return reasons.length === 1 && reasons[0] === `rule:${rule.id}`;
    });
    if (!pattern || !isObject(pattern.input) || buildRequest(spec, pattern.input) === undefined) continue;
    const input = structuredClone(pattern.input);
    const required = spec.items.find((item) => {
      const container = input[item.location];
      return item.required && isObject(container) && Object.hasOwn(container, item.name);
    });
    if (required) {
      delete (input[required.location] as { [name: string]: Json })[required.name];
      const request = buildRequest(spec, input);
      if (request) add(request);
    }
    // The rule pattern with the value of another pattern that breaks one schema keyword: the input breaks the rule besides, so it gets the rejected response.
    const keywords = new Set<string>();
    for (const other of patterns) {
      const reasons = judgeInput(spec, other.input);
      const keyword = reasons[0]?.split(":")[0] as string;
      if (reasons.length !== 1 || ["type", "required", "rule"].includes(keyword) || keywords.has(keyword) || !isObject(other.input)) continue;
      const item = spec.items.find((candidate) => candidate.name === reasonItems(reasons)[0]);
      const value = item && isObject(other.input[item.location]) ? (other.input[item.location] as { [name: string]: Json })[item.name] : undefined;
      const container = item && pattern.input[item.location];
      if (!item || value === undefined || !isObject(container)) continue;
      const mixed = structuredClone(pattern.input);
      (mixed[item.location] as { [name: string]: Json })[item.name] = value;
      const mixedReasons = judgeInput(spec, mixed);
      const request = buildRequest(spec, mixed);
      if (request && mixedReasons.includes(`rule:${rule.id}`) && !mixedReasons.every((reason) => reason.startsWith("rule:"))) {
        keywords.add(keyword);
        last.push(request);
      }
    }
  }
  const baseBody = base?.body;
  if (base && typeof baseBody === "string" && !base.bytes) {
    // U+FEFF before the body lies outside the white space of JSON, so the text fails to parse.
    last.push(derive(base, (request) => void (request.body = `﻿${baseBody}`)));
  }
  for (const request of last) add(request);
  if (base && hasReplies(spec)) {
    // The callback of an accepted input may answer with the response for a rejected input as well.
    const selected = [{ name: "rejected", status: spec.output.rejected.status }, ...spec.output.others];
    for (const { name, status } of selected) {
      cases.push({
        id: `${spec.endpoint}/R${cases.length + 1}`,
        request: structuredClone(base),
        status: status === "default" ? givenStatus(spec) : status,
        response: "accepted",
        select: name,
        input: decodeRequest(spec, base),
      });
    }
  }
  return cases;
}

/** The requests that show each row of the reading of a multipart body, on the accepted request `base`. */
function multipartCases(spec: Spec, base: WireRequest): WireRequest[] {
  const send = (parts: Part[], from = base): WireRequest => {
    const request = structuredClone(from);
    putBytes(request, multipartBody(parts));
    return request;
  };
  const accepts = (request: WireRequest): boolean => responseOf(spec, decodeRequest(spec, request)).response === "accepted";
  const fields = (decodeRequest(spec, base) as { body?: Json }).body as Json;
  const full = Object.fromEntries(spec.items.filter((item) => item.location === "body").map((item): [string, Json] => [item.name, fullValue(item.schema)]));
  // A body that holds a part of each item, where the request stays accepted with it.
  const parts = [full, fields].map((body) => fieldParts(spec, body)).find((candidate) => candidate !== undefined && candidate.length > 0 && accepts(send(candidate)));
  if (parts === undefined) return [];
  const isFile = (part: Part): boolean => part.head.includes("filename=");
  const whole = send(parts);
  const out: WireRequest[] = [whole];

  // The header of the content type: its name and its type without regard to case, the parameters around the boundary, and texts without a boundary of the body.
  const typed = (text: string | undefined, name = CONTENT_TYPE): WireRequest => {
    const request = structuredClone(whole);
    delete request.header[CONTENT_TYPE];
    if (text !== undefined) request.header[name] = text;
    return request;
  };
  out.push(typed(`${MULTIPART_TYPE}; boundary=${BOUNDARY}`, asciiLower(CONTENT_TYPE)), typed(undefined));
  const crowded = structuredClone(whole);
  crowded.header = { [unusedName(spec, "header", "X-Apitool-Unknown")]: "abc", ...crowded.header };
  out.push(crowded);
  for (const text of [
    `Multipart/Form-Data; Boundary=${BOUNDARY}`,
    `${MULTIPART_TYPE}; boundary="${BOUNDARY}"`,
    `${MULTIPART_TYPE};charset=utf-8;boundary=${BOUNDARY} ; apitool=x`,
    `${MULTIPART_TYPE} ;\tboundary=${BOUNDARY}`,
    MULTIPART_TYPE,
    `${MULTIPART_TYPE}; boundary=`,
    `${MULTIPART_TYPE}; boundary=""`,
    `${MULTIPART_TYPE}; boundary="`,
    `${MULTIPART_TYPE}; xboundary=${BOUNDARY}`,
    `${MULTIPART_TYPE}x; boundary=${BOUNDARY}`,
    `application/json; boundary=${BOUNDARY}`,
    `${MULTIPART_TYPE}; boundary=${BOUNDARY.slice(0, -1)}`,
    `${MULTIPART_TYPE}; boundary=${BOUNDARY}x`,
    `  \t ${MULTIPART_TYPE} \t ;  \t boundary=${BOUNDARY} \t  `,
    // A vertical tab or a letter at an end of a piece of the value.
    `${MULTIPART_TYPE};\u000bboundary=${BOUNDARY}`,
    `X${MULTIPART_TYPE}; boundary=${BOUNDARY}`,
    `${MULTIPART_TYPE}; Xboundary=${BOUNDARY}`,
    `${MULTIPART_TYPE}; boundary=${BOUNDARY}X`,
  ]) {
    out.push(typed(text));
  }
  // A header of the name of the content type with another letter at the end is no content type, and a header text with another letter at the end of the type or of the parameter holds no boundary.
  out.push(typed(`${MULTIPART_TYPE}; boundary=${BOUNDARY}`, `${CONTENT_TYPE.slice(0, -1)}f`));
  for (const text of [`${MULTIPART_TYPE.slice(0, -1)}b; boundary=${BOUNDARY}`, `${MULTIPART_TYPE}; boundarx=${BOUNDARY}`, `MULTIPART/FORM-DATA; BOUNDARY=${BOUNDARY}`, `${MULTIPART_TYPE}; boundary=; boundary=${BOUNDARY}`]) {
    out.push(typed(text));
  }
  // A body of an empty boundary under a header that names no boundary reads as no body.
  for (const text of [undefined, "application/json", MULTIPART_TYPE]) {
    const request = typed(text);
    putBytes(request, multipartBody(parts, ""));
    out.push(request);
  }
  // Boundaries with quotes and spaces: the quotes come off a boundary that starts and ends with one, and the boundary is empty only if its text is.
  for (const [text, boundary] of [['"a b"', "a b"], ['x"', 'x"'], ['"x', '"x'], ['""', '""'], ["", ""], ['x"y"', 'x"y"'], ['"a"b', '"a"b']] as const) {
    const request = structuredClone(whole);
    putBytes(request, multipartBody(parts, boundary));
    request.header[CONTENT_TYPE] = `${MULTIPART_TYPE}; boundary=${text}`;
    out.push(request);
  }

  // The lines of the boundary: text before the first and after the last, a body that ends without the last, and line ends of another kind.
  const raw = multipartBody(parts);
  const last = `--${BOUNDARY}--\r\n`;
  const body = (bytes: string): WireRequest => {
    const request = structuredClone(whole);
    putBytes(request, bytes);
    return request;
  };
  for (const bytes of [
    `apitool\r\n${raw}`,
    `apitool${raw}`,
    `${raw}apitool`,
    raw.slice(0, -2),
    raw.slice(0, -last.length),
    `${raw.slice(0, -last.length)}--${BOUNDARY}\r\n`,
    raw.replaceAll("\r\n", "\n"),
    raw.replace(`--${BOUNDARY}\r\n`, `--${BOUNDARY} \r\n`),
    // Two characters in place of the line end after the boundary line.
    raw.replace(`--${BOUNDARY}\r\n`, `--${BOUNDARY}xx`),
  ]) {
    out.push(body(bytes));
  }

  // The headers and the content of one part: the first part of text, else the first part.
  const at = Math.max(0, parts.findIndex((part) => !isFile(part)));
  const chosen = parts[at] as Part;
  const swapped = (part: Part): WireRequest => send(parts.map((other, index) => (index === at ? part : other)));
  const lines = chosen.head.split("\r\n");
  const line = lines[0] as string;
  const value = line.slice(line.indexOf(":") + 2);
  const quoted = value.split("; ")[1] as string;
  const name = quoted.slice('name="'.length, -1);
  for (const head of [
    [`content-disposition: ${value}`, ...lines.slice(1)],
    [`CONTENT-DISPOSITION:${value.replaceAll("; ", ";")}`, ...lines.slice(1)],
    [`Content-Disposition:\t${value.replaceAll("; ", " ;\t")} `, ...lines.slice(1)],
    ["Content-Type: text/plain", line],
    [line, "X-Apitool: x"],
    ["apitool", line],
    [`Content-Disposition: Form-Data; ${quoted}`],
    [`Content-Disposition: form-data; filename="apitool"; ${quoted}`],
    [`Content-Disposition: form-data; ${quoted}; filename="apitool"`],
    [`X-Content-Disposition: form-data; name="apitool_x"`, line],
    [`Content-Disposition: form-data; name="apitool_x"`, line],
    [`Content-Disposition: attachment; ${quoted}`],
    [`Content-Disposition: \t form-data \t ;  \t ${quoted} \t  `],
    [`Content-Disposition:\u000bform-data; ${quoted}`],
    [`Content-Disposition: Xform-data; ${quoted}`],
    [`Content-Disposition: form-dataX; ${quoted}`],
    [`Content-Disposition: form-data;\u000b${quoted}`],
    [`Content-Disposition: form-data; X${quoted}`],
    [`Content-Disposition: form-data; ${quoted}X`],
    ["Content-Disposition", line],
    [`Content-Disposition: form-data; name="${name}x`],
    [`Content-Disposition: form-data; name=x${name}"`],
    ["Content-Disposition: form-data"],
    [`Content-Disposition: form-data; name=${name}`],
    [`Content-Disposition: form-data; name="${name}`],
    ['Content-Disposition: form-data; name="'],
    [`Content-Disposition: form-data; NAME="${name}"`],
    [`Content-Disposition: form-data; x${quoted}`],
    ['Content-Disposition: form-data; name="ÿ"'],
    ["Content-Type: text/plain"],
    [`Content-Dispositiom: ${value}`],
    [`Content-Disposition: form-datb; ${quoted}`],
    [`CONTENT-DISPOSITION: FORM-DATA; ${quoted}`],
    [""],
  ]) {
    out.push(swapped({ head: head.join("\r\n"), content: chosen.content }));
  }
  // One more piece in four forms: a part without a disposition whose content is the head of a part, a piece without an empty line after its head, with and without a letter at its end, and a part whose name starts with a colon.
  const extra = partHead("apitool_x");
  out.push(
    send([...parts, { head: "Content-Type: text/plain", content: extra }]),
    body(`${raw.slice(0, -last.length)}--${BOUNDARY}\r\n${extra}Z\r\n${last}`),
    body(`${raw.slice(0, -last.length)}--${BOUNDARY}\r\n${extra}\r\n${last}`),
    send([...parts, { head: `Content-Disposition: form-data; name=":${name}"`, content: "a" }]),
  );
  // A part that names no item, for each way a part can lack a name: the reading refuses the body whatever the other parts hold.
  for (const head of ['Content-Disposition: attachment; name="apitool_x"', "Content-Disposition: form-data", "Content-Disposition: form-data; apitool=x", 'Content-Disposition: form-data; name="apitool_x', 'Content-Disposition: form-data; name=apitool_x"']) {
    out.push(send([...parts, { head, content: "a" }]));
  }
  // Content that is no UTF-8 text, in each part of text.
  for (const part of parts) {
    if (!isFile(part)) out.push(send(parts.map((other) => (other === part ? { head: part.head, content: "ÿ" } : other))));
  }
  for (const content of ["", `${chosen.content}\r\n`, `${chosen.content}\r\n--`, `a--${BOUNDARY}`, "ÿ", toBytes("aé"), toBytes("﻿a"), "abc", '"1"', "1", "a\r\n\r\na"]) {
    out.push(swapped({ head: chosen.head, content }));
  }

  // A text that is no JSON in the part of an item of another type than string.
  const typedPart = parts.find((part) => {
    const item = spec.items.find((candidate) => candidate.location === "body" && candidate.name === partName(part.head));
    return item !== undefined && partSchema(item).type !== "string";
  });
  if (typedPart) {
    out.push(send(parts.map((other) => (other === typedPart ? { head: other.head, content: "abc" } : other))));
    // A second empty line, inside the content of the part.
    out.push(send(parts.map((other) => (other === typedPart ? { head: other.head, content: `${other.content}\r\n\r\n${other.content}` } : other))));
  }

  // A constant that JSON lacks, in a key of an object part that the schema leaves out.
  const objectPart = parts.find((part) => {
    const item = spec.items.find((candidate) => candidate.location === "body" && candidate.name === partName(part.head));
    return item !== undefined && partSchema(item).type === "object" && part.content.startsWith("{");
  });
  if (objectPart) {
    const rest = objectPart.content.slice(1);
    const content = `{"apitool_extra":NaN${rest.trimStart().startsWith("}") ? "" : ","}${rest}`;
    out.push(send(parts.map((other) => (other === objectPart ? { head: other.head, content } : other))));
  }

  // Parts of other names, which the reading leaves out, and a second part of each item.
  out.push(send([...parts, { head: partHead("apitool_x"), content: "ÿ" }]), send([{ head: partHead(""), content: "a" }, ...parts]));
  const recased = [asciiUpper(name), asciiLower(name)].find((other) => other !== name);
  if (recased !== undefined) out.push(swapped({ head: chosen.head.replace(quoted, `name="${recased}"`), content: chosen.content }));
  for (const part of parts) {
    if (parts.find((other) => other.head === part.head) === part) out.push(send([...parts, part]));
  }
  // A part beside the others whose name is one quote, and a boundary of one quote.
  out.push(send([...parts, { head: 'Content-Disposition: form-data; name="', content: "a" }]));
  const marked = structuredClone(whole);
  putBytes(marked, multipartBody(parts, '"'));
  marked.header[CONTENT_TYPE] = `${MULTIPART_TYPE}; boundary="`;
  out.push(marked);
  // Each file with a content of text, so that the body is text.
  const texts = send(parts.map((part) => (isFile(part) ? { head: part.head, content: "a" } : part)));
  out.push(texts);
  return out;
}

/** The status a case gives for the response with the status `default`: the first from 500 on that no response of `output` has. */
function givenStatus(spec: Spec): number {
  const taken = new Set<number | "default">([spec.output.accepted.status, spec.output.rejected.status, ...spec.output.others.map((other) => other.status)]);
  let status = 500;
  while (taken.has(status)) status += 1;
  return status;
}

function typeSample(schema: Schema): Json {
  switch (schema.type) {
    case "any":
    case "string":
      return "";
    case "integer":
    case "number":
      return 0;
    case "boolean":
      return false;
    case "array":
      return [];
    case "object":
      return {};
    case "anyOf":
    case "oneOf":
      return typeSample(schema.members[0] as Schema);
  }
}

/** Whether a handler writes a value of `schema` in a form of its own: null under a required key, or the keys of a map or of a pattern. */
function hasWrittenForm(schema: Schema, required = false, seen: ReadonlySet<Schema> = new Set()): boolean {
  if (required && (schema.nullable === true || schema.type === "any")) return true;
  // A schema above itself adds no form to the ones its first visit finds.
  if (seen.has(schema)) return false;
  const here = new Set([...seen, schema]);
  if (schema.type === "array") return hasWrittenForm(schema.items, false, here);
  if (schema.type !== "object") return false;
  if ((schema.additionalProperties !== undefined && schema.additionalProperties !== false) || schema.patternProperties !== undefined) return true;
  return schema.properties.some((property) => hasWrittenForm(property.schema, schema.required.includes(property.name), here));
}

/**
 * A value of `schema` that shows each written form: null under a required nullable key and one key in a map.
 * `undefined` when a part has no valid value.
 */
function writtenSample(schema: Schema, required = false, way: Way = NO_WAY): Json | undefined {
  if (required && (schema.nullable === true || schema.type === "any")) return null;
  const here = enter(way, schema);
  if (schema.type === "array" && hasWrittenForm(schema.items) && holds(schema.items, here)) {
    const element = writtenSample(schema.items, false, here);
    return element === undefined ? undefined : [element];
  }
  if (schema.type !== "object") return validBase(schema, way);
  const value: { [key: string]: Json } = {};
  for (const property of schema.properties) {
    const needed = schema.required.includes(property.name);
    if (!needed && !(hasWrittenForm(property.schema) && holds(property.schema, here))) continue;
    const inner = writtenSample(property.schema, needed, here);
    if (inner === undefined) return undefined;
    value[property.name] = inner;
  }
  const judged = schema.additionalProperties;
  const keyed = [
    ...lonePatterns(schema).map((entry): [string, Schema] => [entry.sample, entry.schema]),
    ...(judged === undefined || judged === false ? [] : [[undeclaredName(schema), judged] as [string, Schema]]),
  ];
  for (const [name, judging] of keyed) {
    if (!holds(judging, here)) continue;
    const inner = writtenSample(judging, false, here);
    if (inner === undefined) return undefined;
    value[name] = inner;
  }
  return value;
}

/** One sample body for each response the spec defines with a body: a JSON value, the text of a text response, or the Base64 text of the bytes of a binary one. */
function sampleResponses(spec: Spec): { [name: string]: Json } {
  const rows = outputRows(spec);
  const out: { [name: string]: Json } = {};
  for (const { target, def } of responsesOf(spec)) {
    const schema = def.schema;
    if (schema === undefined) continue;
    if (bodyForm(def) === "binary") {
      out[target] = BINARY_SAMPLE;
      continue;
    }
    const written = hasWrittenForm(schema) ? writtenSample(schema) : undefined;
    const first = rows.find((row) => row.target === target && row.expected === "accept")?.value;
    out[target] = written !== undefined && findViolation(schema, written) === null ? written : (first ?? typeSample(schema));
  }
  return out;
}

/** One sample value for each header of each response that declares headers, as the callback gives it. */
function sampleHeaders(spec: Spec): { [name: string]: { [header: string]: Json } } {
  const out: { [name: string]: { [header: string]: Json } } = {};
  for (const { target, def } of responsesOf(spec)) {
    if (def.headers === undefined) continue;
    out[target] = Object.fromEntries(def.headers.map((header) => [header.name, validBase(header.schema) ?? typeSample(header.schema)]));
  }
  return out;
}

/** The content of a `<endpoint>.requests.json` file. The key `headers` is present for a spec with response headers. */
export function requestsJson(spec: Spec, patterns: Pattern[]): string {
  const headers = sampleHeaders(spec);
  const file = { responses: sampleResponses(spec), ...(Object.keys(headers).length > 0 ? { headers } : {}), cases: requestCases(spec, patterns) };
  return `${toText(file, 2)}\n`;
}
