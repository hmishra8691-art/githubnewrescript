"use client";
import React from "react";

/**
 * TWO PEOPLE IN ONE REPORT (R11), the screens: the conflict a save can come back with, the save history with
 * Restore, and notes on the report. The merging itself is the server's (mergeReport); nothing here decides it.
 */
export interface SaveConflict { conflicts: { label: string; what: string }[]; mine: string; theirs: string }

export function ConflictDialog({ conflict, busy, onResolve, onCancel }: { conflict: SaveConflict; busy: boolean; onResolve: (keep: "mine" | "theirs") => void; onCancel: () => void }) {
  return (
    <div className="modal-back" onClick={onCancel}><div className="modal" role="dialog" aria-modal="true" aria-labelledby="ax-conflict-title" onClick={(e) => e.stopPropagation()} data-testid="ax-report-conflict">
      <h2 id="ax-conflict-title">Someone else changed the same part</h2>
      <p className="muted" style={{ fontSize: 13 }}>Everything else has been merged. For the parts below, choose whose version to keep. Nothing is saved until you choose.</p>
      <ul data-testid="ax-conflict-list">{conflict.conflicts.map((c, i) => <li key={i}>{c.what}</li>)}</ul>
      <p className="muted" style={{ fontSize: 12.5 }}>Your edits: {conflict.mine} Theirs: {conflict.theirs}</p>
      <div className="row" style={{ marginTop: 12, gap: 6 }}><span className="grow" />
        <button className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="btn" onClick={() => onResolve("theirs")} disabled={busy} data-testid="ax-conflict-theirs">Keep theirs</button>
        <button className="btn primary" onClick={() => onResolve("mine")} disabled={busy} data-testid="ax-conflict-mine">Keep mine</button>
      </div>
    </div></div>
  );
}

interface Revision { revision: number; kind: string; summary: string; by: string | null; mine: boolean; at: string; restoredFrom: number | null; current: boolean }
const KIND: Record<string, string> = { baseline: "Start of history", save: "Saved", merge: "Merged", restore: "Restored" };
const when = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }); };

