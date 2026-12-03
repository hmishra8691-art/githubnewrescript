import { WAVE_FIELD, type Condition, type SurveyDefinition, type Wave, type WavePlan, type WaveVariableSnapshot, type VariableDef } from "@rescript/schema";
import { buildVariableDictionary } from "./variables.js";

/**
 * THE WAVE MANAGER (Level 5 roadmap P6, Phase 3 — 2026-12-03): one questionnaire across the waves of a tracker.
 *
 *   startTracking      the first wave: the plan is made and the embedded field WAVE is set to its id
 *   startWave          the next wave: how every tracked question was asked in the wave now ending is recorded as
 *                      the baseline, the new wave becomes current, and WAVE takes its id. Questions limited to
 *                      other waves stop being asked by themselves
 *   setTracked         which questions' trends matter
 *   setWaveOnly        a question asked only in the waves named (an ad hoc module, a seasonal block), written as
 *                      display logic on WAVE beside whatever logic the question already has
 *   waveOverview       per wave: how many questions it asks; for the current wave: what is new, what was retired,
 *                      and which tracked questions have no baseline yet
 *   waveVariablesOf    the variables of a set of questions as they are asked now: name, wording, answers and codes
 *
 * WHETHER A TRACKED QUESTION STILL TRENDS is not decided here: the baseline is compared with the questionnaire by
 * the same continuity check an imported tracker gets (I7), so there is one set of rules for "this breaks a trend".
 *
 * Every function returns a new definition and leaves its input alone. Pure.
 */
export { WAVE_FIELD };
type Def = SurveyDefinition;
type Node = { type?: string; id?: string; fields?: { name: string; source: string; value?: string }[]; children?: Node[]; branches?: { children: Node[] }[]; otherwise?: Node[] };
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const WAVE_NODE = "wave_field";

export const wavePlanOf = (def: Def): WavePlan | null => def.waves ?? null;

const trackedVar = (v: VariableDef) => !!v.questionId && !v.derived && v.responseType !== "system" && v.loopVar === undefined;
/** the variables of these questions (all asked questions when none are named) as they are asked now */
export function waveVariablesOf(def: Def, questionIds?: readonly string[]): WaveVariableSnapshot[] {
  const only = questionIds ? new Set(questionIds) : null;
  return buildVariableDictionary(def).filter((v) => trackedVar(v) && (!only || only.has(v.questionId!))).map((v) => ({
    name: v.name, questionId: v.questionId!, label: v.label, ...(v.questionText ? { text: v.questionText } : {}), responseType: v.responseType,
    values: v.valueCodes.map((c) => [String(c), v.valueLabels[String(c)] ?? ""] as [string, string]),
  }));
}

/** WAVE = id as a fixed embedded field at the very start of the flow (made once, then updated in place) */
function setWaveField(def: Def, id: string): void {
  const flow = def.flow as unknown as Node[];
  let node = flow.find((n) => n.type === "embedded_data" && (n.id === WAVE_NODE || (n.fields ?? []).some((f) => f.name === WAVE_FIELD)));
  if (!node) { node = { type: "embedded_data", id: WAVE_NODE, fields: [] }; flow.unshift(node); }
  const f = (node.fields ??= []).find((x) => x.name === WAVE_FIELD);
  if (f) { f.source = "static"; f.value = id; } else node.fields.push({ name: WAVE_FIELD, source: "static", value: id });
}

const ID = /^[A-Za-z0-9_-]{1,20}$/;
export type WaveResult = { ok: true; def: Def } | { ok: false; problem: string };
const wave = (w: { id: string; label?: string; period?: string }, def: Def, now?: string): Wave => ({ id: w.id, label: (w.label ?? "").trim().slice(0, 80) || w.id, ...(w.period?.trim() ? { period: w.period.trim().slice(0, 40) } : {}), ...(now ? { startedAt: now } : {}), fromVersion: def.meta.version });

