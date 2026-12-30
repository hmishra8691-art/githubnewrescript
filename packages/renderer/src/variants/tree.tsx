"use client";
import React from "react";
import { treeOf, treeGiveUpLabelOf, treeResult, treeLabelPath, treeChain, MAX_TREE_PATH, uiText, type TreeAnswer } from "@rescript/engine";
import type { QRProps } from "../QuestionRenderer";
import { registerVariantRenderer } from "./registry";

/**
 * TREE TEST — the respondent's screen (engine treeTest.ts holds the answer and what it means).
 *
 * A text-only menu, top level first. Opening an item shows what is under it and closes its siblings, as a site's
 * menu would; an item with nothing under it is a place to stop. "I'd find it here" on the item that is open
 * gives the answer; it can be changed until the page is left. Every item opened is recorded in order, with the
 * time from the tree being shown, so a detour and a hesitation are both visible afterwards.
 *
 * Every item is a button: mouse, touch and keyboard work the same way, and the open branch is announced.
 */
export function TreeTest(p: QRProps) {
  const tree = React.useMemo(() => treeOf(p.q), [p.q.settings.tree]); // eslint-disable-line react-hooks/exhaustive-deps
  const ro = !!p.q.settings.readOnly;
  /* the screen's own words, in the respondent's language (engine taskWords.ts) */
  const t = (id: string, params?: Record<string, unknown>) => uiText(p.ui, id, params);
  const giveUp = treeGiveUpLabelOf(p.q);
  const stored = treeResult(p.q, p.value, tree);
  const prior = (p.value && typeof p.value === "object" ? p.value : null) as TreeAnswer | null;
  const [open, setOpen] = React.useState<string | null>(stored.chosen);
  const path = React.useRef<string[]>(stored.path);
  const shownAt = React.useRef<number | null>(null);
  React.useEffect(() => { if (shownAt.current == null) shownAt.current = Date.now(); }, []);
  const seconds = () => (shownAt.current == null ? undefined : Math.round((Date.now() - shownAt.current) / 100) / 10);
  const chain = open ? treeChain(tree, open) : [];

  const visit = (id: string) => {
    if (ro) return;
    if (path.current.length < MAX_TREE_PATH) path.current = [...path.current, id];
    /* opening the item that is already open closes it, back to its parent */
    setOpen(open === id ? tree.byId.get(id)?.parent ?? null : id);
    /* looking further withdraws an answer already given: the answer is where they STOP */
    if (prior && (prior.chosen || prior.gaveUp)) p.onChange(undefined);
  };
  const choose = (id: string) => { if (!ro) p.onChange({ h: tree.hash, path: path.current, chosen: id, t: seconds() } satisfies TreeAnswer); };
  const surrender = () => { if (!ro) p.onChange({ h: tree.hash, path: path.current, chosen: null, gaveUp: true, t: seconds() } satisfies TreeAnswer); };

  if (!tree.nodes.length) return <div className="rs-geo-note" data-testid="rs-tree-empty">{t("tree_empty")}</div>;

  const level = (ids: string[], depth: number): React.ReactNode => (
    <ul className="rs-tree-level" role={depth === 0 ? "tree" : "group"}>
      {ids.map((id) => {
        const n = tree.byId.get(id)!;
        const isOpen = chain.includes(id);
        const here = open === id;
        const picked = stored.chosen === id;
        return (
          <li key={id} role="treeitem" aria-expanded={n.children.length ? isOpen : undefined} aria-selected={picked}>
            <button type="button" className={`rs-tree-item ${isOpen ? "open" : ""} ${picked ? "picked" : ""}`} data-testid="rs-tree-item" data-id={id} disabled={ro} onClick={() => visit(id)}>
              <span className="rs-tree-caret" aria-hidden="true">{n.children.length ? (isOpen ? "▾" : "▸") : "·"}</span>{n.label}
            </button>
            {here && !picked && (
              <button type="button" className="rs-tree-here" data-testid="rs-tree-here" disabled={ro} onClick={() => choose(id)}>{t("tree_here")}</button>
            )}
            {picked && <span className="rs-tree-chosen" data-testid="rs-tree-chosen">{t("tree_chosen")}</span>}
            {isOpen && n.children.length > 0 && level(n.children, depth + 1)}
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="rs-tree" data-testid="rs-tree">
      {level(tree.roots, 0)}
      <div className="rs-tree-foot">
        <span className="rs-geo-note" role="status" aria-live="polite" data-testid="rs-tree-status">
          {stored.chosen ? t("tree_status_answer", { place: treeLabelPath(tree, stored.chosen) }) : stored.outcome === "gave_up" ? t("tree_status_gave_up") : open ? t("tree_status_open", { place: treeLabelPath(tree, open) }) : t("tree_status_start")}
        </span>
        {giveUp && stored.outcome !== "gave_up" && !stored.chosen && <button type="button" className="rs-btn-mini" data-testid="rs-tree-giveup" disabled={ro} onClick={surrender}>{giveUp}</button>}
      </div>
    </div>
  );
}

registerVariantRenderer("treetest", TreeTest);
registerVariantRenderer("base:tree_test", TreeTest);
