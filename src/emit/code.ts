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
  /** The validation code with the Output data types. */
  stubs(spec: import("../core/schema.js").Spec): GeneratedFile[];
  /** The test code and the test pattern file. */
  tests(spec: import("../core/schema.js").Spec, patterns: string): GeneratedFile[];
  /** The handler of `platform`, which calls the validation code. */
  handler(spec: import("../core/schema.js").Spec, platform: import("../core/schema.js").Platform): GeneratedFile[];
  /** The tests of the handler of `platform`, and the request case file that `requests` holds. */
  handlerTests(spec: import("../core/schema.js").Spec, platform: import("../core/schema.js").Platform, requests: string): GeneratedFile[];
}
