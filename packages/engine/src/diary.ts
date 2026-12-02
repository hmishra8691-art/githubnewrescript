import type { PortalDiary, PortalDiaryTask } from "@rescript/schema";

/**
 * DIARIES AND MISSIONS (Level 5 roadmap Q10, Phase 3 — 2026-12-02): multi-day tasks, with words, a photo or a video,
 * done on a phone.
 *
 * WHAT A DIARY IS HERE. The platform already lets a participant complete one survey many times from the respondent
 * portal, and a survey already takes text, photos and video. A diary adds the PLAN: how many days, what is asked on
 * each, and what counts as done, late or missed. One entry is one completion of the survey; the portal starts it
 * with the day and its tasks (`DIARY_DAY`, `DIARY_TASKS`), which the survey's own logic uses to show that day's
 * questions.
 *
 *   diaryDay       which diary day a moment falls on, counted in the STUDY'S timezone from the participant's own
 *                  first day (a diary day may begin at 4 am, so a 1 am entry belongs to the evening before)
 *   diaryState     for one participant: each day done / late / missed / open / to come, what today asks, whether
 *                  an entry can be made now and for which day, and the sentence the portal shows
 *   diaryGrid      for the researcher: every participant by day, and how many kept up
 *   diaryReminders who has an open day with no entry yet, once the reminder hour has passed (each day at most once)
 *
 * WHICH DAY AN ENTRY COUNTS FOR is decided by when it was COMPLETED, never by what the link said: a participant
 * cannot fill in last week by editing a URL. An entry counts for its own day; if that day already has one, it makes
 * up the most recent earlier day that is still within the grace period, as LATE; otherwise it is extra and counts
 * for nothing. Pure.
 */
export type DayStatus = "done" | "late" | "missed" | "open" | "grace" | "upcoming";
export interface DiaryDay { day: number; date: string; opensAt: string; closesAt: string; status: DayStatus; tasks: PortalDiaryTask[]; completedAt: string | null }
export interface DiaryState {
  started: boolean; over: boolean;
  /** the diary day it is now, 1-based; null before the first day and after the last */
  today: number | null;
  days: DiaryDay[];
  /** the day a new entry made now would count for, or null when there is nothing to enter */
  entryFor: number | null;
  reason: string | null;
  done: number; late: number; missed: number; extra: number;
  /** done or late, of the days that have ended or are done, 0 to 100; null before any day has ended */
  compliance: number | null;
  sentence: string;
  nextOpensAt: string | null;
}
export interface DiaryAttempt { status: string; completedAt: string | null }

const HOUR = 3_600_000, DAY = 24 * HOUR;
const pad = (n: number) => String(n).padStart(2, "0");

