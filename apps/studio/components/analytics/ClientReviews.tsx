"use client";
import React from "react";

/**
 * CLIENT REVIEWS, FOR THE TEAM (R7). Under Sharing: each published report with where its current version stands,
 * the client's comments, a reply box and Resolve. The team cannot approve; that is the client's.
 */
interface Item { id: string; version: number; kind: string; body: string; who: string; fromTeam: boolean; resolved: boolean; at: string; replies?: Item[] }
interface Rep { id: string; name: string; version: number; state: { status: string; sentence: string; openComments: number }; thread: Item[] }
const LABEL: Record<string, string> = { approved: "Approved", changes_requested: "Changes requested", in_review: "In review", not_reviewed: "Not reviewed" };

export function ClientReviews({ surveyId, canEdit }: { surveyId: string; canEdit: boolean }) {
  const [reports, setReports] = React.useState<Rep[] | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  const [reply, setReply] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);
  const url = `/api/surveys/${surveyId}/report-reviews`;
  const load = React.useCallback(async () => {
    try {
      const r = await fetch(url, { cache: "no-store" }); const j = await r.json().catch(() => ({}));
      if (!r.ok) { setNote(j.error ?? "Client reviews could not be loaded."); return; }
      setReports(j.reports ?? []); setNote(j.unavailable ?? null);
    } catch { setNote("Client reviews could not be loaded."); }
  }, [url]);
  React.useEffect(() => { void load(); }, [load]);
  const act = async (method: "POST" | "PATCH", body: Record<string, unknown>) => {
    setBusy(true);
    try { const r = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); if (!r.ok) { const j = await r.json().catch(() => ({})); setNote(j.error ?? "That could not be saved."); } else { setNote(null); await load(); } } finally { setBusy(false); }
  };
  const reviewed = (reports ?? []).filter((r) => r.state.status !== "not_reviewed" || r.thread.length);
  return (
    <section data-testid="ax-client-reviews" style={{ marginTop: 18 }}>
      <h3 style={{ marginBottom: 4 }}>Client review</h3>
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>What clients said about each published version. People a report is shared with by name can approve it or ask for changes at the link, and see all their reports at <code>/client</code>.</p>
      {note && <p className="muted" data-testid="ax-client-reviews-note">{note}</p>}
      {reports && !reviewed.length && !note && <p className="muted">No client has commented on or decided a published report yet.</p>}
      {reviewed.map((r) => (
        <div key={r.id} className="wt-card" style={{ marginBottom: 10 }} data-testid="ax-client-review" data-status={r.state.status}>
          <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}><strong>{r.name}</strong><span className="chip">{LABEL[r.state.status] ?? r.state.status}</span><span className="muted">{r.state.sentence}</span></div>
          <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 8 }}>
            {r.thread.map((it) => (
              <li key={it.id} style={{ opacity: it.resolved ? 0.65 : 1 }}>
                <strong>{it.who}</strong> <span className="muted">· {it.kind === "approve" ? "approved" : it.kind === "request_changes" ? "asked for changes" : it.fromTeam ? "team" : "comment"}{it.resolved ? " · resolved" : ""}</span>
                {it.body && <div style={{ whiteSpace: "pre-wrap" }}>{it.body}</div>}
                {(it.replies ?? []).map((x) => <div key={x.id} style={{ marginLeft: 18 }}><strong>{x.who}</strong> <span className="muted">· {x.fromTeam ? "team" : "client"}</span><div style={{ whiteSpace: "pre-wrap" }}>{x.body}</div></div>)}
                {canEdit && it.kind === "comment" && !it.fromTeam && (
                  <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                    <input className="input small" style={{ flex: 1 }} placeholder="Reply" value={reply[it.id] ?? ""} onChange={(e) => setReply({ ...reply, [it.id]: e.target.value })} aria-label={`Reply to ${it.who}`} />
                    <button className="btn small" disabled={busy || !(reply[it.id] ?? "").trim()} onClick={() => void act("POST", { reportId: r.id, body: reply[it.id], parentId: it.id }).then(() => setReply({ ...reply, [it.id]: "" }))}>Reply</button>
                    <button className="btn small" disabled={busy} onClick={() => void act("PATCH", { id: it.id, resolved: !it.resolved })}>{it.resolved ? "Reopen" : "Resolve"}</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
