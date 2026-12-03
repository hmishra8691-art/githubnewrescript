"use client";
import React from "react";
import type { TextFrame } from "@rescript/schema";
import type { DatasetSpec, TextFrameReport } from "@rescript/analytics";
import type { AxApi } from "./api";
import { formatCodeLines, formatItemLines, parseCodeLines, parseItemLines } from "@/lib/textFrames";

/**
 * OPEN TEXT TO NUMBERS (Level 5 roadmap M9, Phase 3 — 2026-12-03).
 *
 * A text frame is a rule on the analysis plan that turns one open-ended question into variables: a code frame of
 * words, a list of names to find (unaided awareness), the number in an answer, or sentiment. The variables are
 * computed whenever data is loaded, so every table and model can use them and a new response is coded at once.
 * Each frame shows what it coded, and the answers it did not, which is how a frame is improved.
 */
const KINDS: [TextFrame["kind"], string, string][] = [
  ["codes", "Code frame", "Words and phrases per code"],
  ["list", "List of names", "Brands or names to find, with their spellings"],
  ["number", "A number", "The number in an answer typed as text"],
  ["sentiment", "Sentiment", "Negative, neutral or positive by word lists"],
];
type Draft = { id: string; variable: string; name: string; kind: TextFrame["kind"]; lines: string; fuzzy: boolean; min: string; max: string; range: "mid" | "low" | "high"; noneIsZero: boolean; isNew: boolean };
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "0%");

