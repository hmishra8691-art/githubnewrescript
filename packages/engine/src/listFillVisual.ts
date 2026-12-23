import type { Condition, ListFill, ListFillDestination, ListFillMethod, ListFillOption, Question, SurveyDefinition } from "@rescript/schema";
import { ruleToStep, stepToRule, visualKind, autoLabel, type StepInput, type VisualStep } from "./quotaVisual.js";

/**
 * THE VISUAL BUILDER FOR A LIST FILL (a "conditional list field") — its logic, with no screen (2026-12-23).
 *
 * A List Fill reads a list (usually the answers someone chose at a question), keeps the items that are allowed,
 * and puts one or more of them into destination questions, the first destination getting the first item. All of
 * that already exists: the schema, the engine that decides, the counters. This module adds no rule to it. It is
 * the arithmetic behind a picture of the same configuration:
 *
 *   SOURCE question  ->  ITEMS in the order they are tried  ->  DESTINATION fields, first to last
 *
 *   items in order        `listFillOrder`: the engine tries a lower priority number first, an item without one
 *                         after every item that has one, and items sharing a number as one band
 *   dragging an item      `moveListFillItem`: writes priority 1, 2, 3… in the new order. Only the numbers change.
 *   "only when"           `itemCondition` / `setItemCondition`: one plain sentence about one question, stored in
 *                         the item's existing `eligibleWhen`. Anything else stays as written, for the Advanced editor.
 *   destinations          `destinationSlots` / `moveDestination` / `addDestination`
 *
 * Nothing is stored for the picture; it is read from the List Fill each time, so it and the Advanced editor are
 * two views of one object.
 */

/** Methods that walk the items in priority order: for these, the order on screen is the order tried. */
const ORDERED = new Set<ListFillMethod>(["highest_priority", "priority_quota", "priority_random", "custom"]);
export const listFillUsesOrder = (method: ListFillMethod): boolean => ORDERED.has(method);

export interface OrderedItem {
  code: string; label: string;
  /** position in `listFill.options`, which is left as it is */
  index: number;
  priority?: number;
  /** shares its priority number with another item: the engine treats them as one band (random between them by default) */
  tied: boolean;
  /** has no priority number: tried after every item that has one */
  unranked: boolean;
  eligible: boolean;
}

const labelOf = (o: ListFillOption, source: readonly { code: string | number; label?: string }[]) =>
  String(o.label ?? source.find((x) => String(x.code) === String(o.code))?.label ?? o.code).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

/** The items in the order the engine tries them. Stable: items the engine sees as equal keep the order they were written in. */
export function listFillOrder(lf: Pick<ListFill, "options">, sourceItems: readonly { code: string | number; label?: string }[] = []): OrderedItem[] {
  const seen = new Map<number, number>();
  for (const o of lf.options) if (o.priority != null) seen.set(o.priority, (seen.get(o.priority) ?? 0) + 1);
  const unranked = lf.options.filter((o) => o.priority == null).length;
  return lf.options
    .map((o, index) => ({ code: String(o.code), label: labelOf(o, sourceItems), index, priority: o.priority ?? undefined, tied: o.priority != null ? (seen.get(o.priority) ?? 0) > 1 : unranked > 1, unranked: o.priority == null, eligible: o.eligible !== false }))
    .sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity) || a.index - b.index);
}

/**
 * Put one item before another (or last, with `before` null) and number every item 1, 2, 3… in the new order.
 * The array itself is not reordered and nothing else about an item changes. Items that shared a number stop
 * sharing it: that is what putting them in an order means, and the caller says so before doing it.
 */
export function moveListFillItem(options: readonly ListFillOption[], code: string, before: string | null): ListFillOption[] {
  const order = listFillOrder({ options: [...options] }).map((o) => o.code);
  if (!order.includes(code) || (before !== null && !order.includes(before)) || before === code) return [...options];
  const next = order.filter((c) => c !== code);
  next.splice(before === null ? next.length : next.indexOf(before), 0, code);
  return options.map((o) => ({ ...o, priority: next.indexOf(String(o.code)) + 1 }));
}

/** The source's items that have no row yet, as rows that change nothing (no priority, no limit, allowed). */
export function missingItems(lf: Pick<ListFill, "options">, sourceItems: readonly { code: string | number; label?: string }[]): ListFillOption[] {
  const have = new Set(lf.options.map((o) => String(o.code)));
  return sourceItems.filter((s) => !have.has(String(s.code))).map((s) => ({ code: String(s.code), label: s.label, eligible: true }) as ListFillOption);
}

/* ------------------------------------------------------------ "only when" on an item */

export type ItemCondition =
  | { kind: "none" }
  /** one plain sentence the builder wrote or can read */
  | { kind: "step"; step: VisualStep; text: string }
  /** something else: kept as it is, edited in the Advanced editor */
  | { kind: "advanced" };

export function itemCondition(option: Pick<ListFillOption, "eligibleWhen">, def: Pick<SurveyDefinition, "questions">): ItemCondition {
  const when = option.eligibleWhen as Condition | undefined;
  if (!when || (when.type === "group" && when.op === "and" && !when.children.length)) return { kind: "none" };
  const byId = new Map(def.questions.map((q) => [q.id, q] as const));
  const step = ruleToStep(when, byId);
  if (!step) return { kind: "advanced" };
  return { kind: "step", step, text: `${byId.get(step.questionId)?.code ?? ""}: ${autoLabel([step], byId).replace(new RegExp(`^${byId.get(step.questionId)?.code ?? "\\u0000"} `), "")}` };
}

