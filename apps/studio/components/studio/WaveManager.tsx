"use client";
import React from "react";
import { setTracked, setWaveOnly, startTracking, startWave, waveOnlyOf, waveOverview, type WaveResult } from "@rescript/engine";
import { applyContinuityFixes, continuityReport } from "@rescript/import/continuity";
import { useStudio } from "./store";

/**
 * THE WAVE MANAGER (P6): this questionnaire across the waves of a tracker. Start a wave, say which questions are
 * tracked, limit a question to some waves, and see whether each tracked question is still asked the way it was in
 * the last wave. Every action here is an ordinary, undoable edit to the survey; nothing is stored anywhere else.
 */
const CONTENT = /^(html|descriptive|text_block|info|content)/;
const TONE: Record<string, string> = { continuous: "success", review: "warning", break: "error" };
const WORD: Record<string, string> = { continuous: "Continues", review: "Look at", break: "Breaks" };
const nextId = (ids: string[]) => { let n = ids.length + 1; while (ids.some((x) => x.toLowerCase() === `w${n}`)) n++; return `W${n}`; };

export function WaveManager() {
  const s = useStudio();
  const plan = s.def.waves ?? null;
  const [id, setId] = React.useState(""), [label, setLabel] = React.useState(""), [period, setPeriod] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [limitQ, setLimitQ] = React.useState("");
  const [note, setNote] = React.useState<string | null>(null);
  const overview = React.useMemo(() => waveOverview(s.def), [s.def]);
  const questions = React.useMemo(() => s.def.questions.filter((q) => !CONTENT.test(q.type)), [s.def]);
  /* tracked questions against how they were asked last wave: the same check an imported tracker gets */
  const check = React.useMemo(() => {
    if (!plan?.baseline.length) return null;
    try { return continuityReport({ source: "questionnaire", variables: plan.baseline }, s.def); } catch { return null; }
  }, [plan, s.def]);

  const run = (what: string, r: WaveResult) => {
    if (!r.ok) { setError(r.problem); return false; }
    setError(null);
    s.labelNextEdit(what);
    s.replace(r.def);
    return true;
  };
  const begin = () => {
    const wid = (id.trim() || nextId(plan?.waves.map((w) => w.id) ?? [])).replace(/\s+/g, "_");
    const w = { id: wid, label: label.trim() || `Wave ${(plan?.waves.length ?? 0) + 1}`, period: period.trim() };
    const now = new Date().toISOString();
    if (plan && !confirm(`Start ${w.label}? How the ${plan.tracked.length} tracked question${plan.tracked.length === 1 ? " is" : "s are"} asked now is recorded as ${plan.waves.find((x) => x.id === plan.current)?.label ?? plan.current}'s, and every new response is marked ${w.id}. Do this when the wave now in field has closed.`)) return;
    if (run(plan ? `start ${w.label}` : "start tracking waves", plan ? startWave(s.def, w, now) : startTracking(s.def, w, now))) { setId(""); setLabel(""); setPeriod(""); setNote(plan ? `${w.label} is now the current wave. Save and publish the survey for it to take effect in the field.` : `${w.label} started. Every response now carries WAVE = ${w.id}.`); }
  };
  const toggleTracked = (qid: string, on: boolean) => { if (!plan) return; run(on ? "track a question" : "stop tracking a question", setTracked(s.def, on ? [...plan.tracked, qid] : plan.tracked.filter((x) => x !== qid))); };
  const trackAllClosed = () => { if (!plan) return; run("track the closed questions", setTracked(s.def, questions.filter((q) => (q.options?.length ?? 0) > 0 && !waveOnlyOf(q)).map((q) => q.id))); };
  const toggleOnly = (qid: string, wid: string, on: boolean) => {
    const q = s.def.questions.find((x) => x.id === qid); if (!q || !plan) return;
    const cur = waveOnlyOf(q) ?? [];
    const next = on ? [...cur, wid] : cur.filter((x) => x !== wid);
    run("limit a question to waves", setWaveOnly(s.def, qid, next.length ? next : null));
  };
  const fix = () => {
    if (!check?.fixes.length) return;
    const out = applyContinuityFixes(s.def, check.fixes);
    if (out.applied.length) { s.labelNextEdit("restore tracked names and codes"); s.replace(out.def); }
    setNote([out.applied.length ? `Put right: ${out.applied.join(" ")}` : "", out.refused.length ? `Not changed: ${out.refused.map((r) => r.reason).join("; ")}.` : ""].filter(Boolean).join(" "));
  };
  const limited = questions.filter((q) => waveOnlyOf(q));
  const changed = check ? check.items.filter((i) => i.verdict !== "continuous") : [];

  return (
    <section className="card" style={{ padding: 14, marginBottom: 14 }} data-testid="wave-manager">
      <h3 style={{ fontSize: 14, margin: "0 0 4px" }}>Waves of this questionnaire</h3>
      {!plan ? <p className="muted" style={{ fontSize: 12.5, margin: "0 0 8px" }}>For a study fielded more than once. Starting a wave marks every response with its wave, lets you say which questions must be asked the same way each time, and checks them at every later wave.</p>
        : <p style={{ margin: "0 0 8px" }} data-testid="wave-sentence">{overview?.sentence}</p>}
      {error && <div className="alert error" role="alert" data-testid="wave-error">{error}</div>}
      {note && <div className="alert info" data-testid="wave-note">{note}</div>}

      {plan && overview && (
        <>
          <table className="table" data-testid="wave-list" style={{ marginBottom: 10 }}>
            <thead><tr><th scope="col">Wave</th><th scope="col">Id (WAVE)</th><th scope="col">Period</th><th scope="col">Started</th><th scope="col">From version</th><th scope="col">Asks</th></tr></thead>
            <tbody>{overview.waves.map((w) => <tr key={w.id} data-testid="wave-row" data-current={w.isCurrent}><th scope="row">{w.label}{w.isCurrent && <span className="badge success" style={{ marginLeft: 6 }}>current</span>}</th><td><code>{w.id}</code></td><td>{w.period ?? ""}</td><td>{w.startedAt ? new Date(w.startedAt).toLocaleDateString() : ""}</td><td>{w.fromVersion ? `v${w.fromVersion}` : ""}</td><td>{w.asks} question{w.asks === 1 ? "" : "s"}{w.onlyHere ? `, ${w.onlyHere} only in this wave` : ""}</td></tr>)}</tbody>
          </table>

          <details open={!!changed.length} data-testid="wave-check">
            <summary><b>Tracked questions</b>: {plan.tracked.length} tracked{check ? `; against ${plan.waves.find((w) => w.id === plan.baselineWave)?.label ?? plan.baselineWave}: ${check.summary.continuous} continue, ${check.summary.review} to look at, ${check.summary.breaks + check.summary.missing} would break` : plan.tracked.length ? "; nothing to compare with until the next wave is started" : ""}</summary>
            {changed.length > 0 && (
              <>
                <table className="table" data-testid="wave-check-table">
                  <thead><tr><th scope="col">Variable</th><th scope="col">Trend</th><th scope="col">What changed since the last wave</th></tr></thead>
                  <tbody>{changed.slice(0, 200).map((i) => <tr key={i.previous} data-testid="wave-check-row" data-verdict={i.verdict}><th scope="row">{i.previous}</th><td><span className={`badge ${TONE[i.verdict]}`}>{WORD[i.verdict]}</span></td><td><ul style={{ margin: 0, paddingLeft: 16 }}>{i.differences.map((d, k) => <li key={k}>{d.sentence}</li>)}</ul></td></tr>)}</tbody>
                </table>
                {check!.fixes.length > 0 && !s.readOnly && <button type="button" className="btn small" onClick={fix} data-testid="wave-fix">Put the {check!.fixes.length} name and code change{check!.fixes.length === 1 ? "" : "s"} back</button>}
              </>
            )}
            <div style={{ maxHeight: 220, overflowY: "auto", marginTop: 8 }}>
              {questions.map((q) => {
                const only = waveOnlyOf(q);
                return <label key={q.id} style={{ display: "block", fontSize: 13 }}><input type="checkbox" checked={plan.tracked.includes(q.id)} disabled={s.readOnly || !!only} onChange={(e) => toggleTracked(q.id, e.target.checked)} data-testid={`wave-track-${q.code}`} /> <b>{q.code}</b> <span className="muted">{String(q.text ?? "").replace(/<[^>]+>/g, " ").slice(0, 90)}{only ? ` (only in ${only.join(", ")})` : ""}</span></label>;
              })}
            </div>
            {!s.readOnly && <button type="button" className="btn small ghost" style={{ marginTop: 6 }} onClick={trackAllClosed} data-testid="wave-track-closed">Track every question with a list of answers</button>}
          </details>

          <details data-testid="wave-only" style={{ marginTop: 8 }}>
            <summary><b>Asked only in some waves</b>: {limited.length} question{limited.length === 1 ? "" : "s"}</summary>
            <p className="muted" style={{ fontSize: 12.5 }}>For a module that runs in one wave or every other wave. It is written as display logic on WAVE beside the question's own logic, so the runtime and the export show exactly why it was or was not asked.</p>
            {[...limited, ...(limitQ && !limited.some((q) => q.id === limitQ) ? questions.filter((q) => q.id === limitQ) : [])].map((q) => {
              const only = waveOnlyOf(q) ?? [];
              return <div key={q.id} className="row" style={{ flexWrap: "wrap", gap: 10, fontSize: 13 }} data-testid="wave-only-row" data-code={q.code}><b>{q.code}</b>{plan.waves.map((w) => <label key={w.id}><input type="checkbox" checked={only.includes(w.id)} disabled={s.readOnly} onChange={(e) => toggleOnly(q.id, w.id, e.target.checked)} data-testid={`wave-only-${q.code}-${w.id}`} /> {w.label}</label>)}{!only.length && <span className="muted">every wave</span>}</div>;
            })}
            {!s.readOnly && <select className="select" value={limitQ} onChange={(e) => setLimitQ(e.target.value)} aria-label="Limit a question to some waves" data-testid="wave-only-pick" style={{ marginTop: 6 }}><option value="">limit a question…</option>{questions.filter((q) => !plan.tracked.includes(q.id) && !waveOnlyOf(q)).map((q) => <option key={q.id} value={q.id}>{q.code}</option>)}</select>}
          </details>
        </>
      )}

      {!s.readOnly && (
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 10 }}>
          <input className="input small" style={{ width: 90 }} placeholder={nextId(plan?.waves.map((w) => w.id) ?? [])} value={id} onChange={(e) => setId(e.target.value.slice(0, 20))} aria-label="Wave id" data-testid="wave-id" />
          <input className="input small" style={{ width: 170 }} placeholder={`Wave ${(plan?.waves.length ?? 0) + 1}`} value={label} onChange={(e) => setLabel(e.target.value.slice(0, 80))} aria-label="Wave label" data-testid="wave-label" />
          <input className="input small" style={{ width: 120 }} placeholder="period, e.g. 2027 Q1" value={period} onChange={(e) => setPeriod(e.target.value.slice(0, 40))} aria-label="Wave period" data-testid="wave-period" />
          <button type="button" className="btn small primary" onClick={begin} data-testid="wave-start">{plan ? "Start the next wave" : "Start tracking waves"}</button>
        </div>
      )}
    </section>
  );
}
