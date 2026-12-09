import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NextResponse } from "next/server";
import {
  ANALYSIS_MAX_TOKENS, SESSION_ANALYSIS_SCHEMA, SESSION_ANALYSIS_SYSTEM, analysisFingerprint, analysisWindows, fakeSessionAnalysis, quoteText, readSessionAnalysis,
  sessionAnalysisInput, sessionAnalysisPrompt, sessionCombinePrompt, sessionAnalysisBlocks, sessionAnalysisSections, type SessionAnalysis, type SessionSource, type SessionTurn, type CheckedQuote,
} from "@rescript/analytics";
import type { ModelRunner } from "./synthesisStore";
import { ANALYSIS_MAX_TRIES, claimWantedMeta, clearWantedMeta, failWantedMeta, markWanted, wantedOf, type AnalysisWanted } from "./sessionAnalysisMark";
export { ANALYSIS_MAX_TRIES, wantedOf, type AnalysisWanted } from "./sessionAnalysisMark";

/**
 * THE ANALYSIS OF ONE SESSION — RUN AND KEPT (2026-12-10). The rules are `@rescript/analytics`
 * qual/sessionAnalysis.ts; this file calls the model (through the project's metered runner), checks what comes back,
 * and keeps the result WITH THE TRANSCRIPT it was written from: `qual_transcripts.meta.sessionAnalysis`. No new
 * table — so it needs no migration, an analysis can never outlive or be separated from its transcript, and
 * deleting a transcript deletes its analysis.
 *
 *   one call when the session fits one window (about an hour of talk); a longer one is read in parts, then one
 *   more call combines the parts. Every call is metered to the project. The result of the last call is checked
 *   against the WHOLE transcript, so a combine step cannot introduce a turn or a quote that is not there.
 */

export interface StoredSessionAnalysis {
  status: "ready";
  at: string;
  by: string | null;
  origin: "ai" | "fake";
  calls: number;
  parts: number;
  /** what the transcript was when this was written (analysisFingerprint): a different one now means it is out of date */
  fingerprint: string;
  analysis: SessionAnalysis;
  /** bumped by every edit: an edit made on an older one is refused, so two people cannot overwrite each other */
  rev?: number;
  /** a researcher has changed it since the AI wrote it */
  edited?: { at: string; by: string | null };
}

/**
 * "THIS TRANSCRIPT'S ANALYSIS IS TO BE WRITTEN" (2026-12-10) — a mark on the transcript's own row
 * (`meta.sessionAnalysisWanted`), set when a transcript is made by any path (a finalized live session, a closed
 * text group, a transcribed recording, an import, an AI interview) while the study has automatic analysis on.
 * The page writes it when someone opens the tab; the qualitative cron writes it when nobody does. `tries` is
 * raised BEFORE each attempt, so an attempt that is cut off still counts and three is the most that is paid for.
 */
/** is automatic analysis on for this study? On unless someone turned it off (`qual_codings.settings.sessionAnalysisAuto: false`). */
export async function analysisAutoOn(db: SupabaseClient, surveyId: string): Promise<boolean> {
  const r = await db.from("qual_codings").select("settings").eq("survey_id", surveyId).maybeSingle();
  return (r.data?.settings as { sessionAnalysisAuto?: unknown } | null | undefined)?.sessionAnalysisAuto !== false;
}

async function patchMeta(db: SupabaseClient, surveyId: string, transcriptId: string, change: (meta: Record<string, unknown>) => Record<string, unknown> | null): Promise<boolean> {
  const cur = await db.from("qual_transcripts").select("meta").eq("survey_id", surveyId).eq("id", transcriptId).maybeSingle();
  if (cur.error || !cur.data) return false;
  const next = change({ ...((cur.data.meta as Record<string, unknown> | null) ?? {}) });
  if (!next) return false;
  const w = await db.from("qual_transcripts").update({ meta: next }).eq("survey_id", surveyId).eq("id", transcriptId);
  return !w.error;
}

/** mark a new transcript's analysis as wanted (no model call here). Nothing when the study has it off, or it already has one. */
export async function requestSessionAnalysis(db: SupabaseClient, surveyId: string, transcriptId: string, userId: string | null): Promise<boolean> {
  if (!(await analysisAutoOn(db, surveyId))) return false;
  return patchMeta(db, surveyId, transcriptId, (meta) => markWanted(meta, userId, new Date().toISOString()));
}

/**
 * Take the turn to write a wanted analysis: raise `tries`, hold a lease. Null when it is not wanted any more, is
 * being written by someone else, or has been tried the most it may be.
 */
export async function claimWanted(db: SupabaseClient, surveyId: string, transcriptId: string, leaseSeconds = 300): Promise<AnalysisWanted | null> {
  let claimed: AnalysisWanted | null = null;
  await patchMeta(db, surveyId, transcriptId, (meta) => { const c = claimWantedMeta(meta, Date.now(), leaseSeconds); if (!c) return null; claimed = c.claim; return c.meta; });
  return claimed;
}