/** Write (or with `input` null, clear) an item's "only when". Refuses, in words, what `addOptions` would refuse. */
export function setItemCondition(options: readonly ListFillOption[], def: Pick<SurveyDefinition, "questions">, code: string, questionId: string | null, input: StepInput | null): { ok: true; options: ListFillOption[] } | { ok: false; error: string } {
  if (!options.some((o) => String(o.code) === code)) return { ok: false, error: "That item is no longer in the list." };
  if (questionId === null || input === null) return { ok: true, options: options.map((o) => (String(o.code) === code ? (({ eligibleWhen: _gone, ...rest }) => rest as ListFillOption)(o) : o)) };
  const q = def.questions.find((x) => x.id === questionId) as Question | undefined;
  const kind = visualKind(q);
  if (!q || !kind) return { ok: false, error: "That question cannot be used here: it needs one answer, or a set of options." };
  const i = (Array.isArray(input) ? { codes: input } : input) as Exclude<StepInput, readonly string[]>;
  const codes = [...new Set((i.codes ?? []).map(String))];
  const choice = kind === "single" || kind === "multi";
  if (choice) {
    const known = new Set((q.options ?? []).map((o) => String(o.code)));
    if (!codes.length) return { ok: false, error: "Tick at least one option." };
    const bad = codes.find((c) => !known.has(c));
    if (bad) return { ok: false, error: `${q.code} has no option "${bad}".` };
    if (i.mode === "all" && kind !== "multi") return { ok: false, error: `${q.code} takes one answer, so nobody can have chosen all of several options.` };
  } else if (kind === "text" ? !i.text?.value?.trim() : !(i.range?.min?.toString().trim() || i.range?.max?.toString().trim())) {
    return { ok: false, error: kind === "text" ? "Type the text to look for." : "Give a lowest value, a highest value, or both." };
  }
  const step: VisualStep = { questionId, codes: choice ? codes.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) : [],
    ...(choice && (i.mode === "none" || (i.mode === "all" && codes.length > 1)) ? { mode: i.mode } : {}),
    ...(!choice && kind !== "text" ? { range: { ...(i.range?.min?.toString().trim() ? { min: i.range.min.toString().trim() } : {}), ...(i.range?.max?.toString().trim() ? { max: i.range.max.toString().trim() } : {}) } } : {}),
    ...(kind === "text" ? { text: { op: i.text!.op === "eq" ? "eq" as const : "contains" as const, value: i.text!.value.trim() } } : {}) };
  const rule = stepToRule(step, kind);
  /* what was written must be what is read back, or the two editors would show different things */
  if (!ruleToStep(rule, new Map(def.questions.map((x) => [x.id, x] as const)))) return { ok: false, error: "That value cannot be used: check the number or the day (YYYY-MM-DD)." };
  return { ok: true, options: options.map((o) => (String(o.code) === code ? { ...o, eligibleWhen: rule } : o)) };
}

/* ------------------------------------------------------------ destinations */

export interface DestinationSlot { index: number; questionId: string; slot: number; write: "answer" | "piping_only" }

/**
 * The destinations as slots, first to last. A destination's slot is its `position`, or where it stands in the list.
 * `reorderable` is false when positions were set by hand to something other than 1, 2, 3… (two destinations
 * sharing an item, or a gap): that is a deliberate arrangement, shown as it is and changed only in the Advanced editor.
 */
export function destinationSlots(lf: Pick<ListFill, "destinations">): { slots: DestinationSlot[]; reorderable: boolean } {
  const slots = lf.destinations.map((d, index) => ({ index, questionId: d.questionId, slot: d.position ?? index + 1, write: (d.write ?? "answer") as "answer" | "piping_only" }))
    .sort((a, b) => a.slot - b.slot || a.index - b.index);
  const reorderable = slots.every((s, i) => s.slot === i + 1);
  return { slots, reorderable };
}

/** Put the destination shown at `from` (a place in `destinationSlots().slots`) before the one at `before`, or last. Array order becomes the order; `position` is dropped, which is what 1, 2, 3… means. */
export function moveDestination(destinations: readonly ListFillDestination[], from: number, before: number | null): ListFillDestination[] | null {
  const { slots, reorderable } = destinationSlots({ destinations: [...destinations] });
  if (!reorderable || !slots[from] || (before !== null && !slots[before])) return null;
  const order = slots.map((s) => s.index);
  const moving = order[from];
  const target = before === null ? null : order[before];
  if (target === moving) return [...destinations];
  const next = order.filter((i) => i !== moving);
  next.splice(target === null ? next.length : next.indexOf(target), 0, moving);
  return next.map((i) => { const { position: _p, ...rest } = destinations[i]; return rest as ListFillDestination; });
}

/** Add a destination as the last slot. The same question twice is refused: the second would overwrite the first. */
export function addDestination(destinations: readonly ListFillDestination[], questionId: string, sourceQuestionId?: string): { ok: true; destinations: ListFillDestination[] } | { ok: false; error: string } {
  if (destinations.some((d) => d.questionId === questionId)) return { ok: false, error: "That question already receives an item from this list." };
  if (sourceQuestionId && questionId === sourceQuestionId) return { ok: false, error: "A list cannot fill the question it reads from." };
  const { slots, reorderable } = destinationSlots({ destinations: [...destinations] });
  const d = { questionId, write: "answer", ...(reorderable ? {} : { position: Math.max(0, ...slots.map((s) => s.slot)) + 1 }) } as ListFillDestination;
  return { ok: true, destinations: [...destinations, d] };
}
