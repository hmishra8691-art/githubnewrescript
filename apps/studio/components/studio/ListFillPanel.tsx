"use client";
import React from "react";
import { useStudio, uid } from "./store";
import { CountInput } from "./CountInput";
import { ConditionEditor, OptionalCondition, conditionToText } from "./ConditionBuilder";
import type { ListFill, ListFillMethod } from "@rescript/schema";
import { ListFillVisualBuilder } from "./ListFillVisualBuilder";
import { useVisualPrefs } from "./visualBuilderKit";
import { prunePrefs, withMode } from "@/lib/visual/prefs";
import {
  decideListFill, simulateListFill, listFillStatus, listFillVariableNames, explainRejection,
  type ListFillCounts, type ListFillTrace, type ResponseState,
  stripHtmlText, listFillItemsAreRows, lintListFills, listFillCapBasis, listFillBalanceBasis, listFillOnChange,
  listFillPlainSummary, listFillChecks, LIST_FILL_COMMON_METHODS,
} from "@rescript/engine";

type Env = "TEST" | "LIVE";

/**
 * The List Fill programming panel.
 *
 * Three things a programmer needs, and the reason this is a panel rather than
 * a question property:
 *
 *   CONFIGURE  the option grid — priority, target, minimum, maximum, weight,
 *              eligibility — plus the strategy that decides between options
 *              and the rules for what happens at a target or a cap
 *   SIMULATE   run the REAL engine, in this browser, against the real
 *              counters: one respondent with a full decision trace, or N
 *              respondents to see how the allocation would distribute. Not a
 *              model of the engine — the same function the runtime calls
 *              (§31, §38), which is why what you see here is what fieldwork
 *              will do
 *   WATCH      the live dashboard: what each option has been allocated, how
 *              much room is left, and its status
 *
 * The configuration lives in the survey definition, so it versions with the
 * survey and a deployed link keeps allocating the way it was deployed (§37).
 */

const METHODS: { value: ListFillMethod; label: string; hint: string }[] = [
  { value: "highest_priority", label: "Priority order", hint: "Prefer the lowest priority number that still has room." },
  { value: "lowest_priority", label: "Reverse priority", hint: "Prefer the highest priority number first." },
  { value: "priority_quota", label: "Priority, quota-aware", hint: "Priority order, skipping anything a hard quota has closed." },
  { value: "priority_random", label: "Priority, random within band", hint: "Priority bands, random between options that share a number." },
  { value: "first_selected", label: "First selected", hint: "The first option this respondent chose." },
  { value: "selection_order", label: "Selection order", hint: "The respondent's own order of selection." },
  { value: "random", label: "Random", hint: "Even chance between everything eligible." },
  { value: "weighted_random", label: "Weighted random", hint: "Chance proportional to each option's weight." },
  { value: "least_filled", label: "Least filled", hint: "Prefer whichever eligible option the FEWEST respondents have been given so far (no target needed); ties broken as set below. Needs counting across the sample." },
  { value: "balanced_random", label: "Balanced to target", hint: "Prefer whichever option is furthest below its TARGET (as a share of it). Without targets this is plain random — use Least filled to balance counts." },
  { value: "quota_aware_random", label: "Most remaining capacity", hint: "Prefer whichever option has the most room left." },
  { value: "custom", label: "Custom script", hint: "A logic script (Scripts panel, sandboxed) writes the selection with setCalc(list, [codes]) just before the List Fill decides; foreign or rejected codes are dropped, quotas and limits still apply. Only when it writes nothing does priority + quota decide — with a note in preview / test and LISTFILL_<NAME>_CUSTOM_FALLBACK = 1 in the response." },
];

/** methods that order a priority band with the equal-priority rule — the only ones it changes */
const USES_EQUAL_PRIORITY = new Set<ListFillMethod>(["highest_priority", "lowest_priority", "priority_random", "priority_quota", "custom"]);

/** the status chip in the researcher's words; the row's data-status keeps the engine's value */
const STATUS_WORDS: Record<string, string> = {
  ACTIVE: "open", NEAR_CAP: "nearly full", TARGET_REACHED: "target reached", FULL: "full", INELIGIBLE: "not eligible", DISABLED: "switched off",
};

const STATUS_TONE: Record<string, string> = {
  ACTIVE: "on", NEAR_CAP: "warn", TARGET_REACHED: "warn", FULL: "warn", INELIGIBLE: "", DISABLED: "",
};