export function startTracking(def: Def, first: { id: string; label?: string; period?: string }, now?: string): WaveResult {
  if (def.waves) return { ok: false, problem: "This survey already has waves. Start the next wave instead." };
  if (!ID.test(first.id)) return { ok: false, problem: "A wave's id is up to 20 letters, digits, hyphens or underscores (it is stored with every response)." };
  const next = clone(def);
  next.waves = { current: first.id, waves: [wave(first, def, now)], tracked: [], baseline: [] };
  setWaveField(next, first.id);
  return { ok: true, def: next };
}

export function startWave(def: Def, w: { id: string; label?: string; period?: string }, now?: string): WaveResult {
  const plan = def.waves;
  if (!plan) return { ok: false, problem: "Start tracking waves first." };
  if (!ID.test(w.id)) return { ok: false, problem: "A wave's id is up to 20 letters, digits, hyphens or underscores (it is stored with every response)." };
  if (plan.waves.some((x) => x.id.toLowerCase() === w.id.toLowerCase())) return { ok: false, problem: `There is already a wave “${w.id}”. A wave's id is stored with its responses, so it cannot be used twice.` };
  if (plan.waves.length >= 200) return { ok: false, problem: "A survey holds at most 200 waves." };
  const next = clone(def);
  const have = new Set(def.questions.map((q) => q.id));
  const tracked = plan.tracked.filter((id) => have.has(id));
  /* how the tracked questions were asked in the wave now ending: what the new wave is measured against */
  next.waves = { current: w.id, waves: [...plan.waves, wave(w, def, now)], tracked, baselineWave: plan.current, baseline: waveVariablesOf(def, tracked) };
  setWaveField(next, w.id);
  return { ok: true, def: next };
}

export function setTracked(def: Def, questionIds: readonly string[]): WaveResult {
  if (!def.waves) return { ok: false, problem: "Start tracking waves first." };
  const have = new Set(def.questions.map((q) => q.id));
  const next = clone(def);
  next.waves!.tracked = [...new Set(questionIds)].filter((id) => have.has(id));
  /* a question no longer tracked has no baseline to answer to */
  const keep = new Set(next.waves!.tracked);
  next.waves!.baseline = next.waves!.baseline.filter((v) => keep.has(v.questionId));
  return { ok: true, def: next };
}

/* ---- a question asked only in some waves: display logic on WAVE */

type C = { type?: string; op?: string; operator?: string; value?: unknown; source?: { kind?: string; ref?: string }; children?: C[] };
const isWaveRule = (c: C | undefined): boolean => !!c && c.type === "rule" && c.source?.kind === "embedded" && c.source.ref === WAVE_FIELD && c.operator === "in" && Array.isArray(c.value);
/** the waves a question is limited to, or null when it is asked in every wave */
export function waveOnlyOf(q: { displayLogic?: unknown }): string[] | null {
  const c = q.displayLogic as C | undefined;
  if (isWaveRule(c)) return (c!.value as unknown[]).map(String);
  if (c?.type === "group" && c.op === "and") { const r = (c.children ?? []).find(isWaveRule); if (r) return (r.value as unknown[]).map(String); }
  return null;
}

