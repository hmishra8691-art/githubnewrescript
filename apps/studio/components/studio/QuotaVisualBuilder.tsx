"use client";
import React from "react";
import {
  addOptions, autoLabel, crossWith, leavesOf, quotaToTree, removeNode, setNodeCodes, visualPathKey, visualQuestions, visualWarnings,
  type VisualEdit, type VisualNode, type VisualQuestion, type VisualStep,
} from "@rescript/engine";
import type { Quota, QuotaCell } from "@rescript/schema";
import { CountInput } from "./CountInput";
import { useStudio, uid } from "./store";
import { conditionToText } from "./ConditionBuilder";

/**
 * THE VISUAL QUOTA BUILDER (2026-12-22): another way of writing the SAME quota cells.
 *
 * Nothing is stored for this view. The tree on screen is worked out from the quota's cells each time it is drawn
 * (`quotaToTree`), and every action here writes ordinary cells with ordinary conditions (`addOptions`, `crossWith`,
 * `removeNode`, `setNodeCodes` in the engine). So the Advanced editor shows the same quota, the runtime counts and
 * enforces it with the code it always used, and a cell this view cannot draw is shown as it is and never rewritten.
 *
 * A question gets into the quota by dragging it from the panel onto a place, or by the buttons that do the same
 * thing (which is also how it is used from a keyboard). Either way the next step is choosing the options.
 */

type Target =
  | { kind: "root" }
  | { kind: "cross" }
  | { kind: "nest"; path: VisualStep[]; everyoneCellId?: string }
  | { kind: "edit"; path: VisualStep[] };
interface Pending { target: Target; questionId: string }
const DRAG = "application/x-rescript-quota-question";