export function ListFillPanel() {
  const s = useStudio();
  const [env, setEnv] = React.useState<Env>("TEST");
  const [counts, setCounts] = React.useState<ListFillCounts>({});
  const [completed, setCompleted] = React.useState<ListFillCounts>({});
  const [available, setAvailable] = React.useState(true);
  const [note, setNote] = React.useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [open, setOpen] = React.useState<string | null>(null);
  const [condOpen, setCondOpen] = React.useState<string | null>(null);
  /* "at least" and "weight" are rarely used: shown when in use, or when asked for */
  const [allLimits, setAllLimits] = React.useState<Record<string, boolean>>({});
  const [simDraws, setSimDraws] = React.useState(100);
  const [sim, setSim] = React.useState<null | { listFillId: string; kind: "one"; trace: ListFillTrace } | { listFillId: string; kind: "many"; counts: Record<string, number>; empty: number; draws: number }>(null);
  const [simAnswers, setSimAnswers] = React.useState<Record<string, string[]>>({});

  const refresh = React.useCallback(() => {
    fetch(`/api/surveys/${s.surveyDbId}/listfill?environment=${env}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        setCounts(d.counts ?? {});
        setCompleted(d.completed ?? {});
        setAvailable(d.available !== false);
        if (d.note) setNote({ text: d.note, ok: false });
      })
      .catch(() => {});
  }, [s.surveyDbId, env]);
  React.useEffect(refresh, [refresh]);

  const recount = async () => {
    setBusy(true); setNote(null);
    try {
      const r = await fetch(`/api/surveys/${s.surveyDbId}/listfill`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ environment: env, action: "recount" }),
      });
      const j = await r.json();
      if (!r.ok) setNote({ text: j.error ?? `Recount failed (${r.status})`, ok: false });
      else { setNote({ text: `Recounted ${env} from the allocations on record.`, ok: true }); refresh(); }
    } catch (e) { setNote({ text: (e as Error).message, ok: false }); }
    finally { setBusy(false); }
  };

  /** A respondent for the simulator: the answers a tester picked, nothing else. */
  const simState = (lf: ListFill, seed: number): ResponseState => ({
    surveyId: s.def.meta.id, surveyVersion: s.def.meta.version, sessionId: "simulate",
    seed, startedAt: new Date().toISOString(), status: "in_progress",
    answers: Object.fromEntries(Object.entries(simAnswers).filter(([, v]) => v.length)) as never,
    embedded: {}, calculated: {}, flags: [], stepIndex: 0,
  });

  /** Everything the source could offer, so the tester can pick a selection. */
  const sourceOptions = (lf: ListFill): { code: string; label: string }[] => {
    if (lf.source.kind === "question") {
      const q = s.def.questions.find((x) => x.id === (lf.source as { questionId: string }).questionId);
      // a grid's items are its rows (the brands), not its scale points
      return (q && listFillItemsAreRows(q) ? q.rows : q?.options ?? []).map((o) => ({ code: String(o.code), label: o.label }));
    }
    if (lf.source.kind === "static") return lf.source.items.map((i) => ({ code: String(i.code), label: i.label }));
    return lf.options.map((o) => ({ code: String(o.code), label: o.label ?? String(o.code) }));
  };

  /** the counter this list's cap is judged on (completes for "count completed interviews only") and the one least-filled ranks by */
  const capCounts = (lf: ListFill): ListFillCounts => (listFillCapBasis(lf) === "completed" ? completed : counts);
  const balanceCounts = (lf: ListFill): ListFillCounts => (listFillBalanceBasis(lf) === "completed" ? completed : counts);
  const simulateOne = (lf: ListFill) => {
    const res = decideListFill({ def: s.def, listFill: lf, state: simState(lf, Date.now() % 100000), counts: capCounts(lf), balanceCounts: balanceCounts(lf) });
    setSim({ listFillId: lf.id, kind: "one", trace: res.trace });
  };
  const simulateMany = (lf: ListFill) => {
    const res = simulateListFill({ def: s.def, listFill: lf, state: simState(lf, 12345), counts: capCounts(lf), draws: simDraws });
    setSim({ listFillId: lf.id, kind: "many", counts: res.counts, empty: res.empty, draws: res.draws });
  };

  const setLf = (i: number, patch: (lf: any) => void) => s.update((d) => { patch(d.listFills[i]); });
  /* Visual builder or Advanced, per list (2026-12-23): two views of the same List Fill. The choice is remembered on
     this browser. With nothing remembered, a list with nothing set up yet opens in the visual builder; one that is
     already set up opens in Advanced, where its targets, limits and live counts are. */
  const { prefs, change: changePrefs, loaded: prefsLoaded } = useVisualPrefs("listfill", s.surveyDbId);
  /* the editor a list opened in stays put while this screen is open: setting up a new list in the visual builder
     must not flip it to Advanced the moment it has items */
  const opened = React.useRef<Record<string, "visual" | "advanced">>({});
  const modeOf = (lf: ListFill): "visual" | "advanced" => prefs.mode[lf.id] ?? (opened.current[lf.id] ??= !lf.options.length && !lf.destinations.length ? "visual" : "advanced");
  const setMode = (id: string, m: "visual" | "advanced") => changePrefs((p) => withMode(prunePrefs(p, [...s.def.listFills.map((x) => x.id), id]), id, m));
  const lint = React.useMemo(() => lintListFills(s.def), [s.def]);

  return (
    <div>
      <div className="row" style={{ marginBottom: 14, flexWrap: "wrap" }}>
        <h2 style={{ margin: 0, fontSize: 17 }}>List Fill</h2>
        <span className="grow" />
        <div className="row" style={{ gap: 4 }} data-testid="lf-env">
          {(["TEST", "LIVE"] as Env[]).map((e) => (
            <button key={e} className={`btn small ${env === e ? "primary" : ""}`} data-testid={`lf-env-${e}`} onClick={() => setEnv(e)}>
              {e === "TEST" ? "Test data" : "Live data"}
            </button>
          ))}
        </div>
        <button className="btn small" onClick={refresh}>↻ refresh</button>
        <button className="btn small" data-testid="lf-recount" disabled={busy || !available} onClick={recount}>
          {busy ? "Recounting…" : "↻ Recount from allocations"}
        </button>
      </div>
      <p className="muted" style={{ fontSize: 13 }}>
        A List Fill takes a list — usually what a respondent selected — and allocates one or more items to them by
        priority, target and capacity, then writes the result into destination questions and{" "}
        <code>{"{{LISTFILL_…}}"}</code> variables. Counts shown are <strong>{env === "TEST" ? "test" : "live"}</strong>{" "}
        allocations; the two never share a counter. Caps are enforced by the database at the moment a slot is claimed, so a
        maximum cannot be exceeded however many respondents arrive at once.
      </p>
      {!available && (
        <div className="chip warn qd-note" data-testid="lf-migration-note">
          Sample-level allocation needs migration 0007 — configuration can be edited now, and counts appear once it is applied.
        </div>
      )}
      {note && <div className={`chip ${note.ok ? "on" : "warn"} qd-note`} data-testid="lf-note">{note.text}</div>}

      {s.def.listFills.length === 0 && (
        <div className="card" style={{ padding: 14 }} data-testid="lf-empty">
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            No List Fill yet. Add one, choose the question whose answers feed it, then set each option&apos;s priority and
            limits in the grid.
          </p>
        </div>
      )}

      {prefsLoaded && s.def.listFills.map((lf, i) => {
        const mode = modeOf(lf);
        const status = listFillStatus(lf, counts);
        const done = completed[lf.id] ?? {};
        const isOpen = open === lf.id;
        const srcOpts = sourceOptions(lf);
        const total = status.total;
        const showAll = allLimits[lf.id] || lf.options.some((o) => o.minimum != null || (o.weight != null && o.weight !== 1)) || lf.selection.method === "weighted_random";
        const cols = showAll ? 11 : 9;
        return (
          <div key={lf.id} className="card" data-testid={`lf-${lf.id}`}>
            <div className="row" style={{ marginBottom: 8, flexWrap: "wrap" }}>
              <input className="input" style={{ width: 150 }} value={lf.name ?? ""} placeholder="name (e.g. Q1)"
                data-testid={`lf-name-${lf.id}`}
                onChange={(e) => setLf(i, (x) => { x.name = e.target.value; })} />
              <label className="row" style={{ gap: 4 }}>
                <input type="checkbox" checked={lf.enabled}
                  data-testid={`lf-enabled-${lf.id}`}
                  onChange={(e) => setLf(i, (x) => { x.enabled = e.target.checked; })} /> on
              </label>
              <select className="select" style={{ width: 160 }}
                value={lf.source.kind === "question" ? lf.source.questionId : ""}
                data-testid={`lf-source-${lf.id}`}
                onChange={(e) => setLf(i, (x) => {
                  x.source = e.target.value
                    ? { kind: "question", questionId: e.target.value, take: "selected" }
                    : { kind: "static", items: [] };
                  /* a list with no item settings yet gets one row per answer of the question just chosen — the step every
                     setup needed next. An item row with no limits behaves exactly like no row (schema: absent = unlimited). */
                  const q = e.target.value ? s.def.questions.find((qq) => qq.id === e.target.value) : null;
                  if (q && !x.options.length) {
                    for (const o of (listFillItemsAreRows(q) ? q.rows : q.options)) x.options.push({ code: String(o.code), label: o.label, eligible: true });
                  }
                })}>
                <option value="">— picks from… —</option>
                {s.def.questions.filter((q) => (q.options?.length ?? 0) > 0).map((q) => (
                  <option key={q.id} value={q.id}>{q.code} — {q.variableName}</option>
                ))}
              </select>
              {lf.source.kind === "question" && (
                <select className="select" style={{ width: 120 }} value={lf.source.take}
                  onChange={(e) => setLf(i, (x) => { x.source.take = e.target.value; })}>
                  <option value="selected">the answers they chose</option>
                  <option value="displayed">the answers they were shown</option>
                  <option value="all">every answer</option>
                </select>
              )}
              <span className="mono muted" data-testid={`lf-total-${lf.id}`}>{total} given so far</span>
              <span className="grow" />
              {mode === "advanced" && <button className="btn small" data-testid={`lf-open-${lf.id}`} onClick={() => setOpen(isOpen ? null : lf.id)}>
                {isOpen ? "▾ Fewer options" : "▸ More options"}
              </button>}
              <button className="btn small danger" title="Delete this List Fill" onClick={() => s.update((d) => { d.listFills.splice(i, 1); })}>Delete</button>
            </div>

            {lint.filter((x) => x.path.startsWith(`listFills[${i}].`)).map((x, k) => (
              <div key={k} className={`chip ${x.level === "error" ? "warn" : ""} qd-note`} data-testid={`lf-lint-${lf.id}`} data-level={x.level}>
                {x.message}
              </div>
            ))}
            {/* what this list does, first — engine listFillGuide.ts; it reads the list and writes nothing */}
            <div className="loop-summary" data-testid={`lf-summary-${lf.id}`}>
              {listFillPlainSummary(s.def, lf as never).map((line, k) => <p key={k} className={k === 0 ? "loop-summary-main" : "loop-summary-more"}>{line}</p>)}
              {listFillChecks(s.def, lf as never).map((c, k) => (
                <div key={k} className={`loop-check lvl-${c.level}`} data-testid="lf-check" data-level={c.level} role={c.level === "problem" ? "alert" : undefined}>
                  <span className="loop-check-tag">{c.level === "problem" ? "Fix" : c.level === "warning" ? "Check" : "Tip"}</span>{c.message}
                </div>
              ))}
            </div>
            <div className="row qv-modes" role="tablist" aria-label="How to edit this list" data-testid={`lf-mode-${lf.id}`}>
              {(["visual", "advanced"] as const).map((m) => (
                <button key={m} role="tab" aria-selected={mode === m} className={`btn small ${mode === m ? "primary" : ""}`} data-testid={`lf-mode-${m}-${lf.id}`} onClick={() => setMode(lf.id, m)}>{m === "visual" ? "Visual builder" : "Advanced"}</button>
              ))}
              <span className="muted" style={{ fontSize: 12.5 }}>Two views of the same list: a change in one is the change in the other.</span>
            </div>
            {mode === "visual" && (
              <ListFillVisualBuilder lf={lf} index={i} capCounts={capCounts(lf)} balanceCounts={balanceCounts(lf)}
                given={Object.fromEntries(status.rows.map((r) => [r.code, r.current]))} onOpenAdvanced={() => setMode(lf.id, "advanced")} />
            )}
            {mode === "advanced" && (<>
            {/* the dashboard is always visible: it is what you check during fieldwork */}
            <div className="table-wrap">
            <table className="grid lf-grid" data-testid={`lf-grid-${lf.id}`}>
              <thead>
                <tr>
                  <th>item</th><th title="Lower numbers are tried first">priority</th><th title="How many respondents you would like to get it">target</th>
                  {showAll && <th title="Give it to at least this many before moving on">at least</th>}
                  <th title="Never give it to more than this many">at most</th>
                  {showAll && <th title="With weighted random: how much more often it comes up">weight</th>}
                  <th>given</th><th>completed</th><th>room left</th><th>status</th><th />
                </tr>
              </thead>
              <tbody>
                {status.rows.map((row) => {
                  const oi = lf.options.findIndex((o) => String(o.code) === row.code);
                  const opt = oi >= 0 ? lf.options[oi] : null;
                  const pct = row.fill ?? 0;
                  return (
                    <React.Fragment key={row.code}>
                    <tr data-code={row.code} data-status={row.status}>
                      <td className="mono">
                        {row.code}
                        <span className="muted" style={{ marginLeft: 6 }}>{row.label !== row.code ? stripHtmlText(row.label) : ""}</span>
                      </td>
                      <td data-col="priority"><CountInput width={62} value={opt?.priority} onChange={(v) => oi >= 0 && setLf(i, (x) => { x.options[oi].priority = v; })} /></td>
                      <td data-col="target"><CountInput width={70} value={opt?.target} onChange={(v) => oi >= 0 && setLf(i, (x) => { x.options[oi].target = v; })} /></td>
                      {showAll && <td data-col="minimum"><CountInput width={62} value={opt?.minimum} onChange={(v) => oi >= 0 && setLf(i, (x) => { x.options[oi].minimum = v; })} /></td>}
                      <td data-col="maximum"><CountInput width={70} value={opt?.maximum} onChange={(v) => oi >= 0 && setLf(i, (x) => { x.options[oi].maximum = v; })} /></td>
                      {showAll && <td data-col="weight"><CountInput width={58} value={opt?.weight} onChange={(v) => oi >= 0 && setLf(i, (x) => { x.options[oi].weight = v; })} /></td>}
                      <td className="mono">{row.current}</td>
                      <td className="mono">{done[row.code] ?? 0}</td>
                      <td className="mono">{row.remaining === null ? "∞" : row.remaining}</td>
                      <td>
                        <span className={`chip ${STATUS_TONE[row.status] ?? ""}`} style={{ fontSize: 11.5 }}>{STATUS_WORDS[row.status] ?? row.status.replace(/_/g, " ").toLowerCase()}</span>
                        {row.maximum != null && <div className="qbar" style={{ marginTop: 4 }}><div className={pct >= 100 ? "full" : ""} style={{ width: `${Math.min(100, pct)}%` }} /></div>}
                      </td>
                      <td>
                        {oi >= 0 && (
                          <label className="row" style={{ gap: 3 }} title="Eligible for allocation">
                            <input type="checkbox" checked={opt?.eligible !== false}
                              data-testid={`lf-eligible-${lf.id}-${row.code}`}
                              onChange={(e) => setLf(i, (x) => { x.options[oi].eligible = e.target.checked; })} />
                            {/* the condition half of eligibility: was stored and honoured, never editable */}
                            <button type="button" className={`btn small ghost ${opt?.eligibleWhen ? "has-logic" : ""}`}
                              data-testid={`lf-eligible-when-${lf.id}-${row.code}`}
                              title="Eligible only when a condition holds"
                              onClick={() => setCondOpen(condOpen === `${lf.id}:${row.code}` ? null : `${lf.id}:${row.code}`)}>⑂</button>
                          </label>
                        )}
                      </td>
                    </tr>
                    {oi >= 0 && condOpen === `${lf.id}:${row.code}` && (
                      <tr data-testid={`lf-eligible-when-row-${lf.id}-${row.code}`}>
                        <td colSpan={cols}>
                          <OptionalCondition label={`${row.code} is eligible only when`} value={opt?.eligibleWhen}
                            hint="Otherwise the checkbox alone decides."
                            workspace={{ title: "List Fill — item eligible when", subject: `${lf.name ?? lf.id} · ${row.code}`, description: `${row.code} can be allocated to a respondent only when the following condition is met:` }}
                            onChange={(c) => setLf(i, (x) => { x.options[oi].eligibleWhen = c; })} />
                        </td>
                      </tr>
                    )}
                    </React.Fragment>
                  );
                })}
                {!status.rows.length && (
                  <tr><td colSpan={cols} className="muted" style={{ fontSize: 13 }}>
                    No options configured. Use “add every option from the source” below, then set priorities and limits.
                  </td></tr>
                )}
              </tbody>
            </table>
            </div>
            <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: "wrap" }}>
              <button className="btn small" data-testid={`lf-fill-options-${lf.id}`} disabled={!srcOpts.length}
                onClick={() => setLf(i, (x) => {
                  for (const o of srcOpts) {
                    if (x.options.some((e: any) => String(e.code) === o.code)) continue;
                    x.options.push({ code: o.code, label: o.label, eligible: true });
                  }
                })}>
                + add every option from the source
              </button>
              {!(lf.options.some((o) => o.minimum != null || (o.weight != null && o.weight !== 1)) || lf.selection.method === "weighted_random") && (
                <button className="btn small ghost" data-testid={`lf-all-limits-${lf.id}`} aria-pressed={!!allLimits[lf.id]}
                  onClick={() => setAllLimits((m) => ({ ...m, [lf.id]: !m[lf.id] }))}>
                  {allLimits[lf.id] ? "Hide “at least” and weight" : "Show “at least” and weight"}
                </button>
              )}
              <span className="muted" style={{ fontSize: 12.5 }}>
                Priority is not a quota: a lower number is tried first, and target / maximum decide when to move on.
              </span>
            </div>

            {isOpen && (
              <div style={{ marginTop: 14 }}>
                {/* ---------------------------------------- strategy */}
                <div className="flabel">How to pick</div>
                <div className="row" style={{ gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
                  <select className="select" style={{ width: 210 }} value={lf.selection.method}
                    data-testid={`lf-method-${lf.id}`}
                    onChange={(e) => setLf(i, (x) => { x.selection.method = e.target.value; })}>
                    {METHODS.filter((m) => (LIST_FILL_COMMON_METHODS as readonly string[]).includes(m.value)).map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                    <optgroup label="Less common">
                      {METHODS.filter((m) => !(LIST_FILL_COMMON_METHODS as readonly string[]).includes(m.value)).map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                    </optgroup>
                  </select>
                  <label className="row" style={{ gap: 4 }}>items per respondent
                    <CountInput width={64} allowEmpty={false}
                      value={lf.selection.count.kind === "fixed" ? lf.selection.count.n : undefined}
                      onChange={(v) => setLf(i, (x) => { x.selection.count = { kind: "fixed", n: v ?? 1 }; })} />
                  </label>
                  <label className="row" style={{ gap: 4 }}>
                    <input type="checkbox" checked={lf.selection.count.kind === "all"}
                      onChange={(e) => setLf(i, (x) => { x.selection.count = e.target.checked ? { kind: "all" } : { kind: "fixed", n: 1 }; })} />
                    every item that qualifies
                  </label>
                  {lf.selection.count.kind === "fixed" && (
                    <label className="row" style={{ gap: 4 }} title="If more than this many qualify, take the number above; otherwise take all of them">
                      all of them when at most
                      <CountInput width={58} value={lf.selection.count.allUpTo}
                        data-testid={`lf-allupto-${lf.id}`}
                        onChange={(v) => setLf(i, (x) => { if (v == null) delete x.selection.count.allUpTo; else x.selection.count.allUpTo = v; })} />
                      qualify
                    </label>
                  )}
                </div>
                <p className="muted" style={{ fontSize: 12.5, marginTop: 0 }}>
                  {METHODS.find((m) => m.value === lf.selection.method)?.hint}
                </p>
                {lf.selection.method === "custom" && (
                  <div className="row" style={{ gap: 8, flexWrap: "wrap", marginBottom: 6 }} data-testid={`lf-custom-${lf.id}`}>
                    <label className="row" style={{ gap: 4 }}>script
                      <select className="select" style={{ width: 220 }} value={lf.selection.scriptId ?? ""} data-testid={`lf-custom-script-${lf.id}`}
                        onChange={(e) => setLf(i, (x) => { x.selection.scriptId = e.target.value || undefined; })}>
                        <option value="">— choose a logic script —</option>
                        {(s.def.scripts ?? []).map((sc) => <option key={sc.id} value={sc.id}>{sc.name || sc.id}{sc.enabled === false ? " (off)" : ""}</option>)}
                      </select>
                    </label>
                    <label className="row" style={{ gap: 4 }}>writes
                      <input className="input mono" style={{ width: 230 }} data-testid={`lf-custom-list-${lf.id}`}
                        placeholder={`LISTFILL_${(lf.name ?? lf.id).toUpperCase()}_CUSTOM`} value={(lf.selection as { customList?: string }).customList ?? ""}
                        onChange={(e) => setLf(i, (x) => { (x.selection as { customList?: string }).customList = e.target.value.trim() || undefined; })} />
                    </label>
                    {!(s.def.scripts ?? []).length && <span className="muted" style={{ fontSize: 12 }}>No logic scripts yet — add one in the Scripts panel.</span>}
                    {lf.selection.scriptId && !(s.def.scripts ?? []).some((sc) => sc.id === lf.selection.scriptId && sc.enabled !== false) && <span className="warn" style={{ fontSize: 12 }} data-testid={`lf-custom-missing-${lf.id}`}>the chosen script is missing or off — priority + quota will decide</span>}
                  </div>
                )}

                {lf.selection.method === "least_filled" && (
                  <div className="row" style={{ gap: 8, flexWrap: "wrap", marginBottom: 6 }} data-testid={`lf-least-${lf.id}`}>
                    <label className="row" style={{ gap: 4 }}>count
                      <select className="select" style={{ width: 200 }} value={lf.selection.leastFilled?.basis ?? "auto"}
                        data-testid={`lf-least-basis-${lf.id}`}
                        onChange={(e) => setLf(i, (x) => { x.selection.leastFilled = { tieBreak: "random", ...(x.selection.leastFilled ?? {}), basis: e.target.value }; })}>
                        <option value="auto">same as the cap ({lf.tracking.countOnCompleteOnly ? "completed" : "allocated"})</option>
                        <option value="allocated">allocated (incl. in progress)</option>
                        <option value="completed">completed interviews</option>
                      </select>
                    </label>
                    <label className="row" style={{ gap: 4 }}>ties
                      <select className="select" style={{ width: 170 }} value={lf.selection.leastFilled?.tieBreak ?? "random"}
                        data-testid={`lf-least-tie-${lf.id}`}
                        onChange={(e) => setLf(i, (x) => { x.selection.leastFilled = { basis: "auto", ...(x.selection.leastFilled ?? {}), tieBreak: e.target.value }; })}>
                        <option value="random">random (stays the same for a respondent)</option>
                        <option value="sequential">source order</option>
                        <option value="priority">priority, then random</option>
                      </select>
                    </label>
                    <span className="muted" style={{ fontSize: 12.5 }}>Counted per List Fill. Maximums still cap; a target with “at target” still demotes.</span>
                  </div>
                )}
                <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                  {USES_EQUAL_PRIORITY.has(lf.selection.method) && <label className="row" style={{ gap: 4 }}>equal priority
                    <select className="select" style={{ width: 150 }} value={lf.selection.equalPriority}
                      onChange={(e) => setLf(i, (x) => { x.selection.equalPriority = e.target.value; })}>
                      <option value="random">random</option>
                      <option value="balanced">balanced to target</option>
                      <option value="sequential">configured order</option>
                      <option value="weighted">weighted</option>
                      <option value="quota_aware_random">most room left</option>
                    </select>
                  </label>}
                  <label className="row" style={{ gap: 4 }}>at target
                    <select className="select" style={{ width: 140 }} value={lf.selection.afterTarget}
                      onChange={(e) => setLf(i, (x) => { x.selection.afterTarget = e.target.value; })}>
                      <option value="continue">keep using</option>
                      <option value="reduce_priority">drop behind others</option>
                      <option value="next_priority">next priority</option>
                      <option value="random_pool">into random pool</option>
                      <option value="stop">stop using</option>
                    </select>
                  </label>
                  {/* "when nothing is left" (selection.fallback) is no longer offered: the strategy already tries every
                      eligible option with room, so the fallback pool is empty in every case but one — an item a quota
                      cell blocked at one POSITION is retried at the next. It never substitutes an ineligible or full
                      item, which is what the label promised (listFill.test "fallback never substitutes"). The stored
                      value keeps working; the default is unchanged. */}
                  <label className="row" style={{ gap: 4 }} title="What a stored allocation does when the respondent goes Back and changes the answers it was decided from">
                    on a changed answer
                    <select className="select" style={{ width: 190 }} value={listFillOnChange(s.def, lf)}
                      data-testid={`lf-onchange-${lf.id}`}
                      onChange={(e) => setLf(i, (x) => { x.selection.onChange = e.target.value; })}>
                      <option value="keep_valid">keep what still qualifies</option>
                      <option value="redecide">decide the list again</option>
                      <option value="freeze">never change it</option>
                    </select>
                  </label>
                </div>

                {/* ---------------------------------------- tracking */}
                <div className="flabel" style={{ marginTop: 12 }}>Counting</div>
                <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
                  <label className="row" style={{ gap: 4 }}>
                    <input type="checkbox" checked={lf.tracking.sampleLevel}
                      data-testid={`lf-samplelevel-${lf.id}`}
                      onChange={(e) => setLf(i, (x) => { x.tracking.sampleLevel = e.target.checked; })} />
                    count across the sample (targets and maximums apply)
                  </label>
                  <label className="row" style={{ gap: 4 }}>
                    <input type="checkbox" checked={lf.tracking.countOnCompleteOnly}
                      onChange={(e) => setLf(i, (x) => { x.tracking.countOnCompleteOnly = e.target.checked; })} />
                    count completed interviews only
                  </label>
                  <label className="row" style={{ gap: 4 }}>
                    <input type="checkbox" checked={lf.tracking.respectQuotas}
                      onChange={(e) => setLf(i, (x) => { x.tracking.respectQuotas = e.target.checked; })} />
                    respect hard quotas
                  </label>
                  {/* "store the decision trace on each response" (storeTrace) is not offered: nothing stores it — the
                      trace is returned to test sessions and the simulator only. */}
                </div>
                {lf.selection.method === "least_filled" && !lf.tracking.sampleLevel && (
                  <p className="chip warn qd-note" style={{ fontSize: 12.5 }}>Least filled needs counting across the sample — without it every count is 0 and only the tie-break decides.</p>
                )}
                {lf.tracking.countOnCompleteOnly && (
                  <p className="muted" style={{ fontSize: 12.5 }}>
                    Counting completes means in-progress sessions do not close an option, so slightly more respondents than
                    the target may be given it while they are still answering. Screen-outs give their slot back.
                  </p>
                )}

                {/* ---------------------------------------- destinations */}
                <div className="flabel" style={{ marginTop: 12 }}>Where the result goes</div>
                {lf.destinations.map((dest, di) => (
                  <div key={di} className="row" style={{ gap: 6, marginBottom: 4, flexWrap: "wrap" }}>
                    <select className="select" style={{ width: 170 }} value={dest.questionId}
                      onChange={(e) => setLf(i, (x) => { x.destinations[di].questionId = e.target.value; })}>
                      <option value="">— question —</option>
                      {s.def.questions.map((q) => <option key={q.id} value={q.id}>{q.code} — {q.variableName}</option>)}
                    </select>
                    <select className="select" style={{ width: 130 }} value={dest.write}
                      onChange={(e) => setLf(i, (x) => { x.destinations[di].write = e.target.value; })}>
                      <option value="answer">answer the question</option>
                      <option value="piping_only">only for piping</option>
                    </select>
                    <label className="row" style={{ gap: 4 }} title="Which of the respondent's items goes here: 1 = the first, 2 = the second…">item no.
                      <CountInput width={58} value={dest.position} onChange={(v) => setLf(i, (x) => { x.destinations[di].position = v; })} />
                    </label>
                    <label className="row" style={{ gap: 4 }}>if there is no item for it
                      <select className="select" style={{ width: 140 }} value={dest.whenUnused ?? ""}
                        onChange={(e) => setLf(i, (x) => { x.destinations[di].whenUnused = e.target.value || undefined; })}>
                        <option value="">leave as is</option>
                        <option value="hide">hide the question</option>
                        <option value="skip">skip it</option>
                        {dest.whenUnused === "disable" && <option value="disable">show it disabled (not supported — shown normally)</option>}
                        <option value="blank">clear the answer</option>
                        <option value="do_not_instantiate">do not create it</option>
                      </select>
                    </label>
                    <button className="btn small danger" onClick={() => setLf(i, (x) => { x.destinations.splice(di, 1); })}>×</button>
                  </div>
                ))}
                <button className="btn small" onClick={() => setLf(i, (x) => { x.destinations.push({ questionId: "", write: "answer" }); })}>
                  + where the result goes
                </button>

                {/* ---------------------------------------- run condition */}
                <div className="flabel" style={{ marginTop: 12 }}>
                  Run this List Fill only when — {lf.runWhen ? conditionToText(lf.runWhen as never, s.def) : "always"}
                </div>
                <ConditionEditor value={(lf.runWhen ?? { type: "group", op: "and", children: [] }) as never}
                  workspace={{ title: "List Fill — run only when", subject: lf.name ?? lf.id, description: "Run this List Fill for a respondent only when the following condition is met:" }}
                  onChange={(when) => setLf(i, (x) => {
                    const empty = (when as any)?.type === "group" && !(when as any).children?.length;
                    x.runWhen = empty ? undefined : when;
                  })} />

                {/* ---------------------------------------- variables */}
                <div className="flabel" style={{ marginTop: 12 }}>Data it creates (for analysis and piping)</div>
                <div className="qs-chips">
                  {listFillVariableNames(lf).slice(0, 24).map((v) => (
                    <span key={v.name} className="chip mono" style={{ fontSize: 11.5 }}>{v.name}</span>
                  ))}
                </div>

                {/* ---------------------------------------- simulator */}
                <div className="flabel" style={{ marginTop: 14 }}>Try it</div>
                <p className="muted" style={{ fontSize: 12.5, marginTop: 0 }}>
                  Runs the real allocation engine against the {env === "TEST" ? "test" : "live"} counters shown above.
                  Nothing is written and no slot is claimed.
                </p>
                {lf.source.kind === "question" && (
                  <div className="qs-chips" style={{ marginBottom: 8 }}>
                    {srcOpts.map((o) => {
                      const qid = (lf.source as { questionId: string }).questionId;
                      const picked = (simAnswers[qid] ?? []).includes(o.code);
                      return (
                        <label key={o.code} className={`chip qs-chip-check ${picked ? "on" : ""}`}>
                          <input type="checkbox" checked={picked}
                            data-testid={`lf-sim-pick-${lf.id}-${o.code}`}
                            onChange={(e) => setSimAnswers((prev) => {
                              const cur = prev[qid] ?? [];
                              return { ...prev, [qid]: e.target.checked ? [...cur, o.code] : cur.filter((c) => c !== o.code) };
                            })} /> {o.code}
                        </label>
                      );
                    })}
                  </div>
                )}
                <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                  <button className="btn small primary" data-testid={`lf-sim-one-${lf.id}`} onClick={() => simulateOne(lf)}>
                    Simulate one respondent
                  </button>
                  <label className="row" style={{ gap: 4 }}>
                    <CountInput width={70} allowEmpty={false} value={simDraws} onChange={(v) => setSimDraws(Math.max(1, v ?? 1))} />
                    <button className="btn small" data-testid={`lf-sim-many-${lf.id}`} onClick={() => simulateMany(lf)}>
                      Simulate {simDraws} respondents
                    </button>
                  </label>
                </div>

                {sim?.listFillId === lf.id && sim.kind === "one" && (
                  <div className="card" style={{ padding: 10, marginTop: 8 }} data-testid={`lf-trace-${lf.id}`}>
                    <div className="row"><strong style={{ fontSize: 13 }}>{sim.trace.reason}</strong></div>
                    {sim.trace.note && <div className="warn" style={{ fontSize: 12.5 }} data-testid="lf-sim-note">{sim.trace.note}</div>}
                    <table className="grid" style={{ marginTop: 8 }}>
                      <thead><tr><th>option</th><th>priority</th><th>allocated</th><th>left</th><th>outcome</th></tr></thead>
                      <tbody>
                        {sim.trace.options.map((o) => (
                          <tr key={o.code} data-code={o.code} data-position={o.position ?? ""}>
                            <td className="mono">{o.code}</td>
                            <td className="mono">{o.priority ?? "—"}</td>
                            <td className="mono">{o.current}</td>
                            <td className="mono">{o.remaining === null ? "∞" : o.remaining}</td>
                            <td style={{ fontSize: 12.5 }}>
                              {o.position != null
                                ? <span className="chip on">item {o.position}{o.selectedBy ? ` — ${o.selectedBy}` : ""}</span>
                                : <span className="muted">{explainRejection(o)}</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="flabel" style={{ marginTop: 8 }}>every decision, in order</div>
                    <ol className="muted" style={{ fontSize: 12.5, marginTop: 0, paddingLeft: 18 }}>
                      {sim.trace.steps.map((line, li) => <li key={li}>{line}</li>)}
                    </ol>
                  </div>
                )}

                {sim?.listFillId === lf.id && sim.kind === "many" && (
                  <div className="card" style={{ padding: 10, marginTop: 8 }} data-testid={`lf-sim-result-${lf.id}`}>
                    <div style={{ fontSize: 13, marginBottom: 6 }}>
                      {sim.draws} respondents, starting from the counts above.
                      {sim.empty > 0 && <> <strong>{sim.empty}</strong> would get nothing — every option was full.</>}
                    </div>
                    <table className="grid">
                      <thead><tr><th>option</th><th>would end at</th><th>gained</th></tr></thead>
                      <tbody>
                        {Object.entries(sim.counts).sort((a, b) => b[1] - a[1]).map(([code, n]) => (
                          <tr key={code} data-code={code}>
                            <td className="mono">{code}</td>
                            <td className="mono">{n}</td>
                            <td className="mono">+{n - (counts[lf.id]?.[code] ?? 0)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
            </>)}
          </div>
        );
      })}

      <button className="btn" data-testid="lf-add" onClick={() => {
        const id = uid("listfill");
        setMode(id, "visual");   // a new list starts in the visual builder, and is remembered there
        s.update((d) => {
          d.listFills.push({
            id,
            name: `LF${d.listFills.length + 1}`,
            enabled: true,
            source: { kind: "static", items: [] },
            selection: {
              count: { kind: "fixed", n: 1 }, method: "highest_priority", equalPriority: "random",
              afterTarget: "reduce_priority", afterMaximum: "next_priority", fallback: "random_eligible",
              weighted: false, allowDuplicates: false, fillToCount: true,
            },
            tracking: { sampleLevel: true, respectQuotas: false, quotaIds: [], separateTestCounts: true, countOnCompleteOnly: false },
            options: [], destinations: [], storeTrace: false,
          } as never);
        }); }}>
        + List Fill
      </button>
    </div>
  );
}
