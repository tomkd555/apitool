import { fits, NO_WAY, schemasOf } from "./depth.js";
import { findViolation } from "./judge.js";
import { entries, FLAG_MESSAGE, isMapValue, lookup, type Path, plain, type YamlMap } from "./load-reader.js";
import { ScalarReader, type SchemaContext } from "./load-scalars.js";
import { ANNOTATION_KEYS, type AnySchema, type Common, type Discriminator, type ObjectSchema, type Schema, type UnionSchema } from "./schema.js";
import { baseValue, hasValidBase } from "./values.js";
import { validValues } from "./choices.js";

const REFERENCE = /^#\/definitions\/([A-Z][A-Za-z0-9]*)$/;

export abstract class CompositeReader extends ScalarReader {
  abstract schema(raw: unknown, path: Path, ctx: SchemaContext): Schema | undefined;
  protected abstract inner(ctx: SchemaContext): SchemaContext;

  /** The definitions of the file by name, as written. */
  protected readonly sources = new Map<string, unknown>();
  /** The schema of each definition read so far, by side; `null` for a definition with an error. */
  protected readonly resolved = { input: new Map<string, Schema | null>(), output: new Map<string, Schema | null>() };
  /** The number of definitions whose schema is under way: a reference to one of them gets an object without keys so far. */
  private underWay = 0;
  private readonly pending: Array<() => void> = [];
  /** The step that gives a schema the keys it takes from other schemas, for each schema that waits for them. */
  private readonly fills = new Map<Schema, () => void>();
  /** The definitions read since no definition was under way. */
  private readonly batch: string[] = [];

  /** Runs `step`, which judges a value by a schema, once no definition is under way and every schema has its keys. */
  protected later(step: () => void): void {
    if (this.underWay === 0) step();
    else this.pending.push(step);
  }

  /**
   * Has `step` give `schema` the keys it takes from other schemas, once no definition is under way: the schema of a
   * reference back has its keys then. A step calls `fill` for each schema it takes keys from.
   */
  private join(schema: Schema, step: () => void): void {
    this.fills.set(schema, step);
    if (this.underWay === 0) this.fill(schema);
  }

  /** Runs the step that `schema` waits for, where it has one. */
  private fill(schema: Schema): void {
    const step = this.fills.get(schema);
    // A schema that takes keys from itself finds no step on the way back.
    this.fills.delete(schema);
    step?.();
  }

  /** The schema of the definition `name` on one side, or `undefined` for a definition with an error. */
  protected definition(name: string, input: boolean): Schema | undefined {
    const side = input ? this.resolved.input : this.resolved.output;
    const known = side.get(name);
    if (known !== undefined) return known ?? undefined;
    // The object stands for the definition while its schema is read, so that a reference back has a target.
    const holder = { definition: name } as Schema;
    side.set(name, holder);
    this.underWay += 1;
    const schema = this.schema(this.sources.get(name), ["definitions", name], { input, inDefinition: true });
    this.underWay -= 1;
    if (schema) {
      this.fills.set(holder, () => {
        this.fill(schema);
        Object.assign(holder, schema, { definition: name });
      });
    } else {
      side.set(name, null);
    }
    this.batch.push(name);
    if (this.underWay === 0) {
      // aislop-ignore-next-line unicorn/no-useless-spread -- the copy keeps the loop apart from fills that fill() changes
      for (const waiting of [...this.fills.keys()]) this.fill(waiting);
      // Before a step walks a schema: a definition that every one of its values holds once more has no end.
      const batch = this.batch.splice(0);
      for (const done of [...this.sources.keys()].filter((known) => batch.includes(known))) {
        const read = side.get(done);
        if (read && !fits(read, NO_WAY, 1)) this.error(["definitions", done], "No value of finite size meets the definition. Take a property that leads back to it out of \"required\", or write 0 for \"minItems\".");
        // A value would meet such a schema exactly when it fails it.
        const circular = read && schemasOf(read).some((part) => part.type === "any" && part.not !== undefined && schemasOf(part.not).includes(part));
        if (circular) this.error(["definitions", done], 'A schema under "not" leads back to itself. Write the schema under "not" without the "$ref" that leads back.');
        // No step may judge a value by such a schema: the verdict would never end.
        if (circular) this.pending.splice(0);
      }
      this.pending.splice(0).forEach((step) => step());
    }
    return schema ? holder : undefined;
  }

  /** Reads a schema written as `$ref`, with `nullable` and the keys for the documents beside it. */
  protected reference(raw: YamlMap, path: Path, ctx: SchemaContext): Schema | undefined {
    const before = this.errors.length;
    this.map(raw, path, ["$ref", "nullable", ...ANNOTATION_KEYS]);
    const text = lookup(raw, "$ref");
    const name = typeof text === "string" ? REFERENCE.exec(text)?.[1] : undefined;
    if (name === undefined || !this.sources.has(name)) {
      this.error([...path, "$ref"], 'Write "$ref" as "#/definitions/<Name>" with the name of a definition of this file.');
      return undefined;
    }
    const target = this.definition(name, ctx.input);
    if (!target) return undefined;
    const beside = entries(raw).filter(([key]) => key !== "$ref");
    if (beside.length === 0) return this.errors.length === before ? target : undefined;
    // A copy holds the keys beside the reference; the keys of the definition arrive once it is read.
    const copy = {} as Schema;
    const own = this.annotations(raw, path, copy);
    this.join(copy, () => {
      this.fill(target);
      Object.assign(copy, target, own, target.nullable || own.nullable ? { nullable: true } : {});
    });
    this.later(() => this.values(raw, path, copy));
    return this.errors.length === before ? copy : undefined;
  }

