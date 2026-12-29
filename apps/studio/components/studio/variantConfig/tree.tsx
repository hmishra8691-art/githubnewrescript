"use client";
import React from "react";
import { registerVariantSettings, type VariantSettingsProps } from "./registry";
import { treeOf, treeTargetsOf, lintTreeTest } from "@rescript/engine";
import { TreeBuilder } from "../TreeBuilder";

/**
 * Studio authoring for the Tree Test (engine treeTest.ts): the tree builder (TreeBuilder.tsx — the tree built row by
 * row or typed as text, the right destinations ticked on it) and the give-up choice. The question text is the task.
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
