import { toText } from "./json.js";
import { PictRunner } from "@takeyaqa/pict-wasm";
import { judgeInput, ruleSatisfied, type State, stateToInput } from "./judge.js";
import { baseState, edgeRows, type Row } from "./matrix.js";
import { adjust } from "./adjust.js";
import { type Item, type Json, rootItem, type Spec } from "./schema.js";
import { baseValue } from "./values.js";
import { validValues } from "./choices.js";

export interface Pattern {
  id: string;
  row: string;
  input: Json;
  expected: "accept" | "reject";
  reason?: string;
  response: { status: number };
}

const UNSPECIFIED = Symbol("unspecified");
type Slot = Json | typeof UNSPECIFIED;

/** An item with the values the combinations take, "not specified" last. */
interface Parameter {
  item: Item;
  values: Slot[];
}

/** One value for each of the combined items: pairs of parameter index and value index, in parameter order. */
export type Tuple = Array<[parameter: number, value: number]>;

export interface Missing {
  type: "row" | "accept" | "combination";
  /** For `row`: the row kind and target. */
  row?: string;
  /** For `accept`: the id of a pattern whose input the spec rejects, and the reasons. */
  id?: string;
  reasons?: string[];
  /** For `combination`: the values no accepted pattern holds together. */
  combination?: Array<{ item: string; specified: boolean; value?: Json }>;
}

export interface Check {
  ok: boolean;
  missing: Missing[];
}

function parameters(spec: Spec): Parameter[] {
  return spec.items.map((item) => {
    const valid = validValues(item.schema);
    const values: Slot[] = valid.length > 0 ? valid : [baseValue(item.schema)];
    if (!item.required) values.push(UNSPECIFIED);
    return { item, values };
  });
}

function sameSlot(a: Slot, b: Slot): boolean {
  if (a === UNSPECIFIED || b === UNSPECIFIED) return a === b;
  return toText(a) === toText(b);
}

function slotOf(state: State, item: Item): Slot {
  return state.has(item.name) ? (state.get(item.name) as Json) : UNSPECIFIED;
}

function holds(state: State, params: Parameter[], tuple: Tuple): boolean {
  return tuple.every(([p, v]) => {
    const parameter = params[p] as Parameter;
    return sameSlot(slotOf(state, parameter.item), parameter.values[v] as Slot);
  });
}

function order(spec: Spec, params: Parameter[]): number {
  return Math.min(spec.combination, params.length);
}

/** Every choice of `size` parameters with one value each. */
function enumerate(params: Parameter[], size: number): Tuple[] {
  const out: Tuple[] = [];
  // Parameters are chosen first and values second, so that all tuples of one
  // choice of parameters stay together.
  const choose = (chosen: number[], from: number): void => {
    if (chosen.length === size) {
      const fill = (tuple: Tuple): void => {
        if (tuple.length === size) {
          out.push([...tuple]);
          return;
        }
        const p = chosen[tuple.length] as number;
        const count = (params[p] as Parameter).values.length;
        for (let v = 0; v < count; v += 1) {
          tuple.push([p, v]);
          fill(tuple);
          tuple.pop();
        }
      };
      fill([]);
      return;
    }
    for (let p = from; p < params.length; p += 1) {
      choose([...chosen, p], p + 1);
    }
  };
  if (size > 0) choose([], 0);
  return out;
}

