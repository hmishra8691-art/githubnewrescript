import type { SurveyDefinition } from "@rescript/schema";
import type { Clarification, ClarificationOption, Decision } from "./clarify.js";

/**
 * LEARNING FROM CORRECTIONS (Level 5 roadmap I11, Phase 3 — 2026-12-03).
 *
 * Every import asks a person the same kinds of question (shuffle everything or keep "Other" last? is this field
 * from the link or fixed?) and makes the same kinds of small mistake that the person then corrects by hand (a
 * "how many" box imported as text and changed to a number). A workspace answers these the same way most of the
 * time. This keeps a tally of what was chosen and uses it on the next import:
 *
 *   lessonsFromDecisions   an answered clarification as a lesson, when the answer is a GENERAL choice (a
 *                          randomisation mode, a field's source, "leave it as it is"). An answer that only means
 *                          something in its own survey (this question is shown when that one is Yes) teaches
 *                          nothing and is not kept
 *   lessonsFromEdits       the imported survey beside the survey as it is now: each question whose TYPE the
 *                          person changed, keyed by the platform and the source's own question type
 *   mergeLessons           tallies added to what is already known
 *   applyLessons           on a new import: an open question whose kind has been answered one way most of the
 *                          time is offered with THAT answer first, marked as coming from history. Nothing is
 *                          decided for the person, and the importer's own recommendation stays in the list
 *   typeHints              imported questions of a kind the person has usually re-typed, to check
 *
 * A lesson is used only after `LEARNING_RULES.minSeen` observations with at least `agreeAbove` of them the same.
 * WHAT IS KEPT is the pattern and counts: a clarification kind, a platform, a source question type, a choice. No
 * question text, no answers, no file. Pure.
 */
export const LEARNING_RULES = { minSeen: 2, agreeAbove: 0.75 } as const;

export interface Lesson {
  /** what was being decided: `clarification:<kind>:<platform>` or `type:<platform>:<source type>:<imported as>` */
  key: string;
  kind: "clarification" | "type_change";
  /** each choice made, with how many times */
  choices: Record<string, number>;
  seen: number;
}
export interface LessonUse { key: string; choice: string; times: number; of: number }

/** a decision as a choice that means the same in any survey, or null when it does not */
export function choiceSignature(d: Decision): string | null {
  switch (d.type) {
    case "randomize": return `randomize:${d.mode}`;
    case "embedded": return `embedded:${d.source}`;
    case "or_instead_of_and": return "or_instead_of_and";
    case "carry_forward": return `carry_forward:${d.filter}`;
    case "loop": return "loop";
    case "drop_dynamic": return `drop_dynamic:${d.feature}`;
    case "keep": return "keep";
    case "dismiss": return "dismiss";
    default: return null;
  }
}
const SAY: Record<string, string> = {
  "randomize:all": "shuffle every answer", "randomize:fix_special": "shuffle and keep the special answers in place", "randomize:none": "do not shuffle",
  "embedded:url": "read it from the link", "embedded:static": "set a fixed value", "embedded:question": "take it from a question",
  or_instead_of_and: "join the conditions with OR", loop: "repeat the question for each answer", keep: "leave it as it is", dismiss: "ignore it",
  "drop_dynamic:carry_forward": "do not carry the list forward", "drop_dynamic:loop": "do not repeat the question",
};
export const choiceInWords = (sig: string): string => SAY[sig] ?? (sig.startsWith("carry_forward:") ? `carry forward the ${sig.slice(14).replace(/([A-Z])/g, " $1").toLowerCase()} answers` : sig.startsWith("to:") ? `change it to ${sig.slice(3).replace(/_/g, " ")}` : sig.replace(/[:_]/g, " "));

const plat = (p: string | null | undefined) => (p && /^[a-z0-9_]{1,30}$/i.test(p) ? p.toLowerCase() : "unknown");

