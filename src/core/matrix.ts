import { toText } from "./json.js";
import { edgeChoices } from "./edges.js";
import { ApitoolError, type ErrorItem } from "./errors.js";
import { findViolation, ruleHolds, ruleSatisfied, type State, stateToInput } from "./judge.js";
import { bodyForm, type Item, type Json, propertySuffix, responsesOf, rootItem, type Rule, type Schema, type Spec } from "./schema.js";
import { baseValue, choices, hasValidBase, levelValue, padded, selected, selects, validValues, withHead } from "./values.js";
import { enter, fits, holds, LEVEL_LIMIT, NO_WAY, refersToItself, type Way } from "./depth.js";

export interface Row {
  /** The row number: 1 for P1. */
  no: number;
  /** The row kind and target, such as `value:age:min-1`. */
  row: string;
  input: { [location: string]: { [item: string]: Json } };
  expected: "accept" | "reject";
  reason?: string;
  status: number;
}

/** `member` is a step into the member of a union that its `discriminator` selects; the name of the node stays as it is. */
type PathSegment = { property: string } | { element: true } | { member: number };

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

const ABSENT = Symbol("absent");
type Slot = Json | typeof ABSENT;

/**
 * The base value of `schema` with the node at `path` set to `leaf`. Every
 * property on the way is specified, and an element is the first of its array.
 */