/** the wall-clock time in a zone, as if it were UTC; an unknown zone is read as UTC */
function wall(ms: number, timezone: string): number {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: timezone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  } catch { return ms; }
}
/** the diary date (local, shifted by the hour a diary day begins) as a day count since 1970 */
const dayIndex = (ms: number, plan: Pick<PortalDiary, "timezone" | "dayStartsAt">) => Math.floor((wall(ms, plan.timezone) - plan.dayStartsAt * HOUR) / DAY);
const dateOf = (index: number) => { const d = new Date(index * DAY); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
/** the instant a local diary day begins: found by stepping from the wall-clock guess (a zone's offset is at most a day) */
function startOfDay(index: number, plan: Pick<PortalDiary, "timezone" | "dayStartsAt">): number {
  const target = index * DAY + plan.dayStartsAt * HOUR;
  let guess = target;
  for (let i = 0; i < 4; i++) guess += target - wall(guess, plan.timezone);
  return guess;
}

/** which diary day `at` falls on for a participant who began at `start`: 1-based, 0 or less before the first day */
export function diaryDay(plan: Pick<PortalDiary, "timezone" | "dayStartsAt">, start: string, at: string | number): number {
  return dayIndex(typeof at === "number" ? at : Date.parse(at), plan) - dayIndex(Date.parse(start), plan) + 1;
}
export const tasksOn = (plan: Pick<PortalDiary, "tasks">, day: number): PortalDiaryTask[] => plan.tasks.filter((t) => t.days === "every" || t.days.includes(day));

export function diaryState(plan: PortalDiary, start: string | null, attempts: readonly DiaryAttempt[], now: number): DiaryState {
  const empty = { done: 0, late: 0, missed: 0, extra: 0, compliance: null, nextOpensAt: null };
  if (!start || Number.isNaN(Date.parse(start))) {
    /* nobody has begun: the first entry starts the diary, today */
    const days: DiaryDay[] = Array.from({ length: plan.days }, (_, i) => ({ day: i + 1, date: "", opensAt: "", closesAt: "", status: i === 0 ? "open" as const : "upcoming" as const, tasks: tasksOn(plan, i + 1), completedAt: null }));
    return { started: false, over: false, today: 1, days, entryFor: 1, reason: null, ...empty, sentence: `A ${plan.days}-day diary. It starts with your first entry.` };
  }
  const base = dayIndex(Date.parse(start), plan);
  const todayRaw = dayIndex(now, plan) - base + 1;
  const grace = plan.graceHours * HOUR;
  const days: DiaryDay[] = Array.from({ length: plan.days }, (_, i) => {
    const opens = startOfDay(base + i, plan), closes = startOfDay(base + i + 1, plan);
    return { day: i + 1, date: dateOf(base + i), opensAt: new Date(opens).toISOString(), closesAt: new Date(closes).toISOString(), status: "upcoming" as DayStatus, tasks: tasksOn(plan, i + 1), completedAt: null };
  });
  /* each entry, oldest first, takes its own day or makes up an earlier one still in grace */
  let extra = 0;
  const taken = new Map<number, { at: string; late: boolean }>();
  for (const a of [...attempts].filter((x) => x.status === "complete" && x.completedAt).sort((x, y) => x.completedAt!.localeCompare(y.completedAt!))) {
    const at = Date.parse(a.completedAt!);
    const d = dayIndex(at, plan) - base + 1;
    if (d >= 1 && d <= plan.days && !taken.has(d)) { taken.set(d, { at: a.completedAt!, late: false }); continue; }
    let made = false;
    for (let k = Math.min(d - 1, plan.days); k >= 1 && !made; k--) {
      if (taken.has(k)) continue;
      if (at - Date.parse(days[k - 1].closesAt) <= grace) { taken.set(k, { at: a.completedAt!, late: true }); made = true; }
      else break;
    }
    if (!made) extra++;
  }
  for (const d of days) {
    const t = taken.get(d.day);
    const closes = Date.parse(d.closesAt);
    if (t) { d.status = t.late ? "late" : "done"; d.completedAt = t.at; }
    else if (d.day > todayRaw) d.status = "upcoming";
    else if (d.day === todayRaw) d.status = "open";
    else d.status = now - closes <= grace ? "grace" : "missed";
  }
  const over = todayRaw > plan.days && !days.some((d) => d.status === "grace");
  const today = todayRaw >= 1 && todayRaw <= plan.days ? todayRaw : null;
  const open = days.find((d) => d.status === "open"), inGrace = [...days].reverse().find((d) => d.status === "grace");
  const entryFor = open ? open.day : inGrace ? inGrace.day : null;
  const done = days.filter((d) => d.status === "done").length, late = days.filter((d) => d.status === "late").length, missed = days.filter((d) => d.status === "missed").length;
  const counted = done + late + missed;
  const next = days.find((d) => d.status === "upcoming");
  const reason = entryFor !== null ? null : todayRaw < 1 ? "Your diary has not started yet." : over || !next ? "Your diary is complete. Thank you." : "Today's entry is done. The next one opens tomorrow.";
  const kept = done + late;
  const sentence = todayRaw < 1 ? `A ${plan.days}-day diary. It has not started yet.`
    : over ? `Your diary has ended: ${kept} of ${plan.days} ${plan.days === 1 ? "entry" : "entries"} made${missed ? `, ${missed} missed` : ""}.`
    : `Day ${Math.min(todayRaw, plan.days)} of ${plan.days}. ${open ? "Today's entry is waiting." : inGrace ? `Day ${inGrace.day} can still be made up.` : "Today's entry is done."}${kept ? ` ${kept} made so far${missed ? `, ${missed} missed` : ""}.` : ""}`;
  return { started: true, over, today, days, entryFor, reason, done, late, missed, extra, compliance: counted ? Math.round((kept / counted) * 100) : null, sentence, nextOpensAt: entryFor === null && next ? next.opensAt : null };
}

/** what the portal adds to the survey's start link, so the survey can show that day's questions */
export function diaryStartParams(plan: PortalDiary, state: Pick<DiaryState, "entryFor">): Record<string, string> {
  if (state.entryFor === null) return {};
  return { DIARY_DAY: String(state.entryFor), DIARY_TASKS: tasksOn(plan, state.entryFor).map((t) => t.id).join(",") };
}

/** what a plan needs before it can run, in sentences; empty when it is sound */
export function checkDiaryPlan(plan: PortalDiary, opts: { maxAttempts?: number | null; allowRetake?: boolean } = {}): string[] {
  const out: string[] = [];
  const ids = new Set<string>();
  for (const t of plan.tasks) { if (ids.has(t.id)) out.push(`Two tasks share the id “${t.id}”.`); ids.add(t.id); if (t.days !== "every" && t.days.some((d) => d > plan.days)) out.push(`“${t.title}” is set for day ${Math.max(...t.days)}, after the diary's last day (${plan.days}).`); if (!t.needs.length) out.push(`“${t.title}” asks for nothing: choose words, a photo or a video.`); }
  for (let d = 1; d <= plan.days; d++) if (!tasksOn(plan, d).length) out.push(`Day ${d} has no task.`);
  try { new Intl.DateTimeFormat("en-US", { timeZone: plan.timezone }); } catch { out.push(`“${plan.timezone}” is not a time zone the diary can count days in. Use a name such as Europe/London or Asia/Kolkata.`); }
  if (opts.maxAttempts != null && opts.maxAttempts < plan.days) out.push(`The portal allows ${opts.maxAttempts} attempt${opts.maxAttempts === 1 ? "" : "s"} and the diary runs ${plan.days} days: raise the attempts to at least ${plan.days}.`);
  if (opts.maxAttempts == null && opts.allowRetake === false) out.push("The survey can be completed once per person, so the diary would stop after day 1: allow it to be taken again in its access settings, or give each participant enough attempts.");
  return out.slice(0, 20);
}

/* ------------------------------------------------------------ the researcher's view */

export interface DiaryPerson { id: string; label: string; start: string | null; attempts: readonly DiaryAttempt[] }
export interface DiaryGridRow { id: string; label: string; started: boolean; over: boolean; days: DayStatus[]; made: number; missed: number; compliance: number | null }
export interface DiaryGrid { days: number; rows: DiaryGridRow[]; byDay: { day: number; made: number; missed: number; open: number }[]; summary: { people: number; started: number; finished: number; keptUp: number; sentence: string } }

export function diaryGrid(plan: PortalDiary, people: readonly DiaryPerson[], now: number): DiaryGrid {
  const rows: DiaryGridRow[] = people.map((p) => { const s = diaryState(plan, p.start, p.attempts, now); return { id: p.id, label: p.label, started: s.started, over: s.over, days: s.days.map((d) => (s.started ? d.status : "upcoming")), made: s.done + s.late, missed: s.missed, compliance: s.compliance }; });
  const byDay = Array.from({ length: plan.days }, (_, i) => ({ day: i + 1, made: rows.filter((r) => r.days[i] === "done" || r.days[i] === "late").length, missed: rows.filter((r) => r.days[i] === "missed").length, open: rows.filter((r) => r.days[i] === "open" || r.days[i] === "grace").length }));
  const started = rows.filter((r) => r.started).length, finished = rows.filter((r) => r.over).length;
  /* kept up: no day missed so far */
  const keptUp = rows.filter((r) => r.started && r.missed === 0).length;
  return { days: plan.days, rows, byDay, summary: { people: rows.length, started, finished, keptUp, sentence: `${started} of ${rows.length} ${rows.length === 1 ? "person has" : "people have"} started; ${keptUp} ${keptUp === 1 ? "has" : "have"} missed no day so far; ${finished} ${finished === 1 ? "has" : "have"} reached the end.` } };
}

/** who to remind now: a day open (or in grace) with no entry, the reminder hour passed in the study's zone, and not already reminded for that day */
export function diaryReminders(plan: PortalDiary, people: readonly (DiaryPerson & { remindedDays?: readonly number[] })[], now: number, reminderHour = 18): { id: string; day: number; key: string; makeUp: boolean }[] {
  const hour = new Date(wall(now, plan.timezone)).getUTCHours();
  const out: { id: string; day: number; key: string; makeUp: boolean }[] = [];
  for (const p of people) {
    const s = diaryState(plan, p.start, p.attempts, now);
    if (!s.started || s.entryFor === null) continue;
    const d = s.days[s.entryFor - 1];
    /* today's entry after the reminder hour; a make-up day at any hour, since its time is running out */
    if (d.status === "open" && (hour + 24 - plan.dayStartsAt) % 24 < (reminderHour + 24 - plan.dayStartsAt) % 24) continue;
    if (p.remindedDays?.includes(d.day)) continue;
    out.push({ id: p.id, day: d.day, key: `diary:${p.id}:${d.day}`, makeUp: d.status === "grace" });
  }
  return out;
}
