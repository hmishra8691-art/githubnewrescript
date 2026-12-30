"use client";
import React from "react";
import { registerVariantSettings, type VariantSettingsProps } from "./registry";
import { treeOf, treeTargetsOf, lintTreeTest } from "@rescript/engine";
import { TreeBuilder } from "../TreeBuilder";

/**
 * Studio authoring for the Tree Test (engine treeTest.ts): the tree builder (TreeBuilder.tsx — the tree built row by
 * row or typed as text, the right destinations ticked on it) and the give-up choice. The question text is the task.
import { treeOf, treeTargetsOf, treeLabelPath, lintTreeTest } from "@rescript/engine";

/**
 * Studio authoring for the Tree Test (engine treeTest.ts): the menu as indented lines, the right destinations
 * ticked on the tree as it parses, and the give-up choice. The question text is the task.
 */
function TreeSettings({ q, patchSettings }: VariantSettingsProps) {
  const st = q.settings as { tree?: string; treeTargets?: string[]; treeGiveUp?: string | false };
  const tree = treeOf(q);
  const targets = treeTargetsOf(q, tree);
  const problems = lintTreeTest(q);
  const giveOn = st.treeGiveUp !== false;
  return (
    <div data-testid="tree-settings">
      <div className="f"><span className="flabel">Menu tree</span>
        <TreeBuilder text={st.tree ?? ""} targets={targets} onChange={(next) => patchSettings(next as never)} />
      </div>
      <div className="muted" style={{ fontSize: 12.5 }}>
        The question text is the task the respondent is given. Changing the tree after responses have come in sets those responses aside in the results.
  const toggle = (id: string) => patchSettings({ treeTargets: targets.includes(id) ? targets.filter((x) => x !== id) : [...targets, id] } as never);
  const giveOn = st.treeGiveUp !== false;
  return (
    <div data-testid="tree-settings">
      <label className="f"><span>Menu tree — one label per line; indent by two spaces to put a line inside the one above</span>
        <textarea className="input mono" rows={9} value={st.tree ?? ""} data-testid="tree-text" spellCheck={false}
          onKeyDown={(e) => { if (e.key === "Tab") { e.preventDefault(); const el = e.currentTarget; const at = el.selectionStart; const next = `${el.value.slice(0, at)}  ${el.value.slice(el.selectionEnd)}`; patchSettings({ tree: next } as never); requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = at + 2; }); } }}
          onChange={(e) => patchSettings({ tree: e.target.value } as never)} /></label>
      <div className="muted" style={{ fontSize: 12.5, marginTop: -4 }} data-testid="tree-stats">
        {tree.nodes.length} item{tree.nodes.length === 1 ? "" : "s"}, {tree.roots.length} at the top level. The question text is the task the respondent is given.
        {" "}Changing the tree after responses have come in sets those responses aside in the results.
      </div>
      <div className="f" style={{ marginTop: 10 }}>
        <span className="flabel">Right destinations — tick every place that counts as finding it</span>
        <div data-testid="tree-targets" style={{ maxHeight: 260, overflowY: "auto", border: "1px solid var(--border)", borderRadius: 8, padding: "6px 10px" }}>
          {tree.nodes.map((n) => (
            <label key={n.id} className="row" style={{ gap: 6, paddingLeft: n.depth * 18, fontSize: 13.5, alignItems: "center" }} title={treeLabelPath(tree, n.id)}>
              <input type="checkbox" checked={targets.includes(n.id)} data-testid={`tree-target-${n.id}`} onChange={() => toggle(n.id)} />
              <span style={{ fontWeight: n.children.length ? 600 : 400 }}>{n.label}</span>
            </label>
          ))}
          {!tree.nodes.length && <span className="muted">Type the tree above.</span>}
        </div>
      </div>
      <label className="row" style={{ gap: 6, fontSize: 13, marginTop: 10 }}>
        <input type="checkbox" checked={giveOn} data-testid="tree-giveup-on" onChange={(e) => patchSettings({ treeGiveUp: e.target.checked ? undefined : false } as never)} />
        let respondents give up — so that not finding it is recorded as such, not as a guess
      </label>
      {giveOn && (
        <label className="f" style={{ maxWidth: 320 }}><span>Its wording</span>
          <input className="input" value={typeof st.treeGiveUp === "string" ? st.treeGiveUp : ""} placeholder="I can't find it" data-testid="tree-giveup-label"
            onChange={(e) => patchSettings({ treeGiveUp: e.target.value || undefined } as never)} /></label>
      )}
      {problems.length > 0 && <ul className="muted" data-testid="tree-problems" style={{ fontSize: 12.5, margin: "6px 0 0 16px" }}>{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
    </div>
  );
}

registerVariantSettings("treetest", (p) => <TreeSettings {...p} />);
