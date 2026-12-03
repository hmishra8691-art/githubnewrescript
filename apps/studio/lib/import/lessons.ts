import type { SupabaseClient } from "@supabase/supabase-js";
import type { SurveyDefinition } from "@rescript/schema";
import {
  applyDecisions, clarifications, decisionsFromAnswers, lessonsFromDecisions, lessonsFromEdits, mergeLessons, readLesson, typeHints,
  type CanonicalSurvey, type Decision, type Lesson, type TypeChange, type TypeHint,
} from "@rescript/import";
import type { ImportSession } from "./sessions";

/**
 * LEARNING FROM CORRECTIONS (I11), the part that keeps and reads the tallies. One row per thing decided, per
 * workspace (`import_lessons`, migration 0122). A workspace reads and writes only its own rows: every call here
 * takes the workspace's id and filters by it.
 *
 * Learning never gets in an import's way: without the migration, or on any store error, nothing is learned or
 * offered and the import goes on (`available: false` says why).
 */
export interface LessonStore {
  list(customerId: string | null): Promise<{ lessons: Lesson[]; available: boolean; note?: string }>;
  add(customerId: string | null, lessons: readonly Lesson[], userId: string | null): Promise<{ stored: number; available: boolean; note?: string }>;
}
const MISSING = "What this workspace chose on earlier imports is kept in supabase/migrations/0122_import_lessons.sql, which is not applied yet.";
const missing = (m?: string) => !!m && /import_lessons|rescript_import_lesson_add|does not exist|schema cache/i.test(m);

export function memoryLessonStore(): LessonStore {
  const by = new Map<string, Lesson[]>();
  const k = (c: string | null) => c ?? "sandbox";
  return {
    async list(c) { return { lessons: (by.get(k(c)) ?? []).map((l) => ({ ...l, choices: { ...l.choices } })), available: true }; },
    async add(c, lessons) { by.set(k(c), mergeLessons(by.get(k(c)) ?? [], lessons)); return { stored: lessons.length, available: true }; },
  };
}

export function databaseLessonStore(db: SupabaseClient): LessonStore {
  return {
    async list(customerId) {
      if (!customerId) return { lessons: [], available: false, note: "No workspace: nothing is kept." };
      const { data, error } = await db.from("import_lessons").select("key, kind, choices, seen").eq("customer_id", customerId).limit(2000);
      if (error) return { lessons: [], available: false, note: missing(error.message) ? MISSING : error.message };
      return { lessons: (data ?? []).map(readLesson).filter((l): l is Lesson => !!l), available: true };
    },
    async add(customerId, lessons, userId) {
      if (!customerId) return { stored: 0, available: false, note: "No workspace: nothing is kept." };
      let stored = 0;
      for (const l of lessons.slice(0, 200)) {
        const { error } = await db.rpc("rescript_import_lesson_add", { p_customer: customerId, p_key: l.key, p_kind: l.kind, p_choices: l.choices, p_by: userId });
        if (error) return { stored, available: false, note: missing(error.message) ? MISSING : error.message };
        stored++;
      }
      return { stored, available: true };
    },
  };
}

/**
 * The open questions an import had and the decisions it ended with. The classic review stores decisions; the guided
 * import stores the position of the option chosen, against the model AFTER the structured decisions were applied
 * (the order `intelligentFromSession` uses), so the answers are read against that model.
 */
function decided(s: ImportSession): { asks: ReturnType<typeof clarifications>; decisions: Decision[] } | null {
  if (!s.canonical) return null;
  const all = (s.decisions as ({ type?: string } & Record<string, unknown>)[]) ?? [];
  const structured = all.filter((d) => d.type !== "answer") as unknown as Decision[];
  const answers = all.filter((d) => d.type === "answer") as unknown as { id: string; choice?: number; own?: string }[];
  const asks0 = clarifications(s.canonical as CanonicalSurvey);
  if (!answers.length) return { asks: asks0, decisions: structured };
  const base = structured.length ? applyDecisions(s.canonical as CanonicalSurvey, structured).canonical : (s.canonical as CanonicalSurvey);
  const asks1 = clarifications(base);
  const seen = new Set(structured.map((d) => d.id));
  const ids0 = new Set(asks0.map((a) => a.id));
  return { asks: [...asks0, ...asks1.filter((a) => !ids0.has(a.id))], decisions: [...structured, ...decisionsFromAnswers(asks1, answers).filter((d) => !seen.has(d.id))] };
}

/** WHEN AN IMPORT IS APPLIED: the general choices made on it are added to the workspace's tallies, once */
export async function learnFromApplied(store: LessonStore, s: ImportSession, userId: string | null): Promise<{ learned: number; notGeneral: number; available: boolean; note?: string }> {
  const d = decided(s);
  if (!d) return { learned: 0, notGeneral: 0, available: true, note: "The import's model was not kept, so nothing was learned from it." };
  const { lessons, notGeneral } = lessonsFromDecisions(d.asks, d.decisions, s.platform);
  if (!lessons.length) return { learned: 0, notGeneral, available: true };
  const r = await store.add(s.customerId, lessons, userId).catch((e) => ({ stored: 0, available: false, note: (e as Error).message }));
  return { learned: r.stored, notGeneral, available: r.available, ...(r.note ? { note: r.note } : {}) };
}

/**
 * LATER, FROM THE PROJECT: the questions whose type was changed since the import, added to the tallies. `imported`
 * is the survey exactly as the import created it (the project's first version), not a rebuild, so a conversion the
 * importer itself made is never mistaken for a person's correction. Once per import: `already` says it was done.
 */
export async function learnFromEdits(store: LessonStore, s: ImportSession, imported: SurveyDefinition, current: SurveyDefinition, userId: string | null): Promise<{ changes: TypeChange[]; unchanged: number; learned: number; available: boolean; note?: string } | { error: string; status: number }> {
  if (s.into !== "new") return { error: "Corrections are learned from an import that created a survey.", status: 409 };
  if (s.status !== "applied") return { error: `This import is ${s.status.replace("_", " ")}, so there are no corrections to learn from.`, status: 409 };
  const r = lessonsFromEdits(imported, current, s.platform);
  if (!r.lessons.length) return { changes: [], unchanged: r.unchanged, learned: 0, available: true };
  const w = await store.add(s.customerId, r.lessons, userId).catch((e) => ({ stored: 0, available: false, note: (e as Error).message }));
  return { changes: r.changes, unchanged: r.unchanged, learned: w.stored, available: w.available, ...(w.note ? { note: w.note } : {}) };
}

/** FOR A NEW IMPORT: the type hints, and the lessons to hand to the guided import */
export async function lessonsFor(store: LessonStore, customerId: string | null): Promise<{ lessons: Lesson[]; available: boolean; note?: string }> {
  return store.list(customerId).catch((e) => ({ lessons: [], available: false, note: (e as Error).message }));
}
export const hintsFor = (def: SurveyDefinition | null, lessons: readonly Lesson[], platform: string | null | undefined): TypeHint[] => (def && lessons.length ? typeHints(def, lessons, platform) : []);
