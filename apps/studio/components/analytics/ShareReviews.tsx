"use client";
import React from "react";

/**
 * A CLIENT'S REVIEW, ON THE SHARED REPORT (R7). Comments, and for a report shared with them by name: Approve and
 * Request changes. Everything here is about the version on the page; a new version starts unreviewed.
 */
interface Item { id: string; version: number; kind: "comment" | "approve" | "request_changes"; body: string; who: string; fromTeam: boolean; resolved: boolean; at: string; mine?: boolean; replies?: Item[] }
interface Payload { signedIn: boolean; canComment: boolean; canDecide: boolean; version: number; state: { status: string; sentence: string; openComments: number } | null; thread: Item[]; unavailable?: string }
const LABEL: Record<string, string> = { approved: "Approved", changes_requested: "Changes requested", in_review: "In review", not_reviewed: "Not reviewed" };
const when = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }); };

export function ShareReviews({ token, password }: { token: string; password?: string }) {
  const [data, setData] = React.useState<Payload | null>(null);
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const headers = React.useMemo(() => ({ "content-type": "application/json", ...(password ? { "x-share-password": password } : {}) }), [password]);
  const load = React.useCallback(async () => {
    try { const r = await fetch(`/api/share/${token}/reviews`, { headers, cache: "no-store" }); if (r.ok) setData((await r.json()) as Payload); } catch { /* the report still reads without its comments */ }
  }, [token, headers]);
  React.useEffect(() => { void load(); }, [load]);
  const send = async (kind: Item["kind"]) => {
    if (busy) return;
    setBusy(true); setErr(null);
    try {
      const r = await fetch(`/api/share/${token}/reviews`, { method: "POST", headers, body: JSON.stringify({ kind, body: text }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(j.error ?? "That could not be saved."); return; }
      setText(""); await load();
    } catch { setErr("That could not be sent. Check your connection and try again."); } finally { setBusy(false); }
  };
  if (!data) return null;
  const line = (it: Item, reply = false) => (
    <li key={it.id} data-testid="ax-review-item" data-kind={it.kind} style={{ marginLeft: reply ? 18 : 0, opacity: it.resolved ? 0.65 : 1 }}>
      <strong>{it.who}</strong>{it.fromTeam ? <span className="muted"> · research team</span> : null} <span className="muted">· {when(it.at)}{it.resolved ? " · resolved" : ""}</span>
      <div>{it.kind === "approve" ? <em>Approved version {it.version}.</em> : it.kind === "request_changes" ? <em>Asked for changes: </em> : null}{it.body ? <span style={{ whiteSpace: "pre-wrap" }}>{it.body}</span> : null}</div>
      {(it.replies ?? []).length > 0 && <ul style={{ listStyle: "none", padding: 0, margin: "6px 0 0" }}>{it.replies!.map((x) => line(x, true))}</ul>}
    </li>
  );
  return (
    <section className="ax-share-ask no-print" data-testid="ax-share-reviews" aria-label="Review of this report">
      <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
        <strong>Review of version {data.version}</strong>
        {data.state && <span className="chip" data-testid="ax-review-status" data-status={data.state.status}>{LABEL[data.state.status] ?? data.state.status}</span>}
        {data.state && <span className="muted" data-testid="ax-review-sentence">{data.state.sentence}</span>}
      </div>
      {data.unavailable && <p className="muted">{data.unavailable}</p>}
      {!data.signedIn && <p className="muted">Sign in to comment on this report. <a href={`/login?next=${encodeURIComponent(`/share/${token}`)}`}>Sign in</a></p>}
      {data.thread.length > 0 && <ul style={{ listStyle: "none", padding: 0, margin: "10px 0", display: "grid", gap: 10 }} data-testid="ax-review-thread">{data.thread.map((it) => line(it))}</ul>}
      {data.canComment && (
        <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
          <textarea className="input" rows={3} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} placeholder={data.canDecide ? "A comment, or what should change" : "A comment"} aria-label="Your comment" data-testid="ax-review-text" />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <button className="btn" disabled={busy || !text.trim()} onClick={() => void send("comment")} data-testid="ax-review-comment">Comment</button>
            {data.canDecide && <>
              <button className="btn primary" disabled={busy} onClick={() => void send("approve")} data-testid="ax-review-approve">Approve version {data.version}</button>
              <button className="btn" disabled={busy || !text.trim()} title={text.trim() ? undefined : "Say what should change first"} onClick={() => void send("request_changes")} data-testid="ax-review-changes">Request changes</button>
            </>}
            {err && <span className="sd-warn" role="alert" data-testid="ax-review-error">{err}</span>}
          </div>
          {!data.canDecide && <p className="muted" style={{ fontSize: 12, margin: 0 }}>Approving is for the people this report was shared with by name.</p>}
        </div>
      )}
    </section>
  );
}
