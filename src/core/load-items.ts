import { numOf } from "./json.js";
import { findViolation } from "./judge.js";
import { entries, FLAG_MESSAGE, isMapValue, lookup, type Path, TEXT_MESSAGE, type YamlMap } from "./load-reader.js";
import { ResponseReader } from "./load-responses.js";
import { DECIMAL, written } from "./load-scalars.js";
import { asciiLower } from "./requests.js";
import { isInt64, isScalarSchema, type Item, type Location, LOCATIONS, ROOT, type Rule, type Style, STYLES } from "./schema.js";

export class ItemReader extends ResponseReader {
  protected items(root: YamlMap, pathTemplate: string | undefined): { locations: Location[]; items: Item[] } {
    const locations: Location[] = [];
    const items: Item[] = [];
    const rawInput = lookup(root, "input");
    const input = rawInput === undefined ? undefined : this.map(rawInput, ["input"], LOCATIONS);
    const seen = new Set<string>();
    for (const [location, rawItems] of input ? entries(input) : []) {
      if (!LOCATIONS.includes(location as Location)) continue;
      const itemMap = this.map(rawItems, ["input", location]);
      if (!itemMap) continue;
      locations.push(location as Location);
      for (const [name, rawItem] of entries(itemMap)) {
        const item = this.item(location as Location, name, rawItem, pathTemplate, seen);
        if (item) items.push(item);
      }
    }
    this.itemPlaces(locations, items, pathTemplate);
    return { locations, items };
  }

  private item(location: Location, name: string, rawItem: unknown, pathTemplate: string | undefined, seen: Set<string>): Item | undefined {
    const path: Path = ["input", location, name];
    this.name(name, path, "item");
    if (seen.has(name)) this.error(path, `The item name "${name}" appears more than once. Keep each item name unique in the spec file.`);
    seen.add(name);
    const itemDef = this.map(rawItem, path, ["required", "schema", "examples", "description", "deprecated", ...(location === "query" ? ["style"] : [])]);
    if (!itemDef) return undefined;
    const style = lookup(itemDef, "style") === undefined ? "json" : this.member(itemDef, "style", path, STYLES);
    const description = lookup(itemDef, "description");
    if (description !== undefined && (typeof description !== "string" || description === "")) {
      this.error([...path, "description"], TEXT_MESSAGE("description"));
    }
    const deprecated = lookup(itemDef, "deprecated");
    if (deprecated !== undefined && typeof deprecated !== "boolean") this.error([...path, "deprecated"], FLAG_MESSAGE("deprecated"));
    const rawSchema = lookup(itemDef, "schema");
    for (const key of ["description", "deprecated"] as const) {
      // The document of a body holds one schema per item, which has one place for the key.
      if (location === "body" && lookup(itemDef, key) !== undefined && isMapValue(rawSchema) && lookup(rawSchema, key) !== undefined) {
        this.error([...path, key], `Write "${key}" either on the item or on its schema for an item under body.`);
      }
    }
    const required = lookup(itemDef, "required");
    if (typeof required !== "boolean") {
      this.error([...path, "required"], 'Write true or false for "required".');
    } else if (location === "path" && !required) {
      this.error([...path, "required"], 'Write true for "required" of an item under path.');
    }
    if (location === "path" && pathTemplate !== undefined && !pathTemplate.includes(`{${name}}`)) {
      this.error(path, `The item "${name}" under path has no {${name}} in "path".`);
    }
    if (lookup(itemDef, "schema") === undefined) {
      this.error(path, 'Write "schema".');
      return undefined;
    }
    const schema = this.schema(lookup(itemDef, "schema"), [...path, "schema"], {
      input: true,
      itemExamples: { value: lookup(itemDef, "examples"), path: [...path, "examples"] },
    });
    if (name === ROOT && location !== "body") {
      this.error(path, 'Write the item "$root" under body: its schema is the schema of the whole body.');
    } else if (name === ROOT && required === false) {
      this.error([...path, "required"], 'Write true for "required" of the item "$root".');
    }
    if (schema && location === "cookie" && !isScalarSchema(schema)) {
      this.error([...path, "schema"], "Write a schema of the type string, integer, number or boolean for an item under cookie.");
    } else if (schema && typeof required === "boolean") {
      const item: Item = { name, location: location as Location, required, schema };
      if (typeof description === "string") item.description = description;
      if (typeof deprecated === "boolean") item.deprecated = deprecated;
      if (style !== undefined && style !== "json") {
        const scalars = schema.type === "array" && isScalarSchema(schema.items);
        if (style === "deepObject" ? schema.type !== "object" && schema.type !== "array" : !scalars) {
          this.error(
            [...path, "style"],
            style === "deepObject"
              ? 'Write the style deepObject for an item of the type object or array.'
              : `Write the style ${style} for an array of strings, integers, numbers or booleans.`,
          );
        } else {
          item.style = style as Style;
        }
      }
      return item;
    }
    return undefined;
  }

  private itemPlaces(locations: Location[], items: Item[], pathTemplate: string | undefined): void {
    const beside = items.filter((item) => item.location === "body" && item.name !== ROOT);
    if (beside.length > 0 && items.some((item) => item.location === "body" && item.name === ROOT)) {
      this.error(["input", "body", (beside[0] as Item).name], 'Write the item "$root" as the one item under body.');
    }
    // The handlers read the items of the location cookie from that header.
    const cookieHeader = locations.includes("cookie") ? items.find((item) => item.location === "header" && asciiLower(item.name) === "cookie") : undefined;
    if (cookieHeader) this.error(["input", "header", cookieHeader.name], 'Write the cookies of the header "Cookie" as items under "cookie".');
    if (pathTemplate !== undefined && this.errors.length === 0) {
      for (const match of pathTemplate.matchAll(/\{([^{}]*)\}/g)) {
        if (!items.some((item) => item.location === "path" && item.name === match[1])) {
          this.error(["path"], `{${match[1]}} in "path" has no item under input.path.`);
        }
      }
    }
  }

