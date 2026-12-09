"use client";
import { BotChallenge } from "./BotChallenge";
import React from "react";
import type { SurveyDefinition, Branding, Question, ProbeConfig, UxTarget } from "@rescript/schema";
import {
  createResponseState,
  runtimePipeMeta,
  compileFlow,
  start,
  resumeAt,
  advance,
  goBack,
  balanceSlotsDue,
  recordDisplayOrders,
  applyClaimedArms,
  speechServerOn,
  questionOffersSpeechInput,
  setAnswer,
  visibleQuestions,
  validatePage,
  resolvePiping, questionTextTemplate,
  resolveAuthorHtml,
  runScripts as runScriptsRaw,
  allEmbeddedFields,
  embeddedFieldName,
  blockingErrors,
  warnings,
  inspect,
  recomputePunchesAfterChange,
  answerKey,
  applyScriptWrite,
  responseSavePayload,
  getQuestionByCodeOrVar,
  type ScriptWrite,
  lookupAnswer,
  listBlocks,
  pendingListFills,
  serverResolvedQuestions,
  dueProbes,
  probeHasFixedPrompt,
  probeSourceTextFor,
  renderFixedProbe,
  probeQuestion,
  recordProbePrompt,
  forgetProbe,
  effectiveAiConversation,
  questionAi,
  voiceOn,
  effectiveProbe,
  acknowledgement,
  recordVoice,
  localizeDefinition,
  resolveLanguage,
  offeredLanguages,
  surveyLanguages,
  languageDirection,
  languageLocale,
  languageName,
  uiStringsFor,
  uiText,
  recordLanguage,
  stateLanguage,
  effectiveLocalization,
  audioFor,
  K,
  type VoiceRecord,
  decideListFill,
  listFillCustomScript,
  listFillVariables,
  listFillRetained,
  type ListFillCounts,
  setOtherText,
  setOtherTextFor,
  otherTextsOf,
  pruneHiddenSelections,
  applyListFillDestinations,
  type ResponseState,
  type LoopContext,
  type RuntimeStep,
  type QuotaCounts,
  type InspectorSnapshot,
  popupsOnNext,
  markPopupSeen,
  unmarkPopupSeen,
  migrateLegacyCustomCode,
  scopeDefinitionToNode,
  evaluateCondition,
  hasPreviousPage,
  runCalculations,
  revealsHiddenQuestions,
  explainAutoPunch,
  configFingerprints,
  invalidateStalePreviewAnswers,
  punchDerivedQuestions,
  prefillQuestions,
  goToPage,
  reviewConfig,
  reviewSummary,
  sectionOutline,
  sectionNavMode,
  submitGate,
  visitedPages,
  verificationStatus,
  verificationTask,
  gradeVerification,
  seenPages,
  setVisitedPages,
  markSeen,
  navTrailOf,
  chooseNavTrail,
  restoreNavTrail,
  type NavTrail,
  type SubmitGate,
  logicStatics,
  logicScriptScope,
  withComponentBehaviors,
  redactionSet,
  type LogicStatics,
  type PreparedLogicScript,
  type ScriptWriteResult,
  /* S4b: native timers and behaviour conditions */
  pageTimers, timerParadata, timedOutSkips, advanceTimedOut, setBehavior, formatClock, timerKey, autoNextReady, effectiveQuestion,
} from "@rescript/engine";

/**
 * S1b — WHERE LOGIC SCRIPTS RUN. By default every Scripts-panel script (and every `custom_script` validation rule)
 * runs in the page's sandboxed logic frame, its writes applied through the engine (`lib/logicScripts.ts`).
 * `RUNTIME_LEGACY_SCRIPTS=main` (read when the runtime is built / started; see next.config.mjs) brings back the old
 * main-thread runner — a TEMPORARY ESCAPE HATCH for one release, so a regression can be rolled back by environment.
 */
const LEGACY_SCRIPTS = process.env.RUNTIME_LEGACY_SCRIPTS === "main";

/**
 * Logic scripts through the code gate (S0b D3): a script the gate refuses does not run; `runScripts` logs
 * `[name] refused: reason` for the preview inspector, and the console says so too — the only place it shows in
 * a live interview, which has no inspector.
 */
const runScripts: typeof runScriptsRaw = (...args) => {
  const r = runScriptsRaw(...args);
  if (r.refusedScripts?.length) for (const l of r.logs) if (/^\[[^\]]*\] refused: /.test(l)) console.warn(`[rescript:script] ${l}`);
  return r;
};
import { QuestionRenderer, showOptionPopup, UxLayer, MediaGateContext, useMediaGateState, SpeechServiceContext, LogicFrameHost, TaskStepContext, createTaskStepHost, type SpeechService } from "@rescript/renderer";
import { Inspector } from "./Inspector";
import { useAssessmentResults } from "./AssessmentResults";
import { RunnerBoundary, FatalCard, fatalOf, type FatalDetail } from "./RunnerBoundary";
import { MediaEmbed, SafeImage, ProgressIndicator, GamificationHud, openUxPopup, ReviewPanel, VoiceConsole, QuestionAudio, brandingVars, widthModeClass, brandingClasses, pageThemeVars, brandingResponsiveCss } from "@rescript/renderer";
import {
  readResume, writeResume, clearResume, resumeLink,
  cachePending, readPending, clearPending, RESUME_MAX_AGE_DAYS,
  cachePreviewState, readPreviewState, clearPreviewState, mergeResumeSnapshot,
  readNavTrail, writeNavTrail, clearNavTrail,
} from "@/lib/resume";
import { resumeSeq } from "@/lib/saveSeq";
import { firstInvalidTarget, focusErrorTarget, prefersReducedMotion } from "@/lib/errorFocus";
import { SectionNav, SubmitGatePanel } from "./SectionNav";
import { createTelemetryCollector, detectDevice, type TelemetryCollector } from "@/lib/telemetry";
import { timingSnapshot } from "@/lib/paradata";
import { PageClock, usesLiveBehavior, effectiveDevice } from "@/lib/timerClock";
import { createScriptHealthCollector, sessionScriptHealth, scriptHealthPayload, browserClass, readStoredScriptHealth, writeStoredScriptHealth, type ScriptIssue } from "@/lib/scriptHealth";
import { runScriptLifecycle, LIFECYCLE_TIMEOUT_MS, type AskFrames } from "@/lib/scriptLifecycle";
import { runLogicEvent, runCustomScriptRules, logicAsk, onChangeScheduler, LOGIC_RUN_TIMEOUT_MS, type LogicEventOutcome, type SkippedRule } from "@/lib/logicScripts";
import { claimBalance, endPreviewBalance } from "@/lib/balanceClient";
import type { ResponseTelemetry } from "@rescript/quality";
import { chooseChallenge, gradeChallenge, challengeRecord, sessionDoubt } from "@rescript/quality/challenge";
import { showChallenge } from "@/lib/challengeDialog";

export interface RunnerProps {
  definition: SurveyDefinition;
  mode: "live" | "test" | "preview";
  /** a session already minted server-side (legacy path; the pages now use sessionBoot) */
  session?: { sessionId: string; seed: number; surveyDbId: string; versionDbId: string; respondentCode?: string | null };
  /**
   * How to obtain the response row: the runner POSTs /api/session/start once
   * it is running, and hands back the session id it kept (localStorage, or a
   * `?r=` resume link — see lib/resume.ts) so the same row is resumed,
   * answers and position restored, instead of a fresh one being written.
   * Absent in preview mode.
   */
  sessionBoot?: { client: string; study: string; mode: "test" | "live"; token?: string; requestedVersionId?: string | null; seed?: number; surveyDbId: string; versionDbId: string };
  quotaCounts?: QuotaCounts;
  urlParams?: Record<string, string>;
  /**
   * Test mode: exactly which saved state this is — the version number (or
   * "draft"), the row revision, where it came from. Shown in the toolbar so a
   * tester can tell at a glance whether they are looking at what they just
   * saved, instead of discovering it question by question.
   */
  build?: { source: "requested" | "draft" | "current"; version: string; versionId: string; revision: number | null; draftUpdatedAt?: string | null };
  /**
   * "Preview block": start at this flow node instead of the first page. Same
   * compiled flow, same logic, piping, masking, page breaks and punching —
   * only the entry point moves. `seedAnswers` are answers to earlier questions
   * (keyed by question id) the tester supplied so the block's dependencies
   * behave as they would mid-survey.
   */
  startAt?: string;
  seedAnswers?: Record<string, unknown>;
  /**
   * PREVIEW ONLY: the sample counters a preview's List Fills decide against
   * (`{ listFillId: { code: n } }`) — what the Studio's simulator shows, or a
   * test harness walking several respondents. Live and test read the real
   * counters on the server; this is never sent anywhere.
   */
  listFillCounts?: ListFillCounts;
  /**
   * PREVIEW ONLY: "show me what a respondent sees". Set by the Studio's
   * preview message, not by the URL. It turns the programmer's view off —
   * hidden questions disappear exactly as on a live link, no theme, no
   * auto-punch chrome — while the preview still stores nothing and still
   * exposes its state to the inspector. Ignored outside preview mode: test
   * and live are decided by the route that served the page.
   */
  respondentView?: boolean;
  /**
   * ASSESSMENTS (step 4A, 2026-10-29): where a completed paper's results come from when there is no session save to
   * return them — the sandbox take page (`/x/[token]`, a runtime with no database). See AssessmentResults.tsx.
   */
  assessmentSubmit?: { url: string; token: string };
  /** PREVIEW ONLY: the Studio's full definition (answer key included) the preview scores against locally, badge-marked */
  previewScoringDef?: SurveyDefinition;
}

type SaveOutcome = { ok: true; response?: any } | { ok: false; error: string; status?: number } | { ok: true; skipped: true };

/**
 * Save the response state. Every save carries the WHOLE state (answers,
 * position, telemetry), so a lost intermediate save costs nothing once the
 * next one lands — the final save is the one that must land, and it is
 * awaited, retried, and confirmed by the server before the respondent sees
 * the thank-you page (see handleNext). The old code fired a sendBeacon AND a
 * fetch for the completion and awaited neither's result: the engine could run
 * twice, and a failed completion still showed "Thank you".
 */
/**
 * The shortest interval between two accepted advances (Y11). See `once`.
 */
const MIN_ADVANCE_MS = 350;

/**
 * SAVE ORDERING (audit 2026-10-30 D6, migration 0078). Every save carries `seq`, a per-session number that only
 * grows (continued from the row's `save_seq` on resume and from the pending cache after a reload); the server writes
 * an intermediate save only when its seq is newer than the row's and answers `{ stale: true }` otherwise. The body
 * is built when the save is ASKED for (`saveBody`), not when it leaves, so a save queued behind another carries the
 * snapshot and the seq of the same moment.
 */
function saveBody(session: NonNullable<RunnerProps["session"]>, state: ResponseState, done: boolean, telemetry?: ResponseTelemetry | null, build?: RunnerProps["build"], nav?: NavTrail | null, seq?: number): string {
  return JSON.stringify({
    sessionId: session.sessionId,
    // status, stepIndex, answers, calculated, embedded, flags and (S1a) scriptWrites — the engine's builder, so the
    // Studio's test session (S2c) checks a script's written values against exactly what is posted here
    ...responseSavePayload(state),
    // S1c (D11): this session's script failures (script, kind, page, first message without answer text, count) —
    // stored by the server whatever the survey's telemetry switches say: it is about the survey's code
    scriptHealth: scriptHealthPayload(session.sessionId),
    completed: done,
    surveyDbId: session.surveyDbId,
    // behavioural metadata for the quality engine — derived counts and
    // durations only (see lib/telemetry.ts); the server runs the engine on
    // the final save
    telemetry: telemetry ?? undefined,
    // which build this test session is running (draft / requested version /
    // current version), so the server assesses it with the settings the
    // respondent actually ran — a draft-run session is recorded against the
    // draft's base version, whose settings may be older
    build: build ? { source: build.source, versionId: build.versionId, revision: build.revision } : undefined,
    // section navigation (0077, responses.nav): the Back trail and the pages seen — validated by the server, never trusted to move anyone
    nav: nav ?? undefined,
    // D6 / 0078: this save's place in the session's sequence
    seq: seq ?? undefined,
  });
}

async function persist(mode: string, session: RunnerProps["session"], state: ResponseState, done: boolean, telemetry?: ResponseTelemetry | null, build?: RunnerProps["build"], nav?: NavTrail | null, seq?: number, prebuilt?: string): Promise<SaveOutcome> {
  if (!session || mode === "preview") return { ok: true, skipped: true };
  try {
    const body = prebuilt ?? saveBody(session, state, done, telemetry, build, nav, seq);
    // keepalive lets the completion save outlive a redirect that follows it
    // D6: intermediate saves leave one after another, so one that stalls must not hold the queue for ever (the pending cache keeps its work)
    const signal = !done && typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(20_000) : undefined;
    const r = await fetch("/api/session/save", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: done, cache: "no-store", signal });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, error: j.error ?? `save failed (${r.status})`, status: r.status };
    return { ok: true, response: j };
  } catch (e) {
    // offline tolerant for intermediate saves — the next save carries everything
    return { ok: false, error: (e as Error).message || "network error" };
  }
}

/** The final save, retried with backoff: three attempts before the respondent is told. */
async function persistFinal(mode: string, session: RunnerProps["session"], state: ResponseState, telemetry: ResponseTelemetry | null, build: RunnerProps["build"], nav?: NavTrail | null, seq?: number): Promise<SaveOutcome> {
  let last: SaveOutcome = { ok: false, error: "not attempted" };
  for (let attempt = 0; attempt < 3; attempt++) {
    // a retry carries the same seq: the final save is guarded by status on the server, so it finalises once
    last = await persist(mode, session, state, true, telemetry, build, nav, seq);
    if (last.ok) return last;
    // a 4xx will not change on retry (unknown/finalised session); a network error or 5xx might
    if (last.status && last.status < 500) return last;
    await new Promise((res) => setTimeout(res, 600 * (attempt + 1)));
  }
  return last;
}

/**
 * Run any List Fill whose source has just become available (§1, §38).
 *
 * LIVE AND TEST go to the server, which decides with the pinned definition
 * and claims the slot atomically — the client is told the answer, it does not
 * compute one. PREVIEW has no session and no sample, so it runs the identical
 * pure engine in the browser against empty counters: the same code path the
 * builder's simulator uses, which is why a preview and a live respondent with
 * the same answers and the same counters get the same list.
 *
 * Returns the ids of the lists that allocated, so the caller knows the state
 * changed and the flow must be recompiled (a `listFill` loop source expands
 * from the result).
 */
/**
 * AI-DERIVED VARIABLES for the page just answered — same slot as List Fill.
 *
 * Only the calculated questions whose SOURCE is on this page are sent, and
 * only when the source text differs from the last text classified for that
 * question (a respondent who goes back and changes nothing does not cost a
 * second provider call). Results are merged into `state.answers` here, before
 * the flow advances, so the next page's logic can read them; the ordinary
 * save that follows persists them like any other answer.
 *
 * Preview has no session. It still asks — with `sessionId: "preview"` and the
 * definition — and the route answers only if the runtime is on the FAKE
 * provider (dev and the test corpus); against a real provider it is refused,
 * because a real provider must never be reachable without a session. A
 * provider that is unconfigured (501), refused (403), slow, or down changes
 * nothing about the interview: the value stays unset and the respondent moves
 * on. AI must never be the reason a page will not turn.
 */
const lastClassified = new Map<string, string>();
async function runAiResolutions(
  def: SurveyDefinition,
  state: ResponseState,
  pageQuestionIds: string[],
  mode: string,
  session: RunnerProps["session"],
  build: RunnerProps["build"],
  onTrace?: (line: string) => void,
): Promise<string[]> {
  if (mode !== "preview" && !session) return [];
  const onPage = new Set(pageQuestionIds);
  const due = serverResolvedQuestions(def).filter(({ question, source }) => {
    if (!source || !onPage.has(source.id)) return false;
    const raw = state.answers[source.id];
    const text = typeof raw === "string" ? raw.trim() : raw == null ? "" : JSON.stringify(raw);
    if (!text) return false;
    return lastClassified.get(question.id) !== text;
  });
  if (!due.length) return [];
  try {
    const r = await fetch("/api/session/ai", {
      method: "POST", headers: { "content-type": "application/json" }, cache: "no-store",
      body: JSON.stringify({
        sessionId: session?.sessionId ?? "preview",
        definition: session ? undefined : def,
        questionIds: due.map((d) => d.question.id),
        answers: state.answers,
        build: build ? { source: build.source, versionId: build.versionId, revision: build.revision } : undefined,
      }),
    });
    if (r.status === 501 || r.status === 403) return []; // not configured, or a preview against a real provider — silently none
    if (!r.ok) { onTrace?.(`[ai] resolution failed (${r.status}); variables left unset`); return []; }
    const j = await r.json().catch(() => ({})) as { answers?: Record<string, string | null> };
    const done: string[] = [];
    for (const { question, source } of due) {
      const v = j.answers?.[question.id];
      if (v === undefined) continue;
      state.answers[question.id] = v as never;
      const raw = state.answers[source!.id];
      lastClassified.set(question.id, typeof raw === "string" ? raw.trim() : JSON.stringify(raw));
      done.push(question.id);
      onTrace?.(`[ai] ${question.code} = ${v === null ? "(unresolved)" : JSON.stringify(v)} from ${source!.code}`);
    }
    return done;
  } catch (e) {
    onTrace?.(`[ai] ${(e as Error).message}; variables left unset`);
    return [];
  }
}

/**
 * THE WORDING OF ONE FOLLOW-UP PROBE. Fixed in the definition → rendered in
 * the browser with `{answer}` and ordinary piping. Not fixed → asked of the
 * provider through `/api/session/probe`. Null means "no probe this time": an
 * unconfigured provider (501), a preview against a real provider (403), a
 * slow or failed call — the interview continues, the follow-up is simply not
 * asked. A probe must never be the reason a page will not turn.
 */
async function probeWording(
  def: SurveyDefinition,
  state: ResponseState,
  q: Question,
  n: number,
  ctx: Parameters<typeof renderFixedProbe>[2],
  mode: string,
  session: RunnerProps["session"],
  build: RunnerProps["build"],
  probe: ProbeConfig,
): Promise<string | null> {
  const p = probe;
  // the answer as words: an open end's text, or the labels of the options chosen (adaptive follow-ups on closed questions)
  const answer = probeSourceTextFor(q, state.answers[q.id]);
  if (probeHasFixedPrompt(p)) return renderFixedProbe(p, answer, ctx).trim() || null;
  if (mode !== "preview" && !session) return null;
  try {
    const r = await fetch("/api/session/probe", {
      method: "POST", headers: { "content-type": "application/json" }, cache: "no-store",
      body: JSON.stringify({
        sessionId: session?.sessionId ?? "preview",
        definition: session ? undefined : def,
        questionId: q.id,
        n,
        answers: state.answers,
        language: (state.embedded?.SURVEY_LANGUAGE as string | undefined) ?? undefined,
        build: build ? { source: build.source, versionId: build.versionId, revision: build.revision } : undefined,
      }),
    });
    if (!r.ok) return null;
    const j = await r.json().catch(() => ({})) as { prompt?: string | null };
    return typeof j.prompt === "string" && j.prompt.trim() ? j.prompt.trim() : null;
  } catch {
    return null;
  }
}

