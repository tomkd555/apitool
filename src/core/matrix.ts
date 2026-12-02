import { ApitoolError, type ErrorItem } from "./errors.js";
import { ruleHolds, ruleSatisfied, type State, stateToInput } from "./judge.js";
import type { Item, Json, Rule, Schema, Spec } from "./schema.js";
import { baseValue, choices, validValues } from "./values.js";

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

type PathSegment = { property: string } | { element: true };

/** An item, a property of an object item or the element of an array item. */
export interface ItemNode {
  /** Such as `address.city` or `tags[]`. */
  name: string;
  schema: Schema;
  /** `null` for an array element, which is neither required nor optional. */
  required: boolean | null;
  /** The way from the item directly under a location down to this node. */
  path: PathSegment[];
  children: ItemNode[];
}

function childNodes(schema: Schema, name: string, path: PathSegment[]): ItemNode[] {
  if (schema.type === "object") {
    return schema.properties.map((property) => {
      const childPath = [...path, { property: property.name }];
      const childName = `${name}.${property.name}`;
      return {
        name: childName,
        schema: property.schema,
        required: schema.required.includes(property.name),
        path: childPath,
        children: childNodes(property.schema, childName, childPath),
      };
    });
  }
  if (schema.type === "array") {
    const childPath = [...path, { element: true as const }];
    const childName = `${name}[]`;
    return [
      { name: childName, schema: schema.items, required: null, path: childPath, children: childNodes(schema.items, childName, childPath) },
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
      } else if (Object.hasOwn(base, property.name)) {
        value[property.name] = base[property.name] as Json;
      }
    }
    return value;
  }
  if ("element" in head && schema.type === "array") {
    const value = baseValue(schema) as Json[];
    value[0] = nestedValue(schema.items, rest, leaf) as Json;
    return value;
  }
  throw new Error("path does not match schema");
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
    out.push({
      row: `missing:${node.name}`,
      state: withItem(item, nestedValue(item.schema, node.path, ABSENT)),
      targets: [item.name],
      expected: "reject",
      reason: `required:${node.name}`,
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
      if (!choice.valid) draft.reason = `${choice.keyword}:${node.name}`;
      out.push(draft);
    }
  });

  const itemByName = new Map(spec.items.map((item) => [item.name, item]));
  for (const rule of spec.rules) {
    const targets = [...rule.when.map((w) => w.item), ...rule.require, ...rule.forbid];
    const satisfied = new Map(base);
    for (const { item, value } of rule.when) satisfied.set(item, value);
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
    const other = validValues((itemByName.get(first.item) as Item).schema).find((value) => value !== first.value);
    if (other !== undefined) {
      const state = new Map(satisfied);
      state.set(first.item, other);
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
    const key = slot === ABSENT ? "absent" : JSON.stringify(slot);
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
  const named = rules.flatMap((rule) => rule.when.filter((w) => w.item === item.name).map((w) => w.value as Json));
  const seen = new Set<string>();
  const out: Option[] = [];
  candidates(item, state).forEach((slot, pick) => {
    const kind = slot === ABSENT ? "absent" : named.includes(slot) ? JSON.stringify(slot) : "other";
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
