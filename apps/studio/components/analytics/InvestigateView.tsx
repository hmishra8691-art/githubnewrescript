"use client";
import React from "react";
import type { AgentRefusal, AnalysisDefinition, DatasetSpec, Investigation } from "@rescript/analytics";
import { investigationText } from "@rescript/analytics";
import type { AxApi } from "./api";

/**
 * THE ANALYSIS AGENT's trail (Level 5 roadmap M6, Phase 3 — 2026-12-03).
 *
 * One question, followed: the answer first, each point tied to the steps behind it; then every step with why it
 * was taken, what was done, the numbers and what was concluded; the cautions; what was not examined; why it
 * stopped. The analyses behind the steps can be saved to the rail as ordinary analyses. Everything shown was
 * computed by the server from the dataset; nothing here is written by a model.
 */
export function InvestigateView({ api, dataset, question, canEdit, onSaved }: { api: AxApi; dataset: DatasetSpec; question: string; canEdit: boolean; onSaved: () => Promise<void> | void }) {
  const [state, setState] = React.useState<{ busy: boolean; error?: string; result?: Investigation | AgentRefusal; asked?: string }>({ busy: false });
  const [open, setOpen] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const go = async (body: { question?: string; outcome?: string }) => {
    setState({ busy: true }); setSaved(null); setOpen(null);
    try { const r = await api.investigate({ ...body, dataset }); setState({ busy: false, result: r.investigation, asked: body.question ?? question }); }
    catch (e) { setState({ busy: false, error: (e as Error).message }); }
  };
  const save = async (defs: AnalysisDefinition[]) => {
    setSaving(true);
    let done = 0; const failed: string[] = [];
    for (const d of defs) { try { await api.create("analyses", { name: d.name, definition: d }); done++; } catch (e) { failed.push(`${d.name}: ${(e as Error).message}`); } }
    setSaving(false);
    setSaved(`${done} of ${defs.length} saved to the analyses.${failed.length ? ` Not saved: ${failed.join("; ")}` : ""}`);
    if (done) await onSaved();
  };
  const r = state.result;
  return (
    <div data-testid="ax-investigate" style={{ marginTop: 10 }}>
      <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" className="btn" data-testid="ax-investigate-go" disabled={state.busy || !question.trim()} onClick={() => void go({ question })} title="Follows one question step by step: who differs, which groups, whether it holds with other things held constant, what moves with it. Computes; saves nothing.">
          {state.busy ? "Investigating…" : "Investigate this question"}
        </button>
        <span className="muted" style={{ fontSize: 12.5 }}>Follows one question through the data, step by step, and shows every step. Nothing is saved unless you save it.</span>
      </div>
      {state.error && <div className="ax-error" style={{ marginTop: 8 }} data-testid="ax-investigate-error">{state.error}</div>}

      {r && !r.ok && (
        <div className="ax-warn" style={{ marginTop: 10 }} data-testid="ax-investigate-refusal">
          {r.reason}
          {r.candidates.length > 0 && <div className="row" style={{ gap: 6, flexWrap: "wrap", marginTop: 6 }}>
            {r.candidates.map((c) => <button key={c.name} type="button" className="ax-chip" data-testid="ax-investigate-candidate" data-name={c.name} onClick={() => void go({ outcome: c.name, question: state.asked })}>{c.label} ({c.name})</button>)}
          </div>}
        </div>
      )}

      {r && r.ok && (
        <div className="card" style={{ padding: 12, marginTop: 10 }} data-testid="ax-investigation" data-outcome={r.outcome.name}>
          <div style={{ fontWeight: 600 }} data-testid="ax-investigation-headline">{r.answer.headline}</div>
          <ul style={{ margin: "8px 0 0 18px", padding: 0 }}>
            {r.answer.points.map((p, i) => (
              <li key={i} style={{ fontSize: 13.5, marginBottom: 4 }} data-testid="ax-investigation-point">
                {p.text}{" "}
                {p.steps.map((id) => <button key={id} type="button" className="ax-chip" style={{ fontSize: 11.5, padding: "0 6px" }} data-testid="ax-investigation-cite" onClick={() => { setOpen(id); document.querySelector(`[data-step-id="${id}"]`)?.scrollIntoView({ block: "nearest" }); }}>step {id.slice(1)}</button>)}
              </li>
            ))}
          </ul>

          <div style={{ marginTop: 10, fontSize: 12.5 }} className="muted" data-testid="ax-investigation-stopped">
            {r.budget.used} of {r.budget.max} steps on {r.n} responses. Stopped because {r.stopped}.
          </div>

          <div style={{ marginTop: 10 }} data-testid="ax-investigation-steps">
            {r.steps.map((s) => (
              <details key={s.id} open={open === s.id} onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) setOpen(s.id); else if (open === s.id) setOpen(null); }} data-testid="ax-investigation-step" data-step-id={s.id} data-action={s.action} style={{ borderTop: "1px solid var(--c-border, #e5e7eb)", padding: "6px 0" }}>
                <summary style={{ cursor: "pointer", fontSize: 13.5 }}><b>{s.n}. {s.title}</b>{s.because && <span className="muted"> · after step {s.because.slice(1)}</span>}<div className="muted" style={{ fontSize: 12.5, marginLeft: 16 }}>{s.concluded}</div></summary>
                <div style={{ fontSize: 12.5, margin: "6px 0 0 16px" }}>
                  <div><b>Why:</b> {s.why}</div>
                  <div><b>Did:</b> {s.did}</div>
                  <table className="ax-table" style={{ marginTop: 4 }}><tbody>{s.numbers.map((n, i) => <tr key={i}><td>{n.label}</td><td data-testid="ax-investigation-number">{n.value}</td></tr>)}</tbody></table>
                  {s.cautions.map((c, i) => <div key={i} className="ax-warn" style={{ marginTop: 4 }} data-testid="ax-investigation-step-caution">{c}</div>)}
                  {s.definition && canEdit && <button type="button" className="btn small" style={{ marginTop: 6 }} disabled={saving} data-testid="ax-investigation-save-one" onClick={() => void save([s.definition!])}>Save this as an analysis</button>}
                </div>
              </details>
            ))}
          </div>

          {r.answer.cautions.length > 0 && <div style={{ marginTop: 10 }} data-testid="ax-investigation-cautions"><b style={{ fontSize: 13 }}>Read with care</b><ul style={{ margin: "4px 0 0 18px", padding: 0, fontSize: 12.5 }}>{r.answer.cautions.map((c, i) => <li key={i}>{c}</li>)}</ul></div>}
          {r.answer.notExamined.length > 0 && <div style={{ marginTop: 8 }} data-testid="ax-investigation-not-examined"><b style={{ fontSize: 13 }}>Not examined</b><ul style={{ margin: "4px 0 0 18px", padding: 0, fontSize: 12.5 }}>{r.answer.notExamined.map((c, i) => <li key={i}>{c}</li>)}</ul></div>}

          <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: "wrap" }}>
            {canEdit && r.analyses.length > 0 && <button type="button" className="btn primary" disabled={saving} data-testid="ax-investigation-save-all" onClick={() => void save(r.analyses)}>{saving ? "Saving…" : `Save the ${r.analyses.length} analyses behind this`}</button>}
            <button type="button" className="btn" data-testid="ax-investigation-copy" onClick={() => { void navigator.clipboard?.writeText(investigationText(r)).then(() => setSaved("The trail was copied as text."), () => setSaved("The trail could not be copied in this browser.")); }}>Copy the trail as text</button>
          </div>
          {saved && <div className="muted" style={{ marginTop: 6, fontSize: 12.5 }} data-testid="ax-investigation-saved">{saved}</div>}
        </div>
      )}
    </div>
  );
}