async function runListFills(
  def: SurveyDefinition,
  state: ResponseState,
  mode: string,
  session: RunnerProps["session"],
  build: RunnerProps["build"],
  onTrace?: (line: string) => void,
  previewCounts?: ListFillCounts,
): Promise<string[]> {
  const due = pendingListFills(def, state, { counts: mode === "preview" ? previewCounts : undefined });
  if (!due.length) return [];

  if (mode === "preview" || !session) {
    const ran: string[] = [];
    for (const lf of due) {
      // a re-decision after Back + a change keeps the items that still qualify (selection.onChange)
      const counts = previewCounts ?? {};
      const res = decideListFill({ def, listFill: lf, state, counts, retain: listFillRetained(def, lf, state, { counts }) });
      Object.assign(state.calculated, listFillVariables(lf, res));
      applyListFillDestinations(lf, res, state);
      ran.push(lf.id);
      onTrace?.(`[list fill] ${res.name}: ${res.trace.reason}`);
      if (res.trace.note) onTrace?.(`[list fill] NOTE ${res.name}: ${res.trace.note}`);
    }
    return ran;
  }

  try {
    const r = await fetch("/api/session/listfill", {
      method: "POST", headers: { "content-type": "application/json" }, cache: "no-store",
      body: JSON.stringify({
        sessionId: session.sessionId,
        listFillIds: due.map((lf) => lf.id),
        answers: state.answers, calculated: state.calculated, embedded: state.embedded, flags: state.flags,
        build: build ? { source: build.source, versionId: build.versionId, revision: build.revision } : undefined,
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !Array.isArray(j.allocations)) {
      // Do NOT allocate locally as a fallback: only the server's claim can
      // honour a cap, and inventing an item here is how two respondents end
      // up sharing the last slot. The list simply has not run yet, and the
      // next page submit will try again.
      onTrace?.(`[list fill] not allocated — ${j.error ?? `server error (${r.status})`}`);
      return [];
    }
    const ran: string[] = [];
    for (const a of j.allocations) {
      const lf = def.listFills.find((x) => x.id === a.listFillId);
      if (!lf) continue;
      Object.assign(state.calculated, a.variables ?? {});
      // the confirmed items are the truth, so the destinations are written
      // from those rather than from anything decided in the browser
      applyListFillDestinations(lf, { listFillId: lf.id, name: a.name, items: a.items ?? [], preference: [], trace: a.trace }, state);
      ran.push(lf.id);
      if (a.trace?.reason) onTrace?.(`[list fill] ${a.name}: ${a.trace.reason}`);
      if (a.trace?.note) onTrace?.(`[list fill] NOTE ${a.name}: ${a.trace.note}`);
    }
    return ran;
  } catch (e) {
    onTrace?.(`[list fill] not allocated — ${(e as Error).message || "network error"}`);
    return [];
  }
}


/**
 * THE ONE ENTRY POINT — and the one place a runtime failure is caught.
 *
 * Every mode reaches the respondent through here: `/t` and `/preview` import
 * `Runner` directly, `RunnerLive` wraps it. So the boundary belongs here
 * rather than in three route files that would each have to remember it.
 *
 * `RunnerBoundary` catches throws during RENDER. `RunnerInner`'s own
 * try/catch (see the init effect) catches throws during BOOT, which a React
 * boundary cannot see because they happen inside an effect. Between them
 * there is no path that leaves the respondent on "Loading survey…" for ever.
 */
export function Runner(props: RunnerProps) {
  return (
    <RunnerBoundary diagnostic={props.mode !== "live"}>
      <RunnerInner {...props} />
    </RunnerBoundary>
  );
}

function RunnerInner({ definition: loadedDef, mode, session: initialSession, sessionBoot, quotaCounts: initialCounts, urlParams, build, startAt, seedAnswers, listFillCounts, respondentView, assessmentSubmit, previewScoringDef }: RunnerProps) {
  /*
   * WHO IS LOOKING (brief 19/10/2026, hidden questions). `mode` is set by the
   * route that served this page — `/preview`, `/t/…` (test) or `/s/…` and
   * every other respondent entry (live) — never read from a query string. In
   * preview and test the programmer sees `settings.hidden` questions in the
   * hidden-question theme with their auto-punch result; a live link never
   * does. `respondentView` is the preview's own "as a respondent" switch.
   */
  const reveal = revealsHiddenQuestions(mode, mode === "preview" && !!respondentView);
  const view = reveal ? { revealHidden: true as const } : {};
  const [, force] = React.useReducer((x: number) => x + 1, 0);
  /*
   * ONE TASK AT A TIME (renderer taskPager.tsx): a design-driven question on the page (MaxDiff, conjoint) registers
   * its task pager here, and the page's own Next and Back step through its tasks before they leave the page — one
   * pair of buttons for the respondent. Only the BUTTONS step tasks: a timer's "advance" and auto-next go straight
   * to the page's Next, as before.
   */
  const taskHostRef = React.useRef<ReturnType<typeof createTaskStepHost> | null>(null);
  if (!taskHostRef.current) taskHostRef.current = createTaskStepHost(() => force());
  const taskHost = taskHostRef.current;
  /*
   * THE ONE SCRIPT PIPELINE. A survey saved before "Custom code" was folded
   * into Styles, animations & scripts still carries `customJs` on questions
   * and in Branding. Moving it into the pipeline here — at the one place every
   * interview, preview and test run passes through — means a published survey
   * keeps running its code without anyone having to open and re-save it.
   */
  /*
   * BLOCK PREVIEW ISOLATION (client review 19/10/2026, A44). A "Preview
   * block" run (`startAt`) gets a definition whose flow is JUST that block —
   * its pages, its logic, its loops, the embedded data on the way to it — so
   * Next cannot walk into the next block and Back cannot walk into the
   * previous one: there is nothing outside the block to walk to. The saved
   * definition is not changed; this is a view the Runner compiles. See
   * engine/blockPreview.ts for exactly what travels with the block. The
   * block's own display logic is lifted off and reported (`blockGate`) so the
   * block can be tested even when the current test values would hide it.
   */
  const blockScope = React.useMemo(
    () => scopeDefinitionToNode(migrateLegacyCustomCode(loadedDef).def, startAt),
    [loadedDef, startAt],
  );
  const sourceDef = blockScope.def;
  const blockPreview = !!startAt && blockScope.found;
  /**
   * THE RESPONDENT'S LANGUAGE — a layer over the definition, never a copy.
   *
   * `language` is an explicit choice (the selector, or the language a resumed
   * session was answered in); otherwise the routing in
   * `localization.routing` decides from the URL (`?lang=hi`), embedded data,
   * country, the browser. `def` below is the SAME survey with its text fields
   * swapped (`localizeDefinition`): ids, codes, conditions, quotas and
   * variables are the very same objects, so everything the Runner does with
   * it — compile the flow, validate, pipe, save — is identical in every
   * language, and switching language mid-survey is a re-render, not a
   * restart. Which language a respondent got is stored as SURVEY_LANGUAGE.
   */
  const [language, setLanguage] = React.useState<string | null>(null);
  const browserLanguages = typeof navigator !== "undefined" ? navigator.languages : null;
  /**
   * The response row this run writes to. With `sessionBoot` it is obtained
   * (or resumed) from /api/session/start before the first page renders —
   * the seed drives randomisation, so nothing can be shown until it is
   * known. `saved` holds a resumed row's answers and position.
   */
  const [session, setSession] = React.useState<RunnerProps["session"] | undefined>(initialSession);
  /* ASSESSMENTS (step 4A): the results page after a completed paper — from the server, never the definition */
  const assessmentResults = useAssessmentResults({ def: loadedDef, mode, sessionId: session?.sessionId ?? null, build, assessmentSubmit, previewScoringDef });
  const [bootError, setBootError] = React.useState<string | null>(null);
  const [bootAttempt, setBootAttempt] = React.useState(0);
  /** P1-08: the start route asked for the bot challenge; the token it produced goes with the next start */
  const [challenge, setChallenge] = React.useState<{ siteKey: string; message: string } | null>(null);
  const challengeTokenRef = React.useRef<string | null>(null);
  /**
   * A survey that could not start. Distinct from `bootError`, which means the
   * SESSION could not be obtained (a network or server problem, worth
   * retrying); this one means the DEFINITION could not be run, which retrying
   * the same definition will never fix.
   */
  const [fatal, setFatal] = React.useState<FatalDetail | null>(null);
  /** D6: the last save seq used by this session (see saveBody) and the chain that sends intermediate saves in order */
  const saveSeqRef = React.useRef(0);
  const saveChainRef = React.useRef<Promise<unknown>>(Promise.resolve());
  const savedRef = React.useRef<{ answers: Record<string, unknown>; calculated: Record<string, unknown>; embedded: Record<string, unknown>; flags: unknown[]; stepIndex: number; nav?: unknown; savedAt?: string | null } | null>(null);
  /** §24: embedded data from this respondent's row on the invitation list. */
  const respondentEmbeddedRef = React.useRef<Record<string, unknown> | null>(null);
  const [resumed, setResumed] = React.useState(false);
  /*
   * WHICH PREVIEW THIS IS, for the tab-scoped preview resume.
   *
   * The definition id keeps two surveys previewed in two tabs apart, and the
   * entry point keeps a "Preview block" run apart from a full run-through —
   * a block preview is asked to start somewhere specific, so resuming it onto
   * the last full pass would ignore what the programmer just clicked.
   */
  const previewStateId = `${sourceDef.meta.id}:${startAt ?? "full"}`;
  /** answers that were only in this browser until now */
  const [recovered, setRecovered] = React.useState(false);
  /** the final save's state: pending → saving → saved | failed (with Retry) */
  const [finalSave, setFinalSave] = React.useState<{ kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "failed"; error: string }>({ kind: "idle" });
  const booting = !!sessionBoot && !session && !bootError && !challenge;

  React.useEffect(() => {
    if (!sessionBoot || session) return;
    let cancelled = false;
    /*
     * The pointer now outlives the tab, and can arrive in a link — see
     * lib/resume.ts. It also expires, so a months-old in_progress row is
     * not silently stitched back onto.
     */
    const resume = readResume(sessionBoot.mode, sessionBoot.surveyDbId);
    /*
     * A WATCHDOG, because "no answer" is the one failure a fetch never
     * reports. A request that neither resolves nor rejects — a proxy holding
     * the connection open, a device that went to sleep mid-flight — left
     * `booting` true and the respondent on "Loading survey…" indefinitely,
     * with no error and nothing to retry. Aborting turns that silence into
     * the ordinary boot error below, which already has a Try again button.
     */
    const abort = new AbortController();
    const watchdog = setTimeout(() => abort.abort(new Error(
      "The survey did not start within 25 seconds. This is usually a network problem — please try again.",
    )), 25_000);
    (async () => {
      try {
        const r = await fetch("/api/session/start", {
          method: "POST", headers: { "content-type": "application/json" }, cache: "no-store",
          signal: abort.signal,
          /*
           * The query string goes with the request so the response row can
           * record which supplier sent this respondent (§23). It is sent once,
           * at session start, because that is the only moment it exists — by
           * page two the parameter is gone and no later request can recover
           * it. The server decides which parameter is the source.
           */
          body: JSON.stringify({ client: sessionBoot.client, study: sessionBoot.study, mode: sessionBoot.mode, token: sessionBoot.token, requestedVersionId: sessionBoot.requestedVersionId ?? null, resume, urlParams: urlParams ?? null, ...(challengeTokenRef.current ? { challengeToken: challengeTokenRef.current } : {}) }),
        });
        const j = await r.json().catch(() => ({}));
        if (cancelled) return;
        /* a token is good for one verification: whatever happened, the next start needs a fresh one */
        challengeTokenRef.current = null;
        if (r.status === 403 && j.challenge?.siteKey) { setChallenge({ siteKey: String(j.challenge.siteKey), message: j.error ?? "Please confirm you are not a robot to start the survey." }); return; }
        if (!r.ok || !j.session) { setBootError(j.error ?? `The survey could not be started (${r.status}).`); return; }
        writeResume(sessionBoot.mode, sessionBoot.surveyDbId, j.session.sessionId);
        if (j.resumed && j.saved) { savedRef.current = j.saved; setResumed(true); }
        // D6: continue the save sequence from the larger of the row's and this browser's unacknowledged one
        saveSeqRef.current = resumeSeq(j.saved?.saveSeq, readPending(j.session.sessionId)?.seq);
        /*
         * A page whose save never reached the server. It is newer than
         * anything the server has for this session by definition — the cache
         * is cleared the moment a save is acknowledged — so it is merged over
         * the resumed state rather than under it.
         */
        const pending = readPending(j.session.sessionId);
        if (pending) {
          // the cached step wins outright — after Back it is LOWER than the saved one (RUNTIME-06)
          savedRef.current = mergeResumeSnapshot(j.saved, pending);
          setResumed(true);
          setRecovered(true);
        }
        /*
         * §24 — the fields the invitation list carries for this person. Kept
         * in a ref rather than state because the init effect below reads it
         * once, while building the response state, and a second render just
         * to deliver it would re-seed a survey already in progress.
         */
        if (j.respondentEmbedded && typeof j.respondentEmbedded === "object") {
          respondentEmbeddedRef.current = j.respondentEmbedded as Record<string, unknown>;
        }
        setSession({ ...j.session, seed: sessionBoot.seed ?? j.session.seed });
      } catch (e) {
        const err = (abort.signal.aborted ? (abort.signal.reason as Error) : (e as Error)) ?? (e as Error);
        if (!cancelled) setBootError(err?.message || "The survey could not be started.");
      } finally {
        clearTimeout(watchdog);
      }
    })();
    return () => { cancelled = true; clearTimeout(watchdog); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionBoot, bootAttempt]);
  const stateRef = React.useRef<ResponseState | null>(null);
  /** this preview run's id in the tab's balance store (exact balance, #15) — a restart is a new run */
  const previewBalanceSession = React.useRef(`preview-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`);
  const chosenLanguage = language ?? (stateRef.current ? stateLanguage(stateRef.current) : null);
  const lang = React.useMemo(
    () => resolveLanguage(sourceDef, { urlParams, browserLanguages, embedded: stateRef.current?.embedded ?? null, chosen: chosenLanguage }, mode !== "live"),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sourceDef, urlParams, chosenLanguage, mode, stateRef.current?.embedded],
  );
  const def = React.useMemo(() => localizeDefinition(sourceDef, lang), [sourceDef, lang]);
  const ui = React.useMemo(() => uiStringsFor(sourceDef, lang), [sourceDef, lang]);
  /* S5b: the idle prompt is opened from the collector's callback, outside React's render — it reads the current words here */
  const uiRef = React.useRef(ui);
  uiRef.current = ui;
  const langCfg = surveyLanguages(sourceDef).find((l) => l.code === lang);
  const locale = languageLocale(lang, langCfg);
  const dir = languageDirection(lang, langCfg);
  const languageChoices = offeredLanguages(sourceDef, mode !== "live");
  const showLanguageSelector = languageChoices.length > 1 && effectiveLocalization(sourceDef).routing.allowSwitch;
  React.useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
  }, [locale, dir]);
  /** the respondent changes language: same position, same answers, same seed — only the words */
  const chooseLanguage = (code: string) => {
    setLanguage(code);
    if (stateRef.current) recordLanguage(stateRef.current, code);
    force();
  };
  const [steps, setSteps] = React.useState<RuntimeStep[]>([]);
  const [errors, setErrors] = React.useState<ReturnType<typeof validatePage>>([]);
  /*
   * D19 — A REFUSED Next/Submit moves focus to the first invalid question's first control (or the banner for a
   * page-level message), after the errors have rendered. `refuse` is the one way a handler shows blocking or
   * first-time warning errors; a plain setErrors([]) still clears them without moving anything.
   */
  const [errorFocusTick, setErrorFocusTick] = React.useState(0);
  const errorFocusIdsRef = React.useRef<string[]>([]);
  const gateLandRef = React.useRef<{ pageId: string; errors: { questionId: string; message: string }[] } | null>(null);
  const refuse = (errs: ReturnType<typeof validatePage>, pageQuestionIds: string[]) => {
    errorFocusIdsRef.current = pageQuestionIds;
    setErrors(errs);
    setErrorFocusTick((t) => t + 1);
  };
  React.useEffect(() => {
    if (!errorFocusTick || typeof document === "undefined") return;
    const raf = requestAnimationFrame(() => {
      // page order as DRAWN (after a gate jump the handler could not know the landed page's questions yet)
      const drawn = Array.from(document.querySelectorAll<HTMLElement>("#rs-questions [data-qid]")).map((el) => el.dataset.qid ?? "");
      const ids = drawn.length ? [...new Set(drawn)] : errorFocusIdsRef.current;
      focusErrorTarget(document, firstInvalidTarget(errors, ids), prefersReducedMotion(window));
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [errorFocusTick]);
  /* SECTION NAVIGATION (2026-10-30): the navigator's last refusal, the Submit gate on screen, and "submit anyway" once agreed */
  const [navNote, setNavNote] = React.useState<string | null>(null);
  /* S5a (AQ-12): the review page a "Change" left from — the landed page offers "Return to review" */
  const [reviewReturn, setReviewReturn] = React.useState<string | null>(null);
  const [gate, setGate] = React.useState<SubmitGate | null>(null);
  const gateConfirmedRef = React.useRef(false);
  /** the latest Next handler — "Submit anyway" presses it once the previous Next's latch has opened */
  const nextRef = React.useRef<(() => Promise<void>) | null>(null);
  /** S1a: the UxLayer's way to run the sandboxed scripts' validate / submit handlers on Next */
  const lifecycleRef = React.useRef<AskFrames | null>(null);
  /** S1b: the page's sandboxed logic frame — made on demand when the page has logic scripts to run, retired when it is left */
  const logicHostRef = React.useRef<{ key: string; host: LogicFrameHost } | null>(null);
  const logicStaticsRef = React.useRef<{ def: SurveyDefinition; s: LogicStatics } | null>(null);
  /** S1b: on_change runs debounced per question (lib/logicScripts onChangeScheduler); Next flushes it first */
  const onChangeRunRef = React.useRef<(questionId: string) => Promise<unknown>>(async () => undefined);
  const onChangeRef = React.useRef<ReturnType<typeof onChangeScheduler> | null>(null);
  onChangeRef.current ??= onChangeScheduler((qid) => onChangeRunRef.current(qid));
  /** S1b: how the current render applies a logic script's write (scope, shown questions, loop) and its page key */
  const logicWriteRef = React.useRef<(w: ScriptWrite, script: PreparedLogicScript) => ScriptWriteResult>(() => ({ ok: false, reason: "the survey is not on a page" }));
  const logicKeyRef = React.useRef("none");
  /** S1b: survey on_load scripts are running in the frame — the first page waits for their writes (bounded) */
  const [scriptsLoading, setScriptsLoading] = React.useState(false);
  /** S1b: custom components' code runs as runtime-only sandboxed behaviours (engine withComponentBehaviors) */
  const uxDef = React.useMemo(() => withComponentBehaviors(def), [def]);
  React.useEffect(() => () => { logicHostRef.current?.host.dispose(); logicHostRef.current = null; onChangeRef.current?.cancel(); }, []);
  /** the logic frame for this page (one per page, not per script); a new page retires the previous page's frame */
  const logicFrame = (key: string): LogicFrameHost | null => {
    if (typeof document === "undefined") return null;
    const cur = logicHostRef.current;
    if (cur && cur.key === key) return cur.host;
    if (!logicStaticsRef.current || logicStaticsRef.current.def !== def) logicStaticsRef.current = { def, s: logicStatics(def) };
    cur?.host.retire();
    const host = new LogicFrameHost(document.body, logicStaticsRef.current.s);
    logicHostRef.current = { key, host };
    return host;
  };
  /**
   * S1c (D11 / SE-30): this session's script-health collector (lib/scriptHealth.ts) — every script failure, counted
   * per script / kind / page, travels with the saves. Messages are redacted against the response's own values.
   */
  const scriptHealth = () => sessionScriptHealth(session?.sessionId ?? "preview", () => createScriptHealthCollector({
    browser: browserClass(detectDevice()),
    redact: () => redactionSet(stateRef.current?.answers, stateRef.current?.embedded),
    initial: readStoredScriptHealth(session?.sessionId),
    onChange: (list) => writeStoredScriptHealth(session?.sessionId, list),
  }));
  const noteIssue = (i: ScriptIssue) => { try { scriptHealth().note(i); } catch { /* never break the page */ } };
  /** a validate / submit round's lines, and the UX frames that did not answer in time */
  const noteLife = (life: { logs: string[]; stalled?: { id: string; name: string }[] }, ev: string) => {
    if (life.logs.length) { setLogs((l) => [...l, ...life.logs]); for (const line of life.logs) console.warn(`[rescript:script] ${line}`); }
    for (const x of life.stalled ?? []) noteIssue({ script: x.id, name: x.name, kind: "lifecycle_timeout", message: `${ev}: no answer within ${LIFECYCLE_TIMEOUT_MS} ms — treated as no error` });
  };
  /** a logic run's lines: the inspector, and the console for what an author must see in a live interview (refusals, timeouts) */
  const noteLogic = (o: Pick<LogicEventOutcome, "logs"> & { issues?: ScriptIssue[] }) => {
    for (const i of o.issues ?? []) noteIssue(i);
    if (!o.logs.length) return;
    setLogs((l) => [...l, ...o.logs]);
    for (const line of o.logs) if (/^\[[^\]]*\] (refused: |.*\) refused: |.*: no answer within |not run: )/.test(line)) console.warn(`[rescript:script] ${line}`);
  };
  /** the latest jumpTo (a jump clicked while Next is still settling is replayed, not dropped) */
  const jumpRef = React.useRef<((target: string, as: "page" | "section" | "auto", source: "nav" | "script" | "gate" | "review", attempt?: number) => { ok: boolean; reason?: string }) | null>(null);
  const [ended, setEnded] = React.useState<{ status: string; message?: string; redirectUrl?: string } | null>(null);
  /*
   * 2026-12-10: has this browser finished this survey before? A marker in its storage, written when a live interview
   * ends and read once at the start — the survey's own "ballot box" signal (the `duplicate` behaviour value). A
   * browser that clears its storage, or another device, is not recognised: the quality engine's duplicate rules
   * (device, network, answers) look at that after the interview. Never in preview or test.
   */
  const finishedKey = `rs_finished_${def.meta.id}`;
  const finishedBeforeRef = React.useRef<boolean>(false);
  const finishedReadRef = React.useRef(false);
  if (!finishedReadRef.current && typeof window !== "undefined") {
    finishedReadRef.current = true;
    try { finishedBeforeRef.current = mode === "live" && window.localStorage.getItem(finishedKey) != null; } catch { /* storage blocked: not known */ }
  }
  React.useEffect(() => {
    if (!ended || mode !== "live") return;
    try { window.localStorage.setItem(finishedKey, new Date().toISOString()); } catch { /* storage blocked */ }
  }, [ended, mode, finishedKey]);
  const [logs, setLogs] = React.useState<string[]>([]);
  /** the warning set the respondent has already been shown on this page */
  const ackWarnRef = React.useRef<string | null>(null);
  /*
   * Y11 — ONE ADVANCE AT A TIME.
   *
   * `handleNext` is async and does real work before it returns: List Fill
   * allocation, AI-derived variables, probe wording, then the save. Nothing
   * stopped a second click landing in the middle of that, and on the last
   * page the second click ran the whole completion path again — a quota cell
   * incremented twice and two billable responses for one interview.
   *
   * A ref rather than state because it must be true for the NEXT event in
   * the same tick; `setState` would not have applied yet and the second
   * click would sail through. The state below is only so the button can
   * show it.
   */
  const advancingRef = React.useRef(false);
  const [advancing, setAdvancing] = React.useState(false);
  /*
   * A question that must be watched before the respondent moves on holds the
   * page (renderer `mediaGate`): "the Next button should remain disabled until
   * the video has been completely watched" (October 2026 review).
   */
  const mediaGate = useMediaGateState();
  const [counts] = React.useState<QuotaCounts>(initialCounts ?? {});
  /**
   * SECTION NAVIGATION (0077): the trail every save carries — the Back trail, the pages seen and the page the
   * respondent is on — for surveys with a navigator. A function declaration (hoisted) because the boot effect's
   * completion save calls it too.
   */
  function navForSave(): NavTrail | null {
    const st = stateRef.current;
    if (!st || sectionNavMode(def) === "off") return null;
    const here = compileFlow(def, st, counts)[st.stepIndex];
    return navTrailOf(st, here?.kind === "page" ? here.pageId : null);
  }
  /**
   * STALE PREVIEW (A66). The configuration fingerprints of the definition
   * this preview last ran: when the Studio pushes a changed definition, the
   * stored answers of exactly the changed questions — and of the punched
   * questions that read them — are dropped and recomputed; nothing else is.
   * Preview only; a live or test interview runs one frozen version.
   */
  const fingerprintsRef = React.useRef<Record<string, string> | null>(null);
  /** Re-run every punch rule that can write now: the survey's derived questions, then the current page's prefill. */
  const refreshPunches = (step: RuntimeStep | undefined) => {
    const st = stateRef.current;
    if (!st) return;
    punchDerivedQuestions(def, st, counts);
    if (step?.kind === "page") {
      const ctx = { def, state: st, loop: step.loop ?? null, quotaCounts: counts };
      prefillQuestions(visibleQuestions(def, step, st, counts), ctx, (q) => answerKey(q.id, step.loop ?? null));
    }
  };
  const [device, setDevice] = React.useState<"desktop" | "tablet" | "mobile">("desktop");
  const [epoch, setEpoch] = React.useState(0);
  /**
   * Debug is OPTIONAL and off by default.
   *
   * The inspector used to be pinned open in preview and test, permanently
   * taking a 380px column — which is why testing a survey felt like looking at
   * it through a letterbox rather than seeing what a respondent sees. It is a
   * tool you reach for, so it is now behind a toggle and the survey gets the
   * full page until you ask for it.
   */
  const [startNote, setStartNote] = React.useState<string | null>(null);
  /**
   * THE FOLLOW-UP PROBE BEING SHOWN, if any — an overlay between this page and
   * the next. The flow's step index does not move while it is up; Back
   * returns to the page it belongs to. See engine probe.ts.
   */
  const [probe, setProbe] = React.useState<{ q: Question; n: number; pq: Question; cfg: ProbeConfig } | null>(null);
  /** how many answers have been acknowledged — picks the next neutral acknowledgement */
  const ackRef = React.useRef<{ n: number; text: string | null }>({ n: 0, text: null });
  /** conversational presentation: which of the page's visible questions is on screen */
  const [convo, setConvo] = React.useState<{ pageId: string; index: number }>({ pageId: "", index: 0 });
  /** probes the provider had no wording for on this page visit — skipped, not retried on every Next */
  const skippedProbesRef = React.useRef<Set<string>>(new Set());
  /** the quality engine's event collector — derived behavioural metadata only */
  const telemetryRef = React.useRef<TelemetryCollector | null>(null);
  /** the survey shell — the UX layer's root (scoped styles, animations, behaviours) */
  const shellRef = React.useRef<HTMLDivElement | null>(null);
  /*
   * S4b (GA-05, LO-07) — THE PAGE CLOCK: one per page (lib/timerClock.ts), wall time. `onClockRef` is set during a
   * render that has timers or a time behaviour condition; the interval then calls it (timeouts, announcements) and
   * re-renders so live conditions (time_on_page > 5) and the countdown follow the clock. No timers → no re-render.
   */
  const clockRef = React.useRef(new PageClock());
  const onClockRef = React.useRef<(() => void) | null>(null);
  const [, setClockTick] = React.useState(0);
  const [timerNote, setTimerNote] = React.useState("");
  const detectedDeviceRef = React.useRef<string | undefined | null>(null);
  React.useEffect(() => {
    const id = setInterval(() => { const f = onClockRef.current; if (f) { f(); setClockTick((n) => (n + 1) % 1_000_000); } }, 500);
    return () => clearInterval(id);
  }, []);
  const notePage = (allSteps: RuntimeStep[], index: number, via: "start" | "next" | "back" | "reload" | "jump") => {
    const st = allSteps[index];
    if (st?.kind === "page") telemetryRef.current?.enterPage(st.pageId, index, st.questionIds, via);
    if (st?.kind === "page") scriptHealth().setPage(st.pageId);
  };
  const canDebug = mode === "test" || mode === "preview";
  const [debug, setDebug] = React.useState(false);
  const showInspector = canDebug && debug;

  /**
   * THE TESTING TOOLBAR IS A STICKY STACK, AND EVERYTHING BELOW IT NEEDS TO
   * KNOW HOW TALL IT IS.
   *
   * The toolbar sticks under whatever banner the host page puts above it
   * (`--rs-stack-top`, set by the preview page). Its own height then has to
   * reach the inspector — which is sticky too — and the device frames, or the
   * first 45px of each would sit underneath it. Measuring beats hard-coding:
   * the row wraps on a narrow window and the build/position chips come and go.
   */
  /**
   * LIVE SYNC: notice that Studio has moved on, without restarting anything.
   *
   * The runtime has always served the latest work — `decideTestBuild` reads
   * `surveys.draft_definition` fresh from Postgres on every request, and that
   * read is deliberately excluded from the version cache because it changes on
   * every autosave. A reload has therefore always shown the newest draft. The
   * missing piece was never the data path: it was that an OPEN tab had no way
   * to know a reload was worth doing, so a programmer who changed a question
   * saw nothing change and concluded the runtime needed restarting.
   *
   * So the tab asks. One indexed read of the survey's revision counter, every
   * few seconds, in test mode only, and only for a session running the draft —
   * a `?v=` session is pinned to an immutable version on purpose and must not
   * be told it is out of date, because it cannot be.
   *
   * The tab PULLS. Studio pushes nothing and knows nothing about who is
   * testing, which is what keeps the authoring plane and the execution plane
   * separate; it also means this works across any number of runtime instances
   * with no socket, queue or shared process.
   *
   * Noticing is all it does. Applying is a reload, because the reload path is
   * the one that already exists, is already correct, and puts the tester back
   * where they were via the resume pointer. Swapping a definition underneath a
   * live session is a different and much sharper problem — step indices are
   * positions in a compiled array, randomisation is re-derived from the seed
   * on every compile, and loop answers are keyed by item code — so it is not
   * done silently here.
   */
  const [updateAvailable, setUpdateAvailable] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (mode !== "test") return;
    // a pinned version cannot change; saying otherwise would be a lie
    if (!build || build.source === "requested") return;
    const surveyId = sessionBoot?.surveyDbId;
    if (!surveyId || build.revision == null) return;

    let stopped = false;
    const POLL_MS = 4000;
    const tick = async () => {
      try {
        const r = await fetch(`/api/session/build-stamp?survey=${encodeURIComponent(surveyId)}`, { cache: "no-store" });
        if (!r.ok) return;
        const d = await r.json();
        if (stopped) return;
        if (typeof d.revision === "number" && build.revision != null && d.revision > build.revision) {
          setUpdateAvailable(d.revision);
        }
      } catch { /* a poll that fails is a poll; the tester is not interrupted */ }
    };
    const id = setInterval(() => { void tick(); }, POLL_MS);
    /*
     * Ask immediately when the tab comes back to the front. A programmer
     * switches to Studio, edits, and switches back — the answer should be
     * waiting for them rather than up to four seconds away.
     */
    const onVisible = () => { if (document.visibilityState === "visible") void tick(); };
    document.addEventListener("visibilitychange", onVisible);
    void tick();
    return () => { stopped = true; clearInterval(id); document.removeEventListener("visibilitychange", onVisible); };
  }, [mode, build, sessionBoot?.surveyDbId]);

  const toolbarRef = React.useRef<HTMLDivElement | null>(null);
  /*
   * THE PAGE WEARS THE THEME. The body reads --rs-bg / --rs-font /
   * --rs-base-size from the root, and the survey set them only on its
   * shell — so a survey's background colour, font and size never reached
   * the page around the cards. They (and a background image) are put on
   * <html> for as long as this survey is on screen.
   */
  const pageVarsJson = JSON.stringify(pageThemeVars(def.branding));
  React.useEffect(() => {
    const root = document.documentElement;
    const vars = JSON.parse(pageVarsJson) as Record<string, string>;
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
    return () => { for (const k of Object.keys(vars)) root.style.removeProperty(k); };
  }, [pageVarsJson]);
  React.useEffect(() => {
    const el = toolbarRef.current;
    const root = document.documentElement;
    if (!el) { root.style.removeProperty("--rs-toolbar-h"); return; }
    const measure = () => root.style.setProperty("--rs-toolbar-h", `${Math.round(el.getBoundingClientRect().height)}px`);
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener("resize", measure);
    return () => { ro?.disconnect(); window.removeEventListener("resize", measure); root.style.removeProperty("--rs-toolbar-h"); };
    // no dependency list on purpose: the toolbar is not in the tree during the
    // boot render, so a fixed list would leave the height unmeasured for good
  });

  /** Restart the test session (req: test links must be repeatable).
   *  Test mode reloads the URL so the server issues a fresh session id;
   *  preview mode just re-seeds locally. */
  const restart = () => {
    if (mode === "test") {
      // a restart is a NEW attempt: forget the row so the reload mints another
      if (sessionBoot) clearResume(sessionBoot.mode, sessionBoot.surveyDbId);
      window.location.reload();
      return;
    }
    /* "Restart" means start again, so the saved preview position must go with
       it — otherwise the resume would put the tester straight back where they
       asked to leave (see cachePreviewState) */
    clearPreviewState(previewStateId);
    /* the abandoned run's balance claims are given back; the new run claims afresh */
    endPreviewBalance(sourceDef.meta.id, previewBalanceSession.current, "release");
    previewBalanceSession.current = `preview-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    setEnded(null);
    assessmentResults.reset();
    setErrors([]);
    setProbe(null);
    skippedProbesRef.current = new Set();
    setLogs([]);
    setEpoch((e) => e + 1);
  };

  // init once per session epoch — and not before the row is known
  React.useEffect(() => {
    if (sessionBoot && !session) return;
    /**
     * EVERY THROW IN HERE USED TO BECOME AN INDEFINITE "Loading survey…".
     *
     * This effect is the whole of survey start: state creation, embedded
     * data, on_load scripts, the survey's own JavaScript, `start()` (which
     * compiles the flow and walks it, and whose `moveForward` guard THROWS on
     * a flow that does not terminate), resume, language and the first page
     * note. It ran unguarded, and `stateRef.current` is only assigned part
     * way through it — so a throw anywhere left `state` null, and the render
     * below short-circuited to the boot card for the rest of the session.
     *
     * A React error boundary cannot help here: a throw inside an effect is
     * not a render error. So the effect catches its own, and the failure
     * becomes the same FatalCard the boundary shows — a real error state with
     * the diagnostic in test and preview, a neutral sentence live.
     */
    try {
      initSurvey();
    } catch (e) {
      console.error("[rescript:runtime] survey failed to start", e);
      stateRef.current = null;
      setFatal(fatalOf(e, "boot"));
    }
    return;

    function initSurvey() {
    const state = createResponseState(def, {
      sessionId: session?.sessionId,
      // a preview has no session: a reload keeps the seed it stored with its answers (see checkpoint)
      seed: session?.seed ?? (mode === "preview" ? readPreviewState(previewStateId)?.seed : undefined),
      embedded: Object.fromEntries(
        def.embeddedData
          .map((e) => embeddedFieldName(e))
          .filter((name) => name && urlParams && name in urlParams)
          .map((name) => [name, urlParams![name]]),
      ),
    });
    /*
     * Also capture flow-declared url embedded fields — from ANYWHERE in the
     * flow. This used to walk `def.flow` one level deep, so an embedded-data
     * node inside a block, a branch or a loop never captured its parameter:
     * the field existed, the URL carried the value, and the survey behaved as
     * if the respondent had arrived without it. `allEmbeddedFields` is the
     * engine's own recursive walker, which the piping picker and the variable
     * dictionary already use — so all three now agree on what is declared.
     */
    /*
     * §24 — the invitation list's own fields, applied BEFORE the URL's.
     *
     * A respondent invited by a personal link may arrive with data the client
     * supplied about them: their region, their store, their plan, their
     * language. Only DECLARED fields are taken: an upload can contain any
     * column at all, and letting an arbitrary spreadsheet heading create a
     * variable would mean a typo in a client's file silently inventing one.
     *
     * The URL still wins over this, which is the existing precedence
     * (definition default, then URL) left alone — and it is the right way
     * round for the one case that matters: a link built for a specific
     * respondent that also carries an explicit parameter is a link somebody
     * constructed on purpose.
     */
    if (respondentEmbeddedRef.current) {
      const declared = new Set(allEmbeddedFields(def).map((f) => embeddedFieldName(f)));
      for (const e of def.embeddedData) { const n = embeddedFieldName(e); if (n) declared.add(n); }
      for (const [k, v] of Object.entries(respondentEmbeddedRef.current)) {
        if (declared.has(k) && v != null && v !== "") state.embedded[k] = v as never;
      }
    }
    for (const f of allEmbeddedFields(def)) {
      const name = embeddedFieldName(f);
      if (f.source === "url" && urlParams?.[name] != null) state.embedded[name] = urlParams[name];
    }
    /*
     * What system piping sources read (`{{device.type}}`, `{{distribution.channel}}`,
     * `{{response.language}}` — document 15/10/2026, item C): what THIS
     * browser reports, recorded before the first flow element runs so an
     * Embedded Data value can store it. Nothing is guessed; an unknown part is "".
     */
    state.meta = {
      ...(state.meta ?? {}),
      ...runtimePipeMeta({
        channel: mode,
        language: lang,
        device: typeof navigator !== "undefined" && typeof window !== "undefined" ? {
          userAgent: navigator.userAgent, language: navigator.language, maxTouchPoints: navigator.maxTouchPoints,
          screenWidth: window.screen?.width, screenHeight: window.screen?.height,
          viewportWidth: window.innerWidth, viewportHeight: window.innerHeight,
        } : null,
      }),
    };
    stateRef.current = state;
    // test and preview only: the live state, for the inspector's consumers and
    // the browser suites — the same object, so it is never stale
    if (mode !== "live" && typeof window !== "undefined") (window as any).__rescriptState = state;
    if (seedAnswers) {
      for (const [id, v] of Object.entries(seedAnswers)) {
        if (v === undefined || v === null || v === "") continue;
        state.answers[id] = v as never;
      }
    }
    // event collector: honours the survey's telemetry switches; a preview
    // collects too (so testers can see it in the inspector) but never posts
    telemetryRef.current?.dispose();
    telemetryRef.current = createTelemetryCollector(def.quality?.telemetry, session?.sessionId);
    if (mode !== "live" && typeof window !== "undefined") { (window as any).__rescriptTelemetry = telemetryRef.current.data; (window as any).__rescriptScriptHealth = scriptHealth(); }
    /*
     * S5b (TE-06): the optional "Are you still there?" — the survey's native popup (centred, a button to close),
     * opened when an idle period begins and closed by any input. Never in a hidden tab. Off by default.
     */
    {
      const tel = telemetryRef.current;
      let closeIdle: (() => void) | null = null;
      if (tel.onIdle(null)) {
        tel.onIdle((phase) => {
          if (phase === "active") { closeIdle?.(); closeIdle = null; return; }
          const root = shellRef.current;
          if (!root || closeIdle || (typeof document !== "undefined" && document.visibilityState === "hidden")) return;
          tel.idlePrompted();
          const text = def.quality?.telemetry?.idlePromptText?.trim() || uiText(uiRef.current, "idle_prompt");
          closeIdle = openUxPopup({ root, owner: "rs-idle-prompt", effect: { text, placement: "center", dismiss: "button" }, labels: { close: uiText(uiRef.current, "idle_prompt_ok") } });
        });
      }
    }
    /*
     * The resume machinery, for the test suites — the same seam
     * `__rescriptState` and `__rescriptTelemetry` already use, and for the
     * same reason: these are decisions about a respondent's own browser
     * storage, and a test that re-implements them is testing itself. Never
     * exposed in a live interview.
     */
    if (mode !== "live" && typeof window !== "undefined") {
      (window as any).__rescriptResume = {
        readResume, writeResume, clearResume, resumeLink,
        cachePending, readPending, clearPending, RESUME_MAX_AGE_DAYS,
      };
    }
    /*
     * The survey's on_load scripts. S1b: they run in the sandboxed logic frame once the first position is known
     * (below, `bootOnLoad`) and the first page waits for their writes, bounded; the legacy flag runs them here.
     */
    let bootOnLoad = false;
    if (LEGACY_SCRIPTS) { const r = runScripts(def, state, "on_load"); setLogs(r.logs); }
    else { setLogs([]); bootOnLoad = def.scripts.some((x) => x.enabled && x.event === "on_load" && x.scope === "survey"); }
    /*
     * A PREVIEW RESUMES TOO — "when the page is refreshed, the survey should
     * resume from the user's last position instead of restarting from the
     * beginning". A live or test interview already does (the response row and
     * the durable pointer above); preview writes nothing to the database, so
     * its position lives in `sessionStorage` for the length of the tab. Read
     * here, into the same `savedRef` the live path fills, so exactly one piece
     * of code restores a position and `resumeAt` settles it.
     */
    /** A66: what a changed configuration invalidated on this resume (preview only), for the log and the re-punch below. */
    let stale: ReturnType<typeof invalidateStalePreviewAnswers> | null = null;
    if (mode === "preview" && !savedRef.current) {
      const prev = readPreviewState(previewStateId);
      if (prev) {
        /*
         * STALE PREVIEW (A66). The snapshot was written against the
         * definition of the previous run. The programmer has since changed
         * an option, a punch condition, the Hidden setting — and reopened the
         * preview expecting the new configuration. Each question's stored
         * answer stands only while its configuration fingerprint stands; a
         * changed question, and every punched question that reads it, loses
         * its stored value here, and the punch rules write the fresh one on
         * the walk below. Unrelated answers are kept, and ordinary navigation
         * changes no fingerprint, so a plain reload keeps everything.
         */
        stale = invalidateStalePreviewAnswers(def, prev.answers as Record<string, unknown>, prev.fingerprints);
        savedRef.current = prev;
        setResumed(true);
      }
    }
    if (mode === "preview") fingerprintsRef.current = configFingerprints(def);
    /*
     * A block preview's flow IS the block (see `blockScope`), so it starts at
     * its own beginning — running the embedded data carried in front of the
     * block — rather than jumping to the block's first page, which would skip
     * them. Seeded test values stand for submitted pages, so the values those
     * submits would have derived are computed first, as `start({ startAt })` does.
     */
    if (blockPreview && seedAnswers) runCalculations(def, state, "on_page_submit");
    let nav = start(def, state, counts, { ...view, ...(startAt && !blockPreview ? { startAt } : {}) });
    /*
     * Resume: the row's answers come back, the flow is recompiled with them
     * (branches depend on answers) and the position is restored, clamped in
     * case the survey got shorter since. Only in_progress rows resume — a
     * finished one starts a new attempt.
     */
    const saved = savedRef.current;
    if (saved) {
      Object.assign(state.answers, saved.answers ?? {});
      Object.assign(state.calculated, saved.calculated ?? {});
      Object.assign(state.embedded, saved.embedded ?? {});
      state.flags = [...(saved.flags as never[] ?? [])];
      /*
       * `resumeAt` rather than a clamp on the saved number.
       *
       * This line used to be:
       *
       *     state.stepIndex = Math.max(0, Math.min(saved.stepIndex ?? 0, len - 1));
       *
       * which restores an INDEX without asking whether it names anything the
       * Runner can draw. A flow that begins with an `embedded_data` node — the
       * ordinary way to capture URL parameters, and the first node of the demo
       * survey — has a step 0 that is not a page, and a row saved before the
       * first page was submitted has `step_index = 0`. So every visit resumed
       * onto a step with nothing to render, `pageStep` was null, and the
       * survey sat on "Loading…" for ever: the Next and Back handlers both
       * begin `if (!pageStep) return;`, so nothing could move it.
       *
       * `resumeAt` recompiles against the restored answers and settles through
       * the same `moveForward` walker `start()` uses — staying put when the
       * saved step is a renderable page, and otherwise walking forward,
       * EXECUTING the embedded-data and quota steps on the way rather than
       * jumping over them.
       */
      nav = resumeAt(def, state, counts, saved.stepIndex, view);
      savedRef.current = null;
      /*
       * Section navigation: the Back trail and the sections seen. The response row's copy (0077, `saved.nav`) wins
       * when this browser has none — another device — or when it was saved at or after this browser's copy; a
       * browser copy written later (a save that never arrived) wins. Ids the definition no longer has are dropped
       * (engine `chooseNavTrail`).
       */
      if (sectionNavMode(def) !== "off") {
        const browserTrail = readNavTrail(session?.sessionId ?? previewStateId, mode === "preview");
        const serverNav = (saved as { nav?: unknown; savedAt?: string | null }).nav;
        const pick = chooseNavTrail(def,
          serverNav ? { nav: serverNav, savedAt: (saved as { savedAt?: string | null }).savedAt ?? null } : null,
          browserTrail ? { visited: browserTrail.visited, seen: browserTrail.seen, at: browserTrail.at } : null);
        restoreNavTrail(state, pick.trail);
        if (mode !== "live" && pick.source) setLogs((l) => [...l, `[navigation] trail restored from the ${pick.source === "server" ? "response row" : "browser"}${pick.dropped ? ` (${pick.dropped} unknown page id${pick.dropped === 1 ? "" : "s"} dropped)` : ""}`]);
      }
      if (stale?.invalidated.length) {
        /*
         * The resumed page is drawn as it stands, so the punches that read a
         * dropped answer must be recomputed NOW rather than on the next
         * navigation: every derived question survey-wide, then the page's
         * own prefill (a `once` rule fills an answer that is no longer there).
         */
        refreshPunches(nav.steps[state.stepIndex]);
        setLogs((l) => [...l, `[preview] configuration changed for ${stale!.changed.join(", ")} — dropped the stored answers of ${stale!.invalidated.join(", ")} and recomputed their auto-punch rules; everything else kept`]);
      }
    }
    /*
     * SURVEY_LANGUAGE: decided once the embedded data is in (a panel's
     * `language` field, an invitation's country) — a resumed session keeps the
     * language it was answered in, an explicit choice wins over detection.
     */
    if (sourceDef.localization?.languages?.length) {
      recordLanguage(state, resolveLanguage(sourceDef, { urlParams, browserLanguages, embedded: state.embedded, chosen: language ?? stateLanguage(state) }, mode !== "live"));
    }
    notePage(nav.steps, state.stepIndex, saved || telemetryRef.current.data.navigation.reloads > 0 ? "reload" : "start");
    /*
     * A block preview shows the block whatever its own display logic says
     * (the gate was lifted off the scoped flow), and says so when the survey
     * would have hidden it with these test values — the tester asked to see
     * this block, and a preview that showed something else was the A44 bug.
     */
    const gateHolds = !blockPreview || !blockScope.gate
      || evaluateCondition(blockScope.gate, { def, state, loop: null, quotaCounts: counts });
    setStartNote(
      blockPreview && nav.done
        ? "This block is hidden by a survey-level display rule with the current test values, so there is nothing to show. Preview it again with test values that satisfy the rule."
        : nav.startAt && !nav.startAt.found
        ? "This block is not reachable with the current test values — its display logic (or an enclosing branch) hides it — so the preview starts at the first page instead."
        : !gateHolds
          ? "With the current test values this block's display logic would hide it in the real survey. It is shown here anyway so you can test its questions."
        : recovered
          ? "We have put your answers back — the last page you filled in had not reached us, and it was still on this device."
          : resumed
            ? "Welcome back. Your answers were saved, and you are where you left off."
            : null,
    );
    setSteps(nav.steps);
    if (nav.done) {
      // ended before the first page (quota full, screened by embedded data):
      // still a finished response — record it like any other completion
      setEnded({ status: nav.endStatus ?? "complete", redirectUrl: nav.redirectUrl });
      if (session && mode !== "preview") {
        setFinalSave({ kind: "saving" });
        void persistFinal(mode, session, state, telemetryRef.current?.data ?? null, build, navForSave(), ++saveSeqRef.current).then((out) => {
          setFinalSave(out.ok ? { kind: "saved" } : { kind: "failed", error: out.error });
          force();
        });
      }
    }
    if (bootOnLoad && !nav.done) {
      setScriptsLoading(true);
      void (async () => {
        const o = await runLogicEvent(def, state, "on_load", {
          runner: logicFrame(`boot|${epoch}`),
          // nothing is on screen yet: a survey script may write any question its scope allows
          apply: (w, sc) => applyScriptWrite(def, state, w, { scriptId: sc.id, scope: logicScriptScope(sc), shown: [], loop: null, quotaCounts: counts }),
          timeoutMs: LOGIC_RUN_TIMEOUT_MS,
        });
        noteLogic(o);
        // the frame was closed under this run (React's dev double mount disposes it): the remount's own run owns the boot card
        if (o.closed) return;
        if (o.written && stateRef.current === state) {
          try { setSteps(resumeAt(def, state, counts, state.stepIndex, view).steps); }
          catch (e) { console.error("[rescript:runtime] could not settle after the on_load scripts", e); }
        }
        setScriptsLoading(false);
        force();
      })();
    }
    force();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epoch, session]);

  /**
   * Live preview: the Studio pushes the definition on every edit, so the
   * compiled flow has to be rebuilt — otherwise a newly added page or a
   * changed branch never appears. The respondent's position and answers are
   * kept, and the index is clamped in case the survey got shorter.
   */
  React.useEffect(() => {
    if (mode !== "preview" || !stateRef.current) return;
    /*
     * The Studio pushes a definition on EVERY keystroke, so this effect sees
     * half-finished configurations constantly — a branch whose target has not
     * been chosen yet, a loop with no source. One of those throwing used to
     * blank the preview with no way back short of a reload. Now it says what
     * is wrong and keeps saying it until the edit that fixes it arrives.
     */
    try {
      /*
       * A66, the live-edit half: the same invalidation the resume runs, for
       * a definition pushed while the preview is open. A changed option, a
       * changed punch, a Hidden switch drops the stored answers that depended
       * on it and recomputes the punches on the page in front of the
       * programmer; a keystroke in a question's text changes no fingerprint
       * and drops nothing.
       */
      const stale = invalidateStalePreviewAnswers(def, stateRef.current.answers as Record<string, unknown>, fingerprintsRef.current);
      fingerprintsRef.current = configFingerprints(def);
      const next = compileFlow(def, stateRef.current, counts);
      setSteps(next);
      if (stateRef.current.stepIndex >= next.length) {
        stateRef.current.stepIndex = Math.max(0, next.length - 1);
      }
      if (stale.invalidated.length) {
        refreshPunches(next[stateRef.current.stepIndex]);
        setLogs((l) => [...l, `[preview] configuration changed for ${stale.changed.join(", ")} — dropped the stored answers of ${stale.invalidated.join(", ")} and recomputed their auto-punch rules; everything else kept`]);
      }
      // a follow-up on screen belongs to the definition that produced it
      setProbe((p) => (p && def.questions.find((q) => q.id === p.q.id) ? p : null));
      setFatal(null);
    } catch (e) {
      console.error("[rescript:runtime] preview could not compile the flow", e);
      setFatal(fatalOf(e, "definition"));
    }
    force();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def]);

  /*
   * THE PREVIEW'S "AS A RESPONDENT" SWITCH changes which pages exist: a page
   * holding only hidden questions is the programmer's, not the respondent's.
   * Switching while standing on one would leave an empty page, so the
   * position is settled again under the new view — forward to the next page
   * that has something to show, or, when nothing follows, back to the last
   * one. Answers are untouched. Preview only (test and live never switch).
   */
  const viewMounted = React.useRef(false);
  React.useEffect(() => {
    if (!viewMounted.current) { viewMounted.current = true; return; }
    const st = stateRef.current;
    if (mode !== "preview" || !st) return;
    try {
      const snapshot = { stepIndex: st.stepIndex, status: st.status };
      let nav = resumeAt(def, st, counts, st.stepIndex, view);
      if (nav.done) {
        // nothing to show from here on: stay in the interview, one page back
        st.status = snapshot.status;
        st.stepIndex = snapshot.stepIndex;
        nav = goBack(def, st, counts, view);
      }
      setSteps(nav.steps);
      setErrors([]);
    } catch (e) {
      console.error("[rescript:runtime] could not settle after switching the preview view", e);
    }
    force();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal]);

  /*
   * A PAGE's on_load runs when the page is shown — once per page id, which
   * for a loop body is once per iteration (`page@apple`, `page@google`), with
   * that iteration as the script's `loop`. Survey-wide on_load ran once when
   * the session opened, above; this is the other half, which never ran at all
   * before (nothing passed a scopeRef, so no page script ever matched).
   * Coming BACK to a page runs it again, deliberately: a default the script
   * sets is a default for the page as shown, and `get` tells it whether an
   * answer already exists.
   */
  /*
   * EXACT BALANCE (engine item #15). A page inside an exact randomizer, or
   * holding an exact design question, is never shown before its slot is
   * claimed: until then the Runner shows its loading card, claims (server in
   * live / test, the tab's store in a preview), writes the assignment into the
   * response and recompiles — the same index then holds the claimed arm's
   * first page. Nested slots come one round after the other. Surveys without
   * the setting have no `balance` on any step, so nothing here runs.
   */
  /* recomputed when the step or a stored assignment changes — not on every keystroke */
  const balanceStep = stateRef.current && !booting && !fatal ? steps[stateRef.current.stepIndex] : undefined;
  const assignmentSig = stateRef.current ? Object.entries(stateRef.current.calculated).filter(([k]) => k.startsWith("RANDOMIZER_") || k.endsWith("_VERSION") || k.endsWith("_ARM")).map(([k, v]) => `${k}=${String(v)}`).join("|") : "";
  const balanceDue = React.useMemo(() => {
    const s = stateRef.current;
    const st = balanceStep;
    if (!s || st?.kind !== "page" || !st.balance?.length) return [];
    try { return balanceSlotsDue(def, s, st, counts); } catch { return []; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [balanceStep, assignmentSig, def]);
  const balanceKey = balanceDue.map((b) => b.key).join("|");

  /*
   * SERVER DICTATION (#16). Where the browser cannot recognise speech (Firefox)
   * or its recogniser fails, the microphone records and sends the clip to
   * `/api/session/dictate` (the session's metered speech-to-text; a preview
   * only against the fake provider). Whether the runtime can transcribe at all
   * is asked once, and only for a survey that has a dictation field and allows
   * server dictation.
   */
  const [sttAvailable, setSttAvailable] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    if (!speechServerOn(sourceDef) || !sourceDef.questions.some((q) => questionOffersSpeechInput(q as never))) return;
    let off = false;
    fetch("/api/session/dictate", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (!off) setSttAvailable(!!(j as { available?: boolean } | null)?.available); })
      .catch(() => { if (!off) setSttAvailable(false); });
    return () => { off = true; };
  }, [sourceDef]);
  const speechService = React.useMemo<SpeechService>(() => ({
    available: sttAvailable,
    /* the language this respondent is answering in — only a multilingual survey has one to pass (else the survey's own settings decide) */
    language: sourceDef.localization?.languages?.length ? lang : null,
    async transcribe(audio, meta) {
      const sid = mode === "preview" || !session ? "preview" : session.sessionId;
      try {
        const r = await fetch("/api/session/dictate", {
          method: "POST", cache: "no-store", body: audio,
          headers: { "content-type": audio.type || "audio/webm", "x-session-id": sid, "x-question-id": meta.questionId, "x-language": meta.lang, "x-duration-ms": String(Math.round(meta.durationMs)) },
        });
        const j = await r.json().catch(() => ({})) as { text?: string; error?: string };
        if (r.ok && typeof j.text === "string") return { ok: true as const, text: j.text };
        return { ok: false as const, error: j.error ?? `Your answer could not be turned into text (${r.status}) — please type it.` };
      } catch {
        return { ok: false as const, error: "Your answer could not be sent — check your connection, or type it." };
      }
    },
  }), [sttAvailable, lang, mode, session, sourceDef]);
  React.useEffect(() => {
    const s = stateRef.current;
    if (!balanceKey || !s) return;
    let cancelled = false;
    void (async () => {
      await claimBalance(def, s, balanceDue, {
        mode, session, build: build ?? null, previewSession: previewBalanceSession.current,
        onTrace: (line) => { if (mode !== "live") setLogs((l) => [...l, line]); },
      });
      if (cancelled) return;
      try {
        const nav = resumeAt(def, s, counts, s.stepIndex, view);
        setSteps(nav.steps);
      } catch (e) {
        console.error("[rescript:runtime] could not settle after the balance claim", e);
        setFatal(fatalOf(e, "navigation"));
      }
      force();
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [balanceKey]);

  const shownPageId = (() => {
    const s = stateRef.current;
    const st = s && !booting && !fatal && !scriptsLoading ? steps[s.stepIndex] : undefined;
    return st?.kind === "page" && !balanceKey ? st.pageId : null;
  })();
  React.useEffect(() => {
    const s = stateRef.current;
    if (!shownPageId || !s) return;
    const st = steps[s.stepIndex];
    if (st?.kind !== "page") return;
    /* S4c (RK-04): the order this page is shown in — ORDER_<RANDOMIZER> and opted-in <VAR>_ORDER — stored with the response (the server's replay derives the same) */
    try { recordDisplayOrders(def, s, st); } catch (e) { console.warn("[rescript:runtime] display order not recorded", e); }
    /* S4c (RA-08): an exact experiment's claimed arm becomes its answer here, at page entry — not in a renderer effect */
    try { if (applyClaimedArms(def, s, st).length) force(); } catch (e) { console.warn("[rescript:runtime] experiment arm not applied", e); }
    if (LEGACY_SCRIPTS) {
      const r = runScripts(def, s, "on_load", { scopeRef: st.pageId.split("@")[0], loop: st.loop ?? null, only: "scoped" });
      if (!r.ran && !r.logs.length) return;
      if (r.logs.length) setLogs((l) => [...l, ...r.logs]);
      force();
      return;
    }
    /* S1b: in the page's logic frame; the writes go through the engine with the page's shown questions (logicWriteRef) */
    const scopeRef = st.pageId.split("@")[0]!;
    if (!def.scripts.some((x) => x.enabled && x.event === "on_load" && x.scope !== "survey" && x.ref === scopeRef)) return;
    void (async () => {
      const o = await runLogicEvent(def, s, "on_load", { scopeRef, loop: st.loop ?? null, only: "scoped", runner: logicFrame(logicKeyRef.current), apply: (w, sc) => logicWriteRef.current(w, sc), timeoutMs: LOGIC_RUN_TIMEOUT_MS });
      noteLogic(o);
      if (o.ran || o.logs.length) force();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownPageId]);

  const state = stateRef.current;
  if (challenge && !session) {
    return <BotChallenge siteKey={challenge.siteKey} message={challenge.message} onToken={(tok) => { challengeTokenRef.current = tok; setChallenge(null); setBootAttempt((n) => n + 1); }} />;
  }
  if (bootError) {
    return (
      <div className="rs-shell"><div className="rs-card rs-end" data-testid="rs-boot-error">
        <h2>{bootError}</h2>
        <button type="button" className="rs-btn" style={{ marginTop: 18 }} onClick={() => { setBootError(null); setBootAttempt((n) => n + 1); }}>Try again</button>
      </div></div>
    );
  }
  if (fatal) {
    return (
      <FatalCard
        fatal={fatal}
        diagnostic={mode !== "live"}
        onRetry={() => { setFatal(null); setEpoch((e) => e + 1); }}
      />
    );
  }
  if (booting || !state || scriptsLoading) {
    return <div className="rs-shell"><div className="rs-card rs-end" data-testid="rs-booting"><h2>Loading survey…</h2></div></div>;
  }
  if (balanceKey) {
    return <div className="rs-shell"><div className="rs-card rs-end" data-testid="rs-balancing" aria-busy="true"><h2>{uiText(ui, "loading")}</h2></div></div>;
  }

  const step = steps[state.stepIndex];
  const pageStep = step?.kind === "page" ? step : null;
  /*
   * TWO SETS, ONE PAGE. `questions` is the RESPONDENT'S page — what is
   * validated, pruned, punched-from and saved; a `settings.hidden` question is
   * never in it, so a required hidden question cannot block Next and a hidden
   * question's answer is never pruned. `pageQuestions` is what is DRAWN: the
   * same, plus the hidden questions when the programmer is looking (preview,
   * test), each in the hidden-question theme. On a live link the two are the
   * same list.
   */
  /*
   * S4b — THE BEHAVIOUR SNAPSHOT the conditions read (state.meta.behavior, never posted): seconds on this page and
   * since the start, from the page clock, and the device class (detected; the preview's device switch when changed).
   * Set before the page's questions are decided, so display logic on time_on_page / device applies on this render.
   */
  const clockKey = pageStep ? `${state.stepIndex}|${pageStep.pageId}` : "";
  const clockNow = Date.now();
  /*
   * A RELOAD OR A RESUME DOES NOT RESTART A TIMED PAGE (audit 2026-11-07). The page's arrival is kept in embedded
   * data (`TIMER_<PAGE>_ARRIVED`, epoch ms — saved with every autosave), and when the Runner first mounts on a page
   * that already has one, its clock continues from it; refreshing a timed task used to give a fresh allowance.
   * A deliberate new visit (Back, then forward again) still starts the page afresh, as before.
   */
  const arrivedKey = pageStep ? `${timerKey(answerKey(pageStep.pageId, pageStep.loop ?? null))}_ARRIVED` : "";
  const firstMount = clockRef.current.key === "";
  const storedArrival = pageStep && firstMount ? Number(state.embedded[arrivedKey]) : NaN;
  const clockFresh = pageStep ? clockRef.current.enter(clockKey, clockNow, Number.isFinite(storedArrival) && storedArrival <= clockNow ? storedArrival : undefined) : false;
  if (pageStep && clockFresh && !(firstMount && Number.isFinite(storedArrival)) && pageTimers(def, pageStep, visibleQuestions(def, pageStep, state, counts)).some((t) => t.timer.limitSeconds)) state.embedded[arrivedKey] = clockNow;
  if (detectedDeviceRef.current === null) detectedDeviceRef.current = typeof window !== "undefined" ? detectDevice()?.type : undefined;
  const behaviorDevice = effectiveDevice(detectedDeviceRef.current ?? undefined, device, mode === "preview");
  if (pageStep) {
    const started = Date.parse(state.startedAt);
    /*
     * 2026-12-10 — RESPONDENT VERIFICATION VALUES (schema timer.ts): what the survey's own checks know so far, for a
     * condition to read. The human score is the session's doubt (quality adaptiveChallenge `sessionDoubt`) turned
     * round, and nothing at all when the browser says it is being driven by automation. "Duplicate" is this browser
     * having finished this survey before (a marker kept in its storage — what a ballot-box cookie is).
     */
    const doubt = sessionDoubt(telemetryRef.current?.data ?? null).doubt;
    const automated = typeof navigator !== "undefined" && (navigator as { webdriver?: boolean }).webdriver === true && mode === "live";
    const verify = verificationStatus(def, state);
    setBehavior(state, {
      timeOnPage: Math.floor(clockRef.current.elapsed(clockNow)),
      elapsed: Number.isFinite(started) ? Math.max(0, Math.floor((clockNow - started) / 1000)) : 0,
      ...(behaviorDevice ? { device: behaviorDevice } : {}),
      humanScore: automated ? 0 : Math.max(0, 1 - doubt / 100),
      duplicate: finishedBeforeRef.current,
      ...(verify.verified !== undefined ? { verified: verify.verified } : {}),
      channel: mode,
      ...(locale ? { language: String(locale).toLowerCase() } : {}),
    });
  }
  const questions = pageStep ? visibleQuestions(def, pageStep, state, counts) : [];
  const pageQuestions = pageStep && reveal ? visibleQuestions(def, pageStep, state, counts, view) : questions;
  /* S4b: the page's timers (its own + each shown question's) on the one clock; a fresh visit resets TIMED_OUT */
  const timers = pageStep ? pageTimers(def, pageStep, questions) : [];
  if (clockFresh) for (const t of timers) state.embedded[`${t.key}_TIMED_OUT`] = 0;
  const clock = clockRef.current.view(timers, clockNow);
  const timedOutPage = advanceTimedOut(timers, state.embedded);
  const waitNext = !timedOutPage && clock.minWait > 0;
  const ctx = { def, state, loop: pageStep?.loop ?? null, quotaCounts: counts, ui, locale };
  /** S1b: the page's logic frame is keyed by the page shown (and its iteration) */
  const logicKey = pageStep ? `${state.stepIndex}|${answerKey(pageStep.pageId, pageStep.loop ?? null)}` : "end";
  logicKeyRef.current = logicKey;
  /*
   * S1b — VALIDATION WITH custom_script RULES. The engine never runs author code here: validatePage is asked with
   * `scripts: "skip"` and lists the custom_script rules it met; they run in the page's logic frame (value = the
   * answer under test), bounded, their error(...) messages on their question like any rule's.
   */
  const validateWithScripts = async (qs: Question[]): Promise<ReturnType<typeof validatePage>> => {
    if (LEGACY_SCRIPTS) return validatePage(def, qs, ctx);
    const skipped: SkippedRule[] = [];
    const errs = validatePage(def, qs, { ...ctx, scripts: "skip", skippedScripts: skipped });
    if (!skipped.length) return errs;
    const r = await runCustomScriptRules(def, state, skipped, { loop: pageStep?.loop ?? null, runner: logicFrame(logicKey), apply: applyLogicWrite, timeoutMs: LIFECYCLE_TIMEOUT_MS });
    noteLogic(r);
    return [...errs, ...r.errors];
  };
  /** S1a lifecycle for ONE question (conversational mode, a probe): the sandboxed "validate" handlers' errors on it */
  const frameValidateFor = async (q: Question): Promise<ReturnType<typeof validatePage>> => {
    if (!lifecycleRef.current) return [];
    const life = await runScriptLifecycle(lifecycleRef.current, "validate", { questions: [q] });
    noteLife(life, "validate");
    return life.errors.filter((e) => e.questionId === q.id);
  };

  /*
   * THE AI CONVERSATIONAL SURVEY — how the same survey is presented and
   * spoken. `effectiveAiConversation` reads `branding.aiConversation`, or the
   * older `layout.presentation` / `layout.voice` settings when a survey has
   * only those, so nothing saved before this object existed changes.
   *
   * Conversational and adaptive behaviour walk the page's visible questions
   * one at a time with a cursor, the earlier ones staying above as a
   * transcript; the flow, validation, logic and saves are untouched — a page
   * is still a page, it is just revealed in order. Voice (interaction "voice"
   * or "text + voice") puts the VoiceConsole above what is on screen: it
   * reads the question in the survey's voice and takes spoken answers and
   * commands, always through the same onChange / Next / Back as the screen.
   */
  const ai = effectiveAiConversation(def);
  const conversational = ai.enabled && ai.conversation !== "standard";
  const voice = voiceOn(ai);
  const probeOf = (q: Question) => effectiveProbe(def, q, ctx, questionAi(def, q));
  const noteVoice = (q: Question, rec: Partial<VoiceRecord>) => {
    const cfg = questionAi(def, q);
    recordVoice(state.answers as Record<string, unknown>, q.id, rec, cfg.voice.interaction.transcript === "store");
    force();
  };
  const convoIndex = conversational && pageStep
    ? (convo.pageId === pageStep.pageId ? Math.min(convo.index, Math.max(0, pageQuestions.length - 1)) : 0)
    : 0;
  const shownQuestions = conversational ? pageQuestions.slice(convoIndex, convoIndex + 1) : pageQuestions;
  /** what has been asked so far, for the conversational transcript: earlier pages, then this page's earlier questions */
  const transcript: { q: Question; loop: LoopContext | null; answer: string }[] = conversational && pageStep
    ? [
      ...steps.slice(0, state.stepIndex).flatMap((s) => (s.kind === "page"
        ? visibleQuestions(def, s, state, counts).map((q) => ({ q, loop: s.loop ?? null }))
        : [])),
      ...pageQuestions.slice(0, convoIndex).map((q) => ({ q, loop: pageStep.loop ?? null })),
    ]
      .filter(({ q }) => q.type !== "html" && !q.settings.hidden)
      .map(({ q, loop }) => ({ q, loop, answer: resolvePiping(`{{${q.code}}}`, { ...ctx, loop }).trim() }))
    : [];

  const snap: InspectorSnapshot | null = showInspector ? inspect(def, state, steps, counts) : null;

  /**
   * Where the respondent is — "Page 3 of 5".
   *
   * These steps are PAGES, and since a block can hold several of them the
   * label has to say so: "Block 3 of 5" was only ever right while a block and
   * a page were the same thing. The block is named alongside it when there is
   * one, which is the part a programmer is usually looking for.
   */
  const blockSteps = steps.filter((x) => x.kind === "page");
  const blockIndex = pageStep ? blockSteps.indexOf(pageStep) + 1 : 0;
  // a wrapped block names itself in the section path; a single-page block
  // carries its name on the page, which is the same thing said two ways
  // The toolbar is programmer chrome, but it renders in live mode too, so a
  // hidden name must not leak through it to respondents. In test and preview
  // the programmer still sees it, marked as hidden, so they can tell the
  // setting took without opening the inspector.
  /*
   * Piped, like the heading below it. A block or page inside a loop is
   * routinely titled "About {{loop.label}}", and the h1 has always resolved
   * that; the toolbar printed the token instead, so the one place a
   * programmer looks to confirm which iteration they are on read
   * `About {{loop.label}} · Page 15 of 23`. Same text, same context, same
   * resolver — there was never a reason for the two to disagree.
   */
  const rawBlockName = resolvePiping(
    pageStep?.sectionPath?.[pageStep.sectionPath.length - 1] ?? pageStep?.title ?? "",
    ctx,
  ) || undefined;
  const blockName = !rawBlockName
    ? undefined
    : pageStep?.showTitle
      ? rawBlockName
      : mode === "live"
        ? undefined
        : `${rawBlockName} (name hidden from respondents)`;

  const b = def.branding;
  const pageIndexAmongPages = steps.filter((s, i) => s.kind === "page" && i <= state.stepIndex).length;
  const totalPages = Math.max(steps.filter((s) => s.kind === "page").length, 1);
  /* D20: one indicator, placed top or bottom; "steps" = Page n of N with dots (logic-aware: N is the compiled path) */
  const progressEl = (
    <ProgressIndicator position={b.layout.progressBar} style={b.layout.progressStyle} current={pageIndexAmongPages} total={totalPages} ended={!!ended} ui={ui} />
  );

  /**
   * The latch, shared by every control that can reach `leavePage`.
   *
   * There are three: the page's Next, the follow-up probe's Next, and the
   * conversational mode's Next. They are different handlers reaching the same
   * completion path, so a latch on one of them alone would leave the other two
   * able to submit twice — and the conversational one is the mode where a
   * respondent is most likely to be tapping quickly.
   */
  const once = <T,>(fn: () => Promise<T>) => async () => {
    if (advancingRef.current) return;
    advancingRef.current = true;
    setAdvancing(true);
    const startedAt = Date.now();
    try {
      await fn();
    } finally {
      /*
       * THE LATCH IS HELD FOR A MINIMUM, NOT ONLY FOR THE WORK.
       *
       * Holding it for the duration of the work alone is enough for the
       * expensive case — the last page awaits a network round trip — but it
       * is NOT enough for an ordinary page, where there is no List Fill, no
       * AI variable and no probe, every await resolves as a microtask, and
       * the whole advance finishes before the browser has painted. The latch
       * is then open again by the time a double-click's second event is
       * dispatched, and the respondent advances two pages: they never see
       * the page in between, and its answers are blank in the data with
       * nothing recording that it was skipped.
       *
       * So the floor is on the INTERVAL, not on the work: you cannot advance
       * off a page you have not been shown. A second tap inside it is a
       * double-click, and a deliberate second advance comes later than this.
       * Short enough that a fast respondent never notices, long enough that
       * a trackpad double-click cannot cost a page of data.
       */
      const held = Date.now() - startedAt;
      if (held < MIN_ADVANCE_MS) await new Promise((r) => setTimeout(r, MIN_ADVANCE_MS - held));
      advancingRef.current = false;
      setAdvancing(false);
    }
  };

  const handleNext = once(async () => {
    await handleNextInner();
  });
  nextRef.current = handleNext;

  /*
   * S4b — WHAT THE CLOCK DOES ON A TICK: a timer that has just run out records TIMED_OUT = 1 at once (so
   * `timed_out` conditions see it on this page), says "Time is up" politely, and — onTimeout "advance" — presses
   * Next through the normal path (handleNextInner skips only the questions not yet answered). lock / message are
   * drawn from the clock's view on the re-render. The warning and "you can continue now" are announced once each.
   */
  onClockRef.current = pageStep && !ended && !probe && (timers.length > 0 || usesLiveBehavior(def)) ? () => {
    if (clockRef.current.key !== clockKey) return;
    const r = clockRef.current.step(timers, Date.now());
    for (const t of r.expired) state.embedded[`${t.key}_TIMED_OUT`] = 1;
    if (r.expired.length) setTimerNote(uiText(ui, "timer_up", {}, "Time is up."));
    else if (r.warn) setTimerNote(uiText(ui, "timer_warning", { seconds: r.warn.remaining }, `${r.warn.remaining} seconds left.`));
    else if (r.ready) setTimerNote(uiText(ui, "timer_ready", {}, "You can continue now."));
    if (r.expired.some((t) => t.timer.onTimeout === "advance")) {
      const press = (n = 0) => { if (advancingRef.current && n < 60) { setTimeout(() => press(n + 1), 50); return; } void nextRef.current?.(); };
      press();
    }
  } : null;

  const handleNextInner = async () => {
    if (!pageStep) return;
    if (mediaGate.held) return;
    // S1b: a change made just before the click has its on_change scripts run (and their writes applied) first
    await onChangeRef.current?.flush();
    const errs = await validateWithScripts(questions);
    /*
     * on_validate runs FIRST and on its own: it is the event whose whole
     * purpose is to add errors, and it was the one event `runScripts` was
     * never called with — so every validation script ever written on this
     * platform did nothing. on_submit still runs after it, for the work a
     * page does on the way out.
     */
    const submitScope = [pageStep.pageId.split("@")[0]!, ...pageStep.questionIds]; // the page and every question on it
    /*
     * S1b: on_validate and on_submit run in the page's logic frame through the S1a lifecycle helper — bounded
     * (LIFECYCLE_TIMEOUT_MS; a frame that does not answer is "no error" and logged), error(message, ref) mapped to
     * the page's question by id, code or variable (else the page banner), the writes applied before it returns.
     */
    const logicStep = async (event: "on_validate" | "on_submit") => {
      if (LEGACY_SCRIPTS) {
        const r = runScripts(def, state, event, { scopeRef: submitScope, loop: pageStep.loop });
        if (r.logs.length) setLogs((l) => [...l, ...r.logs]);
        return r.errors.map((e) => ({ questionId: e.questionRef ?? "", message: e.message }));
      }
      const ask = logicAsk(`logic ${event}`, (t) => runLogicEvent(def, state, event, { scopeRef: submitScope, loop: pageStep.loop ?? null, runner: logicFrame(logicKey), apply: applyLogicWrite, timeoutMs: t }), noteLogic);
      const life = await runScriptLifecycle(ask, "validate", { questions: pageQuestions }, LIFECYCLE_TIMEOUT_MS);
      noteLife(life, "validate");
      return life.errors;
    };
    const validateErrs = await logicStep("on_validate");
    /*
     * LOGIC-11: on_submit is the work a page does on the way OUT, so it runs
     * only once the page is valid as far as built-in validation and on_validate
     * can tell — otherwise a rejected submit fired its side effects (ctx.set,
     * flags) and fired them again on the retry. Errors an on_submit script
     * itself raises still block, below.
     */
    const blockedEarly = blockingErrors([...errs, ...validateErrs]).length > 0;
    const submitErrs = blockedEarly ? [] : await logicStep("on_submit");
    const fromScripts = [...validateErrs, ...submitErrs];
    /*
     * S1a — THE SANDBOXED SCRIPTS' "validate": only once the page passed its built-in validation and the logic
     * scripts' on_validate, every frame that registered rs.listen("validate") is asked, bounded (1.5 s; a frame that
     * does not answer is "no error" and logged). Its rs.error messages stop Next like built-in validation errors.
     */
    if (!blockedEarly && lifecycleRef.current) {
      const life = await runScriptLifecycle(lifecycleRef.current, "validate", { questions });
      noteLife(life, "validate");
      fromScripts.push(...life.errors);
    }
    /*
     * S4b — ADVANCE ON TIMEOUT: an advance timer on this page has run out (TIMED_OUT = 1). The questions NOT YET
     * ANSWERED are skipped (recorded timed out, the same rule the server replay applies); an answered question that
     * fails its rules still stops the page (an invalid value is never stored because time ran out), and soft
     * warnings are not shown — time is up. A minimum wait (minSeconds) still holds Next otherwise.
     */
    /* read now, not from the render: the clock's tick writes TIMED_OUT and presses Next before the next render */
    const timedOutNow = advanceTimedOut(timers, state.embedded);
    if (!timedOutNow && clockRef.current.key === clockKey && clockRef.current.view(timers, Date.now()).minWait > 0) return;
    const allErrs = timedOutNow ? timedOutSkips([...errs, ...fromScripts], state, pageStep, timers, state.embedded).kept : [...errs, ...fromScripts];
    const blocking = blockingErrors(allErrs);
    if (blocking.length > 0) {
      refuse(allErrs, shownQuestions.map((q) => q.id));
      return;
    }
    /*
     * Warnings are shown once and then let go. A soft check exists to make a
     * respondent look again ("that is unusually high — are you sure?"), not
     * to make a legitimate answer impossible, so the first Next surfaces them
     * and the second proceeds. The acknowledgement is keyed to the messages
     * themselves, so changing the answer and re-triggering warns again.
     */
    const soft = timedOutNow ? [] : warnings(allErrs);
    const softKey = soft.map((w) => `${w.questionId}:${w.message}`).join("|");
    if (soft.length > 0 && ackWarnRef.current !== softKey) {
      ackWarnRef.current = softKey;
      refuse(soft, shownQuestions.map((q) => q.id));
      return;
    }
    ackWarnRef.current = null;
    setErrors([]);
    /*
     * THE SUBMIT GATE (free section navigation, engine `submitGate`): when
     * this Next would end the survey, every page on the path is checked —
     * the pages a jump skipped were never validated. Unanswered required
     * questions refuse Submit and are listed per section with a way there;
     * an assessment only asks "N unanswered — submit anyway?".
     */
    if (sectionNavMode(def) === "free") {
      const g = submitGate(def, state, counts, view);
      if (g.finishing && (!g.ok || (g.needsConfirm && !gateConfirmedRef.current))) {
        setGate(g);
        force();
        return;
      }
      gateConfirmedRef.current = false;
      setGate(null);
    }
    /*
     * S1a — "submit": the page is valid and about to be left; the sandboxed scripts' submit handlers run (their
     * writes go through the engine-checked channel, onScriptWrite) before the answers are carried forward. Bounded
     * like validate; rs.error here does not stop the page.
     */
    if (lifecycleRef.current) {
      const life = await runScriptLifecycle(lifecycleRef.current, "submit", { questions });
      noteLife(life, "submit");
    }
    /*
     * "SHOW A MESSAGE WHEN NEXT IS PRESSED" — options whose popup is set to
     * appear on the way out. The answers are valid, nothing has been
     * allocated or recorded as left yet, so this is the last point where the
     * respondent can still change their mind: a confirmation's Cancel keeps
     * them on the page (the selection is untouched, they simply have not
     * moved on). Information and warning messages are acknowledged and the
     * flow continues. A message set to "only once" is marked seen when shown,
     * so confirming it and pressing Next again does not ask a second time.
     */
    for (const q of shownQuestions) {
      const requests = popupsOnNext(def, q, state, pageStep.loop ?? null, state.answers[answerKey(q.id, pageStep.loop ?? null)]);
      for (const req of requests) {
        if (req.frequency === "once") markPopupSeen(state, q.id, pageStep.loop ?? null, req.code);
        const accepted = await showOptionPopup(req);
        if (!accepted) {
          // a Cancel on a confirmation: stay here; a "once" message shows again next time, since it was not agreed to
          if (req.frequency === "once") unmarkPopupSeen(state, q.id, pageStep.loop ?? null, req.code);
          return;
        }
      }
    }
    /*
     * F7 — AN ADAPTIVE CHALLENGE, when the survey switched them on and the session so far gives reason to doubt
     * (quality/adaptiveChallenge.ts): one light task before the flow moves. The answers on this page are valid and
     * stay as they are; whatever the respondent answers, the interview continues — the result is recorded in the
     * telemetry for a reviewer, never acted on here.
     */
    const challengeCfg = def.quality?.challenges;
    const tel = telemetryRef.current;
    /* 2026-12-10: a verification question on this page (engine verification.ts) is recorded with the challenges, so a reviewer sees it and the `challenge.failed` rule reads it */
    if (tel) for (const vq of visibleQuestions(def, pageStep, state, counts)) {
      const task = verificationTask(vq, state.seed);
      const given = lookupAnswer(state.answers, vq.id, pageStep.loop ?? null);
      if (!task || given === undefined || given === null || given === "") continue;
      const vid = `verify:${vq.code}`;
      if ((tel.data.challenges ?? []).some((c) => c.id === vid && c.passed)) continue;
      const now = Date.now();
      tel.recordChallenge(challengeRecord(task.kind === "typed" ? { id: vid, kind: "typed", prompt: task.prompt, expect: task.expect } : { id: vid, kind: "image", prompt: task.prompt, pictures: [], expect: task.expect }, { doubt: sessionDoubt(tel.data).doubt, reasons: [] }, gradeVerification(task, given), { at: now - tel.data.startedAt, ms: 0, pageId: pageStep.pageId }));
    }
    if (challengeCfg?.enabled && tel && !pageStep.loop) {
      let seed = 0x811c9dc5;
      for (const ch of String(session?.sessionId ?? def.meta.id)) { seed ^= ch.charCodeAt(0); seed = Math.imul(seed, 0x01000193); }
      const pick = chooseChallenge({ def, answers: state.answers, telemetry: tel.data, config: challengeCfg, done: tel.data.challenges ?? [], pageId: pageStep.pageId, pageQuestionIds: pageStep.questionIds, seed: seed >>> 0 });
      if (pick) {
        const shownAt = Date.now();
        const ans = await showChallenge(pick.spec);
        tel.recordChallenge(challengeRecord(pick.spec, pick.doubt, gradeChallenge(pick.spec, ans.value), { at: shownAt - tel.data.startedAt, ms: ans.ms, pageId: pageStep.pageId }));
      }
    }
    /*
     * List Fill runs HERE — after the page's answers are valid and before the
     * flow moves. That order matters: the allocation is what a later branch,
     * a repeat block or a destination question depends on, so deciding it
     * after navigation would show the respondent a page built from an item
     * they had not been given yet.
     */
    /* S4c (D21 / PU-13): a custom List Fill's named logic script runs first, in the sandbox — it writes the selection (setCalc) the List Fill reads */
    for (const lf of pendingListFills(def, state, { counts: mode === "preview" ? listFillCounts : undefined })) {
      const script = listFillCustomScript(def, lf);
      if (!script) continue;
      noteLogic(await runLogicEvent(def, state, script.event, { ids: [script.id], loop: pageStep.loop ?? null, runner: logicFrame(logicKey), apply: applyLogicWrite, timeoutMs: LOGIC_RUN_TIMEOUT_MS }));
    }
    const allocated = await runListFills(def, state, mode, session, build, (line) => setLogs((l) => [...l, line]), listFillCounts);
    if (allocated.length && mode !== "live") {
      console.info("[rescript:listfill] allocated", allocated.map((id) => ({
        id, items: def.listFills.find((lf) => lf.id === id)?.name ?? id,
      })));
    }
    /*
     * AI-derived variables run in the same slot and for the same reason: a
     * classification of this page's open end is what a display rule or quota
     * on the NEXT page may read.
     */
    await runAiResolutions(def, state, pageStep.questionIds, mode, session, build, (line) => setLogs((l) => [...l, line]));
    /*
     * FOLLOW-UP PROBES come last in this slot: the page is valid, the derived
     * variables exist, so a probe's `when` can read them. If one is due, it is
     * shown INSTEAD of moving on; when the respondent answers it (or skips
     * it), `handleProbeNext` asks again and finally calls `leavePage`. The
     * flow has not moved in the meantime.
     */
    if (await showNextProbe()) return;
    await leavePage();
  };

  /**
   * Show the next due follow-up for this page, if there is one with a wording.
   * Returns true when a probe is now on screen.
   */
  const showNextProbe = async (): Promise<boolean> => {
    if (!pageStep) return false;
    for (const { q, n, probe: cfg } of dueProbes(questions, ctx, probeOf)) {
      const key = `${q.id}:${n}`;
      if (skippedProbesRef.current.has(key)) continue;
      const wording = await probeWording(def, state, q, n, ctx, mode, session, build, cfg);
      if (!wording) {
        skippedProbesRef.current.add(key);
        if (mode !== "live") setLogs((l) => [...l, `[probe] ${q.code} follow-up ${n}: no wording available — skipped`]);
        continue;
      }
      recordProbePrompt(state, q.id, n, wording);
      if (mode !== "live") setLogs((l) => [...l, `[probe] ${q.code} follow-up ${n}: ${JSON.stringify(wording)}`]);
      setProbe({ q, n, pq: probeQuestion(q, n, wording, cfg), cfg });
      setErrors([]);
      force();
      window.scrollTo({ top: 0 });
      return true;
    }
    return false;
  };

  /** Next on a probe screen: validate it, then either the next probe or the page's exit. */
  const handleProbeNext = once(async () => {
    if (!probe) return;
    const errs = [...await validateWithScripts([probe.pq]), ...await frameValidateFor(probe.pq)];
    if (blockingErrors(errs).length > 0) { refuse(errs, [probe.pq.id]); return; }
    setErrors([]);
    setProbe(null);
    if (await showNextProbe()) return;
    await leavePage();
  });

  /** Back on a probe screen returns to its page; the abandoned follow-up is forgotten. */
  const handleProbeBack = () => {
    if (!probe) return;
    ackRef.current.text = null;
    forgetProbe(state, probe.q.id, probe.n);
    setProbe(null);
    setErrors([]);
    force();
    window.scrollTo({ top: 0 });
  };

  /**
   * Record where the respondent now is — after Next AND after Back.
   *
   * Cache first, then save, then clear.
   *
   * "The next save carries everything" was true only while the tab
   * stayed open: a respondent who lost connection and reloaded lost the
   * page. The cache is written before the attempt and removed when the
   * server acknowledges, so what survives a reload is exactly the work
   * the server has not got.
   *
   * RUNTIME-06: Back used to save nothing, so a reload after Back resumed at
   * the furthest page saved rather than the page the respondent had gone back
   * to. Back now checkpoints too; the server replay validates only the pages
   * before the (lower) step, so it accepts this save — answers on the pages
   * after it are logged as soft `not_asked`, never refused.
   */
  const checkpoint = () => {
    if (!state) return;
    const snapshot = {
      answers: state.answers as Record<string, unknown>,
      calculated: state.calculated as Record<string, unknown>,
      embedded: state.embedded as Record<string, unknown>,
      flags: state.flags,
      stepIndex: state.stepIndex,
    };
    let stamp: number | undefined;
    if (sectionNavMode(def) !== "off" && (session || mode === "preview")) {
      writeNavTrail(session?.sessionId ?? previewStateId, { visited: visitedPages(state), seen: seenPages(state) }, mode === "preview");
    }
    const seq = session && mode !== "preview" ? ++saveSeqRef.current : undefined;
    if (session && mode !== "preview") {
      stamp = cachePending(session.sessionId, { ...snapshot, seq });
    } else if (mode === "preview") {
      /* the preview's own position, so a refresh comes back here rather
         than to page one — see cachePreviewState */
      // the seed too (conjoint audit 2026-10-17): a CBC / MaxDiff answer names a design alternative of the
      // respondent's VERSION, and the version comes from the seed — a reload with a fresh seed would put
      // the restored choices on another version's concepts (and re-roll every randomised order)
      // …and the configuration fingerprints (A66), so the next resume can tell a changed question from an unchanged one
      cachePreviewState(previewStateId, { ...snapshot, seed: state.seed, fingerprints: configFingerprints(def) });
    }
    /*
     * D6: built now, sent after the previous intermediate save has settled — saves leave in the order they were
     * made, and the server refuses any that still arrives older than what it has (seq).
     */
    const body = session && mode !== "preview" ? saveBody(session, state, false, telemetryRef.current?.data ?? null, build, navForSave(), seq) : undefined;
    const send = () => persist(mode, session, state, false, null, build, null, seq, body).then((o) => {
      if (o.ok) { if (session) clearPending(session.sessionId, stamp); return; }
      console.warn("[rescript:save] page save failed — kept locally and replayed on the next save", { session: session?.sessionId.slice(0, 8), error: o.error });
    });
    saveChainRef.current = saveChainRef.current.then(send, send);
  };

  /** Leave the current page: telemetry, advance, and everything that follows. */
  const leavePage = async () => {
    if (!pageStep) return;
    skippedProbesRef.current = new Set();
    /* S4b: the timers' paradata — TIMER_<REF>_ELAPSED (seconds on the page) and TIMER_<REF>_TIMED_OUT (0 | 1) */
    if (timers.length && clockRef.current.key === clockKey) Object.assign(state.embedded, timerParadata(timers, clockRef.current.elapsed(Date.now()), clockRef.current.timedOut));
    telemetryRef.current?.leavePage();
    // name the page being left: a List Fill decided just above may have added steps before it
    let nav: ReturnType<typeof advance>;
    try {
      nav = advance(def, state, counts, { fromPageId: pageStep.pageId, ...view });
    } catch (e) {
      /*
       * `moveForward` throws when the flow does not terminate — a branch that
       * routes back to itself, a loop whose break condition can never be
       * true. Unhandled, that left the respondent on a page whose Next button
       * simply did nothing, for ever. Naming it is the whole fix: the survey
       * is broken and the person testing it needs to know which guard tripped.
       */
      console.error("[rescript:runtime] could not leave the page", e);
      setFatal(fatalOf(e, "navigation"));
      return;
    }
    setSteps(nav.steps);
    if (nav.done) {
      /*
       * on_complete: the last event a survey can act on, and the other one
       * that never fired. It runs before the final save, so anything it
       * writes — a computed variable, a flag, a status field — is part of the
       * response that is persisted rather than a change nobody records.
       */
      if (LEGACY_SCRIPTS) {
        const completeRes = runScripts(def, state, "on_complete");
        if (completeRes.logs.length) setLogs((l) => [...l, ...completeRes.logs]);
      } else if (def.scripts.some((x) => x.enabled && x.event === "on_complete")) {
        // S1b: in the (last) page's logic frame, bounded; its writes are applied before the final save below
        noteLogic(await runLogicEvent(def, state, "on_complete", { runner: logicFrame(logicKey), apply: applyLogicWrite, timeoutMs: LOGIC_RUN_TIMEOUT_MS }));
      }
      const endStep = nav.steps[nav.stepIndex];
      setEnded({
        status: nav.endStatus ?? "complete",
        message: endStep?.kind === "end" ? endStep.message : undefined,
        redirectUrl: nav.redirectUrl,
      });
      telemetryRef.current?.submitted();
      setFinalSave({ kind: "saving" });
      force();
      const out = await persistFinal(mode, session, state, telemetryRef.current?.data ?? null, build, navForSave(), ++saveSeqRef.current);
      if (!out.ok) {
        console.warn("[rescript:save] completion NOT saved", { session: session?.sessionId.slice(0, 8), error: out.error });
        setFinalSave({ kind: "failed", error: out.error });
        force();
        return;
      }
      setFinalSave({ kind: "saved" });
      void assessmentResults.obtain("response" in out ? out.response : null, nav.endStatus ?? "complete", state.answers as Record<string, unknown>);
      if (sessionBoot) clearResume(sessionBoot.mode, sessionBoot.surveyDbId);
      if (sectionNavMode(def) !== "off") clearNavTrail(session?.sessionId ?? previewStateId, mode === "preview");
      /* a finished preview starts clean next time, exactly as a finished
         response does — the resume is for an interview in progress */
      if (mode === "preview") {
        clearPreviewState(previewStateId);
        endPreviewBalance(sourceDef.meta.id, previewBalanceSession.current, nav.endStatus === "complete" || !nav.endStatus ? "complete" : "release");
      }
      if (nav.redirectUrl && mode === "live") {
        // "new window" keeps the completion page in place behind the panel's
        // own page — some panels require the survey tab to stay open
        if (nav.redirectNewWindow) window.open(nav.redirectUrl, "_blank", "noopener");
        else window.location.href = nav.redirectUrl;
      }
    } else {
      notePage(nav.steps, nav.stepIndex, "next");
      setNavNote(null);
      checkpoint();
      window.scrollTo({ top: 0 });
    }
    force();
  };

  /** Retry a failed completion save: same state, same session, same row. */
  const retryFinalSave = async () => {
    if (!state) return;
    setFinalSave({ kind: "saving" });
    force();
    const out = await persistFinal(mode, session, state, telemetryRef.current?.data ?? null, build, navForSave(), ++saveSeqRef.current);
    setFinalSave(out.ok ? { kind: "saved" } : { kind: "failed", error: out.error });
    if (out.ok) void assessmentResults.obtain("response" in out ? out.response : null, ended?.status ?? "complete", state.answers as Record<string, unknown>);
    if (out.ok && sessionBoot) {
      clearResume(sessionBoot.mode, sessionBoot.surveyDbId);
      if (session) clearPending(session.sessionId);
    }
    force();
  };

  /*
   * Back is drawn only when there is a page to go back TO (engine
   * `hasPreviousPage`). "stepIndex > 0" was the old test, and the first page
   * of a flow that opens with an Embedded Data element — or of a block
   * preview, which carries the embedded data on the way to its block (A44) —
   * has an index above 0 and nothing before it to show.
   */
  const backPossible = !!pageStep && hasPreviousPage(def, state, counts, view);

  /*
   * SECTION NAVIGATION (2026-10-30): a jump from the navigator, the Submit
   * gate's list, or a survey script (`rs.goToPage` / `rs.goToSection`, posted
   * by the UX sandbox and checked HERE with the same engine rule). A refusal
   * leaves the respondent where they are and says why — never silently.
   */
  const navMode = sectionNavMode(def);
  const jumpTo = (target: string, as: "page" | "section" | "auto" = "auto", source: "nav" | "script" | "gate" | "review" = "nav", attempt = 0): { ok: boolean; reason?: string } => {
    /*
     * Next holds its latch for a minimum interval (MIN_ADVANCE_MS) after the
     * page has already changed. A section click inside that interval is a
     * real request on the page now shown — replay it once the latch opens
     * rather than dropping it without a word.
     */
    if (advancingRef.current && !ended) {
      if (attempt < 60) { setTimeout(() => { jumpRef.current?.(target, as, source, attempt + 1); }, 50); return { ok: true }; }
      return { ok: false, reason: "The survey is busy — try again." };
    }
    if (!pageStep || ended) return { ok: false, reason: "There is no page to navigate from." };
    let r: ReturnType<typeof goToPage>;
    try {
      /* S5a (AQ-12): "Return to review" comes forward through the visited-pages rule even when the navigator is off */
      r = goToPage(def, state, target, counts, view, { as, ...(source === "review" ? { mode: "visited" as const } : {}) });
    } catch (e) {
      console.error("[rescript:runtime] could not jump", e);
      setFatal(fatalOf(e, "navigation"));
      return { ok: false, reason: (e as Error).message };
    }
    if (!r.ok) {
      setNavNote(r.reason ?? "That section is not available.");
      if (source === "script" && attempt > 0) console.warn(`[rescript:script] navigation to "${target}" refused: ${r.reason ?? r.refusal}`);
      // a script's refusal is logged by the UX layer with the call that made it (rs.goToSection("…") refused: …)
      force();
      return { ok: false, reason: r.reason ?? r.refusal };
    }
    if (r.refusal === undefined && r.stepIndex === state.stepIndex && r.via === undefined) { setNavNote(null); return { ok: true }; }
    ackRef.current.text = null;
    telemetryRef.current?.leavePage();
    setSteps(r.steps);
    notePage(r.steps, r.stepIndex, "jump");
    checkpoint();
    /* D19: a jump from the Submit gate's "go" lands with WHY the page was listed, and focus on the first of them */
    const land = gateLandRef.current;
    gateLandRef.current = null;
    if (land && land.pageId === target && land.errors.length) refuse(land.errors, land.errors.map((e) => e.questionId));
    else setErrors([]);
    setNavNote(null);
    setGate(null);
    gateConfirmedRef.current = false;
    const landed = r.steps[r.stepIndex];
    if (conversational && landed?.kind === "page") setConvo({ pageId: landed.pageId, index: 0 });
    force();
    window.scrollTo({ top: 0 });
    return { ok: true };
  };
  jumpRef.current = jumpTo;
  const outline = navMode !== "off" && pageStep && !ended ? sectionOutline(def, state, counts, { ...view }) : [];
  const handleBack = () => {
    ackRef.current.text = null;
    telemetryRef.current?.leavePage();
    let nav: ReturnType<typeof goBack>;
    try {
      nav = goBack(def, state, counts, view);
    } catch (e) {
      console.error("[rescript:runtime] could not go back", e);
      setFatal(fatalOf(e, "navigation"));
      return;
    }
    notePage(nav.steps, nav.stepIndex, "back");
    setNavNote(null);
    // RUNTIME-06: persist the position Back landed on, so a reload resumes here
    checkpoint();
    setErrors([]);
    // conversational: arriving on the previous page from the right means its LAST question
    const prev = nav.steps[nav.stepIndex];
    if (conversational && prev?.kind === "page") setConvo({ pageId: prev.pageId, index: 9999 });
    force();
    window.scrollTo({ top: 0 });
  };

  /** Conversational Next: validate just the question on screen, then the next one, or the page's own Next. */
  const convoNext = once(async () => {
    if (!pageStep) return;
    if (mediaGate.held) return;
    const q = pageQuestions[convoIndex];
    // a hidden question is on screen for the programmer only: never validated, never acknowledged
    if (q && !q.settings.hidden) {
      await onChangeRef.current?.flush();
      // S1b: custom_script rules in the frame; S1a's sandboxed "validate" handlers asked for THIS question (the page's last question goes through handleNextInner, which asks for the whole page)
      const errs = [...await validateWithScripts([q]), ...(convoIndex < pageQuestions.length - 1 ? await frameValidateFor(q) : [])];
      if (blockingErrors(errs).length > 0) { refuse(errs, [q.id]); return; }
    }
    if (q && q.type !== "html" && !q.settings.hidden) { ackRef.current = { n: ackRef.current.n + 1, text: acknowledgement(ai, ackRef.current.n) }; }
    if (convoIndex < pageQuestions.length - 1) {
      setErrors([]);
      setConvo({ pageId: pageStep.pageId, index: convoIndex + 1 });
      force();
      return;
    }
    /*
     * The INNER function, not `handleNext` — `once` has already taken the
     * latch for this click, so calling the latched handler from inside it
     * would see its own latch and return, and the conversational mode would
     * simply stop at the last question.
     */
    await handleNextInner();
  });
  const convoBack = () => {
    if (!pageStep) return;
    ackRef.current.text = null; // going back is not an answer — nothing to acknowledge
    if (convoIndex > 0) { setErrors([]); setConvo({ pageId: pageStep.pageId, index: convoIndex - 1 }); force(); return; }
    handleBack();
  };

  const content = ended && finalSave.kind === "failed" ? (
    <div className="rs-card rs-end" data-testid="rs-save-failed">
      <h2>Your answers have not been saved yet</h2>
      <p style={{ color: "var(--rs-subtle)" }}>The connection to the server failed ({finalSave.error}). Nothing has been lost — please try again.</p>
      <button type="button" className="rs-btn" style={{ marginTop: 18 }} onClick={retryFinalSave}>Retry saving</button>
    </div>
  ) : ended && finalSave.kind === "saving" ? (
    <div className="rs-card rs-end" data-testid="rs-saving"><h2>{uiText(ui, "saving")}</h2></div>
  ) : ended ? (
    <div className="rs-card rs-end" data-testid="rs-ended" data-saved={finalSave.kind === "saved" || mode === "preview" ? "1" : "0"}
      data-preview-scope={blockPreview ? "block" : "survey"}>
      {ended.message ? (
        <h2 dangerouslySetInnerHTML={{ __html: resolvePiping(ended.message, ctx) }} />
      ) : (
        <h2>
          {/* A44: a block preview ends with its own words — the tester finished a block, not the survey */}
          {ended.status === "complete" && blockPreview
            ? "Thank you for completing this block."
            : ended.status === "complete"
            ? uiText(ui, "thank_you", undefined, "Thank you for completing this survey!")
            : ended.status === "quota_full"
              ? uiText(ui, "quota_full", undefined, "Unfortunately the group you belong to is already complete.")
              : ended.status === "screened"
                ? uiText(ui, "screened", undefined, "Thank you — you do not qualify for this study.")
                : uiText(ui, "terminated", undefined, "The survey has ended.")}
        </h2>
      )}
      {/* ASSESSMENTS (step 4A): the results report, from the server's score, per the paper's show-results policy */}
      {assessmentResults.node}
      {ended.redirectUrl && mode !== "live" && (
        <p style={{ color: "var(--rs-subtle)" }} data-testid="rs-would-redirect">
          (test mode: would redirect to {ended.redirectUrl})
        </p>
      )}
      {blockPreview && startNote && (
        <p className="rs-error-banner" data-testid="rs-start-note" style={{ background: "#fff7e6", color: "#7a4b00", borderColor: "#f0c36d" }}>{startNote}</p>
      )}
      {mode !== "live" && (
        /* A44: "Restart Block" restarts only the previewed block — the scoped flow is the block, so a fresh run of it is a fresh run of the block */
        <button type="button" className="rs-btn" style={{ marginTop: 18 }} onClick={restart} data-testid="rs-restart">
          {blockPreview ? "↻ Restart Block" : "↻ Restart test session"}
        </button>
      )}
    </div>
  ) : !pageStep ? (
    /*
     * NO PAGE TO SHOW — AND THAT IS AN ANSWER, NOT A WAIT.
     *
     * This branch used to render "Loading…", and that one word was the P0.
     * By the time we are here the survey has finished loading: `booting` is
     * false, the definition compiled, the steps are built. "No page" means the
     * step at `state.stepIndex` is something the Runner cannot draw — an
     * `embedded_data` or `quota_check` node, or nothing at all because the
     * flow is shorter than the index.
     *
     * It is also PERMANENT. The only callers of `advance()` are the Next and
     * Back handlers, and both open with `if (!pageStep) return;` — so a
     * runtime that lands here can never leave. Calling that "Loading…" turned
     * a deterministic dead end into an infinite spinner with no diagnostics,
     * which is how a resume bug (see `resumeAt`) reached a respondent as a
     * survey that simply never started.
     *
     * `resumeAt` and `start` both settle onto a renderable page now, so this
     * should be unreachable. It is kept, loudly, because the next thing that
     * can produce an unrenderable step must announce itself rather than
     * spinning — and because "unreachable" is a claim, not a guarantee.
     */
    <div className="rs-card rs-end" data-testid="rs-no-page" data-step-kind={step?.kind ?? "none"}>
      <h2>{mode === "live" ? "This survey could not be started" : "There is no page to show"}</h2>
      {mode === "live" ? (
        <p style={{ color: "var(--rs-subtle)" }}>
          Something in this survey&rsquo;s setup stopped it before the first question. Nothing you
          did caused it, and nothing you entered has been lost. Please try again, or contact
          whoever sent you this link.
        </p>
      ) : (
        <>
          <p style={{ marginTop: 10 }}>
            The flow compiled to {steps.length} step{steps.length === 1 ? "" : "s"} and position{" "}
            {state.stepIndex} is {step ? <>a <code>{step.kind}</code> step</> : <>past the end</>} —
            not a page, so there is nothing to render.
          </p>
          <p className="rs-muted" style={{ color: "var(--rs-subtle)", marginTop: 10 }}>
            Every page in the flow is hidden by its display logic, or the flow has no pages at all.
            Check the display rules on the first block, and that the flow contains at least one page
            reachable with these test values.
          </p>
        </>
      )}
      <button type="button" className="rs-btn" style={{ marginTop: 18 }} onClick={restart}>
        {mode === "live" ? "Start again" : blockPreview ? "↻ Restart Block" : "↻ Restart test session"}
      </button>
    </div>
  ) : probe ? (
    /*
     * A FOLLOW-UP PROBE — one question on its own, rendered by the ordinary
     * QuestionRenderer, stored under the probed question's side key. The
     * step index has not moved: Back returns to the page, Next asks the next
     * probe or leaves the page exactly as the page's own Next would have.
     */
    <>
      {errors.length > 0 && (
        <div className="rs-error-banner" role="status" aria-live="polite" tabIndex={-1} data-testid="rs-error-banner">{uiText(ui, "review_one")}</div>
      )}
      <div id="rs-questions" tabIndex={-1} data-testid="rs-probe" data-probe-of={probe.q.id} data-probe-n={probe.n}>
        {voice && (
          <VoiceConsole
            def={def}
            questions={[probe.pq]}
            ctx={ctx}
            cfg={questionAi(def, probe.q)}
            values={[state.answers[probe.pq.id]]}
            errors={Object.fromEntries(errors.filter((e) => e.questionId === probe.pq.id).map((e) => [e.questionId, e.message]))}
            onChange={(_, v) => { state.answers[probe.pq.id] = v as never; telemetryRef.current?.answerChanged(probe.q.id); force(); }}
            onNext={handleProbeNext}
            onBack={handleProbeBack}
            canGoBack={b.buttons.showBack}
            acknowledgement={ackRef.current.text}
            onVoice={(_, rec) => noteVoice(probe.q, rec)}
            surveyLanguage={locale}
            language={lang}
          />
        )}
        <QuestionRenderer
          key={probe.pq.id}
          def={def}
          q={probe.pq}
          ui={ui}
          language={lang}
          state={state}
          loop={null}
          value={state.answers[probe.pq.id]}
          otherValue=""
          errors={errors.filter((e) => e.questionId === probe.pq.id)}
          onChange={(v) => { state.answers[probe.pq.id] = v as never; telemetryRef.current?.answerChanged(probe.q.id); force(); }}
          onOtherChange={() => {}}
        />
      </div>
      <div className="rs-nav">
        {b.buttons.showBack ? (
          <button type="button" data-testid="rs-back" data-rs-button="back" className={`rs-btn secondary ${b.buttons.style}`} onClick={handleProbeBack}>
            {b.buttons.backLabel}
          </button>
        ) : <span />}
        <button
          type="button" data-testid="rs-next" className={`rs-btn ${b.buttons.style}`}
          data-rs-button={pageIndexAmongPages >= totalPages ? "submit" : "next"}
          disabled={advancing} aria-busy={advancing || undefined}
          onClick={handleProbeNext}
        >
          {pageIndexAmongPages >= totalPages ? b.buttons.submitLabel : b.buttons.nextLabel}
        </button>
      </div>
    </>
  ) : (
    <>
      {pageStep.title && pageStep.showTitle && (
        <h1 data-testid="rs-block-title" style={{ fontWeight: "var(--rs-heading-weight)" as any, fontSize: "1.3em", color: "var(--rs-heading)" }}>
          {resolvePiping(pageStep.title, ctx)}
        </h1>
      )}
      {pageStep.mediaUrl && (
        <div className="rs-block-media" data-testid="rs-block-media">
          <MediaEmbed url={pageStep.mediaUrl} title={pageStep.title} alt={pageStep.title ?? "Block media"} />
        </div>
      )}
      {/*
        * S4b — THE PAGE CLOCK, drawn. The visible time is role=timer with aria-live off (a screen reader is not read
        * every second); the polite status below says the warning, "time is up" and "you can continue now" once each.
        * The warning state changes colour; its pulse is off under prefers-reduced-motion (globals.css).
        */}
      {clock.countdown && (
        <div className={`rs-timer${clock.countdown.warn ? " rs-timer-warn" : ""}`} data-testid="rs-timer" data-ref={clock.countdown.ref} data-remaining={clock.countdown.remaining}>
          <span className="rs-timer-label">{uiText(ui, "timer_left", {}, "Time left")}{clock.countdown.scope === "question" ? ` (${def.questions.find((q) => q.id === clock.countdown!.questionId)?.code ?? ""})` : ""}:</span>{" "}
          <span role="timer" aria-live="off" aria-atomic="true">{formatClock(clock.countdown.remaining)}</span>
        </div>
      )}
      {timers.length > 0 && (
        <div role="status" aria-live="polite" data-testid="rs-timer-announce" className="rs-sr-only"
          style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" }}>{timerNote}</div>
      )}
      {timers.filter((t) => t.timer.onTimeout === "message" && clockRef.current.fired.has(t.ref)).map((t) => (
        <div key={t.ref} className="rs-media-note rs-timer-message" role="status" data-testid="rs-timer-message" data-ref={t.ref}>
          {t.timer.message ?? uiText(ui, "timer_message", {}, "Time is up for this question. You can still continue.")}
        </div>
      ))}
      {errors.length > 0 && (
        <div className="rs-error-banner" role="status" aria-live="polite" tabIndex={-1} data-testid="rs-error-banner">
          {blockingErrors(errors).length > 0 ? uiText(ui, "review_errors") : uiText(ui, "review_soft")}
          {/* a script's page-level message (rs.error without a question on this page, a logic script's error() without one) */}
          {errors.filter((e) => !e.questionId || !shownQuestions.some((q) => q.id === e.questionId)).map((e, i) => (
            <div key={i} className="rs-error-page" data-testid="rs-page-error">{e.message}</div>
          ))}
        </div>
      )}
      {startNote && (
        <div className="rs-error-banner" data-testid="rs-start-note" style={{ background: "#fff7e6", color: "#7a4b00", borderColor: "#f0c36d" }}>{startNote}</div>
      )}
      {voice && !ended && shownQuestions.length > 0 && (
        <VoiceConsole
          def={def}
          questions={shownQuestions.filter((q) => q.type !== "html" && !q.settings.hidden)}
          ctx={ctx}
          cfg={questionAi(def, shownQuestions[0])}
          values={shownQuestions.filter((q) => q.type !== "html" && !q.settings.hidden).map((q) => state.answers[answerKey(q.id, pageStep.loop ?? null)])}
          errors={Object.fromEntries(errors.map((e) => [e.questionId, e.message]))}
          onChange={(q, v) => {
            setAnswer(def, state, q.id, v, pageStep.loop);
            telemetryRef.current?.answerChanged(q.id, q.type, v);
            recomputePunchesAfterChange(def, state, q.id, questions, ctx, pageStep.loop ?? null);
            scheduleOnChange(q.id);
            force();
          }}
          onOtherChange={(q, t, code) => {
            /* through the engine, like every other writer — this line used to
               spell the key by hand and is exactly how a second spelling of it
               would drift again. The CODE names the box: without it every
               Other box on the question collapsed onto the first one. */
            if (code == null) setOtherText(state, q, t, pageStep.loop ?? null);
            else setOtherTextFor(state, q, code, t, pageStep.loop ?? null);
            force();
          }}
          onNext={conversational ? convoNext : handleNext}
          onBack={conversational ? convoBack : handleBack}
          canGoBack={b.buttons.showBack && (backPossible || (conversational && convoIndex > 0))}
          acknowledgement={conversational ? ackRef.current.text : null}
          onVoice={noteVoice}
          surveyLanguage={locale}
          language={lang}
        />
      )}
      {conversational && transcript.length > 0 && (
        <div className="rs-convo-transcript" data-testid="rs-convo-transcript" aria-label="Earlier questions and your answers">
          {transcript.map(({ q, loop, answer }) => (
            <div key={answerKey(q.id, loop)} className="rs-convo-turn" data-testid="rs-convo-turn" data-qid={q.id}>
              <div className="rs-bubble rs-bubble-q" dangerouslySetInnerHTML={{ __html: resolvePiping(questionTextTemplate(q, { ...ctx, loop }), { ...ctx, loop }) }} />
              <div className={`rs-bubble rs-bubble-a${answer ? "" : " empty"}`}>{answer || "(no answer)"}</div>
            </div>
          ))}
        </div>
      )}
      <SpeechServiceContext.Provider value={speechService}>
      <MediaGateContext.Provider value={mediaGate.gate}>
      <TaskStepContext.Provider value={conversational ? null : taskHost}>
      {/* S5a (AQ-12): a review page lists the answers so far; Change jumps back (visited pages only), Return comes forward */}
      {(() => {
        const rc = reviewConfig(def, pageStep.pageId);
        if (rc) return <ReviewPanel title={rc.title} groups={reviewSummary(def, state, pageStep.pageId, counts)} note={navNote}
          onChange={(pageId) => { const back = pageStep.pageId; const r = jumpTo(pageId, "page", "nav"); if (r.ok) setReviewReturn(back); }} />;
        if (reviewReturn && reviewReturn !== pageStep.pageId) return (
          <div className="rs-review-return">
            <button type="button" className="rs-btn secondary" data-testid="rs-review-return"
              onClick={() => { const r = jumpTo(reviewReturn, "page", "review"); if (r.ok) setReviewReturn(null); }}>↩ Return to review</button>
          </div>
        );
        return null;
      })()}
      <div id="rs-questions" tabIndex={-1} className={conversational ? "rs-convo-current" : undefined} data-convo-index={conversational ? convoIndex : undefined}>
      {shownQuestions.map((q) => {
        // the full iteration path, so nested loops key separately (see loopKeySuffix)
        const key = answerKey(q.id, pageStep.loop ?? null);
        return (
          <React.Fragment key={key}>
          {/* language-specific audio for this question (a recording, approved AI audio or a hosted file, by the survey's priority) — the play button appears only when one exists */}
          <QuestionAudio def={sourceDef} q={q} language={lang} />
          {/* S4b: a page with timers wraps each question in a fieldset — `disabled` once a lock timer has run out (every control inside is disabled natively) */}
          <TimerLock on={timers.length > 0} locked={clock.pageLocked || clock.lockedQuestions.includes(q.id)} qid={q.id}>
          <QuestionRenderer
            def={def}
            q={q}
            ui={ui}
            language={lang}
            state={state}
            loop={pageStep.loop ?? null}
            value={state.answers[key]}
            /*
             * "Other, specify" text is PER ITERATION, like the answer it belongs
             * to. This read `${q.id}__other` for every iteration while validation
             * read the loop-scoped key — so the text a respondent typed for Apple
             * showed up again under Google, and the validator could not see it.
             */
            otherValues={otherTextsOf(state, q, pageStep.loop ?? null)}
            /* the whole error, not its sentence — see QRProps.errors */
            errors={errors.filter((e) => e.questionId === q.id)}
            /*
             * Programmer chrome — preview and test only, never live: the
             * hidden-question theme for a `settings.hidden` question and the
             * auto-punch visualisation for any question with punch rules,
             * recomputed on every render so it follows the source answer.
             */
            programmerView={reveal ? { mode: mode as "preview" | "test", hidden: !!q.settings.hidden, autoPunch: explainAutoPunch(def, q, ctx, pageStep.loop ?? null) } : undefined}
            onChange={(v) => {
              setAnswer(def, state, q.id, v, pageStep.loop);
              telemetryRef.current?.answerChanged(q.id, q.type, v);
              /*
               * Auto punch on the SAME page: "if Q1.A is selected → select
               * Q2.B" with Q1 and Q2 side by side must react as the respondent
               * clicks, not on the next page arrival. Only questions whose punch
               * rules read the question just answered are recomputed, with the
               * same applyPunches the flow interpreter uses on arrival — and so
               * is everything downstream: a hidden variable punched from this
               * answer, and a page question punched from that variable.
               */
              recomputePunchesAfterChange(def, state, q.id, questions, ctx, pageStep.loop ?? null);
              /*
               * …and on the same page, an answer this one just took off the
               * screen. "If Q1 = A hide Q2's option B" with Q1 and Q2 side by
               * side must drop a Blue already ticked in Q2, not leave it
               * counted but undrawn.
               */
              pruneHiddenSelections(def, questions, ctx, pageStep.loop ?? null);
              scheduleOnChange(q.id);
              force();
              /*
               * AUTO-NEXT (engine autoNext.ts): when every answerable question on the page takes one answer, is
               * switched on (survey setting or the question's own) and is answered — and no "Other" box opened —
               * the page moves on after a short beat, through the ordinary Next path (validation, scripts, skips,
               * save). A multi-select, an open end or a number on the page means it waits for Next.
               */
              {
                const pageNow = visibleQuestions(def, pageStep, state, counts);
                const loopNow = pageStep.loop ?? null;
                if (autoNextReady(def, pageNow, (x) => lookupAnswer(state.answers, x.id, loopNow), (x) => effectiveQuestion(x, { ...ctx, loop: loopNow }).rows)) {
                  const at = state.stepIndex;
                  setTimeout(() => { if (state.stepIndex !== at || advancingRef.current) return; void nextRef.current?.(); }, 450);
                }
              }
            }}
            onOtherChange={(t, code) => {
              /*
               * One writer, one key PER BOX. `code` names which "Other"
               * option the text belongs to; without it, three boxes on one
               * question wrote to the same place and overwrote each other as
               * the respondent typed. An emptied box removes its own key
               * rather than storing "" — an absent answer, not a blank one.
               */
              if (code == null) setOtherText(state, q, t, pageStep.loop ?? null);
              else setOtherTextFor(state, q, code, t, pageStep.loop ?? null);
              force();
            }}
            onExtraChange={(suffix, v) => {
              /* beside the answer, like `__voice` — Video Rating's comment is `__comment` */
              const k = `${key}__${suffix}`;
              if (v == null || v === "") delete (state.answers as Record<string, unknown>)[k];
              else (state.answers as Record<string, unknown>)[k] = v;
              telemetryRef.current?.answerChanged(q.id);
              force();
            }}
            onParadata={(name, v) => {
              /* S5a: renderer paradata (ZOOMED_<CODE>, BA_<CODE>_*) — embedded data, saved and exported with the response */
              if (!/^[A-Z][A-Z0-9_]{0,80}$/.test(name)) return;
              (state.embedded as Record<string, unknown>)[name] = v;
            }}
          />
          </TimerLock>
          </React.Fragment>
        );
      })}
      </div>
      </TaskStepContext.Provider>
      </MediaGateContext.Provider>
      </SpeechServiceContext.Provider>
      {mediaGate.held && (
        <div className="rs-media-note" role="status" data-testid="rs-next-held">{mediaGate.reason}</div>
      )}
      {/* S4b minSeconds: why Next is disabled — the ticking number is hidden from screen readers, the sentence is not */}
      {waitNext && (
        <div className="rs-media-note" id="rs-min-wait" data-testid="rs-min-wait">
          <span aria-hidden="true">{uiText(ui, "timer_wait", { seconds: clock.minWait }, `You can continue in ${clock.minWait} s.`)}</span>
          <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" }}>
            {uiText(ui, "timer_wait_sr", { seconds: Math.max(...timers.map((t) => t.timer.minSeconds ?? 0)) }, `Next becomes available after ${Math.max(...timers.map((t) => t.timer.minSeconds ?? 0))} seconds on this page.`)}
          </span>
        </div>
      )}
      {gate && (
        <SubmitGatePanel gate={gate}
          onGo={(pageId) => {
            const g = gate;
            setGate(null);
            /* D19: arriving from the gate, the landed page shows WHY it was listed (read by jumpTo once it has landed — it may be deferred behind the latch) */
            gateLandRef.current = { pageId, errors: [...g.missing, ...g.invalid].filter((m) => m.pageId === pageId).map((m) => ({ questionId: m.questionId, message: m.message })) };
            jumpTo(pageId, "page", "gate");
          }}
          onCancel={() => { setGate(null); force(); }}
          onConfirm={() => {
      gateConfirmedRef.current = true;
      setGate(null);
      // the refused Next may still hold its latch (MIN_ADVANCE_MS): press again once it opens, never drop the click
      const press = (n = 0) => { if (advancingRef.current && n < 60) { setTimeout(() => press(n + 1), 50); return; } void nextRef.current?.(); };
      press();
    }} />
      )}
      <div className="rs-nav">
        {b.buttons.showBack && (backPossible || (conversational && convoIndex > 0) || (!conversational && taskHost.pendingBack())) ? (
          <button type="button" data-testid="rs-back" data-rs-button="back" className={`rs-btn secondary ${b.buttons.style}`} onClick={conversational ? convoBack : () => { if (taskHost.back()) return; handleBack(); }}>
            {b.buttons.backLabel}
          </button>
        ) : <span />}
        <button
          type="button"
          data-testid="rs-next"
          data-rs-button={pageIndexAmongPages >= totalPages && (!conversational || convoIndex >= pageQuestions.length - 1) && (conversational || !taskHost.pendingForward()) ? "submit" : "next"}
          className={`rs-btn ${b.buttons.style}`}
          /* the ref above is what actually prevents the second submit; this
             is so the respondent can see why the button stopped responding —
             and a clip that must be watched first holds it too */
          disabled={advancing || mediaGate.held || waitNext}
          aria-busy={advancing || undefined}
          aria-describedby={waitNext ? "rs-min-wait" : undefined}
          onClick={conversational ? convoNext : () => { if (taskHost.forward()) return; void handleNext(); }}
        >
          {pageIndexAmongPages >= totalPages && (!conversational || convoIndex >= pageQuestions.length - 1) && (conversational || !taskHost.pendingForward()) ? b.buttons.submitLabel : b.buttons.nextLabel}
        </button>
      </div>
    </>
  );

  /*
   * THE SURVEY'S UX (schema `ux`): the shell names the survey, the block and
   * the page it is showing, so the compiled styles can only reach this survey
   * and a style for "Block 3" or "page 2" applies exactly there. A survey
   * with no UX configuration renders no layer at all.
   */
  const hasUx = !!uxDef.ux && (uxDef.ux.styles.length + uxDef.ux.animations.length + uxDef.ux.behaviors.length) > 0;
  const uxBlockId = hasUx && pageStep ? (listBlocks(def.flow as unknown[]).find((bl) => bl.pages.some((pg) => pg.node.id === pageStep.pageId))?.id ?? pageStep.pageId) : undefined;
  const uxValues: Record<string, unknown> = {};
  if (hasUx && pageStep) for (const q of shownQuestions) uxValues[q.id] = state.answers[answerKey(q.id, pageStep.loop ?? null)];
  /* SE-03 (S1a): loop-aware — every answer as seen from the page's iteration (loop-local first, then the enclosing ones, then the survey-level key), not the bare key */
  const uxAll: Record<string, unknown> | undefined = hasUx && uxDef.ux!.behaviors.some((bh) => bh.script) ? Object.fromEntries(def.questions.map((q) => [q.id, lookupAnswer(state.answers, q.id, pageStep?.loop ?? null)])) : undefined;
  /*
   * S1a — THE SCRIPT WRITE CHANNEL. `rs.setAnswer` / `setEmbedded` / `setCalc` / `flag` from a sandboxed script are
   * requests; the engine decides (scope, response model, size) and an accepted write takes the respondent's own
   * path: setAnswer → punch cascade (inside applyScriptWrite), then what onChange does next — prune selections the
   * change took off the screen, the page's on_change logic scripts, a re-render. Recorded in state.scriptWrites.
   */
  const onScriptWrite = (write: ScriptWrite, script: { id: string; target: UxTarget }): { ok: boolean; reason?: string } => {
    if (!pageStep || ended) return { ok: false, reason: "the survey is not on a page" };
    const t = script.target;
    const scope = t.questionId ? { kind: "question" as const, questionId: t.questionId } : t.pageId ? { kind: "page" as const, pageId: t.pageId } : t.blockId ? { kind: "block" as const, blockId: t.blockId } : { kind: "survey" as const };
    const r = applyScriptWrite(def, state, write, { scriptId: script.id, scope, shown: shownQuestions.map((q) => q.id), loop: pageStep.loop ?? null, pageQuestions: questions, quotaCounts: counts, page: pageStep.pageId });
    if (!r.ok) return r;
    if (write.kind === "answer") {
      pruneHiddenSelections(def, questions, ctx, pageStep.loop ?? null);
      const q = getQuestionByCodeOrVar(def, write.ref);
      if (q) scheduleOnChange(q.id);
    }
    force();
    return r;
  };
  /*
   * S1b — A LOGIC SCRIPT'S WRITE, through the same engine channel as a sandboxed UX script's, with the script's
   * DECLARED scope (`logicScriptScope`: survey / page / question). An answer write then prunes what it took off the
   * screen; it does not run on_change scripts (a logic script's set never did). The caller re-renders.
   */
  const applyLogicWrite = (write: ScriptWrite, script: PreparedLogicScript): ScriptWriteResult => {
    /* the page the write is made from, so Back can take it back (backClear.ts); the survey-level on_load has none */
    const r = applyScriptWrite(def, state, write, { scriptId: script.id, scope: logicScriptScope(script), shown: pageStep ? shownQuestions.map((q) => q.id) : [], loop: pageStep?.loop ?? null, pageQuestions: questions, quotaCounts: counts, page: pageStep?.pageId ?? null });
    if (r.ok && write.kind === "answer" && pageStep) pruneHiddenSelections(def, questions, ctx, pageStep.loop ?? null);
    return r;
  };
  logicWriteRef.current = applyLogicWrite;
  /** the page's on_change scripts for one question — legacy: at once on the page; S1b: debounced, in the frame */
  const runOnChange = async (qid: string) => {
    if (!pageStep) return;
    const scopeRef = [qid, pageStep.pageId.split("@")[0]!];
    if (LEGACY_SCRIPTS) {
      const r = runScripts(def, state, "on_change", { scopeRef, loop: pageStep.loop });
      if (r.logs.length) setLogs((l) => [...l, ...r.logs]);
      return;
    }
    const o = await runLogicEvent(def, state, "on_change", { scopeRef, loop: pageStep.loop ?? null, runner: logicFrame(logicKey), apply: applyLogicWrite, timeoutMs: LOGIC_RUN_TIMEOUT_MS });
    noteLogic(o);
    if (o.ran || o.logs.length) force();
  };
  onChangeRunRef.current = runOnChange;
  function scheduleOnChange(qid: string) {
    if (LEGACY_SCRIPTS) { void runOnChange(qid); return; }
    // only when the page has an on_change script that could hear it: no frame for a page without logic scripts
    const pid = pageStep?.pageId.split("@")[0];
    if (!def.scripts.some((x) => x.enabled && x.event === "on_change" && (x.scope === "survey" || x.ref === qid || x.ref === pid))) return;
    onChangeRef.current?.schedule(qid);
  }
  const shell = (
    <div ref={shellRef} className={`rs-shell rs-${b.layout.cardStyle} ${widthModeClass(b)} ${brandingClasses(b, { pageBackground: true })}`} style={brandingVars(b) as React.CSSProperties} dir={dir} lang={locale} data-language={lang}
      {...(hasUx ? { "data-rs-ux": def.meta.id, "data-rs-block": uxBlockId, "data-rs-page": pageStep?.pageId } : {})}
      {...(b.responsive ? { "data-rs-theme": def.meta.id } : {})}>
      {b.responsive && <style data-rs-theme-css="" dangerouslySetInnerHTML={{ __html: brandingResponsiveCss(b, `.rs-shell[data-rs-theme="${def.meta.id.replace(/["\\]/g, "")}"]`) }} />}
      {hasUx && !ended && (
        <UxLayer def={uxDef} rootRef={shellRef} values={uxValues} allValues={uxAll} state={state} language={lang}
          shown={pageStep ? shownQuestions.map((q) => q.id) : []}
          pageKey={`${state.stepIndex}|${pageStep ? answerKey(pageStep.pageId, pageStep.loop ?? null) : "end"}|${conversational ? convoIndex : ""}`}
          blockId={uxBlockId} pageId={pageStep?.pageId} pageIndex={pageIndexAmongPages}
          onLog={mode === "live" ? undefined : (line) => setLogs((l) => [...l, line])}
          onNavigate={(target, as) => jumpTo(target, as, "script")}
          onScriptWrite={onScriptWrite} lifecycleRef={lifecycleRef} onScriptIssue={noteIssue}
          timing={() => timingSnapshot(telemetryRef.current?.data, (id) => def.questions.find((q) => q.id === id)?.code)} />
      )}
      {/* S5a (GA-06/07): points HUD + the native badge popup — reads POINTS / LEVEL_NAME / BADGES the engine computes */}
      {def.gamification && !ended && <GamificationHud def={def} state={state} rootRef={shellRef} tick={state.calculated.POINTS} />}
      {showLanguageSelector && !ended && (
        <div className="rs-language" data-testid="rs-language-bar">
          <label>
            <span className="rs-language-label">{uiText(ui, "language")}</span>
            <select className="rs-language-select" data-testid="rs-language" value={lang} onChange={(e) => chooseLanguage(e.target.value)} aria-label={uiText(ui, "language")}>
              {languageChoices.map((code) => <option key={code} value={code}>{languageName(code, surveyLanguages(sourceDef).find((l) => l.code === code))}</option>)}
            </select>
          </label>
        </div>
      )}
      {/*
        * The first tab stop on any page. Without it, a keyboard respondent
        * on page 7 of a grid tabs through the whole toolbar and progress
        * chrome before reaching a question — every time.
        */}
      <a className="rs-skip" href="#rs-questions" data-testid="rs-skip">{uiText(ui, "skip_to_questions")}</a>
      {b.customCss && <style dangerouslySetInnerHTML={{ __html: b.customCss }} />}
      {(b.logoUrl || b.headerHtml) && (
        <div className={`rs-header ${b.logoPosition}`}>
          {b.headerHtml ? (
            <div dangerouslySetInnerHTML={{ __html: resolveAuthorHtml(b.headerHtml, ctx) }} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            b.logoUrl && <SafeImage src={b.logoUrl} alt="logo" imageOnly display={b.logoDisplay} />
          )}
        </div>
      )}
      {b.layout.progressBar === "top" && !ended && progressEl}
      {outline.length > 1 && (
        <SectionNav outline={outline} position={def.navigation?.position ?? "top"} note={navNote}
          onJump={(id) => { jumpTo(id, "section", "nav"); }} />
      )}
      {content}
      {/* D20: "bottom" — after the page body (and its Next), before the footer; not sticky (see ProgressIndicator) */}
      {b.layout.progressBar === "bottom" && !ended && progressEl}
      {b.footerHtml && (
        <div className="rs-footer" dangerouslySetInnerHTML={{ __html: resolveAuthorHtml(b.footerHtml, ctx) }} />
      )}
      {def.quality?.enabled && def.quality.telemetry?.disclosure && (
        <div className="rs-footer rs-disclosure" data-testid="rs-quality-disclosure">{def.quality.telemetry.disclosure}</div>
      )}
      {mode !== "live" && <div className="rs-testbadge">{mode.toUpperCase()} MODE</div>}
    </div>
  );

  if (!canDebug) return shell;

  /**
   * Preview and test run the REAL runtime — the same engine, flow, validation,
   * logic, quotas and piping a respondent gets. The only additions are this
   * slim toolbar and the optional inspector, so what you test is what ships.
   */
  const toolbar = (
    <div className="rs-toolbar" data-testid="runtime-toolbar" ref={toolbarRef}>
      <span className="rs-toolbar-mode">{mode.toUpperCase()}</span>
      {build && (
        <span className="rs-toolbar-build" data-testid="test-build"
          title={build.source === "requested"
            ? "The exact version the Studio saved when you clicked Test Survey"
            : build.source === "draft"
              ? `The latest autosaved draft${build.draftUpdatedAt ? ` (saved ${new Date(build.draftUpdatedAt).toLocaleTimeString()})` : ""} — not yet cut as a version`
              : "The survey's current saved version"}>
          {build.version === "draft" ? "draft" : `v${build.version}`}
          {build.revision != null && ` · rev ${build.revision}`}
          {build.source === "draft" && " · autosaved"}
        </span>
      )}
      {updateAvailable != null && (
        <button className="rs-toolbar-update" data-testid="build-update"
          onClick={() => window.location.reload()}
          title={`The Studio has saved newer work (revision ${updateAvailable}). Reloading picks it up and returns you to the page you were on.`}>
          ↻ Studio changes available — apply
        </button>
      )}
      {blockIndex > 0 && (
        <span className="rs-toolbar-pos" data-testid="block-position">
          {blockName ? `${blockName} · ` : ""}Page {blockIndex} of {Math.max(blockSteps.length, 1)}
        </span>
      )}
      <span className="rs-toolbar-gap" />
      <div className="rs-devicebar">
        {(["desktop", "tablet", "mobile"] as const).map((d) => (
          <button key={d} className={device === d ? "on" : ""} onClick={() => setDevice(d)}
            title={`Preview at ${d} width`} aria-label={`${d} viewport`}>
            {d === "desktop" ? "🖥 Desktop" : d === "tablet" ? "▭ Tablet" : "📱 Mobile"}
          </button>
        ))}
      </div>
      <button className={`rs-debug-toggle ${debug ? "on" : ""}`} data-testid="debug-toggle"
        onClick={() => setDebug((v) => !v)}
        title="Show how the engine is evaluating this page">
        {debug ? "✕ Hide debug" : "🐞 Debug"}
      </button>
    </div>
  );

  const body = (
    <div className={device !== "desktop" ? `rs-viewport ${device}` : undefined}>{shell}</div>
  );

  return (
    <>
      {toolbar}
      {showInspector && snap ? (
        <div className="rs-with-inspector">
          <div>{body}</div>
          <Inspector snap={snap} logs={logs} />
        </div>
      ) : (
        body
      )}
    </>
  );
}


/** S4b: the per-question fieldset of a timed page — present for the page's lifetime (so the question never remounts), `disabled` when locked */
function TimerLock({ on, locked, qid, children }: { on: boolean; locked: boolean; qid: string; children: React.ReactNode }) {
  if (!on) return <>{children}</>;
  return (
    <fieldset disabled={locked} className="rs-timer-lock" data-testid="rs-timer-lock" data-qid-lock={qid} data-locked={locked ? "true" : "false"}
      style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
      {children}
    </fieldset>
  );
}
