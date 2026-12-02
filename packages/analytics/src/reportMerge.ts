/**
 * TWO PEOPLE IN ONE REPORT (Level 5 roadmap R11, Phase 3 — 2026-12-02): merging two edits, and a history of saves.
 *
 * Until now a report was saved whole, and a save made on an older copy was refused: "someone else saved this,
 * reload". Reloading meant losing your own edits. This is what replaces the refusal:
 *
 *   diffReport(a, b)              what changed between two definitions, block by block, in words
 *   mergeReport(base, mine, theirs)   a three-way merge. `base` is the copy both started from, `theirs` is what is
 *                                 saved now, `mine` is what is being saved. Changes to different blocks, or to
 *                                 different settings, both survive. Only a change to the SAME block or setting is a
 *                                 conflict, and a conflict is never settled silently: the caller is told each one
 *                                 and chooses whose version to keep.
 *
 * The unit is the block (a report) or the widget (a dashboard), matched by id. Two people editing different words
 * of the same text block conflict; this merges blocks, not characters, and it is not live co-editing (nobody sees
 * the other's cursor). Pure; the route keeps the history and decides when to merge.
 */
type Json = unknown;
interface Item { id: string; [k: string]: Json }
export interface ReportLike { title?: string; blocks?: Item[]; widgets?: Item[]; [k: string]: Json }

/** stable text for comparing two values: key order does not matter */
export function stableText(v: Json): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(stableText).join(",")}]`;
  const o = v as Record<string, Json>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableText(o[k])}`).join(",")}}`;
}
const same = (a: Json, b: Json) => stableText(a) === stableText(b);
const listKey = (d: ReportLike): "blocks" | "widgets" => (Array.isArray(d.widgets) && !Array.isArray(d.blocks) ? "widgets" : "blocks");
const itemsOf = (d: ReportLike, key: "blocks" | "widgets"): Item[] => (Array.isArray(d[key]) ? (d[key] as Item[]).filter((x) => x && typeof x === "object" && typeof x.id === "string") : []);
const labelOf = (it: Item | undefined, noun: string) => { const t = typeof it?.title === "string" && it.title.trim() ? `“${it.title.trim().slice(0, 60)}”` : null; const type = typeof it?.type === "string" ? it.type.replace(/_/g, " ") : noun; return t ? `${type} ${t}` : `a ${type} ${noun === type ? "" : noun}`.trim(); };
const FIELD_WORDS: Record<string, string> = { title: "the title", subtitle: "the subtitle", themeId: "the theme", mode: "live or snapshot", viewerSegments: "the viewer segments", viewerFilters: "the viewer filters", drillDown: "the drill-down", branding: "the branding", minBase: "the minimum base", crossFilter: "cross-filtering", hero: "the header", bands: "the bands", story: "the story" };
const fieldWord = (k: string) => FIELD_WORDS[k] ?? `“${k}”`;

export interface ReportChange { where: "item" | "field" | "order"; id?: string; field?: string; change: "added" | "removed" | "edited" | "moved"; label: string }
export interface ReportDiff { changes: ReportChange[]; summary: string }

export function diffReport(a: ReportLike, b: ReportLike): ReportDiff {
  const key = listKey(b), noun = key === "widgets" ? "widget" : "block";
  const A = itemsOf(a, key), B = itemsOf(b, key);
  const am = new Map(A.map((x) => [x.id, x])), bm = new Map(B.map((x) => [x.id, x]));
  const changes: ReportChange[] = [];
  for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => k !== "blocks" && k !== "widgets").sort()) if (!same(a[k], b[k])) changes.push({ where: "field", field: k, change: "edited", label: fieldWord(k) });
  for (const x of B) if (!am.has(x.id)) changes.push({ where: "item", id: x.id, change: "added", label: labelOf(x, noun) });
  for (const x of A) if (!bm.has(x.id)) changes.push({ where: "item", id: x.id, change: "removed", label: labelOf(x, noun) });
  for (const x of B) { const o = am.get(x.id); if (o && !same(o, x)) changes.push({ where: "item", id: x.id, change: "edited", label: labelOf(x, noun) }); }
  const keptA = A.filter((x) => bm.has(x.id)).map((x) => x.id), keptB = B.filter((x) => am.has(x.id)).map((x) => x.id);
  if (keptA.join("\u0000") !== keptB.join("\u0000")) changes.push({ where: "order", change: "moved", label: `the order of the ${noun}s` });
  const n = (c: ReportChange["change"]) => changes.filter((x) => x.where === "item" && x.change === c);
  const parts = [
    ...(["added", "removed", "edited"] as const).flatMap((c) => { const xs = n(c); return xs.length === 0 ? [] : xs.length <= 2 ? [`${c} ${xs.map((x) => x.label).join(" and ")}`] : [`${c} ${xs.length} ${noun}s`]; }),
    ...(changes.some((x) => x.where === "order") ? [`reordered the ${noun}s`] : []),
    ...(changes.filter((x) => x.where === "field").length ? [`changed ${changes.filter((x) => x.where === "field").map((x) => x.label).join(", ")}`] : []),
  ];
  const text = parts.join("; ");
  return { changes, summary: text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}.` : "No change." };
}

