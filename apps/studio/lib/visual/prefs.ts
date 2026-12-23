/**
 * WHAT THE VISUAL BUILDERS REMEMBER ON THIS BROWSER (2026-12-23): which editor a quota or a list was last opened
 * in, and which notes someone has read and set aside. None of it is part of the survey: it is not saved with it,
 * not versioned, and another person (or another browser) starts without it. Kept in the browser's own storage,
 * one small document per survey, and read defensively: a document that is missing, unreadable or the wrong shape
 * is the same as an empty one.
 */
export type EditorMode = "visual" | "advanced";
/**
 * The shape of a quota's table as someone left it (2026-12-24): per table, per question, which answers are kept in
 * the table and which conditions were written. It only says what is SHOWN. Which rows are in the quota is read from
 * the quota's cells and from nothing else, so this can be stale, missing or wrong without the quota meaning
 * anything different: at worst an answer with no ticked row is shown as taken out.
 */
export interface StoredStep { questionId: string; codes: string[]; mode?: "none" | "all"; row?: string; range?: { min?: string; max?: string; minOpen?: boolean; maxOpen?: boolean }; text?: { op: "contains" | "eq"; value: string } }
export interface StoredLayout { tables: { dims: { key: string; on: string[]; extra: StoredStep[] }[] }[] }
export interface VisualPrefs { mode: Record<string, EditorMode>; dismissed: Record<string, string[]>; layout: Record<string, StoredLayout> }

export const emptyPrefs = (): VisualPrefs => ({ mode: {}, dismissed: {}, layout: {} });
const str = (v: unknown): v is string => typeof v === "string";
function step(v: unknown): StoredStep | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!str(o.questionId) || !Array.isArray(o.codes) || !o.codes.every(str)) return null;
  const out: StoredStep = { questionId: o.questionId, codes: o.codes as string[] };
  if (o.mode === "none" || o.mode === "all") out.mode = o.mode;
  if (str(o.row)) out.row = o.row;
  const r = o.range as Record<string, unknown> | undefined;
  if (r && typeof r === "object") out.range = { ...(str(r.min) ? { min: r.min } : {}), ...(str(r.max) ? { max: r.max } : {}), ...(r.minOpen === true ? { minOpen: true } : {}), ...(r.maxOpen === true ? { maxOpen: true } : {}) };
  const t = o.text as Record<string, unknown> | undefined;
  if (t && typeof t === "object" && str(t.value) && (t.op === "eq" || t.op === "contains")) out.text = { op: t.op, value: t.value };
  return out;
}
function layoutOf(v: unknown): StoredLayout | null {
  const tables = (v as { tables?: unknown } | null)?.tables;
  if (!Array.isArray(tables)) return null;
  const out: StoredLayout = { tables: [] };
  for (const t of tables.slice(0, 20)) {
    const dims = (t as { dims?: unknown } | null)?.dims;
    if (!Array.isArray(dims) || !dims.length) continue;
    const kept = dims.map((d) => { const o = d as Record<string, unknown> | null; return o && str(o.key) ? { key: o.key, on: Array.isArray(o.on) ? (o.on.filter(str) as string[]).slice(0, 2000) : [], extra: Array.isArray(o.extra) ? (o.extra.map(step).filter(Boolean) as StoredStep[]).slice(0, 500) : [] } : null; });
    if (kept.every(Boolean)) out.tables.push({ dims: kept as StoredLayout["tables"][number]["dims"] });
  }
  return out;
}
export const prefsKey = (scope: "quota" | "listfill", surveyId: string) => `rescript.visual.${scope}.${surveyId}`;

/** A note is remembered by its words. Old notes are dropped past this many, oldest first, so the document cannot grow without end. */
export const MAX_DISMISSED = 40;

export function parsePrefs(raw: string | null | undefined): VisualPrefs {
  const out = emptyPrefs();
  if (!raw) return out;
  let doc: unknown;
  try { doc = JSON.parse(raw); } catch { return out; }
  if (!doc || typeof doc !== "object") return out;
  const d = doc as { mode?: unknown; dismissed?: unknown };
  if (d.mode && typeof d.mode === "object") for (const [k, v] of Object.entries(d.mode as Record<string, unknown>)) if (v === "visual" || v === "advanced") out.mode[k] = v;
  if (d.dismissed && typeof d.dismissed === "object") for (const [k, v] of Object.entries(d.dismissed as Record<string, unknown>)) {
    if (Array.isArray(v)) out.dismissed[k] = v.filter((x): x is string => typeof x === "string").slice(-MAX_DISMISSED);
  }
  const lay = (doc as { layout?: unknown }).layout;
  if (lay && typeof lay === "object") for (const [k, v] of Object.entries(lay as Record<string, unknown>)) { const l = layoutOf(v); if (l) out.layout[k] = l; }
  return out;
}

export const withMode = (p: VisualPrefs, id: string, mode: EditorMode): VisualPrefs => ({ ...p, mode: { ...p.mode, [id]: mode } });
export function withDismissed(p: VisualPrefs, id: string, text: string): VisualPrefs {
  const list = (p.dismissed[id] ?? []).filter((t) => t !== text);
  return { ...p, dismissed: { ...p.dismissed, [id]: [...list, text].slice(-MAX_DISMISSED) } };
}
export const withNotesRestored = (p: VisualPrefs, id: string): VisualPrefs => ({ ...p, dismissed: { ...p.dismissed, [id]: [] } });
export const withLayout = (p: VisualPrefs, id: string, layout: StoredLayout): VisualPrefs => ({ ...p, layout: { ...p.layout, [id]: layout } });

/** Forget what belongs to quotas or lists that no longer exist, so a deleted quota's choices do not linger. */
export function prunePrefs(p: VisualPrefs, liveIds: readonly string[]): VisualPrefs {
  const live = new Set(liveIds);
  const keep = <T,>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).filter(([k]) => live.has(k)));
  return { mode: keep(p.mode), dismissed: keep(p.dismissed), layout: keep(p.layout ?? {}) };
}
