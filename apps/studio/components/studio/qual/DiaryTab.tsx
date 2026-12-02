"use client";
import React from "react";
import { allEmbeddedFields, checkDiaryPlan, tasksOn } from "@rescript/engine";
import { PortalDiary, PortalSettings } from "@rescript/schema";
import { useStudio } from "../store";

/**
 * DIARIES AND MISSIONS (Q10): the plan (how many days, what each day asks, what counts as late) and how the
 * participants are keeping up.
 *
 * A diary entry is one completion of THIS survey, made from the respondent portal on a phone. The plan is part of
 * the survey's portal settings, so it is saved and published with the survey. The grid below is the server's, from
 * the saved version and the real responses; it is not shown for an unsaved survey.
 */
type Plan = PortalDiary;
type Task = Plan["tasks"][number];
interface Grid { days: number; rows: { id: string; label: string; started: boolean; over: boolean; days: string[]; made: number; missed: number; compliance: number | null }[]; byDay: { day: number; made: number; missed: number; open: number }[]; summary: { people: number; started: number; finished: number; keptUp: number; sentence: string } }
interface View { planFrom: "version" | "draft"; plan: Plan | null; problems: string[]; grid: Grid | null; due: { id: string; label: string; day: number; makeUp: boolean }[]; truncated: boolean }

const MARK: Record<string, string> = { done: "✓", late: "L", missed: "✕", open: "•", grace: "…", upcoming: "" };
const WORD: Record<string, string> = { done: "entered", late: "entered late", missed: "missed", open: "open now", grace: "can still be made up", upcoming: "to come" };
const TONE: Record<string, string> = { done: "success", late: "warning", missed: "error", open: "neutral", grace: "warning", upcoming: "" };
const NEEDS = [["text", "Words"], ["photo", "A photo"], ["video", "A video"]] as const;
const daysText = (t: Task) => (t.days === "every" ? "" : t.days.join(", "));
const readDays = (text: string, max: number): Task["days"] => { const ns = [...new Set((text.match(/\d+/g) ?? []).map(Number).filter((n) => n >= 1 && n <= max))].sort((a, b) => a - b); return ns.length ? ns : "every"; };
const STARTER: Plan = PortalDiary.parse({ days: 7, timezone: "UTC", tasks: [{ id: "entry", title: "Today's entry", prompt: "What happened today? Add a photo if you can.", needs: ["text", "photo"] }] });

