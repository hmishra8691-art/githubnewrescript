/**
 * "THIS TRANSCRIPT'S ANALYSIS IS TO BE WRITTEN" — the mark, as plain functions over a transcript's `meta`
 * (2026-12-10). The mark is `meta.sessionAnalysisWanted`; the analysis, once written, is `meta.sessionAnalysis`.
 * Kept apart from the database code so the rules can be tested as they are:
 *
 *   · a transcript is marked once, and never when it already has an analysis
 *   · a turn to write it is taken by raising `tries` and holding a lease — BEFORE the model is called, so an attempt
 *     that is cut off (a function that ran out of time) still counts, and three attempts is the most ever paid for
 *   · a turn is refused while someone else's lease is live
 *   · a failure lets go of the lease and says why; writing the analysis removes the mark
 */
export interface AnalysisWanted { by: string | null; at: string; tries: number; leaseUntil?: string; error?: string }
export const ANALYSIS_MAX_TRIES = 3;
type Meta = Record<string, unknown>;

export function wantedOf(meta: unknown): AnalysisWanted | null {
  const w = (meta && typeof meta === "object" ? (meta as Meta).sessionAnalysisWanted : null) as AnalysisWanted | null;
  return w && typeof w === "object" && typeof w.at === "string" ? { by: typeof w.by === "string" ? w.by : null, at: w.at, tries: Number(w.tries) || 0, ...(typeof w.leaseUntil === "string" ? { leaseUntil: w.leaseUntil } : {}), ...(typeof w.error === "string" ? { error: w.error } : {}) } : null;
}
export function hasAnalysis(meta: unknown): boolean {
  const a = (meta && typeof meta === "object" ? (meta as Meta).sessionAnalysis : null) as { status?: string; analysis?: unknown } | null;
  return !!a && a.status === "ready" && !!a.analysis && typeof a.analysis === "object";
}

/** the meta with the mark, or null when nothing is to change (it has an analysis, or is marked already) */
export function markWanted(meta: Meta, by: string | null, now: string): Meta | null {
  return hasAnalysis(meta) || wantedOf(meta) ? null : { ...meta, sessionAnalysisWanted: { by, at: now, tries: 0 } satisfies AnalysisWanted };
}

/** take a turn: the meta to write and the claim — or null when it is not wanted, is being written, or has been tried enough */
export function claimWantedMeta(meta: Meta, nowMs: number, leaseSeconds = 300): { meta: Meta; claim: AnalysisWanted } | null {
  const w = wantedOf(meta);
  if (!w || hasAnalysis(meta) || w.tries >= ANALYSIS_MAX_TRIES || (w.leaseUntil && Date.parse(w.leaseUntil) > nowMs)) return null;
  const claim: AnalysisWanted = { by: w.by, at: w.at, tries: w.tries + 1, leaseUntil: new Date(nowMs + leaseSeconds * 1000).toISOString() };
  return { meta: { ...meta, sessionAnalysisWanted: claim }, claim };
}

/** an attempt ended without an analysis: the reason on the mark, the lease let go */
export function failWantedMeta(meta: Meta, error: string): Meta | null {
  const w = wantedOf(meta);
  if (!w) return null;
  return { ...meta, sessionAnalysisWanted: { by: w.by, at: w.at, tries: w.tries, error: error.slice(0, 300) } satisfies AnalysisWanted };
}

/** the analysis is written (or there is nothing to analyse): the mark goes */
export function clearWantedMeta(meta: Meta): Meta {
  const { sessionAnalysisWanted: _w, ...rest } = meta;
  void _w;
  return rest;
}
