import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { SurveyDefinition } from "@rescript/schema";
import { specialistReview } from "@rescript/templates";
import { isFailure, requireProject } from "@/lib/guard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * SPECIALIST REVIEWS (Level 5 roadmap A9, migration 0118).
 *
 *   POST { definition, versionLabel? }  run the four reviewers on the definition in the editor (unsaved edits
 *                                       included) and keep the result.
 *                                       A review changes nothing in the survey, so reading the project is enough
 *   GET                                 the reviews kept for this survey, newest first, scores only (?id= for one whole)
 *
 * The review is the engine's (specialistReview); this route stores what it said and nothing else. Without 0118
 * applied the review is still returned, with `stored: false` and why.
 */
const json = (b: unknown, status = 200) => NextResponse.json(b, { status, headers: { "cache-control": "no-store" } });
const MISSING_0118 = "Specialist reviews are not kept yet: migration 0118 (design_reviews) has not been applied.";
const missing = (m: string) => /design_reviews/.test(m) && /(does not exist|relation|schema cache)/i.test(m);
const UUID = /^[0-9a-f-]{36}$/i;

export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const gate = await requireProject(req, params.id, "project.read");
  if (isFailure(gate)) return gate.response;
  const body = (await req.json().catch(() => null)) as { definition?: unknown; versionLabel?: unknown } | null;
  const parsed = SurveyDefinition.safeParse(body?.definition);
  if (!parsed.success) return json({ error: "That is not a survey definition." }, 400);
  const review = specialistReview(parsed.data);
  const hash = createHash("sha256").update(JSON.stringify(parsed.data)).digest("hex").slice(0, 32);
  const scores = Object.fromEntries(review.reviewers.map((r) => [r.reviewer, r.score]));
  const label = typeof body?.versionLabel === "string" ? body.versionLabel.slice(0, 100) : null;
  const { data, error } = await gate.db.from("design_reviews").insert({ survey_id: params.id, overall: review.overall, scores, review, definition_hash: hash, version_label: label, created_by: gate.user.userId }).select("id, created_at").maybeSingle();
  if (error) return json({ review, stored: false, why: missing(error.message) ? MISSING_0118 : `Not kept: ${error.message}` });
  return json({ review, stored: true, id: data?.id ?? null, createdAt: data?.created_at ?? null });
}

export async function GET(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const gate = await requireProject(req, params.id, "project.read");
  if (isFailure(gate)) return gate.response;
  /* `?review=`, not `?id=`: [id] is this route's own path segment, and on Vercel the path value replaces a query
     parameter of the same name — the lookup below then ran with the SURVEY's id and answered "Unknown review"
     (route-param audit, found 12 December 2026; no client read one review yet) */
  const one = new URL(req.url).searchParams.get("review");
  if (one) {
    if (!UUID.test(one)) return json({ error: "Unknown review." }, 404);
    const { data, error } = await gate.db.from("design_reviews").select("id, overall, scores, review, definition_hash, version_label, created_at").eq("survey_id", params.id).eq("id", one).maybeSingle();
    if (error) return json({ error: missing(error.message) ? MISSING_0118 : error.message }, missing(error.message) ? 503 : 500);
    if (!data) return json({ error: "Unknown review." }, 404);
    return json({ review: data });
  }
  const { data, error } = await gate.db.from("design_reviews").select("id, overall, scores, definition_hash, version_label, created_at").eq("survey_id", params.id).order("created_at", { ascending: false }).limit(50);
  if (error) return json({ error: missing(error.message) ? MISSING_0118 : error.message }, missing(error.message) ? 503 : 500);
  return json({ reviews: data ?? [] });
}
