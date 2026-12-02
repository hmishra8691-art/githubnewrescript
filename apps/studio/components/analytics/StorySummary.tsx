"use client";
import React from "react";
import type { StoryApi } from "./storyApi";

/**
 * THE TWO-MINUTE SUMMARY (R12): choose a length and, optionally, a highlight reel for quotes; see what the cut
 * keeps, what it leaves out and why; then create it as its own story report, to edit, narrate and render.
 */
interface View {
  target: number; seconds: number; videoSeconds: number; fitted: boolean; reel: string | null;
  scenes: { sceneId: string; kind: string; title: string; seconds: number; words: number; why: string; trimmed: boolean }[];
  dropped: { sceneId: string; title: string; why: string }[];
  clips: { mode: "footage" | "card" | "skip"; shownAs: "card" | "none"; seconds: number; speaker: string; reason: string }[];
  notes: string[];
}
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

export function SummaryDialog({ api, storyId, dirty, onClose, onCreated }: { api: StoryApi; storyId: string; dirty: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const [seconds, setSeconds] = React.useState(120);
  const [reelId, setReelId] = React.useState("");
  const [skipUnconsented, setSkipUnconsented] = React.useState(false);
  const [reels, setReels] = React.useState<{ id: string; name: string; items: unknown[] }[]>([]);
  const [view, setView] = React.useState<View | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /* the reels are offered only to a member who can read the qualitative data; anyone else simply has none to pick */
  React.useEffect(() => { void fetch(`/api/surveys/${api.surveyId}/qual/highlights`, { cache: "no-store" }).then(async (r) => { if (r.ok) setReels(((await r.json()) as { reels?: { id: string; name: string; items: unknown[] }[] }).reels ?? []); }).catch(() => { /* no reels */ }); }, [api.surveyId]);
  const body = React.useMemo(() => ({ seconds, ...(reelId ? { reelId } : {}), withoutConsent: skipUnconsented ? "skip" : "card" }), [seconds, reelId, skipUnconsented]);
  React.useEffect(() => {
    let live = true;
    setBusy(true); setError(null);
    api.summary(storyId, { ...body, preview: true }).then((r) => { if (live) setView(r.summary as View); }).catch((e: unknown) => { if (live) { setView(null); setError(e instanceof Error ? e.message : "The summary could not be planned."); } }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [api, storyId, body]);
  const create = async () => {
    setBusy(true); setError(null);
    try { const r = await api.summary(storyId, body); onCreated(r.id as string); } catch (e) { setError(e instanceof Error ? e.message : "The summary could not be created."); } finally { setBusy(false); }
  };
  return (
    <div className="modal-back" onClick={onClose}><div className="modal" role="dialog" aria-modal="true" aria-labelledby="st-summary-title" onClick={(e) => e.stopPropagation()} data-testid="st-summary" style={{ maxWidth: 760 }}>
      <h2 id="st-summary-title">A short narrated summary</h2>
      <p className="muted" style={{ fontSize: 13 }}>A cut of this story that fits a length. Each scene keeps its own words, cut at a sentence end; nothing is reworded. It is saved as a separate report, and this one is left as it is.{dirty ? " Unsaved changes here are not included: save first." : ""}</p>
      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        <label>Length <select className="select small" value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} data-testid="st-summary-length"><option value={60}>1 minute</option><option value={90}>90 seconds</option><option value={120}>2 minutes</option><option value={180}>3 minutes</option></select></label>
        <label>Quotes from <select className="select small" value={reelId} onChange={(e) => setReelId(e.target.value)} data-testid="st-summary-reel"><option value="">no highlight reel</option>{reels.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.items.length})</option>)}</select></label>
        {reelId && <label><input type="checkbox" checked={skipUnconsented} onChange={(e) => setSkipUnconsented(e.target.checked)} data-testid="st-summary-skip" /> Leave out quotes without recording consent</label>}
      </div>
      {error && <div className="ax-error" role="alert" data-testid="st-summary-error">{error}</div>}
      {view && (
        <div data-testid="st-summary-plan" aria-live="polite">
          <p data-testid="st-summary-length-line"><strong>{mmss(view.videoSeconds)}</strong> on screen for a {mmss(view.target)} summary{view.fitted ? "" : " (over the length asked for)"}: {view.scenes.length} scenes kept, {view.dropped.length} left out.</p>
          <table className="ax-table dense"><thead><tr><th>Kept</th><th>Why</th><th className="num">Words</th><th className="num">Seconds</th></tr></thead>
            <tbody>{view.scenes.map((s) => <tr key={s.sceneId} data-testid="st-summary-scene" data-kind={s.kind}><td>{s.title.slice(0, 80)}</td><td>{s.why}{s.trimmed ? " · narration cut" : ""}</td><td className="num">{s.words}</td><td className="num">{s.seconds}</td></tr>)}</tbody></table>
          {view.dropped.length > 0 && <details style={{ marginTop: 8 }}><summary>Left out ({view.dropped.length})</summary><ul data-testid="st-summary-dropped">{view.dropped.map((d) => <li key={d.sceneId}>{d.title.slice(0, 80)} <span className="muted">: {d.why}</span></li>)}</ul></details>}
          {view.clips.length > 0 && <div style={{ marginTop: 8 }}><strong>Quotes{view.reel ? ` from “${view.reel}”` : ""}</strong><ul data-testid="st-summary-clips">{view.clips.map((c, i) => <li key={i} data-mode={c.mode}>{c.speaker}: {c.shownAs === "card" ? "a text card" : "left out"} <span className="muted">({c.reason})</span></li>)}</ul></div>}
          <ul className="muted" style={{ fontSize: 12.5 }} data-testid="st-summary-notes">{view.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </div>
      )}
      <div className="row" style={{ marginTop: 12, gap: 6 }}><span className="grow" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !view || view.scenes.length < 2} onClick={() => void create()} data-testid="st-summary-create">{busy ? "Working…" : "Create the summary"}</button></div>
    </div></div>
  );
}
