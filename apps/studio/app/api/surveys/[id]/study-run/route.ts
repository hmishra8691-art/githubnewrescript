import { NextRequest, NextResponse } from "next/server";
import { AUTONOMY_LEVELS, approve, checkpoint, createStudyRun, readStudyRun, resumePoint, setAutonomy, type Autonomy, type StudyFacts, type StudyRun } from "@rescript/engine";
import { coverSurvey, pretestSurvey } from "@rescript/templates";
import type { SurveyDefinition } from "@rescript/schema";
import { audit, isFailure, requireProject, type ProjectContext } from "@/lib/guard";
import { loadDefinition } from "@/lib/analytics";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * THE STUDY RUN (Level 5 roadmap A11, migration 0119).
 *
 *   GET                                       the active run, where to pick up, and the autonomy levels
 *   POST { action: "start", autonomy }        start a run (one active per survey)
 *   POST { action: "autonomy", autonomy }     change the level (logged; spend and publish still always ask)
 *   POST { action: "checkpoint" }             read the current stage's exit test on the SAVED survey and the facts only
 *                                             the server knows, and record the checkpoint
 *   POST { action: "approve", pendingId }     a person approves what waits
 *   POST { action: "close" }                  end the run
 *
 * The run is the engine's (studyRun.ts) and the gate is read here on the survey as saved (not on what a browser
 * sends), with facts counted from the database: the survey live, live completes, flagged responses without a
 * decision, saved analyses, deliverables. At the testing stage the pre-test and path coverage run here. A fact that
 * cannot be counted is left out, and a gate without it does not pass.
 *
 * Changing the run needs deploy.manage: the autonomy level decides what may happen without asking, and the
 * approvals move a study toward fieldwork.
 */
const json = (b: unknown, status = 200) => NextResponse.json(b, { status, headers: { "cache-control": "no-store" } });
const MISSING_0119 = "Study runs are not kept yet: migration 0119 (study_runs) has not been applied.";
const missing = (m: string) => /study_runs/.test(m) && /(does not exist|relation|schema cache)/i.test(m);
const isAutonomy = (x: unknown): x is Autonomy => AUTONOMY_LEVELS.some((a) => a.id === x);

async function active(gate: ProjectContext): Promise<{ row: { id: string; updated_at: string } | null; run: StudyRun | null; error?: string }> {
  const { data, error } = await gate.db.from("study_runs").select("id, run, updated_at").eq("survey_id", gate.surveyId).eq("status", "active").maybeSingle();
  if (error) return { row: null, run: null, error: missing(error.message) ? MISSING_0119 : error.message };
  if (!data) return { row: null, run: null };
  return { row: { id: String(data.id), updated_at: String(data.updated_at) }, run: readStudyRun(data.run) };
}

async function factsFor(gate: ProjectContext, def: SurveyDefinition, stage: StudyRun["stage"]): Promise<StudyFacts> {
  const db = gate.db, id = gate.surveyId;
  const [proj, completes, flagged, analyses, artifacts] = await Promise.all([
    db.from("surveys").select("status").eq("id", id).maybeSingle(),
    db.from("responses").select("id", { count: "exact", head: true }).eq("survey_id", id).is("deleted_at", null).eq("status", "complete").eq("is_test", false),
    db.from("responses").select("id", { count: "exact", head: true }).eq("survey_id", id).is("deleted_at", null).eq("is_test", false).is("review_status", null).eq("quality->>verdict", "FLAGGED"),
    db.from("analytics_analyses").select("id", { count: "exact", head: true }).eq("survey_id", id).is("deleted_at", null),
    db.from("artifacts").select("id", { count: "exact", head: true }).eq("survey_id", id),
  ]);
  const facts: StudyFacts = {};
  if (!proj.error && proj.data) facts.live = (proj.data as { status?: string }).status === "live";
  if (!completes.error && completes.count != null) facts.completes = completes.count;
  if (!flagged.error && flagged.count != null) facts.awaitingReview = flagged.count;
  if (!analyses.error && analyses.count != null) facts.analysesRun = analyses.count;
  if (!artifacts.error && artifacts.count != null) facts.deliverables = artifacts.count;
  if (stage === "testing") {
    try { facts.pretestWarnings = pretestSurvey(def).findings.filter((f) => f.severity === "warning").length; } catch { /* left unknown */ }
    try { if (def.questions.length <= 120) facts.coverageShare = coverSurvey(def, { seed: 20261202 }).share; } catch { /* left unknown */ }
  }
  return facts;
}

