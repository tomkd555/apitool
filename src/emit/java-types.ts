import { translatePattern } from "../core/regex.js";
import { type Definition, definitionSchema, isInt64, type ObjectSchema, type Schema, type UnionSchema } from "../core/schema.js";
import { type Defined, int, type Mode, named, TypeAnnotations } from "./java-annotations.js";
import { INT_MAX, lowerCamel, Names, quote, upperCamel } from "./java.js";

export class Types extends TypeAnnotations {
  /**
   * Declares the record of a definition that has one, and the method that reads the definition. An object is a record.
   * A list that holds itself is a record around the list, since no Java type holds itself. Any other definition has no
   * type of its own: its method reads the Java type of the value.
   */
  define(definition: Definition): void {
    const root = definitionSchema(definition);
    const { name, wrapped, mode } = this.defined.get(definition.name) as Defined;
    const path = ["#", definition.name];
    const doc = `The definition {@code ${definition.name}} of the spec.`;
    if (root.type === "object") {
      this.record(path, root.properties, root.required, mode, { name, doc, ...objectOptions(root) });
    } else if (root.type === "anyOf" || root.type === "oneOf") {
      this.union(root, path, mode, name, doc);
    } else if (wrapped) {
      // The value of the record is the list itself: the schema without the mark that sends a place to the definition.
      const own = { ...root };
      delete own.definition;
      delete own.nullable;
      this.record(path, [{ name: "value", schema: own }], ["value"], mode, { name, doc, wrapped: true });
    } else {
      const value = this.valueOf(definition.name);
      if (mode !== "write") this.readers.push([`    private static ${value.type} read${name}(JsonNode node) throws Mismatch {`, `        return ${value.call("node")};`, "    }"]);
    }
  }

  /** The Java type and the reading expression of a definition that has no record; the type is made once, with the records inside it. */
  private valueOf(definition: string): { type: string; call: (node: string) => string } {
    const defined = this.defined.get(definition) as Defined;
    defined.value ??= this.typedValue(defined.root, ["#", definition], defined.mode, true);
    return defined.value;
  }

  /**
   * The Java type of `schema`, with the constraints of array elements on the
   * type argument, and an expression of type `Reader` that reads a value of it.
   * `depth` keeps the lambda parameters of nested arrays apart.
   */
  typed(schema: Schema, path: string[], mode: Mode): { type: string; reader: (depth: number) => string; call: (node: string) => string } {
    const typed = this.typedValue(schema, path, mode);
    if (!schema.nullable) return typed;
    if (mode !== "write") this.uses.nullable = true;
    return { type: typed.type, reader: (depth) => `nullable(${typed.reader(depth)})`, call: (node) => `${node}.isNull() ? null : ${typed.call(node)}` };
  }

  /**
   * The reader that decides whether a node reads as `schema`, for a judge that discards the value: the reader of a scalar that
   * no constraint annotation judges, else the reader of a record around the schema, which lets the validator judge its constraints.
   */
  private judgeReader(schema: Schema, path: string[], mode: Mode, slot: string): string {
    const scalar = schema.definition === undefined && (schema.type === "string" || schema.type === "integer" || schema.type === "number" || schema.type === "boolean");
    if (scalar && this.annotations(schema, mode).length === 0) return this.typed(schema, path, mode).reader(1);
    return `${this.owner}::read${this.record([...path, slot], [{ name: "value", schema }], ["value"], mode, { wrapped: true })}`;
  }

  /** The method reference and the call expression of the static method `name` of the validator. */
  private method(name: string): { reader: () => string; call: (node: string) => string } {
    return { reader: () => `${this.owner}::${name}`, call: (node) => `${this.owner}.${name}(${node})` };
  }