/** Whether some assignment of every parameter holds `tuple` and meets every rule. */
function extendable(spec: Spec, params: Parameter[], tuple: Tuple, memo: Map<string, boolean>): boolean {
  const related = new Set<string>();
  for (const rule of spec.rules) {
    for (const { item } of rule.when) related.add(item);
    for (const name of [...rule.require, ...rule.forbid]) related.add(name);
  }
  const fixed = tuple.filter(([p]) => related.has((params[p] as Parameter).item.name));
  const key = fixed.map(([p, v]) => `${p}:${v}`).join(",");
  const known = memo.get(key);
  if (known !== undefined) return known;

  const state: State = new Map();
  const free: Parameter[] = [];
  for (const [index, parameter] of params.entries()) {
    if (!related.has(parameter.item.name)) continue;
    const pinned = fixed.find(([p]) => p === index);
    if (!pinned) {
      free.push(parameter);
    } else {
      const slot = parameter.values[pinned[1]] as Slot;
      if (slot !== UNSPECIFIED) state.set(parameter.item.name, slot);
    }
  }
  const position = new Map(free.map((parameter, index) => [parameter.item.name, index]));
  const decidedAt = spec.rules.map((rule) =>
    Math.max(-1, ...[...rule.when.map((w) => w.item), ...rule.require, ...rule.forbid].map((name) => position.get(name) ?? -1)),
  );
  const search = (index: number): boolean => {
    if (!spec.rules.every((rule, r) => decidedAt[r] !== index - 1 || ruleSatisfied(rule, state))) return false;
    if (index === free.length) return true;
    const parameter = free[index] as Parameter;
    for (const slot of parameter.values) {
      if (slot === UNSPECIFIED) state.delete(parameter.item.name);
      else state.set(parameter.item.name, slot);
      if (search(index + 1)) return true;
    }
    state.delete(parameter.item.name);
    return false;
  };
  const result = search(0);
  memo.set(key, result);
  return result;
}

/** The tuples that some input can hold while it meets every rule. */
export function necessaryTuples(spec: Spec): { all: number; necessary: Tuple[] } {
  const params = parameters(spec);
  const all = enumerate(params, order(spec, params));
  const memo = new Map<string, boolean>();
  return { all: all.length, necessary: all.filter((tuple) => extendable(spec, params, tuple, memo)) };
}

function pictModel(spec: Spec, params: Parameter[]): { model: Array<{ name: string; values: string }>; constraints: string } {
  const model = params.map((parameter, p) => ({
    name: `p${p + 1}`,
    values: parameter.values.map((_, v) => `v${v + 1}`).join(", "),
  }));
  const index = new Map(params.map((parameter, p) => [parameter.item.name, p]));
  const unspecified = (name: string): string => {
    const p = index.get(name) as number;
    return `[p${p + 1}] {op} "v${(params[p] as Parameter).values.length}"`;
  };
  const lines: string[] = [];
  for (const rule of spec.rules) {
    const conditions: string[] = [];
    for (const entry of rule.when) {
      if (entry.present !== undefined) {
        // An item with a condition on its presence is optional, so "not specified" is its last value.
        conditions.push(unspecified(entry.item).replace("{op}", entry.present ? "<>" : "="));
        continue;
      }
      const p = index.get(entry.item) as number;
      const v = (params[p] as Parameter).values.findIndex((slot) => slot === entry.value);
      if (v === -1) {
        conditions.length = 0;
        break;
      }
      conditions.push(`[p${p + 1}] = "v${v + 1}"`);
    }
    // A `when` value outside the combined values never occurs, so the rule needs no constraint.
    if (conditions.length === 0) continue;
    const results = [
      ...rule.require.map((name) => unspecified(name).replace("{op}", "<>")),
      ...rule.forbid.map((name) => unspecified(name).replace("{op}", "=")),
    ];
    lines.push(`IF ${conditions.join(" AND ")} THEN ${results.join(" AND ")};`);
  }
  return { model, constraints: lines.join("\n") };
}

async function pictStates(spec: Spec, params: Parameter[]): Promise<State[]> {
  if (params.length === 0) {
    return [];
  }
  const runner = await PictRunner.create();
  const { model, constraints } = pictModel(spec, params);
  const output = runner.run(model, {
    ...(constraints === "" ? {} : { constraintsText: constraints }),
    options: { orderOfCombinations: order(spec, params) },
  });
  const columns = output.result.header.map((name) => Number(name.slice(1)) - 1);
  return output.result.body.map((line) => {
    const state: State = new Map();
    line.forEach((cell, column) => {
      const parameter = params[columns[column] as number] as Parameter;
      const slot = parameter.values[Number(cell.slice(1)) - 1] as Slot;
      if (slot !== UNSPECIFIED) state.set(parameter.item.name, slot);
    });
    return state;
  });
}

