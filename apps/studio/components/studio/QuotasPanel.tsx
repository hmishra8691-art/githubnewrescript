"use client";
import { CountInput } from "./CountInput";
import React from "react";
import { useStudio, uid } from "./store";
import { ConditionEditor, conditionToText } from "./ConditionBuilder";
import { QuotaMatrixBuilder } from "./QuotaMatrixBuilder";
import { quotaMatrix, setQuotaFullAction } from "@rescript/engine";
import { useVisualPrefs } from "./visualBuilderKit";
import { prunePrefs, withDismissed, withLayout, withMode, withNotesRestored } from "@/lib/visual/prefs";

type Env = "TEST" | "LIVE";
const EMPTY_LAYOUT = { tables: [] };

/**
 * Quota manager + counts dashboard (requirement §15).
 *
 * The counts shown belong to ONE environment — test responses and live
 * responses fill separate counters (migration 0006), so a test run can never
 * make a live cell look full. The selector says which dataset is on screen.
 *
 * "Recount from data" rebuilds the counters from the responses that exist,
 * which is the honest number after an edit, a delete or an import; the live
 * increments are a cache of it. "Generate from data" reads the distinct
 * answers of the questions you pick and writes the cells for you — ordinary
 * cells with ordinary conditions, so the runtime routes on them without
 * knowing where they came from.
 */