export interface MergeConflict { where: "item" | "field"; id?: string; field?: string; label: string; what: string }
export interface ReportMerge {
  /** the merged definition; where there is a conflict it holds the side named by `prefer` */
  merged: ReportLike;
  conflicts: MergeConflict[];
  clean: boolean;
  /** what each side contributed, in words */
  mine: string; theirs: string;
  notes: string[];
}

export function mergeReport(base: ReportLike, mine: ReportLike, theirs: ReportLike, prefer: "mine" | "theirs" = "mine"): ReportMerge {
  const key = listKey(theirs), noun = key === "widgets" ? "widget" : "block";
  const conflicts: MergeConflict[] = [], notes: string[] = [];
  const out: ReportLike = {};
  /* settings: whichever side changed it; both, differently: a conflict */
  for (const k of [...new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])].filter((k) => k !== "blocks" && k !== "widgets")) {
    const b = base[k], m = mine[k], t = theirs[k];
    const mc = !same(b, m), tc = !same(b, t);
    let v: Json;
    if (mc && tc && !same(m, t)) { conflicts.push({ where: "field", field: k, label: fieldWord(k), what: `You both changed ${fieldWord(k)}.` }); v = prefer === "mine" ? m : t; }
    else v = mc ? m : t;
    if (v !== undefined) out[k] = v;
  }
  const B = new Map(itemsOf(base, key).map((x) => [x.id, x])), M = new Map(itemsOf(mine, key).map((x) => [x.id, x])), T = new Map(itemsOf(theirs, key).map((x) => [x.id, x]));
  const keep = new Map<string, Item>();
  for (const id of new Set([...B.keys(), ...M.keys(), ...T.keys()])) {
    const b = B.get(id), m = M.get(id), t = T.get(id);
    const label = labelOf(m ?? t ?? b, noun);
    if (!b) {
      /* added since the common copy */
      if (m && t && !same(m, t)) { conflicts.push({ where: "item", id, label, what: `You both added ${label} and they differ.` }); keep.set(id, prefer === "mine" ? m : t); }
      else if (m ?? t) keep.set(id, (m ?? t)!);
      continue;
    }
    const mc = !m || !same(b, m), tc = !t || !same(b, t);
    if (!mc && !tc) { keep.set(id, b); continue; }
    if (mc && !tc) { if (m) keep.set(id, m); continue; }
    if (!mc && tc) { if (t) keep.set(id, t); continue; }
    /* both changed it */
    if (!m && !t) continue;
    if (m && t && same(m, t)) { keep.set(id, m); continue; }
    if (!m || !t) {
      conflicts.push({ where: "item", id, label, what: !m ? `You removed ${label}; the other person edited it.` : `The other person removed ${label}; you edited it.` });
      const chosen = prefer === "mine" ? m : t;
      if (chosen) keep.set(id, chosen);
      continue;
    }
    conflicts.push({ where: "item", id, label, what: `You both edited ${label}.` });
    keep.set(id, prefer === "mine" ? m : t);
  }
  /* order: the saved order, unless only I reordered; what the other side added goes after the item it followed there */
  const order = (xs: Item[]) => xs.map((x) => x.id);
  const bo = order(itemsOf(base, key)), mo = order(itemsOf(mine, key)), to = order(itemsOf(theirs, key));
  const common = (xs: string[], other: Set<string>) => xs.filter((id) => other.has(id)).join("\u0000");
  const iMoved = common(bo, new Set(mo)) !== common(mo, new Set(bo)), theyMoved = common(bo, new Set(to)) !== common(to, new Set(bo));
  if (iMoved && theyMoved && common(mo, new Set(to)) !== common(to, new Set(mo))) notes.push(`You both reordered the ${noun}s; the ${prefer === "mine" ? "order you set" : "saved order"} is kept.`);
  const lead = iMoved && (!theyMoved || prefer === "mine") ? mo : to, follow = lead === mo ? to : mo;
  const seq = lead.filter((id) => keep.has(id));
  follow.forEach((id, i) => {
    if (!keep.has(id) || seq.includes(id)) return;
    let at = -1;
    for (let j = i - 1; j >= 0 && at < 0; j--) at = seq.indexOf(follow[j]);
    seq.splice(at + 1, 0, id);
  });
  out[key] = seq.map((id) => keep.get(id)!);
  return { merged: out, conflicts, clean: conflicts.length === 0, mine: diffReport(base, mine).summary, theirs: diffReport(base, theirs).summary, notes };
}
