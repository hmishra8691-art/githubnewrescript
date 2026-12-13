import { NextRequest } from "next/server";
import { aiProviderName } from "@rescript/ai";
import { analysisFingerprint, analysisWindows, editSessionAnalysis, sessionAnalysisInput, type AnalysisEdit, type SessionSource, type SessionTurn } from "@rescript/analytics";
import { isFailure, requireProjectFor, requireUser } from "@/lib/guard";
import { qualGuardCapability } from "@/lib/qual/qualAccess";
import { hasPii, json, loadSettings, recordEvents, refuse, saveSettings, storeFailure } from "@/lib/qual/qualStore";
import { modelRunner } from "@/lib/qual/synthesisStore";
import { loadDefinition } from "@/lib/analytics";
import { studyOf } from "@/lib/qual/synthesisContext";
import { analysisAutoOn, analysisReportBlocks, loadTranscript, runSessionAnalysis, saveSessionAnalysis, sessionAnalysisView, storedAnalysisOf, wantedOf, type StoredSessionAnalysis } from "@/lib/qual/sessionAnalysisRun";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * THE ANALYSIS OF ONE SESSION (2026-12-10) — written by AI from the session's transcript, every statement checked
 * against it (`@rescript/analytics` qual/sessionAnalysis.ts).
 *
 *   GET  ?transcript=<id>           the analysis kept with that transcript (or none yet), whether it is out of date,
 *                                   and the turns it cites — Data view; redacted without the right to contact details
 *   GET                             every transcript of the project, with whether it has an analysis
 *   POST { transcriptId }           write it: one metered call (a long session: one per part, plus one) — Data view +
 *                                   Analytics edit. Kept with the transcript. An analysis that is current is returned
 *                                   as it is unless `regenerate: true`.
 *   POST { transcriptId, estimate: true }   how many calls it will take, without calling the model
 *
 * THE SANDBOX (fake provider only) sends the transcript and gets the analysis back; nothing is stored.
 */
const now = () => new Date().toISOString();

export async function GET(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const authed = await requireUser(req);
  if (isFailure(authed)) return authed.response;
  const gate = await requireProjectFor(authed, params.id, qualGuardCapability("read"));
  if (isFailure(gate)) return gate.response;
  const refused = refuse(gate, "read");
  if (refused) return refused;
  try {
    const db = gate.db;
    const id = req.nextUrl.searchParams.get("transcript");
    if (!id) {
      const r = await db.from("qual_transcripts").select("id, title, session_id, created_at, char_count, meta").eq("survey_id", params.id).eq("status", "ready").order("created_at", { ascending: false }).limit(200);
      if (r.error) throw new Error(r.error.message);
      return json({ ok: true, auto: await analysisAutoOn(db, params.id), transcripts: (r.data ?? []).map((t) => { const a = storedAnalysisOf(t.meta); return { id: t.id, title: t.title, sessionId: t.session_id, createdAt: t.created_at, chars: t.char_count, live: (t.meta as { origin?: string } | null)?.origin === "live_session", analysed: !!a, analysedAt: a?.at ?? null, edited: !!a?.edited, pending: !a && !!wantedOf(t.meta) }; }) });
    }
    if (!/^[\w-]{8,80}$/.test(id)) return json({ error: "no such transcript" }, 404);
    const [row, settings] = await Promise.all([loadTranscript(db, params.id, id), loadSettings(db, params.id)]);
    if (!row) return json({ error: "no such transcript" }, 404);
    /* ?blocks=1 — the analysis as blocks of a report (the analytics report builder appends them) */
    if (req.nextUrl.searchParams.get("blocks")) { const blocks = analysisReportBlocks(row, { pii: hasPii(gate), names: settings.redactNames }); return blocks ? json({ ok: true, blocks }) : json({ error: "This session has no analysis yet." }, 404); }
    return json({ ok: true, ...sessionAnalysisView(row, { pii: hasPii(gate), names: settings.redactNames }) });
  } catch (e) { return storeFailure(e); }
}

