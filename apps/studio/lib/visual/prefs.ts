/**
 * WHAT THE VISUAL BUILDERS REMEMBER ON THIS BROWSER (2026-12-23): which editor a quota or a list was last opened
 * in, and which notes someone has read and set aside. None of it is part of the survey: it is not saved with it,
 * not versioned, and another person (or another browser) starts without it. Kept in the browser's own storage,
 * one small document per survey, and read defensively: a document that is missing, unreadable or the wrong shape
 * is the same as an empty one.
 */
export type EditorMode = "visual" | "advanced";
export interface VisualPrefs { mode: Record<string, EditorMode>; dismissed: Record<string, string[]> }

export const emptyPrefs = (): VisualPrefs => ({ mode: {}, dismissed: {} });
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
  return out;
}

export const withMode = (p: VisualPrefs, id: string, mode: EditorMode): VisualPrefs => ({ ...p, mode: { ...p.mode, [id]: mode } });
export function withDismissed(p: VisualPrefs, id: string, text: string): VisualPrefs {
  const list = (p.dismissed[id] ?? []).filter((t) => t !== text);
  return { ...p, dismissed: { ...p.dismissed, [id]: [...list, text].slice(-MAX_DISMISSED) } };
}
export const withNotesRestored = (p: VisualPrefs, id: string): VisualPrefs => ({ ...p, dismissed: { ...p.dismissed, [id]: [] } });

/** Forget what belongs to quotas or lists that no longer exist, so a deleted quota's choices do not linger. */
export function prunePrefs(p: VisualPrefs, liveIds: readonly string[]): VisualPrefs {
  const live = new Set(liveIds);
  return { mode: Object.fromEntries(Object.entries(p.mode).filter(([k]) => live.has(k))), dismissed: Object.fromEntries(Object.entries(p.dismissed).filter(([k]) => live.has(k))) };
}
