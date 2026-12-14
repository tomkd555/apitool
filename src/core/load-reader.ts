import { type Document, isAlias, isMap, isScalar, isSeq, LineCounter } from "yaml";
import type { ErrorItem } from "./errors.js";
import { isWellFormed } from "./judge.js";
import { type Json, NAME_FORBIDDEN, type Schema } from "./schema.js";

/** A key of a mapping, or the index of a sequence element. */
type Segment = string | number;
export type Path = Segment[];
export type YamlMap = Map<unknown, unknown>;
// A JavaScript object answers these names for a key it does not hold, so a validator cannot tell a missing item.
const INHERITED_NAMES = new Set(Object.getOwnPropertyNames(Object.prototype));
export const TEXT_MESSAGE = (key: string): string => `Write "${key}" as a string of at least one character.`;
export const FLAG_MESSAGE = (key: string): string => `Write true or false for "${key}".`;

function formatLocation(path: Path): string {
  let out = "";
  for (const segment of path) {
    out += typeof segment === "number" ? `[${segment}]` : out === "" ? segment : `.${segment}`;
  }
  return out;
}

export function isMapValue(value: unknown): value is YamlMap {
  return value instanceof Map;
}

export function entries(map: YamlMap): Array<[string, unknown]> {
  return [...map].map(([key, value]) => [String(key), value]);
}

export function lookup(map: YamlMap, key: string): unknown {
  return entries(map).find(([name]) => name === key)?.[1];
}

/** The JSON value of a YAML value that was read with mappings as maps. */
export function plain(value: unknown): Json {
  if (Array.isArray(value)) return value.map(plain);
  if (isMapValue(value)) return Object.fromEntries(entries(value).map(([key, inner]) => [key, plain(inner)]));
  return value as Json;
}

export class YamlReader {
  readonly errors: ErrorItem[] = [];

  constructor(
    protected readonly doc: Document.Parsed,
    private readonly lines: LineCounter,
  ) {}

  error(path: Path, message: string): void {
    const item: ErrorItem = { code: "spec_format", message, location: formatLocation(path) };
    // A definition is read once for each side, and both readings report an error of its own keys.
    if (this.errors.some((known) => known.location === item.location && known.message === message)) return;
    const line = this.lineOf(path);
    if (line !== undefined) item.line = line;
    this.errors.push(item);
  }

  /** The text of the scalar at `path` as the file writes it. */
  protected source(path: Path): string | undefined {
    let node: unknown = this.doc.contents;
    for (const segment of path) {
      if (isAlias(node)) node = node.resolve(this.doc);
      if (typeof segment === "number" && isSeq(node)) node = node.items[segment];
      else if (typeof segment === "string" && isMap(node)) node = node.items.find((p) => String(isScalar(p.key) ? p.key.value : p.key) === segment)?.value;
      else return undefined;
    }
    if (isAlias(node)) node = node.resolve(this.doc);
    return isScalar(node) ? node.source : undefined;
  }

  /** The line of the deepest node on `path` that exists in the document. */
  private lineOf(path: Path): number | undefined {
    let node: unknown = this.doc.contents;
    let offset: number | undefined = isMap(node) || isSeq(node) || isScalar(node) ? node.range?.[0] : undefined;
    for (const segment of path) {
      if (isAlias(node)) node = node.resolve(this.doc);
      if (typeof segment === "number" && isSeq(node)) {
        node = node.items[segment];
        if (isMap(node) || isSeq(node) || isScalar(node) || isAlias(node)) offset = node.range?.[0] ?? offset;
        else break;
      } else if (typeof segment === "string" && isMap(node)) {
        const pair = node.items.find((p) => String(isScalar(p.key) ? p.key.value : p.key) === segment);
        if (!pair) break;
        if (isScalar(pair.key)) offset = pair.key.range?.[0] ?? offset;
        node = pair.value;
      } else {
        break;
      }
    }
    return offset === undefined ? undefined : this.lines.linePos(offset).line;
  }

  /** Reports each string of the file with a surrogate outside a pair: Pydantic cannot take such text. */
  protected surrogates(value: unknown, path: Path): void {
    const message = "A string with a surrogate outside a pair cannot be used.";
    if (typeof value === "string" && !isWellFormed(value)) {
      this.error(path, message);
    } else if (Array.isArray(value)) {
      value.forEach((element, index) => this.surrogates(element, [...path, index]));
    } else if (isMapValue(value)) {
      for (const [key, element] of entries(value)) {
        if (isWellFormed(key)) this.surrogates(element, [...path, key]);
        else this.error(path, message);
      }
    }
  }

  protected map(value: unknown, path: Path, allowed?: readonly string[]): YamlMap | undefined {
    if (!isMapValue(value)) {
      this.error(path, "Write a mapping of keys and values here.");
      return undefined;
    }
    if (allowed) {
      for (const [key] of entries(value)) {
        if (!allowed.includes(key)) this.error([...path, key], `The key "${key}" cannot be used here.`);
      }
    }
    return value;
  }

  protected integer(map: YamlMap, key: string, path: Path, min: number, max: number): number | undefined {
    const value = lookup(map, key);
    if (value === undefined) return undefined;
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
      this.error([...path, key], `Write an integer from ${min} to ${max} for "${key}".`);
      return undefined;
    }
    return value;
  }

  /** The text under `key`, or `undefined` for a missing key and after an error. */
  protected text(map: YamlMap, key: string, path: Path): string | undefined {
    const value = lookup(map, key);
    if (value === undefined) return undefined;
    if (typeof value === "string" && value !== "") return value;
    this.error([...path, key], TEXT_MESSAGE(key));
    return undefined;
  }

  /** The text under `key`, which the mapping must hold. */
  protected needed(map: YamlMap, key: string, path: Path): string | undefined {
    if (lookup(map, key) === undefined) this.error(path, `Write "${key}".`);
    return this.text(map, key, path);
  }

  /** The list of distinct texts under `key`, or `undefined` for a missing key and after an error. */
  protected texts(map: YamlMap, key: string, path: Path): string[] | undefined {
    const value = lookup(map, key);
    if (value === undefined) return undefined;
    if (Array.isArray(value) && value.every((entry) => typeof entry === "string" && entry !== "") && new Set(value).size === value.length) {
      return value as string[];
    }
    this.error([...path, key], `Write "${key}" as a list of strings of at least one character that differ from each other.`);
    return undefined;
  }

  /** The member of `members` under `key`. */
  protected member<T extends string>(map: YamlMap, key: string, path: Path, members: readonly T[]): T | undefined {
    const value = lookup(map, key);
    if (members.includes(value as T)) return value as T;
    this.error([...path, key], `Write one of ${members.join(", ")} for "${key}".`);
    return undefined;
  }

  protected name(name: string, path: Path, kind: "item" | "property" | "output"): void {
    if (kind === "item" && (name === "" || NAME_FORBIDDEN.test(name))) {
      this.error(path, 'Write an item name as a string of at least one character without ".", "[", "]" and ":".');
    } else if (kind === "property" && name === "") {
      this.error(path, "Write a property name as a string of at least one character.");
    } else if (INHERITED_NAMES.has(name)) {
      this.error(path, `"${name}" cannot be an item name or a property name, because every JavaScript object inherits that name.`);
    }
  }

  /** Keeps a `format` that has no validator as a note for the documents. */
  protected formatHint(schema: Schema, format: unknown, path: Path): void {
    if (format === undefined) return;
    if (typeof format !== "string" || format === "") this.error([...path, "format"], TEXT_MESSAGE("format"));
    else schema.formatHint = format;
  }
}