export function ReportHistory({ surveyId, reportId, canRestore, onRestored, onClose }: { surveyId: string; reportId: string; canRestore: boolean; onRestored: (item: Record<string, unknown>) => void; onClose: () => void }) {
  const [rows, setRows] = React.useState<Revision[] | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<number | null>(null);
  const url = `/api/surveys/${surveyId}/report-history`;
  const load = React.useCallback(async () => {
    try { const r = await fetch(`${url}?report=${reportId}`, { cache: "no-store" }); const j = await r.json().catch(() => ({})); if (!r.ok) { setNote(j.error ?? "The history could not be loaded."); setRows([]); return; } setRows(j.revisions ?? []); setNote(j.unavailable ?? null); } catch { setNote("The history could not be loaded."); setRows([]); }
  }, [url, reportId]);
  React.useEffect(() => { void load(); }, [load]);
  const restore = async (n: number) => {
    if (!confirm(`Bring back revision ${n}? The report as it is now stays in the history.`)) return;
    setBusy(n);
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reportId, revision: n }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setNote(j.error ?? "The revision could not be restored."); return; }
      onRestored(j.item);
    } finally { setBusy(null); }
  };
  return (
    <div className="modal-back" onClick={onClose}><div className="modal" role="dialog" aria-modal="true" aria-labelledby="ax-history-title" onClick={(e) => e.stopPropagation()} data-testid="ax-report-history" style={{ maxWidth: 720 }}>
      <h2 id="ax-history-title">Save history</h2>
      <p className="muted" style={{ fontSize: 13 }}>Every save of this draft, newest first. Published versions are in the version menu.</p>
      {note && <p className="muted" data-testid="ax-history-note">{note}</p>}
      {!rows && <p className="muted">Loading…</p>}
      {rows && !rows.length && !note && <p className="muted">No saves recorded yet. The history starts with the next save.</p>}
      {rows && rows.length > 0 && (
        <table className="ax-table dense" data-testid="ax-history-table"><thead><tr><th>#</th><th>What changed</th><th>Who</th><th>When</th><th /></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.revision} data-testid="ax-history-row" data-kind={r.kind}>
              <td>{r.revision}</td>
              <td><span className="chip">{KIND[r.kind] ?? r.kind}</span> {r.summary}</td>
              <td>{r.by ? (r.mine ? "You" : r.by) : "—"}</td>
              <td>{when(r.at)}</td>
              <td>{r.current ? <span className="muted">current</span> : canRestore ? <button className="btn small" disabled={busy !== null} onClick={() => void restore(r.revision)} data-testid="ax-history-restore">Restore</button> : null}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <div className="row" style={{ marginTop: 12 }}><span className="grow" /><button className="btn" onClick={onClose}>Close</button></div>
    </div></div>
  );
}

interface Note { id: string; body: string; author: { name: string; isMe: boolean }; target: { reportId?: string; blockId?: string; blockTitle?: string }; resolved: boolean; createdAt: string; replies: Note[] }

/** notes on this report, kept with the project's notes (anchored by `target.reportId`), optionally on one block */
export function ReportNotes({ surveyId, reportId, block }: { surveyId: string; reportId: string; block: { id: string; title: string } | null }) {
  const [notes, setNotes] = React.useState<Note[] | null>(null);
  const [can, setCan] = React.useState({ comment: false, resolve: false });
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const url = `/api/surveys/${surveyId}/comments`;
  const load = React.useCallback(async () => {
    try {
      const r = await fetch(url, { cache: "no-store" }); if (!r.ok) return;
      const j = (await r.json()) as { threads: Note[]; canComment: boolean; canResolve: boolean };
      setNotes(j.threads.filter((t) => t.target?.reportId === reportId)); setCan({ comment: j.canComment, resolve: j.canResolve });
    } catch { /* the report edits without its notes */ }
  }, [url, reportId]);
  React.useEffect(() => { void load(); }, [load]);
  const send = async (method: "POST" | "PATCH", body: Record<string, unknown>) => {
    setBusy(true); setErr(null);
    try { const r = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); if (!r.ok) { const j = await r.json().catch(() => ({})); setErr(j.error ?? "That could not be saved."); return false; } await load(); return true; } finally { setBusy(false); }
  };
  if (!notes) return null;
  return (
    <section className="card no-print" data-testid="ax-report-notes" style={{ marginTop: 12 }}>
      <div className="card-title">Notes on this report{notes.length ? ` (${notes.length} open)` : ""}</div>
      {!notes.length && <p className="muted" style={{ fontSize: 13 }}>No open notes. Notes are for the team; clients comment on the published report.</p>}
      <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 8 }}>
        {notes.map((n) => (
          <li key={n.id} data-testid="ax-report-note">
            <strong>{n.author.isMe ? "You" : n.author.name}</strong>{n.target.blockTitle ? <span className="muted"> · on “{n.target.blockTitle}”</span> : null} <span className="muted">· {when(n.createdAt)}</span>
            <div style={{ whiteSpace: "pre-wrap" }}>{n.body}</div>
            {n.replies.map((r) => <div key={r.id} style={{ marginLeft: 18 }}><strong>{r.author.isMe ? "You" : r.author.name}</strong><div style={{ whiteSpace: "pre-wrap" }}>{r.body}</div></div>)}
            {can.resolve && <button className="btn small ghost" disabled={busy} onClick={() => void send("PATCH", { commentId: n.id, resolved: true })} data-testid="ax-report-note-resolve">Resolve</button>}
          </li>
        ))}
      </ul>
      {can.comment && (
        <div className="row" style={{ gap: 6, marginTop: 8 }}>
          <input className="input small" style={{ flex: 1 }} value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} placeholder={block ? `A note on “${block.title}”` : "A note on this report"} aria-label="A note on this report" data-testid="ax-report-note-text" />
          <button className="btn small" disabled={busy || !text.trim()} onClick={() => void send("POST", { body: text, target: { reportId, ...(block ? { blockId: block.id, blockTitle: block.title.slice(0, 120) } : {}) } }).then((ok) => { if (ok) setText(""); })} data-testid="ax-report-note-add">Add note</button>
        </div>
      )}
      {err && <p className="ax-error" role="alert">{err}</p>}
    </section>
  );
}