export function lessonsFromDecisions(clarifications: readonly Clarification[], decisions: readonly Decision[], platform: string | null | undefined): { lessons: Lesson[]; notGeneral: number } {
  const byId = new Map(clarifications.map((c) => [c.id, c]));
  const out = new Map<string, Lesson>();
  let notGeneral = 0;
  for (const d of decisions) {
    const c = byId.get(d.id);
    if (!c) continue;
    const sig = choiceSignature(d);
    if (!sig) { notGeneral++; continue; }
    const key = `clarification:${c.kind}:${plat(platform)}`;
    const l = out.get(key) ?? { key, kind: "clarification" as const, choices: {}, seen: 0 };
    l.choices[sig] = (l.choices[sig] ?? 0) + 1; l.seen++;
    out.set(key, l);
  }
  return { lessons: [...out.values()], notGeneral };
}

/** the source's own type as the importer wrote it into the question's notes: "Imported from qualtrics QID8 (TE/ESTB)." */
export function sourceTypeOf(q: { notes?: string | null; variant?: string | null; type: string }): string {
  const m = /Imported from \S+ [^()\n]*\(([^)\n]{1,40})\)/.exec(q.notes ?? "");
  return (m ? m[1]! : q.variant ?? q.type).replace(/[^A-Za-z0-9/_.-]/g, "_").slice(0, 40);
}

export interface TypeChange { questionId: string; code: string; sourceType: string; importedAs: string; now: string }
export function lessonsFromEdits(imported: SurveyDefinition, current: SurveyDefinition, platform: string | null | undefined): { lessons: Lesson[]; changes: TypeChange[]; unchanged: number; removed: number } {
  const now = new Map(current.questions.map((q) => [q.id, q]));
  const out = new Map<string, Lesson>();
  const changes: TypeChange[] = [];
  let unchanged = 0, removed = 0;
  for (const q of imported.questions) {
    const c = now.get(q.id);
    if (!c) { removed++; continue; }
    const src = sourceTypeOf(q);
    const key = `type:${plat(platform)}:${src}:${q.type}`;
    const l = out.get(key) ?? { key, kind: "type_change" as const, choices: {}, seen: 0 };
    /* a question left as it was is an observation too: it is what keeps one correction from becoming a rule */
    const sig = c.type === q.type ? "kept" : `to:${c.type}`;
    l.choices[sig] = (l.choices[sig] ?? 0) + 1; l.seen++;
    out.set(key, l);
    if (c.type !== q.type) changes.push({ questionId: q.id, code: c.code, sourceType: src, importedAs: q.type, now: c.type }); else unchanged++;
  }
  /* only patterns in which something was changed are worth keeping; the "kept" counts travel with them */
  return { lessons: [...out.values()].filter((l) => Object.keys(l.choices).some((k) => k !== "kept")), changes, unchanged, removed };
}

export function mergeLessons(known: readonly Lesson[], add: readonly Lesson[]): Lesson[] {
  const by = new Map(known.map((l) => [l.key, { ...l, choices: { ...l.choices } }]));
  for (const a of add) {
    const l = by.get(a.key) ?? { key: a.key, kind: a.kind, choices: {}, seen: 0 };
    for (const [k, n] of Object.entries(a.choices)) l.choices[k] = (l.choices[k] ?? 0) + n;
    l.seen += a.seen;
    by.set(a.key, l);
  }
  return [...by.values()];
}

/** the choice a lesson supports, when it has been seen often enough and consistently enough */
export function settled(l: Lesson | undefined): LessonUse | null {
  if (!l || l.seen < LEARNING_RULES.minSeen) return null;
  const [choice, times] = Object.entries(l.choices).sort((a, b) => b[1] - a[1])[0] ?? [];
  if (!choice || times === undefined || times / l.seen < LEARNING_RULES.agreeAbove) return null;
  return { key: l.key, choice, times, of: l.seen };
}

/** the workspace's settled choice for one kind of open question on one platform, if it has one */
export function usualFor(kind: string, lessons: readonly Lesson[], platform: string | null | undefined): LessonUse | null {
  return settled(lessons.find((l) => l.key === `clarification:${kind}:${plat(platform)}`));
}

/**
 * The guided import stores an answer as the position of the option chosen. This turns those back into the
 * decisions they stood for (the same order the guided import shows them in), so they can be learned from.
 */