export function TextFramesPanel({ api, dataset, canEdit }: { api: AxApi; dataset: DatasetSpec; canEdit: boolean }) {
  const [data, setData] = React.useState<Awaited<ReturnType<AxApi["textFrames"]>> | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [msg, setMsg] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [preview, setPreview] = React.useState<TextFrameReport | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const load = React.useCallback(async () => { try { setData(await api.textFrames(dataset)); setError(null); } catch (e) { setError((e as Error).message); } }, [api, dataset]);
  React.useEffect(() => { void load(); }, [load]);

  const edit = (f: TextFrame) => { setPreview(null); setMsg(null); setDraft({ id: f.id, variable: f.variable, name: f.name ?? "", kind: f.kind, lines: f.kind === "codes" ? formatCodeLines(f) : f.kind === "list" ? formatItemLines(f) : "", fuzzy: f.fuzzy !== false, min: f.min != null ? String(f.min) : "", max: f.max != null ? String(f.max) : "", range: f.range ?? "mid", noneIsZero: f.noneIsZero !== false, isNew: false }); };
  const start = () => { setPreview(null); setMsg(null); setDraft({ id: `tf_${Date.now().toString(36)}`, variable: data?.textVariables[0]?.name ?? "", name: "", kind: "codes", lines: "", fuzzy: true, min: "", max: "", range: "mid", noneIsZero: true, isNew: true }); };
  /** the draft as a frame, or what stops it being one */
  const build = (d: Draft): { frame: TextFrame } | { problems: string[] } => {
    if (!d.variable) return { problems: ["Choose the open-ended question."] };
    const name = d.name.trim().toUpperCase().replace(/[^A-Z0-9_]+/g, "_");
    if (name && !/^[A-Z]/.test(name)) return { problems: ["The variable stem must start with a letter."] };
    const base = { id: d.id, variable: d.variable, ...(name ? { name } : {}), kind: d.kind };
    if (d.kind === "codes") { const r = parseCodeLines(d.lines); if (r.problems.length) return { problems: r.problems }; if (!r.codes.length) return { problems: ["Write at least one code: CODE | Label | words"] }; return { frame: { ...base, codes: r.codes, ...(r.nets.length ? { nets: r.nets } : {}) } as TextFrame }; }
    if (d.kind === "list") { const r = parseItemLines(d.lines); if (r.problems.length) return { problems: r.problems }; if (!r.items.length) return { problems: ["Write at least one name."] }; return { frame: { ...base, items: r.items, fuzzy: d.fuzzy } as TextFrame }; }
    if (d.kind === "number") { const min = d.min.trim() === "" ? undefined : Number(d.min), max = d.max.trim() === "" ? undefined : Number(d.max); if ((min != null && !Number.isFinite(min)) || (max != null && !Number.isFinite(max))) return { problems: ["The lowest and highest accepted values must be numbers."] }; return { frame: { ...base, ...(min != null ? { min } : {}), ...(max != null ? { max } : {}), range: d.range, noneIsZero: d.noneIsZero } as TextFrame }; }
    return { frame: base as TextFrame };
  };
  const doPreview = async () => {
    if (!draft) return; const b = build(draft);
    if ("problems" in b) { setError(b.problems.join(" ")); return; }
    setBusy("preview"); setError(null);
    try { setPreview((await api.previewTextFrame(b.frame, dataset)).report); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const save = async () => {
    if (!draft) return; const b = build(draft);
    if ("problems" in b) { setError(b.problems.join(" ")); return; }
    setBusy("save"); setError(null);
    try {
      const r = await api.editPlan({ actions: [{ op: "set_text_frame", frame: b.frame }], baseRevision: data?.revision ?? null });
      const bad = r.results.find((x) => !x.ok);
      if (bad) { setError(bad.error ?? "The frame could not be saved."); return; }
      setMsg(r.results[0]?.description ?? "Saved."); setDraft(null); setPreview(null); await load();
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const remove = async (f: TextFrame) => {
    if (!window.confirm(`Remove the text frame on ${f.variable}? Its variables (${f.name ?? f.variable}_…) disappear from every table, and analyses that use them will say so.`)) return;
    setBusy("remove"); setError(null);
    try { const r = await api.editPlan({ actions: [{ op: "remove_text_frame", id: f.id }], baseRevision: data?.revision ?? null }); setMsg(r.results[0]?.description ?? "Removed."); await load(); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };

  if (!data) return <div className="ax-panel" data-testid="ax-text-frames">{error ? <div className="ax-error">{error}</div> : <div className="muted">Loading…</div>}</div>;
  return (
    <div className="ax-panel" data-testid="ax-text-frames">
      <div className="row" style={{ alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0 }}>Open text to numbers</h3>
        <span className="muted" style={{ fontSize: 13 }}>Rules that turn an open-ended question into variables every table can use. Computed whenever data is loaded; a new response is coded at once.</span>
        <span className="grow" />
        {canEdit && <button className="btn primary" data-testid="ax-tf-new" disabled={!data.textVariables.length || !!draft} onClick={start}>New frame</button>}
      </div>
      {!data.textVariables.length && <div className="ax-warn" style={{ marginTop: 8 }} data-testid="ax-tf-none">This survey has no open-ended text question.</div>}
      {error && <div className="ax-error" style={{ marginTop: 8 }} role="alert" data-testid="ax-tf-error">{error}</div>}
      {msg && <div className="ax-ok" style={{ marginTop: 8 }} data-testid="ax-tf-msg">{msg}</div>}

      {draft && (
        <div className="card" style={{ padding: 12, marginTop: 10 }} data-testid="ax-tf-editor">
          <div className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label className="ax-field"><span>Open-ended question</span>
              <select className="select small" data-testid="ax-tf-variable" value={draft.variable} disabled={!draft.isNew} onChange={(e) => setDraft({ ...draft, variable: e.target.value })}>{data.textVariables.map((v) => <option key={v.name} value={v.name}>{v.questionCode ? `${v.questionCode} · ` : ""}{v.label}</option>)}</select></label>
            <label className="ax-field"><span>Turn it into</span>
              <select className="select small" data-testid="ax-tf-kind" value={draft.kind} disabled={!draft.isNew} onChange={(e) => { setDraft({ ...draft, kind: e.target.value as TextFrame["kind"], lines: "" }); setPreview(null); }}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label className="ax-field"><span>Variable stem (blank: {draft.variable || "the question's"})</span>
              <input className="input small" data-testid="ax-tf-name" style={{ width: 150 }} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
          </div>
          <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>{KINDS.find(([k]) => k === draft.kind)![2]}.</div>
          {draft.kind === "codes" && <>
            <label className="ax-field" style={{ marginTop: 8 }}><span>One code per line: CODE | Label | words, phrases, prefix* | NET | not: words; unless negated</span>
              <textarea className="ta" rows={7} data-testid="ax-tf-lines" style={{ fontFamily: "var(--font-mono, monospace)", fontSize: 12.5 }} placeholder={"PRICE | Price | price*, expensive, cost*, value for money | MONEY\nSERVICE | Service | staff, support, helpful\nQUALITY | Quality | quality, well made | | unless negated"} value={draft.lines} onChange={(e) => setDraft({ ...draft, lines: e.target.value })} /></label>
            <div className="muted" style={{ fontSize: 12.5 }}>A word matches a whole word (“art” is not in “smart”); price* matches any word starting with price; a phrase matches its words in order.</div>
          </>}
          {draft.kind === "list" && <>
            <label className="ax-field" style={{ marginTop: 8 }}><span>One name per line: CODE | Name | other spellings</span>
              <textarea className="ta" rows={7} data-testid="ax-tf-lines" style={{ fontFamily: "var(--font-mono, monospace)", fontSize: 12.5 }} placeholder={"COKE | Coca-Cola | coke, coca cola\nPEPSI | Pepsi\nFANTA | Fanta"} value={draft.lines} onChange={(e) => setDraft({ ...draft, lines: e.target.value })} /></label>
            <label className="ax-toggle"><input type="checkbox" data-testid="ax-tf-fuzzy" checked={draft.fuzzy} onChange={(e) => setDraft({ ...draft, fuzzy: e.target.checked })} /> Accept near-miss spellings (one letter off for a name of 5 to 8 letters, two for longer; never for shorter names)</label>
          </>}
          {draft.kind === "number" && (
            <div className="row" style={{ gap: 10, flexWrap: "wrap", marginTop: 8, alignItems: "flex-end" }}>
              <label className="ax-field"><span>Lowest accepted</span><input className="input small" data-testid="ax-tf-min" style={{ width: 90 }} value={draft.min} onChange={(e) => setDraft({ ...draft, min: e.target.value })} /></label>
              <label className="ax-field"><span>Highest accepted</span><input className="input small" data-testid="ax-tf-max" style={{ width: 90 }} value={draft.max} onChange={(e) => setDraft({ ...draft, max: e.target.value })} /></label>
              <label className="ax-field"><span>A range (“2 to 3”) becomes</span><select className="select small" data-testid="ax-tf-range" value={draft.range} onChange={(e) => setDraft({ ...draft, range: e.target.value as Draft["range"] })}><option value="mid">its midpoint</option><option value="low">its low end</option><option value="high">its high end</option></select></label>
              <label className="ax-toggle"><input type="checkbox" checked={draft.noneIsZero} onChange={(e) => setDraft({ ...draft, noneIsZero: e.target.checked })} /> “none”, “never” count as 0</label>
            </div>
          )}
          <div className="row" style={{ gap: 8, marginTop: 10 }}>
            <button className="btn" data-testid="ax-tf-preview" disabled={!!busy} onClick={() => void doPreview()}>{busy === "preview" ? "Reading the answers…" : "Preview on the data"}</button>
            <button className="btn primary" data-testid="ax-tf-save" disabled={!!busy} onClick={() => void save()}>{busy === "save" ? "Saving…" : "Save to the plan"}</button>
            <button className="btn ghost" disabled={!!busy} onClick={() => { setDraft(null); setPreview(null); setError(null); }}>Cancel</button>
          </div>
          {preview && <div style={{ marginTop: 10 }} data-testid="ax-tf-preview-report"><Report r={preview} /></div>}
        </div>
      )}

      {!data.frames.length && !draft && data.textVariables.length > 0 && <div className="card" style={{ padding: 12, marginTop: 10 }} data-testid="ax-tf-empty">No frames yet. This survey has {data.textVariables.length} open-ended question{data.textVariables.length === 1 ? "" : "s"}: {data.textVariables.slice(0, 6).map((v) => v.questionCode ?? v.name).join(", ")}.</div>}
      {data.frames.map((f, i) => (
        <div key={f.id} className="card" style={{ padding: 12, marginTop: 10 }} data-testid="ax-tf-frame" data-id={f.id} data-kind={f.kind}>
          <div className="row" style={{ gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
            <b>{f.variable}</b><span className="ax-chip">{KINDS.find(([k]) => k === f.kind)![1]}</span>
            <span className="grow" />
            {canEdit && <><button className="btn small" data-testid="ax-tf-edit" disabled={!!draft || !!busy} onClick={() => edit(f)}>Edit</button><button className="btn small" data-testid="ax-tf-remove" disabled={!!draft || !!busy} onClick={() => void remove(f)}>Remove</button></>}
          </div>
          {data.reports[i] && <Report r={data.reports[i]!} />}
        </div>
      ))}
    </div>
  );
}

function Report({ r }: { r: TextFrameReport }) {
  if (r.problems.length) return <div className="ax-warn" data-testid="ax-tf-problems">Not computed: {r.problems.join(" ")}</div>;
  const what = r.kind === "number" ? "read as a number" : r.kind === "sentiment" ? "not neutral" : r.kind === "list" ? "named something on the list" : "given a code";
  return (
    <div style={{ fontSize: 13 }} data-testid="ax-tf-report">
      <div data-testid="ax-tf-coverage"><b>{r.answered}</b> wrote something; <b>{r.coded}</b> ({pct(r.coded, r.answered)}) {what}; {r.uncoded} did not.{r.kind === "number" ? ` ${r.ranges ?? 0} were ranges, ${r.several ?? 0} held several numbers (the first was taken), ${r.outOfRange ?? 0} were outside the accepted range.` : ""}</div>
      <div className="muted" style={{ fontSize: 12.5 }} data-testid="ax-tf-variables">Variables: {r.variables.join(", ")}</div>
      {r.counts.length > 0 && <table className="ax-table" style={{ marginTop: 6 }}><tbody>{r.counts.map((c, i) => <tr key={`${c.name}${i}`} data-testid="ax-tf-count" data-name={c.name}><td>{c.label}</td><td className="muted">{c.name}</td><td style={{ textAlign: "right" }}>{c.n}</td><td style={{ textAlign: "right" }}>{pct(c.n, r.answered)}</td></tr>)}</tbody></table>}
      {(r.fuzzyMatches?.length ?? 0) > 0 && <details style={{ marginTop: 6 }} data-testid="ax-tf-fuzzy-matches"><summary>Spellings accepted as near-misses ({r.fuzzyMatches!.reduce((s, x) => s + x.n, 0)})</summary><ul style={{ margin: "4px 0 0 18px", padding: 0 }}>{r.fuzzyMatches!.map((m) => <li key={`${m.written}${m.item}`}>“{m.written}” as {m.item} ({m.n})</li>)}</ul></details>}
      {r.uncodedSample.length > 0 && <details style={{ marginTop: 6 }} data-testid="ax-tf-uncoded"><summary>Answers it did not {r.kind === "number" ? "read" : "code"} ({r.uncoded}; the {r.uncodedSample.length} most common)</summary>
        <ul style={{ margin: "4px 0 0 18px", padding: 0 }}>{r.uncodedSample.map((u, i) => <li key={i}>{u.text}{u.n > 1 ? <span className="muted"> ×{u.n}</span> : null}</li>)}</ul>
        {r.candidates.length > 0 && <div style={{ marginTop: 4 }} data-testid="ax-tf-candidates">Common words in them: {r.candidates.map((c) => `${c.word} (${c.n})`).join(", ")}</div>}
      </details>}
    </div>
  );
}
