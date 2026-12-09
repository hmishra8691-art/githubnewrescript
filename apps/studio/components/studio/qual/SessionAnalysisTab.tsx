"use client";
import React from "react";
import type { SessionAnalysis, CheckedClaim, EvidenceRef, HeldBack } from "@rescript/analytics";
import type { WorkspaceView } from "./qualApi";
import { QualApiError } from "./qualApi";

/**
 * SESSION ANALYSIS (2026-12-10) — Research Tools → Qualitative → Session analysis. For one session's transcript:
 * what each participant said, the themes, a summary, findings, conclusions and recommendations, written by AI from
 * the transcript and checked against it (`@rescript/analytics` qual/sessionAnalysis.ts).
 *
 * THE ORIGINAL IS ALWAYS ONE CLICK AWAY. Every statement shows the turns it rests on as chips (speaker · time);
 * pressing one opens that turn's own words beside the statement. Quotes are the transcript's words, with speaker
 * and time. What the AI wrote and could not be tied to the transcript is listed at the end, with the reason, and
 * is not part of the analysis.
 *
 * It is written automatically when a live session is finalized (the panel opens here and starts it); for any other
 * transcript, on request. It is kept with the transcript; when the transcript's words change it says it is out of
 * date and can be written again.
 */

type Quote = { turn: string; n: number; speaker: string; start: number | null; text: string };
type View = {
  transcriptId: string; title: string; turns: number; stale?: boolean; at?: string; origin?: "ai" | "fake"; calls?: number; parts?: number; already?: boolean;
  analysis: (Omit<SessionAnalysis, "participants" | "themes"> & { participants: (Omit<SessionAnalysis["participants"][number], "quotes"> & { quotes: Quote[] })[]; themes: (Omit<SessionAnalysis["themes"][number], "quotes"> & { quotes: Quote[] })[] }) | null;
  evidence?: Record<string, { speaker: string; start: number | null; text: string }>;
};
type Run = <T>(label: string, fn: () => Promise<T>, done?: (v: T) => void) => Promise<T | undefined>;

const mmss = (s: number | null | undefined) => (s == null ? "" : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`);
const SENTIMENT: Record<string, string> = { positive: "Mostly positive", negative: "Mostly negative", mixed: "Mixed", neutral: "Neutral" };
const KIND: Record<string, string> = { shared_view: "Shared view", difference: "Difference between people", pain_point: "Pain point", unmet_need: "Unmet need", behaviour: "Behaviour", positive: "Positive", negative: "Negative", other: "Theme" };
const AGREEMENT: Record<string, string> = { agree: "People agreed", mixed: "Views were mixed", disagree: "People disagreed", one_voice: "One person only" };

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: "no-store", ...init });
  const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) throw new QualApiError(String(d.error ?? `HTTP ${r.status}`), r.status, d.code as string | undefined);
  return d as T;
}

function Evidence({ refs, turns }: { refs: EvidenceRef[]; turns: View["evidence"] }) {
  const [open, setOpen] = React.useState<string | null>(null);
  const t = open ? turns?.[open] : null;
  return (
    <span className="sa-ev">
      {refs.map((e) => <button key={e.turn} type="button" className={`sa-chip${open === e.turn ? " on" : ""}`} aria-expanded={open === e.turn} onClick={() => setOpen(open === e.turn ? null : e.turn)} data-testid="sa-evidence" data-turn={e.turn} title="Show what was said">{e.speaker}{e.start != null ? ` · ${mmss(e.start)}` : ""}</button>)}
      {t && <span className="sa-turn" data-testid="sa-turn"><b>{t.speaker}</b>{t.start != null ? <span className="ql-muted"> {mmss(t.start)}</span> : null} — {t.text}</span>}
    </span>
  );
}
const Claims = ({ list, turns, testid }: { list: CheckedClaim[]; turns: View["evidence"]; testid: string }) => (
  <ul className="sa-list">{list.map((c, i) => <li key={i} data-testid={testid}><span>{c.text}</span> <Evidence refs={c.evidence} turns={turns} /></li>)}</ul>
);
const Quotes = ({ list }: { list: Quote[] }) => (list.length ? <div className="sa-quotes">{list.map((q, i) => <blockquote key={i} data-testid="sa-quote" data-turn={q.turn}>“{q.text}”<footer>{q.speaker}{q.start != null ? ` · ${mmss(q.start)}` : ""}</footer></blockquote>)}</div> : null);

/** the analysis as a plain document, for a report or an e-mail: every statement with who said it and when */
export function analysisMarkdown(v: View): string {
  const a = v.analysis; if (!a) return "";
  const ev = (e: EvidenceRef[]) => (e.length ? ` (${e.map((x) => `${x.speaker}${x.start != null ? ` ${mmss(x.start)}` : ""}`).join("; ")})` : "");
  const cl = (list: CheckedClaim[]) => list.map((c) => `- ${c.text}${ev(c.evidence)}`).join("\n");
  const q = (list: Quote[]) => list.map((x) => `> “${x.text}” — ${x.speaker}${x.start != null ? `, ${mmss(x.start)}` : ""}`).join("\n");
  const out: string[] = [`# ${v.title} — session analysis`, `Written by AI from the transcript${v.at ? ` on ${v.at.slice(0, 10)}` : ""}; every statement is tied to the turns shown in brackets. ${a.counts.participants} participants, ${a.counts.participantTurns} participant turns.`];
  if (a.summary.mainPoints.length) out.push("## Summary", cl(a.summary.mainPoints));
  if (a.summary.conflicts.length) out.push("### Where people differed", cl(a.summary.conflicts));
  if (a.summary.unexpected.length) out.push("### Unexpected", cl(a.summary.unexpected));
  if (a.findings.length) out.push("## Key findings", a.findings.map((c, i) => `${i + 1}. ${c.text}${ev(c.evidence)}`).join("\n"));
  if (a.themes.length) out.push("## Themes", ...a.themes.map((t) => [`### ${t.name}`, `${KIND[t.kind] ?? "Theme"} · ${AGREEMENT[t.agreement]} · ${t.speakers.join(", ")}`, cl(t.points), q(t.quotes)].filter(Boolean).join("\n")));
  out.push("## Participants", ...a.participants.map((p) => [`### ${p.speaker}`, `${p.turns} turns, ${p.shareOfTalk}% of what participants said`, p.opinions.length ? `Opinions\n${cl(p.opinions)}` : "", p.experiences.length ? `Experiences\n${cl(p.experiences)}` : "", p.concerns.length ? `Concerns\n${cl(p.concerns)}` : "", q(p.quotes)].filter(Boolean).join("\n")));
  if (a.conclusions.length) out.push("## Conclusions", cl(a.conclusions));
  if (a.recommendations.length) out.push("## Recommendations", a.recommendations.map((r) => `- ${r.text} (from finding${r.findings.length === 1 ? "" : "s"} ${r.findings.join(", ")})`).join("\n"));
  return out.join("\n\n");
}

