"use client";
import React from "react";
import { SurveyDefinition } from "@rescript/schema";
import { diffLines, diffSurveys, mergeSurveys, type DiffLine, type SurveyMerge } from "@rescript/engine";
import { useStudio } from "./store";

/**
 * COMPARE AND MERGE VERSIONS (P8). Two versions (or a version and the draft in the editor) compared in the
 * questionnaire's own terms, and the changes made between two versions brought into the draft: a three-way merge,
 * question by question and field by field. A conflict (the same thing changed two ways) is listed with both values
 * and the draft's is kept unless you choose otherwise. Nothing reaches the draft until Apply, and Apply is one
 * undoable edit.
 */
interface VersionRow { id: string; version: string }
const DRAFT = "__draft";
const MARK: Record<DiffLine["kind"], string> = { added: "+", removed: "−", changed: "~", moved: "↕", info: "·" };
const WORD: Record<DiffLine["kind"], string> = { added: "added", removed: "removed", changed: "changed", moved: "moved", info: "note" };

function Lines({ lines, testid }: { lines: DiffLine[]; testid: string }) {
  if (!lines.length) return <p className="muted" data-testid={`${testid}-none`}>No differences.</p>;
  return (
    <div style={{ maxHeight: 340, overflowY: "auto" }}>
      <table className="table" data-testid={testid}>
        <thead><tr><th scope="col"><span className="ax-sr-only">Kind</span></th><th scope="col">Where</th><th scope="col">What</th></tr></thead>
        <tbody>{lines.slice(0, 500).map((l, i) => <tr key={i} data-kind={l.kind} data-testid={`${testid}-line`}><td><span aria-hidden="true">{MARK[l.kind]}</span><span className="ax-sr-only">{WORD[l.kind]}</span></td><th scope="row">{l.where}</th><td>{l.text}</td></tr>)}</tbody>
      </table>
      {lines.length > 500 && <p className="muted">Showing the first 500 of {lines.length}.</p>}
    </div>
  );
}

