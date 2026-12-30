import type { Question } from "@rescript/schema";
import { taskText } from "./taskWords.js";

/**
 * JOURNEY MAP (December 2026 audit, P3) — how an experience felt, stage by stage.
 *
 * The audit left this out for want of a settled data shape. The shape settled on here is the one a journey map
 * is always drawn as: a fixed line of STAGES (the question's rows, in order), and at each stage
 *
 *     s      how it felt, on a scale centred on neutral: −2 … +2 (settings.journeyScale 5, the default) or −3 … +3 (7)
 *     tp     the touchpoints used there, from the question's options (optional; none offered = none asked)
 *     note   what happened, in the respondent's words (settings.journeyNotes: "off" | "optional" | "required";
 *            "low" asks for it only at a stage scored below neutral — where the pain points are)
 *     na     true when the respondent did not go through that stage (settings.journeySkip, default allowed)
 *
 * THE ANSWER:   { [stageCode]: { s?: number, tp?: string[], note?: string, na?: true } }
 *
 * Everything else — the emotion curve, the low point, touchpoints by stage — is read from that.
 */
export interface JourneyStage { s?: number; tp?: string[]; note?: string; na?: boolean }
export type JourneyAnswer = Record<string, JourneyStage>;
export type JourneyNotes = "off" | "optional" | "required" | "low";

type Q = Pick<Question, "settings" | "rows" | "options">;
export const journeyHalf = (q: Pick<Question, "settings">): number => ((q.settings as { journeyScale?: number }).journeyScale === 7 ? 3 : 2);
export const journeyNotesOf = (q: Pick<Question, "settings">): JourneyNotes => { const v = (q.settings as { journeyNotes?: string }).journeyNotes; return v === "off" || v === "required" || v === "low" ? v : "optional"; };
export const journeySkipAllowed = (q: Pick<Question, "settings">): boolean => (q.settings as { journeySkip?: boolean }).journeySkip !== false;
export const journeyStagesOf = (q: Pick<Question, "rows">) => (q.rows ?? []).map((r) => ({ code: String(r.code), label: String(r.label ?? "").replace(/<[^>]*>/g, "").trim() || String(r.code) }));
export const journeyTouchpointsOf = (q: Pick<Question, "options">) => (q.options ?? []).map((o) => ({ code: String(o.code), label: String(o.label ?? "").replace(/<[^>]*>/g, "").trim() || String(o.code) }));
export const JOURNEY_MAX_NOTE = 600;

/** the words for a score: −2 "Very negative" … +2 "Very positive" (7 points add "Extremely") */
export function journeyScoreLabel(score: number, half = 2): string {
  if (score === 0) return "Neutral";
  const a = Math.abs(score), side = score < 0 ? "negative" : "positive";
  const word = half === 3 ? ["", "Slightly", "Quite", "Extremely"][a] : ["", "Somewhat", "Very"][a];
  return `${word} ${side}`;
}

/** one stored answer, cleaned: unknown stages dropped, scores held to the scale, touchpoints to the options */
export function journeyAnswerOf(q: Q, value: unknown): JourneyAnswer {
  let raw: unknown = value;
  if (typeof raw === "string") { try { raw = JSON.parse(raw); } catch { return {}; } }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const half = journeyHalf(q), known = new Set(journeyTouchpointsOf(q).map((t) => t.code));
  const out: JourneyAnswer = {};
  for (const st of journeyStagesOf(q)) {
    const x = (raw as Record<string, unknown>)[st.code];
    if (!x || typeof x !== "object") continue;
    const o = x as Record<string, unknown>;
    const stage: JourneyStage = {};
    if (o.na === true) stage.na = true;
    const s = Number(o.s);
    if (!stage.na && o.s != null && o.s !== "" && Number.isInteger(s) && Math.abs(s) <= half) stage.s = s;
    if (!stage.na && Array.isArray(o.tp)) { const tp = [...new Set(o.tp.map(String))].filter((c) => known.has(c)); if (tp.length) stage.tp = tp; }
    if (!stage.na && typeof o.note === "string" && o.note.trim()) stage.note = o.note.trim().slice(0, JOURNEY_MAX_NOTE);
    if (stage.na || stage.s != null || stage.tp || stage.note) out[st.code] = stage;
  }
  return out;
}

/** has the respondent dealt with this stage — scored it, or said they did not go through it */
export const journeyStageDone = (st: JourneyStage | undefined): boolean => !!st && (st.na === true || st.s != null);