export function QuotasPanel({ focusQuotaId }: { focusQuotaId?: string } = {}) {
  const s = useStudio();
  const [counts, setCounts] = React.useState<Record<string, Record<string, number>>>({});
  const [env, setEnv] = React.useState<Env>("TEST");
  const [perEnvironment, setPerEnvironment] = React.useState(true);
  const [busy, setBusy] = React.useState<null | "recount" | "generate">(null);
  const [note, setNote] = React.useState<{ text: string; ok: boolean } | null>(null);
  const [genOpen, setGenOpen] = React.useState(false);
  const [genQs, setGenQs] = React.useState<string[]>([]);
  /* Visual Quota Builder (the table of combinations, recommended) or Advanced Logic Builder, per quota. Both edit the
     same cells, so the choice is only which editor is on screen. The choice someone makes is remembered on this
     browser. With nothing remembered a quota opens in the visual builder, unless it has cells and not one of them
     is a combination of answers (then there is nothing for the table to show, and it opens in Advanced Logic). */
  const { prefs, change: changePrefs, loaded: prefsLoaded } = useVisualPrefs("quota", s.surveyDbId);
  /* the editor a quota opened in stays put while this screen is open: fixing a cell in Advanced logic must not
     flip the quota to the visual builder under the person's hands */
  const opened = React.useRef<Record<string, "visual" | "advanced">>({});
  const modeOf = (qt: { id: string; cells: unknown[] }): "visual" | "advanced" => prefs.mode[qt.id] ?? (opened.current[qt.id] ??= qt.cells.length > 0 && quotaMatrix(qt as never, s.def).advanced.length === qt.cells.length ? "advanced" : "visual");
  const setMode = (id: string, m: "visual" | "advanced") => changePrefs((p) => withMode(prunePrefs(p, s.def.quotas.map((q) => q.id)), id, m));
  // opened from the dashboard's "Edit Logic": bring that quota into view once
  React.useEffect(() => {
    if (!focusQuotaId || !prefsLoaded) return;
    const el = document.querySelector(`[data-quota-logic-id="${focusQuotaId}"]`);
    if (el) { el.scrollIntoView({ block: "start" }); el.classList.add("qd-focus"); }
  }, [focusQuotaId, prefsLoaded]);

  const refresh = React.useCallback(() => {
    fetch(`/api/surveys/${s.surveyDbId}/quotas?environment=${env}`, { cache: "no-store" }).then((r) => r.json())
      .then((d) => { setCounts(d.counts ?? {}); if (typeof d.perEnvironment === "boolean") setPerEnvironment(d.perEnvironment); }).catch(() => {});
  }, [s.surveyDbId, env]);
  React.useEffect(refresh, [refresh]);

  const recount = async () => {
    setBusy("recount"); setNote(null);
    try {
      const r = await fetch(`/api/surveys/${s.surveyDbId}/quotas/recount`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ environment: env }) });
      const j = await r.json();
      if (!r.ok) setNote({ text: j.error ?? `Recount failed (${r.status})`, ok: false });
      else {
        const res = j.results?.[env];
        setNote({ text: `Recounted ${env} from ${res?.responses ?? 0} completed response${res?.responses === 1 ? "" : "s"} — ${res?.cells ?? 0} cell${res?.cells === 1 ? "" : "s"} have a count.`, ok: true });
        refresh();
      }
    } catch (e) { setNote({ text: (e as Error).message, ok: false }); }
    finally { setBusy(null); }
  };

  /** Read the data, then write the cells as an ordinary (undoable) edit. */
  const generate = async () => {
    if (!genQs.length) return;
    setBusy("generate"); setNote(null);
    try {
      const r = await fetch(`/api/surveys/${s.surveyDbId}/quotas/recount`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ environment: env, generate: true, questionIds: genQs }),
      });
      const j = await r.json();
      if (!r.ok) { setNote({ text: j.error ?? `Could not read the data (${r.status})`, ok: false }); return; }
      let added = 0;
      s.labelNextEdit?.("generate quota from data");
      s.update((d) => {
        for (const q of j.questions ?? []) {
          if (!q.cells.length) continue;
          d.quotas.push({
            id: uid("quota"),
            name: `${q.code} — from ${env.toLowerCase()} data`,
            mode: "hard",
            cells: q.cells.map((c: any) => ({ id: c.id, label: c.label, when: c.when, limit: c.limit, limitType: "count" })),
            onFull: { kind: "terminate" },
            countStatus: ["complete"],
          } as never);
          added += q.cells.length;
        }
      });
      setNote({ text: `Added ${added} cell${added === 1 ? "" : "s"} from ${j.responses} completed ${env.toLowerCase()} response${j.responses === 1 ? "" : "s"}. Limits start at the counts found — edit them, then Save version.`, ok: true });
      setGenOpen(false); setGenQs([]);
      setTimeout(refresh, 400);
    } catch (e) { setNote({ text: (e as Error).message, ok: false }); }
    finally { setBusy(null); }
  };

  return (
    <div>
      <div className="row" style={{ marginBottom: 14, flexWrap: "wrap" }}>
        <h2 style={{ margin: 0, fontSize: 17 }}>Quotas</h2>
        <span className="grow" />
        <div className="row" style={{ gap: 4 }} data-testid="quota-env">
          {(["TEST", "LIVE"] as Env[]).map((e) => (
            <button key={e} className={`btn small ${env === e ? "primary" : ""}`} data-testid={`quota-env-${e}`} onClick={() => setEnv(e)}>{e === "TEST" ? "Test data" : "Live data"}</button>
          ))}
        </div>
        <button className="btn small" onClick={refresh}>↻ refresh</button>
        <button className="btn small" data-testid="quota-recount" disabled={!!busy} onClick={recount}>{busy === "recount" ? "Recounting…" : "↻ Recount from data"}</button>
        <button className="btn small" data-testid="quota-generate-open" disabled={!!busy} onClick={() => setGenOpen((o) => !o)}>+ Generate from data</button>
      </div>
      <p className="muted" style={{ fontSize: 13 }}>
        Counts shown are <strong>{env === "TEST" ? "test" : "live"}</strong> responses. Hard quotas terminate when full (add a
        <em> quota check</em> node in the Survey Flow to enforce mid-survey); soft quotas only flag. Percent limits use the
        quota&apos;s target total. Multi-dimensional quotas = one cell per crossing (e.g. Male × 18–24).
      </p>
      {!perEnvironment && (
        <div className="chip warn qd-note" data-testid="quota-shared-note">
          These counters are shared between test and live until migration 0006 is applied — the numbers shown are the combined ones.
        </div>
      )}
      {note && <div className={`chip ${note.ok ? "on" : "warn"} qd-note`} data-testid="quota-note">{note.text}</div>}
      {genOpen && (
        <div className="card" style={{ padding: 12 }} data-testid="quota-generate">
          <div className="flabel">Generate one quota per question, from the {env === "TEST" ? "test" : "live"} responses</div>
          <p className="muted" style={{ fontSize: 12.5, marginTop: 0 }}>
            One cell per distinct answer, with the number of completed responses that gave it as the starting limit. Cells use
            the ordinary condition builder afterwards, so you can merge or edit them.
          </p>
          <div className="qs-chips" style={{ marginBottom: 8 }}>
            {s.def.questions.filter((q) => (q.options?.length ?? 0) > 0 || /numeric|open_text|date/.test(String(q.type))).map((q) => (
              <label key={q.id} className={`chip qs-chip-check ${genQs.includes(q.id) ? "on" : ""}`}>
                <input type="checkbox" checked={genQs.includes(q.id)} data-testid={`quota-gen-q-${q.code}`}
                  onChange={(e) => setGenQs((x) => e.target.checked ? [...x, q.id] : x.filter((y) => y !== q.id))} /> {q.code}
              </label>
            ))}
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn small primary" data-testid="quota-generate-run" disabled={!genQs.length || !!busy} onClick={generate}>
              {busy === "generate" ? "Reading data…" : `Generate from ${genQs.length} question${genQs.length === 1 ? "" : "s"}`}
            </button>
            <button className="btn small" onClick={() => { setGenOpen(false); setGenQs([]); }}>Cancel</button>
          </div>
        </div>
      )}
      {prefsLoaded && s.def.quotas.map((qt, qi) => (
        <div key={qt.id} className="card" data-quota-logic-id={qt.id} data-testid="quota-logic-card">
          <div className="row" style={{ marginBottom: 8, flexWrap: "wrap" }}>
            <input className="input" style={{ width: 220 }} value={qt.name} aria-label="Quota name"
              onChange={(e) => s.update((d) => { d.quotas[qi].name = e.target.value; })} />
            <select className="select" style={{ width: 330, flex: "0 1 330px" }} aria-label="Hard or soft quota" value={qt.mode}
              onChange={(e) => s.update((d) => { d.quotas[qi].mode = e.target.value as any; })}>
              <option value="hard">hard — stops respondents when full</option><option value="soft">soft — never stops anyone, only marks them</option>
            </select>
            <label className="row" style={{ gap: 4, whiteSpace: "nowrap", flex: "0 0 auto" }}>target total
              <CountInput value={qt.targetTotal} width={110} data-testid={`quota-target-total-${qi}`}
                onChange={(v) => s.update((d) => { d.quotas[qi].targetTotal = v; })} />
            </label>
            {/* in the visual builder this is set, with its link and where it is enforced, under the table */}
            {modeOf(qt) === "advanced" && <select className="select" value={qt.onFull.kind} data-testid={`quota-onfull-${qi}`}
              onChange={(e) => s.update((d) => { setQuotaFullAction(d as never, qt.id, { kind: e.target.value as never, url: qt.onFull.url }); })}>
              <option value="terminate">when full: end the survey</option>
              <option value="redirect">when full: send to a link</option>
              <option value="flag">when full: continue, marked over quota</option>
              <option value="warn">warn</option>
            </select>}
            <span className="grow" />
            <button className="btn small danger" onClick={() => s.update((d) => { d.quotas.splice(qi, 1); })}>× quota</button>
          </div>

          <div className="row qv-modes" role="tablist" aria-label="Quota creation mode" data-testid="quota-mode">
            {(["visual", "advanced"] as const).map((m) => (
              <button key={m} role="tab" aria-selected={modeOf(qt) === m} className={`btn small ${modeOf(qt) === m ? "primary" : ""}`} data-testid={`quota-mode-${m}`}
                onClick={() => setMode(qt.id, m)}>{m === "visual" ? "Visual Quota Builder (recommended)" : "Advanced Logic Builder"}</button>
            ))}
            <span className="muted" style={{ fontSize: 12.5 }}>{modeOf(qt) === "visual" ? "Tick the combinations you want and type a count in each. No conditions to write." : "For the rare cell that is not a combination of answers. Both modes edit the same cells."}</span>
          </div>

          {modeOf(qt) === "visual" && (
            <QuotaMatrixBuilder quota={qt as never} quotaIndex={qi} counts={counts[qt.id] ?? {}}
              layout={prefs.layout[qt.id] ?? EMPTY_LAYOUT} onLayout={(l) => changePrefs((p) => withLayout(p, qt.id, l))} onOpenAdvanced={() => setMode(qt.id, "advanced")}
              dismissed={prefs.dismissed[qt.id] ?? []} onDismiss={(text) => changePrefs((p) => withDismissed(p, qt.id, text))} onRestoreNotes={() => changePrefs((p) => withNotesRestored(p, qt.id))} />
          )}

          {modeOf(qt) === "advanced" && qt.cells.map((cell, ci) => {
            const count = counts[qt.id]?.[cell.id] ?? 0;
            const limit = cell.limitType === "percent"
              ? Math.floor((cell.limit / 100) * (qt.targetTotal ?? 0))
              : cell.limit;
            const pct = limit ? Math.min(100, (count / limit) * 100) : 0;
            return (
              <div key={cell.id} className="card" style={{ padding: 10 }}>
                <div className="row">
                  <input className="input" style={{ width: 180 }} value={cell.label}
                    onChange={(e) => s.update((d) => { d.quotas[qi].cells[ci].label = e.target.value; })} />
                  <CountInput width={84} allowEmpty={false} value={cell.limit}
                    onChange={(v) => s.update((d) => { d.quotas[qi].cells[ci].limit = v ?? 0; })} />
                  <select className="select" style={{ width: 100 }} value={cell.limitType}
                    onChange={(e) => s.update((d) => { d.quotas[qi].cells[ci].limitType = e.target.value as any; })}>
                    <option value="count">count</option><option value="percent">%</option>
                  </select>
                  <span className="mono muted">{count}/{limit || "∞"}</span>
                  <span className="grow" />
                  <button className="btn small danger"
                    onClick={() => s.update((d) => { d.quotas[qi].cells.splice(ci, 1); })}>×</button>
                </div>
                <div className="qbar"><div className={pct >= 100 ? "full" : ""} style={{ width: `${pct}%` }} /></div>
                <div className="flabel" style={{ marginTop: 8 }}>cell condition — {conditionToText(cell.when, s.def)}</div>
                <ConditionEditor value={cell.when}
                  workspace={{ title: "Quota cell condition", subject: `${qt.name} — ${cell.label || `cell ${ci + 1}`}`, description: "A respondent counts toward this cell when the following condition is met:" }}
                  onChange={(when) => s.update((d) => { d.quotas[qi].cells[ci].when = when; })} />
              </div>
            );
          })}
          {modeOf(qt) === "advanced" && <button className="btn small" data-testid="quota-add-cell" onClick={() =>
            s.update((d) => {
              d.quotas[qi].cells.push({
                id: uid("cell"), label: `Cell ${qt.cells.length + 1}`,
                when: { type: "group", op: "and", children: [] }, limit: 50, limitType: "count",
              });
            })}>
            + cell
          </button>}
        </div>
      ))}
      <button className="btn" onClick={() =>
        s.update((d) => {
          d.quotas.push({
            id: uid("quota"), name: `Quota ${d.quotas.length + 1}`, mode: "hard",
            cells: [], onFull: { kind: "terminate" }, countStatus: ["complete"],
          });
        })}>
        + quota
      </button>
    </div>
  );
}
