"use client";
import React from "react";
import { AccountHeader } from "@/components/AccountHeader";
import { api, useSession } from "@/lib/useSession";
import { codeFromTitle } from "@/lib/import/chat";

/**
 * /migrate — PORTFOLIO MIGRATION (I8). A folder of surveys from another platform, looked at before any of them is
 * imported: what each is, how it would come across, which files are the same questionnaire, how much checking it
 * adds up to, and an order. Projects are then made through the ordinary import, one file at a time.
 */
type Tier = "ready" | "review" | "rebuild" | "unreadable";
interface Entry { fileName: string; sizeBytes: number; fingerprint: string; label: string; platform: string; title: string | null; tier: Tier; why: string; questions: number; logicRules: number; customLogic: number; minutes: number; [k: string]: unknown }
interface Plan {
  files: number; byTier: Record<Tier, number>; duplicates: { keep: string; same: string[] }[];
  families: { id: string; name: string; files: string[]; overlap: number; note: string }[];
  recurring: { text: string; surveys: number }[]; questions: number; hours: number;
  steps: { order: number; fileName: string; tier: Tier; family: string | null; action: string }[]; sentence: string;
}
interface Rates { perQuestion: Record<string, number>; perCustomLogic: number; perSurvey: number }
type Made = { state: "working" | "done" | "failed"; id?: string; note?: string };

const TIER: Record<Tier, [string, string]> = { ready: ["Ready", "success"], review: ["Review", "warning"], rebuild: ["Rebuild", "error"], unreadable: ["Unreadable", "neutral"] };
const BATCH = 4;