/** an attempt ended without an analysis: say why on the mark and let go of the lease */
export async function failWanted(db: SupabaseClient, surveyId: string, transcriptId: string, error: string): Promise<void> {
  await patchMeta(db, surveyId, transcriptId, (meta) => failWantedMeta(meta, error));
}

export async function runSessionAnalysis(runner: ModelRunner, src: SessionSource, opts: { names: readonly string[]; seed: string }): Promise<{ analysis: SessionAnalysis; parts: number } | { response: NextResponse } | { empty: string }> {
  const input = sessionAnalysisInput(src, { names: opts.names });
  if (!input.participants.length) return { empty: "This transcript has no participant turns to analyse (only the moderator spoke, or it is empty)." };
  const windows = analysisWindows(input);
  const call = (prompt: (nonce: string) => string, fake: () => unknown, seed: string) => runner.run({ system: SESSION_ANALYSIS_SYSTEM, prompt, maxTokens: ANALYSIS_MAX_TOKENS, schema: SESSION_ANALYSIS_SCHEMA as unknown as Record<string, unknown>, schemaName: "session_analysis", fake, seed });
  if (windows.length === 1) {
    const r = await call((nonce) => sessionAnalysisPrompt(input, input.turns, { nonce }), () => fakeSessionAnalysis(input), `${opts.seed}:1`);
    if (!r.ok) return { response: r.response };
    return { analysis: readSessionAnalysis(r.value, input), parts: 1 };
  }
  const parts: unknown[] = [];
  for (let i = 0; i < windows.length; i++) {
    const r = await call((nonce) => sessionAnalysisPrompt(input, windows[i], { nonce, part: { index: i + 1, of: windows.length } }), () => fakeSessionAnalysis(input, windows[i]), `${opts.seed}:p${i + 1}`);
    if (!r.ok) return { response: r.response };
    parts.push(r.value);
  }
  const combined = await call((nonce) => sessionCombinePrompt(input, parts, { nonce }), () => fakeSessionAnalysis(input), `${opts.seed}:combine`);
  if (!combined.ok) return { response: combined.response };
  return { analysis: readSessionAnalysis(combined.value, input), parts: windows.length };
}

interface TranscriptRow { id: string; title: string; segments: SessionTurn[]; speakers: SessionSource["speakers"]; meta: Record<string, unknown> | null; session_id: string | null; status: string; created_at: string }

export async function loadTranscript(db: SupabaseClient, surveyId: string, transcriptId: string): Promise<TranscriptRow | null> {
  const r = await db.from("qual_transcripts").select("id, title, segments, speakers, meta, session_id, status, created_at").eq("survey_id", surveyId).eq("id", transcriptId).maybeSingle();
  if (r.error) throw new Error(`transcript: ${r.error.message}`);
  return (r.data as TranscriptRow | null) ?? null;
}

/** keep the analysis in the transcript's own row; other keys of `meta` are untouched (read just before the write) */
export async function saveSessionAnalysis(db: SupabaseClient, surveyId: string, transcriptId: string, stored: StoredSessionAnalysis): Promise<void> {
  const cur = await db.from("qual_transcripts").select("meta").eq("survey_id", surveyId).eq("id", transcriptId).maybeSingle();
  if (cur.error) throw new Error(`transcript: ${cur.error.message}`);
  /* written: it is no longer wanted */
  const meta = { ...clearWantedMeta((cur.data?.meta as Record<string, unknown> | null) ?? {}), sessionAnalysis: stored };
  const w = await db.from("qual_transcripts").update({ meta }).eq("survey_id", surveyId).eq("id", transcriptId);
  if (w.error) throw new Error(`transcript: ${w.error.message}`);
}

export function storedAnalysisOf(meta: unknown): StoredSessionAnalysis | null {
  const a = (meta && typeof meta === "object" ? (meta as Record<string, unknown>).sessionAnalysis : null) as StoredSessionAnalysis | null;
  return a && a.status === "ready" && a.analysis && typeof a.analysis === "object" ? a : null;
}

/**
 * What the page is sent: the analysis, whether it is out of date, and the transcript's turns it points into — each
 * turn's speaker, time and text, and each quote's words — redacted for someone who may not see contact details.
 */
