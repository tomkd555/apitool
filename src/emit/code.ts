/** A generated file. `path` is relative to the output directory and uses `/`. */
export interface GeneratedFile {
  path: string;
  content: string;
  /**
   * For validation code: the constraint kind each line decides, keyed by
   * 1-based line number. The mutation report groups mutants by it.
   */
  kinds?: Map<number, string>;
}

export class CodeWriter {
  private readonly lines: string[] = [];
  private readonly kinds = new Map<number, string>();

  line(text = "", kind?: string): this {
    this.lines.push(text);
    if (kind !== undefined) this.kinds.set(this.lines.length, kind);
    return this;
  }

  block(texts: readonly string[], kind?: string): this {
    for (const text of texts) this.line(text, kind);
    return this;
  }

  file(path: string): GeneratedFile {
    return { path, content: `${this.lines.join("\n")}\n`, kinds: new Map(this.kinds) };
  }
}

export interface Emitter {
  /** The validation code with the Output data types. */
  stubs(spec: import("../core/schema.js").Spec): GeneratedFile[];
  /** The test code and the test pattern file. */
  tests(spec: import("../core/schema.js").Spec, patterns: string): GeneratedFile[];
}

/** Constraint kinds of lines that belong to no input constraint. */
export const KIND_OUTPUT = "output";
