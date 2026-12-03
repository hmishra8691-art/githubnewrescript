"use client";
import React from "react";
import type { SurveyDefinition } from "@rescript/schema";
import { useStudio } from "./store";

/**
 * TRACKER CONTINUITY (I7): this questionnaire beside an earlier wave (its data file or its questionnaire), variable
 * by variable. The comparison is the server's; a fix is made through the engine and arrives as one undoable edit.
 */
type Verdict = "continuous" | "review" | "break";
interface Diff { kind: string; verdict: Verdict; sentence: string; fixable: boolean }
interface Item { previous: string; current: string | null; matchedBy: string | null; label: string; verdict: Verdict; differences: Diff[] }
interface Report { items: Item[]; added: { name: string; label: string }[]; fixes: unknown[]; summary: { tracked: number; continuous: number; review: number; breaks: number; missing: number; fixable: number; sentence: string } }
interface Answer { read: string; report: Report; crosswalk: string[][]; applied?: { definition: SurveyDefinition; applied: string[]; refused: { reason: string; what: string }[]; needsReview: string[] } }

const WORD: Record<Verdict, string> = { continuous: "Continues", review: "Look at", break: "Breaks" };
const TONE: Record<Verdict, string> = { continuous: "success", review: "warning", break: "error" };
const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function ContinuityCheck() {
  const s = useStudio();
  const [file, setFile] = React.useState<File | null>(null);
  const [answer, setAnswer] = React.useState<Answer | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<Answer["applied"] | null>(null);
  const [show, setShow] = React.useState<"changed" | "all">("changed");

  const send = async (apply?: unknown[]) => {
    if (!file) return;
    setBusy(apply ? "Applying" : "Comparing"); setError(null);
    try {
      const fd = new FormData();
      fd.set("file", file); fd.set("surveyId", s.surveyDbId); fd.set("definition", JSON.stringify(s.def));
      if (apply) fd.set("apply", JSON.stringify(apply));
      const r = await fetch("/api/import/continuity", { method: "POST", body: fd });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setError(String(j.error ?? `The request failed (${r.status}).`)); return; }
      const a = j as Answer;
      if (a.applied) {
        if (a.applied.applied.length) { s.labelNextEdit("tracker continuity fixes"); s.replace(a.applied.definition); }
        setDone(a.applied);
      } else setDone(null);
      setAnswer(a);
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const download = () => {
    if (!answer) return;
    const url = URL.createObjectURL(new Blob([answer.crosswalk.map((r) => r.map(csvCell).join(",")).join("\n")], { type: "text/csv" }));
    const a = document.createElement("a"); a.href = url; a.download = "wave-crosswalk.csv"; a.click(); URL.revokeObjectURL(url);
  };
  const rows = answer ? answer.report.items.filter((i) => show === "all" || i.verdict !== "continuous") : [];

  return (
    <section className="card" style={{ padding: 14, marginBottom: 14 }} data-testid="continuity">
      <h3 style={{ fontSize: 14, margin: "0 0 4px" }}>Continuity with an earlier wave</h3>
      <p className="muted" style={{ fontSize: 12.5, margin: "0 0 8px" }}>Upload the earlier wave (its data file with a codebook, or its questionnaire from the platform it ran on) to see which trends continue with this questionnaire, which need a look and which would break. Nothing is stored.</p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <label className="btn small">Choose the earlier wave
          <input type="file" style={{ display: "none" }} data-testid="continuity-file" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setAnswer(null); setDone(null); setError(null); }} />
        </label>
        <span className="muted" style={{ fontSize: 12.5 }}>{file ? file.name : "no file chosen"}</span>
        <button type="button" className="btn small primary" disabled={!file || !!busy} onClick={() => void send()} data-testid="continuity-run">{busy === "Comparing" ? "Comparing…" : "Compare"}</button>
      </div>
      {error && <div className="alert error" role="alert" style={{ marginTop: 10 }} data-testid="continuity-error">{error}</div>}
      {answer && (
        <div style={{ marginTop: 12 }} data-testid="continuity-result">
          <p className="muted" style={{ fontSize: 12.5, margin: "0 0 6px" }} data-testid="continuity-read">Read {answer.read}.</p>
          <p style={{ margin: "0 0 8px" }} data-testid="continuity-summary">{answer.report.summary.sentence}</p>
          {done && (
            <div className={`alert ${done.refused.length ? "warning" : "info"}`} data-testid="continuity-applied">
              {done.applied.length > 0 && <><b>Changed in the questionnaire (undo restores it):</b><ul>{done.applied.map((a) => <li key={a}>{a}</li>)}</ul></>}
              {done.refused.length > 0 && <><b>Not changed:</b><ul>{done.refused.map((r, i) => <li key={i}>{r.what}: {r.reason}.</li>)}</ul></>}
              {done.needsReview.length > 0 && <ul>{done.needsReview.map((n) => <li key={n}>{n}</li>)}</ul>}
            </div>
          )}
          <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
            {answer.report.fixes.length > 0 && !s.readOnly && <button type="button" className="btn small primary" disabled={!!busy} onClick={() => void send(answer.report.fixes)} data-testid="continuity-fix">{busy === "Applying" ? "Applying…" : `Put right the ${answer.report.fixes.length} that can be (names and codes)`}</button>}
            <button type="button" className="btn small" onClick={download} data-testid="continuity-crosswalk">Download the crosswalk (CSV)</button>
            <label className="muted" style={{ fontSize: 12.5 }}><input type="checkbox" checked={show === "all"} onChange={(e) => setShow(e.target.checked ? "all" : "changed")} data-testid="continuity-all" /> show the ones that continue too</label>
          </div>
          {rows.length === 0 ? <p className="muted">{answer.report.items.length ? "Every earlier variable continues unchanged." : "Nothing to compare."}</p> : (
            <div style={{ overflowX: "auto" }}>
              <table className="table" data-testid="continuity-table">
                <thead><tr><th scope="col">Earlier wave</th><th scope="col">This survey</th><th scope="col">Trend</th><th scope="col">What changed</th></tr></thead>
                <tbody>
                  {rows.slice(0, 300).map((i) => (
                    <tr key={i.previous} data-testid="continuity-row" data-name={i.previous} data-verdict={i.verdict}>
                      <th scope="row">{i.previous}<div className="muted" style={{ fontWeight: 400, fontSize: 12 }}>{i.label.length > 70 ? `${i.label.slice(0, 67)}…` : i.label}</div></th>
                      <td>{i.current ?? <span className="muted">not in this survey</span>}{i.matchedBy === "label" && <div className="muted" style={{ fontSize: 12 }}>matched by label</div>}</td>
                      <td><span className={`badge ${TONE[i.verdict]}`}>{WORD[i.verdict]}</span></td>
                      <td>{i.differences.length === 0 ? <span className="muted">nothing</span> : <ul style={{ margin: 0, paddingLeft: 16 }}>{i.differences.map((d, k) => <li key={k}>{d.sentence}{d.fixable ? <span className="muted"> Can be put right here.</span> : null}</li>)}</ul>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length > 300 && <p className="muted">Showing the first 300 of {rows.length}. The crosswalk file has them all.</p>}
            </div>
          )}
          {answer.report.added.length > 0 && <p className="muted" style={{ fontSize: 12.5 }} data-testid="continuity-added">New in this survey, with no earlier wave to compare: {answer.report.added.slice(0, 25).map((a) => a.name).join(", ")}{answer.report.added.length > 25 ? ` and ${answer.report.added.length - 25} more` : ""}.</p>}
          <p className="muted" style={{ fontSize: 12 }}>“Breaks” means the numbers would not mean the same thing as they stand. Wording is compared word by word; whether a rewording moves the answers is a research judgement this does not make.</p>
        </div>
      )}
    </section>
  );
}
