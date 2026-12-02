import type { SupabaseClient } from "@supabase/supabase-js";
import { checkDiaryPlan, diaryGrid, diaryReminders, portalSettings, type DiaryGrid, type DiaryPerson } from "@rescript/engine";
import type { PortalDiary, SurveyDefinition } from "@rescript/schema";

/**
 * THE DIARY AS THE RESEARCHER SEES IT (Q10): every participant by day, from the survey's own respondents and their
 * completed responses. Nothing is stored for a diary beyond those: an entry IS a response.
 *
 * A participant is shown under a code (P1, P2 … in the order they were added) and their respondent id, never a name
 * or an address. Test respondents and deleted responses are left out.
 */
export const DIARY_PEOPLE_MAX = 2000;
export interface DiaryView {
  plan: PortalDiary | null; problems: string[]; grid: DiaryGrid | null;
  /** participants with a day open now and no entry yet, past the reminder hour */
  due: { id: string; label: string; day: number; makeUp: boolean }[];
  truncated: boolean;
}

export function diaryPlanOf(def: SurveyDefinition): { plan: PortalDiary | null; problems: string[] } {
  const raw = def.portal?.diary ?? null;
  if (!raw) return { plan: null, problems: [] };
  const problems = checkDiaryPlan(raw, { maxAttempts: def.portal?.maxAttempts ?? null, allowRetake: def.deployment?.access?.allowRetake === true });
  if (!def.portal?.enabled) problems.unshift("The respondent portal is off for this survey, so participants have nowhere to keep the diary: turn the portal on.");
  return { plan: portalSettings(def)?.diary ?? raw, problems };
}

export async function loadDiary(db: SupabaseClient, surveyId: string, def: SurveyDefinition, now: number): Promise<DiaryView> {
  const { plan, problems } = diaryPlanOf(def);
  if (!plan) return { plan: null, problems, grid: null, due: [], truncated: false };
  const { data: people, error } = await db.from("respondents").select("id, created_at").eq("survey_id", surveyId).eq("is_test", false).order("created_at", { ascending: true }).limit(DIARY_PEOPLE_MAX + 1);
  if (error) throw new Error(error.message);
  const list = (people ?? []).slice(0, DIARY_PEOPLE_MAX) as { id: string }[];
  const byPerson = new Map<string, { status: string; startedAt: string | null; completedAt: string | null }[]>();
  for (let i = 0; i < list.length; i += 200) {
    const { data, error: e2 } = await db.from("responses").select("respondent_id, status, started_at, completed_at").eq("survey_id", surveyId).eq("is_test", false).is("deleted_at", null).in("respondent_id", list.slice(i, i + 200).map((p) => p.id)).limit(20000);
    if (e2) throw new Error(e2.message);
    for (const r of (data ?? []) as { respondent_id: string; status: string; started_at: string | null; completed_at: string | null }[]) {
      const a = byPerson.get(r.respondent_id) ?? [];
      a.push({ status: r.status, startedAt: r.started_at, completedAt: r.completed_at });
      byPerson.set(r.respondent_id, a);
    }
  }
  const rows: DiaryPerson[] = list.map((p, i) => {
    const attempts = byPerson.get(p.id) ?? [];
    /* the diary runs from the participant's first entry, as the portal counts it */
    const start = attempts.map((a) => a.startedAt).filter((x): x is string => !!x).sort()[0] ?? null;
    return { id: p.id, label: `P${i + 1}`, start, attempts };
  });
  const label = new Map(rows.map((r) => [r.id, r.label]));
  return {
    plan, problems, grid: diaryGrid(plan, rows, now),
    due: diaryReminders(plan, rows, now).map((d) => ({ id: d.id, label: label.get(d.id) ?? "", day: d.day, makeUp: d.makeUp })),
    truncated: (people ?? []).length > DIARY_PEOPLE_MAX,
  };
}