export function decisionsFromAnswers(clarifications: readonly Clarification[], answers: readonly { id: string; choice?: number; own?: string }[]): Decision[] {
  const byId = new Map(clarifications.map((c) => [c.id, c]));
  const out: Decision[] = [];
  for (const a of answers) {
    const c = byId.get(a.id);
    if (!c || a.own?.trim() || a.choice === undefined) continue;
    const opts = [...(c.recommended ? [c.recommended] : []), ...c.alternatives.filter((o) => o !== c.recommended)];
    const picked = opts[a.choice];
    if (picked) out.push({ ...picked.decision, id: c.id } as Decision);
  }
  return out;
}

export interface LearnedClarification extends Clarification { learned?: { times: number; of: number } }

/** the open questions with the workspace's usual answer first, where it has one. Returns new objects. */
export function applyLessons(clarifications: readonly Clarification[], lessons: readonly Lesson[], platform: string | null | undefined): { clarifications: LearnedClarification[]; used: LessonUse[] } {
  const by = new Map(lessons.map((l) => [l.key, l]));
  const used: LessonUse[] = [];
  const out = clarifications.map((c): LearnedClarification => {
    const use = settled(by.get(`clarification:${c.kind}:${plat(platform)}`));
    if (!use) return c;
    const options: ClarificationOption[] = [...(c.recommended ? [c.recommended] : []), ...c.alternatives];
    const pick = options.find((o) => choiceSignature(o.decision) === use.choice);
    if (!pick) return c;
    used.push(use);
    const because = `You chose this ${use.times} of ${use.of} times on earlier imports.`;
    if (c.recommended === pick) return { ...c, because: c.because ? `${c.because} ${because}` : because, learned: { times: use.times, of: use.of } };
    /* the usual answer goes first; the importer's own recommendation stays, as the first alternative */
    return { ...c, recommended: pick, because, suggestedBy: undefined, alternatives: options.filter((o) => o !== pick), learned: { times: use.times, of: use.of } };
  });
  return { clarifications: out, used };
}

export interface TypeHint { sourceType: string; importedAs: string; usually: string; times: number; of: number; questions: { id: string; code: string }[]; sentence: string }
/** imported questions of a kind this workspace has usually re-typed */
export function typeHints(imported: SurveyDefinition, lessons: readonly Lesson[], platform: string | null | undefined): TypeHint[] {
  const by = new Map(lessons.filter((l) => l.kind === "type_change").map((l) => [l.key, l]));
  const groups = new Map<string, TypeHint>();
  for (const q of imported.questions) {
    const src = sourceTypeOf(q);
    const use = settled(by.get(`type:${plat(platform)}:${src}:${q.type}`));
    if (!use || use.choice === "kept") continue;
    const to = use.choice.slice(3);
    const g = groups.get(use.key) ?? { sourceType: src, importedAs: q.type, usually: to, times: use.times, of: use.of, questions: [], sentence: "" };
    g.questions.push({ id: q.id, code: q.code });
    groups.set(use.key, g);
  }
  return [...groups.values()].map((g) => ({ ...g, sentence: `${g.questions.length} question${g.questions.length === 1 ? "" : "s"} came across as ${g.importedAs.replace(/_/g, " ")} from the source's ${g.sourceType}. On earlier imports you changed ${g.times} of ${g.of} such questions to ${g.usually.replace(/_/g, " ")}: check ${g.questions.slice(0, 8).map((x) => x.code).join(", ")}${g.questions.length > 8 ? "…" : ""}.` }));
}

/** a lesson as stored, checked field by field (it comes back from a database row) */
export function readLesson(raw: unknown): Lesson | null {
  const r = raw as { key?: unknown; kind?: unknown; choices?: unknown; seen?: unknown } | null;
  if (!r || typeof r.key !== "string" || r.key.length > 200 || (r.kind !== "clarification" && r.kind !== "type_change") || !r.choices || typeof r.choices !== "object") return null;
  const choices: Record<string, number> = {};
  for (const [k, v] of Object.entries(r.choices as Record<string, unknown>).slice(0, 40)) if (typeof v === "number" && v > 0 && k.length <= 80) choices[k] = Math.floor(v);
  const seen = Object.values(choices).reduce((a, b) => a + b, 0);
  return seen ? { key: r.key, kind: r.kind, choices, seen } : null;
}