export function DiaryTab({ surveyId, canEdit }: { surveyId: string | null; canEdit: boolean }) {
  const s = useStudio();
  const plan = s.def.portal?.diary ?? null;
  const [view, setView] = React.useState<View | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const load = React.useCallback(async () => {
    if (!surveyId) return;
    setError(null);
    try { const r = await fetch(`/api/surveys/${surveyId}/qual/diary`, { cache: "no-store" }); const j = await r.json().catch(() => ({})); if (r.ok) setView(j as View); else setError(j.error ?? "The diary could not be loaded."); }
    catch { setError("The Studio could not be reached."); }
  }, [surveyId]);
  React.useEffect(() => { void load(); }, [load]);

  const write = (fn: (p: Plan) => void) => s.update((d) => { if (d.portal?.diary) fn(d.portal.diary); });
  const add = () => s.update((d) => { d.portal = PortalSettings.parse({ ...(d.portal ?? {}), diary: { ...STARTER, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" } }); });
  const remove = () => { if (confirm("Remove the diary plan from this survey? Entries already made stay as responses.")) s.update((d) => { if (d.portal) delete d.portal.diary; }); };
  const problems = plan ? [
    ...(!s.def.portal?.enabled ? ["The respondent portal is off for this survey, so participants have nowhere to keep the diary."] : []),
    ...checkDiaryPlan(plan, { maxAttempts: s.def.portal?.maxAttempts ?? null, allowRetake: s.def.deployment?.access?.allowRetake === true }),
  ] : [];
  const urlFields = new Set(allEmbeddedFields(s.def).filter((f) => f.source === "url").map((f) => String(f.name).trim()));
  const newId = (p: Plan) => { let i = p.tasks.length + 1; while (p.tasks.some((t) => t.id === `task${i}`)) i++; return `task${i}`; };

  return (
    <div data-testid="qual-diary">
      <p className="ql-muted">A diary or mission runs over several days. Each entry is one completion of this survey, made from the respondent portal on a phone; photos and videos are the survey's own upload and video questions. The diary starts for each participant with their first entry, and an entry counts for the day it was completed on.</p>
      {!plan ? (
        <div className="card ql-section" data-testid="qual-diary-none">
          <p>This survey has no diary plan.</p>
          {canEdit && <button type="button" className="btn" onClick={add} data-testid="qual-diary-add">Add a diary plan</button>}
        </div>
      ) : (
        <>
          {problems.length > 0 && (
            <div className="alert warning" role="alert" data-testid="qual-diary-problems">
              <b>Before this diary can run:</b>
              <ul className="ql-list">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
              {canEdit && <div className="ql-row">
                {!s.def.portal?.enabled && <button type="button" className="btn small" onClick={() => s.update((d) => { if (d.portal) d.portal.enabled = true; })} data-testid="qual-diary-portal-on">Turn the portal on</button>}
                {s.def.deployment?.access?.allowRetake !== true && s.def.portal?.maxAttempts == null && <button type="button" className="btn small" onClick={() => s.update((d) => { if (d.deployment?.access) d.deployment.access.allowRetake = true; })} data-testid="qual-diary-retake-on">Allow the survey to be taken again</button>}
              </div>}
            </div>
          )}
          <div className="card ql-section" data-testid="qual-diary-plan">
            <div className="eyebrow">The plan</div>
            <div className="ql-row" style={{ flexWrap: "wrap", gap: 12 }}>
              <label>Days <input className="input small" type="number" min={1} max={90} style={{ width: 80 }} value={plan.days} disabled={!canEdit} data-testid="qual-diary-days" onChange={(e) => { const n = Math.max(1, Math.min(90, Math.round(Number(e.target.value) || 1))); write((p) => { p.days = n; }); }} /></label>
              <label>Time zone <input className="input small" style={{ width: 190 }} value={plan.timezone} disabled={!canEdit} data-testid="qual-diary-tz" onChange={(e) => write((p) => { p.timezone = e.target.value.slice(0, 60) || "UTC"; })} /></label>
              <label>A day begins at <select className="input small" value={plan.dayStartsAt} disabled={!canEdit} data-testid="qual-diary-start" onChange={(e) => write((p) => { p.dayStartsAt = Number(e.target.value); })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}</select></label>
              <label>A missed day can be made up for <input className="input small" type="number" min={0} max={48} style={{ width: 70 }} value={plan.graceHours} disabled={!canEdit} data-testid="qual-diary-grace" onChange={(e) => { const n = Math.max(0, Math.min(48, Math.round(Number(e.target.value) || 0))); write((p) => { p.graceHours = n; }); }} /> hours</label>
            </div>
            <table className="table" data-testid="qual-diary-tasks" style={{ marginTop: 12 }}>
              <thead><tr><th scope="col">Task</th><th scope="col">What the participant is told</th><th scope="col">On days</th><th scope="col">Asks for</th><th scope="col"><span className="ax-sr-only">Remove</span></th></tr></thead>
              <tbody>
                {plan.tasks.map((t, i) => (
                  <tr key={t.id} data-testid="qual-diary-task">
                    <td><input className="input small" aria-label={`Task ${i + 1} title`} value={t.title} disabled={!canEdit} onChange={(e) => write((p) => { p.tasks[i].title = e.target.value.slice(0, 120); })} /><div className="ql-muted">id: {t.id}</div></td>
                    <td><input className="input small" aria-label={`Task ${i + 1} instructions`} value={t.prompt ?? ""} disabled={!canEdit} onChange={(e) => write((p) => { const v = e.target.value.slice(0, 600); if (v) p.tasks[i].prompt = v; else delete p.tasks[i].prompt; })} /></td>
                    <td><input className="input small" aria-label={`Task ${i + 1} days`} style={{ width: 110 }} placeholder="every day" defaultValue={daysText(t)} key={`${t.id}:${daysText(t)}`} disabled={!canEdit} data-testid="qual-diary-task-days" onBlur={(e) => { const v = readDays(e.target.value, 90); write((p) => { p.tasks[i].days = v; }); }} /></td>
                    <td>{NEEDS.map(([k, label]) => <label key={k} style={{ marginRight: 8, whiteSpace: "nowrap" }}><input type="checkbox" checked={t.needs.includes(k)} disabled={!canEdit} onChange={(e) => write((p) => { const cur = new Set(p.tasks[i].needs); if (e.target.checked) cur.add(k); else cur.delete(k); p.tasks[i].needs = NEEDS.map(([x]) => x).filter((x) => cur.has(x)); })} /> {label}</label>)}</td>
                    <td>{canEdit && plan.tasks.length > 1 && <button type="button" className="btn small ghost" aria-label={`Remove ${t.title}`} onClick={() => write((p) => { p.tasks.splice(i, 1); })}>Remove</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {canEdit && <div className="ql-row" style={{ marginTop: 8 }}>
              <button type="button" className="btn small" disabled={plan.tasks.length >= 30} onClick={() => write((p) => { p.tasks.push({ id: newId(p), title: "New task", days: "every", needs: ["text"] }); })} data-testid="qual-diary-task-add">Add a task</button>
              <button type="button" className="btn small ghost" onClick={remove} data-testid="qual-diary-remove">Remove the diary plan</button>
            </div>}
            <div className="eyebrow" style={{ marginTop: 14 }}>Day by day</div>
            <ol className="ql-list" data-testid="qual-diary-schedule">{Array.from({ length: Math.min(plan.days, 14) }, (_, i) => <li key={i} value={i + 1}>{tasksOn(plan, i + 1).map((t) => t.title).join("; ") || <span className="ql-muted">no task</span>}</li>)}</ol>
            {plan.days > 14 && <p className="ql-muted">…and {plan.days - 14} more days.</p>}
          </div>
          <div className="card ql-section" data-testid="qual-diary-survey">
            <div className="eyebrow">How the survey shows the right questions</div>
            <p>The portal opens each entry with two values in the link: <code>DIARY_DAY</code> (the day number) and <code>DIARY_TASKS</code> (that day's task ids, comma-separated). Declare both in an Embedded data element in the flow with the source set to URL, then use them in display logic.</p>
            <ul className="ql-list">
              {["DIARY_DAY", "DIARY_TASKS"].map((n) => <li key={n} data-testid={`qual-diary-field-${n}`} data-declared={urlFields.has(n)}><code>{n}</code>: {urlFields.has(n) ? "declared, read from the link" : "not declared yet, so the survey cannot tell the days apart"}</li>)}
            </ul>
            <p className="ql-muted">These two values choose which questions are shown. They do not decide which day an entry counts for: that is the time the entry was completed, so a link cannot be edited to fill in a past day.</p>
          </div>
        </>
      )}
      <div className="card ql-section" data-testid="qual-diary-grid">
        <div className="ql-row"><div className="eyebrow">How participants are keeping up</div>{surveyId && <button type="button" className="btn small ghost" onClick={() => void load()} data-testid="qual-diary-refresh">Refresh</button>}</div>
        {error && <div className="alert error" role="alert">{error}</div>}
        {!surveyId ? <p className="ql-muted" data-testid="qual-diary-unsaved">Entries are counted on the server from real responses. Save the survey to see them here.</p>
          : !view ? (!error && <p className="ql-muted">Loading…</p>)
          : !view.plan || !view.grid ? <p className="ql-muted" data-testid="qual-diary-noplan">The saved survey has no diary plan yet. Save the plan above to start counting.</p>
          : (
            <>
              <p data-testid="qual-diary-summary">{view.grid.summary.sentence}{view.planFrom === "draft" ? " Counted against the draft plan: the survey has no saved version yet." : ""}</p>
              {view.truncated && <p className="ql-muted">Showing the first 2,000 participants.</p>}
              {view.due.length > 0 && <p data-testid="qual-diary-due"><b>Entry waiting now:</b> {view.due.slice(0, 30).map((d) => `${d.label} (day ${d.day}${d.makeUp ? ", make-up" : ""})`).join(", ")}{view.due.length > 30 ? ` and ${view.due.length - 30} more` : ""}. Reminders are not sent from here.</p>}
              {view.grid.rows.length === 0 ? <p className="ql-muted">No participants yet. Add respondents and invite them to the portal.</p> : (
                <div style={{ overflowX: "auto" }}>
                  <table className="table" data-testid="qual-diary-table">
                    <thead><tr><th scope="col">Participant</th>{view.grid.byDay.map((d) => <th key={d.day} scope="col">Day {d.day}</th>)}<th scope="col">Made</th><th scope="col">Kept up</th></tr></thead>
                    <tbody>
                      {view.grid.rows.map((r) => (
                        <tr key={r.id} data-testid="qual-diary-row">
                          <th scope="row" title={r.id}>{r.label}</th>
                          {r.days.map((st, i) => <td key={i} data-status={st}><span className={`badge ${TONE[st]}`} title={WORD[st]}><span aria-hidden="true">{MARK[st] || "·"}</span><span className="ax-sr-only">{WORD[st]}</span></span></td>)}
                          <td>{r.made}</td><td>{r.compliance === null ? "—" : `${r.compliance}%`}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot><tr><th scope="row">Entered</th>{view.grid.byDay.map((d) => <td key={d.day}>{d.made}{d.missed ? <span className="ql-muted"> ({d.missed} missed)</span> : null}</td>)}<td /><td /></tr></tfoot>
                  </table>
                </div>
              )}
              <p className="ql-muted">✓ entered · L entered late (made up inside the grace period) · ✕ missed · • open now · … can still be made up. “Kept up” is the share of ended days with an entry.</p>
            </>
          )}
      </div>
    </div>
  );
}
