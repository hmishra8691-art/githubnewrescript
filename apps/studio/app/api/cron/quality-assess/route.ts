import "server-only";
import { NextResponse } from "next/server";
import type { Db } from "@/lib/db";
import { perDatabase } from "@/lib/perDatabase";
import { timingSafeEqual } from "node:crypto";
import { assessAndStore, resolveRunDefinition, RESPONSE_COLUMNS } from "@rescript/quality/server";
import { planSweep, sweepKey, SWEEP_HEADS, type SweepHead, type SweepVerdict } from "@/lib/qualitySweep";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * EVERY FINISHED RESPONSE ASSESSED (Intelligent Mode IM1, 2026-11-06).
 *
 * The runtime's save route assesses a response when it finishes — but inside a try/catch that keeps the answers
 * when the assessment fails, so a timeout, a peer read that failed or a deploy mid-request left the row with
 * `quality` null and nothing came back for it. The audit counted 57 such rows. This sweep picks them up:
 *
 *   • a row is this sweep's business when it is finished (not `in_progress`), not deleted, has no `quality`, and
 *     finished more than GRACE_MS ago — the save route's own assessment is never raced;
 *   • the definition is the one the session ran (`resolveRunDefinition`, exactly as the save route resolves it:
 *     the draft for a test session, the version otherwise); a definition with quality checks off is left alone and
 *     counted, never assessed against settings the researcher switched off;
 *   • `assessAndStore` is the same call the save route makes — peers, history, the stored assessment — so a row
 *     assessed here is indistinguishable from one assessed on arrival;
 *   • bounded: ROWS a run, inside BUDGET_MS, oldest first; what is left is the next run's.
 *
 * 2026-12-13. It reads the candidates in two steps (lib/qualitySweep.ts): first a light head of up to 1,000 rows,
 * with no answers, then only the rows it will assess in full. Before, it downloaded the answers of the 100 oldest
 * rows every run, and on production those were 99 rows of surveys with checks switched off: read every five
 * minutes, never assessed, and in the way of any row behind them.
 */

const BUDGET_MS = 45_000;
const GRACE_MS = 2 * 60_000;
const ROWS = 100;

function authorised(req: Request): boolean {
  const secret = (process.env.CRON_SECRET ?? "").trim();
  if (!secret) return false;
  const header = req.headers.get("authorization") ?? "";
  const offered = header.startsWith("Bearer ") ? header.slice(7) : header;
  const a = Buffer.from(offered);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

// the bearer token is checked in each handler's FIRST statement (the auth-guard audit's rule for a scheduler route)
export async function GET(req: Request) { if (!authorised(req)) return NextResponse.json({ error: "not authorised" }, { status: 401 }); return run(); }
export async function POST(req: Request) { if (!authorised(req)) return NextResponse.json({ error: "not authorised" }, { status: 401 }); return run(); }

/* tenancy: once per client database (lib/perDatabase.ts) */
async function run(): Promise<NextResponse> {
  return perDatabase((db) => runOn(db));
}

/*
 * A deployed version never changes, so "this version has quality checks off" is remembered for an hour in this
 * instance and its definition is not downloaded again on every run. Test sessions run the draft, which does change,
 * and are asked every time. An hour, not for ever, so the memory cannot outlive a mistake by long.
 */
const OFF_TTL_MS = 60 * 60_000;
const offVersions = new Map<string, number>();
function rememberedOff(key: string): boolean {
  const at = offVersions.get(key);
  if (at === undefined) return false;
  if (Date.now() - at > OFF_TTL_MS) { offVersions.delete(key); return false; }
  return true;
}
function rememberOff(key: string): void {
  if (offVersions.size > 2000) offVersions.clear();
  offVersions.set(key, Date.now());
}

async function runOn(db: Db): Promise<NextResponse> {
  const started = Date.now();
  const before = new Date(Date.now() - GRACE_MS).toISOString();
  /* step 1: who is waiting. Ids and which definition each ran; no answers. */
  const { data: headData, error } = await db
    .from("responses")
    .select("id, survey_id, version_id, is_test")
    .is("quality", null)
    .is("deleted_at", null)
    .neq("status", "in_progress")
    .lt("updated_at", before)
    .order("updated_at", { ascending: true })
    .limit(SWEEP_HEADS);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const heads = (headData ?? []) as unknown as SweepHead[];

  /* one definition per survey, version and mode, as before; a definition that cannot be read is "no definition" */
  const defs = new Map<string, Awaited<ReturnType<typeof resolveRunDefinition>> | null>();
  const verdicts = new Map<string, SweepVerdict>();
  let resolveFailures = 0;
  for (const h of heads) {
    const key = sweepKey(h);
    if (!h.version_id || verdicts.has(key)) continue;
    if (!h.is_test && rememberedOff(key)) { verdicts.set(key, "off"); continue; }
    if (Date.now() - started > BUDGET_MS / 2) break;   // an unresolved key is "no definition" this run
    try {
      const run = await resolveRunDefinition(db, { survey_id: h.survey_id, version_id: h.version_id, is_test: !!h.is_test }, null);
      defs.set(key, run);
      verdicts.set(key, !run?.def ? "no_definition" : run.def.quality?.enabled ? "assess" : "off");
      if (!h.is_test && run?.def && !run.def.quality?.enabled) rememberOff(key);
    } catch (e) {
      resolveFailures++;
      verdicts.set(key, "no_definition");
      console.error("[rescript:quality] sweep could not read a definition", { surveyId: h.survey_id, error: (e as Error).message });
    }
  }
  const plan = planSweep(heads, (k) => verdicts.get(k), ROWS);
  const out = { found: heads.length, assessed: 0, off: plan.off, noDefinition: plan.noDefinition, failed: resolveFailures, left: plan.waiting, byClass: {} as Record<string, number> };

  /* step 2: only the rows that will be assessed are read in full */
  let rows: any[] = [];
  if (plan.assess.length) {
    const full = await db
      .from("responses")
      .select(RESPONSE_COLUMNS + ", survey_id, version_id")
      .in("id", plan.assess.map((h) => h.id))
      .is("quality", null)
      .order("updated_at", { ascending: true });
    if (full.error) return NextResponse.json({ error: full.error.message }, { status: 500 });
    rows = (full.data ?? []) as any[];
  }
  for (const row of rows) {
    if (Date.now() - started > BUDGET_MS) { out.left++; continue; }
    const key = `${row.survey_id}:${row.version_id}:${row.is_test ? 1 : 0}`;
    try {
      const run = defs.get(key);
      if (!run?.def) { out.noDefinition++; continue; }
      if (!run.def.quality?.enabled) { out.off++; continue; }
      const a = await assessAndStore(db, run.def, row);
      out.assessed++;
      out.byClass[a.classification] = (out.byClass[a.classification] ?? 0) + 1;
    } catch (e) {
      out.failed++;
      console.error("[rescript:quality] sweep could not assess", { sessionId: String(row.session_id ?? "").slice(0, 8), error: (e as Error).message });
    }
  }
  console.info("[rescript:quality] sweep", JSON.stringify({ ...out, ms: Date.now() - started }));
  return NextResponse.json({ ok: true, ...out });
}
