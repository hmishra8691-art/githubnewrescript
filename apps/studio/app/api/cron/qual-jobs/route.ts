import "server-only";
import { NextResponse } from "next/server";
import type { Db } from "@/lib/db";
import { perDatabase } from "@/lib/perDatabase";
import { timingSafeEqual } from "node:crypto";
import type { ExecTask } from "@rescript/engine";
import { backgroundContextFor, isRefused, refusalMessage } from "@/lib/copilot/background";
import { advanceJob } from "@/lib/qual/autoCode";
import { modelRunnerFor } from "@/lib/qual/synthesisStore";
import { ANALYSIS_MAX_TRIES, analyseWanted, analysisAutoOn, requestSessionAnalysis, storedAnalysisOf, wantedOf } from "@/lib/qual/sessionAnalysisRun";
import { loadSettings } from "@/lib/qual/qualStore";
import { loadDefinition } from "@/lib/analytics";
import { studyOf } from "@/lib/qual/synthesisContext";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * QUALITATIVE JOBS, CONTINUED WITHOUT THE BROWSER (platform audit 2026-11-05, piping defect 8).
 *
 * `qual_jobs` rows carry `lease_until`, `status`, `progress` and `cursor` — the shape of resumable background
 * work, built that way in 0070 — and nothing advanced them except a Studio page polling the synthesis route.
 * Intelligent Mode got /api/cron/intelligent-tasks for exactly this and qualitative did not, so an auto-coding
 * run over a hundred transcripts stopped the moment the researcher closed the tab, and started again only when
 * somebody opened it.
 *
 * This is the same continuation path, under the same rules:
 *
 *   • a job is this job's business only when it is `queued` or `running` with no live lease and nobody has
 *     touched it for STALE_MS — the open page, when there is one, keeps driving its own job and is never fought;
 *   • the author's standing is decided by `backgroundContextFor`, exactly as for a durable Intelligent Mode task:
 *     an active account with edit rights on an unlocked project, the platform's own AI key (never a person's
 *     credential while they are asleep), and a wallet with room for one more slice. A refusal is written onto
 *     the job as its error so the panel says why it waits, and the job stays claimable for when it changes;
 *   • one bounded slice per job, a few jobs per run, a budget well inside the function's limit. `advanceJob`
 *     takes the lease, meters every model call, merges under the coding's version, and releases.
 *
 * Only `autocode` jobs are advanced here. A `transcribe_long` job needs the recording's bytes and the
 * speech-to-text precheck that only the upload request has; it is reported as skipped, not pretended at.
 */

const BUDGET_MS = 45_000;
/** a job nobody has touched for this long has no page driving it */
const STALE_MS = 2 * 60_000;
/** one job's slice, well inside BUDGET_MS so a second job gets a turn */
const SLICE_MS = 20_000;
const JOBS = 10;