  protected rules(root: YamlMap, items: Item[]): Rule[] {
    const raw = lookup(root, "rules");
    if (raw === undefined) return [];
    if (!Array.isArray(raw)) {
      this.error(["rules"], 'Write "rules" as a list of rules.');
      return [];
    }
    const rules: Rule[] = [];
    const ids = new Set<string>();
    raw.forEach((rawRule, index) => {
      const rule = this.rule(rawRule, index, items, ids);
      if (rule) rules.push(rule);
    });
    return rules;
  }

  private rule(rawRule: unknown, index: number, items: Item[], ids: Set<string>): Rule | undefined {
    const path: Path = ["rules", index];
    const map = this.map(rawRule, path, ["id", "when", "require", "forbid", "response"]);
    if (!map) return undefined;
    const before = this.errors.length;
    const id = lookup(map, "id");
    if (typeof id !== "string" || id === "" || id.includes(":")) {
      this.error([...path, "id"], 'Write "id" as a string of at least one character without ":".');
    } else if (ids.has(id)) {
      this.error([...path, "id"], `The rule id "${id}" appears more than once.`);
    } else {
      ids.add(id);
    }

    const used = new Set<string>();
    const use = (name: string, at: Path): void => {
      if (used.has(name)) this.error(at, `The item "${name}" appears more than once in one rule.`);
      used.add(name);
    };

    const when = this.when(map, path, items, use);

    const beforeLists = this.errors.length;
    const require = this.ruleItems(map, "require", path, items, use);
    const forbid = this.ruleItems(map, "forbid", path, items, use);
    if (require.length === 0 && forbid.length === 0 && this.errors.length === beforeLists) {
      this.error(path, 'Write one or more items in "require" or "forbid" of a rule.');
    }

    const rawResponse = lookup(map, "response");
    const response = rawResponse === undefined ? undefined : this.outputDef(rawResponse, [...path, "response"]);
    if (this.errors.length === before) {
      const rule: Rule = { id: id as string, when, require, forbid };
      if (response) rule.response = response;
      return rule;
    }
    return undefined;
  }

  private when(map: YamlMap, path: Path, items: Item[], use: (name: string, at: Path) => void): Rule["when"] {
    const when: Rule["when"] = [];
    const rawWhen = lookup(map, "when");
    const whenMap = isMapValue(rawWhen) ? rawWhen : undefined;
    if (!whenMap || whenMap.size === 0) {
      this.error([...path, "when"], 'Write one or more pairs of an item name and a value in "when".');
    }
    for (const [name, value] of whenMap ? entries(whenMap) : []) {
      const at: Path = [...path, "when", name];
      const item = items.find((candidate) => candidate.name === name);
      if (!item) {
        this.error(at, `"${name}" in "when" matches no item directly under a location.`);
      } else if (name === ROOT) {
        this.error(at, 'Write items other than "$root" in "when".');
      } else if (isMapValue(value)) {
        this.map(value, at, ["present"]);
        const present = lookup(value, "present");
        if (typeof present !== "boolean") {
          this.error([...at, "present"], FLAG_MESSAGE("present"));
        } else if (item.required) {
          this.error(at, `Write an optional item with "present" in "when". "${name}" is a required item.`);
        } else if (findViolation(item.schema, null) === null) {
          this.error(at, `Write an item whose schema rejects null with "present" in "when". "${name}" takes null.`);
        } else {
          use(name, at);
          when.push({ item: name, present });
        }
      } else if (!isScalarSchema(item.schema)) {
        this.error(at, 'Write an item of type string, integer, number or boolean in "when".');
      } else {
        // The value of an integer of the format int64 is the integer that the file writes.
        const text = isInt64(item.schema) && typeof value === "number" ? this.source(at) : undefined;
        const exact = text !== undefined && DECIMAL.test(text) ? written(text) : undefined;
        const read: unknown = exact !== undefined && exact.s === 0 ? numOf(exact.m) : value;
        if ((typeof read !== "string" && typeof read !== "number" && typeof read !== "bigint" && typeof read !== "boolean") || findViolation(item.schema, read) !== null) {
          this.error(at, `Write a valid value of the item "${name}" in "when".`);
        } else {
          use(name, at);
          when.push({ item: name, value: read });
        }
      }
    }
    return when;
  }

  private ruleItems(map: YamlMap, key: "require" | "forbid", path: Path, items: Item[], use: (name: string, at: Path) => void): string[] {
    const rawList = lookup(map, key);
    if (rawList === undefined) return [];
    if (!Array.isArray(rawList) || rawList.some((name) => typeof name !== "string")) {
      this.error([...path, key], `Write "${key}" as a list of item names.`);
      return [];
    }
    const names: string[] = [];
    (rawList as string[]).forEach((name, position) => {
      const at: Path = [...path, key, position];
      const item = items.find((candidate) => candidate.name === name);
      if (!item) {
        this.error(at, `"${name}" in "${key}" matches no item directly under a location.`);
      } else if (item.required) {
        this.error(at, `Write optional items in "${key}". "${name}" is a required item.`);
      } else if (item.schema.nullable) {
        this.error(at, `Write items without "nullable" in "${key}". "${name}" is a nullable item.`);
      } else if (findViolation(item.schema, null) === null) {
        // A validator cannot tell null from a missing item, so the item of a rule has a schema that rejects null.
        this.error(at, `Write items whose schema rejects null in "${key}". "${name}" takes null.`);
      } else {
        use(name, at);
        names.push(name);
      }
    });
    return names;
  }
}