export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const authed = await requireUser(req);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return isFailure(authed) ? authed.response : json({ error: "expected a JSON body" }, 400);

  /* ---------------------------------------------------- the sandbox: compute only, fake provider only */
  if (params.id === "sandbox") {
    if (aiProviderName() !== "fake") return isFailure(authed) ? authed.response : json({ error: "the sandbox analyses a session only against the fake provider" }, 403);
    if (body.action === "auto") return json({ ok: true, auto: body.on !== false });
    const t = (body.transcript && typeof body.transcript === "object" ? body.transcript : null) as { title?: string; segments?: SessionTurn[]; speakers?: SessionSource["speakers"] } | null;
    const segments = (Array.isArray(t?.segments) ? t!.segments : []).filter((s) => s && typeof s.id === "string" && typeof s.text === "string").slice(0, 5000);
    if (!segments.length) return json({ error: "send the transcript" }, 400);
    const runner = await modelRunner(isFailure(authed) ? null : authed, "sandbox", "qual_session_analysis", "analytics.edit", Array.isArray(body.fake) ? body.fake : null);
    if ("response" in runner) return runner.response;
    const src: SessionSource = { title: String(t?.title ?? "Session").slice(0, 200), segments, speakers: t?.speakers, objectives: Array.isArray(body.objectives) ? body.objectives.map(String).slice(0, 12) : [] };
    const names = Array.isArray(body.redactNames) ? body.redactNames.map(String).slice(0, 500) : [];
    const r = await runSessionAnalysis(runner, src, { names, seed: `sandbox:${analysisFingerprint(segments)}` });
    if ("response" in r) return r.response;
    if ("empty" in r) return json({ error: r.empty, code: "empty" }, 422);
    const stored: StoredSessionAnalysis = { status: "ready", at: now(), by: null, origin: "fake", calls: runner.calls, parts: r.parts, fingerprint: analysisFingerprint(segments), analysis: r.analysis };
    return json({ ok: true, sandbox: true, ...sessionAnalysisView({ id: "sandbox", title: src.title, segments, meta: { sessionAnalysis: stored }, session_id: null }, { pii: true, names }) });
  }

  if (isFailure(authed)) return authed.response;
  const gate = await requireProjectFor(authed, params.id, qualGuardCapability("code"));
  if (isFailure(gate)) return gate.response;
  const refused = refuse(gate, "code");
  if (refused) return refused;
  const db = gate.db;
  /* { action: "auto", on } — write a new transcript's analysis without being asked (the study's setting; on unless turned off) */
  if (body.action === "auto") {
    try { const cur = await loadSettings(db, params.id); await saveSettings(db, params.id, { redactNames: cur.redactNames, sessionAnalysisAuto: body.on !== false } as never, authed.userId); return json({ ok: true, auto: body.on !== false }); }
    catch (e) { return storeFailure(e); }
  }
  const id = String(body.transcriptId ?? "");
  if (!/^[\w-]{8,80}$/.test(id)) return json({ error: "which transcript?" }, 400);
  /* { action: "edit", transcriptId, rev, edit } — a researcher's change to the kept analysis (reword, remove, add) */
  if (body.action === "edit") {
    try {
      const [row, settings] = await Promise.all([loadTranscript(db, params.id, id), loadSettings(db, params.id)]);
      const stored = row ? storedAnalysisOf(row.meta) : null;
      if (!row || !stored) return json({ error: "This session has no analysis to edit." }, 404);
      if (Number(body.rev) !== (stored.rev ?? 0)) return json({ error: "Someone else changed this analysis since you opened it. It has been reloaded — make your change again.", code: "version_conflict", ...sessionAnalysisView(row, { pii: hasPii(gate), names: settings.redactNames }) }, 409);
      const segments = Array.isArray(row.segments) ? row.segments : [];
      const r = editSessionAnalysis(stored.analysis, (body.edit ?? {}) as AnalysisEdit, sessionAnalysisInput({ title: row.title, segments, speakers: row.speakers }, { names: settings.redactNames }));
      if (!r.ok) return json({ error: r.error }, 400);
      const next: StoredSessionAnalysis = { ...stored, analysis: r.analysis, rev: (stored.rev ?? 0) + 1, edited: { at: now(), by: authed.userId } };
      await saveSessionAnalysis(db, params.id, id, next);
      const e = (body.edit ?? {}) as { op?: string; path?: string };
      await recordEvents(db, gate, [{ action: "session_analysis.edited", detail: `Edited the analysis of “${row.title}”: ${e.op === "remove" ? "removed" : e.op === "add" ? "added to" : "reworded"} ${String(e.path ?? "").slice(0, 80)}`, refs: [id] } as never]).catch(() => null);
      return json({ ok: true, ...(r.note ? { note: r.note } : {}), ...sessionAnalysisView({ ...row, meta: { ...(row.meta ?? {}), sessionAnalysis: next } }, { pii: hasPii(gate), names: settings.redactNames }) });
    } catch (e) { return storeFailure(e); }
  }
  try {
    const [row, settings, loaded] = await Promise.all([loadTranscript(db, params.id, id), loadSettings(db, params.id), loadDefinition(db, params.id).catch(() => null)]);
    if (!row) return json({ error: "no such transcript" }, 404);
    if (row.status !== "ready") return json({ error: "This transcript is not ready yet." }, 409);
    const segments = Array.isArray(row.segments) ? row.segments : [];
    const view = (r: typeof row) => sessionAnalysisView(r, { pii: hasPii(gate), names: settings.redactNames });
    const def = loaded && !("error" in loaded) ? loaded.def : null;
    const src: SessionSource = { title: row.title, segments, speakers: row.speakers, objectives: studyOf(def as never).objectives };
    if (body.estimate === true) { const input = sessionAnalysisInput(src, { names: settings.redactNames }); const w = analysisWindows(input).length; return json({ ok: true, estimate: { calls: w > 1 ? w + 1 : 1, parts: w, turns: input.turns.length, participants: input.participants.length, characters: input.chars } }); }
    /* an analysis that is current is not paid for twice: a second request (a second tab, a retry) gets the one that is kept */
    const have = storedAnalysisOf(row.meta);
    if (have && body.regenerate !== true && have.fingerprint === analysisFingerprint(segments)) return json({ ok: true, already: true, ...view(row) });
    const runner = await modelRunner(authed, params.id, "qual_session_analysis", "analytics.edit");
    if ("response" in runner) return runner.response;
    const r = await runSessionAnalysis(runner, src, { names: settings.redactNames, seed: `${id}:${analysisFingerprint(segments)}:${body.regenerate === true ? now() : ""}` });
    if ("response" in r) return r.response;
    if ("empty" in r) return json({ error: r.empty, code: "empty" }, 422);
    const stored: StoredSessionAnalysis = { status: "ready", at: now(), by: authed.userId, origin: runner.fake ? "fake" : "ai", calls: runner.calls, parts: r.parts, fingerprint: analysisFingerprint(segments), analysis: r.analysis, rev: (have?.rev ?? -1) + 1 };
    await saveSessionAnalysis(db, params.id, id, stored);
    await recordEvents(db, gate, [{ action: "session_analysis.written", detail: `AI analysis of “${row.title}”: ${r.analysis.themes.length} themes, ${r.analysis.findings.length} findings, ${r.analysis.heldBack.length} statements held back (${runner.calls} call${runner.calls === 1 ? "" : "s"})`, refs: [id] } as never]).catch(() => null);
    return json({ ok: true, calls: runner.calls, ...view({ ...row, meta: { ...(row.meta ?? {}), sessionAnalysis: stored } }) });
  } catch (e) { return storeFailure(e); }
}