export function QuotaVisualBuilder({ quota, quotaIndex, counts, onOpenAdvanced }: {
  quota: Quota; quotaIndex: number; counts: Record<string, number>; onOpenAdvanced: () => void;
}) {
  const s = useStudio();
  const def = s.def;
  const { usable, unusable } = React.useMemo(() => visualQuestions(def), [def]);
  const tree = React.useMemo(() => quotaToTree(quota, def), [quota, def]);
  const warnings = React.useMemo(() => visualWarnings(tree, def), [tree, def]);
  const byId = React.useMemo(() => new Map(def.questions.map((q) => [q.id, q] as const)), [def]);
  const cellById = React.useMemo(() => new Map(quota.cells.map((c) => [c.id, c] as const)), [quota.cells]);
  const [pending, setPending] = React.useState<Pending | null>(null);
  const [search, setSearch] = React.useState("");
  const [note, setNote] = React.useState<{ text: string; ok: boolean } | null>(null);
  const [over, setOver] = React.useState<string | null>(null);
  const [showUnusable, setShowUnusable] = React.useState(false);
  const leaves = leavesOf(tree.nodes);

  const write = (label: string, r: VisualEdit & { skipped?: number }, done: string) => {
    if (!r.ok) { setNote({ text: r.error, ok: false }); return false; }
    s.labelNextEdit?.(label);
    s.update((d) => { d.quotas[quotaIndex].cells = r.cells as never; });
    const skipped = r.skipped ? ` ${r.skipped} cell${r.skipped === 1 ? "" : "s"} written in Advanced logic ${r.skipped === 1 ? "was" : "were"} left as ${r.skipped === 1 ? "it is" : "they are"}.` : "";
    const reset = r.removed > 0 && r.added > 0 ? " New cells start counting from zero: use Recount from data to fill them from the responses already collected." : "";
    setNote({ text: done + skipped + reset, ok: true });
    return true;
  };
  const opts = { newId: () => uid("cell"), limit: 50 };

  const apply = (p: Pending, groups: string[][]) => {
    const q = byId.get(p.questionId);
    const t = p.target;
    const n = groups.length, cells = `${n} cell${n === 1 ? "" : "s"}`;
    let okay = false;
    if (t.kind === "root") okay = write("add quota cells", addOptions(quota.cells, def, [], p.questionId, groups, opts), `Added ${cells} from ${q?.code}.`);
    else if (t.kind === "cross") okay = write("cross quota", crossWith(quota.cells, def, p.questionId, groups, opts), `Crossed every cell with ${q?.code}.`);
    else if (t.kind === "nest") okay = write("nest quota cells", addOptions(quota.cells, def, t.path, p.questionId, groups, opts, t.everyoneCellId), `Added ${cells} from ${q?.code} under ${t.path.length ? autoLabel(t.path, byId) : "Everyone"}.`);
    else okay = write("change quota options", setNodeCodes(quota.cells, def, t.path, groups[0] ?? [], opts), `Changed the options of ${autoLabel(t.path, byId)}.`);
    if (okay) setPending(null);
  };

  /* drag and drop: the question's id travels; where it lands decides what is asked next */
  const dropProps = (key: string, target: Target, allow: (qid: string) => boolean = () => true) => ({
    "data-drop": key,
    className: `qv-drop ${over === key ? "over" : ""}`,
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; if (over !== key) setOver(key); } },
    onDragLeave: () => setOver((o) => (o === key ? null : o)),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault(); setOver(null);
      const qid = e.dataTransfer.getData(DRAG);
      if (!qid || !byId.has(qid)) return;
      if (!allow(qid)) { setNote({ text: `${byId.get(qid)!.code} is already part of this branch. A cell asks each question once.`, ok: false }); return; }
      setNote(null); setPending({ target, questionId: qid });
    },
  });

  const filtered = usable.filter((q) => !search.trim() || `${q.code} ${q.text}`.toLowerCase().includes(search.trim().toLowerCase()));
  const setCell = (id: string, change: (c: QuotaCell) => void) => s.update((d) => { const c = d.quotas[quotaIndex].cells.find((x) => x.id === id); if (c) change(c as QuotaCell); });
  const limitOf = (c: QuotaCell) => (c.limitType === "percent" ? Math.floor((c.limit / 100) * (quota.targetTotal ?? 0)) : c.limit);

  const cellRow = (cell: QuotaCell) => {
    const count = counts[cell.id] ?? 0, limit = limitOf(cell);
    const pct = limit ? Math.min(100, (count / limit) * 100) : 0;
    return (
      <div className="qv-cell" data-testid="qv-cell" data-cell-id={cell.id}>
        <input className="input qv-label" aria-label="Cell name" value={cell.label} onChange={(e) => setCell(cell.id, (c) => { c.label = e.target.value; })} />
        <label className="qv-limit">limit
          <CountInput width={78} allowEmpty={false} value={cell.limit} data-testid="qv-limit" onChange={(v) => setCell(cell.id, (c) => { c.limit = v ?? 0; })} />
        </label>
        <select className="select" style={{ width: 84 }} aria-label="Limit type" value={cell.limitType} onChange={(e) => setCell(cell.id, (c) => { c.limitType = e.target.value as never; })}>
          <option value="count">count</option><option value="percent">%</option>
        </select>
        <span className="mono muted" data-testid="qv-count">{count}/{limit || "∞"}</span>
        <div className="qbar qv-bar"><div className={pct >= 100 ? "full" : ""} style={{ width: `${pct}%` }} /></div>
      </div>
    );
  };

  const picker = (match: (t: Target) => boolean) => pending && match(pending.target) && usable.some((q) => q.id === pending.questionId)
    ? <OptionPicker key={`${pending.target.kind}:${pending.questionId}`} pending={pending} question={usable.find((q) => q.id === pending.questionId)!}
        current={pending.target.kind === "edit" ? pending.target.path[pending.target.path.length - 1].codes : undefined}
        taken={takenCodes(tree.nodes, pending)} cellsNow={leaves.length + tree.everyone.length}
        onCancel={() => setPending(null)} onApply={(g) => apply(pending, g)} />
    : null;
  const samePath = (a: VisualStep[], b: VisualStep[]) => visualPathKey(a) === visualPathKey(b);

  const renderNode = (node: VisualNode): React.ReactNode => {
    const q = byId.get(node.step.questionId);
    const key = visualPathKey(node.path);
    const cell = node.cellId ? cellById.get(node.cellId) : undefined;
    const used = new Set(node.path.map((p) => p.questionId));
    const childQ = node.children[0]?.step.questionId;
    const nestChoices = usable.filter((u) => !used.has(u.id) && (!childQ || u.id === childQ));
    return (
      <div key={key} className={`qv-node ${cell ? "leaf" : "branch"}`} data-testid="qv-node" data-path={key} data-leaf={cell ? "1" : "0"}>
        <div {...dropProps(`nest:${key}`, { kind: "nest", path: node.path }, (qid) => !used.has(qid) && (!childQ || qid === childQ))}>
          <div className="qv-head">
            <span className="qv-q" title={q ? String(q.text ?? "").replace(/<[^>]*>/g, " ") : ""}>{q?.code ?? "?"}</span>
            <span className="qv-opts">{autoLabel([node.step], byId)}</span>
            {node.step.codes.length > 1 && <span className="chip qv-tag">{node.step.codes.length} options, one cell</span>}
            <span className="grow" />
            <button className="btn small" data-testid="qv-edit" title="Change which options this stands for" onClick={() => { setNote(null); setPending({ target: { kind: "edit", path: node.path }, questionId: node.step.questionId }); }}>options</button>
            {nestChoices.length > 0 && (
              <select className="select qv-nest" data-testid="qv-nest" aria-label={`Add a question under ${autoLabel(node.path, byId)}`} value=""
                onChange={(e) => { if (e.target.value) { setNote(null); setPending({ target: { kind: "nest", path: node.path }, questionId: e.target.value }); } }}>
                <option value="">{node.children.length ? "+ more options…" : "+ split by…"}</option>
                {nestChoices.map((u) => <option key={u.id} value={u.id}>{u.code} — {u.text.slice(0, 50)}</option>)}
              </select>
            )}
            <button className="btn small danger" data-testid="qv-remove" title={cell ? "Remove this cell" : "Remove this and everything under it"}
              onClick={() => { setPending(null); write("remove quota cells", removeNode(quota.cells, def, node.path, opts), `Removed ${autoLabel(node.path, byId)}.`); }}>×</button>
          </div>
          {cell && cellRow(cell)}
          {cell && <div className="qv-logic" data-testid="qv-logic">counts when: {conditionToText(cell.when, def)}</div>}
        </div>
        {picker((t) => (t.kind === "nest" || t.kind === "edit") && !("everyoneCellId" in t && t.everyoneCellId) && samePath(t.path, node.path))}
        {node.children.length > 0 && <div className="qv-children">{node.children.map(renderNode)}</div>}
      </div>
    );
  };

  return (
    <div className="qv" data-testid="quota-visual">
      <aside className="qv-panel" data-testid="qv-questions">
        <div className="flabel">Questions</div>
        <input className="input" placeholder="Search questions" aria-label="Search questions" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="qv-qlist">
          {filtered.map((q) => (
            <div key={q.id} className="qv-qitem" draggable data-testid="qv-question" data-question={q.code}
              onDragStart={(e) => { e.dataTransfer.setData(DRAG, q.id); e.dataTransfer.setData("text/plain", q.code); e.dataTransfer.effectAllowed = "copy"; }}
              onDragEnd={() => setOver(null)}>
              <div className="qv-qtop"><span className="qv-grip" aria-hidden>⋮⋮</span><strong>{q.code}</strong><span className="chip qv-tag">{q.kind === "multi" ? "multi-select" : "single-select"}</span></div>
              <div className="qv-qtext">{q.text}</div>
              <div className="qv-qacts">
                <button className="btn small" data-testid="qv-add" onClick={() => { setNote(null); setPending({ target: { kind: "root" }, questionId: q.id }); }}>Add</button>
                <button className="btn small" data-testid="qv-cross" disabled={!leaves.length && !tree.everyone.length} title="Split every cell by this question"
                  onClick={() => { setNote(null); setPending({ target: { kind: "cross" }, questionId: q.id }); }}>Cross with all</button>
              </div>
            </div>
          ))}
          {!filtered.length && <div className="muted" style={{ fontSize: 12.5 }}>{usable.length ? "No question matches." : "This survey has no single-select or multi-select question yet."}</div>}
        </div>
        {unusable.length > 0 && (
          <div className="qv-unusable">
            <button className="btn small" data-testid="qv-unusable-toggle" onClick={() => setShowUnusable((v) => !v)}>{unusable.length} question{unusable.length === 1 ? "" : "s"} cannot be used here {showUnusable ? "▴" : "▾"}</button>
            {showUnusable && <ul data-testid="qv-unusable">{unusable.map((u) => <li key={u.id}><strong>{u.code}</strong>: {u.why}</li>)}</ul>}
            {showUnusable && <div className="muted" style={{ fontSize: 12 }}>A cell on one of these is written in Advanced logic.</div>}
          </div>
        )}
      </aside>

      <section className="qv-work">
        {note && <div className={`chip ${note.ok ? "on" : "warn"} qd-note`} data-testid="qv-note" role="status">{note.text}</div>}
        <div className="qv-zones">
          <div {...dropProps("root", { kind: "root" })} data-testid="qv-drop-root"><strong>Add cells</strong><span>Drop a question here: a cell for each option you pick.</span></div>
          <div {...dropProps("cross", { kind: "cross" })} data-testid="qv-drop-cross"><strong>Cross with every cell</strong><span>Drop a question here: every cell below is split by it.</span></div>
        </div>
        {picker((t) => t.kind === "root" || t.kind === "cross")}

        {!quota.cells.length && !pending && <div className="qv-empty" data-testid="qv-empty">No cells yet. Drag a question from the left, or press <strong>Add</strong> on one.</div>}

        {tree.everyone.map((cell) => (
          <div key={cell.id} className="qv-node leaf" data-testid="qv-everyone">
            <div {...dropProps(`everyone:${cell.id}`, { kind: "nest", path: [], everyoneCellId: cell.id })}>
              <div className="qv-head">
                <span className="qv-q">Everyone</span><span className="qv-opts">no condition yet: every respondent counts here</span>
                <span className="grow" />
                <select className="select qv-nest" data-testid="qv-nest" aria-label="Split this cell by a question" value=""
                  onChange={(e) => { if (e.target.value) { setNote(null); setPending({ target: { kind: "nest", path: [], everyoneCellId: cell.id }, questionId: e.target.value }); } }}>
                  <option value="">+ split by…</option>
                  {usable.map((u) => <option key={u.id} value={u.id}>{u.code} — {u.text.slice(0, 50)}</option>)}
                </select>
                <button className="btn small danger" title="Remove this cell" onClick={() => s.update((d) => { d.quotas[quotaIndex].cells = d.quotas[quotaIndex].cells.filter((c) => c.id !== cell.id); })}>×</button>
              </div>
              {cellRow(cell)}
            </div>
            {picker((t) => t.kind === "nest" && t.everyoneCellId === cell.id)}
          </div>
        ))}

        <div className="qv-tree" data-testid="qv-tree">{tree.nodes.map(renderNode)}</div>

        {tree.advanced.length > 0 && (
          <div className="qv-advanced" data-testid="qv-advanced">
            <div className="flabel">Written in Advanced logic ({tree.advanced.length})</div>
            <p className="muted" style={{ fontSize: 12.5, margin: "0 0 6px" }}>
              {tree.advanced.length === 1 ? "This cell uses" : "These cells use"} a condition the visual builder cannot draw (an OR across questions, a NOT, a number,
              a grid row, or a cell that overlaps another). {tree.advanced.length === 1 ? "It is" : "They are"} kept exactly as written and counted as before.
            </p>
            {tree.advanced.map((cell) => (
              <div key={cell.id} className="qv-node leaf adv" data-testid="qv-advanced-cell">
                <div className="qv-head"><span className="qv-opts">{cell.label || "Unnamed cell"}</span><span className="grow" /><button className="btn small" data-testid="qv-open-advanced" onClick={onOpenAdvanced}>Edit in Advanced logic</button></div>
                {cellRow(cell)}
                <div className="qv-logic">counts when: {conditionToText(cell.when, def)}</div>
              </div>
            ))}
          </div>
        )}

        {warnings.length > 0 && (
          <div className="qv-warnings" data-testid="qv-warnings">
            <div className="flabel">Worth checking before fieldwork</div>
            <ul>{warnings.map((w) => <li key={w.text} data-kind={w.kind}>{w.text}</li>)}</ul>
          </div>
        )}

        {quota.cells.length > 0 && (
          <details className="qv-preview" data-testid="qv-preview" open>
            <summary>Generated logic: {quota.cells.length} cell{quota.cells.length === 1 ? "" : "s"}. This is what the survey counts on, and what Advanced logic shows.</summary>
            <table>
              <thead><tr><th>Cell</th><th>Counts a respondent when</th><th>Limit</th></tr></thead>
              <tbody>{quota.cells.map((c) => (
                <tr key={c.id}><td>{c.label}</td><td className="mono">{conditionToText(c.when, def)}</td><td>{c.limit}{c.limitType === "percent" ? " %" : ""}</td></tr>
              ))}</tbody>
            </table>
          </details>
        )}
      </section>
    </div>
  );
}

