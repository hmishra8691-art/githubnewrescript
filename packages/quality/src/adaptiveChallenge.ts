import type { SurveyDefinition } from "@rescript/schema";
import type { ResponseTelemetry } from "./types.js";

/**
 * ADAPTIVE CHALLENGES (Level 5 roadmap F7, Phase 3 — 2026-12-02).
 *
 * A light task shown ONLY to a respondent the session has given reason to doubt — never to everyone, because every
 * extra screen costs honest respondents time and completes. Three kinds:
 *
 *   reask   a question answered earlier is asked again with its answers in another order ("To confirm: which did you
 *           choose?"). A person remembers; a script answering by position does not.
 *   typed   "Please type the word lantern." A script that only clicks, or fills fields with stock text, fails.
 *   image   four small pictures drawn here (no file is fetched): "Which picture shows exactly 3 circles?"
 *
 * WHEN. `sessionDoubt` reads the telemetry so far — pages answered faster than reading allows, answers with no
 * pointer or key event at all, typing at machine speed, a large paste into an open answer, most of the session out
 * of focus — into 0–100 with the reasons. A category the survey does not measure is never counted. At or above the
 * survey's threshold, and under its limit per interview, the next page turn shows one challenge.
 *
 * WHAT A RESULT MEANS. A failed challenge is evidence for a reviewer (rule `challenge.failed`), never an automatic
 * removal: people mis-click and mistype. A passed one is recorded too. These tasks stop scripts; a language-model
 * agent driving a real browser can pass all three (the recorded "careful agent" would), and this does not claim
 * otherwise. The thresholds are stated working values: with no recordings of people, how often an honest respondent
 * is challenged is not measured.
 *
 * Pure and deterministic: the same seed gives the same challenge, so a reviewer can see exactly what was shown.
 */
export type ChallengeKind = "reask" | "typed" | "image";
export interface ChallengeConfig { enabled: boolean; threshold: number; maxPerInterview: number; kinds: ChallengeKind[] }
export const DEFAULT_CHALLENGE_CONFIG: ChallengeConfig = Object.freeze({ enabled: false, threshold: 50, maxPerInterview: 2, kinds: ["reask", "typed", "image"] as ChallengeKind[] }) as ChallengeConfig;

export interface DoubtReason { sign: "speed" | "no_input" | "machine_typing" | "paste" | "out_of_focus"; points: number; observed: string }
export interface SessionDoubt { doubt: number; reasons: DoubtReason[] }

export type ChallengeSpec =
  | { id: string; kind: "reask"; prompt: string; questionId: string; options: { code: string; label: string }[]; expect: string }
  | { id: string; kind: "typed"; prompt: string; expect: string }
  | { id: string; kind: "image"; prompt: string; pictures: { code: string; svg: string; alt: string }[]; expect: string };
export interface ChallengeRecord {
  id: string; kind: ChallengeKind;
  /** ms since the survey started */
  at: number;
  pageId: string;
  doubt: number;
  reasons: string[];
  passed: boolean;
  /** ms from shown to answered */
  ms: number;
  /** reask: the question re-asked */
  questionId?: string;
}

