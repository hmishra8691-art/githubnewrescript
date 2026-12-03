"use client";
import * as React from "react";
import { debugRun, whyNotShown, compareRuns, type Breakpoint, type DebugRun } from "@rescript/templates";
import { useStudio } from "./store";
import { answersFromText } from "@/lib/flow/debug";

/**
 * THE DEBUGGER (Level 5 roadmap P10, Phase 3 — 2026-12-03).
 *
 * One respondent, walked through the open draft by the real engine, one page at a time: what was shown and why,
 * what was answered and by whom, what changed, where they went next and why, what was passed over. It runs in
 * the browser against the draft as it is on screen, so an edit and a re-run is the whole loop; "Compare with the
 * run before" names the step where the edit changed the path. Nothing is stored and no response is created.
 */
const show = (v: unknown) => (v === undefined || v === null || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));
const FROM: Record<string, string> = { set: "your answer", default: "filled in by the tool", kept: "already set" };

export function DebuggerPanel() {
  const s = useStudio();
  const [text, setText] = React.useState("");
  const [seed, setSeed] = React.useState("1");
  const [embedded, setEmbedded] = React.useState("");
  const [watch, setWatch] = React.useState("");
  const [stopQ, setStopQ] = React.useState("");
  const [stopVar, setStopVar] = React.useState("");
  const [run, setRun] = React.useState<DebugRun | null>(null);
  const [before, setBefore] = React.useState<DebugRun | null>(null);
  const [at, setAt] = React.useState(0);
  const [unknown, setUnknown] = React.useState<string[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [whyId, setWhyId] = React.useState("");
  const [cases, setCases] = React.useState<{ test_case_id: string; name: string; input: { answers: Record<string, unknown>; seed?: number } }[]>([]);
  const [caseAnswers, setCaseAnswers] = React.useState<{ name: string; answers: Record<string, unknown> } | null>(null);

  React.useEffect(() => {
    if (!s.surveyDbId) return;
    let live = true;
    fetch(`/api/surveys/${s.surveyDbId}/tests`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((b) => { if (live && b?.cases) setCases(b.cases); }).catch(() => undefined);
    return () => { live = false; };
  }, [s.surveyDbId]);

  const go = (keepBreakpoints: boolean) => {
    setError(null);
    try {
      const typed = answersFromText(s.def, text);
      setUnknown(typed.unknown);
      const emb: Record<string, string> = {};
      for (const part of embedded.split(/[,;\n]+/)) { const m = /^\s*([\w.]+)\s*[=:]\s*(.*?)\s*$/.exec(part); if (m) emb[m[1]!] = m[2]!; }
      const breakpoints: Breakpoint[] = [];
      if (keepBreakpoints && stopQ) breakpoints.push({ kind: "question", id: stopQ });
      if (keepBreakpoints && stopVar.trim()) { const m = /^\s*([\w.]+)\s*(?:=\s*(.*?))?\s*$/.exec(stopVar); if (m) breakpoints.push({ kind: "variable", name: m[1]!, ...(m[2] !== undefined && m[2] !== "" ? { equals: m[2] } : {}) }); }
      const next = debugRun(s.def, { answers: { ...(caseAnswers?.answers ?? {}), ...typed.answers }, seed: Number(seed) || 1, embedded: emb, breakpoints, watch: watch.split(/[,\s]+/).filter(Boolean) });
      setBefore(run); setRun(next);
      setAt(next.paused ? next.steps.length - 1 : 0);
    } catch (e) { setError(`The walk could not run: ${(e as Error).message}`); }
  };

  const step = run?.steps[at];
  const cmp = run && before ? compareRuns(before, run) : null;
  const why = run && whyId ? whyNotShown(s.def, run, whyId) : null;

  return (
    <div data-testid="debugger" style={{ marginBottom: 22 }}>
      <h3 className="sec">Debugger</h3>
      <p className="muted" style={{ fontSize: 13 }}>
        Walk one respondent through this draft a page at a time and see the reason for everything: why each question was
        or was not shown, where each answer came from, what changed, and why they went where they went. Questions you
        give no answer for are filled in by the tool and marked. Nothing is saved and no response is created.
      </p>
      <div className="card" style={{ padding: 12, marginBottom: 10 }}>
        <label className="field-label" htmlFor="dbg-answers">Answers (question code or variable = value; | between several choices)</label>
        <textarea id="dbg-answers" className="input" data-testid="dbg-answers" rows={2} style={{ width: "100%" }} placeholder="Q1=34, Q2=Yes, Q7=1|3" value={text} onChange={(e) => setText(e.target.value)} />
        <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 8, alignItems: "flex-end" }}>
          {cases.length > 0 && (
            <label style={{ fontSize: 12.5 }}>Start from a test case<br />
              <select className="select" data-testid="dbg-case" style={{ width: 200 }} value={caseAnswers?.name ?? ""} onChange={(e) => { const c = cases.find((x) => x.name === e.target.value); setCaseAnswers(c ? { name: c.name, answers: c.input.answers } : null); if (c?.input.seed) setSeed(String(c.input.seed)); }}>
                <option value="">None</option>
                {cases.map((c) => <option key={c.test_case_id} value={c.name}>{c.name}</option>)}
              </select>
            </label>
          )}
          <label style={{ fontSize: 12.5 }}>Seed<br /><input className="input" data-testid="dbg-seed" style={{ width: 70 }} value={seed} onChange={(e) => setSeed(e.target.value)} /></label>
          <label style={{ fontSize: 12.5 }}>Embedded data<br /><input className="input" data-testid="dbg-embedded" style={{ width: 180 }} placeholder="source=panel" value={embedded} onChange={(e) => setEmbedded(e.target.value)} /></label>
          <label style={{ fontSize: 12.5 }}>Watch variables<br /><input className="input" data-testid="dbg-watch" style={{ width: 160 }} placeholder="AGE, ANNUAL" value={watch} onChange={(e) => setWatch(e.target.value)} /></label>
          <label style={{ fontSize: 12.5 }}>Stop when this question is shown<br />
            <select className="select" data-testid="dbg-stop-question" style={{ width: 200 }} value={stopQ} onChange={(e) => setStopQ(e.target.value)}>
              <option value="">No stop</option>
              {s.def.questions.map((q) => <option key={q.id} value={q.id}>{q.code}</option>)}
            </select>
          </label>
          <label style={{ fontSize: 12.5 }}>Stop when a variable changes or equals<br /><input className="input" data-testid="dbg-stop-variable" style={{ width: 170 }} placeholder="ANNUAL or ANNUAL=300" value={stopVar} onChange={(e) => setStopVar(e.target.value)} /></label>
        </div>
        <div className="row" style={{ gap: 8, marginTop: 10 }}>
          <button className="btn primary" data-testid="dbg-run" onClick={() => go(true)}>Run</button>
          <button className="btn" data-testid="dbg-run-through" onClick={() => go(false)} title="Ignore the stops and walk to the end">Run to the end</button>
        </div>
        {unknown.length > 0 && <div className="auth-note err" data-testid="dbg-unknown" style={{ marginTop: 8 }}>No question is called {unknown.join(", ")}; those answers were left out.</div>}
        {error && <div className="auth-note err" role="alert" data-testid="dbg-error" style={{ marginTop: 8 }}>{error}</div>}
      </div>

      {run && (
        <div className="card" style={{ padding: 12 }} data-testid="dbg-result">
          <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <span className={`badge ${run.paused ? "" : run.blocked ? "danger" : "success"}`} data-testid="dbg-status">{run.paused ? "Stopped" : run.blocked ? "Blocked" : run.ended.status ?? "Unfinished"}</span>
            <span data-testid="dbg-ended" style={{ fontSize: 13 }}>{run.ended.why}</span>
          </div>
          {run.unusedAnswers.length > 0 && <div className="muted" data-testid="dbg-unused" style={{ fontSize: 12.5, marginTop: 6 }}>Never asked, so your answer was not used: {run.unusedAnswers.join(", ")}.</div>}
          {run.scriptErrors.length > 0 && <div className="auth-note err" data-testid="dbg-script-errors" style={{ marginTop: 6 }}>{run.scriptErrors.join(" · ")}</div>}
          {cmp && <div className={`auth-note ${cmp.same ? "ok" : "err"}`} data-testid="dbg-compare" style={{ marginTop: 8 }}>Compared with the run before: {cmp.sentence}</div>}

          <div className="row" style={{ gap: 6, flexWrap: "wrap", margin: "10px 0" }} data-testid="dbg-steps">
            {run.steps.map((x) => (
              <button key={x.index} className={`chip ${x.index === at ? "on" : ""}`} data-testid="dbg-step-chip" aria-pressed={x.index === at} onClick={() => setAt(x.index)} title={x.title || x.pageId}>
                {x.index + 1}. {x.questions.filter((q) => q.shown).map((q) => q.code).join(", ") || x.pageId}{x.loop ? ` (${x.loop.label})` : ""}
              </button>
            ))}
          </div>
          <div className="row" style={{ gap: 8, marginBottom: 8 }}>
            <button className="btn small" data-testid="dbg-prev" disabled={at <= 0} onClick={() => setAt(at - 1)}>Step back</button>
            <button className="btn small" data-testid="dbg-next" disabled={at >= run.steps.length - 1} onClick={() => setAt(at + 1)}>Step forward</button>
            <span className="muted" style={{ fontSize: 12.5 }} data-testid="dbg-position">Step {run.steps.length ? at + 1 : 0} of {run.steps.length}</span>
          </div>

          {step && (
            <div data-testid="dbg-step" data-page={step.pageId}>
              <strong>{step.title || step.pageId}</strong>{step.loop && <span className="muted"> · {step.loop.label}</span>}
              {step.stoppedAt && <span className="chip warn" style={{ marginLeft: 8 }} data-testid="dbg-stopped-at">Stopped: {step.stoppedAt}</span>}
              <table className="table" style={{ marginTop: 6, fontSize: 12.5 }}>
                <thead><tr><th>Question</th><th>Shown</th><th>Why</th><th>Answer</th></tr></thead>
                <tbody>
                  {step.questions.map((q) => (
                    <tr key={q.id} data-testid="dbg-question" data-code={q.code} data-shown={q.shown ? "yes" : "no"}>
                      <td><strong>{q.code}</strong></td>
                      <td>{q.shown ? "Yes" : "No"}</td>
                      <td>
                        {q.reason}
                        {q.trace && <details><summary>The condition, value by value</summary><pre data-testid="dbg-trace" style={{ whiteSpace: "pre-wrap", margin: 0 }}>{q.trace}</pre></details>}
                      </td>
                      <td>{q.shown ? <>{show(q.answer)} {q.answerFrom && <span className="muted" data-testid="dbg-answer-from">({FROM[q.answerFrom]})</span>}</> : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {step.changes.length > 0 && (
                <div style={{ marginTop: 8, fontSize: 12.5 }} data-testid="dbg-changes">
                  <strong>{step.index === 0 ? "Values at this step" : "Changed since the step before"}</strong>
                  <div className="row" style={{ gap: 4, flexWrap: "wrap", marginTop: 4 }}>
                    {step.changes.slice(0, 60).map((c) => <span key={`${c.kind}:${c.name}`} className="chip" data-testid="dbg-change" data-name={c.name}>{c.name}: {step.index === 0 ? "" : `${show(c.from)} → `}{show(c.to)}</span>)}
                    {step.changes.length > 60 && <span className="muted">and {step.changes.length - 60} more</span>}
                  </div>
                </div>
              )}
              {Object.keys(step.watch).length > 0 && (
                <div style={{ marginTop: 8, fontSize: 12.5 }} data-testid="dbg-watch-values"><strong>Watching</strong> {Object.entries(step.watch).map(([k, v]) => <span key={k} className="chip" style={{ marginLeft: 4 }} data-watch={k}>{k} = {show(v)}</span>)}</div>
              )}
              <div style={{ marginTop: 8, fontSize: 12.5 }} data-testid="dbg-leaving">
                <strong>Then</strong> {step.stoppedAt ? "the walk stopped here." : step.leaving.why || "the walk stopped here."}
                {step.leaving.skips.map((k, i) => <div key={i} className="muted">On {k.questionCode}: {k.rule}</div>)}
              </div>
              {step.passedOver.length > 0 && (
                <div style={{ marginTop: 8, fontSize: 12.5 }} data-testid="dbg-passed-over">
                  <strong>Passed over</strong>
                  {step.passedOver.map((p) => (
                    <div key={p.pageId} data-testid="dbg-passed" data-page={p.pageId} style={{ marginTop: 3 }}>
                      {p.title}: {p.reason}
                      {p.trace && <details><summary>The condition, value by value</summary><pre style={{ whiteSpace: "pre-wrap", margin: 0 }}>{p.trace}</pre></details>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div style={{ marginTop: 12, fontSize: 12.5 }}>
            <label>Why was this question not asked?{" "}
              <select className="select" data-testid="dbg-why-pick" style={{ width: 200 }} value={whyId} onChange={(e) => setWhyId(e.target.value)}>
                <option value="">Choose a question</option>
                {s.def.questions.map((q) => <option key={q.id} value={q.id}>{q.code}{run.shown.includes(q.id) ? "" : " (not asked)"}</option>)}
              </select>
            </label>
            {why && (
              <div className="auth-note" data-testid="dbg-why" style={{ marginTop: 6 }}>
                {why.sentence}
                {why.step !== undefined && <button className="btn small" style={{ marginLeft: 8 }} data-testid="dbg-why-go" onClick={() => setAt(why.step!)}>Go to that step</button>}
                {why.trace && <pre style={{ whiteSpace: "pre-wrap", margin: "6px 0 0" }}>{why.trace}</pre>}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