/** Option codes already standing beside the place a question is going, so the picker can say so before the engine refuses. */
function takenCodes(nodes: VisualNode[], p: Pending): Set<string> {
  const t = p.target;
  if (t.kind === "cross" || t.kind === "edit") return new Set();
  let level = nodes;
  if (t.kind === "nest") for (const step of t.path) { const n = level.find((x) => visualPathKey([x.step]) === visualPathKey([step])); if (!n) return new Set(); level = n.children; }
  return new Set(level.filter((n) => n.step.questionId === p.questionId).flatMap((n) => n.step.codes));
}

function OptionPicker({ pending, question, current, taken, cellsNow, onApply, onCancel }: {
  pending: Pending; question: VisualQuestion; current?: string[]; taken: Set<string>; cellsNow: number; onApply: (groups: string[][]) => void; onCancel: () => void;
}) {
  const editing = pending.target.kind === "edit";
  const [ticked, setTicked] = React.useState<string[]>(() => current ?? question.options.map((o) => o.code).filter((c) => !taken.has(c)));
  const [combine, setCombine] = React.useState(editing);
  const order = question.options.map((o) => o.code).filter((c) => ticked.includes(c));
  const groups = combine || editing ? (order.length ? [order] : []) : order.map((c) => [c]);
  const kind = pending.target.kind;
  const result = kind === "cross" ? Math.max(1, cellsNow) * groups.length : groups.length;
  const title = kind === "edit" ? `Options of ${question.code} that this stands for`
    : kind === "cross" ? `Cross every cell with ${question.code}`
    : kind === "nest" ? `Options of ${question.code} to add here` : `Add cells from ${question.code}`;
  return (
    <div className="qv-picker" data-testid="qv-picker" role="group" aria-label={title}>
      <div className="qv-picker-title"><strong>{title}</strong><span className="muted">{question.text}</span></div>
      <div className="qv-picker-opts">
        {question.options.map((o) => (
          <label key={o.code} className={`chip qs-chip-check ${ticked.includes(o.code) ? "on" : ""}`}>
            <input type="checkbox" data-testid={`qv-opt-${o.code}`} checked={ticked.includes(o.code)}
              onChange={(e) => setTicked((x) => (e.target.checked ? [...x, o.code] : x.filter((c) => c !== o.code)))} /> {o.label}
            {taken.has(o.code) && <em className="muted"> (already here)</em>}
          </label>
        ))}
      </div>
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        <button className="btn small" data-testid="qv-all" onClick={() => setTicked(question.options.map((o) => o.code))}>All</button>
        <button className="btn small" data-testid="qv-none" onClick={() => setTicked([])}>None</button>
        {!editing && (
          <>
            <label className="qv-radio"><input type="radio" name="qv-how" data-testid="qv-each" checked={!combine} onChange={() => setCombine(false)} /> a cell for each option</label>
            <label className="qv-radio"><input type="radio" name="qv-how" data-testid="qv-combine" checked={combine} onChange={() => setCombine(true)} /> one cell for all ticked options</label>
          </>
        )}
      </div>
      {question.kind === "multi" && !combine && order.length > 1 && <div className="muted qv-hint">Respondents can choose several of these, so one person can count in more than one cell.</div>}
      <div className="row" style={{ gap: 8 }}>
        <button className="btn small primary" data-testid="qv-apply" disabled={!groups.length} onClick={() => onApply(groups)}>
          {editing ? "Change options" : kind === "cross" ? `Make ${result} cell${result === 1 ? "" : "s"}` : `Add ${result} cell${result === 1 ? "" : "s"}`}
        </button>
        <button className="btn small" data-testid="qv-cancel" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
