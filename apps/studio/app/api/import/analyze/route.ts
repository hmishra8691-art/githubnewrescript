import { NextRequest, NextResponse } from "next/server";
import { SurveyDefinition } from "@rescript/schema";
import { aiProviderName, aiConfigured } from "@rescript/ai";
import { detectFormat, readSource, mapCanonical, buildReport, workload, verifyImport, advanceIntelligentImport, intelligenceView, applyLessons, applyPlatformPatterns, type IntelligenceView, type ImportScope, type VerificationReport } from "@rescript/import";
import { isFailure, requireUser, type AuthedUser } from "@/lib/guard";
import { billingProjectFor, estimateAi, recordUsage } from "@/lib/metering";
import { aiReadyFor } from "@/lib/byok/connect";
import { CUSTOM_LOGIC_SYSTEM_PROMPT } from "@/lib/import/customLogic";
import { importSessionStore } from "@/lib/import/sessionsServer";
import { importLessonStore, platformPatternStore } from "@/lib/import/lessonsServer";
import { hintsFor, lessonsFor } from "@/lib/import/lessons";
import { bounded, digestReport } from "@/lib/import/sessions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * SUPER INTELLIGENT IMPORT — a questionnaire file in, a Rescript survey out
 * (the import brief, phases 1–3 and 6).
 *
 * Multipart form:
 *   file       the source: .qsf, Decipher or Forsta Plus .xml, SurveyMonkey / Alchemer .json, Triple-S, SPSS .sav / .sps, .docx, .xlsx, .csv, .pdf, .txt
 *              — read by CONTENT, the extension is only a hint (§3)
 *   surveyId   the project this is billed to (the one open in the Studio;
 *              `sandbox` for the fixture)
 *   phase      "estimate" (default): what the file is, how big the job is,
 *              and what it would cost — nothing is charged (§33)
 *              "run": parse, reconstruct, validate; charged, and the actual
 *              charge is returned (§33, §34)
 *   scope      "full" | "structure" | "questions" — the cost-control scopes (§35)
 *   into       "new" (default) | "merge"
 *   existing   for "merge": the survey as it is open in the editor (JSON). The
 *              import is added beside it — nothing in it is overwritten (§27);
 *              the result goes back to the browser, where it is applied as one
 *              undoable edit, like every other Intelligent proposal.
 *
 * The run also VERIFIES what it produced (QSF brief, Phase 4): the structure
 * against the source (families, choices, rows, variable names, codes) and
 * the runtime — the engine walks the result under several answering
 * strategies and reports what it reached. A verification that cannot run
 * is returned as its error, never as a pass.
 *
 * Nothing is saved here. A new project is created by POST /api/surveys with
 * the definition this returns (`strict`, so an invalid one is refused, never
 * swapped for a blank survey); a merge is applied in the editor and saved
 * like any edit. Both write a `survey.imported` audit record then (§38).
 *
 * The parse itself is deterministic — no model is involved, so nothing is
 * guessed (§36). The model is offered only for DEEP CUSTOM LOGIC ANALYSIS of
 * what the reader could not translate, priced here and run, item by item, by
 * /api/import/custom-logic when the programmer asks for it.
 *
 * Who may call: a signed-in Studio user billed to the named project (survey.edit
 * for a merge; for a new project the caller's workspace pays through the
 * project they are in). The `sandbox` fixture, on an installation whose AI is
 * the FAKE provider (the browser suites, a local developer), needs no session
 * — the same carve-out as every other Studio AI route.
 */
const MAX_BYTES = 25 * 1024 * 1024;
const SCOPES: ImportScope[] = ["full", "structure", "questions"];