export default function MigratePage() {
  const { state, signOut } = useSession();
  const user = state.kind === "signed_in" ? state.user : null;
  const [files, setFiles] = React.useState<File[]>([]);
  const [entries, setEntries] = React.useState<Entry[]>([]);
  const [plan, setPlan] = React.useState<Plan | null>(null);
  const [rates, setRates] = React.useState<Rates | null>(null);
  const [progress, setProgress] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [projects, setProjects] = React.useState<{ id: string; title: string }[]>([]);
  const [billTo, setBillTo] = React.useState("");
  const [chosen, setChosen] = React.useState<Set<string>>(new Set());
  const [made, setMade] = React.useState<Record<string, Made>>({});
  const [creating, setCreating] = React.useState(false);

  React.useEffect(() => {
    if (!user) return;
    void api<{ surveys: { id: string; title: string }[] }>("/api/surveys").then((r) => { if (r.ok) setProjects((r.data.surveys ?? []).map((p) => ({ id: p.id, title: p.title }))); });
  }, [user]);

  const assess = async () => {
    setError(null); setPlan(null); setEntries([]); setMade({});
    const all: Entry[] = [];
    try {
      for (let i = 0; i < files.length; i += BATCH) {
        setProgress(`Reading ${Math.min(i + BATCH, files.length)} of ${files.length}`);
        const fd = new FormData();
        for (const f of files.slice(i, i + BATCH)) fd.append("file", f, f.name);
        const r = await fetch("/api/import/portfolio", { method: "POST", body: fd });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { setError(String(j.error ?? `The files could not be read (${r.status}).`)); return; }
        all.push(...(j.entries as Entry[]));
        setEntries([...all]);
      }
      setProgress("Planning");
      const r = await fetch("/api/import/portfolio", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ entries: all }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setError(String(j.error ?? "The plan could not be made.")); return; }
      const p = j.plan as Plan;
      setPlan(p); setRates(j.rates as Rates);
      /* chosen to start with: everything ready, except later members of a family (those wait for a continuity check) */
      const led = new Set<string>();
      setChosen(new Set(p.steps.filter((s) => { const first = !s.family || !led.has(s.family); if (s.family) led.add(s.family); return s.tier === "ready" && first; }).map((s) => s.fileName)));
    } catch (e) { setError((e as Error).message); } finally { setProgress(null); }
  };

  const byName = new Map(entries.map((e) => [e.fileName, e]));
  const importable = (plan?.steps ?? []).filter((s) => s.tier === "ready" || s.tier === "review");
  const toMake = importable.filter((s) => chosen.has(s.fileName) && made[s.fileName]?.state !== "done");

  const create = async () => {
    if (!billTo || !toMake.length) return;
    if (!confirm(`Import ${toMake.length} file${toMake.length === 1 ? "" : "s"} as new draft project${toMake.length === 1 ? "" : "s"}? Each is charged to the project you chose exactly as a single import is.`)) return;
    setCreating(true);
    for (const step of toMake) {
      const file = files.find((f) => f.name === step.fileName);
      const mark = (m: Made) => setMade((prev) => ({ ...prev, [step.fileName]: m }));
      if (!file) { mark({ state: "failed", note: "The file is no longer attached." }); continue; }
      mark({ state: "working" });
      try {
        const fd = new FormData();
        fd.append("file", file, file.name); fd.append("surveyId", billTo); fd.append("phase", "run"); fd.append("scope", "full"); fd.append("into", "new");
        const a = await fetch("/api/import/analyze", { method: "POST", body: fd });
        const d = await a.json().catch(() => null) as { definition?: { meta?: { title?: string }; imports?: { fingerprint?: string }[] }; report?: { created?: { questions?: number }; review?: unknown[] }; detection?: { label?: string; format?: string; platform?: string }; session?: { id?: string }; error?: string } | null;
        if (!a.ok || !d?.definition) { mark({ state: "failed", note: d?.error ?? `The import did not finish (${a.status}).` }); continue; }
        const title = d.definition.meta?.title || step.fileName.replace(/\.[^.]+$/, "");
        const c = await fetch("/api/surveys", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title, code: codeFromTitle(title), definition: d.definition, strict: true, import: { fileName: step.fileName, label: d.detection?.label, format: d.detection?.format, platform: d.detection?.platform, scope: "full", fingerprint: d.definition.imports?.at(-1)?.fingerprint, questions: d.report?.created?.questions, review: d.report?.review?.length } }) });
        const made1 = await c.json().catch(() => null) as { id?: string; error?: string } | null;
        if (!c.ok || !made1?.id) { mark({ state: "failed", note: made1?.error ?? `The project could not be created (${c.status}).` }); continue; }
        if (d.session?.id) void fetch(`/api/import/sessions/${encodeURIComponent(d.session.id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "applied", surveyId: made1.id }) }).catch(() => {});
        mark({ state: "done", id: made1.id });
      } catch (e) { mark({ state: "failed", note: (e as Error).message }); }
    }
    setCreating(false);
  };

  if (!user) return null;
  return (
    <div className="acct-shell" data-testid="migrate-portfolio">
      <AccountHeader active="profile" user={user} onSignOut={signOut} />
      <h1 style={{ marginBottom: 4 }}>Migrate a portfolio</h1>
      <p className="muted" style={{ maxWidth: 780 }}>Choose the surveys you are moving from another platform (QSF, Decipher XML, Word, Excel and the other formats the importer reads). Each is read with the importer itself. Nothing is created, stored or charged until you choose which to import.</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", margin: "10px 0" }}>
        <label className="btn">Choose files
          <input type="file" multiple style={{ display: "none" }} data-testid="pf-files" onChange={(e) => { setFiles([...(e.target.files ?? [])].slice(0, 80)); setPlan(null); setEntries([]); setError(null); }} />
        </label>
        <span className="muted">{files.length ? `${files.length} file${files.length === 1 ? "" : "s"} chosen` : "none chosen (up to 80)"}</span>
        <button type="button" className="btn primary" disabled={!files.length || !!progress} onClick={() => void assess()} data-testid="pf-assess">{progress ? `${progress}…` : "Assess"}</button>
      </div>
      {error && <p className="sd-warn" role="alert" data-testid="pf-error">{error}</p>}
      {plan && (
        <div data-testid="pf-plan" aria-live="polite">
          <p data-testid="pf-sentence" style={{ maxWidth: 900 }}>{plan.sentence}</p>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
            {(Object.keys(TIER) as Tier[]).map((t) => <span key={t} className={`badge ${TIER[t][1]}`} data-testid={`pf-tier-${t}`}>{TIER[t][0]}: {plan.byTier[t]}</span>)}
          </div>
          {plan.duplicates.length > 0 && <p className="muted" data-testid="pf-duplicates">Same file more than once: {plan.duplicates.map((d) => `${d.same.join(", ")} (a copy of ${d.keep})`).join("; ")}. The copies are left out.</p>}
          {plan.families.map((f) => <p key={f.id} data-testid="pf-family"><b>{f.name}</b>: {f.files.join(", ")} ({f.overlap}% of questions in common). <span className="muted">{f.note}</span></p>)}
          <div style={{ overflowX: "auto" }}>
            <table className="table" data-testid="pf-table">
              <thead><tr><th scope="col"><span className="ax-sr-only">Import</span></th><th scope="col">#</th><th scope="col">File</th><th scope="col">From</th><th scope="col">Questions</th><th scope="col">Checking</th><th scope="col">How it comes across</th><th scope="col">What to do</th><th scope="col">Project</th></tr></thead>
              <tbody>
                {plan.steps.map((s) => {
                  const e = byName.get(s.fileName); const m = made[s.fileName]; const can = s.tier === "ready" || s.tier === "review";
                  return (
                    <tr key={s.fileName} data-testid="pf-row" data-name={s.fileName} data-tier={s.tier}>
                      <td>{can && <input type="checkbox" aria-label={`Import ${s.fileName}`} checked={chosen.has(s.fileName)} disabled={creating || m?.state === "done"} onChange={(ev) => setChosen((prev) => { const n = new Set(prev); if (ev.target.checked) n.add(s.fileName); else n.delete(s.fileName); return n; })} data-testid="pf-choose" />}</td>
                      <td>{s.order}</td>
                      <th scope="row">{s.fileName}{e?.title && <div className="muted" style={{ fontWeight: 400 }}>{e.title}</div>}</th>
                      <td>{e?.label}</td>
                      <td>{e?.questions || ""}{e && e.customLogic > 0 ? <div className="muted">{e.customLogic} custom</div> : null}</td>
                      <td>{e && e.minutes > 0 ? (e.minutes >= 90 ? `${Math.round(e.minutes / 6) / 10} h` : `${e.minutes} min`) : ""}</td>
                      <td><span className={`badge ${TIER[s.tier][1]}`}>{TIER[s.tier][0]}</span></td>
                      <td>{s.action}</td>
                      <td data-testid="pf-made">{m?.state === "working" ? "Importing…" : m?.state === "done" ? <a href={`/studio/${m.id}`}>Open the draft</a> : m?.state === "failed" ? <span className="sd-warn">{m.note}</span> : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {importable.length > 0 && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", margin: "12px 0" }} data-testid="pf-create">
              <label>Charge the imports to <select className="select" value={billTo} onChange={(e) => setBillTo(e.target.value)} data-testid="pf-billto"><option value="">choose a project…</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
              <button type="button" className="btn primary" disabled={!billTo || !toMake.length || creating} onClick={() => void create()} data-testid="pf-create-go">{creating ? "Importing…" : `Import ${toMake.length} as draft project${toMake.length === 1 ? "" : "s"}`}</button>
              <span className="muted">An import is charged to a project, as when you import one file from inside it. Each file becomes its own draft project in your workspace.</span>
            </div>
          )}
          {plan.recurring.length > 0 && (
            <details data-testid="pf-recurring"><summary>{plan.recurring.length} question{plan.recurring.length === 1 ? "" : "s"} asked in three or more unrelated surveys</summary>
              <ul>{plan.recurring.map((r) => <li key={r.text}>{r.text} <span className="muted">({r.surveys} surveys)</span></li>)}</ul>
              <p className="muted">These could be one shared question. Nothing is merged for you.</p>
            </details>
          )}
          {rates && <p className="muted" style={{ fontSize: 12.5, maxWidth: 900 }} data-testid="pf-rates">The checking time is a planning estimate, not a measurement: {rates.perQuestion.confirmed} min for a question that came across, {rates.perQuestion.review} min for one to review, {rates.perQuestion.ambiguous} min for an ambiguous one, {rates.perQuestion.unsupported} min for one with no equivalent, {rates.perCustomLogic} min per piece of custom logic, and {rates.perSurvey} min per survey for a test run.</p>}
        </div>
      )}
    </div>
  );
}
