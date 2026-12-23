"use client";
import React from "react";
import {
  addDimension, addValue, changeValue, enforceQuota, filterRows, includeRows, matrixSources, matrixTotals, matrixWarnings, quotaCellRow, quotaFullSetting, quotaMatrix,
  QUOTA_STATE_LABEL, removeDimension, setLimits, setQuotaFullAction, setValueOn, setValuesOn, sortRows, applyCountBlock, parseCountBlock, sharesOf, spreadOver, spreadTotal, tableRows, withoutDismissed,
  type MatrixDim, type MatrixEdit, type MatrixLayout, type MatrixRow, type MatrixSource, type MatrixTable, type MatrixValue, type RowSort, type StepInput, type VisualStep,
} from "@rescript/engine";
import type { Quota, QuotaCell } from "@rescript/schema";
import { CountInput } from "./CountInput";
import { useStudio, uid } from "./store";
import { conditionToText } from "./ConditionBuilder";

/**
 * THE VISUAL QUOTA BUILDER (reworked 2026-12-24): a quota as a spreadsheet of combinations.
 *
 * Pick a question and every answer is a row. Pick another and every combination is a row. Tick the rows that are
 * wanted and type a count in each. Nobody writes a condition.
 *
 * Nothing is stored for this screen. The table is worked out from the quota's cells (`quotaMatrix`, engine): a row
 * is ticked exactly when a cell with that condition exists, and ticking writes an ordinary cell. So Advanced
 * logic, the dashboard and the runtime read the same thing, and a cell this screen cannot read is listed apart and
 * never rewritten. What the screen remembers while it is open (an answer kept in the table with no ticked row;
 * the name and count of a row before it was unticked) lives in this component and nowhere else.
 */

const PAGE = 50;
/** a row's status in the researcher's words; the element's data-state keeps the engine's value */
const STATE_WORD: Record<string, string> = { FULL: "Full", NEAR_FULL: "Nearly full", ACTIVE: "Open", UNLIMITED: "No limit" };
const KIND_WORD: Record<string, string> = { single: "one answer", multi: "several answers", number: "number", date: "date", text: "text", grid: "grid", gridnum: "number fields" };
const FROM_WORD = { question: "Questions", embedded: "Hidden values", calculation: "Calculated values" } as const;
const OPS = [
  { v: "gte", label: "≥ at least" }, { v: "gt", label: "> greater than" }, { v: "lte", label: "≤ at most" }, { v: "lt", label: "< less than" }, { v: "eq", label: "= equal to" }, { v: "between", label: "between" },
] as const;
type Op = (typeof OPS)[number]["v"];
interface TableUi { search: string; show: "all" | "included" | "excluded"; pick: Record<string, string[]>; sort: RowSort; dir: "asc" | "desc"; page: number; /** unset: the cross-tab when the table has two axes, the rows otherwise */ view?: "list" | "grid"; bulk: string }
const freshUi = (): TableUi => ({ search: "", show: "all", pick: {}, sort: "table", dir: "asc", page: 0, bulk: "" });

