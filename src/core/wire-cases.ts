import { enter, holds, NO_WAY, schemasOf, type Way } from "./depth.js";
import { formPairs, formSteps, formText, INDEX, type Pair, writePairs } from "./forms.js";
import { fromText, toText } from "./json.js";
import { findViolation, judgeInput } from "./judge.js";
import { asciiLower, asciiUpper, COOKIE, cookieTexts, decodeRequest, isObject, responseOf, type WireRequest } from "./requests.js";
import { addQuery, dropItem, formBody, withText } from "./request-build.js";
import { accepts, type AddCase, derive, reasonItems, type Sent, unusedName } from "./request-cases.js";
import { FORM_TYPE, isInt64, type Item, type Json, type Schema, type Spec } from "./schema.js";
import { baseValue, lonePatterns, undeclaredName } from "./values.js";

/** A valid value of `schema` that holds each place the schema declares: every property, one key of a map and 2 elements where the bounds allow them. */
export function fullValue(schema: Schema, way: Way = NO_WAY): Json {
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

export function headerNameCases(spec: Spec, pool: Sent[], add: AddCase, last: WireRequest[]): void {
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
}

export function textCases(spec: Spec, base: WireRequest, pool: Sent[], add: AddCase): void {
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
}

export function cookieCases(spec: Spec, pool: Sent[], add: AddCase): void {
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
}

export function styleCases(spec: Spec, base: WireRequest, add: AddCase): void {
  for (const item of spec.items) {
    // An empty text, which the style csv reads as an empty array.
    if (item.style === "csv") add(withText(base, item, ""));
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
      return pairs !== undefined && accepts(spec, put(pairs));
    });
    if (value === undefined) continue;
    for (const pairs of ruleVariants(writePairs(item.name, value) as Pair[], writePairs(item.name, value, true) as Pair[], false, { [item.name]: value })) add(put(pairs));
  }
}

export function formCases(spec: Spec, base: WireRequest, add: AddCase): void {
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
      return pairs !== undefined && pairs.length > 0 && accepts(spec, put(pairs));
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
