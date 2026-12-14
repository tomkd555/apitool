import { toText } from "./json.js";
import { judgeInput } from "./judge.js";
import { multipartCases } from "./multipart-cases.js";
import type { Pattern } from "./patterns.js";
import { asciiLower, decodeRequest, isObject, putBytes, type RequestCase, responseOf, toBytes, type WireRequest } from "./requests.js";
import { buildRequest, multipartBody } from "./request-build.js";
import { BINARY_TYPE, hasReplies, type Json, MULTIPART_TYPE, type Spec } from "./schema.js";
import { cookieCases, formCases, headerNameCases, styleCases, textCases } from "./wire-cases.js";

export function reasonItems(reasons: string[]): string[] {
  return reasons.map((reason) => (reason.slice(reason.indexOf(":") + 1).split(/[.[]/)[0] as string));
}

/** `stem`, with "_" appended until no declared item of `location` has that name without regard to case. */
export function unusedName(spec: Spec, location: "query" | "header", stem: string): string {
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
  const pool: Sent[] = [];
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

  for (const pattern of patterns) {
    const request = buildRequest(spec, pattern.input);
    if (request) add(request, false, true);
  }

  const base = pool.find((entry) => entry.response === "accepted")?.request;
  // Cases that follow the cases of the rules.
  const last: WireRequest[] = [];
  if (base) {
    headerNameCases(spec, pool, add, last);
    textCases(spec, base, pool, add);
    if (spec.locations.includes("query")) {
      add(derive(base, (request) => void (request.query[unusedName(spec, "query", "apitool_unknown")] = "abc")));
    }
    if (spec.locations.includes("header")) {
      add(derive(base, (request) => void (request.header[unusedName(spec, "header", "X-Apitool-Unknown")] = "abc")));
    }
    cookieCases(spec, pool, add);
    bodyCases(spec, base, add);
    styleCases(spec, base, add);
    formCases(spec, base, add);
  }

  if (base && spec.requestContentType === BINARY_TYPE) binaryCases(spec, base, add);
  if (base && spec.requestContentType === MULTIPART_TYPE) {
    const sent = multipartCases(spec, base);
    for (const request of sent) add(request);
    // Bodies of text, which a platform may deliver as they are or as Base64 text: the last of the requests where it is text, and a body without a part.
    const text = sent.at(-1);
    if (text && !text.bytes) add(text, true);
    add(derive(base, (request) => putBytes(request, multipartBody([]))), true);
  }

  ruleCases(spec, patterns, add, last);
  const baseBody = base?.body;
  if (base && typeof baseBody === "string" && !base.bytes) {
    // U+FEFF before the body lies outside the white space of JSON, so the text fails to parse.
    last.push(derive(base, (request) => void (request.body = `﻿${baseBody}`)));
  }
  for (const request of last) add(request);
  if (base && hasReplies(spec)) replyCases(spec, base, cases);
  return cases;
}

export interface Sent {
  request: WireRequest;
  input: Json;
  response: string;
}

export type AddCase = (request: WireRequest, base64?: boolean) => void;

export function derive(from: WireRequest, change: (request: WireRequest) => void): WireRequest {
  const request = structuredClone(from);
  change(request);
  return request;
}

export function accepts(spec: Spec, request: WireRequest): boolean {
  return responseOf(spec, decodeRequest(spec, request)).response === "accepted";
}

function bodyCases(spec: Spec, base: WireRequest, add: AddCase): void {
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
}

function binaryCases(spec: Spec, base: WireRequest, add: AddCase): void {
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

function ruleCases(spec: Spec, patterns: Pattern[], add: AddCase, last: WireRequest[]): void {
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
}

function replyCases(spec: Spec, base: WireRequest, cases: RequestCase[]): void {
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

/** The status a case gives for the response with the status `default`: the first from 500 on that no response of `output` has. */
function givenStatus(spec: Spec): number {
  const taken = new Set<number | "default">([spec.output.accepted.status, spec.output.rejected.status, ...spec.output.others.map((other) => other.status)]);
  let status = 500;
  while (taken.has(status)) status += 1;
  return status;
}
