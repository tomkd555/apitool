import { validValues } from "./choices.js";
import { ABSENT, type Slot } from "./item-nodes.js";
import { toText } from "./json.js";
import { ruleHolds, ruleSatisfied, type State } from "./judge.js";
import type { Item, Json, Rule, Spec } from "./schema.js";
import { baseValue } from "./values.js";

function relatedItems(spec: Spec): Item[] {
  const names = new Set<string>();
  for (const rule of spec.rules) {
    for (const { item } of rule.when) names.add(item);
    for (const item of [...rule.require, ...rule.forbid]) names.add(item);
  }
  return spec.items.filter((item) => names.has(item.name));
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