export function setWaveOnly(def: Def, questionId: string, waves: readonly string[] | null): WaveResult {
  const plan = def.waves;
  if (!plan) return { ok: false, problem: "Start tracking waves first." };
  const next = clone(def);
  const q = next.questions.find((x) => x.id === questionId);
  if (!q) return { ok: false, problem: "That question is not in the survey." };
  const known = new Set(plan.waves.map((w) => w.id));
  const list = waves ? [...new Set(waves)].filter((w) => known.has(w)) : [];
  if (waves && !list.length) return { ok: false, problem: "Name at least one of this survey's waves, or clear the limit." };
  if (list.length && plan.tracked.includes(questionId)) return { ok: false, problem: `${q.code} is tracked, so it is asked in every wave. Stop tracking it before limiting it to some waves.` };
  const rule = list.length ? ({ type: "rule", source: { kind: "embedded", ref: WAVE_FIELD }, operator: "in", value: list } as unknown as Condition) : null;
  const cur = q.displayLogic as C | undefined;
  /* the question's own logic is kept: the wave rule sits beside it in an AND */
  const own: C | undefined = isWaveRule(cur) ? undefined : cur?.type === "group" && cur.op === "and" && (cur.children ?? []).some(isWaveRule) ? (() => { const rest = (cur.children ?? []).filter((c) => !isWaveRule(c)); return rest.length === 1 ? rest[0] : rest.length ? { ...cur, children: rest } : undefined; })() : cur;
  if (!rule) { if (own) q.displayLogic = own as unknown as Condition; else delete q.displayLogic; }
  else q.displayLogic = (own ? { type: "group", op: "and", children: [rule, own] } : rule) as unknown as Condition;
  return { ok: true, def: next };
}

export interface WaveOverview {
  current: Wave;
  waves: (Wave & { asks: number; onlyHere: number; isCurrent: boolean })[];
  tracked: { id: string; code: string; hasBaseline: boolean }[];
  /** asked in the current wave and limited to it alone */
  onlyThisWave: { id: string; code: string }[];
  /** in the survey, and not asked in the current wave */
  notThisWave: { id: string; code: string; waves: string[] }[];
  /** tracked questions that are no longer in the survey */
  trackedMissing: string[];
  sentence: string;
}
const CONTENT = /^(html|descriptive|text_block|info|content)/;

export function waveOverview(def: Def): WaveOverview | null {
  const plan = def.waves;
  if (!plan) return null;
  const current = plan.waves.find((w) => w.id === plan.current) ?? plan.waves[plan.waves.length - 1]!;
  const qs = def.questions.filter((q) => !CONTENT.test(q.type));
  const only = new Map(qs.map((q) => [q.id, waveOnlyOf(q)]));
  const asksIn = (id: string) => qs.filter((q) => { const o = only.get(q.id); return !o || o.includes(id); });
  const based = new Set(plan.baseline.map((v) => v.questionId));
  const byId = new Map(def.questions.map((q) => [q.id, q]));
  const tracked = plan.tracked.filter((id) => byId.has(id)).map((id) => ({ id, code: byId.get(id)!.code, hasBaseline: based.has(id) }));
  const onlyThisWave = qs.filter((q) => { const o = only.get(q.id); return !!o && o.length === 1 && o[0] === current.id; }).map((q) => ({ id: q.id, code: q.code }));
  const notThisWave = qs.filter((q) => { const o = only.get(q.id); return !!o && !o.includes(current.id); }).map((q) => ({ id: q.id, code: q.code, waves: only.get(q.id)! }));
  const trackedMissing = [...new Set(plan.baseline.filter((v) => !byId.has(v.questionId)).map((v) => v.name))];
  const n = asksIn(current.id).length;
  const sentence = `${current.label}${current.period ? ` (${current.period})` : ""} is wave ${plan.waves.findIndex((w) => w.id === current.id) + 1} of ${plan.waves.length}. It asks ${n} question${n === 1 ? "" : "s"}; ${tracked.length} ${tracked.length === 1 ? "is" : "are"} tracked${plan.baselineWave ? ` against ${plan.waves.find((w) => w.id === plan.baselineWave)?.label ?? plan.baselineWave}` : " (the first wave: there is nothing to compare with yet)"}.${notThisWave.length ? ` ${notThisWave.length} ${notThisWave.length === 1 ? "is" : "are"} not asked this wave.` : ""}`;
  return {
    current, tracked, onlyThisWave, notThisWave, trackedMissing, sentence,
    waves: plan.waves.map((w) => ({ ...w, asks: asksIn(w.id).length, onlyHere: qs.filter((q) => { const o = only.get(q.id); return !!o && o.length === 1 && o[0] === w.id; }).length, isCurrent: w.id === current.id })),
  };
}