/** what stops the answer being submitted, in the respondent's words */
export function journeyProblems(q: Q & Pick<Question, "required">, value: unknown, ui?: Record<string, string>): string[] {
  const a = journeyAnswerOf(q, value);
  const stages = journeyStagesOf(q), notes = journeyNotesOf(q);
  const touched = Object.keys(a).length > 0;
  if (!touched && !q.required) return [];
  const out: string[] = [];
  const named = (xs: { label: string }[]) => xs.map((m) => `“${m.label}”`).join(", ");
  const missing = stages.filter((st) => !journeyStageDone(a[st.code]));
  if (q.required && missing.length) {
    /* each case is a whole sentence of its own, so a translation never has to be assembled from halves */
    const main = missing.length === stages.length ? taskText(ui, "journey_required_all") : missing.length === 1 ? taskText(ui, "journey_required_one", { stage: missing[0].label }) : taskText(ui, "journey_required_some", { stages: named(missing) });
    out.push(journeySkipAllowed(q) && missing.length < stages.length ? `${main} ${taskText(ui, "journey_or_skip", { skip: taskText(ui, "journey_skip") })}` : main);
  }
  if (q.required && stages.length && stages.every((st) => a[st.code]?.na)) out.push(taskText(ui, "journey_one_scored"));
  const needNote = stages.filter((st) => { const x = a[st.code]; return x && x.s != null && !x.note && (notes === "required" || (notes === "low" && x.s < 0)); });
  if (needNote.length) out.push(taskText(ui, notes === "low" ? "journey_note_missing_low" : "journey_note_missing", { stages: named(needNote) }));
  return out;
}

export interface JourneySummary { scored: number; mean: number | null; low: string | null; high: string | null; lowScore: number | null; highScore: number | null }
/** the respondent's own journey in a line: how many stages scored, the mean, and the lowest and highest stage (the first, on a tie) */
export function journeySummary(q: Q, value: unknown): JourneySummary {
  const a = journeyAnswerOf(q, value);
  const scored = journeyStagesOf(q).map((st) => ({ code: st.code, s: a[st.code]?.s })).filter((x): x is { code: string; s: number } => x.s != null);
  if (!scored.length) return { scored: 0, mean: null, low: null, high: null, lowScore: null, highScore: null };
  let low = scored[0], high = scored[0];
  for (const x of scored) { if (x.s < low.s) low = x; if (x.s > high.s) high = x; }
  return { scored: scored.length, mean: Math.round((scored.reduce((t, x) => t + x.s, 0) / scored.length) * 100) / 100, low: low.code, high: high.code, lowScore: low.s, highScore: high.s };
}

/** the columns one answer writes (variables.ts declares the same ones, in the same order) */
export function journeyColumns(q: Q, varName: string, value: unknown): Record<string, number | string> {
  const a = journeyAnswerOf(q, value);
  const tps = journeyTouchpointsOf(q), notes = journeyNotesOf(q) !== "off";
  const out: Record<string, number | string> = {};
  for (const st of journeyStagesOf(q)) {
    const x = a[st.code];
    out[`${varName}_${st.code}`] = x?.s ?? "";
    if (journeySkipAllowed(q)) out[`${varName}_${st.code}_NA`] = x ? (x.na ? 1 : 0) : "";
    for (const t of tps) out[`${varName}_${st.code}_TP_${t.code}`] = x && !x.na ? (x.tp?.includes(t.code) ? 1 : 0) : "";
    if (notes) out[`${varName}_${st.code}_NOTE`] = x?.note ?? "";
  }
  const s = journeySummary(q, value);
  out[`${varName}_MEAN`] = s.mean ?? "";
  out[`${varName}_LOW`] = s.low ?? "";
  out[`${varName}_HIGH`] = s.high ?? "";
  return out;
}

/** what is wrong with the question as set up */
export function lintJourneyMap(q: Q & Pick<Question, "code">): string[] {
  const stages = journeyStagesOf(q);
  const out: string[] = [];
  if (stages.length < 2) out.push(`${q.code}: a journey needs at least two stages — add them as the question's rows, in the order they happen`);
  if (stages.length > 12) out.push(`${q.code}: ${stages.length} stages is more than fits on a screen — keep to 12 or fewer, or split the journey in two`);
  if (stages.some((s) => !/^[A-Za-z0-9_]{1,24}$/.test(s.code))) out.push(`${q.code}: a stage's code may only have letters, digits and _`);
  return out;
}