export function VersionCompare({ versions }: { versions: VersionRow[] }) {
  const s = useStudio();
  const [a, setA] = React.useState(""), [b, setB] = React.useState("");
  const [lines, setLines] = React.useState<DiffLine[] | null>(null);
  const [from, setFrom] = React.useState(""), [to, setTo] = React.useState("");
  const [prefer, setPrefer] = React.useState<"mine" | "theirs">("mine");
  const [merge, setMerge] = React.useState<SurveyMerge | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const label = (id: string) => (id === DRAFT ? "the draft" : `v${versions.find((v) => v.id === id)?.version ?? "?"}`);

  const load = async (id: string): Promise<SurveyDefinition> => {
    if (id === DRAFT) return s.def;
    const r = await fetch(`/api/surveys/${s.surveyDbId}/versions/${id}`);
    const j = await r.json().catch(() => ({}));
    const p = SurveyDefinition.safeParse(j.version?.definition);
    if (!r.ok || !p.success) throw new Error(`${label(id)} could not be read${j.error ? `: ${j.error}` : ""}.`);
    return p.data;
  };
  const compare = async () => {
    if (!a || !b) return;
    setBusy(true); setError(null);
    try { const [da, db] = await Promise.all([load(a), load(b)]); setLines(diffLines(diffSurveys(da, db))); }
    catch (e) { setError((e as Error).message); setLines(null); } finally { setBusy(false); }
  };
  const preview = async (pref = prefer) => {
    if (!from || !to || from === to) return;
    setBusy(true); setError(null);
    try { const [base, theirs] = await Promise.all([load(from), load(to)]); setMerge(mergeSurveys(base, s.def, theirs, { prefer: pref })); }
    catch (e) { setError((e as Error).message); setMerge(null); } finally { setBusy(false); }
  };
  const apply = () => {
    if (!merge?.def || s.readOnly) return;
    s.labelNextEdit(`merge ${label(from)} → ${label(to)}`);
    s.replace(merge.def);
    s.toast(`Brought the changes from ${label(from)} to ${label(to)} into the draft. Undo takes them out.`);
    setMerge(null);
  };
  const incoming = merge?.broughtIn ? diffLines(merge.broughtIn) : [];
  const pickList = (withDraft: boolean) => <>{withDraft && <option value={DRAFT}>the draft (in the editor)</option>}{versions.map((v) => <option key={v.id} value={v.id}>v{v.version}</option>)}</>;

  return (
    <div data-testid="version-compare">
      <h3 className="sec">Compare versions</h3>
      <div className="row" style={{ flexWrap: "wrap" }}>
        <select className="select" value={a} onChange={(e) => { setA(e.target.value); setLines(null); }} aria-label="Compare from" data-testid="vc-a"><option value="">from…</option>{pickList(true)}</select>
        <select className="select" value={b} onChange={(e) => { setB(e.target.value); setLines(null); }} aria-label="Compare to" data-testid="vc-b"><option value="">to…</option>{pickList(true)}</select>
        <button className="btn" onClick={() => void compare()} disabled={!a || !b || busy} data-testid="vc-compare">Compare</button>
      </div>
      {lines && <><p className="muted" style={{ margin: "8px 0 4px" }} data-testid="vc-summary">{lines.length ? `${lines.length} difference${lines.length === 1 ? "" : "s"} from ${label(a)} to ${label(b)}.` : `${label(a)} and ${label(b)} are the same questionnaire.`}</p><Lines lines={lines} testid="vc-lines" /></>}

      <h3 className="sec">Bring changes into the draft</h3>
      <p className="muted" style={{ marginTop: 0 }}>The changes made between two versions, merged into what is in the editor: for example the fixes made to an earlier wave after this one was started. Your own edits stay. Where both changed the same thing, it is listed and yours is kept unless you say otherwise.</p>
      <div className="row" style={{ flexWrap: "wrap" }}>
        <select className="select" value={from} onChange={(e) => { setFrom(e.target.value); setMerge(null); }} aria-label="Changes since" data-testid="vm-from"><option value="">changes since…</option>{pickList(false)}</select>
        <select className="select" value={to} onChange={(e) => { setTo(e.target.value); setMerge(null); }} aria-label="Up to" data-testid="vm-to"><option value="">up to…</option>{pickList(false)}</select>
        <button className="btn" onClick={() => void preview()} disabled={!from || !to || from === to || busy} data-testid="vm-preview">Preview the merge</button>
      </div>
      {error && <div className="alert error" role="alert" style={{ marginTop: 8 }} data-testid="vc-error">{error}</div>}
      {merge && (
        <div className="card" style={{ padding: 12, marginTop: 8 }} data-testid="vm-result">
          {!merge.ok ? <div className="alert error" role="alert" data-testid="vm-problem">{merge.problem}</div> : (
            <>
              <p style={{ margin: "0 0 6px" }} data-testid="vm-summary">{incoming.length ? `${incoming.length} change${incoming.length === 1 ? "" : "s"} would come into the draft` : "Nothing would change in the draft"}{merge.conflicts.length ? `; ${merge.conflicts.length} conflict${merge.conflicts.length === 1 ? "" : "s"}.` : "; no conflicts."}</p>
              {merge.conflicts.length > 0 && (
                <div data-testid="vm-conflicts">
                  <table className="table">
                    <thead><tr><th scope="col">Where</th><th scope="col">What</th><th scope="col">The draft</th><th scope="col">{label(to)}</th><th scope="col">Kept</th></tr></thead>
                    <tbody>{merge.conflicts.map((c, i) => <tr key={i} data-testid="vm-conflict"><th scope="row">{c.where}</th><td>{c.what}</td><td>{c.mine}</td><td>{c.theirs}</td><td>{c.kept === "mine" ? "the draft's" : `${label(to)}'s`}</td></tr>)}</tbody>
                  </table>
                  <label className="muted" style={{ display: "block", margin: "6px 0" }}>In a conflict keep <select className="select" value={prefer} onChange={(e) => { const p = e.target.value as "mine" | "theirs"; setPrefer(p); void preview(p); }} data-testid="vm-prefer"><option value="mine">the draft's</option><option value="theirs">{label(to)}'s</option></select></label>
                </div>
              )}
              {merge.notes.map((n) => <p key={n} className="muted">{n}</p>)}
              <Lines lines={incoming} testid="vm-lines" />
              <div className="row" style={{ marginTop: 8 }}>
                <button className="btn primary" onClick={apply} disabled={s.readOnly || !incoming.length} data-testid="vm-apply" title={s.readOnly ? "Read-only" : "One undoable edit"}>Apply to the draft</button>
                <button className="btn" onClick={() => setMerge(null)}>Cancel</button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
