export type ErrorCode = "spec_format" | "rule_conflict" | "coverage" | "not_found" | "argument";

export interface ErrorItem {
  code: ErrorCode;
  message: string;
  /** Position in the spec file, such as `input.body.age.schema.minimum`. */
  location?: string;
  /** 1-based line number in the spec file. */
  line?: number;
}

export class ApitoolError extends Error {
  readonly errors: ErrorItem[];

  constructor(errors: ErrorItem[]) {
    super(errors.map((e) => e.message).join("\n"));
    this.name = "ApitoolError";
    this.errors = errors;
  }
}

export function fail(code: ErrorCode, message: string, location?: string): never {
  throw new ApitoolError([location === undefined ? { code, message } : { code, message, location }]);
}