  /**
   * Reads a schema written as `allOf`: one object schema with the properties and the required names of every member.
   * A value then has one verdict however a language judges the members.
   */
  protected allOf(raw: YamlMap, path: Path, ctx: SchemaContext): Schema | undefined {
    const before = this.errors.length;
    this.map(raw, path, ["allOf", "nullable", ...ANNOTATION_KEYS]);
    if (ctx.itemExamples?.value !== undefined) this.error(ctx.itemExamples.path, 'Write "examples" for an item that has a pattern.');
    const list = lookup(raw, "allOf");
    if (!Array.isArray(list) || list.length < 2) {
      this.error([...path, "allOf"], 'Write "allOf" as a list of 2 or more object schemas.');
      return undefined;
    }
    const members = list.map((member, index) => this.schema(member, [...path, "allOf", index], this.inner(ctx)));
    const schema: ObjectSchema = { type: "object", properties: [], required: [] };
    this.annotations(raw, path, schema);
    if (this.errors.length > before) return undefined;
    // The members that refer to a definition under way have their keys once it is read.
    this.join(schema, () => {
      const joined: ObjectSchema[] = [];
      (members as Schema[]).forEach((member, index) => {
        this.fill(member);
        const at = [...path, "allOf", index];
        if (member.type !== "object") this.error(at, 'Write an object schema, or a "$ref" to one, for a member of "allOf".');
        else if (member.nullable) this.error(at, 'Write "nullable" beside "allOf". A member of "allOf" takes none.');
        else if (member.additionalProperties !== undefined) this.error(at, 'Leave "additionalProperties" out of a member of "allOf".');
        else if (member.minProperties !== undefined || member.maxProperties !== undefined) this.error(at, 'Leave "minProperties" and "maxProperties" out of a member of "allOf".');
        else if (member.patternProperties !== undefined) this.error(at, 'Leave "patternProperties" out of a member of "allOf".');
        else joined.push(member);
      });
      for (const member of joined) {
        for (const property of member.properties) {
          if (schema.properties.some((known) => known.name === property.name)) {
            this.error([...path, "allOf"], `Give the members of "allOf" property names that differ: ${property.name}`);
          } else {
            schema.properties.push(property);
          }
        }
        schema.required.push(...member.required);
      }
      schema.allOf = joined;
    });
    this.later(() => this.values(raw, path, schema));
    return this.errors.length === before ? schema : undefined;
  }

  /** Reads a schema written as `anyOf` or `oneOf`, with `discriminator` beside `oneOf`. */
  protected union(raw: YamlMap, type: "anyOf" | "oneOf", path: Path, ctx: SchemaContext): Schema | undefined {
    const before = this.errors.length;
    this.map(raw, path, [type, "nullable", ...ANNOTATION_KEYS, ...(type === "oneOf" ? ["discriminator"] : [])]);
    if (ctx.itemExamples?.value !== undefined) this.error(ctx.itemExamples.path, 'Write "examples" for an item that has a pattern.');
    const list = lookup(raw, type);
    if (!Array.isArray(list) || list.length < 2) {
      this.error([...path, type], `Write "${type}" as a list of 2 or more schemas.`);
      return undefined;
    }
    const members = list.map((member, index) => this.schema(member, [...path, type, index], this.inner(ctx)));
    const schema: UnionSchema = { type, members: [] };
    this.annotations(raw, path, schema);
    if (this.errors.length > before) return undefined;
    schema.members = members as Schema[];
    const selecting = lookup(raw, "discriminator");
    if (selecting !== undefined) this.discriminator(selecting, list, schema, path);
    this.later(() => {
      if (schema.discriminator !== undefined) this.mapped(schema, path);
      else if (type === "oneOf" && selecting === undefined) this.apart(schema, path);
      if (this.errors.length === before) this.values(raw, path, schema);
    });
    return this.errors.length === before ? schema : undefined;
  }

  /** Each member of a `oneOf` needs a test value that it alone accepts: the tests show the member by that value. */
  private apart(schema: UnionSchema, path: Path): void {
    schema.members.forEach((member, index) => {
      const own = [baseValue(member), ...validValues(member)].filter((value) => findViolation(member, value) === null);
      const alone = own.some((value) => schema.members.every((other) => other === member || findViolation(other, value) !== null));
      if (!alone) {
        this.error([...path, "oneOf", index], 'A test value of this member of "oneOf" meets another member as well. Add "discriminator", or a required property that the other members lack.');
      }
    });
  }