export function sessionAnalysisView(row: Pick<TranscriptRow, "id" | "title" | "segments" | "meta" | "session_id">, opts: { pii: boolean; names: readonly string[] }) {
  const stored = storedAnalysisOf(row.meta);
  const segments = Array.isArray(row.segments) ? row.segments : [];
  const wanted = wantedOf(row.meta);
  if (!stored) return { transcriptId: row.id, title: row.title, sessionId: row.session_id, analysis: null, turns: segments.length, ...(wanted ? { pending: wanted.tries < ANALYSIS_MAX_TRIES, ...(wanted.error ? { pendingError: wanted.error } : {}), tries: wanted.tries } : {}) };
  const a = stored.analysis;
  const used = new Set<string>();
  const note = (e: { turn: string }[]) => { for (const x of e) used.add(x.turn); };
  for (const c of [...a.summary.mainPoints, ...a.summary.conflicts, ...a.summary.unexpected, ...a.findings, ...a.conclusions]) note(c.evidence);
  for (const p of a.participants) { for (const c of [...p.opinions, ...p.experiences, ...p.concerns]) note(c.evidence); note(p.quotes); }
  for (const t of a.themes) { for (const c of t.points) note(c.evidence); note(t.quotes); }
  for (const r of a.recommendations) note(r.evidence);
  const input = sessionAnalysisInput({ title: row.title, segments }, { names: opts.names });
  const turns: Record<string, { speaker: string; start: number | null; text: string }> = {};
  for (const t of input.turns) if (used.has(t.id)) turns[t.id] = { speaker: t.speaker, start: t.start, text: opts.pii ? t.text : t.red.text };
  const q = <T extends { turn: string; from: number; to: number }>(x: T) => ({ ...x, text: quoteText(x, segments, { redact: !opts.pii, names: opts.names }) });
  return {
    transcriptId: row.id, title: row.title, sessionId: row.session_id, turns: segments.length,
    stale: stored.fingerprint !== analysisFingerprint(segments),
    at: stored.at, origin: stored.origin, calls: stored.calls, parts: stored.parts, rev: stored.rev ?? 0, ...(stored.edited ? { edited: stored.edited } : {}),
    analysis: { ...a, participants: a.participants.map((p) => ({ ...p, quotes: p.quotes.map(q) })), themes: a.themes.map((t) => ({ ...t, quotes: t.quotes.map(q) })) },
    evidence: turns,
  };
}

/** one session's analysis as blocks of a report, quotes redacted for a reader who may not see contact details */
export function analysisReportBlocks(row: Pick<TranscriptRow, "id" | "title" | "segments" | "meta">, opts: { pii: boolean; names: readonly string[] }) {
  const stored = storedAnalysisOf(row.meta);
  if (!stored) return null;
  const segments = Array.isArray(row.segments) ? row.segments : [];
  return sessionAnalysisBlocks(row.title, stored.analysis, (q: CheckedQuote) => quoteText(q, segments, { redact: !opts.pii, names: opts.names }), { id: row.id.slice(0, 12), at: stored.at, origin: stored.origin, edited: !!stored.edited });
}

/** every analysed session of a project as sections of the qualitative Word report */
export function analysisDocOf(row: Pick<TranscriptRow, "id" | "title" | "segments" | "meta">, opts: { pii: boolean; names: readonly string[] }) {
  const stored = storedAnalysisOf(row.meta);
  if (!stored) return null;
  const segments = Array.isArray(row.segments) ? row.segments : [];
  return { title: row.title, at: stored.at, origin: stored.origin, edited: !!stored.edited, stale: stored.fingerprint !== analysisFingerprint(segments), counts: stored.analysis.counts, sections: sessionAnalysisSections(stored.analysis, (q: CheckedQuote) => quoteText(q, segments, { redact: !opts.pii, names: opts.names })) };
}

/**
 * Write one wanted analysis with a runner already decided (a request's, or the cron's background one): claim, run,
 * keep, or say why not on the mark. Returns what happened.
 */
export async function analyseWanted(db: SupabaseClient, surveyId: string, transcriptId: string, runner: ModelRunner, o: { names: readonly string[]; objectives: readonly string[]; by: string | null }): Promise<"written" | "not_wanted" | "empty" | "refused" | "failed"> {
  const claim = await claimWanted(db, surveyId, transcriptId);
  if (!claim) return "not_wanted";
  try {
    const row = await loadTranscript(db, surveyId, transcriptId);
    if (!row || row.status !== "ready") { await failWanted(db, surveyId, transcriptId, "the transcript is not ready"); return "failed"; }
    const segments = Array.isArray(row.segments) ? row.segments : [];
    const r = await runSessionAnalysis(runner, { title: row.title, segments, speakers: row.speakers, objectives: o.objectives }, { names: o.names, seed: `${transcriptId}:${analysisFingerprint(segments)}:auto${claim.tries}` });
    if ("response" in r) { await failWanted(db, surveyId, transcriptId, "the AI call was refused (no provider, or the project's wallet)"); return "refused"; }
    if ("empty" in r) { await patchMeta(db, surveyId, transcriptId, (meta) => clearWantedMeta(meta)); return "empty"; }
    await saveSessionAnalysis(db, surveyId, transcriptId, { status: "ready", at: new Date().toISOString(), by: o.by, origin: runner.fake ? "fake" : "ai", calls: runner.calls, parts: r.parts, fingerprint: analysisFingerprint(segments), analysis: r.analysis, rev: 0 });
    return "written";
  } catch (e) { await failWanted(db, surveyId, transcriptId, (e as Error).message); return "failed"; }
}
