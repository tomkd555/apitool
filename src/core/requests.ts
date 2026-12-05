import type { ErrorItem } from "./errors.js";
import { findViolation, isWellFormed, judgeInput } from "./judge.js";
import { outputRows, validBase } from "./matrix.js";
import type { Pattern } from "./patterns.js";
import { hasReplies, type Item, type Json, type Platform, responsesOf, type Schema, type Spec } from "./schema.js";
import { undeclaredName } from "./values.js";

/** The text a request carries, by location. `body` is the decoded text, or `null` for a request without a body. */
export interface WireRequest {
  path: { [name: string]: string };
  query: { [name: string]: string };
  header: { [name: string]: string };
  body: string | null;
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
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const HEADER_TEXT = /^[!-~](?:[!-~ ]*[!-~])?$/;

const asciiLower = (text: string): string => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
const asciiUpper = (text: string): string => text.replace(/[a-z]/g, (letter) => letter.toUpperCase());

function isObject(value: unknown): value is { [key: string]: Json } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The findings that keep a spec from having a handler for `platform`, one `spec_format` error each, without a line. */
export function handlerProblems(spec: Spec, platform: Platform): ErrorItem[] {
  const problems: ErrorItem[] = [];
  if (platform === "azure-functions") {
    if (spec.method === "TRACE") {
      problems.push({ code: "spec_format", message: "Write a method other than TRACE for an Azure Functions handler.", location: "method" });
    }
    if ((spec.method === "GET" || spec.method === "HEAD") && spec.locations.includes("body")) {
      problems.push({ code: "spec_format", message: 'Leave "body" out of a GET or HEAD endpoint for an Azure Functions handler.', location: "input.body" });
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
    return { ok: true, value: JSON.parse(text) as Json };
  } catch {
    return { ok: false };
  }
}

/**
 * The validator input a handler builds from `request`. A body marked Base64 is already decoded in `request`.
 * An item takes the text as received when its schema type is string, else the text read as JSON, else the text.
 */
export function decodeRequest(spec: Spec, request: WireRequest): Json {
  const input: { [location: string]: Json } = {};
  for (const location of spec.locations) {
    if (location === "body") {
      if (request.body === null || request.body === "") {
        input.body = {};
      } else {
        const parsed = parseJson(request.body);
        if (parsed.ok) input.body = parsed.value;
      }
      continue;
    }
    const received = request[location];
    const container: { [name: string]: Json } = {};
    for (const item of spec.items) {
      if (item.location !== location) continue;
      const key = location === "header" ? Object.keys(received).find((name) => asciiLower(name) === asciiLower(item.name)) : item.name;
      if (key === undefined || !Object.hasOwn(received, key)) continue;
      const text = received[key] as string;
      const parsed = item.schema.type === "string" ? { ok: false as const } : parseJson(text);
      container[item.name] = parsed.ok ? parsed.value : text;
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
      const text = item?.schema.type === "string" && typeof value === "string" ? value : JSON.stringify(value);
      if (!isWellFormed(name) || !isWellFormed(text)) return undefined;
      if (location === "header" && !(HEADER_NAME.test(name) && HEADER_TEXT.test(text))) return undefined;
      request[location][name] = text;
    }
  }
  if (spec.locations.includes("body") && Object.hasOwn(input, "body")) request.body = JSON.stringify(input.body);
  return request;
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

/** The cases of the request case file, in the order of the plan: the patterns that can be sent, then the cases of the wire. */
export function requestCases(spec: Spec, patterns: Pattern[]): RequestCase[] {
  const cases: RequestCase[] = [];
  const seen = new Set<string>();
  const add = (request: WireRequest, base64 = false): void => {
    const key = JSON.stringify([request, base64]);
    if (seen.has(key)) return;
    seen.add(key);
    const input = decodeRequest(spec, request);
    const { response, status } = responseOf(spec, input);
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
    if (request) add(request);
  }

  const base = cases.find((entry) => entry.response === "accepted")?.request;
  // Cases that follow the cases of the rules.
  const last: WireRequest[] = [];
  if (base) {
    const rejectedOnHeader = cases.find((entry) => {
      if (entry.response === "accepted") return false;
      const reasons = judgeInput(spec, decodeRequest(spec, entry.request));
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

    const wire = (item: Item, text: string): WireRequest => derive(base, (request) => void (request[item.location as "path" | "query" | "header"][item.name] = text));
    const outsideBody = spec.items.filter((item) => item.location !== "body");
    const typed = outsideBody.find((item) => item.schema.type !== "string");
    if (typed) {
      add(wire(typed, "abc"));
      add(wire(typed, '"1"'));
    }
    // When the first typed item is required, its missing text and its text that is no JSON both give a rejected response, so an optional typed item carries the text `abc` too.
    const optionalTyped = typed?.required ? outsideBody.find((item) => item.schema.type !== "string" && !item.required) : undefined;
    if (optionalTyped) add(wire(optionalTyped, "abc"));
    const text = outsideBody.find((item) => item.schema.type === "string");
    if (text) add(wire(text, "1"));
    // The text of a string item that a reader of JSON would turn into another value: kept only where that gives another response.
    for (const item of outsideBody) {
      if (item.schema.type !== "string") continue;
      const location = item.location as "path" | "query" | "header";
      const accepted = cases.find((entry) => entry.response === "accepted" && Object.hasOwn(entry.request[location], item.name));
      const sample = accepted?.request[location][item.name];
      for (const candidate of [sample === undefined ? undefined : JSON.stringify(sample), "1"]) {
        if (candidate === undefined) continue;
        const request = wire(item, candidate);
        const input = decodeRequest(spec, request) as { [location: string]: { [name: string]: Json } };
        const asJson = structuredClone(input);
        (asJson[location] as { [name: string]: Json })[item.name] = JSON.parse(candidate) as Json;
        if (responseOf(spec, asJson).response !== responseOf(spec, input).response) add(request);
      }
    }
    if (spec.locations.includes("query")) {
      add(derive(base, (request) => void (request.query[unusedName(spec, "query", "apitool_unknown")] = "abc")));
    }
    if (spec.locations.includes("header")) {
      add(derive(base, (request) => void (request.header[unusedName(spec, "header", "X-Apitool-Unknown")] = "abc")));
    }
    if (spec.locations.includes("body")) {
      for (const body of [null, "", "{", "[]"]) add(derive(base, (request) => void (request.body = body)));
      if (base.body !== null) add(base, true);
    }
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
  if (base && typeof baseBody === "string") {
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
  }
}

/** Whether a handler writes a value of `schema` in a form of its own: null under a required key, or the keys of a map. */
function hasWrittenForm(schema: Schema, required = false): boolean {
  if (required && (schema.nullable === true || schema.type === "any")) return true;
  if (schema.type === "array") return hasWrittenForm(schema.items);
  if (schema.type !== "object") return false;
  if (schema.additionalProperties !== undefined && schema.additionalProperties !== false) return true;
  return schema.properties.some((property) => hasWrittenForm(property.schema, schema.required.includes(property.name)));
}

/**
 * A value of `schema` that shows each written form: null under a required nullable key and one key in a map.
 * `undefined` when a part has no valid value.
 */
function writtenSample(schema: Schema, required = false): Json | undefined {
  if (required && (schema.nullable === true || schema.type === "any")) return null;
  if (schema.type === "array" && hasWrittenForm(schema.items)) {
    const element = writtenSample(schema.items);
    return element === undefined ? undefined : [element];
  }
  if (schema.type !== "object") return validBase(schema);
  const value: { [key: string]: Json } = {};
  for (const property of schema.properties) {
    const needed = schema.required.includes(property.name);
    if (!needed && !hasWrittenForm(property.schema)) continue;
    const inner = writtenSample(property.schema, needed);
    if (inner === undefined) return undefined;
    value[property.name] = inner;
  }
  const judged = schema.additionalProperties;
  if (judged !== undefined && judged !== false) {
    const inner = writtenSample(judged);
    if (inner === undefined) return undefined;
    value[undeclaredName(schema)] = inner;
  }
  return value;
}

/** One sample body for each response the spec defines with a body. */
function sampleResponses(spec: Spec): { [name: string]: Json } {
  const rows = outputRows(spec);
  const out: { [name: string]: Json } = {};
  for (const { target, def } of responsesOf(spec)) {
    const schema = def.schema;
    if (schema === undefined) continue;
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
  return `${JSON.stringify(file, null, 2)}\n`;
}