  /** Reads `discriminator`: `propertyName`, and `mapping` from a text to the `$ref` of a member, which covers the members exactly. */
  private discriminator(raw: unknown, members: unknown[], schema: UnionSchema, path: Path): void {
    const at = [...path, "discriminator"];
    const map = this.map(raw, at, ["propertyName", "mapping"]);
    if (!map) return;
    const propertyName = lookup(map, "propertyName");
    if (typeof propertyName !== "string" || propertyName === "") this.error([...at, "propertyName"], 'Write the name of a property for "propertyName".');
    const rawMapping = lookup(map, "mapping") === undefined ? undefined : this.map(lookup(map, "mapping"), [...at, "mapping"]);
    if (!rawMapping) {
      if (lookup(map, "mapping") === undefined) this.error(at, 'Write "mapping" from a text to the "$ref" of each member.');
      return;
    }
    const references = members.map((member) => (isMapValue(member) && entries(member).length === 1 ? lookup(member, "$ref") : undefined));
    const mapping: Array<{ key: string; member: number }> = [];
    for (const [key, target] of entries(rawMapping)) {
      const member = typeof target === "string" ? references.indexOf(target) : -1;
      if (member < 0) this.error([...at, "mapping", key], 'Write the "$ref" of a member of "oneOf" as the value of a key of "mapping". A member under "discriminator" is a "$ref" alone.');
      else mapping.push({ key, member });
    }
    if (references.some((_, index) => !mapping.some((entry) => entry.member === index))) {
      this.error([...at, "mapping"], 'Write a key of "mapping" for each member of "oneOf".');
    }
    if (typeof propertyName === "string") schema.discriminator = { propertyName, mapping };
  }

  /** A member that a `discriminator` maps to is an object definition whose required property is a string that takes the key. */
  private mapped(schema: UnionSchema, path: Path): void {
    const { propertyName, mapping } = schema.discriminator as Discriminator;
    for (const { key, member } of mapping) {
      const target = schema.members[member] as Schema;
      const property = target.type === "object" && target.required.includes(propertyName) ? target.properties.find((candidate) => candidate.name === propertyName)?.schema : undefined;
      if (target.nullable || property?.type !== "string" || findViolation(property, key) !== null) {
        this.error([...path, "oneOf", member], `Write a member under "discriminator" as an object definition without "nullable" whose required property "${propertyName}" is a string that takes its key of "mapping": ${key}`);
      }
    }
  }

  /** Reads a schema written as `not`: a value of any type that fails the schema under the key. */
  protected not(raw: YamlMap, path: Path, ctx: SchemaContext): Schema | undefined {
    const before = this.errors.length;
    this.map(raw, path, ["not", ...ANNOTATION_KEYS]);
    if (ctx.itemExamples?.value !== undefined) this.error(ctx.itemExamples.path, 'Write "examples" for an item that has a pattern.');
    const inner = this.schema(lookup(raw, "not"), [...path, "not"], this.inner(ctx));
    const schema: AnySchema = { type: "any" };
    this.annotations(raw, path, schema);
    if (!inner || this.errors.length > before) return undefined;
    schema.not = inner;
    this.later(() => {
      if (ctx.input && !hasValidBase(schema)) this.error(path, 'Each value that apitool tries meets the schema under "not", so the schema has no test value.');
      else this.values(raw, path, schema);
    });
    return schema;
  }

  /** Reads `title`, `description`, the marks and `nullable` of `raw`, and returns the ones the file holds. */
  protected annotations(raw: YamlMap, path: Path, schema: Schema): Partial<Common> {
    const own: Partial<Common> = {};
    for (const key of ["title", "description"] as const) {
      const text = this.text(raw, key, path);
      if (text !== undefined) own[key] = text;
    }
    for (const key of ["deprecated", "readOnly", "writeOnly"] as const) {
      const flag = lookup(raw, key);
      if (flag === undefined) continue;
      if (typeof flag !== "boolean") this.error([...path, key], FLAG_MESSAGE(key));
      else own[key] = flag;
    }
    const nullable = lookup(raw, "nullable");
    if (nullable !== undefined && typeof nullable !== "boolean") this.error([...path, "nullable"], FLAG_MESSAGE("nullable"));
    else if (nullable === true) own.nullable = true;
    if (lookup(raw, "readOnly") === true && lookup(raw, "writeOnly") === true) {
      this.error([...path, "writeOnly"], 'Write true for one of "readOnly" and "writeOnly".');
    }
    Object.assign(schema, own);
    return own;
  }

  /** Reads `default` and `example` of `raw`, each a valid value of `schema`. */
  protected values(raw: YamlMap, path: Path, schema: Schema): void {
    for (const key of ["default", "example"] as const) {
      const value = lookup(raw, key);
      if (value === undefined) continue;
      if (findViolation(schema, plain(value)) !== null) this.error([...path, key], `Write a valid value of this schema for "${key}".`);
      else schema[key] = plain(value);
    }
  }
}
