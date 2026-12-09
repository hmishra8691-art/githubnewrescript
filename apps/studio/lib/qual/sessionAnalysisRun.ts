import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NextResponse } from "next/server";
import {
  ANALYSIS_MAX_TOKENS, SESSION_ANALYSIS_SCHEMA, SESSION_ANALYSIS_SYSTEM, analysisFingerprint, analysisWindows, fakeSessionAnalysis, quoteText, readSessionAnalysis,
  sessionAnalysisInput, sessionAnalysisPrompt, sessionCombinePrompt, type SessionAnalysis, type SessionSource, type SessionTurn,
} from "@rescript/analytics";
import type { ModelRunner } from "./synthesisStore";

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
  const meta = { ...((cur.data?.meta as Record<string, unknown> | null) ?? {}), sessionAnalysis: stored };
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
  if (!stored) return { transcriptId: row.id, title: row.title, sessionId: row.session_id, analysis: null, turns: segments.length };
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
    at: stored.at, origin: stored.origin, calls: stored.calls, parts: stored.parts,
    analysis: { ...a, participants: a.participants.map((p) => ({ ...p, quotes: p.quotes.map(q) })), themes: a.themes.map((t) => ({ ...t, quotes: t.quotes.map(q) })) },
    evidence: turns,
  };
}
