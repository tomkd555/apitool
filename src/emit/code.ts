import { hasFormBody, type Item, JSON_TYPE, responsesOf, type Spec, styleElement } from "../core/schema.js";

/** A generated file. `path` is relative to the output directory and uses `/`. */
export interface GeneratedFile {
  path: string;
  content: string;
}

export class CodeWriter {
  private readonly lines: string[] = [];

  line(text = ""): this {
    this.lines.push(text);
    return this;
  }

  block(texts: readonly string[]): this {
    for (const text of texts) this.line(text);
    return this;
  }

  file(path: string): GeneratedFile {
    return { path, content: `${this.lines.join("\n")}\n` };
  }
}

export interface Emitter {
  /** The files that every run of `generate-stubs` writes: the validation code, and for `platform` the code that the platform runs. */
  stubs(spec: import("../core/schema.js").Spec, platform: import("../core/schema.js").Platform | undefined): GeneratedFile[];
  /** The files of `platform` that the developer edits, which a run writes where no file of the path exists. */
  starter(spec: import("../core/schema.js").Spec, platform: import("../core/schema.js").Platform): GeneratedFile[];
  /** The test code and the test pattern file, and for `platform` the tests of the code that the platform runs with the request case file `requests`. */
  tests(spec: import("../core/schema.js").Spec, patterns: string, platform: import("../core/schema.js").Platform | undefined, requests: string | undefined): GeneratedFile[];
  /** The path of the validation file of a run, whose first line records the platform of the run; absent where the language records none. */
  validatorPath?(spec: import("../core/schema.js").Spec, platform: import("../core/schema.js").Platform | undefined): string;
}

/** What the responses of a spec ask of the code that sends a response. */
export interface Features {
  /** A response has no body. */
  bodiless: boolean;
  /** A response declares headers. */
  headers: boolean;
  /** A header has a type other than string. */
  nonText: boolean;
  /** Some headers are required and some are optional, so each header name goes with whether it is required. */
  mixed: boolean;
  /** Every header is required. */
  required: boolean;
  /** Every header is optional and a response has none, so a plan holds header names only where its response has headers. */
  sparse: boolean;
  /** A response has the status `default`, so its reply gives the status. */
  given: boolean;
  /** A response names a content type of its own; the code that sends a response body takes the type then. */
  typed: boolean;
}

export function featuresOf(spec: Spec): Features {
  const all = responsesOf(spec);
  const headers = all.flatMap(({ def }) => def.headers ?? []);
  const required = headers.filter((header) => header.required).length;
  return {
    bodiless: all.some(({ def }) => def.schema === undefined),
    headers: headers.length > 0,
    nonText: headers.some((header) => header.schema.type !== "string"),
    mixed: required > 0 && required < headers.length,
    required: required === headers.length,
    sparse: headers.length > 0 && required === 0 && all.some(({ def }) => def.headers === undefined),
    given: all.some(({ status }) => status === "default"),
    typed: all.some(({ def }) => def.contentType !== undefined && def.contentType !== JSON_TYPE),
  };
}

/** The sentence part that says what a reply holds, for the documentation of its type. */
export function replyHolds(status: number | "default", hasBody: boolean, hasHeaders: boolean): string {
  const parts = [...(status === "default" ? ["its status"] : []), ...(hasBody ? ["its body"] : []), ...(hasHeaders ? ["its header values"] : [])];
  return parts.length === 0 ? ", which holds no value" : `: ${parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`}`;
}

/** What the query items with a style and the form body ask of the handler code. */
export interface Styles {
  /** The query items with a style. */
  items: Item[];
  /** An item reads the pairs of the query: the style form or deepObject. */
  paired: boolean;
  /** An item has the style deepObject. */
  deep: boolean;
  /** The body is form text. */
  form: boolean;
  /** Code builds a value from fields: a deepObject item or a form body. */
  fields: boolean;
  /** Code reads a text as JSON text. */
  read: boolean;
  /** Code builds an array. */
  arrays: boolean;
}

export function stylesOf(spec: Spec): Styles {
  const items = spec.items.filter((item) => item.location === "query" && item.style !== undefined);
  const listed = items.filter((item) => item.style !== "deepObject");
  const deep = items.some((item) => item.style === "deepObject");
  const form = hasFormBody(spec);
  return {
    items,
    paired: items.some((item) => item.style !== "csv"),
    deep,
    form,
    fields: deep || form,
    read: deep || form || listed.some((item) => styleElement(item).type !== "string"),
    arrays: deep || form || listed.length > 0,
  };
}
