"use client";
import React from "react";
import { parseTree, editTree, retargetTree, treeLabelPath, MAX_TREE_NODES, type TreeEdit } from "@rescript/engine";

/**
 * THE TREE BUILDER (December 2026) — a tree test's menu, built as a tree.
 *
 * One row per item: its label, a tick for "this is a right destination", and the moves (up, down, in, out, add
 * inside, remove). The same tree can be typed as indented text on the other tab; the two are one value
 * (`settings.tree` + `settings.treeTargets`), so switching loses nothing. Every change goes through the engine's
 * `editTree` / `retargetTree`, which carry the ticked destinations along — an item added above a destination does
 * not move the tick to its neighbour.
 *
 * Used by the question editor (Studio and Architect) and by the Grid's cell editor.
 *
 * Keyboard, in a label: Enter adds an item below, Tab / Shift+Tab moves it in / out, Alt+↑ / Alt+↓ moves it up /
 * down, Backspace on an empty label removes it.
 */
export function TreeBuilder({ text, targets, onChange, maxHeight = 360 }: {
  text: string; targets: string[]; onChange(next: { tree: string; treeTargets: string[] }): void; maxHeight?: number;
}) {
  const [mode, setMode] = React.useState<"build" | "text">("build");
  const [note, setNote] = React.useState<string | null>(null);
  const [typing, setTyping] = React.useState<{ id: string; value: string } | null>(null);
  const focusNext = React.useRef<string | null>(null);
  const box = React.useRef<HTMLDivElement>(null);
  const tree = React.useMemo(() => parseTree(text), [text]);
  const marked = new Set(targets.filter((id) => tree.byId.has(id)));

  React.useEffect(() => {
    const id = focusNext.current;
    if (!id) return;
    focusNext.current = null;
    const el = box.current?.querySelector<HTMLInputElement>(`input[data-node="${id}"]`);
    if (el) { el.focus(); el.select(); }
  });

  const apply = (edit: TreeEdit, follow = true) => {
    const r = editTree(text, [...marked], edit);
    if (r.refused) { setNote(r.refused); return; }
    setNote(null); setTyping(null);
    if (follow && r.focus) focusNext.current = r.focus;
    onChange({ tree: r.text, treeTargets: r.targets });
  };

  const tabs = (
    <div className="row" style={{ gap: 6, marginBottom: 6, alignItems: "center" }} role="tablist" aria-label="How to edit the tree">
      <button type="button" role="tab" aria-selected={mode === "build"} className={`btn small ${mode === "build" ? "primary" : ""}`} data-testid="tree-mode-build" onClick={() => setMode("build")}>Build</button>
      <button type="button" role="tab" aria-selected={mode === "text"} className={`btn small ${mode === "text" ? "primary" : ""}`} data-testid="tree-mode-text" onClick={() => setMode("text")}>Type as text</button>
      <span className="muted" style={{ fontSize: 12.5 }} data-testid="tree-stats">
        {tree.nodes.length} item{tree.nodes.length === 1 ? "" : "s"}, {tree.roots.length} at the top level, {marked.size} right destination{marked.size === 1 ? "" : "s"}
      </span>
    </div>
  );

  if (mode === "text") {
    return (
      <div data-testid="tree-builder" data-mode="text">
        {tabs}
        <textarea className="input mono" rows={9} value={text} data-testid="tree-text" spellCheck={false} aria-label="The menu tree, one label per line; indent by two spaces to put a line inside the one above"
          onKeyDown={(e) => { if (e.key === "Tab") { e.preventDefault(); const el = e.currentTarget; const at = el.selectionStart; const next = `${el.value.slice(0, at)}  ${el.value.slice(el.selectionEnd)}`; const r = retargetTree(text, [...marked], next); onChange({ tree: next, treeTargets: r.targets }); requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = at + 2; }); } }}
          onChange={(e) => {
            const r = retargetTree(text, [...marked], e.target.value);
            setNote(r.lost.length ? `No longer a right destination (renamed or removed): ${r.lost.join("; ")}` : null);
            onChange({ tree: e.target.value, treeTargets: r.targets });
          }} />
        <div className="muted" style={{ fontSize: 12.5 }}>One label per line; indent by two spaces (or press Tab) to put a line inside the one above. Ticked destinations follow their labels.</div>
        {note && <div className="chip warn" data-testid="tree-note" style={{ marginTop: 6, whiteSpace: "normal" }}>{note}</div>}
      </div>
    );
  }

  return (
    <div data-testid="tree-builder" data-mode="build" ref={box}>
      {tabs}
      <div role="tree" aria-label="Menu tree" style={{ maxHeight, overflowY: "auto", border: "1px solid var(--border)", borderRadius: 8, padding: "6px 8px" }}>
        {tree.nodes.map((n) => {
          const value = typing?.id === n.id ? typing.value : n.label;
          const key = (e: React.KeyboardEvent<HTMLInputElement>) => {
            if (e.key === "Enter") { e.preventDefault(); apply({ kind: "add_after", id: n.id }); }
            else if (e.key === "Tab") { e.preventDefault(); apply({ kind: e.shiftKey ? "outdent" : "indent", id: n.id }); }
            else if (e.altKey && e.key === "ArrowUp") { e.preventDefault(); apply({ kind: "up", id: n.id }); }
            else if (e.altKey && e.key === "ArrowDown") { e.preventDefault(); apply({ kind: "down", id: n.id }); }
            else if (e.key === "Backspace" && value === "") { e.preventDefault(); apply({ kind: "remove", id: n.id }); }
          };
          return (
            <div key={n.id} role="treeitem" aria-level={n.depth + 1} aria-selected={marked.has(n.id)} className="row" data-testid="tree-row" data-id={n.id}
              style={{ gap: 4, alignItems: "center", paddingLeft: n.depth * 22, margin: "2px 0" }}>
              <input type="checkbox" checked={marked.has(n.id)} data-testid={`tree-target-${n.id}`} title="A right destination" aria-label={`${treeLabelPath(tree, n.id)} is a right destination`}
                onChange={() => apply({ kind: "toggle_target", id: n.id }, false)} />
              <input className="input small" data-node={n.id} data-testid={`tree-label-${n.id}`} value={value} aria-label={`Label of item ${n.id}`} maxLength={120}
                style={{ flex: 1, minWidth: 120, fontWeight: n.children.length ? 600 : 400 }}
                onChange={(e) => {
                  const v = e.target.value;
                  setTyping({ id: n.id, value: v });
                  /* an empty label is not written to the tree: the item keeps its last name until something is typed or it is removed */
                  if (v.trim()) { const r = editTree(text, [...marked], { kind: "rename", id: n.id, label: v }); onChange({ tree: r.text, treeTargets: r.targets }); }
                }}
                onBlur={() => setTyping(null)} onKeyDown={key} />
              <button type="button" className="sg-opt-btn" title="Move up (Alt+↑)" aria-label={`Move ${n.label} up`} data-testid={`tree-up-${n.id}`} onClick={() => apply({ kind: "up", id: n.id })}>↑</button>
              <button type="button" className="sg-opt-btn" title="Move down (Alt+↓)" aria-label={`Move ${n.label} down`} data-testid={`tree-down-${n.id}`} onClick={() => apply({ kind: "down", id: n.id })}>↓</button>
              <button type="button" className="sg-opt-btn" title="Move out a level (Shift+Tab)" aria-label={`Move ${n.label} out a level`} data-testid={`tree-out-${n.id}`} disabled={n.depth === 0} onClick={() => apply({ kind: "outdent", id: n.id })}>←</button>
              <button type="button" className="sg-opt-btn" title="Put inside the item above (Tab)" aria-label={`Put ${n.label} inside the item above`} data-testid={`tree-in-${n.id}`} onClick={() => apply({ kind: "indent", id: n.id })}>→</button>
              <button type="button" className="sg-opt-btn" title="Add an item inside this one" aria-label={`Add an item inside ${n.label}`} data-testid={`tree-child-${n.id}`} onClick={() => apply({ kind: "add_child", id: n.id })}>＋</button>
              <button type="button" className="sg-opt-btn danger" title={n.children.length ? "Remove this item and everything inside it" : "Remove"} aria-label={`Remove ${n.label}`} data-testid={`tree-remove-${n.id}`} onClick={() => apply({ kind: "remove", id: n.id })}>×</button>
            </div>
          );
        })}
        {!tree.nodes.length && <div className="muted" style={{ padding: "4px 2px" }}>The tree is empty — add its first item.</div>}
      </div>
      <div className="row" style={{ gap: 8, marginTop: 6, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" className="btn small" data-testid="tree-add-root" disabled={tree.nodes.length >= MAX_TREE_NODES} onClick={() => apply({ kind: "add_root" })}>+ top-level item</button>
        <span className="muted" style={{ fontSize: 12.5, flex: "1 1 220px", minWidth: 0 }}>Tick every place that counts as finding it. Enter adds an item below; Tab moves it inside the one above.</span>
      </div>
      {note && <div className="chip warn" data-testid="tree-note" style={{ marginTop: 6, whiteSpace: "normal" }}>{note}</div>}
    </div>
  );
}