  /** `own` reads the schema of a definition as a schema without the mark of the definition. */
  private typedValue(schema: Schema, path: string[], mode: Mode, own = false): { type: string; reader: (depth: number) => string; call: (node: string) => string } {
    const reads = mode !== "write";
    if (schema.definition !== undefined && !own) {
      const { name, wrapped, root } = this.defined.get(schema.definition) as Defined;
      return { type: named(root) || wrapped ? name : this.valueOf(schema.definition).type, ...this.method(`read${name}`) };
    }
    switch (schema.type) {
      case "any": {
        if (reads && schema.not !== undefined) {
          this.uses.judged = true;
          this.uses.not = true;
          const excluded = this.judgeReader(schema.not, path, mode, "excluded");
          const call = (node: string): string => `except(${excluded}, ${node})`;
          return { type: "JsonNode", reader: (depth) => `value${depth} -> ${call(`value${depth}`)}`, call };
        }
        if (reads) this.uses.any = true;
        return { type: "JsonNode", ...this.method("any") };
      }
      case "string":
        return { type: "String", ...this.method("string") };
      case "integer":
        return { type: "Long", ...this.method(isInt64(schema) ? "integer64" : "integer") };
      case "number":
        return { type: "Double", ...this.method("number") };
      case "boolean":
        return { type: "Boolean", ...this.method("bool") };
      case "array": {
        this.uses.list = true;
        const element = this.annotations(schema.items, mode).map((line) => `${line} `);
        const inner = this.typed(schema.items, [...path, "item"], mode);
        return {
          type: `List<${element.join("")}${inner.type}>`,
          reader: (depth) => `value${depth} -> array(value${depth}, ${inner.reader(depth + 1)})`,
          call: (node) => `array(${node}, ${inner.reader(1)})`,
        };
      }
      case "object": {
        const name = this.record(path, schema.properties, schema.required, mode, objectOptions(schema));
        return { type: name, ...this.method(`read${name}`) };
      }
      case "anyOf":
      case "oneOf": {
        const name = this.union(schema, path, mode);
        return { type: name, ...this.method(`read${name}`) };
      }
    }
  }

  /**
   * Declares the sealed interface of a union, and the method that reads it. A member that is a reference to an object
   * definition is the record of that definition. Any other member is a record inside the interface: an object written
   * in place has its properties as components, a value of another kind the component `value`.
   */
  private union(schema: UnionSchema, path: string[], mode: Mode, wanted?: string, doc?: string): string {
    const reads = mode !== "write";
    const name = wanted ?? this.names.take(upperCamel(path.join(" ")) || "Value");
    const slot = this.records.push([]) - 1;
    const readerSlot = reads ? this.readers.push([]) - 1 : -1;
    const nested: string[] = [];
    const permits: string[] = [];
    const members = schema.members.map((member, index) => {
      const memberPath = [...path, `member${index + 1}`];
      const defined = member.definition === undefined ? undefined : this.defined.get(member.definition);
      if (defined !== undefined && defined.root.type === "object") {
        permits.push(defined.name);
        this.implementors.set(defined.name, [...(this.implementors.get(defined.name) ?? []), name]);
        return this.typed(member, memberPath, mode).reader(1);
      }
      const options = { name: `Member${index + 1}`, qualified: `${name}.Member${index + 1}`, into: nested, implements: [name] };
      permits.push(options.qualified);
      if (member.type === "object") {
        this.record(memberPath, member.properties, member.required, mode, { ...options, ...objectOptions(member) });
      } else {
        this.record(memberPath, [{ name: "value", schema: member }], ["value"], mode, { ...options, wrapped: true });
      }
      const reader = `${this.owner}::read${name}Member${index + 1}`;
      if (member.type !== "object" || !member.nullable) return reader;
      if (reads) this.uses.nullable = true;
      return `nullable(${reader})`;
    });
    this.records[slot] = [
      `    /** ${doc ?? "The value of a union: the record of the member that accepts it."} */`,
      `    public sealed interface ${name} permits ${[...new Set(permits)].join(", ")}${nested.length === 0 ? " {}" : " {"}`,
      ...(nested.length === 0 ? [] : [...nested, "    }"]),
    ];
    if (reads) {
      this.uses.meeting = true;
      const body: string[] = [`    private static ${name} read${name}(JsonNode node) throws Mismatch {`];
      if (schema.discriminator !== undefined) {
        const { propertyName, mapping } = schema.discriminator;
        body.push(`        return switch (required(node, ${quote(propertyName)}, ${this.owner}::string)) {`);
        schema.members.forEach((_, index) => {
          const keys = mapping.filter(({ member }) => member === index).map(({ key }) => quote(key));
          if (keys.length > 0) body.push(`            case ${keys.join(", ")} -> meeting(${members[index] as string}, node);`);
        });
        body.push("            default -> throw new Mismatch();", "        };");
      } else {
        this.uses[schema.type === "anyOf" ? "readAnyOf" : "readOneOf"] = true;
        body.push(`        return ${schema.type}(node, List.of(${members.join(", ")}));`);
      }
      body.push("    }");
      this.readers[readerSlot] = body;
    }
    return name;
  }

