"use client";
import React from "react";
import type { ReportBlock } from "@rescript/analytics";

/**
 * QUALITATIVE SESSION ANALYSES IN A REPORT (2026-12-10). The analysis written for a session (Qualitative → Session
 * analysis) can be put into a report beside the survey's charts: a section heading and text blocks — summary, key
 * findings, themes, participant by participant, conclusions, recommendations — each statement with the speaker and
 * the time it rests on. The blocks are ordinary text blocks: they can be edited, reordered and removed like any other.
 *
 * `useSessionAnalyses` lists the project's sessions that have an analysis (none, silently, for someone who may not
 * read qualitative data); `sessionBlocks` fetches one session's blocks, with fresh ids so the same session can be
 * added to two reports.
 */
export interface AnalysedSession { id: string; title: string; analysedAt: string | null; edited: boolean }

export function useSessionAnalyses(surveyId: string): AnalysedSession[] {
  const [list, setList] = React.useState<AnalysedSession[]>([]);
  React.useEffect(() => {
    let alive = true;
    if (!surveyId || surveyId === "sandbox") return;
    void fetch(`/api/surveys/${encodeURIComponent(surveyId)}/qual/session-analysis`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { transcripts: [] }))
      .then((d: { transcripts?: (AnalysedSession & { analysed: boolean })[] }) => { if (alive) setList((d.transcripts ?? []).filter((t) => t.analysed).map((t) => ({ id: t.id, title: t.title, analysedAt: t.analysedAt, edited: !!t.edited }))); })
      .catch(() => {});
    return () => { alive = false; };
  }, [surveyId]);
  return list;
}

export async function sessionBlocks(surveyId: string, transcriptId: string): Promise<ReportBlock[]> {
  const r = await fetch(`/api/surveys/${encodeURIComponent(surveyId)}/qual/session-analysis?transcript=${encodeURIComponent(transcriptId)}&blocks=1`, { cache: "no-store" });
  const d = (await r.json().catch(() => ({}))) as { blocks?: ReportBlock[]; error?: string };
  if (!r.ok || !d.blocks) throw new Error(d.error ?? `The session's analysis could not be read (${r.status}).`);
  const tag = Math.random().toString(36).slice(2, 8);
  return d.blocks.map((b) => ({ ...b, id: `${b.id}-${tag}` }));
}
