import { NextRequest, NextResponse } from "next/server";
import { SurveyDefinition } from "@rescript/schema";
import { proposeWeights, ruleDrift, type LearnRow } from "@rescript/quality";
import { isFailure, requireProject } from "@/lib/guard";
import { loadSourceRows } from "@/lib/sourceQualityRows";
import { loadDefinition } from "@/lib/analytics";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * LEARNING FROM REVIEWERS (Level 5 roadmap F8).
 *
 *   GET   weight proposals from the KEEP / REMOVE decisions on this survey (each rule with 30 or more decisions), and
 *         the rules whose firing rate moved between the last 7 days and the 7 before (?days= 1–90)
 *
 * Read-only: a proposal is returned as the quality-settings change a person would make, and is never applied here.
 */
const json = (b: unknown, status = 200) => NextResponse.json(b, { status, headers: { "cache-control": "no-store" } });

export async function GET(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const gate = await requireProject(req, params.id, "responses.read");
  if (isFailure(gate)) return gate.response;
  const loaded = await loadSourceRows(gate);
  if (loaded.error) return json({ error: loaded.error }, 500);
  const rows: LearnRow[] = loaded.rows.filter((r) => r.assessment && r.status === "complete").map((r) => ({ sessionId: r.sessionId, completedAt: r.completedAt, reviewStatus: r.reviewStatus, flags: (r.assessment!.flags ?? []).map((f) => ({ ruleId: f.ruleId, title: f.title, role: (f as { role?: string }).role })) }));
  const def = await loadDefinition(gate.db as never, params.id);
  const current = "error" in def ? {} : ((def.def as SurveyDefinition).quality?.rules ?? {});
  const days = Math.max(1, Math.min(90, Number(new URL(req.url).searchParams.get("days")) || 7));
  return json({ weights: proposeWeights(rows, current), drift: ruleDrift(rows, { windowDays: days }), truncated: loaded.truncated });
}
