"use client";
import * as React from "react";
import type { ComponentKit, KitAnswer, Question } from "@rescript/schema";
import { STARTER_KITS, checkKit, describeKitAnswer, installKit, kitColumns, kitFromQuestion, kitInstallState, parseKit, resolveKitProps, type KitProblem } from "@rescript/engine";

/**
 * THE CUSTOM QUESTION KIT in a Custom Component's properties (Level 5 roadmap P9, Phase 3 — 2026-12-03).
 *
 * Put a kit in this question (a starter, or a kit file), set its properties without touching its code, see what it
 * will store and which data columns that makes; see whether the code was edited since; and save any component —
 * hand-written or from a kit — as a kit file to use in another survey. The kit's check runs before anything is
 * put in the question, and the same check the Component JavaScript field runs is part of it.
 */
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/^[^a-z]+/, "").slice(0, 60);

export function ComponentKitSection({ q, patch, readOnly }: { q: Question; patch(p: Partial<Question>): void; readOnly?: boolean }) {
  const [loaded, setLoaded] = React.useState<ComponentKit[]>([]);
  const [pick, setPick] = React.useState<string>(q.kit?.id ?? "");
  const [values, setValues] = React.useState<Record<string, unknown>>(q.kit?.props ?? {});
  const [problems, setProblems] = React.useState<string[]>([]);
  const [notes, setNotes] = React.useState<string[]>([]);
  const [fileProblems, setFileProblems] = React.useState<string[]>([]);
  const [saveAs, setSaveAs] = React.useState<{ name: string; kind: KitAnswer["kind"] } | null>(null);
  React.useEffect(() => { setPick(q.kit?.id ?? ""); setValues(q.kit?.props ?? {}); setProblems([]); setNotes([]); setFileProblems([]); setSaveAs(null); }, [q.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const kits = React.useMemo(() => [...loaded, ...STARTER_KITS.filter((k) => !loaded.some((l) => l.id === k.id))], [loaded]);
  const kit = kits.find((k) => k.id === pick) ?? null;
  const check: { ok: boolean; problems: KitProblem[] } | null = React.useMemo(() => (kit ? checkKit(kit) : null), [kit]);
  const state = kitInstallState(q);
  const isLoaded = (k: ComponentKit) => loaded.some((l) => l.id === k.id);

  const readFile = async (f: File | undefined) => {
    setFileProblems([]);
    if (!f) return;
    if (f.size > 400_000) { setFileProblems(["That file is too large to be a kit (over 400 KB)."]); return; }
    const r = parseKit(await f.text());
    if (!r.ok) { setFileProblems(r.problems); return; }
    setLoaded((l) => [r.kit, ...l.filter((x) => x.id !== r.kit.id)]);
    setPick(r.kit.id);
    setValues(q.kit?.id === r.kit.id ? q.kit.props : {});
  };
  const put = () => {
    if (!kit) return;
    const r = installKit(q, kit, values);
    if (!r.ok) { setProblems(r.problems); setNotes([]); return; }
    setProblems([]);
    setNotes([`${kit.name} ${kit.version} is in ${q.code}.`, ...r.notes]);
    patch({ customHtml: r.question.customHtml, customJs: r.question.customJs, customCss: r.question.customCss, kit: r.question.kit });
  };
  const download = () => {
    if (!saveAs) return;
    const id = slug(saveAs.name);
    if (id.length < 2) { setProblems(["Give the kit a name with at least two letters."]); return; }
    /* a kit at hand is saved as it is (its properties stay properties); otherwise the question's code becomes a kit */
    const out = kit && q.kit?.id === kit.id && state === "as_installed" ? { ...kit, id, name: saveAs.name } : kitFromQuestion(q, { id, name: saveAs.name, ...(q.kit ? {} : { answer: { kind: saveAs.kind } as KitAnswer }) });
    const url = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = `${id}.kit.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    setNotes([`Saved as ${id}.kit.json. Load it in another survey's Custom component with “Load a kit file”.`]); setProblems([]); setSaveAs(null);
  };
  const preview = kit ? resolveKitProps(kit, values) : null;

  return (
    <div className="card" style={{ padding: 10, marginBottom: 10 }} data-testid="kit-section">
      <strong style={{ fontSize: 13 }}>Custom question kit</strong>
      <p className="muted" style={{ fontSize: 12.5, margin: "4px 0 8px" }}>
        A kit is a custom question written once: its code, the properties you set here without editing the code, and a
        declaration of what it stores, so the data file gets proper columns and the survey refuses anything else.
      </p>

      {q.kit && (
        <div data-testid="kit-current" data-kit={q.kit.id} data-state={state} style={{ fontSize: 12.5, marginBottom: 8 }}>
          <span className="chip on">{q.kit.name} {q.kit.version}</span>{" "}
          {state === "edited"
            ? <span className="chip warn" data-testid="kit-edited">The code was edited after the kit was put in</span>
            : <span className="chip">Code as the kit installed it</span>}
          <div style={{ marginTop: 4 }} data-testid="kit-stores">Stores: {describeKitAnswer(q.kit.answer)}</div>
          <div className="muted" data-testid="kit-columns">Data columns: {kitColumns(q.kit.answer).map((c) => `${q.variableName}${c.suffix}`).join(", ")}</div>
          {!readOnly && <button type="button" className="btn small ghost" style={{ marginTop: 4 }} data-testid="kit-detach"
            title="Keep the code, drop the link to the kit: the question then stores whatever its code sets, in one text column"
            onClick={() => { patch({ kit: undefined }); setNotes([`${q.code} keeps its code and no longer follows the kit. It stores whatever the code sets, in one text column.`]); }}>Detach from the kit</button>}
        </div>
      )}

      {!readOnly && (
        <>
          <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label style={{ fontSize: 12.5 }}>Kit<br />
              <select className="select" data-testid="kit-pick" style={{ width: 230 }} value={pick} onChange={(e) => { setPick(e.target.value); setValues(q.kit?.id === e.target.value ? q.kit.props : {}); setProblems([]); setNotes([]); }}>
                <option value="">Choose a kit</option>
                {kits.map((k) => <option key={k.id} value={k.id}>{k.name} {k.version}{isLoaded(k) ? " (from your file)" : " (starter)"}</option>)}
                {q.kit && !kits.some((k) => k.id === q.kit!.id) && <option value={q.kit.id} disabled>{q.kit.name} (load its file to change it)</option>}
              </select>
            </label>
            <label className="btn small" style={{ cursor: "pointer" }}>Load a kit file
              <input type="file" accept=".json,application/json" data-testid="kit-file" style={{ display: "none" }} onChange={(e) => { void readFile(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            {(q.customJs || q.customHtml) && <button type="button" className="btn small" data-testid="kit-save-as" onClick={() => setSaveAs({ name: q.kit?.name ?? `${q.code} component`, kind: "text" })}>Save as a kit file</button>}
          </div>
          {fileProblems.length > 0 && <div role="alert" className="auth-note err" data-testid="kit-file-problems" style={{ marginTop: 6 }}>{fileProblems.map((p) => <div key={p}>{p}</div>)}</div>}

          {saveAs && (
            <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end", marginTop: 8 }} data-testid="kit-save-form">
              <label style={{ fontSize: 12.5 }}>Kit name<br /><input className="input" data-testid="kit-save-name" style={{ width: 200 }} value={saveAs.name} onChange={(e) => setSaveAs({ ...saveAs, name: e.target.value })} /></label>
              {!q.kit && <label style={{ fontSize: 12.5 }}>What it stores<br />
                <select className="select" data-testid="kit-save-kind" value={saveAs.kind} onChange={(e) => setSaveAs({ ...saveAs, kind: e.target.value as KitAnswer["kind"] })}>
                  <option value="text">Text</option><option value="number">A number</option>
                </select></label>}
              <button type="button" className="btn small primary" data-testid="kit-save-go" onClick={download}>Save the file</button>
              <button type="button" className="btn small ghost" onClick={() => setSaveAs(null)}>Cancel</button>
            </div>
          )}

          {kit && check && (
            <div style={{ marginTop: 8 }} data-testid="kit-chosen">
              {kit.description && <div className="muted" style={{ fontSize: 12.5 }}>{kit.description}</div>}
              {check.problems.length > 0 && (
                <div className={`auth-note ${check.ok ? "" : "err"}`} data-testid="kit-check" style={{ marginTop: 6, fontSize: 12.5 }}>
                  {check.ok ? "The kit can be used. Its check notes:" : "This kit cannot be used until these are fixed in its file:"}
                  <ul style={{ margin: "4px 0 0 18px" }}>{check.problems.map((p) => <li key={p.message} data-level={p.level}>{p.message}</li>)}</ul>
                </div>
              )}
              {check.ok && (
                <>
                  {kit.props.length > 0 && <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                    {kit.props.map((p) => {
                      const v = values[p.key] ?? p.default ?? (p.type === "boolean" ? false : "");
                      const set = (x: unknown) => setValues({ ...values, [p.key]: x });
                      return (
                        <label key={p.key} style={{ fontSize: 12.5 }} title={p.help}>{p.label}{p.required ? " *" : ""}<br />
                          {p.type === "boolean" ? <input type="checkbox" data-testid={`kit-prop-${p.key}`} checked={v === true} onChange={(e) => set(e.target.checked)} />
                            : p.type === "choice" ? <select className="select" data-testid={`kit-prop-${p.key}`} value={String(v)} onChange={(e) => set(e.target.value)}>{(p.choices ?? []).map((c) => <option key={c} value={c}>{c}</option>)}</select>
                            : <input className="input" data-testid={`kit-prop-${p.key}`} style={{ width: p.type === "number" ? 90 : 170 }} inputMode={p.type === "number" ? "decimal" : undefined} value={String(v)} onChange={(e) => set(e.target.value)} />}
                        </label>
                      );
                    })}
                  </div>}
                  {preview && preview.problems.length === 0 && <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }} data-testid="kit-will-store">Will store: {describeKitAnswer(installPreview(q, kit, values) ?? kit.answer)}</div>}
                  <button type="button" className="btn small primary" style={{ marginTop: 8 }} data-testid="kit-put" onClick={put}>
                    {q.kit?.id === kit.id ? (q.kit.version === kit.version ? "Apply these properties" : `Update to version ${kit.version}`) : "Put this kit in the question"}
                  </button>
                </>
              )}
            </div>
          )}
          {problems.length > 0 && <div role="alert" className="auth-note err" data-testid="kit-problems" style={{ marginTop: 6 }}>{problems.map((p) => <div key={p}>{p}</div>)}</div>}
          {notes.length > 0 && <div className="auth-note ok" data-testid="kit-notes" style={{ marginTop: 6 }}>{notes.map((n) => <div key={n}>{n}</div>)}</div>}
        </>
      )}
    </div>
  );
}

/** the answer the question would carry with these values (limits bound to a property resolved), or null when a value is wrong */
function installPreview(q: Question, kit: ComponentKit, values: Record<string, unknown>): KitAnswer | null {
  const r = installKit(q, kit, values);
  return r.ok ? r.question.kit!.answer : null;
}