function authorised(req: Request): boolean {
  const secret = (process.env.CRON_SECRET ?? "").trim();
  if (!secret) return false;
  const header = req.headers.get("authorization") ?? "";
  const offered = header.startsWith("Bearer ") ? header.slice(7) : header;
  const a = Buffer.from(offered);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

// the bearer token is checked in each handler's FIRST statement (the auth-guard audit's rule for a scheduler route), and again in run()
export async function GET(req: Request) { if (!authorised(req)) return NextResponse.json({ error: "not authorised" }, { status: 401 }); return run(req); }
export async function POST(req: Request) { if (!authorised(req)) return NextResponse.json({ error: "not authorised" }, { status: 401 }); return run(req); }

interface JobRow { id: string; survey_id: string; kind: string; status: string; created_by: string | null; lease_until: string | null; updated_at: string }

/* tenancy: once per client database (lib/perDatabase.ts) */
async function run(req: Request): Promise<NextResponse> {
  return perDatabase((db) => runOn(db, req));
}

async function runOn(db: Db, req: Request): Promise<NextResponse> {
  if (!authorised(req)) return NextResponse.json({ error: "not authorised" }, { status: 401 });

  const startedAt = Date.now();
  const now = new Date();
  const staleBefore = new Date(now.getTime() - STALE_MS).toISOString();

  const { data, error } = await db
    .from("qual_jobs")
    .select("id, survey_id, kind, status, created_by, lease_until, updated_at")
    .in("status", ["queued", "running"])
    .or(`lease_until.is.null,lease_until.lt.${now.toISOString()}`)
    .lt("updated_at", staleBefore)
    .order("created_at", { ascending: true })
    .limit(JOBS * 2);
  /* a database without 0070 has no such table: nothing to do, and said so rather than failed */
  if (error) return NextResponse.json({ ok: true, advanced: 0, paused: 0, skipped: 0, note: `qual_jobs not readable: ${error.message}` });

  let advanced = 0;
  let done = 0;
  let paused = 0;
  let skipped = 0;
  let failed = 0;
  const notes: string[] = [];

  for (const job of ((data ?? []) as JobRow[]).slice(0, JOBS)) {
    if (Date.now() - startedAt > BUDGET_MS - SLICE_MS) break;
    if (job.kind !== "autocode") { skipped++; continue; }
    if (!job.created_by) { skipped++; notes.push(`${job.id.slice(0, 8)}: no author to act for`); continue; }

    const pseudo = { id: job.id, surveyId: job.survey_id, createdBy: job.created_by, kind: "plan", request: "", status: "running", planVersion: 0, steps: [], deliverable: { kind: "none" } } as unknown as ExecTask;
    const bg = await backgroundContextFor(pseudo, { operation: "qual_coding" });
    if (isRefused(bg)) {
      paused++;
      const why = refusalMessage(bg.refused);
      await db.from("qual_jobs").update({ error: why.slice(0, 500) }).eq("id", job.id).eq("survey_id", job.survey_id);
      notes.push(`${job.id.slice(0, 8)}: ${bg.refused.kind}`);
      continue;
    }
    try {
      const r = await advanceJob(db, { userId: job.created_by, background: { ctx: bg.ctx, meter: bg.meter } }, job.survey_id, job.id, SLICE_MS);
      if (r.response) { paused++; continue; }
      advanced++;
      if (r.job?.status === "done") done++;
    } catch (e) {
      failed++;
      notes.push(`${job.id.slice(0, 8)}: ${(e as Error).message.slice(0, 120)}`);
    }
  }

  const analysis = await sessionAnalyses(db, startedAt, notes).catch((e) => ({ written: 0, marked: 0, waiting: 0, note: (e as Error).message.slice(0, 160) }));
  return NextResponse.json({ ok: true, advanced, done, paused, skipped, failed, analysis, elapsedMs: Date.now() - startedAt, notes: notes.slice(0, 20) });
}

/**
 * SESSION ANALYSES, WRITTEN WITHOUT THE BROWSER (2026-12-10). A transcript's analysis was written only when
 * someone finalized a live session with the Qualitative panel open. Two steps here, after the jobs:
 *
 *   1  MARK: a transcript made in the last two days that has neither an analysis nor the mark gets the mark, when
 *      its study has automatic analysis on — this is what catches the paths that make a transcript with nobody
 *      there (a text group closing on its own clock, a recording transcribed by a background job). Two days,
 *      so switching this on never reaches back through a project's history and bills for it.
 *   2  WRITE: marked transcripts, oldest first, a few per run, each under the same standing check as a background
 *      coding job (an active author with rights on an unlocked project, the platform's key, room in the wallet).
 *      The mark's `tries` is raised before each attempt, so three attempts is the most that is ever paid for;
 *      after that the tab says it could not be written and offers the button.
 */
const ANALYSES_PER_RUN = 3;
const ANALYSIS_STOP_MS = 170_000;
const RECENT_MS = 2 * 24 * 3600_000;

async function sessionAnalyses(db: Db, startedAt: number, notes: string[]): Promise<{ written: number; marked: number; waiting: number; note?: string }> {
  const since = new Date(Date.now() - RECENT_MS).toISOString();
  const recent = await db.from("qual_transcripts").select("id, survey_id, source, created_by, created_at, meta").eq("status", "ready").gt("created_at", since).neq("source", "open_ends").order("created_at", { ascending: true }).limit(200);
  if (recent.error) return { written: 0, marked: 0, waiting: 0, note: `qual_transcripts not readable: ${recent.error.message}` };
  type Row = { id: string; survey_id: string; source: string; created_by: string | null; created_at: string; meta: unknown };
  const rows = (recent.data ?? []) as Row[];
  let marked = 0, written = 0;
  const auto = new Map<string, boolean>();
  const autoOn = async (sid: string) => { if (!auto.has(sid)) auto.set(sid, await analysisAutoOn(db as never, sid).catch(() => false)); return auto.get(sid)!; };
  const owner = new Map<string, string | null>();
  const ownerOf = async (sid: string) => { if (!owner.has(sid)) { const r = await db.from("surveys").select("created_by").eq("id", sid).maybeSingle(); owner.set(sid, (r.data?.created_by as string | null) ?? null); } return owner.get(sid)!; };

  /* 1 — mark what arrived unattended */
  for (const t of rows) {
    /* an AI-moderated interview is one of many (a study can have hundreds, each its own transcript): one metered call apiece without being asked is not this job's to decide — each is analysed on request from the tab */
    if (t.source === "ai_interview" || (t.meta as { origin?: string } | null)?.origin === "ai_interview") continue;
    if (storedAnalysisOf(t.meta) || wantedOf(t.meta) || !(await autoOn(t.survey_id))) continue;
    if (await requestSessionAnalysis(db as never, t.survey_id, t.id, t.created_by ?? (await ownerOf(t.survey_id)))) marked++;
  }

  /* 2 — write the wanted ones (marks older than the window are still wanted: the mark, not the date, is what asks) */
  const wantedRows = await db.from("qual_transcripts").select("id, survey_id, source, created_by, created_at, meta").eq("status", "ready").not("meta->sessionAnalysisWanted", "is", null).order("created_at", { ascending: true }).limit(60);
  const now = Date.now();
  const todo = ((wantedRows.data ?? []) as Row[]).filter((t) => { const w = wantedOf(t.meta); return !!w && !storedAnalysisOf(t.meta) && w.tries < ANALYSIS_MAX_TRIES && !(w.leaseUntil && Date.parse(w.leaseUntil) > now); });
  let attempts = 0;
  for (const t of todo) {
    if (attempts >= ANALYSES_PER_RUN || Date.now() - startedAt > ANALYSIS_STOP_MS) break;
    const w = wantedOf(t.meta)!;
    const by = w.by ?? t.created_by ?? (await ownerOf(t.survey_id));
    if (!by) { notes.push(`analysis ${t.id.slice(0, 8)}: no author to act for`); continue; }
    const pseudo = { id: t.id, surveyId: t.survey_id, createdBy: by, kind: "plan", request: "", status: "running", planVersion: 0, steps: [], deliverable: { kind: "none" } } as unknown as ExecTask;
    const bg = await backgroundContextFor(pseudo, { operation: "qual_session_analysis" });
    if (isRefused(bg)) { notes.push(`analysis ${t.id.slice(0, 8)}: ${bg.refused.kind}`); continue; }
    attempts++;
    const [settings, loaded] = await Promise.all([loadSettings(db as never, t.survey_id).catch(() => ({ redactNames: [] as string[] })), loadDefinition(db as never, t.survey_id).catch(() => null)]);
    const def = loaded && !("error" in loaded) ? loaded.def : null;
    const runner = modelRunnerFor({ ctx: bg.ctx, meter: bg.meter }, by, t.survey_id, "qual_session_analysis");
    const out = await analyseWanted(db as never, t.survey_id, t.id, runner, { names: settings.redactNames, objectives: studyOf(def as never).objectives, by });
    if (out === "written") written++; else if (out !== "not_wanted") notes.push(`analysis ${t.id.slice(0, 8)}: ${out}`);
  }
  return { written, marked, waiting: Math.max(0, todo.length - attempts) };
}
