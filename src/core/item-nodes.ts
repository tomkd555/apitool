import { choices } from "./choices.js";
import { enter, fits, holds, NO_WAY, type Way } from "./depth.js";
import { type Item, type Json, propertySuffix, type Schema } from "./schema.js";
import { baseValue, padded, selected, selects, withHead } from "./values.js";

/** `member` is a step into the member of a union that its `discriminator` selects; the name of the node stays as it is. */
export type PathSegment = { property: string } | { element: true } | { member: number };

/** An item, a property of an object item or the element of an array item. */
export interface ItemNode {
  /** Such as `address.city`, `value["a.b"]` or `tags[]`. */
  name: string;
  schema: Schema;
  /** `null` for an array element, which is neither required nor optional. */
  required: boolean | null;
  /** The way from the item directly under a location down to this node. */
  path: PathSegment[];
  children: ItemNode[];
}

/** `way` holds the definitions above `schema`. A part that would hold one of them a third time has no node. */
function childNodes(schema: Schema, name: string, path: PathSegment[], way: Way = NO_WAY): ItemNode[] {
  if (!holds(schema, way)) return [];
  const here = enter(way, schema);
  if (schema.type === "anyOf" || schema.type === "oneOf") {
    // A value that breaks one member may meet another, so the members have nodes where the value selects its member.
    if (!selects(schema)) return [];
    const selecting = `${name}${propertySuffix(schema.discriminator.propertyName)}`;
    return schema.members.flatMap((member, index) => childNodes(member, name, [...path, { member: index }], here).filter((node) => node.name !== selecting));
  }
  if (schema.type === "object") {
    return schema.properties
      .filter((property) => fits(property.schema, here))
      .map((property) => {
        const childPath = [...path, { property: property.name }];
        const childName = `${name}${propertySuffix(property.name)}`;
        return {
          name: childName,
          schema: property.schema,
          required: schema.required.includes(property.name),
          path: childPath,
          children: childNodes(property.schema, childName, childPath, here),
        };
      });
  }
  if (schema.type === "array" && fits(schema.items, here)) {
    const childPath = [...path, { element: true as const }];
    const childName = `${name}[]`;
    return [
      { name: childName, schema: schema.items, required: null, path: childPath, children: childNodes(schema.items, childName, childPath, here) },
    ];
  }
  return [];
}

export function itemNode(item: Item): ItemNode {
  return { name: item.name, schema: item.schema, required: item.required, path: [], children: childNodes(item.schema, item.name, []) };
}

export const ABSENT = Symbol("absent");
export type Slot = Json | typeof ABSENT;

/**
 * The base value of `schema` with the node at `path` set to `leaf`. Every
 * property on the way is specified, and an element is the first of its array.
 */
export function nestedValue(schema: Schema, path: PathSegment[], leaf: Slot): Slot {
  const [head, ...rest] = path;
  if (head === undefined) {
    return leaf;
  }
  if ("property" in head && schema.type === "object") {
    const base = baseValue(schema) as { [key: string]: Json };
    const value: { [key: string]: Json } = {};
    for (const property of schema.properties) {
      if (property.name === head.property) {
        const inner = nestedValue(property.schema, rest, leaf);
        if (inner !== ABSENT) value[property.name] = inner;
      } else if (schema.required.includes(property.name)) {
        value[property.name] = base[property.name] as Json;
      }
    }
    return padded(schema, value);
  }
  if ("element" in head && schema.type === "array") {
    return withHead(schema, nestedValue(schema.items, rest, leaf) as Json);
  }
  if ("member" in head && selects(schema)) {
    return selected(schema, head.member, nestedValue(schema.members[head.member] as Schema, rest, leaf) as { [key: string]: Json });
  }
  throw new Error("path does not match schema");
}

/**
 * The test values of the nodes inside the members of a union without `discriminator`, as values of the union, each
 * with a kind such as `member-2.name:min-1`. The union decides the verdict of each: a value that breaks one member
 * may meet another.
 */
export function memberNodeValues(schema: Schema): Array<[string, Json]> {
  if ((schema.type !== "anyOf" && schema.type !== "oneOf") || schema.discriminator !== undefined) return [];
  const out: Array<[string, Json]> = [];
  schema.members.forEach((member, index) => {
    const walk = (node: ItemNode): void => {
      const put = (kind: string, leaf: Slot): void => void out.push([`${node.name}:${kind}`, nestedValue(member, node.path, leaf) as Json]);
      if (node.required === true) put("missing", ABSENT);
      if (node.required === false) put("optional", baseValue(node.schema));
      for (const choice of choices(node.schema)) put(choice.kind, choice.value);
      node.children.forEach(walk);
    };
    childNodes(member, `member-${index + 1}`, []).forEach(walk);
  });
  return out;
}