export async function POST(req: NextRequest) {
  const authed = await requireUser(req);
  let form: FormData;
  try { form = await req.formData(); } catch { return isFailure(authed) ? authed.response : NextResponse.json({ error: "expected a multipart form with a file" }, { status: 400 }); }
  const surveyId = typeof form.get("surveyId") === "string" ? String(form.get("surveyId")) : "";
  let user: AuthedUser | null = null;
  if (isFailure(authed)) {
    if (!(surveyId === "sandbox" && aiProviderName() === "fake")) return authed.response;
  } else user = authed;

  const file = form.get("file");
  if (!(file instanceof Blob) || file.size === 0) return NextResponse.json({ error: "the file is empty" }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: `the file is ${(file.size / 1048576).toFixed(1)} MB — the limit is ${MAX_BYTES / 1048576} MB` }, { status: 413 });
  const fileName = (file as File).name || "upload";
  const phase = form.get("phase") === "run" ? "run" : "estimate";
  const scope = (SCOPES as string[]).includes(String(form.get("scope"))) ? (String(form.get("scope")) as ImportScope) : "full";
  const into = form.get("into") === "merge" ? "merge" : "new";

  const billing = await billingProjectFor(user, surveyId);
  if ("response" in billing) return billing.response;
  const { meter, ctx } = billing;

  const bytes = new Uint8Array(await file.arrayBuffer());
  const mb = Math.max(0.001, bytes.length / (1024 * 1024));
  const detection = detectFormat(bytes, fileName);
  const read = await readSource(bytes, fileName);
  const canonical = read.canonical;
  const work = canonical ? workload(canonical) : null;
  const cfg = await meter.config().catch(() => null);
  const currency = cfg?.currency ?? "USD";

  /* the estimate: before anything is charged */
  const importCharge = await meter.estimate(ctx, { eventType: "FILE_UPLOAD", quantity: mb, metadata: { operation: "survey_import" } }).then((b) => b.customerCharge).catch(() => 0);
  const aiReady = await aiReadyFor(user, surveyId, "import_custom_logic");
  const deep = work && work.aiRequests > 0 && aiReady
    ? { requests: work.aiRequests, customerCharge: await estimateAi(meter, ctx, "AI_REQUEST", { estimateText: CUSTOM_LOGIC_SYSTEM_PROMPT + "x".repeat(2400), maxTokens: 700, requests: work.aiRequests, operation: "import_custom_logic" }) }
    : { requests: work?.aiRequests ?? 0, customerCharge: 0, unavailable: !aiReady };
  const estimate = { import: { customerCharge: importCharge }, deepAnalysis: deep, currency };

  if (!canonical) {
    return NextResponse.json({ ok: false, phase, detection, issues: read.issues, estimate, error: read.issues[0]?.message ?? "This file could not be read as a questionnaire." }, { status: 422 });
  }
  if (phase === "estimate") {
    return NextResponse.json({ ok: true, phase, detection, workload: work, bytes: bytes.length, title: canonical.source.title ?? null, estimate, readIssues: read.issues.filter((i) => i.severity === "high").slice(0, 20) });
  }

  /* the run */
  let existing: SurveyDefinition | undefined;
  if (into === "merge") {
    const raw = form.get("existing");
    const parsed = typeof raw === "string" ? SurveyDefinition.safeParse(JSON.parse(raw || "null")) : null;
    if (!parsed?.success) return NextResponse.json({ error: "to import into this survey, send the survey as it is open (existing)" }, { status: 400 });
    existing = parsed.data;
  }
  const started = Date.now();
  /* I11: what this workspace chose on earlier imports. Read once; an unavailable store means nothing is offered */
  const known = await lessonsFor(importLessonStore(user ? user.customerId : null), user ? user.customerId : null);
  /*
   * A NEW SURVEY GOES THROUGH THE ORCHESTRATED IMPORT (2026-11-13, packages/import intelligence/pipeline.ts): the
   * same reading, programming and verification as before, run as named stages — with what was understood, the
   * methods recognised (exercises become placeholders), the wording points, the questions for the person in plain
   * words and the final report. A merge into an open survey keeps the direct path (it has no test run of its own).
   * If the orchestrated run cannot produce a survey, the direct path below still answers.
   */
  let intelligence: IntelligenceView | null = null;
  let orchestrated: { result: ReturnType<typeof mapCanonical>; report: ReturnType<typeof buildReport>; verification: VerificationReport | null } | null = null;
  if (into === "new" && (process.env.IMPORT_INTELLIGENCE ?? "on").toLowerCase() !== "off") {
    try {
      const run = advanceIntelligentImport({ version: 1, detection, canonical, answers: [], scope, surveyId: "import_preview", ...(known.lessons.length ? { lessons: known.lessons } : {}) });
      if (run.result && run.report) { intelligence = intelligenceView(run); orchestrated = { result: run.result, report: run.report, verification: run.verification }; }
    } catch { /* the direct path below answers */ }
  }
  const result = orchestrated?.result ?? mapCanonical(canonical, { surveyId: into === "merge" ? existing!.meta.id : "import_preview", existing, scope });
  const report = orchestrated?.report ?? buildReport(detection, canonical, result, scope);
  /* the classic review's open questions: the usual answer first, the importer's own kept as an alternative */
  const usual = known.lessons.length && report.clarifications?.length ? applyLessons(report.clarifications, known.lessons, detection.platform) : null;
  if (usual) report.clarifications = usual.clarifications;
  /* phase 6 (0135): where this workspace has no history of its own, an approved shared pattern is offered first */
  const sharedPatterns = report.clarifications?.length ? await platformPatternStore().tallies().catch(() => []) : [];
  const shared = sharedPatterns.length ? applyPlatformPatterns(report.clarifications!, sharedPatterns, detection.platform) : null;
  if (shared) report.clarifications = shared.clarifications;
  const learned = { available: known.available, ...(known.note ? { note: known.note } : {}), lessons: known.lessons.length, usedOnQuestions: usual?.used.length ?? 0, sharedPatternsUsed: shared?.used.length ?? 0, hints: hintsFor(result.def, known.lessons, detection.platform) };
  /* verification: facts about the result, bounded so a huge survey cannot hold the request */
  let verification: VerificationReport | { error: string } | null = orchestrated?.verification ?? null;
  if (!orchestrated && result.def && into === "new") {
    try { verification = verifyImport(canonical, result); }
    catch (e) { verification = { error: `Verification could not run: ${(e as Error).message}` }; }
  }

  const upload = await recordUsage(meter, ctx, { eventType: "FILE_UPLOAD", quantity: mb, metadata: { operation: "survey_import", fileName: fileName.slice(0, 120), format: detection.format, bytes: bytes.length } });
  const processing = await recordUsage(meter, ctx, {
    eventType: "DATA_PROCESSING", quantity: Math.max(1, canonical.questions.length),
    metadata: { operation: "survey_import", format: detection.format, platform: detection.platform, scope, into, questions: report.detected.questions, logicRules: work?.logicRules ?? 0, customLogic: work?.customLogic ?? 0, review: report.review.length, ms: Date.now() - started },
  });
  const actual = { customerCharge: (upload?.customerCharge ?? 0) + (processing?.customerCharge ?? 0), currency };

  /*
   * I4: the run is recorded as an import session — the file (90 days), the reconstructed model, the report
   * digest and, for a merge, the survey as it is now (what a rollback restores). Best effort: a history that
   * cannot be written (no migration 0080 yet) never fails the import; the response says why.
   */
  let session: { id: string; expiresAt: string; keepsSource: boolean; keepsPrior: boolean; store: string } | null = null;
  let sessionNote: string | undefined;
  try {
    const store = importSessionStore(isFailure(authed) ? null : authed.customerId);
    const kept = bounded(canonical);
    const prior = into === "merge" ? bounded(existing) : null;
    const notes = [kept === null ? "the reconstructed model was too large to keep" : "", into === "merge" && prior === null ? "the survey before the import was too large to keep, so a rollback must use the version history" : ""].filter(Boolean);
    const row = await store.create({
      customerId: user ? user.customerId : null, userId: user?.userId ?? null, surveyId: into === "merge" && surveyId !== "sandbox" ? surveyId : null,
      into, scope, fileName, format: detection.format, platform: detection.platform ?? null, fingerprint: canonical.source.fingerprint, sizeBytes: bytes.length,
      reportDigest: digestReport(report), canonical: kept, decisions: [], priorDefinition: prior, error: notes.length ? notes.join("; ") : null, status: report.ok ? "analyzed" : "failed",
    }, bytes);
    session = { id: row.id, expiresAt: row.sourceExpiresAt, keepsSource: !!row.storageKey, keepsPrior: prior !== null, store: store.kind };
  } catch (e) {
    sessionNote = `This import was not added to the import history: ${(e as Error).message}`;
  }

  return NextResponse.json({
    session, ...(sessionNote ? { sessionNote } : {}),
    /* I7: the full review screen — on unless the installation switches it off (IMPORT_REVIEW=off) */
    features: { review: (process.env.IMPORT_REVIEW ?? "on").toLowerCase() !== "off" },
    ...(intelligence ? { intelligence } : {}),
    learned,
    ok: report.ok, phase, detection, workload: work, estimate, actual,
    title: canonical.source.title ?? null,
    definition: result.def, report, mapping: result.mapping, confidence: result.confidence, verification,
    // the custom logic the reader kept but did not translate — what Deep analysis would look at
    custom: [
      ...canonical.questions.flatMap((q) => q.custom.map((cu) => ({ ...cu, questionSource: q.sourceId, questionId: result.mapping.find((m) => m.kind === "question" && m.source === q.sourceId)?.rescript ?? null }))),
      ...canonical.custom.map((cu) => ({ ...cu, questionSource: null, questionId: null })),
    ].slice(0, 200),
  });
}
