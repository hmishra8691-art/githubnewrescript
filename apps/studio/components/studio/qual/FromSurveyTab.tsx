"use client";
import React from "react";
import type { QualStudy } from "@rescript/schema";
import { useStudio } from "../store";

/**
 * QUANT TO QUAL (Q9): pick who to interview from the survey's results, draft their guide, invite them, and see
 * what they said joined back to their answers. Every number here is the server's, from the live completes.
 * Nothing is chosen, saved or sent without a click, and nobody is invited who did not agree to be contacted.
 */
interface Seg { id: string; kind: string; label: string; n: number; share: number; why: string; invitable: number; members: string }
interface Status { completes: number; outcomes: { name: string; label: string }[]; recontact: { name: string; label: string } | null; join: { linked: number; themes: number; variables: { name: string; label: string }[]; unlinkedSources: number; unknownCodes: string[] } }

export function FromSurveyTab({ surveyId, canInvite }: { surveyId: string; canInvite: boolean }) {
  const s = useStudio();
  const base = `/api/surveys/${surveyId}/qual`;
  const [status, setStatus] = React.useState<Status | null>(null);
  const [outcome, setOutcome] = React.useState("");
  const [segs, setSegs] = React.useState<{ outcome: { label: string; n: number; mean: number; scale: [number, number] } | null; notes: string[]; segments: Seg[] } | null>(null);
  const [guide, setGuide] = React.useState<{ for: string; guide: QualStudy } | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  const call = React.useCallback(async <T,>(path: string, body?: unknown): Promise<T | null> => {
    setError(null);
    try {
      const r = await fetch(`${base}/${path}`, body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setError(j.error ?? "That did not work."); return null; }
      return j as T;
    } catch { setError("The Studio could not be reached."); return null; }
  }, [base]);
  React.useEffect(() => { void call<Status>("quant-to-qual").then((j) => { if (j) { setStatus(j); setOutcome((o) => o || j.outcomes[0]?.name || ""); } }); }, [call]);
  const find = async () => { setBusy("Looking at the results"); setGuide(null); setNote(null); const j = await call<NonNullable<typeof segs>>("quant-to-qual", { action: "segments", ...(outcome ? { outcome } : {}) }); if (j) setSegs(j); setBusy(null); };
  const draft = async (seg: Seg) => { setBusy("Drafting the guide"); const j = await call<{ guide: QualStudy }>("quant-to-qual", { action: "guide", segmentId: seg.id, ...(outcome ? { outcome } : {}) }); if (j) setGuide({ for: seg.label, guide: j.guide }); setBusy(null); };
  const use = () => {
    if (!guide) return;
    if (s.def.qualStudy && !confirm("This survey already has a guide. Replace it with this draft? You can undo.")) return;
    s.update((d) => { d.qualStudy = guide.guide; });
    setNote(`The draft guide for “${guide.for}” is in the editor (Guide tab). It is not saved until you save the survey.`); setGuide(null);
  };
  const invite = async (seg: Seg) => {
    if (!confirm(`Email a booking link to the ${seg.invitable} people in “${seg.label}” who agreed to be contacted again?`)) return;
    setBusy("Inviting");
    const m = await call<{ respondentIds: string[]; note?: string }>("quant-to-qual", { action: "members", segmentId: seg.id, ...(outcome ? { outcome } : {}) });
    if (m) {
      if (!m.respondentIds.length) setError(`Nobody in this group can be reached by email. ${m.note ?? ""}`.trim());
      else { const r = await call<{ sent?: number | unknown[]; skipped?: unknown[]; failed?: unknown[] }>("scheduling", { action: "invite", respondentIds: m.respondentIds, minutes: s.def.qualStudy?.durationMinutes ?? 30 });
        if (r) { const sent = Array.isArray(r.sent) ? r.sent.length : Number(r.sent ?? 0); setNote(`${sent} invitation${sent === 1 ? "" : "s"} sent${r.skipped?.length ? `, ${r.skipped.length} skipped` : ""}${r.failed?.length ? `, ${r.failed.length} could not be sent` : ""}. ${m.note ?? ""} Bookings appear in the Booking tab.`.trim()); } }
    }
    setBusy(null);
  };
  return (
    <div data-testid="qual-fromsurvey">
      <p className="ql-muted">From the survey's results to interviews, and back: pick a group by a rating, draft the guide for them, invite the ones who agreed to be contacted, and see their themes beside their answers.</p>
      {error && <div className="alert error" role="alert" data-testid="qual-fromsurvey-error">{error}</div>}
      {note && <div className="alert info" data-testid="qual-fromsurvey-note">{note}</div>}
      {status && (
        <div className="card ql-section">
          <div className="ql-row">
            <label>Pick a group by <select className="select small" value={outcome} onChange={(e) => setOutcome(e.target.value)} data-testid="qual-fromsurvey-outcome">{status.outcomes.length === 0 && <option value="">no rating question</option>}{status.outcomes.map((o) => <option key={o.name} value={o.name}>{o.label} ({o.name})</option>)}</select></label>
            <button type="button" className="btn small primary" disabled={!!busy || !status.outcomes.length} onClick={() => void find()} data-testid="qual-fromsurvey-find">{busy ?? "Find groups"}</button>
            <span className="ql-muted">{status.completes} live completes</span>
          </div>
          <p className="ql-muted" data-testid="qual-fromsurvey-consent">{status.recontact ? `Permission to contact again: “${status.recontact.label}” (${status.recontact.name}).` : "This survey has no question asking permission to be contacted again, so nobody can be invited from it."}</p>
        </div>
      )}
      {segs && (
        <div className="card ql-section" data-testid="qual-fromsurvey-segments">
          {segs.outcome && <p>{segs.outcome.label}: {segs.outcome.n} answers, average {segs.outcome.mean} on a {segs.outcome.scale[0]} to {segs.outcome.scale[1]} scale.</p>}
          {segs.segments.length === 0 ? <p className="ql-muted">No group is large enough to recruit from.</p> : (
            <div className="table-wrap"><table className="grid"><thead><tr><th>Group</th><th>People</th><th>Why them</th><th>Can be invited</th><th /></tr></thead>
              <tbody>{segs.segments.map((g) => (
                <tr key={g.id} data-testid="qual-fromsurvey-segment" data-kind={g.kind}>
                  <td><b>{g.label}</b></td><td>{g.n} ({g.share}%)</td><td>{g.why}</td><td title={g.members}>{g.invitable}</td>
                  <td><div className="ql-row"><button type="button" className="btn small" disabled={!!busy} onClick={() => void draft(g)} data-testid="qual-fromsurvey-draft">Draft the guide</button>
                    {canInvite && <button type="button" className="btn small" disabled={!!busy || g.invitable === 0} title={g.invitable === 0 ? g.members : "Email each a personal booking link"} onClick={() => void invite(g)} data-testid="qual-fromsurvey-invite">Invite {g.invitable}</button>}</div></td>
                </tr>
              ))}</tbody></table></div>
          )}
          {segs.notes.length > 0 && <ul className="ql-muted ql-list">{segs.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        </div>
      )}
      {guide && (
        <div className="card ql-section" data-testid="qual-fromsurvey-guide">
          <div className="ql-row"><b>{guide.guide.title}</b><span className="chip">draft</span><span className="ql-muted">{guide.guide.durationMinutes} minutes · {guide.guide.sections.length} sections · {guide.guide.sections.reduce((a, x) => a + x.questions.length, 0)} questions</span></div>
          <p className="ql-muted">{guide.guide.protocol}</p>
          <ul className="ql-list">{guide.guide.objectives.map((o) => <li key={o}>{o}</li>)}</ul>
          <ol className="ql-list">{guide.guide.sections.map((x) => <li key={x.id}><b>{x.title}</b>{x.minutes ? ` (${x.minutes} min)` : ""}{x.questions.length > 0 && <ul>{x.questions.map((q) => <li key={q.id}>{q.text}</li>)}</ul>}</li>)}</ol>
          <div className="ql-row"><button type="button" className="btn small primary" onClick={use} data-testid="qual-fromsurvey-use">Use this guide</button><button type="button" className="btn small" onClick={() => setGuide(null)}>Discard</button></div>
        </div>
      )}
      {status && (
        <div className="card ql-section" data-testid="qual-fromsurvey-join">
          <div className="eyebrow">Back to the survey</div>
          {status.join.linked === 0
            ? <p className="ql-muted">No interviewed person is linked to a survey response yet. In Sessions, add “#” and the respondent code after a participant (for example “P1: Detractors #LIVE_42”). Their reviewed themes then appear as columns in Results.</p>
            : <><p>{status.join.linked} interviewed {status.join.linked === 1 ? "person is" : "people are"} linked to a survey response; {status.join.themes} reviewed theme{status.join.themes === 1 ? "" : "s"} joined. In Results these are the columns {status.join.variables.map((v) => v.name).join(", ")}. People not interviewed are missing, never “No”.</p></>}
          {status.join.unknownCodes.length > 0 && <p className="ql-muted">No survey response has the code {status.join.unknownCodes.slice(0, 5).join(", ")}.</p>}
          {status.join.unlinkedSources > 0 && <p className="ql-muted">{status.join.unlinkedSources} coded transcript{status.join.unlinkedSources === 1 ? " is" : "s are"} not linked to anyone.</p>}
        </div>
      )}
    </div>
  );
}
