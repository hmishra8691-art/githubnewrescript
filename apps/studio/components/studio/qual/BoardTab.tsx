"use client";
import React from "react";
import { boardChanges, standingLabel, synthesisBoard, type SynthesisBoard, type Standing } from "@rescript/analytics";
import { allSegments } from "@/lib/qual/qualWorkspace";
import type { WorkspaceView } from "./qualApi";

/**
 * THE LIVE SYNTHESIS BOARD (Q8): where each theme stands, the evidence against it, the open questions, and what
 * each interview added. Computed here from the workspace's coding, so it changes as soon as an interview is coded
 * (with "Code new sources" on, that is as each one arrives). The last change to the board is listed at the top.
 */
const TONE: Record<Standing, string> = { established: "success", emerging: "neutral", single_source: "warning", contested: "error", not_reviewed: "warning" };
type Seen = Pick<SynthesisBoard, "themes" | "coded" | "openQuestions" | "fingerprint">;

export function BoardTab({ ws, objectives, storageKey }: { ws: WorkspaceView; objectives: string[]; storageKey: string }) {
  /* the list is rebuilt by the caller on every render; its text is what the board depends on */
  const objectiveKey = objectives.join("\n");
  const board = React.useMemo(() => {
    const sessionAt = new Map(ws.sessions.map((s) => [s.id, s.scheduledAt]));
    const sources = ws.transcripts.filter((t) => t.source !== "open_ends").map((t) => ({ id: t.id, title: t.title, at: (t.sessionId ? sessionAt.get(t.sessionId) : null) ?? t.createdAt ?? null }));
    return synthesisBoard(ws.state, allSegments(ws), sources, { objectives: objectiveKey ? objectiveKey.split("\n") : [] });
  }, [ws, objectiveKey]);
  /*
   * The last change to the board. This browser keeps the board it showed and the one before it; when the board
   * differs from the one kept, that one becomes "before". So the list stays up (through tab switches and reloads)
   * until the board changes again, and is never cleared just by being looked at.
   */
  const [changes, setChanges] = React.useState<string[]>([]);
  React.useEffect(() => {
    const compact = (b: SynthesisBoard): Seen => ({ fingerprint: b.fingerprint, coded: b.coded, themes: b.themes.map((t) => ({ themeId: t.themeId, name: t.name, standing: t.standing, counter: { excerpts: t.counter.excerpts } })) as Seen["themes"], openQuestions: b.openQuestions.map((q) => ({ kind: q.kind, ref: q.ref, text: q.text })) });
    let kept: { current: Seen; previous: Seen | null } | null = null;
    try { const raw = window.localStorage.getItem(storageKey); const v = raw ? JSON.parse(raw) : null; kept = v && v.current ? v : null; } catch { /* no memory of the last visit: nothing to compare */ }
    if (!kept) kept = { current: compact(board), previous: null };
    /* only a change the list can name moves "before" on; anything smaller just refreshes what is kept */
    else if (kept.current.fingerprint !== board.fingerprint) kept = { current: compact(board), previous: boardChanges(kept.current, board).length ? kept.current : kept.previous };
    setChanges(boardChanges(kept.previous, board));
    try { window.localStorage.setItem(storageKey, JSON.stringify(kept)); } catch { /* not kept */ }
  }, [board, storageKey]);

  return (
    <div data-testid="qual-board">
      <div className="alert info" data-testid="qual-board-note">{board.note}</div>
      <p data-testid="qual-board-summary"><b>{board.coded}</b> of {board.interviews} source{board.interviews === 1 ? "" : "s"} coded. {board.saturation.sentence}</p>
      {board.sinceLast && <p data-testid="qual-board-latest"><b>Latest:</b> {board.sinceLast.sentence}</p>}
      {changes.length > 0 && <div className="card ql-section" data-testid="qual-board-changes"><div className="eyebrow">The last change to the board</div><ul className="ql-list">{changes.map((c) => <li key={c}>{c}</li>)}</ul></div>}
      {board.themes.length === 0 ? <div className="empty">No themes yet. Code the transcripts and put the codes under themes; the board fills in as you do.</div> : (
        <div className="ql-board-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: 12 }}>
          {board.themes.map((t) => (
            <div key={t.themeId} className="card ql-section" data-testid="qual-board-theme" data-name={t.name} data-standing={t.standing}>
              <div className="ql-row"><b>{t.name}</b><span className={`badge ${TONE[t.standing]}`} data-testid="qual-board-standing">{standingLabel(t.standing)}</span>{t.newInLatest && <span className="chip">new in the latest</span>}</div>
              <p className="ql-muted">{t.sentence}</p>
              {t.quotes.map((q) => <blockquote key={q.excerptId}>“{q.quote}” <span className="ql-muted">, {q.source}</span></blockquote>)}
              {t.counter.excerpts > 0 && <><div className="eyebrow">Counter-evidence</div>{t.counter.quotes.map((q) => <blockquote key={q.excerptId} className="ql-negative" data-testid="qual-board-counter">“{q.quote}” <span className="ql-muted">, {q.source}</span></blockquote>)}</>}
            </div>
          ))}
        </div>
      )}
      <div className="card ql-section" data-testid="qual-board-open">
        <div className="eyebrow">Open questions ({board.openQuestions.length})</div>
        {board.openQuestions.length === 0 ? <p className="ql-muted">None from the coding as it stands.</p> : <ul className="ql-list">{board.openQuestions.map((q, i) => <li key={i} data-testid="qual-board-question" data-kind={q.kind}>{q.text}</li>)}</ul>}
      </div>
      {board.steps.length > 0 && (
        <div className="table-wrap"><table className="grid" data-testid="qual-board-steps"><thead><tr><th>#</th><th>Interview</th><th>Excerpts</th><th>New codes</th><th>New themes</th><th>Counter-evidence</th></tr></thead>
          <tbody>{board.steps.map((s) => <tr key={s.sourceId} data-testid="qual-board-step"><td>{s.step}</td><td>{s.title}</td><td>{s.excerpts}</td><td>{s.newCodes.length ? s.newCodes.join(", ") : <span className="ql-muted">none</span>}</td><td>{s.newThemes.length ? s.newThemes.join(", ") : <span className="ql-muted">none</span>}</td><td>{s.counterEvidence || ""}</td></tr>)}</tbody></table></div>
      )}
    </div>
  );
}