export async function GET(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const gate = await requireProject(req, params.id, "project.read");
  if (isFailure(gate)) return gate.response;
  const a = await active(gate);
  if (a.error) return json({ error: a.error, levels: AUTONOMY_LEVELS }, missing(a.error) || a.error === MISSING_0119 ? 503 : 500);
  return json({ run: a.run, resume: a.run ? resumePoint(a.run) : null, levels: AUTONOMY_LEVELS });
}

export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const gate = await requireProject(req, params.id, "deploy.manage");
  if (isFailure(gate)) return gate.response;
  const body = (await req.json().catch(() => null)) as { action?: unknown; autonomy?: unknown; pendingId?: unknown } | null;
  const action = typeof body?.action === "string" ? body.action : "";
  const now = new Date();
  const by = gate.user.userId;
  const a = await active(gate);
  if (a.error) return json({ error: a.error }, a.error === MISSING_0119 ? 503 : 500);

  if (action === "start") {
    if (!isAutonomy(body?.autonomy)) return json({ error: `autonomy must be one of: ${AUTONOMY_LEVELS.map((x) => x.id).join(", ")}` }, 400);
    if (a.run) return json({ error: "This survey already has an active study run; close it first.", run: a.run }, 409);
    const run = createStudyRun(params.id, body!.autonomy as Autonomy, now, by);
    const { error } = await gate.db.from("study_runs").insert({ survey_id: params.id, autonomy: run.autonomy, stage: run.stage, run, created_by: by });
    if (error) return json({ error: missing(error.message) ? MISSING_0119 : error.message }, missing(error.message) ? 503 : 500);
    void audit({ req, action: "study_run.start", userId: by, sessionId: gate.user.sessionId, surveyId: params.id, customerId: gate.user.customerId, entity: "study_run", entityId: params.id, detail: { autonomy: run.autonomy } });
    return json({ run, resume: resumePoint(run) });
  }

  if (!a.run || !a.row) return json({ error: "This survey has no active study run; start one first." }, 404);
  let run: StudyRun;
  try {
    if (action === "autonomy") {
      if (!isAutonomy(body?.autonomy)) return json({ error: `autonomy must be one of: ${AUTONOMY_LEVELS.map((x) => x.id).join(", ")}` }, 400);
      run = setAutonomy(a.run, body!.autonomy as Autonomy, now, by);
    } else if (action === "checkpoint") {
      const loaded = await loadDefinition(gate.db as never, params.id);
      if ("error" in loaded) return json({ error: loaded.error }, loaded.status);
      const def = loaded.def as SurveyDefinition;
      run = checkpoint(a.run, def, await factsFor(gate, def, a.run.stage), now, by);
    } else if (action === "approve") {
      if (typeof body?.pendingId !== "string") return json({ error: "pendingId is required" }, 400);
      run = approve(a.run, body.pendingId, now, by);
    } else if (action === "close") {
      const { error } = await gate.db.from("study_runs").update({ status: "closed", updated_at: now.toISOString() }).eq("id", a.row.id);
      if (error) return json({ error: error.message }, 500);
      return json({ closed: true });
    } else return json({ error: "action must be start, autonomy, checkpoint, approve or close" }, 400);
  } catch (e) {
    return json({ error: (e as Error).message }, 409);
  }
  /* written only if nobody changed the run since it was read */
  const { data, error } = await gate.db.from("study_runs").update({ run, autonomy: run.autonomy, stage: run.stage, updated_at: now.toISOString() }).eq("id", a.row.id).eq("updated_at", a.row.updated_at).select("id").maybeSingle();
  if (error) return json({ error: error.message }, 500);
  if (!data) return json({ error: "The study run changed while this was being decided; read it again." }, 409);
  if (action === "approve" || action === "autonomy") void audit({ req, action: `study_run.${action}`, userId: by, sessionId: gate.user.sessionId, surveyId: params.id, customerId: gate.user.customerId, entity: "study_run", entityId: a.row.id, detail: action === "approve" ? { pendingId: body?.pendingId } : { autonomy: run.autonomy } });
  return json({ run, resume: resumePoint(run) });
}
