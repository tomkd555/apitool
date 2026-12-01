/**
 * The regular-expression subset a `pattern` may use, and its translation into
 * the syntax of each target language. All three translations decide the same
 * matches.
 */

export type RegexNode =
  | { t: "char"; cp: number }
  | { t: "any" }
  | { t: "class"; negated: boolean; ranges: Array<[number, number]> }
  | { t: "start" }
  | { t: "end" }
  | { t: "group"; alt: RegexAlt }
  | { t: "repeat"; node: RegexNode; min: number; max: number | null };

export type RegexAlt = RegexNode[][];

export type RegexTarget = "js" | "rust" | "java";

export class PatternSyntaxError extends Error {
  constructor(
    message: string,
    readonly index: number,
  ) {
    super(message);
  }
}

const ESCAPABLE = new Set([..."\\^$.*+?()[]{}|"]);

// The Rust engine behind Pydantic refuses a pattern whose compiled form passes 10 MiB:
// a repeated `.` reaches that near 10,000 copies.
const MAX_SIZE = 1000;

// The same engine refuses nesting past 250 levels. Groups, repetitions, classes, sequences and alternations each add one.
const MAX_DEPTH = 100;

function depth(alt: RegexAlt): number {
  const of = (node: RegexNode): number => {
    if (node.t === "group") return 1 + depth(node.alt);
    if (node.t === "repeat") return 1 + of(node.node);
    return node.t === "class" || node.t === "any" ? 2 : 0;
  };
  const sequences = alt.map((seq) => (seq.length > 1 ? 1 : 0) + Math.max(0, ...seq.map(of)));
  return (alt.length > 1 ? 1 : 0) + Math.max(0, ...sequences);
}

/** The number of characters to match after every bounded repetition is written out. */
function size(alt: RegexAlt): number {
  const of = (node: RegexNode): number => {
    if (node.t === "group") return size(node.alt);
    if (node.t === "repeat") return of(node.node) * Math.max(node.max ?? node.min, 1);
    return node.t === "start" || node.t === "end" ? 0 : 1;
  };
  return alt.reduce((total, seq) => total + seq.reduce((sum, node) => sum + of(node), 0), 0);
}

class Parser {
  private readonly cps: string[];
  private pos = 0;

  constructor(source: string) {
    this.cps = [...source];
  }

  parse(): RegexAlt {
    const alt = this.alt();
    if (this.pos < this.cps.length) {
      throw this.error(`「${this.cps[this.pos]}」をリテラルとして使用する場合は、前に \\ を付けてください。`);
    }
    if (size(alt) > MAX_SIZE) {
      this.pos = 0;
      throw this.error(`繰り返しを展開した長さが ${MAX_SIZE} を超えています。繰り返しの回数を減らしてください。`);
    }
    if (depth(alt) > MAX_DEPTH) {
      this.pos = 0;
      throw this.error("グループと繰り返しの入れ子が深すぎます。入れ子を減らしてください。");
    }
    return alt;
  }

  private error(message: string): PatternSyntaxError {
    return new PatternSyntaxError(message, this.pos);
  }

  private peek(): string | undefined {
    return this.cps[this.pos];
  }

  private alt(): RegexAlt {
    const branches: RegexNode[][] = [this.seq()];
    while (this.peek() === "|") {
      this.pos += 1;
      branches.push(this.seq());
    }
    return branches;
  }

  private seq(): RegexNode[] {
    const nodes: RegexNode[] = [];
    for (;;) {
      const c = this.peek();
      if (c === undefined || c === "|" || c === ")") {
        return nodes;
      }
      nodes.push(this.quantified());
    }
  }

  private quantified(): RegexNode {
    const atomStart = this.pos;
    const node = this.atom();
    const bounds = this.quantifier();
    if (!bounds) {
      return node;
    }
    if (node.t === "start" || node.t === "end") {
      this.pos = atomStart;
      throw this.error("^ と $ には繰り返しを指定できません。");
    }
    const next = this.peek();
    if (next === "*" || next === "+" || next === "?" || next === "{") {
      throw this.error("繰り返しの後に、別の繰り返しは記述できません。");
    }
    return { t: "repeat", node, min: bounds[0], max: bounds[1] };
  }

  private quantifier(): [number, number | null] | null {
    const c = this.peek();
    if (c === "*") {
      this.pos += 1;
      return [0, null];
    }
    if (c === "+") {
      this.pos += 1;
      return [1, null];
    }
    if (c === "?") {
      this.pos += 1;
      return [0, 1];
    }
    if (c !== "{") {
      return null;
    }
    const rest = this.cps.slice(this.pos).join("");
    const match = /^\{(\d+)(?:(,)(\d*))?\}/.exec(rest);
    if (!match) {
      throw this.error("繰り返しは {n}、{n,}、{n,m} のいずれかの形式で記述してください。");
    }
    const min = Number(match[1]);
    const max = match[2] === undefined ? min : match[3] === "" ? null : Number(match[3]);
    if (max !== null && max < min) {
      throw this.error("繰り返しの上限には、下限以上の値を記述してください。");
    }
    this.pos += match[0].length;
    return [min, max];
  }

