import { fieldText, formSteps, formText, type Pair, writePairs } from "./forms.js";
import { toText } from "./json.js";
import { isWellFormed } from "./judge.js";
import { BOUNDARY, CONTENT_TYPE, COOKIE, COOKIE_TEXT, cookieTexts, fromBase64, HEADER_NAME, HEADER_TEXT, isObject, putBytes, toBytes, type WireRequest } from "./requests.js";
import { BINARY_TYPE, isBinary, type Item, type Json, MULTIPART_TYPE, partSchema, type Spec } from "./schema.js";

/** One part of a multipart body: the lines of its headers and its content, with one character for each byte. */
export interface Part {
  head: string;
  content: string;
}

/** The bytes of a multipart body with `parts`, one character each. */
export const multipartBody = (parts: Part[], boundary = BOUNDARY): string => `${parts.map((part) => `--${boundary}\r\n${part.head}\r\n\r\n${part.content}\r\n`).join("")}--${boundary}--\r\n`;

/** The lines of the headers of a part named `name`; a part of bytes is written as a file. */
export const partHead = (name: string, file = false): string =>
  `Content-Disposition: form-data; name="${toBytes(name)}"${file ? `; filename="${toBytes(name)}"\r\nContent-Type: ${BINARY_TYPE}` : ""}`;

/** The parts that carry the fields `body` of a multipart body, or `undefined` where no part can carry a name or a value. */
export function fieldParts(spec: Spec, body: Json): Part[] | undefined {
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

/** Adds `text` under `name` in `query`. A name that the query repeats has its texts as a list, and with `listed` a first text is a list too. */
export function addQuery(query: WireRequest["query"], name: string, text: string, listed = false): void {
  const earlier = query[name];
  query[name] = earlier === undefined ? (listed ? [text] : text) : [...(typeof earlier === "string" ? [earlier] : earlier), text];
}

/** Removes the pairs of the item `item` from `query`. */
export function dropItem(query: WireRequest["query"], item: string): void {
  for (const name of Object.keys(query)) if (formSteps(name)[0] === item) delete query[name];
}

/** `request` with `text` as the text of the item `item`, which stands outside the body. */
export function withText(request: WireRequest, item: Item, text: string): WireRequest {
  const out = structuredClone(request);
  if (item.location === "cookie") {
    const pairs = [...cookieTexts(request)].filter(([name]) => name !== item.name);
    out.header[COOKIE] = [...pairs, [item.name, text]].map((pair) => pair.join("=")).join("; ");
  } else {
    out[item.location as "path" | "query" | "header"][item.name] = text;
  }
  return out;
}

/** The request that carries `input`, or `undefined` when no HTTP request can carry it. */
export function buildRequest(spec: Spec, input: Json): WireRequest | undefined {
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
  return texts.some((text) => text.includes(",") || text === "") ? undefined : [[item.name, texts.join(",")]];
}

/** The form text of the body `body`, or `undefined` for a body without a form text. With `indexed`, every array element takes its index. */
export function formBody(body: Json, indexed = false): string | undefined {
  if (!isObject(body)) return undefined;
  const pairs: Pair[] = [];
  for (const [field, value] of Object.entries(body)) {
    const own = formSteps(field).length === 1 && !/[[\]]/.test(field) ? writePairs(field, value, indexed) : undefined;
    if (!own || own.some((pair) => !pair.every(isWellFormed))) return undefined;
    pairs.push(...own);
  }
  return formText(pairs);
}