export function SessionAnalysisTab({ ws, surveyId, sandbox, run, focus }: { ws: WorkspaceView; surveyId: string; sandbox: boolean; run: Run; /** a transcript to open, and whether to write its analysis at once (a session just finalized) */ focus: { transcriptId: string | null; auto: boolean } | null }) {
  const ready = React.useMemo(() => ws.transcripts.filter((t) => t.status === "ready" && t.segments.length > 0).sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? ""))), [ws.transcripts]);
  const [id, setId] = React.useState<string | null>(() => focus?.transcriptId ?? null);
  const current = ready.find((t) => t.id === id) ?? ready[0] ?? null;
  const [view, setView] = React.useState<View | null>(null);
  const [writing, setWriting] = React.useState(false);
  const base = `/api/surveys/${encodeURIComponent(surveyId)}/qual/session-analysis`;
  const sandboxKept = React.useRef(new Map<string, View>());
  const started = React.useRef(new Set<string>());

  const write = React.useCallback(async (regenerate: boolean) => {
    if (!current) return;
    setWriting(true);
    await run(regenerate ? "Writing the analysis again" : "Writing the analysis", async () => {
      const body = sandbox
        /* TEST SEAM (the sandbox, fake provider only): `window.__rescriptSessionAnalysisReply` is what the stand-in model "wrote" — the route ignores it against a real provider */
        ? { transcript: { title: current.title, segments: current.segments.map((s) => ({ id: s.id, speaker: s.speaker, start: s.start, end: s.end, text: s.text })), speakers: current.speakers }, objectives: [], ...((window as unknown as { __rescriptSessionAnalysisReply?: unknown }).__rescriptSessionAnalysisReply ? { fake: [(window as unknown as { __rescriptSessionAnalysisReply?: unknown }).__rescriptSessionAnalysisReply] } : {}) }
        : { transcriptId: current.id, ...(regenerate ? { regenerate: true } : {}) };
      const v = await call<View>(base, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      return sandbox ? { ...v, transcriptId: current.id } : v;
    }, (v) => { if (sandbox) sandboxKept.current.set(current.id, v); setView(v); });
    setWriting(false);
  }, [current, run, sandbox, base]);

  React.useEffect(() => {
    if (!current) { setView(null); return; }
    let alive = true;
    setView(null);
    (async () => {
      const kept = sandbox ? sandboxKept.current.get(current.id) ?? { transcriptId: current.id, title: current.title, turns: current.segments.length, analysis: null } : await call<View>(`${base}?transcript=${encodeURIComponent(current.id)}`).catch(() => null);
      if (!alive) return;
      setView(kept);
      /* a session that was just finalized: its analysis is written without being asked for, once */
      if (kept && !kept.analysis && focus?.auto && (focus.transcriptId === current.id || (focus.transcriptId === null && ready[0]?.id === current.id)) && !started.current.has(current.id) && ws.can.code) { started.current.add(current.id); void write(false); }
    })();
    return () => { alive = false; };
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ready.length) return <div className="empty" data-testid="sa-empty">No transcript yet. Finalize a live session, transcribe a recording or import a transcript — its analysis is written here.</div>;
  const a = view?.analysis ?? null;
  const download = () => { if (!view) return; const blob = new Blob([analysisMarkdown(view)], { type: "text/markdown" }); const url = URL.createObjectURL(blob); const el = document.createElement("a"); el.href = url; el.download = `${view.title.replace(/[^\w -]+/g, "").trim() || "session"}-analysis.md`; document.body.appendChild(el); el.click(); el.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000); };

  return (
    <div className="sa" data-testid="session-analysis" data-transcript={current?.id ?? ""} data-state={writing ? "writing" : a ? (view?.stale ? "stale" : "ready") : "none"}>
      <style>{CSS}</style>
      <div className="ql-row" style={{ alignItems: "flex-end" }}>
        <label className="f" style={{ minWidth: 280, flex: 1 }}><span>Session transcript</span>
          <select className="input" value={current?.id ?? ""} onChange={(e) => setId(e.target.value)} data-testid="sa-transcript">{ready.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select></label>
        {a && <button type="button" className="btn" onClick={download} data-testid="sa-download">Download (.md)</button>}
        {ws.can.code && <button type="button" className={`btn${a && !view?.stale ? "" : " primary"}`} disabled={writing} onClick={() => void write(!!a)} data-testid="sa-write">{writing ? "Writing…" : a ? "Write again" : "Write the analysis"}</button>}
      </div>
      {writing && <div className="alert" data-testid="sa-writing">Reading the transcript and writing the analysis. This takes up to a few minutes for a long session; you can stay on this page.</div>}
      {!writing && view && !a && <div className="empty" data-testid="sa-none">This session has no analysis yet.{ws.can.code ? " Press “Write the analysis”: the AI reads the whole transcript once and every statement it writes is checked against it." : " Someone with Analytics edit can write it."}</div>}
      {a && view && (
        <>
          <p className="ql-muted" data-testid="sa-meta">
            Written by {view.origin === "fake" ? "the stand-in model (not real analysis — no AI provider is in use here)" : "AI"} from the transcript{view.at ? ` on ${new Date(view.at).toLocaleString()}` : ""}. {a.counts.participants} participant{a.counts.participants === 1 ? "" : "s"}, {a.counts.participantTurns} participant turns{a.counts.durationSeconds ? `, ${Math.round(a.counts.durationSeconds / 60)} minutes` : ""}. Press a name and time beside any statement to read what was said. {a.heldBack.length ? `${a.heldBack.length} statement${a.heldBack.length === 1 ? " was" : "s were"} not kept because the transcript did not carry ${a.heldBack.length === 1 ? "it" : "them"} (listed at the end).` : "Every statement the AI wrote could be tied to the transcript."}
          </p>
          {view.stale && <div className="alert warning" data-testid="sa-stale">The transcript has been corrected since this was written. Write it again to bring it up to date.</div>}

          <section className="sa-sec" data-testid="sa-summary"><h3>Summary of the discussion</h3>
            {a.summary.mainPoints.length ? <Claims list={a.summary.mainPoints} turns={view.evidence} testid="sa-point" /> : <p className="ql-muted">Nothing could be summarised from this transcript.</p>}
            {a.summary.conflicts.length > 0 && <><h4>Where people differed</h4><Claims list={a.summary.conflicts} turns={view.evidence} testid="sa-conflict" /></>}
            {a.summary.unexpected.length > 0 && <><h4>Unexpected</h4><Claims list={a.summary.unexpected} turns={view.evidence} testid="sa-unexpected" /></>}
          </section>

          {a.findings.length > 0 && <section className="sa-sec" data-testid="sa-findings"><h3>Key findings</h3>
            <ol className="sa-list">{a.findings.map((c, i) => <li key={i} data-testid="sa-finding"><span>{c.text}</span> <span className="ql-muted">({c.speakers.join(", ")})</span> <Evidence refs={c.evidence} turns={view.evidence} /></li>)}</ol></section>}

          {a.themes.length > 0 && <section className="sa-sec" data-testid="sa-themes"><h3>Themes</h3>
            {a.themes.map((t, i) => (
              <div key={i} className="sa-card" data-testid="sa-theme" data-speakers={t.speakers.join(",")}>
                <div className="ql-row"><b>{t.name}</b><span className="chip">{KIND[t.kind] ?? "Theme"}</span><span className="chip">{AGREEMENT[t.agreement]}</span><span className="chip">{SENTIMENT[t.sentiment]}</span><span className="ql-muted">{t.speakers.length} of {a.counts.participants}: {t.speakers.join(", ")}</span></div>
                <Claims list={t.points} turns={view.evidence} testid="sa-theme-point" />
                <Quotes list={t.quotes} />
              </div>
            ))}
            <p className="ql-muted">Who is in a theme is counted from the turns it cites. “Sentiment” and the kind of theme are the AI's reading.</p></section>}

          <section className="sa-sec" data-testid="sa-participants"><h3>Participant by participant</h3>
            {a.participants.map((p) => (
              <div key={p.speaker} className="sa-card" data-testid="sa-participant" data-speaker={p.speaker}>
                <div className="ql-row"><b>{p.speaker}</b><span className="chip">{SENTIMENT[p.sentiment]}</span><span className="ql-muted">{p.turns} turn{p.turns === 1 ? "" : "s"} · {p.words} words · {p.shareOfTalk}% of what participants said</span></div>
                {!p.opinions.length && !p.experiences.length && !p.concerns.length && <p className="ql-muted">Nothing was written about this participant that the transcript carries{p.turns ? "" : " — they did not speak"}.</p>}
                {p.opinions.length > 0 && <><h4>Opinions and perceptions</h4><Claims list={p.opinions} turns={view.evidence} testid="sa-opinion" /></>}
                {p.experiences.length > 0 && <><h4>Experiences</h4><Claims list={p.experiences} turns={view.evidence} testid="sa-experience" /></>}
                {p.concerns.length > 0 && <><h4>Concerns</h4><Claims list={p.concerns} turns={view.evidence} testid="sa-concern" /></>}
                <Quotes list={p.quotes} />
              </div>
            ))}</section>

          {a.conclusions.length > 0 && <section className="sa-sec" data-testid="sa-conclusions"><h3>Conclusions</h3><Claims list={a.conclusions} turns={view.evidence} testid="sa-conclusion" /></section>}
          {a.recommendations.length > 0 && <section className="sa-sec" data-testid="sa-recommendations"><h3>Recommendations</h3>
            <ul className="sa-list">{a.recommendations.map((r, i) => <li key={i} data-testid="sa-recommendation"><span>{r.text}</span> <span className="ql-muted">(from finding{r.findings.length === 1 ? "" : "s"} {r.findings.join(", ")})</span> <Evidence refs={r.evidence} turns={view.evidence} /></li>)}</ul>
            <p className="ql-muted">Recommendations are the AI's suggestions from one session. Each rests on the findings named beside it.</p></section>}

          {a.heldBack.length > 0 && <details className="sa-sec" data-testid="sa-held"><summary>{a.heldBack.length} statement{a.heldBack.length === 1 ? "" : "s"} the AI wrote that {a.heldBack.length === 1 ? "is" : "are"} not part of the analysis</summary>
            <ul className="sa-list">{a.heldBack.map((h: HeldBack, i) => <li key={i} data-testid="sa-held-item"><span className="ql-muted">{h.section}:</span> {h.text} <i>— not kept: {h.reason}</i></li>)}</ul></details>}
        </>
      )}
    </div>
  );
}

const CSS = `
.sa-sec{margin:18px 0}
.sa-sec h3{font-size:17px;margin:0 0 8px}
.sa-sec h4{font-size:13.5px;margin:10px 0 4px;text-transform:uppercase;letter-spacing:.03em;opacity:.75}
.sa-list{margin:4px 0;padding-left:20px}
.sa-list li{margin:6px 0;line-height:1.5}
.sa-card{border:1px solid var(--border,#d0d5dd);border-radius:10px;padding:12px 14px;margin:10px 0}
.sa-ev{display:inline}
.sa-chip{border:1px solid var(--border,#c5cad3);background:transparent;color:inherit;border-radius:999px;padding:1px 8px;margin:0 3px 2px 0;font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
.sa-chip.on{background:#2f6fde;border-color:#2f6fde;color:#fff}
.sa-turn{display:block;margin:6px 0 2px;padding:8px 10px;border-left:3px solid #2f6fde;background:rgba(47,111,222,.07);border-radius:0 8px 8px 0;font-size:14px}
.sa-quotes{display:grid;gap:8px;margin:8px 0 0}
.sa-quotes blockquote{margin:0;padding:8px 12px;border-left:3px solid var(--border,#c5cad3);font-style:italic}
.sa-quotes footer{font-style:normal;font-size:12.5px;opacity:.75;margin-top:2px}
`;