  private atom(): RegexNode {
    const c = this.peek() as string;
    if (c === "(") {
      this.pos += 1;
      const alt = this.alt();
      if (this.peek() !== ")") {
        throw this.error("( に対応する ) を記述してください。");
      }
      this.pos += 1;
      return { t: "group", alt };
    }
    if (c === "[") {
      return this.charClass();
    }
    if (c === ".") {
      this.pos += 1;
      return { t: "any" };
    }
    if (c === "^") {
      this.pos += 1;
      return { t: "start" };
    }
    if (c === "$") {
      this.pos += 1;
      return { t: "end" };
    }
    if (c === "\\") {
      return { t: "char", cp: this.escape(false) };
    }
    if (c === "*" || c === "+" || c === "?" || c === "{") {
      throw this.error("繰り返しの前に、繰り返す対象を記述してください。");
    }
    if (ESCAPABLE.has(c)) {
      throw this.error(`「${c}」をリテラルとして使用する場合は、前に \\ を付けてください。`);
    }
    this.pos += 1;
    return { t: "char", cp: c.codePointAt(0) as number };
  }

  private escape(inClass: boolean): number {
    const next = this.cps[this.pos + 1];
    if (next === undefined || !(ESCAPABLE.has(next) || (inClass && next === "-"))) {
      throw this.error(
        inClass
          ? "\\ の後には、\\ ^ $ . * + ? ( ) [ ] { } | - のいずれかを記述してください。"
          : "\\ の後には、\\ ^ $ . * + ? ( ) [ ] { } | のいずれかを記述してください。",
      );
    }
    this.pos += 2;
    return next.codePointAt(0) as number;
  }

  private classChar(): number {
    const c = this.peek();
    if (c === undefined) {
      throw this.error("[ に対応する ] を記述してください。");
    }
    if (c === "\\") {
      return this.escape(true);
    }
    if (c === "-" || ESCAPABLE.has(c)) {
      throw this.error(`文字クラスの中で「${c}」をリテラルとして使用する場合は、前に \\ を付けてください。`);
    }
    this.pos += 1;
    return c.codePointAt(0) as number;
  }

  private charClass(): RegexNode {
    this.pos += 1;
    let negated = false;
    if (this.peek() === "^") {
      negated = true;
      this.pos += 1;
    }
    const ranges: Array<[number, number]> = [];
    while (this.peek() !== "]") {
      const from = this.classChar();
      let to = from;
      if (this.peek() === "-") {
        this.pos += 1;
        if (this.peek() === "]") {
          throw this.error("文字クラスの中で「-」をリテラルとして使用する場合は、前に \\ を付けてください。");
        }
        to = this.classChar();
        if (to < from) {
          throw this.error("文字の範囲は、コードポイントの小さい文字から記述してください。");
        }
      }
      ranges.push([from, to]);
    }
    if (ranges.length === 0) {
      throw this.error("文字クラスには、文字を1つ以上記述してください。");
    }
    this.pos += 1;
    return { t: "class", negated, ranges };
  }
}

/** Parses a `pattern`. Throws `PatternSyntaxError` for syntax outside the subset. */
export function parsePattern(source: string): RegexAlt {
  return new Parser(source).parse();
}

function isAlnum(cp: number): boolean {
  return (cp >= 0x30 && cp <= 0x39) || (cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a) || cp === 0x5f;
}

function hexEscape(cp: number, target: RegexTarget): string {
  const hex = cp.toString(16).toUpperCase();
  // Four digits read the same with and without the `u` flag, as JSON Schema tools need.
  return target === "js" ? `\\u${hex.padStart(4, "0")}` : `\\x{${hex}}`;
}

function emitChar(cp: number, inClass: boolean, target: RegexTarget): string {
  const c = String.fromCodePoint(cp);
  if (isAlnum(cp)) {
    return c;
  }
  if (ESCAPABLE.has(c) || (inClass && c === "-")) {
    return `\\${c}`;
  }
  // Control characters stay readable as escapes; `&` and `~` are set operators
  // inside a Java or Rust character class.
  if (cp < 0x20 || cp === 0x7f || (inClass && target !== "js" && (c === "&" || c === "~"))) {
    return hexEscape(cp, target);
  }
  return c;
}

function emitNode(node: RegexNode, target: RegexTarget): string {
  switch (node.t) {
    case "char":
      return emitChar(node.cp, false, target);
    case "any":
      return "[^\\n]";
    case "class": {
      const body = node.ranges
        .map(([from, to]) =>
          from === to ? emitChar(from, true, target) : `${emitChar(from, true, target)}-${emitChar(to, true, target)}`,
        )
        .join("");
      return `[${node.negated ? "^" : ""}${body}]`;
    }
    case "start":
      return "^";
    case "end":
      return target === "java" ? "\\z" : "$";
    case "group":
      return `(${emitAlt(node.alt, target)})`;
    case "repeat": {
      const inner = emitNode(node.node, target);
      const { min, max } = node;
      if (min === 0 && max === null) return `${inner}*`;
      if (min === 1 && max === null) return `${inner}+`;
      if (min === 0 && max === 1) return `${inner}?`;
      if (max === null) return `${inner}{${min},}`;
      return min === max ? `${inner}{${min}}` : `${inner}{${min},${max}}`;
    }
  }
}

function emitAlt(alt: RegexAlt, target: RegexTarget): string {
  return alt.map((seq) => seq.map((node) => emitNode(node, target)).join("")).join("|");
}

export function translatePattern(pattern: string, target: RegexTarget): string {
  return emitAlt(parsePattern(pattern), target);
}

/** A JavaScript regular expression that decides `pattern` by partial match. */
export function compilePattern(pattern: string): RegExp {
  return new RegExp(translatePattern(pattern, "js"), "u");
}