export function QuotaMatrixBuilder({ quota, quotaIndex, counts, layout, onLayout, dismissed, onDismiss, onRestoreNotes, onOpenAdvanced }: {
  quota: Quota; quotaIndex: number; counts: Record<string, number>;
  /** the table's shape as it was left on this browser (which answers are kept in it); the caller keeps it */
  layout: MatrixLayout; onLayout: (next: MatrixLayout) => void;
  dismissed: string[]; onDismiss: (text: string) => void; onRestoreNotes: () => void; onOpenAdvanced: () => void;
}) {
  const s = useStudio();
  const def = s.def;
  const remembered = React.useRef(new Map<string, QuotaCell>());
  const [ui, setUi] = React.useState<Record<string, TableUi>>({});
  const [note, setNote] = React.useState<{ text: string; ok: boolean } | null>(null);
  /** a question whose values are written, chosen but not yet given its first condition */
  const [pending, setPending] = React.useState<{ tableId: string | null; source: string } | null>(null);

  const sources = React.useMemo(() => matrixSources(def), [def]);
  const matrix = React.useMemo(() => quotaMatrix(quota, def, layout), [quota, def, layout]);
  const o = { quotaId: quota.id, limit: 50, remembered: remembered.current };
  const uiOf = (id: string) => ui[id] ?? freshUi();
  const patchUi = (id: string, p: Partial<TableUi>) => setUi((u) => ({ ...u, [id]: { ...(u[id] ?? freshUi()), ...p } }));

  /** carry out an edit: write the cells, remember what was unticked, keep the table's shape for this visit */
  const run = (label: string, table: MatrixTable | null, r: MatrixEdit, said?: (r: Extract<MatrixEdit, { ok: true }>) => string | null) => {
    if (!r.ok) { setNote({ text: r.error, ok: false }); return false; }
    for (const [k, c] of r.gone) remembered.current.set(k, c);
    s.labelNextEdit?.(label);
    s.update((d) => { d.quotas[quotaIndex].cells = r.cells as never; });
    {
      /* every table on screen keeps its shape, not only the one edited: a table that has only ever been looked at has no stored shape yet */
      const id = (t: { dims: { key: string }[] }) => t.dims.map((x) => x.key).sort().join("|");
      const shape = (t: MatrixTable) => ({ dims: t.dims.map((d) => ({ key: d.key, on: d.values.filter((v) => v.on).map((v) => v.key), extra: d.values.filter((v) => !v.own).map((v) => v.step) })) });
      const next = matrix.tables.filter((t) => t.id !== table?.id && (!r.layout || t.id !== id(r.layout))).map(shape);
      const at = table ? matrix.tables.findIndex((t) => t.id === table.id) : -1;
      if (r.layout) next.splice(at >= 0 ? Math.min(at, next.length) : next.length, 0, r.layout);
      onLayout({ tables: next });
    }
    const text = said ? said(r) : null;
    setNote(text ? { text, ok: true } : null);
    return true;
  };
  const fromZero = " New cells start counting from zero: use Recount from data to fill them from the responses already collected.";

  const pick = (tableId: string | null, key: string) => {
    const src = sources.usable.find((x) => x.key === key);
    if (!src) return;
    const table = tableId ? matrix.tables.find((t) => t.id === tableId) ?? null : null;
    if (!src.listed) { setNote(null); setPending({ tableId, source: key }); return; }
    run("add quota question", table, addDimension(quota.cells, def, table, key, o), (r) => (table ? `${src.code} added: every ticked row is split by its ${src.type === "grid" ? "rows and answers" : "answers"} (${r.added} rows).${r.removed ? fromZero : ""}` : `${src.code} added: ${r.added} row${r.added === 1 ? "" : "s"}, all ticked. Untick what you do not want and type the counts.`));
  };

  const sourceSelect = (tableId: string | null, used: Set<string>, label: string, testid: string) => (
    <select className="select qm-add" data-testid={testid} aria-label={label} value="" onChange={(e) => { if (e.target.value) pick(tableId, e.target.value); }}>
      <option value="">{label}</option>
      {(["question", "embedded", "calculation"] as const).map((from) => {
        const list = sources.usable.filter((x) => x.from === from && !used.has(x.key));
        return list.length ? <optgroup key={from} label={FROM_WORD[from]}>{list.map((x) => <option key={x.key} value={x.key}>{x.code} — {x.text.slice(0, 60)} ({KIND_WORD[x.type]})</option>)}</optgroup> : null;
      })}
    </select>
  );

  const setCell = (id: string, change: (c: QuotaCell) => void) => s.update((d) => { const c = d.quotas[quotaIndex].cells.find((x) => x.id === id); if (c) change(c as QuotaCell); });
  const progress = (cell: QuotaCell) => quotaCellRow(def, quota, cell, { [quota.id]: counts });

  const full = quotaFullSetting(def, quota.id);

  /* ---------------------------------------------------------------- one table */
  const renderTable = (table: MatrixTable, ti: number) => {
    const u = uiOf(table.id);
    const all = tableRows(table);
    const shown = sortRows(filterRows(all, table, u), u.sort, u.dir, counts);
    const pages = Math.max(1, Math.ceil(shown.length / PAGE));
    const page = Math.min(u.page, pages - 1);
    const slice = shown.slice(page * PAGE, page * PAGE + PAGE);
    const totals = matrixTotals(table, counts);
    const shownIncluded = shown.filter((r) => r.cell);
    const warnings = withoutDismissed(matrixWarnings(table, def), dismissed);
    const twoAxes = gridAxes(table);
    /* two questions (or one grid) are shown as the grid they are, a count in every box; anything else as rows */
    const view: "list" | "grid" = u.view ?? (twoAxes ? "grid" : "list");
    const setCells = (label: string, next: QuotaCell[], said: string) => { s.labelNextEdit?.(label); s.update((d) => { d.quotas[quotaIndex].cells = next as never; }); setNote({ text: said, ok: true }); };
    /* counts copied from a spreadsheet, pasted onto a box: the block lands from that box, right and down */
    const paste = (grid: (string | null)[][], at: { row: number; col: number }) => (e: React.ClipboardEvent) => {
      const text = e.clipboardData.getData("text/plain");
      const block = parseCountBlock(text);
      const numbers = block.flat().filter((n) => n !== null).length;
      if (numbers < 2 && !/[\t\n]/.test(text.trim())) return;   // one number: an ordinary paste into the box
      e.preventDefault();
      const r = applyCountBlock(quota.cells, grid, block, at);
      if (!r.set) { setNote({ text: "Nothing in what was pasted is a count for a box in this table.", ok: false }); return; }
      setCells("paste quota counts", r.cells, `Pasted ${r.set} count${r.set === 1 ? "" : "s"}.${r.skipped ? ` ${r.skipped} number${r.skipped === 1 ? "" : "s"} fell on a box that is not in the quota (or past the edge) and ${r.skipped === 1 ? "was" : "were"} not used.` : ""}`);
    };
    const head = (key: RowSort, text: string, cls = "") => (
      <th className={cls} aria-sort={u.sort === key ? (u.dir === "asc" ? "ascending" : "descending") : "none"}>
        <button className="qm-sort" data-testid={`qm-sort-${key}`} onClick={() => patchUi(table.id, { sort: key, dir: u.sort === key && u.dir === "asc" ? "desc" : "asc", page: 0 })}>{text}{u.sort === key ? (u.dir === "asc" ? " ▲" : " ▼") : ""}</button>
      </th>
    );
    const include = (rows: MatrixRow[], on: boolean, label: string) => run(label, table, includeRows(quota.cells, def, table, rows.map((r) => r.key), on, o), (r) => (rows.length > 1 ? `${on ? `${r.added} row${r.added === 1 ? "" : "s"} ticked` : `${r.removed} row${r.removed === 1 ? "" : "s"} unticked`}.` : null));

    return (
      <div key={table.id} className="qm-table" data-testid="qm-table" data-table={table.dims.map((d) => d.code).join("x")}>
        {matrix.tables.length > 1 && <div className="flabel">Table {ti + 1} · {table.dims.map((d) => d.code).join(" × ")}</div>}
        <p className="qm-summary" data-testid="qm-summary">
          <strong>{totals.target}{totals.unlimited ? "+" : ""} completes</strong> across {totals.included} of {totals.rows} combination{totals.rows === 1 ? "" : "s"} of {table.dims.map((d) => d.text || d.code).join(" × ")}.
          {totals.completed > 0 && <> {totals.completed} collected so far{totals.full ? `, ${totals.full} cell${totals.full === 1 ? "" : "s"} full` : ""}.</>}
          {totals.unlimited > 0 && <> {totals.unlimited} cell{totals.unlimited === 1 ? " has" : "s have"} no limit.</>}
        </p>

        {/* ---- the questions of this table, and their answers */}
        <div className="qm-dims">
          {table.dims.map((d) => <DimPanel key={d.key} dim={d} source={sources.usable.find((x) => x.key === d.key)}
            onToggle={(v, on) => run(on ? "restore quota answer" : "remove quota answer", table, setValueOn(quota.cells, def, table, d.key, v.key, on, o), (r) => (on ? `${v.label} is back: ${r.added} row${r.added === 1 ? "" : "s"}, ticked.` : `${v.label} taken out of the table${r.removed ? `: ${r.removed} cell${r.removed === 1 ? "" : "s"} removed` : ""}.`))}
            onAdd={(input) => run("add quota condition", table, addValue(quota.cells, def, table, d.key, input, o), (r) => `Added: ${r.added} row${r.added === 1 ? "" : "s"}, ticked.`)}
            onChange={(v, input) => run("change quota condition", table, changeValue(quota.cells, def, table, d.key, v.key, input, o), (r) => (r.added ? `Changed.${fromZero}` : null))}
            onMany={(keys, on) => run(on ? "select quota answers" : "clear quota answers", table, setValuesOn(quota.cells, def, table, d.key, keys, on, o), (r) => (on ? `${d.code}: ${keys.length} answer${keys.length === 1 ? "" : "s"} selected (${r.added} row${r.added === 1 ? "" : "s"} added, ticked).` : `${d.code}: all answers cleared${r.removed ? ` (${r.removed} cell${r.removed === 1 ? "" : "s"} removed)` : ""}. Tick the ones you want.`))}
            onRemove={() => run("remove quota question", table, removeDimension(quota.cells, def, table, d.key, o), (r) => (table.dims.length > 1 ? `${d.code} taken out: rows that differed only by it are now one row each, with their counts added.${r.added ? fromZero : ""}` : `${d.code} taken out.`))} />)}
          <div className="qm-cross">
            {sourceSelect(table.id, new Set(table.dims.map((d) => d.key)), "＋ Cross with another question…", "qm-cross")}
            {pending?.tableId === table.id && <PendingForm source={sources.usable.find((x) => x.key === pending.source)!} onCancel={() => setPending(null)}
              onAdd={(input) => { if (run("add quota question", table, addDimension(quota.cells, def, table, pending.source, o, [input]), (r) => `Added: every ticked row is now split by it.${r.removed ? fromZero : ""}`)) setPending(null); }} />}
          </div>
        </div>

        <PlanPanel key={`${table.id}:${table.dims.map((d) => d.values.filter((v) => v.on).map((v) => v.key).join(",")).join("|")}`} table={table} total={totals.target}
          onApply={(total, shares) => { const r = spreadTotal(quota.cells, table, total, shares); setCells("fill quota counts", r.cells, `Counts filled: ${r.total} across ${r.set} ticked row${r.set === 1 ? "" : "s"}.`); }} />

        {/* ---- the toolbar: find rows, then act on the rows found. Hidden for a small table, where there is nothing to find */}
        {(all.length > 6 || u.search !== "" || u.show !== "all") && <div className="qm-tools" data-testid="qm-tools">
          <input className="input qm-search" placeholder="Search rows" aria-label="Search rows" data-testid="qm-search" value={u.search} onChange={(e) => patchUi(table.id, { search: e.target.value, page: 0 })} />
          <select className="select" aria-label="Which rows to show" data-testid="qm-show" value={u.show} onChange={(e) => patchUi(table.id, { show: e.target.value as TableUi["show"], page: 0 })}>
            <option value="all">All rows</option><option value="included">Ticked rows</option><option value="excluded">Unticked rows</option>
          </select>
          {table.dims.length > 1 && table.dims.map((d) => <PickFilter key={d.key} dim={d} picked={u.pick[d.key] ?? []} onPick={(keys) => patchUi(table.id, { pick: { ...u.pick, [d.key]: keys }, page: 0 })} />)}
        </div>}
        <div className="qm-bulk" data-testid="qm-bulk">
          {twoAxes && (
            <span className="qm-views" role="tablist" aria-label="How to show the table">
              {(["grid", "list"] as const).map((v) => <button key={v} role="tab" aria-selected={view === v} className={`btn small ${view === v ? "primary" : ""}`} data-testid={`qm-view-${v}`} onClick={() => patchUi(table.id, { view: v })}>{v === "list" ? "Rows" : "Cross-tab"}</button>)}
            </span>
          )}
          <span className="muted" data-testid="qm-shown">{shown.length === all.length ? `${all.length} row${all.length === 1 ? "" : "s"}` : `${shown.length} of ${all.length} rows shown`} · {shownIncluded.length} ticked</span>
          <span className="muted qm-paste-hint">Counts can be pasted from Excel onto any count box.</span>
          <button className="btn small" data-testid="qm-include-shown" disabled={shownIncluded.length === shown.length} onClick={() => include(shown.filter((r) => !r.cell), true, "tick quota rows")}>Tick all {shown.length === all.length ? "" : "shown"}</button>
          <button className="btn small" data-testid="qm-exclude-shown" disabled={!shownIncluded.length} onClick={() => include(shownIncluded, false, "untick quota rows")}>Untick all {shown.length === all.length ? "" : "shown"}</button>
          <label className="qm-bulk-count">Set count
            <input className="input" style={{ width: 84 }} type="number" min={0} inputMode="numeric" data-testid="qm-bulk-count" value={u.bulk} onChange={(e) => patchUi(table.id, { bulk: e.target.value })} />
          </label>
          <button className="btn small primary" data-testid="qm-bulk-apply" disabled={u.bulk.trim() === "" || !shownIncluded.length}
            onClick={() => { s.labelNextEdit?.("set quota counts"); const ids = shownIncluded.map((r) => r.cell!.id); s.update((d) => { d.quotas[quotaIndex].cells = setLimits(d.quotas[quotaIndex].cells as never, ids, Number(u.bulk)) as never; }); setNote({ text: `Count set to ${Math.max(0, Math.floor(Number(u.bulk)))} on ${ids.length} row${ids.length === 1 ? "" : "s"}.`, ok: true }); }}>
            Apply to {shownIncluded.length} ticked row{shownIncluded.length === 1 ? "" : "s"}{shown.length === all.length ? "" : " shown"}
          </button>
        </div>

        {/* ---- the rows */}
        {view === "grid" && twoAxes ? (
          <CrossTab axes={twoAxes} table={table} counts={counts} onInclude={(row, on) => include([row], on, on ? "tick quota row" : "untick quota row")} onLimit={(id, v) => setCell(id, (c) => { c.limit = v; })}
            onPaste={paste} onSpread={(ids, total, what) => setCells("set quota total", spreadOver(quota.cells, ids, total), `${what} set to ${Math.max(0, Math.round(total))}: its ${ids.length} cell${ids.length === 1 ? "" : "s"} keep their proportions.`)} />
        ) : (
          <div className="table-wrap qm-wrap">
            <table className="qm-grid" data-testid="qm-rows">
              <thead><tr>
                <th className="qm-c-inc">Include</th>
                {table.dims.map((d) => <th key={d.key} title={d.text}>{d.code} <span className="muted">{d.text.slice(0, 28)}</span></th>)}
                {head("name", "Quota name")}{head("target", "Count", "num")}{head("completed", "Completed", "num")}{head("remaining", "Remaining", "num")}{head("progress", "Progress")}<th>Status</th>
              </tr></thead>
              <tbody>
                {slice.map((row) => {
                  const cell = row.cell;
                  const p = cell ? progress(cell) : null;
                  return (
                    <tr key={row.key} data-testid="qm-row" data-row={row.labels.join(" · ")} data-included={cell ? "1" : "0"} className={cell ? "" : "off"}>
                      <td className="qm-c-inc"><input type="checkbox" data-testid="qm-include" aria-label={`Include ${row.labels.join(", ")}`} checked={!!cell} onChange={(e) => include([row], e.target.checked, e.target.checked ? "tick quota row" : "untick quota row")} /></td>
                      {row.labels.map((l, i) => <td key={i} className="qm-c-val">{l}</td>)}
                      {cell && p ? (
                        <>
                          <td><input className="input qm-name" data-testid="qm-name" aria-label="Quota name" value={cell.label} onChange={(e) => setCell(cell.id, (c) => { c.label = e.target.value; })} /></td>
                          <td className="num"><CountInput width={78} allowEmpty={false} value={cell.limit} data-testid="qm-count" onChange={(v) => setCell(cell.id, (c) => { c.limit = v ?? 0; })}
                            onPaste={paste(shown.map((x) => [x.cell?.id ?? null]), { row: shown.indexOf(row), col: 0 })} />{cell.limitType === "percent" && <span className="muted"> %</span>}</td>
                          <td className="num mono" data-testid="qm-done">{p.current}</td>
                          <td className="num mono" data-testid="qm-left">{p.remainingToMaximum ?? "∞"}</td>
                          <td className="qm-c-bar"><div className="qbar"><div className={p.state === "FULL" ? "full" : ""} style={{ width: `${Math.min(100, p.pct ?? 0)}%` }} /></div><span className="mono muted" data-testid="qm-pct">{p.pct === null ? "no limit" : `${Math.round(p.pct)}%`}</span></td>
                          <td><span className={`chip qm-state ${p.state === "FULL" ? "warn" : p.state === "NEAR_FULL" ? "warn" : p.state === "ACTIVE" ? "on" : ""}`} data-testid="qm-state" data-state={p.state}>{STATE_WORD[p.state] ?? QUOTA_STATE_LABEL[p.state]}</span></td>
                        </>
                      ) : <td colSpan={6} className="muted qm-out">not in the quota</td>}
                    </tr>
                  );
                })}
                {!slice.length && <tr><td colSpan={table.dims.length + 7} className="muted">No row matches.</td></tr>}
              </tbody>
              <tfoot><tr data-testid="qm-totals">
                <td colSpan={table.dims.length + 2}>{totals.included} of {totals.rows} combinations in the quota</td>
                <td className="num mono">{totals.target}{totals.unlimited ? ` + ${totals.unlimited} without a limit` : ""}</td><td className="num mono">{totals.completed}</td><td className="num mono">{Math.max(0, totals.target - totals.completed)}</td>
                <td colSpan={2}>{totals.full ? `${totals.full} full` : ""}</td>
              </tr></tfoot>
            </table>
          </div>
        )}
        {view !== "grid" && pages > 1 && (
          <div className="qm-pages" data-testid="qm-pages">
            <button className="btn small" data-testid="qm-prev" disabled={page === 0} onClick={() => patchUi(table.id, { page: page - 1 })}>← Previous</button>
            <span className="muted">Rows {page * PAGE + 1}–{Math.min(shown.length, page * PAGE + PAGE)} of {shown.length}</span>
            <button className="btn small" data-testid="qm-next" disabled={page >= pages - 1} onClick={() => patchUi(table.id, { page: page + 1 })}>Next →</button>
          </div>
        )}

        {warnings.length > 0 && (
          <div className="qv-warnings" data-testid="qm-warnings">
            <div className="flabel">Worth checking before fieldwork</div>
            <ul>{warnings.map((w) => <li key={w.text} data-kind={w.kind}><span>{w.text}</span><button className="btn small" data-testid="qm-dismiss" onClick={() => onDismiss(w.text)}>This is intended</button></li>)}</ul>
          </div>
        )}
      </div>
    );
  };

  const hiddenNotes = matrix.tables.reduce((n, t) => n + matrixWarnings(t, def).filter((w) => dismissed.includes(w.text)).length, 0);
  const plainCell = (cell: QuotaCell, kind: "everyone" | "advanced") => {
    const p = progress(cell);
    return (
      <div key={cell.id} className="qm-other" data-testid={kind === "advanced" ? "qm-advanced-cell" : "qm-everyone-cell"}>
        <input className="input qm-name" aria-label="Quota name" value={cell.label} onChange={(e) => setCell(cell.id, (c) => { c.label = e.target.value; })} />
        <label className="qm-bulk-count">count <CountInput width={78} allowEmpty={false} value={cell.limit} onChange={(v) => setCell(cell.id, (c) => { c.limit = v ?? 0; })} /></label>
        <span className="mono muted">{p.current}/{p.maximum || "∞"}</span>
        <span className="qm-other-when">{kind === "everyone" ? "counts every respondent (no condition)" : `counts when: ${conditionToText(cell.when, def)}`}</span>
        <span className="grow" />
        {kind === "advanced" && <button className="btn small" data-testid="qm-open-advanced" onClick={onOpenAdvanced}>Edit in Advanced Logic</button>}
        {kind === "everyone" && <button className="btn small danger" aria-label="Remove this cell" onClick={() => s.update((d) => { d.quotas[quotaIndex].cells = d.quotas[quotaIndex].cells.filter((c) => c.id !== cell.id); })}>×</button>}
      </div>
    );
  };

  return (
    <div className="qm" data-testid="quota-matrix">
      {note && <div className={`chip ${note.ok ? "on" : "warn"} qd-note`} data-testid="qm-note" role="status">{note.text}</div>}

      {!matrix.tables.length && (
        <div className="qm-start" data-testid="qm-start">
          <strong>Which question is this quota on?</strong>
          <span className="muted">Pick one and every answer becomes a row with a count. Pick more and every combination does. You only tick the rows you want.</span>
          {sourceSelect(null, new Set(), "Choose a question or value…", "qm-start-select")}
          {pending?.tableId === null && <PendingForm source={sources.usable.find((x) => x.key === pending.source)!} onCancel={() => setPending(null)}
            onAdd={(input) => { if (run("add quota question", null, addDimension(quota.cells, def, null, pending.source, o, [input]), () => "Added. Add more conditions under the question; each is a row.")) setPending(null); }} />}
          {sources.unusable.length > 0 && <details className="qm-unusable"><summary>{sources.unusable.length} question{sources.unusable.length === 1 ? "" : "s"} cannot be used here</summary><ul data-testid="qm-unusable">{sources.unusable.map((x) => <li key={x.key}><strong>{x.code}</strong>: {x.why}. Write that cell in Advanced Logic.</li>)}</ul></details>}
        </div>
      )}

      {matrix.tables.map(renderTable)}

      {matrix.tables.length > 0 && (
        <details className="qm-more">
          <summary>Add a separate table to this quota</summary>
          <p className="muted">For cells on a different question that should not be crossed with the table above (for example an extra cell on Region alone). To cross questions, use “Cross with another question” in the table.</p>
          {sourceSelect(null, new Set(), "Start a separate table on…", "qm-new-table")}
          {pending?.tableId === null && <PendingForm source={sources.usable.find((x) => x.key === pending.source)!} onCancel={() => setPending(null)}
            onAdd={(input) => { if (run("add quota question", null, addDimension(quota.cells, def, null, pending.source, o, [input]), () => "Added as a separate table.")) setPending(null); }} />}
        </details>
      )}

      {matrix.everyone.length > 0 && <div className="qm-others" data-testid="qm-everyone"><div className="flabel">Cells with no condition yet ({matrix.everyone.length})</div>{matrix.everyone.map((c) => plainCell(c, "everyone"))}</div>}
      {matrix.advanced.length > 0 && (
        <div className="qm-others" data-testid="qm-advanced">
          <div className="flabel">Written in Advanced Logic ({matrix.advanced.length})</div>
          <p className="muted" style={{ fontSize: 12.5, margin: "0 0 6px" }}>{matrix.advanced.length === 1 ? "This cell has" : "These cells have"} a condition that is not a combination of answers (an OR across questions, a NOT around a group, a comparison with another question, or the same combination twice). {matrix.advanced.length === 1 ? "It is" : "They are"} kept exactly as written and counted as before.</p>
          {matrix.advanced.map((c) => plainCell(c, "advanced"))}
        </div>
      )}
      {hiddenNotes > 0 && <div className="muted qv-hidden-notes" data-testid="qm-hidden-notes">{hiddenNotes} note{hiddenNotes === 1 ? "" : "s"} set aside on this browser. <button className="btn small" data-testid="qm-restore-notes" onClick={onRestoreNotes}>Show {hiddenNotes === 1 ? "it" : "them"} again</button></div>}

      {/* ---- what happens when a cell is full */}
      {full && quota.cells.length > 0 && (
        <div className="qm-full" data-testid="qm-full">
          <div className="flabel">When a cell of this quota is full</div>
          <div className="qm-full-row">
            <select className="select" style={{ width: 290 }} data-testid="qm-full-kind" aria-label="What happens to the next respondent who falls in a full cell" value={full.kind}
              onChange={(e) => { s.labelNextEdit?.("quota full action"); s.update((d) => { setQuotaFullAction(d as never, quota.id, { kind: e.target.value as never, url: full.url }); }); }}>
              <option value="terminate">End the survey for that respondent</option>
              <option value="redirect">Send that respondent to a link</option>
              <option value="flag">Let them continue, marked “over quota”</option>
              <option value="warn">Let them continue, marked (warning only)</option>
            </select>
            {full.kind === "redirect" && (
              <input className="input" style={{ flex: "1 1 280px" }} placeholder="https://… the link to send them to" aria-label="Link for over-quota respondents" data-testid="qm-full-url" value={full.url}
                onChange={(e) => s.update((d) => { setQuotaFullAction(d as never, quota.id, { kind: "redirect", url: e.target.value }); })} />
            )}
          </div>
          {full.kind === "redirect" && !/^https?:\/\/\S+/.test(full.url) && <div className="chip warn qd-note" data-testid="qm-full-url-missing">Give the full link, starting with https://. Without it the respondent is simply ended.</div>}
          <div className="qm-full-where" data-testid="qm-full-where">
            {full.soft ? <span>This quota is <strong>soft</strong>: it never stops anyone, whatever is chosen here. Change it to hard at the top to enforce it.</span>
              : full.checks.length ? <span>Checked in the survey flow in {full.checks.length} place{full.checks.length === 1 ? "" : "s"}: a respondent is stopped as soon as they reach it and fall in a full cell.{full.checks.some((c) => c.shared) ? " One check is shared with other quotas; its action is changed in the Survey Flow, not here." : ""}</span>
              : full.enforced ? <span>Used by a List Fill, which will not give an item that would break it. It is not checked in the survey flow.</span>
              : <><span className="warn"><strong>Not checked anywhere yet.</strong> The quota counts, but nobody is stopped.</span>
                <button className="btn small primary" data-testid="qm-enforce" onClick={() => { s.labelNextEdit?.("add quota check"); s.update((d) => { enforceQuota(d as never, quota.id, uid); }); setNote({ text: "A quota check was added to the survey flow, after the last question this quota reads.", ok: true }); }}>Check it in the survey, after the last question it reads</button></>}
          </div>
          <div className="qm-full-who" data-testid="qm-full-who">
            <div className="flabel">Who that applies to</div>
            <ul>
              {(() => { const n = (def.exitRules ?? []).filter((r) => r.enabled !== false && (!r.outcomes?.length || r.outcomes.includes("quota_full")) && (!r.quotaIds?.length || r.quotaIds.includes(quota.id))).length; return n ? <li data-testid="qm-full-rules"><strong>{n} redirect rule{n === 1 ? "" : "s"}</strong> for “Quota full” {n === 1 ? "is" : "are"} read first (Exit Redirects). A respondent a rule applies to goes to that rule&apos;s link.</li> : null; })()}
              {(def.panels ?? []).filter((p) => p.enabled !== false).map((p) => <li key={p.key} data-testid="qm-full-vendor">Respondents from <strong>{p.label}</strong> {p.redirects?.quota_full ? "leave by that vendor's own quota-full link, not by the action above." : "have no quota-full link from that vendor, so the action above applies to them."}</li>)}
              <li>{(def.panels ?? []).some((p) => p.enabled !== false) || (def.exitRules ?? []).length ? "Everyone else" : "Every respondent who falls in a full cell"}: the action above.</li>
            </ul>
            <div className="muted">To send different respondents to different links when a quota is full (or at any other end), add rules in <strong>Exit Redirects</strong>.</div>
          </div>
          <div className="muted qm-full-note">One action applies to every cell of the quota. A respondent who did not answer one of the questions falls in no row and is never stopped by it.</div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ a question's answers: minus to take out, plus to put back */

function DimPanel({ dim, source, onToggle, onMany, onAdd, onChange, onRemove }: {
  dim: MatrixDim; source?: MatrixSource;
  onToggle: (v: MatrixValue, on: boolean) => void; onMany: (keys: string[], on: boolean) => void; onAdd: (input: StepInput) => void; onChange: (v: MatrixValue, input: StepInput) => void; onRemove: () => void;
}) {
  const [editing, setEditing] = React.useState<string | null>(null);
  const on = dim.values.filter((v) => v.on).length;
  const noun = dim.listed ? "answers" : "conditions";
  return (
    <details className="qm-dim" data-testid="qm-dim" data-dim={dim.code} open>
      <summary><strong>{dim.code}</strong> <span className="qm-dim-text">{dim.text}</span> <span className="muted" data-testid="qm-dim-count">{on} of {dim.values.length} {noun} selected</span>
        <button className="btn small danger qm-dim-remove" data-testid="qm-dim-remove" aria-label={`Take ${dim.code} out of the table`} onClick={(e) => { e.preventDefault(); onRemove(); }}>× question</button></summary>
      {/* every answer is its own checkbox: any number can be ticked, and ticking one never unticks another */}
      <div className="qm-values" role="group" aria-label={`${noun} of ${dim.code} to use in this quota`}>
        <span className="qm-allnone">
          <button className="btn small" data-testid="qm-select-all" disabled={on === dim.values.length} onClick={() => onMany(dim.values.filter((v) => !v.on).map((v) => v.key), true)}>Select all</button>
          <button className="btn small" data-testid="qm-clear-all" disabled={on === 0} onClick={() => onMany(dim.values.filter((v) => v.on).map((v) => v.key), false)}>Clear all</button>
        </span>
        {dim.values.map((v) => (
          <span key={v.key} className={`qm-value ${v.on ? "on" : "off"}`} data-testid="qm-value" data-value={v.label} data-on={v.on ? "1" : "0"}>
            <label className="qm-value-check"><input type="checkbox" data-testid="qm-value-check" checked={v.on} onChange={(e) => onToggle(v, e.target.checked)} /> <span className="qm-value-name">{v.label}</span></label>
            {!dim.listed && v.on && source && <button className="qm-pm" data-testid="qm-value-edit" title="Change this condition" aria-label={`Change ${v.label}`} onClick={() => setEditing(editing === v.key ? null : v.key)}>✎</button>}
          </span>
        ))}
      </div>
      {!dim.listed && source && editing && dim.values.some((v) => v.key === editing) && (
        <ConditionForm key={editing} source={source} current={dim.values.find((v) => v.key === editing)!.step} submit="Change" onCancel={() => setEditing(null)}
          onSubmit={(input) => { onChange(dim.values.find((v) => v.key === editing)!, input); setEditing(null); }} />
      )}
      {!dim.listed && source && !editing && <ConditionForm source={source} submit="Add condition" onSubmit={onAdd} />}
    </details>
  );
}

/** The row filter of one question: a list of checkboxes, so several of its answers can be shown at once. It only narrows what is shown; it changes nothing in the quota. */
function PickFilter({ dim, picked, onPick }: { dim: MatrixDim; picked: string[]; onPick: (keys: string[]) => void }) {
  const values = dim.values.filter((v) => v.on);
  const ref = React.useRef<HTMLDetailsElement>(null);
  React.useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false; };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const shown = picked.filter((k) => values.some((v) => v.key === k));
  return (
    <details className="qm-filter" data-testid={`qm-pick-${dim.code}`} ref={ref}>
      <summary aria-label={`Show only rows where ${dim.code} is…`}>{dim.code}: {!shown.length ? "any" : shown.length === 1 ? values.find((v) => v.key === shown[0])!.label : `${shown.length} selected`}</summary>
      <div className="qm-filter-menu" role="group" aria-label={`Answers of ${dim.code} to show`}>
        <div className="qm-allnone">
          <button className="btn small" data-testid="qm-pick-all" onClick={() => onPick(values.map((v) => v.key))}>Select all</button>
          <button className="btn small" data-testid="qm-pick-none" onClick={() => onPick([])}>Clear (show any)</button>
        </div>
        {values.map((v) => (
          <label key={v.key} className="qm-filter-item">
            <input type="checkbox" data-testid="qm-pick-check" data-value={v.label} checked={shown.includes(v.key)} onChange={(e) => onPick(e.target.checked ? [...shown, v.key] : shown.filter((k) => k !== v.key))} /> {v.label}
          </label>
        ))}
      </div>
    </details>
  );
}

function PendingForm({ source, onAdd, onCancel }: { source: MatrixSource; onAdd: (input: StepInput) => void; onCancel: () => void }) {
  if (!source) return null;
  return (
    <div className="qm-pending" data-testid="qm-pending">
      <div><strong>{source.code}</strong> <span className="muted">{source.text}</span>: which value{source.type === "text" ? "" : "s"} should count? Give the first one; add more afterwards. Each is a row.</div>
      <ConditionForm source={source} submit="Add" onSubmit={onAdd} onCancel={onCancel} />
    </div>
  );
}

/** One condition on a value the researcher writes: a comparison for a number or a date, a text for text; with the field first for a multi-field question. */
function ConditionForm({ source, current, submit, onSubmit, onCancel }: { source: MatrixSource; current?: VisualStep; submit: string; onSubmit: (input: StepInput) => void; onCancel?: () => void }) {
  const r = current?.range;
  const [row, setRow] = React.useState(current?.row ?? source.rows[0]?.code ?? "");
  const [op, setOp] = React.useState<Op>(!r ? "gte" : r.min !== undefined && r.max !== undefined ? (r.min === r.max ? "eq" : "between") : r.min !== undefined ? (r.minOpen ? "gt" : "gte") : r.maxOpen ? "lt" : "lte");
  const [a, setA] = React.useState(r?.min ?? r?.max ?? "");
  const [b, setB] = React.useState(r?.min !== undefined && r?.max !== undefined ? r.max : "");
  const [top, setTop] = React.useState<"eq" | "contains">(current?.text?.op ?? "eq");
  const [text, setText] = React.useState(current?.text?.value ?? "");
  const isText = source.type === "text";
  const type = source.type === "date" ? "date" : "number";
  const input: StepInput | null = isText
    ? (text.trim() ? { text: { op: top, value: text } } : null)
    : !a.trim() || (op === "between" && !b.trim()) ? null
    : { ...(source.type === "gridnum" ? { row } : {}), range: op === "between" ? { min: a, max: b } : op === "eq" ? { min: a, max: a } : op === "gte" ? { min: a } : op === "gt" ? { min: a, minOpen: true } : op === "lte" ? { max: a } : { max: a, maxOpen: true } };
  const send = () => { if (input) { onSubmit(input); if (!current) { setA(""); setB(""); setText(""); } } };
  return (
    <form className="qm-cond" data-testid="qm-cond" onSubmit={(e) => { e.preventDefault(); send(); }}>
      {source.type === "gridnum" && <select className="select" style={{ width: 150 }} aria-label="Which field" data-testid="qm-cond-row" value={row} onChange={(e) => setRow(e.target.value)}>{source.rows.map((x) => <option key={x.code} value={x.code}>{x.label}</option>)}</select>}
      {isText ? (
        <>
          <select className="select" style={{ width: 120 }} aria-label="How to compare" data-testid="qm-cond-textop" value={top} onChange={(e) => setTop(e.target.value as "eq" | "contains")}><option value="eq">is exactly</option><option value="contains">contains</option></select>
          <input className="input" style={{ width: 200 }} aria-label="Value" placeholder="value" data-testid="qm-cond-text" value={text} onChange={(e) => setText(e.target.value)} />
        </>
      ) : (
        <>
          <select className="select" style={{ width: 150 }} aria-label="Comparison" data-testid="qm-cond-op" value={op} onChange={(e) => setOp(e.target.value as Op)}>{OPS.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}</select>
          <input className="input" style={{ width: type === "date" ? 150 : 92 }} type={type} aria-label={op === "between" ? "From" : "Value"} data-testid="qm-cond-a" value={a} onChange={(e) => setA(e.target.value)} />
          {op === "between" && <><span className="muted">and</span><input className="input" style={{ width: type === "date" ? 150 : 92 }} type={type} aria-label="To" data-testid="qm-cond-b" value={b} onChange={(e) => setB(e.target.value)} /></>}
        </>
      )}
      <button className="btn small primary" type="submit" data-testid="qm-cond-add" disabled={!input}>{submit}</button>
      {onCancel && <button className="btn small" type="button" data-testid="qm-cond-cancel" onClick={onCancel}>Cancel</button>}
      {op === "between" && !isText && <span className="muted qm-hint">both ends included</span>}
    </form>
  );
}

/* ------------------------------------------------------------ the cross-tab: two axes, a count in every box */

interface Axes { rows: { key: string; label: string }[]; cols: { key: string; label: string }[]; rowTitle: string; colTitle: string; find: (r: string, c: string) => MatrixRow | undefined }
/** A table with exactly two axes: two questions, or one grid question (its rows × its answers). */
function gridAxes(table: MatrixTable): Axes | null {
  const rows = tableRows(table);
  if (table.dims.length === 2) {
    const [a, b] = table.dims;
    const by = new Map(rows.map((r) => [r.key, r] as const));
    return { rowTitle: a.code, colTitle: b.code, rows: a.values.filter((v) => v.on).map((v) => ({ key: v.key, label: v.label })), cols: b.values.filter((v) => v.on).map((v) => ({ key: v.key, label: v.label })), find: (r, c) => by.get(`${r} & ${c}`) };
  }
  if (table.dims.length === 1 && table.dims[0].type === "grid") {
    const d = table.dims[0];
    const on = d.values.filter((v) => v.on && v.own);
    if (on.length !== d.values.filter((v) => v.on).length) return null;
    const rowsOf = [...new Set(on.map((v) => v.step.row!))], colsOf = [...new Set(on.map((v) => v.step.codes[0]))];
    const label = (v: MatrixValue, part: 0 | 1) => v.label.split(": ")[part] ?? v.label;
    const by = new Map(on.map((v) => [`${v.step.row}\u0001${v.step.codes[0]}`, rows.find((r) => r.key === v.key)] as const));
    return { rowTitle: `${d.code} row`, colTitle: "answer", rows: rowsOf.map((r) => ({ key: r, label: label(on.find((v) => v.step.row === r)!, 0) })), cols: colsOf.map((c) => ({ key: c, label: label(on.find((v) => v.step.codes[0] === c)!, 1) })), find: (r, c) => by.get(`${r}\u0001${c}`) };
  }
  return null;
}
function CrossTab({ axes, counts, onInclude, onLimit, onPaste, onSpread }: {
  axes: Axes; table: MatrixTable; counts: Record<string, number>;
  onInclude: (row: MatrixRow, on: boolean) => void; onLimit: (cellId: string, v: number) => void;
  onPaste: (grid: (string | null)[][], at: { row: number; col: number }) => (e: React.ClipboardEvent) => void;
  /** a total typed for a row, a column or the whole table: its cells are rescaled to add up to it */
  onSpread: (cellIds: string[], total: number, what: string) => void;
}) {
  if (axes.cols.length > 40) return <div className="muted">Too many columns to show as a cross-tab ({axes.cols.length}). Use Rows.</div>;
  const box = axes.rows.map((r) => axes.cols.map((c) => axes.find(r.key, c.key)));
  const grid = box.map((line) => line.map((row) => row?.cell?.id ?? null));
  const counted = (rows: (MatrixRow | undefined)[]) => rows.flatMap((x) => (x?.cell && x.cell.limitType === "count" ? [x.cell] : []));
  const sum = (rows: (MatrixRow | undefined)[]) => counted(rows).reduce((n, c) => n + c.limit, 0);
  const total = (rows: (MatrixRow | undefined)[], what: string, testid: string) => {
    const cells = counted(rows);
    return cells.length
      ? <TotalInput value={sum(rows)} testid={testid} label={`${what}: type a number and press Enter to rescale its cells`} onCommit={(v) => onSpread(cells.map((c) => c.id), v, what)} />
      : <span className="muted">–</span>;
  };
  return (
    <div className="table-wrap qm-wrap">
      <table className="qm-grid qm-xtab" data-testid="qm-xtab">
        <thead><tr><th>{axes.rowTitle} <span className="muted">↓</span> · {axes.colTitle} <span className="muted">→</span></th>{axes.cols.map((c) => <th key={c.key}>{c.label}</th>)}<th>Total</th></tr></thead>
        <tbody>
          {axes.rows.map((r, ri) => (
            <tr key={r.key}>
              <th scope="row">{r.label}</th>
              {axes.cols.map((c, ci) => {
                const row = box[ri][ci];
                if (!row) return <td key={c.key} className="muted">–</td>;
                const cell = row.cell;
                return (
                  <td key={c.key} className={`qm-x ${cell ? "" : "off"}`} data-testid="qm-x" data-x={`${r.label} · ${c.label}`} data-included={cell ? "1" : "0"}>
                    <input type="checkbox" data-testid="qm-x-include" aria-label={`Include ${r.label}, ${c.label}`} checked={!!cell} onChange={(e) => onInclude(row, e.target.checked)} />
                    {cell ? <><CountInput width={66} allowEmpty={false} value={cell.limit} data-testid="qm-x-count" aria-label={`Count for ${r.label}, ${c.label}`} onChange={(v) => onLimit(cell.id, v ?? 0)} onPaste={onPaste(grid, { row: ri, col: ci })} /><span className="mono muted qm-x-done">{counts[cell.id] ?? 0} done</span></> : <span className="muted">out</span>}
                  </td>
                );
              })}
              <td className="qm-x-total" data-testid="qm-x-rowtotal" data-x={r.label}>{total(box[ri], `${r.label} total`, "qm-x-rowtotal-input")}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr>
          <td>Total</td>
          {axes.cols.map((c, ci) => <td key={c.key} className="qm-x-total" data-testid="qm-x-coltotal" data-x={c.label}>{total(box.map((line) => line[ci]), `${c.label} total`, "qm-x-coltotal-input")}</td>)}
          <td className="qm-x-total" data-testid="qm-x-grandtotal">{total(box.flat(), "The table's total", "qm-x-grandtotal-input")}</td>
        </tr></tfoot>
      </table>
    </div>
  );
}

/** A total that is typed whole and then applied (on Enter or on leaving the box): rescaling on every keystroke would rescale to "3" on the way to "300". */
function TotalInput({ value, testid, label, onCommit }: { value: number; testid: string; label: string; onCommit: (v: number) => void }) {
  const [draft, setDraft] = React.useState<string | null>(null);
  const commit = () => { if (draft === null) return; const v = Number(draft); setDraft(null); if (draft.trim() !== "" && Number.isFinite(v) && v >= 0 && Math.round(v) !== value) onCommit(Math.round(v)); };
  return <input className="input qm-total-input" type="number" min={0} inputMode="numeric" data-testid={testid} aria-label={label} title="Type a total and press Enter: the counts in it are rescaled to add up to it"
    value={draft ?? String(value)} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } if (e.key === "Escape") setDraft(null); }} />;
}

/**
 * COUNTS FROM A TOTAL (2026-12-26). "500 completes, half men and half women, a quarter in each age group" is how a
 * quota is specified; typing forty counts is how it used to be entered. Here the total and the split per question
 * are typed, and the counts are worked out so that they add up exactly (engine `spreadTotal`). The split shown at
 * first is the one the table's counts already imply. Nothing is stored for this panel: it writes counts, and that
 * is all.
 */
function PlanPanel({ table, total, onApply }: { table: MatrixTable; total: number; onApply: (total: number, shares: Record<string, Record<string, number>>) => void }) {
  const [n, setN] = React.useState(String(total || ""));
  const [shares, setShares] = React.useState<Record<string, Record<string, string>>>(() => Object.fromEntries(Object.entries(sharesOf(table)).map(([d, m]) => [d, Object.fromEntries(Object.entries(m).map(([k, v]) => [k, String(v)]))])));
  const num = (x: string | undefined) => { const v = Number(x); return Number.isFinite(v) && v > 0 ? v : 0; };
  /* a count changed by hand, or pasted, changes the total: the box follows it */
  React.useEffect(() => { setN(String(total || "")); }, [total]);
  const dims = table.dims.map((d) => ({ d, on: d.values.filter((v) => v.on) })).filter((x) => x.on.length > 0);
  const sums = Object.fromEntries(dims.map(({ d, on }) => [d.key, Math.round(on.reduce((a, v) => a + num(shares[d.key]?.[v.key]), 0) * 10) / 10]));
  const ready = num(n) > 0 && dims.length > 0 && table.cells.size > 0 && dims.every(({ d }) => sums[d.key] > 0);
  /* equal shares to one decimal; what rounding leaves over goes to the first, so they still read as 100 */
  const equal = (key: string, on: MatrixValue[]) => { const each = Math.floor(1000 / on.length) / 10; const first = Math.round((100 - each * (on.length - 1)) * 10) / 10; setShares((s) => ({ ...s, [key]: Object.fromEntries(on.map((v, i) => [v.key, String(i === 0 ? first : each)])) })); };
  if (!dims.length) return null;
  return (
    <details className="qm-plan" data-testid="qm-plan" open={table.cells.size > 0 && dims.some(({ on }) => on.length > 1)}>
      <summary><strong>Fill the counts from a total</strong> <span className="muted">type how many completes and how they split; the counts are worked out to add up exactly</span></summary>
      <div className="qm-plan-body">
        <label className="qm-plan-total">Total completes
          <input className="input" style={{ width: 110 }} type="number" min={0} inputMode="numeric" data-testid="qm-plan-total" value={n} onChange={(e) => setN(e.target.value)} />
        </label>
        {dims.map(({ d, on }) => (
          <div key={d.key} className="qm-plan-dim" data-testid="qm-plan-dim" data-dim={d.code}>
            <span className="qm-plan-name"><strong>{d.code}</strong> split</span>
            {on.map((v) => (
              <label key={v.key} className="qm-plan-share">{v.label}
                <input className="input" style={{ width: 84 }} type="number" min={0} step="any" inputMode="decimal" data-testid="qm-plan-share" data-value={v.label} aria-label={`Share of ${v.label}, in percent`} value={shares[d.key]?.[v.key] ?? ""} onChange={(e) => setShares((s) => ({ ...s, [d.key]: { ...(s[d.key] ?? {}), [v.key]: e.target.value } }))} />%
              </label>
            ))}
            <button className="btn small" data-testid="qm-plan-equal" onClick={() => equal(d.key, on)}>Equal</button>
            <span className={`qm-plan-sum ${Math.abs(sums[d.key] - 100) <= 0.15 ? "muted" : "warn"}`} data-testid="qm-plan-sum">{Math.abs(sums[d.key] - 100) <= 0.15 ? "= 100%" : sums[d.key] > 0 ? `adds to ${sums[d.key]}%: used as proportions` : "give at least one share"}</span>
          </div>
        ))}
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button className="btn small primary" data-testid="qm-plan-apply" disabled={!ready} onClick={() => onApply(num(n), Object.fromEntries(dims.map(({ d, on }) => [d.key, Object.fromEntries(on.map((v) => [v.key, num(shares[d.key]?.[v.key])]))])))}>Fill {table.cells.size} count{table.cells.size === 1 ? "" : "s"}</button>
          <span className="muted" style={{ fontSize: 12.5 }}>Only ticked rows get a count, and every count can still be changed by hand afterwards.</span>
        </div>
      </div>
    </details>
  );
}