const plain = (s: unknown) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/\{\{[^}]*\}\}/g, "…").replace(/\s+/g, " ").trim();
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const shuffle = <T,>(xs: T[], r: () => number): T[] => { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/** how much reason the session so far gives to doubt a person is answering: 0–100, with what was seen */
export function sessionDoubt(t: ResponseTelemetry | null | undefined): SessionDoubt {
  const reasons: DoubtReason[] = [];
  if (!t) return { doubt: 0, reasons };
  const off = new Set(t.disabled ?? []);
  const left = t.pages.filter((p) => p.leftAt != null && p.questionIds.length > 0);
  /* speed: pages left in under 1.5 s a question */
  if (!off.has("timing") && left.length >= 3) {
    const fast = left.filter((p) => (p.leftAt! - p.enteredAt) / p.questionIds.length < 1500).length;
    if (fast / left.length >= 0.6) reasons.push({ sign: "speed", points: fast === left.length ? 45 : 35, observed: `${fast} of ${left.length} pages were answered in under 1.5 seconds a question` });
  }
  /* answers with no pointer or key event anywhere */
  const changed = Object.values(t.questions).filter((q) => q.changes > 0).length;
  if (!off.has("interaction") && changed >= 3 && t.interaction.pointerEvents + t.interaction.keyEvents === 0) {
    reasons.push({ sign: "no_input", points: 50, observed: `${changed} questions were answered with no pointer or key event recorded` });
  }
  /* typing no person sustains */
  if (!off.has("timing") && !off.has("interaction")) {
    const machine = Object.entries(t.questions).filter(([, q]) => q.typing && q.typing.keys >= 30 && q.typing.meanMs < 50);
    if (machine.length) reasons.push({ sign: "machine_typing", points: 50, observed: `typing ${Math.round(machine[0][1].typing!.meanMs)} ms a key over ${machine[0][1].typing!.keys} keys (the fastest typists sustain about 55)` });
  }
  if (!off.has("clipboard") && t.clipboard.largePastes >= 1) reasons.push({ sign: "paste", points: 25, observed: `${t.clipboard.largePastes} large paste${t.clipboard.largePastes === 1 ? "" : "s"} into an answer` });
  if (!off.has("focus") && left.length >= 2) {
    const elapsed = Math.max(...left.map((p) => p.leftAt!)) - t.startedAt;
    if (elapsed > 20_000 && t.focus.totalOutOfFocusMs / elapsed > 0.5) reasons.push({ sign: "out_of_focus", points: 15, observed: `the survey was out of focus for ${Math.round((t.focus.totalOutOfFocusMs / elapsed) * 100)}% of the time` });
  }
  return { doubt: Math.min(100, reasons.reduce((s, r) => s + r.points, 0)), reasons };
}

const WORDS = ["lantern", "harbour", "meadow", "copper", "window", "pillow", "garden", "marble", "saddle", "velvet", "thimble", "orchard"];
const COUNT_WORD = ["", "one", "two", "three", "four", "five", "six"];
/** one small picture: n shapes on a 96 × 64 card, placed on a fixed grid so they never overlap */
export function shapesSvg(shape: "circle" | "square" | "triangle", n: number, r: () => number): string {
  const cells = shuffle([0, 1, 2, 3, 4, 5], r).slice(0, n);
  const marks = cells.map((c) => {
    const x = 16 + (c % 3) * 32, y = 16 + Math.floor(c / 3) * 32;
    return shape === "circle" ? `<circle cx="${x}" cy="${y}" r="9"/>` : shape === "square" ? `<rect x="${x - 9}" y="${y - 9}" width="18" height="18"/>` : `<polygon points="${x},${y - 10} ${x + 10},${y + 9} ${x - 10},${y + 9}"/>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 64" width="96" height="64" role="img"><rect width="96" height="64" fill="#fff" stroke="#888"/><g fill="#334">${marks}</g></svg>`;
}

/** a question worth re-asking: a visible single choice with 3 to 8 answers, answered, on an earlier page */
function reaskable(def: SurveyDefinition, answers: Record<string, unknown>, currentPageQuestionIds: string[], done: ChallengeRecord[]) {
  const here = new Set(currentPageQuestionIds);
  const used = new Set(done.map((d) => d.questionId));
  return def.questions.filter((q) => (q.type === "single_select" || q.type === "dropdown") && !(q.settings as { hidden?: boolean } | undefined)?.hidden
    && (q.options?.length ?? 0) >= 3 && (q.options?.length ?? 0) <= 8 && !here.has(q.id) && !used.has(q.id)
    && answers[q.id] != null && answers[q.id] !== "" && !Array.isArray(answers[q.id])
    && q.options!.some((o) => String(o.code) === String(answers[q.id])) && !/\{\{/.test(String(q.text ?? "")) && !(q as { carryForward?: unknown }).carryForward);
}

export interface ChooseInput {
  def: SurveyDefinition;
  answers: Record<string, unknown>;
  telemetry: ResponseTelemetry | null | undefined;
  config?: Partial<ChallengeConfig> | null;
  done: ChallengeRecord[];
  /** the page being left */
  pageId: string;
  pageQuestionIds: string[];
  seed: number;
}
/** the challenge to show before the next page, or null: not enabled, not doubtful enough, or the limit is reached */
export function chooseChallenge(i: ChooseInput): { spec: ChallengeSpec; doubt: SessionDoubt } | null {
  const cfg: ChallengeConfig = { ...DEFAULT_CHALLENGE_CONFIG, ...(i.config ?? {}) };
  if (!cfg.enabled || i.done.length >= cfg.maxPerInterview || !cfg.kinds.length) return null;
  const doubt = sessionDoubt(i.telemetry);
  if (doubt.doubt < cfg.threshold) return null;
  /* a respondent who passed one is not asked again unless the doubt has grown past what it was then */
  const last = i.done[i.done.length - 1];
  if (last?.passed && doubt.doubt <= last.doubt) return null;
  const r = rng((i.seed ^ (i.done.length + 1) * 0x9e3779b1) >>> 0);
  const id = `ch${i.done.length + 1}`;
  const tried = new Set(i.done.map((d) => d.kind));
  const order = [...cfg.kinds.filter((k) => !tried.has(k)), ...cfg.kinds.filter((k) => tried.has(k))];
  for (const kind of order) {
    if (kind === "reask") {
      const qs = reaskable(i.def, i.answers, i.pageQuestionIds, i.done);
      if (!qs.length) continue;
      const q = qs[Math.floor(r() * qs.length)];
      return { doubt, spec: { id, kind, questionId: q.id, prompt: `To confirm an earlier answer — “${plain(q.text).slice(0, 160)}” Which answer did you give?`, options: shuffle(q.options!.map((o) => ({ code: String(o.code), label: plain(o.label) })), r), expect: String(i.answers[q.id]) } };
    }
    if (kind === "typed") {
      const word = WORDS[Math.floor(r() * WORDS.length)];
      return { doubt, spec: { id, kind, prompt: `Please type the word “${word}” in the box.`, expect: word } };
    }
    if (kind === "image") {
      const shape = (["circle", "square", "triangle"] as const)[Math.floor(r() * 3)];
      const counts = shuffle([1, 2, 3, 4, 5], r).slice(0, 4);
      const want = counts[Math.floor(r() * counts.length)];
      return { doubt, spec: { id, kind, prompt: `Which picture shows exactly ${COUNT_WORD[want]} ${shape}${want === 1 ? "" : "s"}?`, pictures: counts.map((n, k) => ({ code: String(k + 1), svg: shapesSvg(shape, n, r), alt: `Picture ${k + 1}` })), expect: String(counts.indexOf(want) + 1) } };
    }
  }
  return null;
}

/** was the challenge passed? Correctness decides; how fast it came is recorded with it, not judged here */
export function gradeChallenge(spec: ChallengeSpec, value: unknown): boolean {
  const v = String(value ?? "").trim();
  if (spec.kind === "typed") return v.toLowerCase().replace(/[“”"'.\s]/g, "") === spec.expect.toLowerCase();
  return v === spec.expect;
}

export function challengeRecord(spec: ChallengeSpec, doubt: SessionDoubt, passed: boolean, o: { at: number; ms: number; pageId: string }): ChallengeRecord {
  return { id: spec.id, kind: spec.kind, at: Math.max(0, Math.round(o.at)), pageId: o.pageId, doubt: doubt.doubt, reasons: doubt.reasons.map((r) => r.observed), passed, ms: Math.max(0, Math.round(o.ms)), ...(spec.kind === "reask" ? { questionId: spec.questionId } : {}) };
}

/** telemetry from a browser, kept only in the shape above (at most 5) */
export function readChallenges(raw: unknown): ChallengeRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: ChallengeRecord[] = [];
  for (const x of raw.slice(0, 5) as Record<string, unknown>[]) {
    if (!x || typeof x !== "object" || !["reask", "typed", "image"].includes(String(x.kind))) continue;
    const n = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.round(v))) : 0);
    out.push({ id: String(x.id ?? "").slice(0, 12), kind: x.kind as ChallengeKind, at: n(x.at, 86_400_000 * 30), pageId: String(x.pageId ?? "").slice(0, 120), doubt: n(x.doubt, 100), reasons: Array.isArray(x.reasons) ? x.reasons.slice(0, 6).map((r) => String(r).slice(0, 200)) : [], passed: x.passed === true, ms: n(x.ms, 3_600_000), ...(typeof x.questionId === "string" ? { questionId: x.questionId.slice(0, 120) } : {}) });
  }
  return out;
}
