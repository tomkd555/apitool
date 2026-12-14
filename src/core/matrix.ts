import { edgeChoices } from "./edges.js";
import { ApitoolError, type ErrorItem } from "./errors.js";
import { findViolation, ruleSatisfied, type State, stateToInput } from "./judge.js";
import { type Item, type Json, rootItem, type Rule, type Spec } from "./schema.js";
import { baseValue, levelValue } from "./values.js";
import { choices, validValues } from "./choices.js";
import { LEVEL_LIMIT, refersToItself } from "./depth.js";
import { ABSENT, type ItemNode, itemNode, memberNodeValues, nestedValue, type Slot } from "./item-nodes.js";
import { adjust } from "./adjust.js";
export { outputRows } from "./output-rows.js";
export { itemNode } from "./item-nodes.js";
export type { ItemNode } from "./item-nodes.js";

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
    out.push(...levelDrafts(item, withItem, accepted, rejected));
  }

  const itemByName = new Map(spec.items.map((item) => [item.name, item]));
  for (const rule of spec.rules) out.push(...ruleDrafts(spec, rule, base, itemByName));
  return out;
}

function levelDrafts(item: Item, withItem: (item: Item, value: Slot) => State, accepted: number, rejected: number): Draft[] {
  const out: Draft[] = [];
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
  return out;
}

function ruleDrafts(spec: Spec, rule: Rule, base: State, itemByName: Map<string, Item>): Draft[] {
  const out: Draft[] = [];
  const accepted = spec.output.accepted.status;
  const rejected = spec.output.rejected.status;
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
  return out;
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