  /** Puts each record of a definition under the interfaces of the unions that list it. */
  finish(): void {
    for (const [record, interfaces] of this.implementors) {
      const { lines, endLine } = this.ends.get(record) as { lines: string[]; endLine: number };
      const line = lines[endLine] as string;
      const at = line.lastIndexOf(") {") + 1;
      lines[endLine] = `${line.slice(0, at)} implements ${interfaces.join(", ")}${line.slice(at)}`;
    }
  }

  /**
   * Declares a record, and its reader unless `mode` is `write`. Returns the record name. A property whose schema is in
   * `limited` is read through `shallow`.
   */
  record(
    path: string[],
    properties: Array<{ name: string; schema: Schema }>,
    required: string[],
    mode: Mode,
    options: {
      name?: string;
      /** The name where the record is used, when it stands inside an interface. */
      qualified?: string;
      /** Where the lines of the record go, instead of the records of the class, and the interfaces it implements. */
      into?: string[];
      implements?: string[];
      doc?: string;
      classAnnotations?: string[];
      wrapped?: boolean;
      closed?: boolean;
      additional?: Schema;
      /** The schemas of `patternProperties` in file order, and the schema of `additionalProperties` for the names that no pattern matches. */
      patterns?: { entries: Array<{ pattern: string; schema: Schema }>; other?: Schema };
      minProperties?: number;
      maxProperties?: number;
    } = {},
  ): string {
    const reads = mode !== "write";
    const tail = options.implements === undefined ? "" : ` implements ${options.implements.join(", ")}`;
    const writes = mode !== "read";
    const components: string[] = [];
    const readers: string[] = [];
    const names = new Names();
    const recordName = options.name ?? this.names.take(upperCamel(path.join(" ")) || "Value");
    const used = options.qualified ?? recordName;
    this.byPath.set(JSON.stringify(path), used);
    // The slots keep a record ahead of the records of its components.
    const recordSlot = this.records.push([]) - 1;
    const readerSlot = reads ? this.readers.push([]) - 1 : -1;
    let wrappedRead = "";
    properties.forEach((property, index) => {
      const isRequired = required.includes(property.name);
      const typed = this.typed(property.schema, [...path, property.name], mode);
      const typeName = typed.type;
      const name = names.take(lowerCamel(property.name));
      const last = index === properties.length - 1 && options.additional === undefined && options.patterns === undefined;
      const end = last ? (options.wrapped && writes ? `)${tail} {` : `)${tail} {}`) : ",";
      if (writes) {
        // Jackson names an output component after the spec; a wrapped value is written and read as the bare value.
        this.imports.add(options.wrapped ? "com.fasterxml.jackson.annotation.JsonValue" : "com.fasterxml.jackson.annotation.JsonProperty");
        components.push(options.wrapped ? "        @JsonValue" : `        @JsonProperty(${quote(property.name)})`);
      }
      if (writes && isRequired && property.schema.nullable) {
        // A mapper that leaves null out writes the null of a required key.
        this.imports.add("com.fasterxml.jackson.annotation.JsonInclude");
        components.push("        @JsonInclude(JsonInclude.Include.ALWAYS)");
      }
      // A reader has refused a missing key, and null is a value of a nullable component.
      if (isRequired && !property.schema.nullable) {
        this.constraint("NotNull");
        components.push("        @NotNull");
      }
      for (const annotation of this.annotations(property.schema, mode)) {
        components.push(`        ${annotation}`);
      }
      components.push(`        ${typeName} ${name}${end}`);
      let reader = typed.reader(1);
      if (this.limited.has(property.schema)) {
        this.uses.levels = true;
        reader = `shallow(${reader})`;
      }
      if (reads) this.uses[isRequired ? "required" : "optional"] = true;
      const call = `${isRequired ? "required" : "optional"}(node, ${quote(property.name)}, ${reader})`;
      readers.push(`            ${call}${last ? ");" : ","}`);
      if (options.wrapped) wrappedRead = typed.call("node");
    });
    if (options.additional !== undefined) {
      // The properties outside `properties` form one map, which comes last among the components.
      this.uses.map = true;
      const element = this.annotations(options.additional, mode).map((line) => `${line} `);
      const inner = this.typed(options.additional, [...path, "additional"], mode);
      if (writes) {
        for (const name of ["JsonAnyGetter", "JsonAnySetter"]) this.imports.add(`com.fasterxml.jackson.annotation.${name}`);
        components.push("        @JsonAnyGetter", "        @JsonAnySetter");
      }
      // A mapper binds a JSON key that equals a component name to that component, so the name differs from the key of the samples.
      components.push(`        Map<String, ${element.join("")}${inner.type}> ${names.take("additionalProperties")})${tail} {}`);
      readers.push(`            additional(node, ${inner.reader(1)}${properties.map((property) => `, ${quote(property.name)}`).join("")}));`);
      if (reads) this.uses.additional = true;
    }
    if (options.patterns !== undefined) {
      // The schemas of the patterns differ in type, so the properties outside `properties` that a schema judges form one map of nodes.
      this.uses.map = true;
      if (writes) {
        for (const name of ["JsonAnyGetter", "JsonAnySetter"]) this.imports.add(`com.fasterxml.jackson.annotation.${name}`);
        components.push("        @JsonAnyGetter", "        @JsonAnySetter");
      }
      components.push(`        Map<String, JsonNode> ${names.take("patternProperties")})${tail} {}`);
      if (reads) {
        this.uses.patterned = true;
        this.uses.judged = true;
        const judge = (schema: Schema, slot: string): string => this.judgeReader(schema, path, mode, slot);
        const judges = options.patterns.entries.map(
          ({ pattern, schema }, index) => `new Judge(Pattern.compile(${quote(translatePattern(pattern, "java"))}), ${judge(schema, `pattern${index + 1}`)})`,
        );
        const other = options.patterns.other === undefined ? "null" : judge(options.patterns.other, "other");
        readers.push(`            patterned(node, List.of(${judges.join(", ")}), ${other}, ${options.closed === true}${properties.map((property) => `, ${quote(property.name)}`).join("")}));`);
      }
    }
    const lines: string[] = [];
    if (options.doc !== undefined) lines.push(`    /** ${options.doc} */`);
    for (const annotation of options.classAnnotations ?? []) lines.push(annotation);
    if (components.length === 0) {
      lines.push(`    public record ${recordName}()${tail} {}`);
    } else {
      lines.push(`    public record ${recordName}(`, ...components);
    }
    const endLine = lines.length - 1;
    if (options.wrapped && writes) {
      this.imports.add("com.fasterxml.jackson.annotation.JsonCreator");
      lines.push("        @JsonCreator(mode = JsonCreator.Mode.DELEGATING)", `        public ${recordName} {}`, "    }");
    }
    this.ends.set(used, { lines, endLine });
    if (options.into === undefined) {
      this.records[recordSlot] = lines;
    } else {
      this.records.splice(recordSlot, 1);
      if (options.into.length > 0) options.into.push("");
      options.into.push(...lines.map((line) => `    ${line}`));
    }
    if (reads) {
      const body: string[] = [`    private static ${used} read${used.replace(".", "")}(JsonNode node) throws Mismatch {`];
      if (options.minProperties !== undefined || options.maxProperties !== undefined) {
        this.uses.bounded = true;
        body.push(`        bounded(node, ${int(options.minProperties ?? 0)}, ${int(options.maxProperties ?? INT_MAX)});`);
      }
      if (options.closed && options.patterns === undefined) {
        this.uses.closed = true;
        body.push(`        closed(node${properties.map((property) => `, ${quote(property.name)}`).join("")});`);
      }
      if (options.wrapped) {
        body.push(`        return new ${used}(${wrappedRead});`);
      } else if (readers.length === 0) {
        // `required` and `optional` refuse a node that is no object; a record without components reads no key.
        if (!options.closed && options.minProperties === undefined && options.maxProperties === undefined) {
          this.uses.emptyObject = true;
          body.push("        object(node);");
        }
        body.push(`        return new ${used}();`);
      } else {
        body.push(`        return new ${used}(`, ...readers);
      }
      body.push("    }");
      this.readers[readerSlot] = body;
    }
    return used;
  }
}

/** The record options of an object whose `additionalProperties` is `judged`: closed for `false`, else the schema of the other properties. */
export const objectOptions = (schema: ObjectSchema) => {
  const judged = schema.additionalProperties;
  return {
    closed: judged === false,
    // With patterns, one map holds the properties that a pattern or `additionalProperties` judges.
    ...(schema.patternProperties
      ? { patterns: { entries: schema.patternProperties, ...(judged ? { other: judged } : {}) } }
      : judged
        ? { additional: judged }
        : {}),
    ...(schema.minProperties === undefined ? {} : { minProperties: schema.minProperties }),
    ...(schema.maxProperties === undefined ? {} : { maxProperties: schema.maxProperties }),
  };
};