function describeTuple(params: Parameter[], tuple: Tuple): Missing {
  return {
    type: "combination",
    combination: tuple.map(([p, v]) => {
      const parameter = params[p] as Parameter;
      const slot = parameter.values[v] as Slot;
      return slot === UNSPECIFIED
        ? { item: parameter.item.name, specified: false }
        : { item: parameter.item.name, specified: true, value: slot };
    }),
  };
}

function inputState(spec: Spec, input: Json): State {
  const state: State = new Map();
  if (typeof input !== "object" || input === null || Array.isArray(input)) return state;
  const root = rootItem(spec);
  if (root && Object.hasOwn(input, root.location)) state.set(root.name, input[root.location] as Json);
  for (const item of spec.items) {
    const container = item === root ? undefined : input[item.location];
    if (typeof container === "object" && container !== null && !Array.isArray(container) && Object.hasOwn(container, item.name)) {
      state.set(item.name, container[item.name] as Json);
    }
  }
  return state;
}

/** One pattern per row, then the combinations of valid values, then the edges. */
export async function buildPatterns(spec: Spec, rows: Row[]): Promise<Pattern[]> {
  const patterns: Pattern[] = rows.map((row) => {
    const pattern: Pattern = { id: `${spec.endpoint}/P${row.no}`, row: row.row, input: row.input, expected: row.expected, response: { status: row.status } };
    return row.reason === undefined ? pattern : { id: pattern.id, row: pattern.row, input: pattern.input, expected: pattern.expected, reason: row.reason, response: pattern.response };
  });

  const params = parameters(spec);
  const fromPict = await pictStates(spec, params);
  const states = [...fromPict];
  for (const tuple of necessaryTuples(spec).necessary) {
    if (fromPict.some((state) => holds(state, params, tuple))) continue;
    const state = baseState(spec);
    for (const [p, v] of tuple) {
      const parameter = params[p] as Parameter;
      const slot = parameter.values[v] as Slot;
      if (slot === UNSPECIFIED) state.delete(parameter.item.name);
      else state.set(parameter.item.name, slot);
    }
    const adjusted = adjust(
      spec,
      state,
      tuple.map(([p]) => (params[p] as Parameter).item.name),
      spec.rules,
    );
    if (adjusted) states.push(adjusted);
  }
  states.forEach((state, index) => {
    patterns.push({
      id: `${spec.endpoint}/C${index + 1}`,
      row: "combination",
      input: stateToInput(spec, state),
      expected: "accept",
      response: { status: spec.output.accepted.status },
    });
  });
  edgeRows(spec).forEach((edge, index) => {
    const pattern: Pattern = { id: `${spec.endpoint}/E${index + 1}`, row: edge.row, input: edge.input, expected: edge.expected, response: { status: edge.status } };
    patterns.push(edge.reason === undefined ? pattern : { id: pattern.id, row: pattern.row, input: pattern.input, expected: pattern.expected, reason: edge.reason, response: pattern.response });
  });
  return patterns;
}

export function checkCoverage(spec: Spec, rows: Row[], patterns: Pattern[]): Check {
  const missing: Missing[] = [];
  for (const row of rows) {
    if (!patterns.some((pattern) => pattern.id === `${spec.endpoint}/P${row.no}` && pattern.row === row.row)) {
      missing.push({ type: "row", row: row.row });
    }
  }
  const accepted = patterns.filter((pattern) => pattern.expected === "accept");
  for (const pattern of accepted) {
    const reasons = judgeInput(spec, pattern.input);
    if (reasons.length > 0) missing.push({ type: "accept", id: pattern.id, reasons });
  }
  const params = parameters(spec);
  const states = accepted.map((pattern) => inputState(spec, pattern.input));
  for (const tuple of necessaryTuples(spec).necessary) {
    if (!states.some((state) => holds(state, params, tuple))) missing.push(describeTuple(params, tuple));
  }
  return { ok: missing.length === 0, missing };
}

/** The content of a `<endpoint>.patterns.json` file. */
export function patternsJson(patterns: Pattern[]): string {
  return `${toText(patterns, 2)}\n`;
}