function nestedValue(schema: Schema, path: PathSegment[], leaf: Slot): Slot {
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
function memberNodeValues(schema: Schema): Array<[string, Json]> {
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

interface Draft {
  row: string;
  state: State;
  /** Row targets: items the adjustment keeps as they are. */
  targets: string[];
  expected: "accept" | "reject";
  reason?: string;
  status: number;
  /** The rule a `violated` row breaks on purpose. */
  exceptRule?: string;
}

function relatedItems(spec: Spec): Item[] {
  const names = new Set<string>();
  for (const rule of spec.rules) {
    for (const { item } of rule.when) names.add(item);
    for (const item of [...rule.require, ...rule.forbid]) names.add(item);
  }
  return spec.items.filter((item) => names.has(item.name));
}

/** The value that an input holds for the item of `entry` when the condition is met, or `undefined` when it lacks the item. */
export function whenValue(spec: Spec, entry: Rule["when"][number]): Json | undefined {
  if (entry.present === undefined) return entry.value;
  return entry.present ? baseValue((spec.items.find((item) => item.name === entry.item) as Item).schema) : undefined;
}

export function baseState(spec: Spec): State {
  const state: State = new Map();
  for (const item of spec.items) {
    if (item.required) state.set(item.name, baseValue(item.schema));
  }
  return state;
}

function drafts(spec: Spec): Draft[] {
  const out: Draft[] = [];
  const base = baseState(spec);
  const accepted = spec.output.accepted.status;
  const rejected = spec.output.rejected.status;
  const withItem = (item: Item, value: Slot): State => {
    const state = new Map(base);
    if (value === ABSENT) state.delete(item.name);
    else state.set(item.name, value);
    return state;
  };
  const eachNode = (visit: (item: Item, node: ItemNode) => void): void => {
    const walk = (item: Item, node: ItemNode): void => {
      visit(item, node);
      for (const child of node.children) walk(item, child);
    };
    for (const item of spec.items) walk(item, itemNode(item));
  };

  out.push({ row: "base", state: new Map(base), targets: [], expected: "accept", status: accepted });

  eachNode((item, node) => {
    if (node.required !== true) return;
    const value = nestedValue(item.schema, node.path, ABSENT);
    // An object that falls below `minProperties` without the property has that reason.
    const violation = value === ABSENT ? null : findViolation(item.schema, value);
    out.push({
      row: `missing:${node.name}`,
      state: withItem(item, value),
      targets: [item.name],
      expected: "reject",
      reason: violation === null ? `required:${node.name}` : `${violation.keyword}:${item.name}${violation.at}`,
      status: rejected,
    });
  });

  eachNode((item, node) => {
    if (node.required !== false) return;
    out.push({
      row: `optional:${node.name}`,
      state: withItem(item, nestedValue(item.schema, node.path, baseValue(node.schema))),
      targets: [item.name],
      expected: "accept",
      status: accepted,
    });
  });

  eachNode((item, node) => {
    for (const choice of choices(node.schema)) {
      const draft: Draft = {
        row: `value:${node.name}:${choice.kind}`,
        state: withItem(item, nestedValue(item.schema, node.path, choice.value)),
        targets: [item.name],
        expected: choice.valid ? "accept" : "reject",
        status: choice.valid ? accepted : rejected,
      };
      if (!choice.valid) draft.reason = `${choice.keyword}:${node.name}${choice.at ?? ""}`;
      out.push(draft);
    }
  });

  eachNode((item, node) => {
    for (const [kind, value] of memberNodeValues(node.schema)) {
      const violation = findViolation(node.schema, value);
      out.push({
        row: `value:${node.name}:${kind}`,
        state: withItem(item, nestedValue(item.schema, node.path, value)),
        targets: [item.name],
        expected: violation === null ? "accept" : "reject",
        ...(violation === null ? {} : { reason: `${violation.keyword}:${node.name}${violation.at}` }),
        status: violation === null ? accepted : rejected,
      });
    }
  });

  for (const item of spec.items) {
    if (!refersToItself(item.schema)) continue;
    for (const levels of [LEVEL_LIMIT, LEVEL_LIMIT + 1]) {
      const value = levelValue(item.schema, levels);
      if (value === undefined) continue;
      const within = levels === LEVEL_LIMIT;
      out.push({
        row: `value:${item.name}:levels-${levels}`,
        state: withItem(item, value),
        targets: [item.name],
        expected: within ? "accept" : "reject",
        ...(within ? {} : { reason: `depth:${item.name}` }),
        status: within ? accepted : rejected,
      });
    }
  }

  const itemByName = new Map(spec.items.map((item) => [item.name, item]));
  for (const rule of spec.rules) {
    const targets = [...rule.when.map((w) => w.item), ...rule.require, ...rule.forbid];
    const satisfied = new Map(base);
    for (const entry of rule.when) {
      const value = whenValue(spec, entry);
      if (value === undefined) satisfied.delete(entry.item);
      else satisfied.set(entry.item, value);
    }
    for (const name of rule.require) satisfied.set(name, baseValue((itemByName.get(name) as Item).schema));
    for (const name of rule.forbid) satisfied.delete(name);
    out.push({ row: `rule:${rule.id}:satisfied`, state: satisfied, targets, expected: "accept", status: accepted });

    const violatedStatus = rule.response?.status ?? rejected;
    const position = (name: string): number => spec.items.findIndex((item) => item.name === name);
    for (const name of [...rule.require, ...rule.forbid].sort((a, b) => position(a) - position(b))) {
      const state = new Map(satisfied);
      if (rule.require.includes(name)) state.delete(name);
      else state.set(name, baseValue((itemByName.get(name) as Item).schema));
      out.push({
        row: `rule:${rule.id}:violated:${name}`,
        state,
        targets,
        expected: "reject",
        reason: `rule:${rule.id}`,
        status: violatedStatus,
        exceptRule: rule.id,
      });
    }

    const first = rule.when[0] as Rule["when"][number];
    // The rule stays out of force under another value of its first item, or with the presence of that item turned around.
    const other = first.present === undefined ? validValues((itemByName.get(first.item) as Item).schema).find((value) => value !== first.value) : whenValue(spec, { item: first.item, present: !first.present });
    if (other !== undefined || first.present === true) {
      const state = new Map(satisfied);
      if (other === undefined) state.delete(first.item);
      else state.set(first.item, other);
      for (const name of rule.require) state.delete(name);
      for (const name of rule.forbid) state.set(name, baseValue((itemByName.get(name) as Item).schema));
      out.push({ row: `rule:${rule.id}:not-applied`, state, targets, expected: "accept", status: accepted });
    }
  }
  return out;
}

function candidates(item: Item, state: State): Slot[] {
  const list: Slot[] = [state.has(item.name) ? (state.get(item.name) as Json) : ABSENT];
  if (!item.required) list.push(ABSENT);
  list.push(baseValue(item.schema), ...validValues(item.schema));
  const seen = new Set<string>();
  return list.filter((slot) => {
    const key = slot === ABSENT ? "absent" : toText(slot);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

interface Found {
  valueChanges: number;
  presenceChanges: number;
  /** For each adjustable item, the index of the chosen candidate. 0 keeps the item as it is. */
  picks: number[];
}

function precedes(a: Found, b: Found): boolean {
  if (a.valueChanges !== b.valueChanges) return a.valueChanges < b.valueChanges;
  if (a.presenceChanges !== b.presenceChanges) return a.presenceChanges < b.presenceChanges;
  const changedA = a.picks.flatMap((pick, index) => (pick === 0 ? [] : [index]));
  const changedB = b.picks.flatMap((pick, index) => (pick === 0 ? [] : [index]));
  for (let i = 0; i < changedA.length; i += 1) {
    if (changedA[i] !== changedB[i]) return (changedA[i] as number) < (changedB[i] as number);
  }
  for (let i = 0; i < a.picks.length; i += 1) {
    if (a.picks[i] !== b.picks[i]) return (a.picks[i] as number) < (b.picks[i] as number);
  }
  return false;
}

function ruleItems(rule: Rule): string[] {
  return [...rule.when.map((w) => w.item), ...rule.require, ...rule.forbid];
}

/**
 * Whether the items decided so far already break `rule`. `open` holds the
 * items without a candidate yet; with none open, this is the rule's verdict.
 */
function brokenSoFar(rule: Rule, state: State, open: Set<string>): boolean {
  if (rule.when.some(({ item }) => open.has(item)) || !ruleHolds(rule, state)) return false;
  return rule.require.some((name) => !open.has(name) && !state.has(name)) || rule.forbid.some((name) => !open.has(name) && state.has(name));
}

interface Option {
  slot: Slot;
  /** The index in the full candidate list. */
  pick: number;
}

/**
 * The candidates of `item` that a rule can tell apart: not specified, each
 * value a `when` names, and the first of all other values. A later candidate
 * of the same kind costs as much and comes later in the list, so it never wins.
 */
function options(item: Item, state: State, rules: Rule[]): Option[] {
  const named = rules.flatMap((rule) => rule.when.flatMap((w): Json[] => (w.item === item.name && w.present === undefined ? [w.value] : [])));
  const seen = new Set<string>();
  const out: Option[] = [];
  candidates(item, state).forEach((slot, pick) => {
    const kind = slot === ABSENT ? "absent" : named.includes(slot) ? toText(slot) : "other";
    if (!seen.has(kind)) {
      seen.add(kind);
      out.push({ slot, pick });
    }
  });
  return out;
}

/** The best state of each of `items` under `rules`, or `undefined` when no choice meets them. `state` is left as it was. */
function search(items: Item[], rules: Rule[], state: State): Slot[] | undefined {
  const lists = items.map((item) => options(item, state, rules));
  const inWhen = (item: Item): boolean => rules.some((rule) => rule.when.some((w) => w.item === item.name));
  // Items that a `when` names go first: a rule can be checked only once its `when` items are decided.
  const order = items.map((_, index) => index).sort((a, b) => Number(inWhen(items[b] as Item)) - Number(inWhen(items[a] as Item)) || a - b);
  const open = new Set(items.map((item) => item.name));
  let best: (Found & { slots: Slot[] }) | undefined;
  const picks: number[] = [];
  const slots: Slot[] = [];
  const visit = (step: number, valueChanges: number, presenceChanges: number): void => {
    if (best && (valueChanges > best.valueChanges || (valueChanges === best.valueChanges && presenceChanges > best.presenceChanges))) {
      return;
    }
    if (step === order.length) {
      const found = { valueChanges, presenceChanges, picks: [...picks], slots: [...slots] };
      if (!best || precedes(found, best)) best = found;
      return;
    }
    const index = order[step] as number;
    const item = items[index] as Item;
    const before = ((lists[index] as Option[])[0] as Option).slot;
    open.delete(item.name);
    for (const { slot, pick } of lists[index] as Option[]) {
      if (slot === ABSENT) state.delete(item.name);
      else state.set(item.name, slot);
      if (!rules.some((rule) => brokenSoFar(rule, state, open))) {
        picks[index] = pick;
        slots[index] = slot;
        const presence = pick !== 0 && (slot === ABSENT) !== (before === ABSENT);
        const value = pick !== 0 && !presence;
        visit(step + 1, valueChanges + (value ? 1 : 0), presenceChanges + (presence ? 1 : 0));
      }
    }
    open.add(item.name);
    if (before === ABSENT) state.delete(item.name);
    else state.set(item.name, before);
  };
  visit(0, 0, 0);
  return best?.slots;
}

/** Changes items outside `targets` until `state` meets every rule. Returns `undefined` when no input does. */
export function adjust(spec: Spec, state: State, targets: string[], rules: Rule[]): State | undefined {
  if (rules.every((rule) => ruleSatisfied(rule, state))) {
    return state;
  }
  const adjustable = relatedItems(spec).filter((item) => !targets.includes(item.name));
  const group = new Map(adjustable.map((item) => [item.name, item.name]));
  const groupOf = (name: string): string => {
    let root = name;
    while (group.get(root) !== root) root = group.get(root) as string;
    return root;
  };
  // Items that no rule links never affect each other, and the priority order
  // decides each group on its own, so each group is searched apart.
  for (const rule of rules) {
    const linked = ruleItems(rule).filter((name) => group.has(name));
    for (const name of linked.slice(1)) group.set(groupOf(name), groupOf(linked[0] as string));
  }
  if (rules.some((rule) => !ruleItems(rule).some((name) => group.has(name)) && !ruleSatisfied(rule, state))) {
    return undefined;
  }
  const result = new Map(state);
  for (const root of new Set(adjustable.map((item) => groupOf(item.name)))) {
    const items = adjustable.filter((item) => groupOf(item.name) === root);
    const own = rules.filter((rule) => ruleItems(rule).some((name) => group.has(name) && groupOf(name) === root));
    const found = search(items, own, result);
    if (!found) {
      return undefined;
    }
    found.forEach((slot, index) => {
      if (slot === ABSENT) result.delete((items[index] as Item).name);
      else result.set((items[index] as Item).name, slot);
    });
  }
  return result;
}

/** @throws ApitoolError with one `rule_conflict` error per row that no input can serve. */
export function buildMatrix(spec: Spec): Row[] {
  const errors: ErrorItem[] = [];
  const rows: Row[] = [];
  drafts(spec).forEach((draft, index) => {
    const rules = spec.rules.filter((rule) => rule.id !== draft.exceptRule);
    const state = adjust(spec, draft.state, draft.targets, rules);
    if (!state) {
      const violated = rules.filter((rule) => !ruleSatisfied(rule, draft.state));
      errors.push({
        code: "rule_conflict",
        message: `No input for the row "${draft.row}" meets every rule. Rules the input breaks before adjustment: ${violated.map((rule) => rule.id).join(", ")}`,
        location: `rules[${spec.rules.indexOf(violated[0] as Rule)}]`,
      });
      return;
    }
    const row: Row = { no: index + 1, row: draft.row, input: stateToInput(spec, state), expected: draft.expected, status: draft.status };
    if (draft.reason !== undefined) row.reason = draft.reason;
    rows.push(row);
  });
  if (errors.length > 0) {
    throw new ApitoolError(errors);
  }
  return rows;
}

/** An input that probes one edge. It stands beside the pattern table, which the documents print. */
export interface EdgeRow {
  /** The edge kind and target, such as `edge:day:leap-day`, `input:null` or `location:body:missing`. */
  row: string;
  input: Json;
  expected: "accept" | "reject";
  /** The violation the row probes; an input without a location may break a rule as well. */
  reason?: string;
  status: number;
}

/**
 * One input for each edge value of each item, valid in every other respect, then inputs
 * in which the input itself or a location is no object. An edge value that no input can
 * hold while it meets every rule is left out.
 */
export function edgeRows(spec: Spec): EdgeRow[] {
  const out: EdgeRow[] = [];
  const base = baseState(spec);
  const accepted = spec.output.accepted.status;
  const rejected = spec.output.rejected.status;
  const walk = (item: Item, node: ItemNode): void => {
    for (const choice of edgeChoices(node.schema)) {
      const state = adjust(spec, new Map(base).set(item.name, nestedValue(item.schema, node.path, choice.value) as Json), [item.name], spec.rules);
      if (!state) continue;
      const row: EdgeRow = {
        row: `edge:${node.name}:${choice.kind}`,
        input: stateToInput(spec, state),
        expected: choice.valid ? "accept" : "reject",
        status: choice.valid ? accepted : rejected,
      };
      if (!choice.valid) row.reason = `${choice.keyword}:${node.name}${choice.at ?? ""}`;
      out.push(row);
    }
    for (const child of node.children) walk(item, child);
  };
  for (const item of spec.items) walk(item, itemNode(item));

  const others: Array<[string, Json]> = [
    ["string", "x"],
    ["array", []],
    ["null", null],
  ];
  for (const [kind, value] of others) {
    out.push({ row: `input:${kind}`, input: value, expected: "reject", reason: "type:input", status: rejected });
  }
  const valid = adjust(spec, new Map(base), [], spec.rules);
  if (valid) {
    const input = stateToInput(spec, valid);
    for (const location of spec.locations) {
      // The rows of the item `$root` hold the values of its location.
      if (location === rootItem(spec)?.location) continue;
      const { [location]: _left, ...rest } = input;
      const reason = `type:${location}`;
      out.push({ row: `location:${location}:missing`, input: rest, expected: "reject", reason, status: rejected });
      for (const [kind, value] of others) {
        out.push({ row: `location:${location}:${kind}`, input: { ...input, [location]: value }, expected: "reject", reason, status: rejected });
      }
    }
  }
  return out;
}

/** One value that a test gives to an Output data type. */
export interface OutputRow {
  /** Such as `users.create/O1`. */
  id: string;
  /** The Output data type: `accepted`, `rejected`, `rule:<id>` for the response of a rule, or the name of another response. */
  target: string;
  /** The kind and place of the value, such as `base`, `missing:accepted.id` or `edge:accepted.id:group-1-short`. */
  row: string;
  value: Json;
  expected: "accept" | "reject";
  /** The violated constraint and its place, such as `format:accepted.id`. */
  reason?: string;
}

/** Whether `schema` is a numeric schema that no value meets. Only an Output schema can be one, and it has no choices: they are steps from a valid value. */
function withoutNumber(schema: Schema): boolean {
  return (schema.type === "integer" || schema.type === "number") && !hasValidBase(schema);
}

/** A value `schema` accepts: its base value where that is valid, else built from the first accepted choice of each part. */
export function validBase(schema: Schema, way: Way = NO_WAY): Json | undefined {
  if (schema.nullable && !holds(schema, way, 1)) return null;
  const here = enter(way, schema);
  if (schema.type === "object") {
    const value: { [key: string]: Json } = {};
    for (const { name, schema: property } of schema.properties) {
      if (!schema.required.includes(name)) continue;
      const inner = validBase(property, here);
      if (inner === undefined) return undefined;
      value[name] = inner;
    }
    return padded(schema, value, way);
  }
  if (schema.type === "array") {
    const size = schema.minItems || (schema.maxItems === 0 ? 0 : 1);
    const element = fits(schema.items, here, 1) ? validBase(schema.items, here) : undefined;
    if (element !== undefined) return Array.from({ length: size }, () => structuredClone(element));
    return (schema.minItems ?? 0) === 0 ? [] : undefined;
  }
  if (withoutNumber(schema)) return undefined;
  const base = baseValue(schema);
  if (findViolation(schema, base) === null) return base;
  return [...choices(schema), ...edgeChoices(schema)].find((choice) => choice.valid)?.value;
}

function isJson(value: unknown): value is Json {
  return value !== undefined && (typeof value !== "object" || value === null || Object.values(value).every(isJson));
}

/** `value`, a valid value of `schema`, with the node at `path` set to `leaf` or left out. `undefined` when a part on the way has no valid value. */
function placed(schema: Schema, value: Json, path: PathSegment[], leaf: Slot): Slot | undefined {
  const [head, ...rest] = path;
  if (head === undefined) return leaf;
  if ("property" in head && schema.type === "object") {
    const property = schema.properties.find((candidate) => candidate.name === head.property)?.schema as Schema;
    const own = { ...(value as { [key: string]: Json }) };
    const current = Object.hasOwn(own, head.property) ? (own[head.property] as Json) : validBase(property);
    const inner = rest.length === 0 ? leaf : current === undefined ? undefined : placed(property, current, rest, leaf);
    if (inner === undefined) return undefined;
    if (inner === ABSENT) delete own[head.property];
    else own[head.property] = inner;
    return own;
  }
  if ("element" in head && schema.type === "array") {
    if (schema.maxItems === 0) return undefined;
    const own = [...(value as Json[])];
    const current = own.length > 0 ? (own[0] as Json) : validBase(schema.items);
    const inner = rest.length === 0 ? leaf : current === undefined ? undefined : placed(schema.items, current, rest, leaf);
    if (inner === undefined) return undefined;
    own[0] = inner as Json;
    return own;
  }
  if ("member" in head && selects(schema)) {
    const member = schema.members[head.member] as Schema;
    const base = validBase(member);
    if (base === undefined) return undefined;
    return placed(member, selected(schema, head.member, base as { [key: string]: Json }), rest, leaf);
  }
  throw new Error("path does not match schema");
}

/**
 * The values the generated tests give to each Output data type: a valid base value, then for
 * each property and element the value without a required property, with an optional property,
 * and with each choice and edge value in place. The result of each value is what the schema
 * says of the whole value. A data type gets no row when it has no valid base value or asks for
 * a value too large to build.
 */
export function outputRows(spec: Spec): OutputRow[] {
  const out: OutputRow[] = [];
  // The body of a binary response is bytes, which no JSON value stands for.
  const targets = responsesOf(spec).flatMap(({ target, def }): Array<[string, Schema]> => (def.schema && bodyForm(def) !== "binary" ? [[target, def.schema]] : []));
  for (const [target, schema] of targets) {
    const rows: Array<Omit<OutputRow, "id">> = [];
    try {
      const base = validBase(schema);
      if (base === undefined || findViolation(schema, base) !== null) continue;
      const seen = new Set<string>();
      const add = (row: string, value: Slot | undefined): void => {
        if (value === ABSENT || !isJson(value)) return;
        const key = toText(value);
        if (seen.has(key)) return;
        seen.add(key);
        const violation = findViolation(schema, value);
        const entry: Omit<OutputRow, "id"> = { target, row, value, expected: violation === null ? "accept" : "reject" };
        if (violation !== null) entry.reason = `${violation.keyword}:${target}${violation.at}`;
        rows.push(entry);
      };
      add("base", base);
      const walk = (node: ItemNode): void => {
        if (node.required === true) add(`missing:${node.name}`, placed(schema, base, node.path, ABSENT));
        if (node.required === false) {
          const present = validBase(node.schema);
          if (present !== undefined) add(`optional:${node.name}`, placed(schema, base, node.path, present));
        }
        if (!withoutNumber(node.schema)) {
          // The choices of an array hold the base value of its items, which an Output schema may refuse.
          const element = node.schema.type === "array" ? validBase(node.schema.items) : undefined;
          const filled = (value: Json): Json => (Array.isArray(value) && element !== undefined ? value.map(() => structuredClone(element)) : value);
          for (const choice of choices(node.schema)) add(`value:${node.name}:${choice.kind}`, placed(schema, base, node.path, filled(choice.value)));
          for (const choice of edgeChoices(node.schema)) add(`edge:${node.name}:${choice.kind}`, placed(schema, base, node.path, choice.value));
          for (const [kind, value] of memberNodeValues(node.schema)) add(`value:${node.name}:${kind}`, placed(schema, base, node.path, value));
        }
        node.children.forEach(walk);
      };
      walk(itemNode({ name: target.startsWith("rule:") ? "response" : target, location: "body", required: true, schema }));
    } catch (error) {
      // A length or a size beyond what a string or an array can hold.
      if (!(error instanceof RangeError)) throw error;
      continue;
    }
    for (const row of rows) out.push({ id: `${spec.endpoint}/O${out.length + 1}`, ...row });
  }
  return out;
}
