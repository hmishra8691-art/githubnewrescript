"use client";
import { ACCEPTED_FILES } from "@/lib/peopleIntakeCore";
import { describeFailure } from "@/lib/copilot/failure";
import React from "react";
import type { Condition, SurveyDefinition } from "@rescript/schema";
import { variantRegistry } from "@rescript/schema";
import {
  buildDependencyIndex, objectStatus, applyLogicProposal, proposalTargets, formatCondition, nextQuestionNaming,
  interpretRequest, interpretQualRequest, interpretOpsRequest, PORTAL_TEMPLATES, DEFER_TO_GRAMMAR, SCRIPT_QUESTION_REASON, explainScripts, diffSurveys,
  type ObjectKey,
  type SurveyAction,
} from "@rescript/engine";
import { useStudio, uid } from "../studio/store";
import { useSelection } from "../studio/SelectionContext";
import { useCommands } from "../studio/CommandContext";
import { createFromVariant } from "../studio/VariantPicker";
import { loadScriptHealthSummary } from "../studio/ScriptHealth";
import { Inspector } from "../architect/Inspector";
import { Icon } from "../ui/Icon";
import { parseIntent, EXAMPLES } from "../../lib/intelligent/grammar";
import { planProposal, type Proposal, type Intent } from "../../lib/intelligent/proposal";
import { surveyContext } from "../../lib/intelligent/context";
import { coerceIntent } from "../../lib/intelligent/ai";
import { languageName, type HeardTranscript } from "../../lib/intelligent/voice";
import { useVoiceInput } from "../../lib/useVoiceInput";
import { importRequest, importReviewAnswer, codeFromTitle } from "../../lib/import/chat";
import { ImportCard, ImportHistory, ReviewCard, type ImportJob, type ReviewEntry, type ReviewScript } from "./ImportCard";
import type { QuotaImportNote } from "./copilot/QuotasTab";
import { useCopilot, type CopilotEntry } from "./copilot/useCopilot";
import { applyIntent, undoIntent } from "../../lib/copilot/spoken";
import { CopilotCard, SaveFailed } from "./copilot/CopilotCard";
import { CopilotPanel } from "./copilot/CopilotPanel";
import { TaskStrip } from "./TaskStrip";
import { researchRequest } from "../../lib/intelligent/researchRequest";
import { methodProjectAnswer, methodProjectRequest, runMethodProject } from "../../lib/intelligent/methodProjectRequest";
import { coverageAnswer, coverageRequest, coverSurvey, pretestAnswer, pretestRequest, pretestSurvey, setPendingSimulation, specialistAnswer, specialistRequest, specialistReview, simulationAnswer, simulationRequest } from "../../lib/intelligent/simulationRequest";
import { runSimulation } from "@rescript/templates";
import { methodologyAnswer, methodologyQuestion, setPendingMethodology } from "../../lib/intelligent/methodologyRequest";
import { trackerAnswer, trackerQuestion } from "../../lib/intelligent/trackerRequest";
import { designRequestAnswer, designRequestQuestion, setPendingDesignRequest } from "../../lib/intelligent/designRequest";
import { readDesignRequest, recommendDesign } from "@rescript/designs";
import { trackerSession } from "../../lib/tracker/session";
import { INTELLIGENT_INPUT_EVENT, takePendingIntelligentInput } from "../../lib/intelligent/pendingInput";
import { runScriptCheck, scriptStatusAnswer, scriptStatusQuestion } from "../../lib/scripts/scriptCheck";
import type { ClientTask } from "@/lib/copilot/taskStore";
import { StructurePane } from "./copilot/StructurePane";
import { paneLayout, splitterKey, readPaneWidths, PANE_LIMITS } from "../../lib/intelligent/paneLayout";
import { proposalCounts, changeRecordOf } from "../../lib/copilot/client";
import { appliedKicker, changeNumber, type SaveView } from "../../lib/copilot/history";

/**
 * INTELLIGENT — describe the change; review it; apply it.
 *
 *   ┌──────────────────────────────────────────────┬─────────────────┐
 *   │ "Show Q5 only when Q3 = Yes and Q4 > 2"      │ INSPECTOR       │
 *   │                                              │ (the object the │
 *   │ PROPOSED CHANGE                              │  proposal is    │
 *   │  Show Q5 only when (Q3 is “Yes” AND Q4 > 2)  │  about — how it │
 *   │  Q3 = Yes AND Q4 > 2          [structure]    │  is wired now)  │
 *   │  [Review Logic]  [Cancel]  [Apply]           │                 │
 *   └──────────────────────────────────────────────┴─────────────────┘
 *
 * This is an assistant over the same engine the other four modes use, not
 * a fifth way to store logic. A sentence is read by the ENGINE first
 * (`interpretRequest`: actions, an answer from the survey's graph, a choice,
 * or a precise refusal — no model call); what it hands on goes to the
 * copilot, or — for explain, diagnose and screening, and with no model — to
 * the grammar, whose INTENT becomes a PROPOSAL against
 * the real survey (lib/intelligent/proposal.ts — the condition is parsed by
 * the expression editor's parser, the changes are validated by the engine),
 * and the proposal is SHOWN. Nothing is written until Apply, and Apply is
 * one labelled, undoable `store.update` that calls `applyLogicProposal` —
 * the same path a click in the Logic panel takes — run on a CLONE first, so
 * a proposal the engine refuses at Apply (it went stale) writes nothing,
 * takes no undo step and leaves the editor clean (the audit's R20).
 *
 * Read-only questions ("what depends on Q3?") are answered from the
 * dependency index and never produce an Apply button at all.
 *
 * SUPER INTELLIGENT IMPORT (the import brief). A questionnaire file —
 * attached with the paperclip, dropped on the conversation, or asked for
 * ("import this file") — becomes an IMPORT turn: estimate, preview, then
 * Create project or Add to this survey (ImportCard). "What could not be
 * migrated?" answers from the survey's own import record, with the custom
 * code the import kept (disabled) offered for Deep analysis — whose reading
 * comes back as an ordinary proposal, reviewed and applied like any other.
 *
 * THE COPILOT (the AI research + survey-programming brief). With a language
 * model configured, what the researcher types or says goes to the copilot
 * (/api/copilot/turn): it reasons about the research — objective,
 * hypotheses, variables — and programs the survey through the engine's
 * controlled action layer. Its proposal is shown whole (the Changes panel:
 * what is created, modified, removed, before/after) and applied as ONE
 * undoable edit, recorded in the AI change history. Research documents
 * attach to the project and are read a few relevant passages at a time.
 * The model is asked only for what the engine cannot do deterministically
 * (generation from a brief, rewording, translation text, research synthesis,
 * narrative findings, phrasing the engine does not parse). The grammar stays
 * for explain, diagnose and screening, and for the shapes it knows when no
 * model is configured or the model's answer is unusable.
 *
 *   ┌──────────┬──────────────────────────────┬────────────────────────┐
 *   │ SURVEY   │ conversation                 │ Changes · Review ·     │
 *   │ blocks,  │  (copilot cards, proposals,  │ Research · History ·   │
 *   │ questions│   imports)                   │ Inspector              │
 *   └──────────┴──────────────────────────────┴────────────────────────┘
 */

interface Turn {
  id: string;
  text: string;
  proposal: Proposal;
  /** applied / cancelled / open */
  state: "open" | "applied" | "cancelled";
  reviewing?: boolean;
  /** when the sentence was spoken: what was heard, and how it was read (§18–§20) */
  heard?: HeardTranscript;
  /** its entry in the operation history (the AI change number and the save live there) */
  opKey?: string;
}

interface ImportTurn { id: string; kind: "import"; job: ImportJob }
interface ReviewTurn { id: string; kind: "review"; text: string; entry: ReviewEntry }
type Entry = Turn | ImportTurn | ReviewTurn | CopilotEntry;
const isProposalTurn = (e: Entry): e is Turn => !("kind" in e);
/** the files behind import turns — kept out of the turn objects, which stay plain data */
const importFiles = new Map<string, File>();

/**
 * The conversation outlives the component. Switching to Grid to look at
 * something and coming back must not wipe what was proposed — §9 says the
 * switch feels magical, and a vanished history is the opposite. Kept per
 * survey for the life of the page, never persisted: proposals are about
 * the survey as it was when they were made.
 */
const sessions = new Map<string, Entry[]>();
/** whether /api/ai/logic answered (true), refused (false) or has not been asked yet — for the page's lifetime */
let aiKnown: boolean | null = null;
/* /api/ai/transcribe's availability is kept by the shared microphone hook (lib/useVoiceInput) */

const PREFS_KEY = "rescript.intelligent";
/** the side panes' remembered widths (#19): localStorage, read defensively — a private window starts from the defaults */
function loadPrefs(): { inspector: number; structure: number } {
  let raw: string | null = null;
  try { raw = typeof window !== "undefined" ? window.localStorage.getItem(PREFS_KEY) : null; } catch { /* fine */ }
  return readPaneWidths(raw);
}

/** a layout effect in the browser (before paint), a plain effect on the server (where neither runs) — no SSR warning */
const useIsoLayoutEffect = typeof window !== "undefined" ? React.useLayoutEffect : React.useEffect;

/*
 * THE DURABLE TASK, READ BACK (§10, 2026-10-25).
 *
 * The execution panel was written to take a task as a prop and nothing
 * supplied one, so a reload — let alone a reload on another device — showed
 * nothing, which is exactly what §10 asked for. This polls
 * /api/copilot/task while a build is running and hands the panel its rows.
 *
 * Deliberately undemanding: it polls only while the copilot is busy, it
 * never throws into the view (a failure just means no panel), and it stops
 * on unmount. Nothing here is the source of truth for the generation — that
 * is still the copilot's own state; this is the server's record of it,
 * shown so the researcher can see it survives the page.
 */
function useDurableTask(surveyId: string, active: boolean): { task: ClientTask | null; durable: boolean } {
  const [state, setState] = React.useState<{ task: ClientTask | null; durable: boolean }>({ task: null, durable: false });
  React.useEffect(() => {
    if (!surveyId) return;
    let live = true;
    const read = async () => {
      try {
        const r = await fetch(`/api/copilot/task?surveyId=${encodeURIComponent(surveyId)}`, { cache: "no-store" });
        if (!r.ok) return;
        const d = await r.json() as { task: ClientTask | null; durable?: boolean };
        if (live) setState({ task: d.task ?? null, durable: d.durable === true });
      } catch { /* the panel simply has nothing to show */ }
    };
    void read();
    if (!active) return () => { live = false; };
    const t = setInterval(() => void read(), 4000);
    return () => { live = false; clearInterval(t); };
  }, [surveyId, active]);
  return state;
}

/** the research planners: their result is data shown in the card, not changes to review */
const RESEARCH_PLANNERS = new Set(["analysis", "report", "decision"]);
/** larger pieces of work Intelligent mode plans and runs as steps — each one a sentence the researcher can edit */
const WELCOME_TASKS: { label: string; text: string }[] = [
  { label: "Rework questions", text: "Make every question in the survey shorter and more neutral" },
  { label: "Translate", text: "Translate the whole survey into French" },
  { label: "Build a scored exam", text: "Create a 25 question exam with an answer key on " },
  { label: "Run the analysis plan", text: "Run the analysis plan" },
  { label: "Draft the findings report", text: "Draft the findings report for a client audience" },
  { label: "Recommend next steps", text: "Recommend next steps from the findings" },
];

const OPS_TEMPLATES = PORTAL_TEMPLATES.map((t) => ({ id: t.id, name: t.name }));

export function IntelligentView() {
  const s = useStudio();
  const sel = useSelection();
  const cmd = useCommands();

  const deferredDef = React.useDeferredValue(s.def);
  const status = React.useMemo(() => objectStatus(deferredDef), [deferredDef]);
  const index = React.useMemo(() => buildDependencyIndex(deferredDef), [deferredDef]);
  const primary = (sel?.primary ?? (s.selectedQuestionId ? `question:${s.selectedQuestionId}` : null)) as ObjectKey | null;

  const [text, setText] = React.useState("");
  /* a sentence handed over by Help's "Send to Intelligent Mode" (2026-11-09): it lands in the input, unsent */
  React.useEffect(() => {
    const take = () => { const p = takePendingIntelligentInput(); if (p) { setText(p); inputRef.current?.focus(); } };
    take();
    window.addEventListener(INTELLIGENT_INPUT_EVENT, take);
    return () => window.removeEventListener(INTELLIGENT_INPUT_EVENT, take);
  }, []);
  const [turns, setTurns] = React.useState<Entry[]>(() => sessions.get(s.surveyDbId) ?? []);
  React.useEffect(() => { sessions.set(s.surveyDbId, turns); }, [turns, s.surveyDbId]);
  const [busy, setBusy] = React.useState(false);
  /** null = unknown yet; false = 501 or no session; true = the route answered */
  const [aiAvailable, setAiAvailableState] = React.useState<boolean | null>(aiKnown);
  const setAiAvailable = React.useCallback((v: boolean) => { aiKnown = v; setAiAvailableState(v); }, []);
  /* the first render matches the server's (defaults, 1440 px); the remembered widths and the measured width
     arrive in a layout effect before the first paint — no hydration mismatch, no visible jump */
  const [prefs, setPrefs] = React.useState(() => readPaneWidths(null));
  const prefsLoaded = React.useRef(false);
  useIsoLayoutEffect(() => { setPrefs(loadPrefs()); prefsLoaded.current = true; }, []);
  const [showInspector, setShowInspector] = React.useState(true);
  const [showStructure, setShowStructure] = React.useState(true);
  /*
   * ADAPTIVE PANES (#19): the workspace's width decides whether each open side pane is docked, a rail or
   * (pressed) a drawer over the conversation — the conversation keeps at least 600 px. `drawer` is the
   * pane open as an overlay.
   */
  const rootRef = React.useRef<HTMLDivElement>(null);
  const [rootWidth, setRootWidth] = React.useState<number>(1440);
  const [drawer, setDrawer] = React.useState<"structure" | "inspector" | null>(null);
  useIsoLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => setRootWidth(Math.round(el.getBoundingClientRect().width));
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener("resize", measure);
    return () => { ro?.disconnect(); window.removeEventListener("resize", measure); };
  }, []);
  const layout = paneLayout({ width: rootWidth, structure: { open: showStructure, width: prefs.structure }, inspector: { open: showInspector, width: prefs.inspector } });
  /* asking for the inspector (Review, a proposal's changes, research) shows it — as a drawer when it is not docked */
  const layoutRef = React.useRef(layout);
  layoutRef.current = layout;
  const revealInspector = React.useCallback(() => { setShowInspector(true); if (layoutRef.current.inspector !== "docked") setDrawer("inspector"); }, []);
  /* a drawer only for a pane that is not docked; Escape closes it */
  React.useEffect(() => {
    if (drawer === "structure" && layout.structure === "docked") setDrawer(null);
    if (drawer === "inspector" && layout.inspector === "docked") setDrawer(null);
  }, [drawer, layout.structure, layout.inspector]);
  React.useEffect(() => {
    if (!drawer) return;
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === "Escape") setDrawer(null); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawer]);
  const inputRef = React.useRef<HTMLTextAreaElement>(null);
  const logRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => { if (!prefsLoaded.current) return; try { window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* fine */ } }, [prefs]);
  // follow the conversation — but leave the welcome screen at its top
  React.useEffect(() => { if (turns.length) logRef.current?.scrollTo({ top: logRef.current.scrollHeight }); }, [turns.length, busy]);

  const selectedId = primary?.startsWith("question:") ? primary.slice(9) : null;
  const deps = React.useMemo(() => ({
    uid,
    makeQuestion(def: SurveyDefinition, variantId: string) {
      const v = variantRegistry.get(variantId) ?? variantRegistry.get("single_select.radio")!;
      return createFromVariant(v, nextQuestionNaming(def));
    },
    index,
    // "this question", "it", "this block" — the selection is the context (§17)
    selectedId,
  }), [index, selectedId]);

  const selectKey = React.useCallback((key: ObjectKey) => {
    if (sel) sel.dispatch({ type: "select", key });
    else if (key.startsWith("question:")) s.select(key.slice("question:".length));
  }, [sel, s]);

  /* ------------------------------------------------------------ copilot */
  /* §10: the server's own record of the running build, polled while it runs */
  const durableTask = useDurableTask(s.surveyDbId, busy);
  const copilot = useCopilot({
    entries: turns,
    selectedId,
    push: (e) => setTurns((ts) => [...ts, e]),
    patch: (id, p) => setTurns((ts) => ts.map((x) => (x.id === id && "kind" in x && x.kind === "copilot" ? { ...x, ...(typeof p === "function" ? p(x) : p) } : x))),
    patchAll: (fn) => setTurns((ts) => ts.map((x) => { if (!("kind" in x) || x.kind !== "copilot") return x; const p = fn(x); return p ? { ...x, ...p } : x; })),
  });
  /* kept documents and report themes on the copilot's cards (2026-10-18) */
  const documentActions = React.useMemo(() => ({ download: copilot.downloadOutput, regenerate: copilot.regenerateOutput, theme: copilot.themeCardAction, qual: copilot.qualCardAction, cleaning: copilot.cleaningCardAction, ops: copilot.opsCardAction, opsHandOver: copilot.opsHandOver }), [copilot.downloadOutput, copilot.regenerateOutput, copilot.themeCardAction, copilot.qualCardAction, copilot.cleaningCardAction, copilot.opsCardAction, copilot.opsHandOver]);
  const [applyNote, setApplyNote] = React.useState<string | null>(null);
  const applyCopilot = React.useCallback(async () => {
    // what the change is about — the first question it adds, else the first it modifies — becomes the selection once applied, as a grammar Apply always did
    const st = copilot.state;
    const focus = st ? (st.diff.questionsAdded[0]?.id ?? st.diff.questionsModified[0]?.id ?? null) : null;
    const r = await copilot.apply(() => { if (focus) selectKey(`question:${focus}` as ObjectKey); });
    setApplyNote(r.ok ? null : r.reason ?? null);
    if (r.ok) toastApplied(s, r.n ?? null, r.save, r.message);
    else if (r.reason) s.toast(r.reason, "err");
    return r;
  }, [copilot, s, selectKey]);
  const selectQuestion = React.useCallback((id: string) => selectKey(`question:${id}` as ObjectKey), [selectKey]);
  /*
   * THE RESEARCHER picked a question — in the survey pane or a link in the
   * conversation. With no proposal open, the panel turns to the Inspector,
   * where that question's actions and dependencies are (the audit's R15:
   * the tab never followed the selection, so the dependency view went
   * unseen). An open proposal keeps the Changes tab: the review is what is
   * being read. Selections the Studio makes itself (after Apply, an engine
   * proposal's target) go through `selectQuestion` and move no tab.
   */
  const pickQuestion = React.useCallback((id: string) => {
    selectQuestion(id);
    if (!copilot.proposal) copilot.setTab("inspector");
  }, [selectQuestion, copilot]);
  /* a context-action template goes in the input box, the caret at its end, for the researcher to finish */
  const writeTemplate = React.useCallback((sentence: string) => {
    setText(sentence);
    window.requestAnimationFrame(() => { const el = inputRef.current; if (el) { el.focus(); el.setSelectionRange(sentence.length, sentence.length); } });
  }, []);

  /* ---------------------------------------------------------------- ask */
  const ask = React.useCallback(async (sentence: string, heard?: HeardTranscript) => {
    const t = sentence.trim();
    if (!t || busy) return;
    /* a sentence about the study's PEOPLE ("upload this file and create their accounts") is not a questionnaire import:
       it is read first, so "upload this file" does not open the import dialog (the request itself is handled below) */
    const opsReq = interpretOpsRequest(t, { hasFile: !!copilot.peopleFile, lists: copilot.opsLists, templates: OPS_TEMPLATES });
    const imp = opsReq ? null : importRequest(t);
    if (imp === "pick") { setText(""); fileRef.current?.click(); return; }
    if (imp === "report") { setText(""); showReview(t); return; }
    setBusy(true);
    setText("");
    /*
     * WHO ANSWERS — THE ENGINE FIRST. The Studio's own engine reads the
     * sentence against the survey: an edit it can resolve ("if Q7 is No, skip
     * Q8 through Q12", "randomize these options but keep None last", "mask
     * the brands selected in Q5 from Q10") becomes actions, checked by the
     * logic engine and shown for review; a question about the survey ("what
     * will break if I delete Q15?", "which questions are untranslated?") is
     * answered from its graph; an ambiguity becomes a choice; an impossible
     * request a precise refusal with the fix. None of that calls a model.
     * The language model is asked only for what the engine hands on —
     * generation from a brief, rewording, translation text, research
     * synthesis, narrative findings, phrasing it does not parse — and the
     * engine's "defer to the grammar" goes to the grammar's read-only
     * answers (explain, diagnose, screening) without a model either.
     */
    /*
     * SAID, NOT TYPED INTO A BUTTON (production intents, 2026-10-18): "undo / revert / roll back what you just
     * did" ("reward back कर दो" by voice) is History's undo, and "it is good, apply it" with a proposal open is
     * the Apply button — the Studio's own, no model call. Before, both went to the model: the undo became a
     * refused "Remove the custom code of survey", the "apply" a second, duplicate proposal.
     */
    /*
     * ONE INTELLIGENT SYSTEM (2026-11-08). The research agents the removed AI Agents tab used to start — run the
     * analysis plan, draft the findings report, recommend next steps — start from the same sentence here; the
     * engine picks the planner, the steps run side by side, every check and repair runs as before.
     */
    /*
     * RESEARCH OPERATIONS (2026-11-22): the people of the study and their portal — "upload this file and use it for
     * account creation and invitations", "create accounts for the Wave 1 list", "let respondents see their scores",
     * "where do I answer a privacy request?". The engine reads the sentence (it leaves anything about the
     * questionnaire alone); the card previews from the platform's own routes and acts only on Confirm.
     */
    if (opsReq) {
      await copilot.opsRequest(t, opsReq, heard);
      setBusy(false); inputRef.current?.focus(); return;
    }
    const research = researchRequest(t);
    if (research) {
      await copilot.startResearch(t, research, heard);
      revealInspector();
      setBusy(false); inputRef.current?.focus(); return;
    }
    /*
     * SIMULATED TEST RESPONDENTS (2026-11-09): "generate 100 test responses and test every path" runs through the real
     * engine here, in the browser — nothing saved — and the answer says what broke. The full report (journeys,
     * downloads, saving as TEST data) is waiting in Research tools → Tests.
     */
    /* "did the AI's script run? which scripts are validated?" — the script lifecycle check (2026-11-09, phase 4) */
    if (scriptStatusQuestion(t) && s.def.scripts.length) {
      const run = await runScriptCheck(s.def, s.surveyDbId);
      const a = scriptStatusAnswer(run);
      copilot.local(t, { kind: "answer", category: "debugging", understood: "Check every logic script: generated, executed, validated.", answer: a.answer, sections: a.sections, detected: [{ what: "read as", value: "script status" }, { what: "scripts", value: String(run.check.scripts.length) }] }, heard);
      setBusy(false); inputRef.current?.focus(); return;
    }
    /*
     * "Create a CBC with six attributes, 12 tasks and 3 alternatives" (2026-11-09): when the request still lacks what
     * only the researcher can give (the attribute names, the items) — or it is a custom experimental design, which
     * the Copilot has no action for — the design engine answers with its recommendation and opens Design Generators
     * on the request. A complete request goes on to the Copilot, which builds it as a proposal (create_conjoint /
     * create_maxdiff) for approval.
     */
    if (designRequestQuestion(t)) {
      const rec = recommendDesign(readDesignRequest(t));
      if (rec.questions.length || rec.kind === "experiment") {
        setPendingDesignRequest(t);
        const a = designRequestAnswer(t);
        copilot.local(t, { kind: "answer", category: "research_design", understood: `Recommend a ${a.kind} design and open it in Design Generators.`, answer: a.answer, sections: a.sections, detected: [{ what: "read as", value: "design request" }, { what: "method", value: a.kind }] }, heard);
        setBusy(false); inputRef.current?.focus(); return;
      }
    }
    /* "is the change since the last wave real?" — the wave tracker answers from the waves in Results → Wave tracker (2026-11-09) */
    if (trackerQuestion(t)) {
      const a = trackerAnswer(t, trackerSession(s.surveyDbId));
      copilot.local(t, { kind: "answer", category: "analysis", understood: "Compare the tracker's waves: KPIs, significance and sample composition.", answer: a.answer, sections: a.sections, detected: [{ what: "read as", value: "wave tracking" }, { what: "waves", value: String(trackerSession(s.surveyDbId).waves.length) }] }, heard);
      setBusy(false); inputRef.current?.focus(); return;
    }
    /* "which method should I use to …?" — the methodology engine answers; Study design opens with the objective (2026-11-09) */
    /* a whole project of one method, planned or opened for approval (A12): "plan a concept test project. concepts: …" */
    const project = methodProjectRequest(sentence);
    if (project) {
      try {
        const p = runMethodProject(s.def, project);
        const detected = [{ what: "read as", value: `${p.name} project` }, { what: "method", value: p.methodology.name }];
        if (project.mode === "build" && p.ready) {
          const failed = p.checks.filter((c) => !c.passed).map((c) => `${c.label}: not passed. ${c.detail}`);
          copilot.local(t, { kind: "actions", category: "research_design", understood: `Build the ${p.name} project: the research design, the ${p.methodology.name} block, demographics where missing, and the analysis plan (${p.sample.completes} completes).`, actions: p.actions, detected, targets: [], ...(failed.length ? { warnings: failed } : {}) }, heard);
        } else {
          const a = methodProjectAnswer(p, sentence);
          copilot.local(t, { kind: "answer", category: "research_design", understood: `Plan a ${p.name} project end to end.`, answer: a.answer, sections: a.sections, detected }, heard);
        }
      } catch (e) {
        copilot.local(t, { kind: "answer", category: "research_design", understood: "Plan a method project.", answer: `The project could not be planned: ${(e as Error).message}`, sections: [], detected: [] }, heard);
      }
      setBusy(false); inputRef.current?.focus(); return;
    }
    const method = methodologyQuestion(t);
    if (method) {
      setPendingMethodology({ objective: t });
      const a = methodologyAnswer(method);
      copilot.local(t, { kind: "answer", category: "research_design", understood: `Which research methodology fits: ${method.categoryName}`, answer: a.answer, sections: a.sections, detected: [{ what: "category", value: method.categoryName }, { what: "recommended", value: method.recommended.name }] }, heard);
      setBusy(false); inputRef.current?.focus(); return;
    }
    if (specialistRequest(t)) {
      try {
        const r = specialistReview(s.def);
        let stored: string | null = null;
        if (s.surveyDbId) {
          const res = await fetch(`/api/surveys/${encodeURIComponent(s.surveyDbId)}/design-reviews`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ definition: s.def }) }).catch(() => null);
          const j = res ? ((await res.json().catch(() => null)) as { stored?: boolean; why?: string; error?: string } | null) : null;
          stored = j?.stored ? "Kept with the survey's reviews." : `Not kept: ${j?.why ?? j?.error ?? "the server did not answer."}`;
        }
        const a = specialistAnswer(r, stored);
        copilot.local(t, { kind: "answer", category: "testing", understood: "Review the survey as four specialists: methodologist, respondent advocate, programmer, analyst.", answer: a.answer, sections: a.sections, detected: [] }, heard);
      } catch (e) {
        copilot.local(t, { kind: "answer", category: "testing", understood: "Review the survey as four specialists.", answer: `The review could not run: ${(e as Error).message}`, sections: [], detected: [] }, heard);
      }
      setBusy(false); inputRef.current?.focus(); return;
    }
    if (pretestRequest(t)) {
      try {
        const r = pretestSurvey(s.def);
        const a = pretestAnswer(s.def, r);
        copilot.local(t, { kind: "answer", category: "testing", understood: "Pre-test the questionnaire with simulated respondents: ambiguity, burden per route, and leading or double-barreled wording.", answer: a.answer, sections: a.sections, detected: [] }, heard);
      } catch (e) {
        copilot.local(t, { kind: "answer", category: "testing", understood: "Pre-test the questionnaire.", answer: `The pre-test could not run: ${(e as Error).message}`, sections: [], detected: [] }, heard);
      }
      setBusy(false); inputRef.current?.focus(); return;
    }
    if (coverageRequest(t)) {
      try {
        const r = coverSurvey(s.def, { seed: 20261128 });
        const a = coverageAnswer(s.def, r);
        copilot.local(t, { kind: "answer", category: "testing", understood: "Find the smallest set of test respondents that covers every page, condition, branch, skip, ending and quota cell.", answer: a.answer, sections: a.sections, detected: [] }, heard);
      } catch (e) {
        copilot.local(t, { kind: "answer", category: "testing", understood: "Check path coverage.", answer: `Path coverage could not run: ${(e as Error).message}`, sections: [], detected: [] }, heard);
      }
      setBusy(false); inputRef.current?.focus(); return;
    }
    const sim = simulationRequest(t, s.def);
    if (sim) {
      try {
        const report = runSimulation(s.def, sim.config);
        setPendingSimulation({ config: sim.config, report });
        const a = simulationAnswer(s.def, report);
        copilot.local(t, { kind: "answer", category: "testing", understood: sim.understood, answer: `${a.answer} Every respondent's journey, the Excel / CSV downloads and “Save as test data” are in Research tools → Tests.`, sections: a.sections, detected: [{ what: "read as", value: "simulate test respondents" }, { what: "respondents", value: String(sim.config.count) }] }, heard);
      } catch (e) {
        copilot.local(t, { kind: "answer", category: "testing", understood: sim.understood, answer: `The simulation could not run: ${(e as Error).message}`, sections: [], detected: [] }, heard);
      }
      setBusy(false); inputRef.current?.focus(); return;
    }
    if (undoIntent(t)) {
      await copilot.undoLast(t, heard);
      setBusy(false); inputRef.current?.focus(); return;
    }
    if (copilot.proposal && applyIntent(t)) {
      const r = await applyCopilot();
      copilot.local(t, { kind: "answer", category: "survey_editing", understood: "Apply the open proposal.", answer: r.ok ? "Applied the open proposal as it stood in Changes — the same as its Apply button. History has it, with Restore." : `Not applied: ${r.reason ?? "the proposal could not be applied."} Nothing was changed — review it in Changes.`, sections: [], detected: [{ what: "read as", value: "apply the open proposal" }] }, heard);
      setBusy(false); inputRef.current?.focus(); return;
    }
    /* a request about the qualitative DATA (F2 2026-10-22): "summarise the themes", "make a highlight reel of …" — a preview card, run on approval */
    const qualReq = interpretQualRequest(t);
    if (qualReq) {
      await copilot.qualRequest(t, qualReq, heard);
      setBusy(false); inputRef.current?.focus(); return;
    }
    const ids = (sel?.keys ?? []).filter((k) => k.startsWith("question:")).map((k) => k.slice(9));
    const interp = interpretRequest(copilot.working, t, { selectedId, ...(ids.length > 1 ? { selectedIds: ids } : {}) });
    // a question about the data (Phase 4): the engine read it into a query; the answer is on the server's respondent data
    if (interp.kind === "query") {
      await copilot.askData(t, interp, heard);
      setBusy(false); inputRef.current?.focus(); return;
    }
    // a document to produce (Phase 5): the proposal from the design, the findings report or deck from a run — the output route makes the file
    if (interp.kind === "output") {
      await copilot.makeOutput(t, interp, heard);
      setBusy(false); inputRef.current?.focus(); return;
    }
    // a report theme (2026-10-18): the look of the documents and decks, read into a preview — applied only on approval
    if (interp.kind === "theme") {
      await copilot.themeRequest(t, interp, heard);
      setBusy(false); inputRef.current?.focus(); return;
    }
    // a cleaning request (IM6): the batch proposal from the stored quality evidence — applied only on Apply
    if (interp.kind === "cleaning") {
      await copilot.cleaningRequest(t, interp, heard);
      setBusy(false); inputRef.current?.focus(); return;
    }
    // a production-like test (IM3): simulated respondents against the live counts and gates — nothing written
    if (interp.kind === "test") {
      await copilot.runProductionTest(t, interp, heard);
      setBusy(false); inputRef.current?.focus(); return;
    }
    // the research workflow (Phase 6): where the study stands and what comes next — the planner on this survey, the Workflow tab open
    if (interp.kind === "workflow") {
      await copilot.showWorkflow(t, interp, heard);
      setBusy(false); inputRef.current?.focus(); return;
    }
    // a review asked for in a sentence (Phase 7 consolidation): the engine's review is the card and the Review tab; with a model, its reading follows as the Review button's does
    if (interp.kind === "answer" && interp.category === "quality_control" && interp.detected.some((d) => d.what === "review")) {
      copilot.local(t, interp, heard);
      revealInspector();
      if (copilot.available !== false && (copilot.executionMode !== "internal" || copilot.cloudOnce)) await copilot.runReview(t); else copilot.showReview();
      setBusy(false); inputRef.current?.focus(); return;
    }
    if (interp.kind !== "model") {
      copilot.local(t, interp, heard);
      if (interp.kind === "actions") {
        revealInspector();
        // the proposal's target is the selection — the inspector shows how it is wired NOW, and "this question" means it next
        const target = interp.targets.find((id) => s.def.questions.some((q) => q.id === id));
        if (target) selectKey(`question:${target}` as ObjectKey);
      }
      setBusy(false); inputRef.current?.focus(); return;
    }
    const deferred = interp.reason === DEFER_TO_GRAMMAR;
    /*
     * A QUESTION ABOUT A SCRIPT (S2a D10): "debug / why / explain the script on Q5". The copilot gets it, with the
     * script in full and its check (the route builds that) and the field's script health (sent from here). With no
     * model, the engine's own explanation is the answer — never the grammar's "I could not find …".
     */
    const scriptQ = interp.kind === "model" && interp.reason === SCRIPT_QUESTION_REASON;
    if (scriptQ) {
      const health = await loadScriptHealthSummary(s.surveyDbId).catch(() => null);
      const fa = explainScripts(copilot.working, t, { selectedId, health });
      const showLocal = () => copilot.local(t, { kind: "answer", category: "debugging", understood: fa.understood, answer: fa.answer, sections: fa.sections, detected: interp.detected }, heard);
      const noModel = copilot.available === false || (copilot.executionMode === "internal" && !copilot.cloudOnce);
      if (noModel) { showLocal(); setBusy(false); inputRef.current?.focus(); return; }
      const outcome = await copilot.ask(t, heard, undefined, { category: interp.category, reason: interp.reason, detected: interp.detected }, health ? { scriptHealth: health } : undefined);
      if (outcome !== "handled") showLocal();
      setBusy(false); inputRef.current?.focus(); return;
    }
    let modelHadNothing = false;
    const pre = parseIntent(t);
    const readOnlyExact = deferred || (["find", "explain", "diagnose", "screening"].includes(pre.kind) && !planProposal(s.def, pre, "grammar", deps).errors.length);
    /*
     * NO MODEL, BUT SOMETHING THE ENGINE CAN DO (Phase 2). The Studio knows
     * there is no model, and the engine handed the sentence on with what it
     * could do by itself — a standard item for "add a question to measure
     * purchase intent", the objective for "create a research design for …".
     * That is offered as a choice, not a dead end.
     */
    const internal = copilot.executionMode === "internal" && copilot.available !== false;
    if (!readOnlyExact && (copilot.available === false || internal) && interp.kind === "model" && interp.fallback && !deferred) {
      const fb = interp.fallback;
      copilot.local(t, { kind: "clarify", category: interp.category ?? "survey_editing", understood: fb.understood, question: `${internal ? "This project runs in internal mode — nothing is sent to a language model (switch to cloud in the Workflow tab)" : "No language model is configured on this Studio"}, so the copilot cannot write this. ${fb.question}`, choices: fb.choices, detected: interp.detected }, heard);
      setBusy(false); inputRef.current?.focus(); return;
    }
    if (!readOnlyExact && copilot.available !== false) {
      // the model's turn carries what the engine read; a failed turn says its cause on the card (Phase 1). "empty" — the model
      // had nothing usable — goes on to the grammar: a reading it has replaces the failed turn; none, and the failed turn stands.
      const outcome = await copilot.ask(t, heard, undefined, deferred ? undefined : { category: interp.category, reason: interp.reason, detected: interp.detected, ...(interp.fallback ? { fallback: interp.fallback } : {}) });
      if (outcome === "handled") { setBusy(false); inputRef.current?.focus(); return; }
      if (outcome === "unavailable" && !deferred) { setBusy(false); inputRef.current?.focus(); return; }
      modelHadNothing = outcome === "empty";
      // the model had nothing, and the engine knows what it can do instead: the failed card offers it — the grammar's guess at a sentence the engine declined to read is not better
      if (modelHadNothing && interp.kind === "model" && interp.fallback) { setBusy(false); inputRef.current?.focus(); return; }
    }
    const selectedLabel = primary?.startsWith("question:") ? (s.def.questions.find((q) => q.id === primary.slice(9))?.code ?? null) : null;
    let intent: Intent = parseIntent(t);
    let source: Proposal["source"] = "grammar";
    let plan = planProposal(s.def, intent, source, deps);
    // the grammar did not understand, or understood but could not find the object: ask the model, if there is one
    // the grammar did not understand, could not find the object, or read a condition the parser rejects: the model may know better (§17)
    // the model had nothing usable and the grammar cannot read it either: the failed turn — the cause, the next step, what the
    // engine read — is the answer; the grammar's "could not read this" would only say it twice
    if (modelHadNothing && intent.kind === "unknown") { setBusy(false); inputRef.current?.focus(); return; }
    const askModel = intent.kind === "unknown" || plan.errors.some((e) => /could not find/.test(e)) || (plan.expression?.errors.length ?? 0) > 0;
    // the older single-intent model route is asked only when there is no copilot: one sentence, one model call at most
    if (askModel && aiAvailable !== false && copilot.available === false) {
      try {
        const r = await fetch("/api/ai/logic", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ surveyId: s.surveyDbId, text: t, context: surveyContext(s.def, { selectedId: primary?.startsWith("question:") ? primary.slice(9) : null }), selected: selectedLabel }),
        });
        if (r.status === 501 || r.status === 401 || r.status === 403) setAiAvailable(false);
        else if (r.ok) {
          setAiAvailable(true);
          const d = await r.json().catch(() => null) as { intent?: unknown } | null;
          const ai = coerceIntent(d?.intent);
          if (ai && ai.kind !== "unknown") {
            const p2 = planProposal(s.def, ai, "ai", deps);
            // prefer the model's reading when it produced something the survey accepts
            if (!p2.errors.length || plan.errors.length) { intent = ai; source = "ai"; plan = p2; }
          } else if (ai?.kind === "unknown" && intent.kind === "unknown") {
            plan = { ...plan, errors: [ai.reason] };
          }
        }
      } catch { /* offline: the grammar's answer stands */ }
    }
    /*
     * NO MODEL, AND THE ENGINE COULD NOT READ IT (Phase 1). The grammar's
     * "I did not understand that" said the Studio cannot read English; the
     * truth is that this Studio has no language model and the engine reads
     * instructions that name their objects. Say that, with what the engine
     * detected and the examples it does read.
     */
    if (intent.kind === "unknown" && !deferred && copilot.available === false) {
      const f = describeFailure("not_configured");
      const read = [interp.category ? `request type: ${interp.category.replace(/_/g, " ")}` : "", ...interp.detected.map((d) => `${d.what}: ${d.value}`)].filter(Boolean);
      plan = { ...plan, errors: [`${f.message} ${f.next.join(" ")}${read.length ? ` What the engine read — ${read.join("; ")}.` : ""}`] };
    }
    // spoken in another language, with nothing to read it into English: say so, rather than "not understood"
    if (heard && heard.language !== "en" && heard.language !== "und" && !heard.english && intent.kind === "unknown") {
      plan = { ...plan, errors: [`I heard this in ${languageName(heard.language)}, but no language model is configured on this Studio to read it into English. Say it in English, or type it.`] };
    }
    /* the grammar's reading is in the history too: proposed, answered, or failed with why */
    const opKey = copilot.recordOp({
      prompt: t, source: source === "ai" ? "model" : "grammar", intent: { kind: intent.kind, ...(source === "ai" ? { reader: "model" } : {}), engine: deferred ? "grammar" : "model", ...(interp.category ? { engineCategory: interp.category } : {}), ...(selectedId ? { selected: selectedId } : {}) },
      status: plan.errors.length ? "failed" : plan.readOnly ? "answered" : "proposed",
      proposed: plan.readOnly ? [] : plan.descriptions.map((description) => ({ description })), targets: proposalTargets(plan.changes), warnings: plan.warnings,
      statusDetail: (plan.errors.join(" ") || plan.summary || "").slice(0, 2000) || null,
      ...(source === "ai" ? { apiCalls: [{ route: "/api/ai/logic", charge: 0 }] } : {}),
    });
    setTurns((ts) => {
      // the model had nothing usable and the grammar has an answer: show the answer, not the empty turn
      const lastEntry = ts[ts.length - 1];
      const drop = lastEntry && "kind" in lastEntry && lastEntry.kind === "copilot" && (lastEntry.status === "empty" || (lastEntry.status === "failed" && lastEntry.failure?.code === "unusable")) && lastEntry.text === t && !plan.errors.length ? lastEntry.id : null;
      return [...ts.filter((x) => x.id !== drop), { id: uid("turn"), text: t, proposal: plan, state: plan.readOnly ? "applied" : "open", opKey, ...(heard ? { heard } : {}) }];
    });
    if (plan.targetKey) selectKey(plan.targetKey);
    setBusy(false);
    inputRef.current?.focus();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, primary, s.def, s.surveyDbId, deps, aiAvailable, selectKey, copilot, sel, selectedId, applyCopilot]);

  /* -------------------------------------------------------------- apply */
  /*
   * THE GRAMMAR'S APPLY — on a clone first. `applyLogicProposal` checks the
   * whole proposal and then applies it change by change; run on the store's
   * draft, a refusal still left an undo step and an editor marked unsaved,
   * and a refusal mid-batch (a rename) left half of it written (the audit's
   * R20). Run on a copy, a refused proposal touches nothing: the error is
   * shown, the history records it as failed, the undo label is unchanged.
   * Only a proposal that applied cleanly is written — one labelled `replace`
   * — and recorded like the copilot's: applied, numbered, saved or not.
   */
  const apply = React.useCallback(async (turn: Turn) => {
    const p = turn.proposal;
    if (p.errors.length || p.readOnly || s.readOnly) { if (s.readOnly) s.toast("This project is read-only right now.", "err"); return; }
    const before = s.currentDef();
    const trial = applyLogicProposal(structuredClone(before), p.changes);
    if (trial.errors.length) {
      s.toast(trial.errors[0], "err");
      setTurns((ts) => ts.map((x) => x.id === turn.id && isProposalTurn(x) ? { ...x, proposal: { ...x.proposal, errors: trial.errors } } : x));
      if (turn.opKey) void copilot.updateOp(turn.opKey, { status: "failed", statusDetail: `Not applied — the engine refused it: ${trial.errors.join(" ")}`.slice(0, 2000), failed: p.descriptions.map((description) => ({ description, reason: trial.errors[0] })) });
      return;
    }
    const label = `Applied proposal: ${p.summary}`;
    s.labelNextEdit(label);
    s.replace(trial.def);
    const after = s.currentDef();
    if (after === before) return;
    setTurns((ts) => ts.map((x) => x.id === turn.id ? { ...x, state: "applied" } : x));
    const targets = proposalTargets(p.changes);
    if (targets[0]) selectKey(`question:${targets[0]}` as ObjectKey);
    const opKey = turn.opKey ?? copilot.recordOp({ prompt: turn.text, source: p.source === "ai" ? "model" : "grammar", status: "proposed", intent: { kind: p.intent.kind }, proposed: p.descriptions.map((description) => ({ description })), targets });
    if (!turn.opKey) setTurns((ts) => ts.map((x) => x.id === turn.id ? { ...x, opKey } : x));
    const record = { ...changeRecordOf(null, turn.text, diffSurveys(before, after), before, after), label, key: opKey };
    const done = await copilot.commitApplied(opKey, { record, applied: p.descriptions, excluded: [], failed: [], warnings: p.warnings, engineOps: [...new Set(p.changes.map((c) => c.kind))], targets }, undefined, false);
    toastApplied(s, done.n, done.save);
  }, [s, selectKey, copilot]);

  const cancel = (turn: Turn) => {
    if (turn.opKey) void copilot.updateOp(turn.opKey, { status: "cancelled", statusDetail: "cancelled before it was applied" });
    setTurns((ts) => ts.map((x) => x.id === turn.id ? { ...x, state: "cancelled" } : x));
  };
  /* "Try saving again" on an applied card whose save was refused */
  const retrySave = React.useCallback(async (opKey: string) => {
    const save = await copilot.retrySave(opKey);
    const op = copilot.op(opKey);
    toastApplied(s, op?.changeN ?? null, save, undefined, true);
  }, [copilot, s]);
  /*
   * TEST SEAM — `window.__rescriptGrammarTurn(sentence)`, sandbox only: the
   * grammar's reading of a sentence as a TurnCard, without the engine and the
   * model in front of it (most sentences the grammar knows, the engine now
   * reads first). How a browser suite reaches the grammar's Apply — and a
   * proposal that has gone stale by the time it is applied — directly.
   */
  React.useEffect(() => {
    if (s.surveyDbId !== "sandbox") return;
    const w = window as unknown as { __rescriptGrammarTurn?: (t: string) => void };
    w.__rescriptGrammarTurn = (t) => {
      const intent = parseIntent(t);
      const plan = planProposal(s.def, intent, "grammar", deps);
      const opKey = copilot.recordOp({ prompt: t, source: "grammar", intent: { kind: intent.kind }, status: plan.errors.length ? "failed" : plan.readOnly ? "answered" : "proposed", proposed: plan.readOnly ? [] : plan.descriptions.map((description) => ({ description })), targets: proposalTargets(plan.changes), statusDetail: (plan.errors.join(" ") || plan.summary || "").slice(0, 2000) || null });
      setTurns((ts) => [...ts, { id: uid("turn"), text: t, proposal: plan, state: plan.readOnly ? "applied" : "open", opKey }]);
    };
    return () => { delete w.__rescriptGrammarTurn; };
  }, [s.surveyDbId, s.def, deps, copilot]);
  const review = (turn: Turn) => setTurns((ts) => ts.map((x) => x.id === turn.id && isProposalTurn(x) ? { ...x, reviewing: !x.reviewing } : x));

  /* ------------------------------------------------------------- import */
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = React.useState(false);
  const sandbox = s.surveyDbId === "sandbox";
  const patchJob = React.useCallback((id: string, patch: Partial<ImportJob>) => {
    setTurns((ts) => ts.map((x) => x.id === id && "kind" in x && x.kind === "import" ? { ...x, job: { ...x.job, ...patch } } : x));
  }, []);
  const jobOf = (id: string): ImportJob | undefined => { const e = turns.find((x) => x.id === id); return e && "kind" in e && e.kind === "import" ? e.job : undefined; };

  const postImport = React.useCallback(async (id: string, fields: Record<string, string>) => {
    const file = importFiles.get(id);
    if (!file) throw new Error("The file is no longer available — attach it again.");
    const form = new FormData();
    form.append("file", file, file.name);
    form.append("surveyId", s.surveyDbId);
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    const r = await fetch("/api/import/analyze", { method: "POST", body: form });
    const d = await r.json().catch(() => null) as Record<string, any> | null;
    if (!d) throw new Error(`The import service did not answer (${r.status}).`);
    if (r.status === 402) throw new Error(String(d.error ?? "The wallet refused this import."));
    return { status: r.status, d };
  }, [s.surveyDbId]);

  const startImport = React.useCallback(async (file: File) => {
    const id = uid("import");
    importFiles.set(id, file);
    const job: ImportJob = { fileName: file.name, size: file.size, stage: "estimating", scope: "full", into: "new" };
    setTurns((ts) => [...ts, { id, kind: "import", job }]);
    try {
      const { d } = await postImport(id, { phase: "estimate" });
      if (!d.ok) { patchJob(id, { stage: "failed", detection: d.detection, error: String(d.error ?? "This file could not be read as a questionnaire.") }); return; }
      patchJob(id, { stage: "estimated", detection: d.detection, workload: d.workload, title: d.title, estimate: d.estimate });
    } catch (e) {
      patchJob(id, { stage: "failed", error: (e as Error).message });
    }
  }, [postImport, patchJob]);

  const runImport = React.useCallback(async (id: string) => {
    const job = jobOf(id);
    if (!job) return;
    const basedOn = s.def;
    patchJob(id, { stage: "running", error: undefined });
    try {
      const { d } = await postImport(id, { phase: "run", scope: job.scope, into: job.into, ...(job.into === "merge" ? { existing: JSON.stringify(basedOn) } : {}) });
      if (!d.report) { patchJob(id, { stage: "failed", error: String(d.error ?? "The import could not be completed.") }); return; }
      patchJob(id, { stage: "ready", learned: d.learned, intelligence: d.intelligence ?? null, report: d.report, definition: d.definition, mapping: d.mapping, verification: d.verification ?? null, actual: d.actual, basedOn, sessionId: d.session?.id, sessionExpiresAt: d.session?.expiresAt, sessionNote: d.sessionNote, features: d.features, allBlocks: (d.report as { blocks?: ImportJob["allBlocks"] }).blocks, blocks: undefined, ...(d.report.ok ? {} : { error: "The file was read, but it did not produce a valid survey — see the issues." }) });
    } catch (e) {
      patchJob(id, { stage: "estimated", error: (e as Error).message });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turns, s.def, postImport, patchJob]);

  const importAudit = (job: ImportJob) => ({
    fileName: job.fileName, label: job.detection?.label, format: job.detection?.format, platform: job.detection?.platform, scope: job.scope,
    fingerprint: job.definition?.imports?.at(-1)?.fingerprint, questions: job.report?.created?.questions, review: job.report?.review.length,
  });

  const createFromImport = React.useCallback(async (id: string) => {
    const job = jobOf(id);
    if (!job?.definition) return;
    patchJob(id, { stage: "creating", error: undefined });
    try {
      const title = job.definition.meta.title || job.title || job.fileName.replace(/\.[^.]+$/, "");
      const r = await fetch("/api/surveys", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title, code: codeFromTitle(title), definition: job.definition, strict: true, import: importAudit(job) }) });
      const d = await r.json().catch(() => null) as { id?: string; error?: string } | null;
      if (!r.ok || !d?.id) { patchJob(id, { stage: "ready", error: d?.error ?? (r.status === 401 ? "Sign in to create a project." : `The project could not be created (${r.status}).`) }); return; }
      patchJob(id, { stage: "created", createdId: d.id });
      if (job.sessionId) void fetch(`/api/import/sessions/${encodeURIComponent(job.sessionId)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "applied", surveyId: d.id }) }).catch(() => {});
      s.toast("Project created from the import.");
    } catch (e) {
      patchJob(id, { stage: "ready", error: (e as Error).message });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turns, patchJob, s]);

  const mergeImport = React.useCallback((id: string) => {
    const job = jobOf(id);
    if (!job?.definition || s.readOnly) return;
    // the preview was computed against the survey as it was; if it has changed since, the merge would undo that change
    if (job.basedOn && job.basedOn !== s.def && JSON.stringify(job.basedOn) !== JSON.stringify(s.def)) { patchJob(id, { error: "The survey has changed since this preview was made. Analyze again so nothing you just did is lost." , stage: "estimated", report: undefined, definition: undefined }); return; }
    s.labelNextEdit(`Imported ${job.fileName}`);
    s.replace(job.definition);
    patchJob(id, { stage: "merged", basedOn: undefined });
    void fetch("/api/import/record", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ surveyId: s.surveyDbId, ...importAudit(job) }) }).catch(() => {});
    if (job.sessionId) void fetch(`/api/import/sessions/${encodeURIComponent(job.sessionId)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "applied" }) }).catch(() => {});
    s.toast("Imported into this survey. Undo with ⌘Z.");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turns, s, patchJob]);

  const cancelImport = (id: string) => {
    const job = jobOf(id);
    if (job?.sessionId && job.stage === "ready") void fetch(`/api/import/sessions/${encodeURIComponent(job.sessionId)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "discarded" }) }).catch(() => {});
    patchJob(id, { stage: "cancelled" }); importFiles.delete(id);
  };

  /* I5: answer the import's open questions — the session re-analyses with every decision so far */
  const decideImport = React.useCallback(async (id: string, decisions: unknown[], blocks?: string[] | null) => {
    const job = jobOf(id);
    if (!job?.sessionId) return;
    patchJob(id, { deciding: true, error: undefined });
    try {
      const r = await fetch(`/api/import/sessions/${encodeURIComponent(job.sessionId)}/decisions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decisions, ...(blocks !== undefined ? { blocks: blocks ?? [] } : jobOf(id)?.blocks ? { blocks: jobOf(id)!.blocks } : {}) }) });
      const d = await r.json().catch(() => null) as { report?: ImportJob["report"]; definition?: SurveyDefinition | null; mapping?: ImportJob["mapping"]; verification?: ImportJob["verification"]; applied?: string[]; rejected?: { id: string; reason: string }[]; error?: string } | null;
      if (!r.ok || !d?.report) { patchJob(id, { deciding: false, error: d?.error ?? `The answers could not be applied (${r.status}).` }); return; }
      patchJob(id, { deciding: false, report: d.report, definition: d.definition ?? null, mapping: d.mapping, verification: d.verification ?? null, answers: {}, suggested: null, decided: { applied: d.applied?.length ?? 0, rejected: d.rejected ?? [] }, ...(blocks !== undefined ? { blocks: blocks ?? undefined } : {}) });
    } catch (e) {
      patchJob(id, { deciding: false, error: (e as Error).message });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turns, patchJob]);

  /*
   * 2026-11-13: answer the orchestrated import's questions in place. The server re-runs every stage from the stored
   * model with all the answers so far and returns the updated survey, report, tests and what is still open.
   */
  const answerImport = React.useCallback(async (id: string, answers: { id: string; choice?: number; own?: string }[]) => {
    const job = jobOf(id);
    if (!job?.sessionId || !answers.length) return;
    patchJob(id, { deciding: true, error: undefined });
    try {
      const r = await fetch(`/api/import/sessions/${encodeURIComponent(job.sessionId)}/intelligent`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ answers }) });
      const d = await r.json().catch(() => null) as { intelligence?: ImportJob["intelligence"]; report?: ImportJob["report"]; definition?: SurveyDefinition | null; mapping?: ImportJob["mapping"]; verification?: ImportJob["verification"]; error?: string } | null;
      if (!r.ok || !d?.report || !d.intelligence) { patchJob(id, { deciding: false, error: d?.error ?? `The answers could not be applied (${r.status}).` }); return; }
      patchJob(id, { deciding: false, intelligence: d.intelligence, report: d.report, definition: d.definition ?? null, mapping: d.mapping, verification: d.verification ?? null });
    } catch (e) {
      patchJob(id, { deciding: false, error: (e as Error).message });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turns, patchJob]);

  /* I6: ask the AI to suggest answers to the open questions that have no recommendation (metered; never applied) */
  const suggestImport = React.useCallback(async (id: string) => {
    const job = jobOf(id);
    if (!job?.sessionId || !job.report) return;
    patchJob(id, { suggesting: true, error: undefined });
    try {
      const r = await fetch(`/api/import/sessions/${encodeURIComponent(job.sessionId)}/suggest`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ surveyId: s.surveyDbId }) });
      const d = await r.json().catch(() => null) as { clarifications?: NonNullable<ImportJob["report"]>["clarifications"]; suggested?: number; asked?: number; error?: string } | null;
      if (!r.ok || !d?.clarifications) { patchJob(id, { suggesting: false, error: d?.error ?? `The AI suggestions could not be made (${r.status}).` }); return; }
      patchJob(id, { suggesting: false, report: { ...job.report, clarifications: d.clarifications }, suggested: { suggested: d.suggested ?? 0, asked: d.asked ?? 0 } });
    } catch (e) {
      patchJob(id, { suggesting: false, error: (e as Error).message });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turns, patchJob, s.surveyDbId]);

  /* I4: roll an applied import back — a merge restores the survey as it was (one edit, undoable); a new project is deleted unless it has responses */
  const rollbackImport = React.useCallback(async (id: string) => {
    const job = jobOf(id);
    if (!job?.sessionId) return;
    patchJob(id, { rollingBack: true, error: undefined });
    try {
      const r = await fetch(`/api/import/sessions/${encodeURIComponent(job.sessionId)}/rollback`, { method: "POST" });
      const d = await r.json().catch(() => null) as { action?: string; definition?: SurveyDefinition; error?: string } | null;
      if (!r.ok || !d?.action) { patchJob(id, { rollingBack: false, error: d?.error ?? `The import could not be rolled back (${r.status}).` }); return; }
      if (d.action === "restore_definition" && d.definition) {
        s.labelNextEdit(`Rolled back the import of ${job.fileName}`);
        s.replace(d.definition);
        s.toast("The import was rolled back: the survey is as it was before it. Undo with ⌘Z.");
      } else s.toast("The import was rolled back: the project it created was deleted.");
      patchJob(id, { rollingBack: false, stage: "rolled_back" });
    } catch (e) {
      patchJob(id, { rollingBack: false, error: (e as Error).message });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turns, s, patchJob]);

  const onFiles = (list: FileList | null) => {
    const f = list?.[0];
    if (f) void startImport(f);
    if (fileRef.current) fileRef.current.value = "";
  };
  /*
   * A DROPPED FILE is either a questionnaire to import or research for the
   * copilot to read. A survey export (QSF, Decipher XML, a Rescript JSON) can
   * only be the first; several files, or a paper-like format, could be either
   * — so the researcher says which.
   */
  const researchRef = React.useRef<HTMLInputElement>(null);
  const themeImageRef = React.useRef<HTMLInputElement>(null);
  /*
   * A QUOTA SHEET (research-intelligence Phase 4): the client's Excel / CSV
   * of sample targets, read against this survey by /api/import/quotas into
   * create_quota actions — a proposal in Changes like any other, with what
   * the sheet could not say matched reported in the Quotas tab.
   */
  const quotaSheetRef = React.useRef<HTMLInputElement>(null);
  const peopleFileRef = React.useRef<HTMLInputElement>(null);
  const [quotaImport, setQuotaImport] = React.useState<QuotaImportNote | null>(null);
  const importQuotaSheet = React.useCallback(async (file: File) => {
    const form = new FormData();
    form.append("file", file); form.append("surveyId", s.surveyDbId); form.append("definition", JSON.stringify(s.def));
    try {
      const r = await fetch("/api/import/quotas", { method: "POST", body: form });
      const d = await r.json().catch(() => null) as { error?: string; actions?: SurveyAction[]; rejected?: { reason: string }[]; issues?: string[]; matched?: Record<string, string>; sheet?: { quotas: QuotaImportNote["quotas"] } } | null;
      if (!r.ok || !d) { s.toast(d?.error ?? `The quota sheet could not be read (${r.status}).`, "err"); return; }
      const actions = d.actions ?? [];
      setQuotaImport({ fileName: file.name, issues: [...(d.issues ?? []), ...(d.rejected ?? []).map((x) => x.reason)], matched: d.matched ?? {}, quotas: d.sheet?.quotas ?? [], actions: actions.length, at: new Date().toISOString() });
      if (actions.length) copilot.previewFix(actions, `Import quotas from ${file.name}`);
      else s.toast(`No quota could be made from ${file.name} — see the Quotas tab for why.`, "err");
      copilot.setTab(actions.length ? "changes" : "quotas");
      revealInspector();
    } catch (e) { s.toast(`The quota sheet could not be read: ${(e as Error).message}`, "err"); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.surveyDbId, s.def, copilot]);
  const [dropChoice, setDropChoice] = React.useState<File[] | null>(null);
  const [attachMenu, setAttachMenu] = React.useState(false);
  const onDropFiles = (list: FileList) => {
    const files = [...list];
    if (files.length === 1 && /\.(?:qsf|xml|json)$/i.test(files[0].name)) { void startImport(files[0]); return; }
    setDropChoice(files);
  };

  /* "what could not be migrated?" — from the survey's own import record */
  const showReview = React.useCallback((sentence: string) => {
    const a = importReviewAnswer(s.def);
    const scripts: ReviewScript[] = (s.def.scripts ?? []).filter((x) => !x.enabled && /^Imported /.test(x.name)).map((x) => ({
      id: x.id, name: x.name, code: x.code, questionId: x.ref, questionCode: x.ref ? s.def.questions.find((q) => q.id === x.ref)?.code : undefined,
    }));
    setTurns((ts) => [...ts, { id: uid("review"), kind: "review", text: sentence, entry: { summary: a.summary, lines: a.lines, scripts, aiOff: aiAvailable === false } }]);
  }, [s.def, aiAvailable]);

  const analyzeScript = React.useCallback(async (turnId: string, scriptId: string) => {
    const e = turns.find((x) => x.id === turnId);
    if (!e || !("kind" in e) || e.kind !== "review") return;
    const sc = e.entry.scripts.find((x) => x.id === scriptId);
    const script = (s.def.scripts ?? []).find((x) => x.id === scriptId);
    if (!sc || !script) return;
    const patch = (p: Partial<ReviewScript>) => setTurns((ts) => ts.map((x) => x.id === turnId && "kind" in x && x.kind === "review" ? { ...x, entry: { ...x.entry, scripts: x.entry.scripts.map((y) => y.id === scriptId ? { ...y, ...p } : y) } } : x));
    patch({ state: "analyzing", error: undefined });
    try {
      const refs = /Reads ([^.]+)\./.exec(script.notes ?? "")?.[1].split(/,\s*/) ?? [];
      const r = await fetch("/api/import/custom-logic", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ surveyId: s.surveyDbId, context: surveyContext(s.def, { selectedId: sc.questionId ?? null }), item: { language: /^Imported (\w+)/.exec(script.name)?.[1] ?? "javascript", code: script.code, location: sc.questionCode ?? "survey", role: script.name.split(" · ")[1] ?? "custom code", refs, questionCode: sc.questionCode } }),
      });
      if (r.status === 501 || r.status === 401 || r.status === 403) { setAiAvailable(false); patch({ state: "failed", error: "No language model is available on this Studio for deep analysis." }); return; }
      const d = await r.json().catch(() => null) as { ok?: boolean; error?: string; analysis?: { explanation: string; dependencies: string[]; equivalent: string; risk: string; intent: unknown } | null; usage?: { charge: number } | null } | null;
      if (!r.ok || !d?.ok) { patch({ state: "failed", error: d?.error ?? `The analysis failed (${r.status}).` }); return; }
      const an = d.analysis;
      const intent = an ? coerceIntent(an.intent) : null;
      const plan = intent && intent.kind !== "unknown" ? planProposal(s.def, intent, "ai", deps) : null;
      patch({ state: "done", explanation: an?.explanation ?? "", dependencies: an?.dependencies ?? [], risk: an?.risk ?? "", equivalent: an?.equivalent, proposed: !!plan && !plan.readOnly, charge: d.usage?.charge });
      if (plan && !plan.readOnly) setTurns((ts) => [...ts, { id: uid("turn"), text: `Rebuild ${script.name}${sc.questionCode ? ` on ${sc.questionCode}` : ""} (from the model's reading of the imported code)`, proposal: plan, state: "open" }]);
    } catch (err) {
      patch({ state: "failed", error: (err as Error).message });
    }
  }, [turns, s.def, s.surveyDbId, deps, setAiAvailable]);

  /* --------------------------------------------------------------- voice */
  /*
   * MICROPHONE → CLOUD TRANSCRIPTION → THE SAME PIPELINE (§18–§21). Click to
   * start, click to stop (or it stops itself after 45 s). The recording goes
   * to /api/ai/transcribe, which hears it with the configured speech provider
   * and, when it was not English, reads it into English with the model. What
   * comes back is asked exactly as a typed sentence would be, with what was
   * heard kept on the turn so the programmer can check the reading.
   */
  /* the recording itself — MediaRecorder → /api/ai/transcribe, states, errors, the 45 s limit and the fake provider's hint seam — is the shared hook the Branding theme assistant uses too */
  const voiceIn = useVoiceInput({
    surveyId: s.surveyDbId,
    refusedMessage: "Microphone access was refused — allow it in the browser to speak an instruction.",
    onTranscript: async (heard) => {
      setText("");
      await ask((heard.english || heard.text).trim(), heard);
    },
  });
  const voice = voiceIn.state;
  const sttAvailable = voiceIn.available;
  const voiceError = voiceIn.error;
  const toggleVoice = voiceIn.toggle;

  /* -------------------------------------------------------------- resize (both splitters: pointer and keyboard, mirrored in RTL) */
  const dragging = React.useRef<{ pane: "structure" | "inspector"; startX: number; start: number } | null>(null);
  const isRtl = () => typeof document !== "undefined" && !!rootRef.current && getComputedStyle(rootRef.current).direction === "rtl";
  const setPane = (pane: "structure" | "inspector", w: number) => setPrefs((p) => ({ ...p, [pane]: Math.max(PANE_LIMITS[pane].min, Math.min(PANE_LIMITS[pane].max, Math.round(w))) }));
  const splitterDown = (pane: "structure" | "inspector") => (e: React.PointerEvent) => {
    dragging.current = { pane, startX: e.clientX, start: pane === "inspector" ? layout.inspectorWidth || prefs.inspector : layout.structureWidth || prefs.structure };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const splitterMove = (e: React.PointerEvent) => {
    const d = dragging.current;
    if (!d) return;
    const dx = (e.clientX - d.startX) * (isRtl() ? -1 : 1);
    setPane(d.pane, d.pane === "inspector" ? d.start - dx : d.start + dx);
  };
  const splitterUp = () => { dragging.current = null; };
  const splitterKeyDown = (pane: "structure" | "inspector") => (e: React.KeyboardEvent) => {
    const cur = pane === "inspector" ? layout.inspectorWidth || prefs.inspector : layout.structureWidth || prefs.structure;
    const next = splitterKey(e.key, e.shiftKey, cur, pane, pane === "structure" ? "start" : "end", isRtl());
    if (next == null) return;
    e.preventDefault();
    setPane(pane, next);
  };
  /* kept for the existing inspector divider wiring */
  const onDividerDown = splitterDown("inspector");
  const onDividerMove = splitterMove;
  const onDividerUp = splitterUp;
  void readPaneWidths;

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void ask(text); }
  };

  const open = turns.filter((t) => isProposalTurn(t) && t.state === "open").length;

  /*
   * CONTEXT-AWARE EXAMPLES: with a question selected, the first examples
   * are about it — its code, and the question before it as the condition's
   * subject — so the sentences on offer are ones the programmer can send as
   * they are. With nothing selected, the general set.
   */
  const examples = React.useMemo(() => {
    const qid = primary?.startsWith("question:") ? primary.slice(9) : null;
    const q = qid ? s.def.questions.find((x) => x.id === qid) : null;
    if (!q) return EXAMPLES;
    const i = s.def.questions.findIndex((x) => x.id === q.id);
    const prev = i > 0 ? s.def.questions[i - 1] : null;
    const opt = prev?.options?.[0];
    const cond = prev ? `${prev.code} ${opt ? `= ${opt.label.replace(/[“”"]/g, "")}` : "answered"}` : "Q1 answered";
    const about = [
      { text: `Show ${q.code} only when ${cond}`, about: `display logic on ${q.code}` },
      { text: `Make ${q.code} ${q.required ? "optional" : "required"}`, about: q.required ? "optional" : "required" },
      { text: `What depends on ${q.code}?`, about: "dependencies" },
      { text: `Explain ${q.code}`, about: `how ${q.code} behaves` },
    ];
    return [...about, ...EXAMPLES.filter((e) => !/^(Show Q5|Make Q4|What depends|Explain Q5)/.test(e.text))];
  }, [primary, s.def]);

  return (
    <div ref={rootRef} className="iq cp-workspace" data-testid="intelligent-view" data-undo-depth={s.undoDepth} data-undo-label={s.undoLabel ?? ""} data-save={s.saveState.kind}
      data-structure={layout.structure} data-inspector={layout.inspector} data-main-width={layout.mainWidth} style={{ gridTemplateColumns: layout.columns, ["--iq-cols" as string]: layout.columns } as React.CSSProperties}>
      {layout.structure === "docked" && <>
        <StructurePane def={copilot.state ? copilot.state.after : s.def} diff={copilot.state?.diff ?? null} selectedId={selectedId} onSelect={pickQuestion} />
        <div className="iq-divider" role="separator" aria-orientation="vertical" tabIndex={0} aria-label="Resize the structure pane (arrow keys)" aria-valuemin={PANE_LIMITS.structure.min} aria-valuemax={PANE_LIMITS.structure.max} aria-valuenow={layout.structureWidth}
          onPointerDown={splitterDown("structure")} onPointerMove={splitterMove} onPointerUp={splitterUp} onKeyDown={splitterKeyDown("structure")} data-testid="iq-splitter-structure" />
      </>}
      {layout.structure === "rail" && (
        <div className="iq-rail start" data-testid="iq-rail-structure-wrap">
          <button type="button" className="iq-btn iq-rail-btn" aria-label="Show the survey's structure" title="The survey's structure" aria-expanded={drawer === "structure"} onClick={() => setDrawer((d) => (d === "structure" ? null : "structure"))} data-testid="iq-rail-structure"><Icon name="layers" size={14} /></button>
        </div>
      )}
      {drawer === "structure" && layout.structure !== "docked" && (
        <div className="iq-drawer start" role="dialog" aria-label="The survey's structure" data-testid="iq-drawer-structure">
          <button type="button" className="iq-btn iq-drawer-close" onClick={() => setDrawer(null)} aria-label="Close the structure" data-testid="iq-drawer-close">×</button>
          <StructurePane def={copilot.state ? copilot.state.after : s.def} diff={copilot.state?.diff ?? null} selectedId={selectedId} onSelect={(id) => { pickQuestion(id); }} />
        </div>
      )}
      <section
        className={`iq-main${dropping ? " iq-dropping" : ""}`}
        onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDropping(true); } }}
        onDragLeave={(e) => { if (e.currentTarget === e.target) setDropping(false); }}
        onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); setDropping(false); onDropFiles(e.dataTransfer.files); } }}
        data-testid="iq-main"
      >
        <div className="iq-toolbar">
          <button type="button" className={`iq-btn${showStructure ? " on" : ""}`} onClick={() => { if (showStructure && layout.structure !== "docked" && drawer !== "structure") setDrawer("structure"); else { setDrawer((d) => (d === "structure" ? null : d)); setShowStructure((v) => !v); } }} aria-pressed={showStructure} data-testid="cp-toggle-structure" title="The survey's structure"><Icon name="layers" size={13} /></button>
          <span className="iq-title"><Icon name="sparkle" size={14} /> Intelligent</span>
          <span className="iq-hint">Describe your research or a change — typed or spoken, in any language. Every change is shown for review before it is applied.</span>
          <span className="iq-spacer" />
          <button type="button" className="iq-btn" onClick={() => { setText("My hypothesis is that … Target respondents: … Create a survey that tests it."); inputRef.current?.focus(); }} data-testid="cp-generate" title="Describe an objective or hypothesis; the copilot proposes the whole survey"><Icon name="plus" size={13} /> Generate survey</button>
          <button type="button" className="iq-btn" onClick={() => { revealInspector(); void copilot.runReview(); }} disabled={busy} data-testid="cp-review" title="Check logic, reachability, wording, scales, duplicates, length — and, with a model, research alignment"><Icon name="check" size={13} /> Review</button>
          <button type="button" className="iq-btn" onClick={() => { const last = [...copilot.history].reverse().find((h) => !h.reverted && h.key); if (last?.key) void copilot.restore(last.key).then((r) => { if (!r.ok && r.reason) { revealInspector(); copilot.setTab("history"); s.toast(r.reason, "err"); } }); }} disabled={!copilot.history.some((h) => !h.reverted && h.key)} data-testid="cp-undo-last" title="Undo the last AI change, as one operation">Undo AI change</button>
          <label className={`iq-toggle${copilot.planFirst ? " on" : ""}`} data-testid="iq-plan-first" title="Plan first: a questionnaire generated from a brief, or a restructuring, is planned before it is built — the plan is shown for approval, then each approved item is built with its own model call, so nothing is cut off. Off: one reply with everything, as before."><input type="checkbox" checked={copilot.planFirst} onChange={(e) => copilot.setPlanFirst(e.target.checked)} /> Plan first</label>
          <span className="iq-provider" data-testid="iq-provider" data-ai={aiAvailable === null && copilot.available === null ? "unknown" : copilot.available || aiAvailable ? "on" : "off"} data-copilot={copilot.available === null ? "unknown" : copilot.available ? "on" : "off"} title={copilot.available === false ? "The Studio's engine reads every request first — edits, logic, options, dependencies, impact — with no model call. No language model is configured, so what the engine hands on (rewording, generation, translation text) is not available." : "The Studio's engine reads every request first and does everything it can deterministically, with no model call; the copilot (the configured model) is asked only for what it hands on."}>
            {copilot.available === false ? "engine only" : copilot.available ? "engine + copilot" : aiAvailable ? "engine + model" : "engine"}
          </span>
          <button type="button" className={`iq-btn${showInspector ? " on" : ""}`} onClick={() => { if (showInspector && layout.inspector !== "docked" && drawer !== "inspector") setDrawer("inspector"); else { setDrawer((d) => (d === "inspector" ? null : d)); setShowInspector((v) => !v); } }} aria-pressed={showInspector} data-testid="iq-toggle-inspector" title="Inspector">
            <Icon name="info" size={13} /> Panel
          </button>
        </div>

        <div className="iq-log" ref={logRef} data-testid="iq-log">
          {turns.length === 0 && (
            <div className="iq-welcome" data-testid="iq-welcome">
              <h2>How do you want to program your research?</h2>
              <p>Tell it your objective or hypothesis, attach your research, or describe a change. The copilot proposes the survey — questions, scales, logic — shows you exactly what it will do, and waits for you to apply it.</p>
              <div className="cp-welcome-row">
                <button type="button" className="iq-example cp-welcome" onClick={() => { setText("My hypothesis is that younger consumers are more likely to buy premium skincare because of social media influence. Create a survey that tests it."); inputRef.current?.focus(); }} data-testid="cp-welcome-generate">
                  <span className="iq-example-text"><Icon name="sparkle" size={13} /> Generate a survey from a hypothesis</span>
                  <span className="iq-example-about">variables, constructs, screening, scales, logic</span>
                </button>
                <button type="button" className="iq-example cp-welcome" onClick={() => researchRef.current?.click()} data-testid="cp-welcome-research">
                  <span className="iq-example-text"><Icon name="paperclip" size={13} /> Attach research — papers, reports, briefs</span>
                  <span className="iq-example-about">PDF (with OCR), Word, text · read before it designs</span>
                </button>
              </div>
              {/* everything the removed AI Agents tab could start, said as a sentence here (2026-11-08) */}
              <div className="cp-welcome-more" data-testid="cp-welcome-more">
                <span className="iqi-dim">It can also take on larger work, step by step:</span>
                {WELCOME_TASKS.map((w) => <button key={w.label} type="button" className="ax-chip" onClick={() => { setText(w.text); inputRef.current?.focus(); }} data-testid="cp-welcome-task">{w.label}</button>)}
              </div>
              <button type="button" className="iq-example iqi-welcome-import" onClick={() => fileRef.current?.click()} data-testid="iq-import-start">
                <span className="iq-example-text"><Icon name="paperclip" size={13} /> Import a questionnaire — Qualtrics QSF, Decipher XML, Word, Excel, CSV, PDF or text</span>
                <span className="iq-example-about">reverse-engineered into Rescript · previewed before anything is created</span>
              </button>
              <ImportHistory surveyId={s.surveyDbId} definition={s.def} />
              <div className="iq-examples">
                {examples.map((e) => (
                  <button key={e.text} type="button" className="iq-example" onClick={() => setText(e.text)} data-testid="iq-example">
                    <span className="iq-example-text">{e.text}</span>
                    <span className="iq-example-about">{e.about}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {turns.map((turn) => {
            if (!isProposalTurn(turn)) {
              if (turn.kind === "import") return (
                <ImportCard key={turn.id} job={turn.job} readOnly={s.readOnly} sandbox={sandbox}
                  onPatch={(p) => patchJob(turn.id, p)} onRun={() => void runImport(turn.id)} onCreate={() => void createFromImport(turn.id)}
                  onAnswer={(a) => void answerImport(turn.id, a)} onMerge={() => mergeImport(turn.id)} onCancel={() => cancelImport(turn.id)} onReviewAfter={() => showReview("What needs review after the import?")} onRollback={() => void rollbackImport(turn.id)} onDecide={(ds) => void decideImport(turn.id, ds)} onSuggest={() => void suggestImport(turn.id)} onRerun={(b) => void decideImport(turn.id, [], b ?? null)} />
              );
              if (turn.kind === "copilot") {
                const open = turn.proposal === "open" && copilot.state;
                return (
                  <CopilotCard key={turn.id} entry={turn} def={copilot.state && turn.proposal === "open" ? copilot.state.after : s.def} onSelect={pickQuestion}
                    onReviewChanges={() => { revealInspector(); copilot.setTab("changes"); }} onApply={() => void applyCopilot()} onCancel={copilot.cancel}
                    op={turn.opKey ? copilot.op(turn.opKey) : undefined} onRetrySave={() => turn.opKey && void retrySave(turn.opKey)}
                    onAnswer={(q) => { setText(`${q} — `); inputRef.current?.focus(); }}
                    onSelectKey={(k) => selectKey(k as ObjectKey)} onAsk={(q) => void ask(q)}
                    onPreviewFix={(actions, label) => { copilot.previewFix(actions, label); revealInspector(); }}
                    onReviewTask={(id) => { const research = RESEARCH_PLANNERS.has(turn.task?.planner ?? ""); void copilot.openTaskResult(id).then(() => { if (research) return; revealInspector(); copilot.setTab("changes"); }); }} onShowTask={() => revealInspector()} surveyId={s.surveyDbId} onRetryTask={(id) => void copilot.taskAction(id, "retry")}
                    onExecutePlan={(id, items) => void copilot.executePlan(id, items)} onCancelPlan={(id) => copilot.cancelPlan(id)}
                    documents={documentActions}
                    onResume={(id) => void copilot.resume(id)} onReviewReady={(id) => void copilot.reviewReady(id)} onBuildRest={(id) => void copilot.buildRemaining(id)} onResumeNow={(id) => copilot.resumeNow(id)} onDiscard={(id) => copilot.discardWork(id)}
                    counts={open ? proposalCounts(copilot.state!.diff, copilot.state!.after) : null}
                    canApply={!!open && !s.readOnly && !copilot.state!.diff.empty && (!copilot.state!.destructive.length || copilot.confirmed) && !copilot.verifyBlocks}
                    verify={open ? copilot.verify : null} onApplyAnyway={open && !s.readOnly && !copilot.state!.diff.empty && (!copilot.state!.destructive.length || copilot.confirmed) ? () => { copilot.setVerifyAnyway(); void applyCopilot(); } : undefined}
                    refused={open ? copilot.state!.errors : []}
                    applyLabel={open && copilot.excluded.length ? "Apply the ticked changes" : undefined}
                    applyTitle={s.readOnly ? "Read-only" : open && copilot.verify && copilot.verifyBlocks ? (copilot.verify.status !== "running" ? "The scripts did not pass the test session (or their repair is still running) — use “Apply anyway” to apply them as they are" : "Running the scripts in a test session first (at most about 25 seconds)") : open && copilot.state!.diff.empty ? (copilot.state!.errors.length ? "Nothing to apply — the Studio refused every change (the reasons are listed above)" : "Nothing to apply — the proposal leaves the survey as it is") : copilot.state?.destructive.length && !copilot.confirmed ? "Some changes remove or rewrite existing content — confirm them in the Changes panel first" : "Apply as one undoable change"} />
                );
              }
              return <ReviewCard key={turn.id} text={turn.text} entry={turn.entry} onSelect={(qid) => selectKey(`question:${qid}` as ObjectKey)} onAnalyze={(sid) => void analyzeScript(turn.id, sid)} />;
            }
            return <TurnCard key={turn.id} turn={turn} def={s.def} onApply={() => void apply(turn)} onCancel={() => cancel(turn)} onReview={() => review(turn)} onSelect={selectKey} readOnly={s.readOnly}
              save={turn.opKey ? copilot.op(turn.opKey)?.save : undefined} changeN={turn.opKey ? copilot.op(turn.opKey)?.changeN ?? null : null} onRetrySave={() => turn.opKey && void retrySave(turn.opKey)} />;
          })}
          {busy && <div className="iq-thinking" data-testid="iq-thinking"><span className="iq-dot" /><span className="iq-dot" /><span className="iq-dot" /></div>}
        </div>

        {voiceError && <p className="iq-voice-error" data-testid="iq-voice-error" role="alert"><Icon name="warning" size={12} /> {voiceError}</p>}
        {dropChoice && (
          <div className="cp-drop-choice" data-testid="cp-drop-choice">
            <span>{dropChoice.length === 1 ? `“${dropChoice[0].name}”` : `${dropChoice.length} files`} — use as:</span>
            <button type="button" className="iq-btn primary" onClick={() => { void copilot.uploadDocs(dropChoice); revealInspector(); setDropChoice(null); }} data-testid="cp-drop-research">Research for the copilot</button>
            <button type="button" className="iq-btn" onClick={() => { void startImport(dropChoice[0]); setDropChoice(null); }} disabled={dropChoice.length > 1} data-testid="cp-drop-import">A questionnaire to import</button>
            {dropChoice.length === 1 && /\.(?:xlsx|xls|csv|tsv)$/i.test(dropChoice[0].name) && <button type="button" className="iq-btn" onClick={() => { void importQuotaSheet(dropChoice[0]); setDropChoice(null); }} data-testid="cp-drop-quotas">A quota sheet</button>}
            <button type="button" className="iq-btn" onClick={() => setDropChoice(null)}>Cancel</button>
          </div>
        )}
        <form className="iq-ask" onSubmit={(e) => { e.preventDefault(); void ask(text); }}>
          <textarea
            ref={inputRef} className="iq-input" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey}
            placeholder={voice === "recording" ? "Listening… click the microphone again when you have finished." : voice === "transcribing" ? "Transcribing…" : copilot.proposal ? "Revise the proposal — “reduce this to 20 questions”, “remove demographics” — or apply it…" : open ? "Apply or cancel the proposal above, or describe another change…" : "Describe your research or a change — “Show Q5 only when Q3 = Yes”, “create a survey to test my hypothesis…” — or press the microphone"}
            rows={2} data-testid="iq-input" aria-label="Describe a change" disabled={busy || voice !== "idle"}
          />
          <input ref={fileRef} type="file" hidden onChange={(e) => onFiles(e.target.files)} data-testid="iq-file" accept=".qsf,.xml,.sss,.sps,.sav,.docx,.xlsx,.xls,.csv,.tsv,.pdf,.txt,.json,.doc,application/json,text/xml,application/xml,text/plain,text/csv,application/pdf" />
          <input ref={themeImageRef} type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void copilot.attachThemeImage(f); }} data-testid="cp-theme-image-file" />
          {(copilot.themeImage || copilot.themeImageError) && (
            <span className="cp-theme-chip" data-testid="cp-theme-image-chip">
              {copilot.themeImage ? (<>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={copilot.themeImage.url} alt="" />
                {copilot.themeImage.dominant.slice(0, 5).map((c) => <i key={c} style={{ background: c }} title={c} />)}
                <span>theme image · sent with your next request</span>
                <button type="button" onClick={copilot.clearThemeImage} aria-label="Remove the theme image">×</button>
              </>) : <span className="iq-error">{copilot.themeImageError}</span>}
            </span>
          )}
          <input ref={peopleFileRef} type="file" hidden accept={ACCEPTED_FILES} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void copilot.attachPeopleFile(f).then(() => inputRef.current?.focus()); }} data-testid="cp-people-file" aria-label="Attach a file of people" />
          {(copilot.peopleFile || copilot.peopleFileError) && (
            <span className="cp-theme-chip" data-testid="cp-people-chip">
              {copilot.peopleFile ? (<>
                <Icon name="paperclip" size={12} />
                <span><b>{copilot.peopleFile.name}</b> · a list of people · say what to do with it, for example “add these people, create their accounts and send the invitations”</span>
                <button type="button" onClick={copilot.clearPeopleFile} aria-label="Remove the file of people">×</button>
              </>) : <span className="iq-error">{copilot.peopleFileError} <button type="button" onClick={copilot.clearPeopleFile} aria-label="Dismiss">×</button></span>}
            </span>
          )}
          <input ref={quotaSheetRef} type="file" hidden accept=".xlsx,.csv,.tsv,text/csv" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importQuotaSheet(f); }} data-testid="cp-quota-sheet-file" />
          <input ref={researchRef} type="file" hidden multiple onChange={(e) => { void copilot.uploadDocs([...(e.target.files ?? [])]); revealInspector(); e.target.value = ""; }} data-testid="cp-research-file" accept=".pdf,.docx,.txt,.md,.csv,.xlsx" />
          <span className="cp-attach-wrap">
            <button type="button" className="iq-attach" onClick={() => setAttachMenu((v) => !v)} disabled={busy || voice !== "idle"} data-testid="iq-attach" aria-label="Attach files" aria-expanded={attachMenu} title="Attach research documents for the copilot, or import a questionnaire">
              <Icon name="paperclip" size={15} />
            </button>
            {attachMenu && (
              <span className="cp-attach-menu" role="menu" data-testid="cp-attach-menu">
                <button type="button" role="menuitem" onClick={() => { setAttachMenu(false); researchRef.current?.click(); }} data-testid="iq-attach-research"><b>Research documents</b><span className="iqi-dim">papers, reports, briefs — the copilot reads them</span></button>
                <button type="button" role="menuitem" onClick={() => { setAttachMenu(false); fileRef.current?.click(); }} data-testid="iq-attach-import"><b>Import a questionnaire</b><span className="iqi-dim">QSF, Decipher, Word, Excel, PDF → a Rescript survey</span></button>
                <button type="button" role="menuitem" onClick={() => { setAttachMenu(false); peopleFileRef.current?.click(); }} data-testid="iq-attach-people"><b>People list</b><span className="iqi-dim">Excel / CSV of respondents → a list, portal accounts, invitations</span></button>
                <button type="button" role="menuitem" onClick={() => { setAttachMenu(false); quotaSheetRef.current?.click(); }} data-testid="iq-attach-quotas"><b>Quota sheet</b><span className="iqi-dim">Excel / CSV of sample targets → quotas, as a proposal</span></button>
                <button type="button" role="menuitem" onClick={() => { setAttachMenu(false); themeImageRef.current?.click(); }} data-testid="iq-attach-theme"><b>Theme image</b><span className="iqi-dim">build the survey&apos;s theme from an image, or use it as the background</span></button>
              </span>
            )}
          </span>
          <button
            type="button" className={`iq-mic${voice === "recording" ? " recording" : voice === "transcribing" ? " busy" : ""}`} data-testid="iq-mic" data-state={voice}
            onClick={toggleVoice} disabled={busy || voice === "transcribing" || sttAvailable === false} aria-pressed={voice === "recording"}
            aria-label={voice === "recording" ? "Stop and transcribe" : "Speak an instruction"}
            title={sttAvailable === false ? "No transcription provider is configured on this Studio" : voice === "recording" ? "Stop — the recording is transcribed and proposed" : "Speak an instruction — any language; it is transcribed, read into English and proposed for review"}
          >
            <MicIcon />
            {voice === "recording" && <span className="iq-mic-pulse" aria-hidden="true" />}
          </button>
          <button type="submit" className="iq-send" disabled={busy || !text.trim() || voice !== "idle"} data-testid="iq-send" title="Propose (Enter)">
            <Icon name="chevron-right" size={14} /> Propose
          </button>
        </form>
      </section>

      {layout.inspector === "rail" && (
        <div className="iq-rail end" data-testid="iq-rail-inspector-wrap">
          <button type="button" className="iq-btn iq-rail-btn" aria-label="Show the inspector" title="Inspector" aria-expanded={drawer === "inspector"} onClick={() => setDrawer((d) => (d === "inspector" ? null : "inspector"))} data-testid="iq-rail-inspector"><Icon name="info" size={14} /></button>
        </div>
      )}
      {showInspector && (layout.inspector === "docked" || drawer === "inspector") && (
        <>
          {layout.inspector === "docked" && <div className="iq-divider" onPointerDown={onDividerDown} onPointerMove={onDividerMove} onPointerUp={onDividerUp} onKeyDown={splitterKeyDown("inspector")} role="separator" aria-orientation="vertical" tabIndex={0}
            aria-label="Resize the inspector (arrow keys)" aria-valuemin={PANE_LIMITS.inspector.min} aria-valuemax={PANE_LIMITS.inspector.max} aria-valuenow={layout.inspectorWidth} data-testid="iq-splitter-inspector" />}
          <div className={`cp-panel-wrap${layout.inspector === "docked" ? "" : " iq-drawer end"}`} data-testid="iq-inspector" {...(layout.inspector === "docked" ? {} : { role: "dialog", "aria-label": "Inspector" })} data-drawer={layout.inspector === "docked" ? undefined : "1"}>
            {layout.inspector !== "docked" && <button type="button" className="iq-btn iq-drawer-close" onClick={() => setDrawer(null)} aria-label="Close the inspector" data-testid="iq-drawer-close">×</button>}
            {/*
              * THE REVIEW PANEL STAYS THE REVIEW PANEL (2026-11-07). The copilot's task shows as a few lines of
              * step-by-step progress (TaskStrip) above the Changes / Review / Findings tabs, only while it is
              * running, waiting or ready to review. Since 2026-11-08 it is the ONLY place a task is followed (the AI Agents
              * tab is gone): plain phases, each step's outcome in the researcher's words, and why anything could not finish.
              */}
            {copilot.activeTask
              ? <TaskStrip task={copilot.activeTask.task} surveyId={s.surveyDbId} onRetry={() => void copilot.taskAction(copilot.activeTask!.entryId, "retry")} onResolved={() => void copilot.taskAction(copilot.activeTask!.entryId, "advance")}
                  onPause={() => void copilot.taskAction(copilot.activeTask!.entryId, "pause")}
                  onResume={() => void copilot.taskAction(copilot.activeTask!.entryId, "resume")}
                  onContinue={() => void copilot.taskAction(copilot.activeTask!.entryId, "advance")}
                  onCancel={() => void copilot.taskAction(copilot.activeTask!.entryId, "cancel")}
                  onReview={() => { const research = RESEARCH_PLANNERS.has(copilot.activeTask!.task.planner ?? ""); void copilot.openTaskResult(copilot.activeTask!.entryId).then(() => { if (research) return; revealInspector(); copilot.setTab("changes"); }); }} />
              : durableTask.task && <TaskStrip task={durableTask.task} />}
            <CopilotPanel copilot={copilot} def={s.def} onSelect={selectQuestion} onApply={applyCopilot} applyNote={applyNote} readOnly={s.readOnly}
              onImportQuotaSheet={() => quotaSheetRef.current?.click()} quotaImport={quotaImport}
              primary={primary} index={index} onSelectKey={(k) => selectKey(k as ObjectKey)} onAsk={(t) => void ask(t)} onTemplate={writeTemplate}
              inspector={<div className="ar-inspector-body"><Inspector primary={primary} index={index} status={status} onSelect={selectKey} /></div>} />
          </div>
        </>
      )}
      {/* the command registry is what Apply and the chips share with the other modes */}
      <span hidden data-commands={cmd ? "on" : "off"} />
    </div>
  );
}

/* ------------------------------------------------------------- the card */

function TurnCard({ turn, def, onApply, onCancel, onReview, onSelect, readOnly, save, changeN, onRetrySave }: {
  turn: Turn; def: SurveyDefinition;
  onApply(): void; onCancel(): void; onReview(): void; onSelect(key: ObjectKey): void; readOnly: boolean;
  /** an applied proposal's save, and its AI change number — the kicker says only what is true */
  save?: SaveView; changeN?: number | null; onRetrySave?(): void;
}) {
  const p = turn.proposal;
  const blocked = p.errors.length > 0;
  return (
    <article className={`iq-turn ${turn.state}`} data-testid="iq-turn" data-state={turn.state} data-kind={p.intent.kind} data-source={p.source} data-save={turn.state === "applied" && !p.readOnly ? save?.state ?? "" : ""}>
      <div className="iq-said" data-testid="iq-said"><Icon name="user" size={13} /> <span>{turn.text}</span></div>
      {turn.heard && (
        // what the microphone heard, and — when it was not English — how it was read, so the reading can be checked before Apply (§20)
        <div className="iq-heard" data-testid="iq-heard" data-language={turn.heard.language}>
          <MicIcon size={12} />
          <span><span className="iq-heard-kw">Heard{turn.heard.language && turn.heard.language !== "und" ? ` (${languageName(turn.heard.language)})` : ""}:</span> {turn.heard.text}</span>
          {turn.heard.english && turn.heard.english !== turn.heard.text && <span><span className="iq-heard-kw">Read as:</span> {turn.heard.english}</span>}
        </div>
      )}

      {p.readOnly ? (
        <div className="iq-card answer" data-testid="iq-answer">
          <div className="iq-card-head"><span className="iq-kicker">{blocked ? (p.errors.some((e) => /no language model (is )?configured/i.test(e)) ? "NO LANGUAGE MODEL — THE ENGINE COULD NOT READ THIS" : "COULD NOT READ THIS") : "ANSWER"}</span>{p.source === "ai" && <span className="iq-source">model</span>}</div>
          {p.summary && <p className="iq-summary">{p.summary}</p>}
          {p.errors.map((e, i) => <p key={i} className="iq-error" data-testid="iq-error"><Icon name="warning" size={12} /> {e}</p>)}
          {p.answer && p.answer.length > 0 && (
            <ul className="iq-answer-list">
              {p.answer.map((l, i) => (
                <li key={i}>
                  {l.key ? <button type="button" className="iq-chip" onClick={() => onSelect(l.key!)} data-testid="iq-chip" data-key={l.key}>{l.text}</button> : <span>{l.text}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className={`iq-card proposal${blocked ? " blocked" : ""}`} data-testid="iq-proposal">
          <div className="iq-card-head">
            <span className="iq-kicker">{turn.state === "applied" ? appliedKicker(save, changeN) : turn.state === "cancelled" ? "CANCELLED" : blocked ? "PROPOSED CHANGE — NEEDS ATTENTION" : "PROPOSED CHANGE"}</span>
            {p.source === "ai" && <span className="iq-source" title="Read by the language model, checked by the expression parser">model</span>}
          </div>
          {p.summary && <p className="iq-summary" data-testid="iq-summary">{p.summary}</p>}
          {turn.state === "applied" && save?.state === "failed" && <SaveFailed save={save} onRetry={onRetrySave} />}
          {p.expression && (
            <div className="iq-expression" data-testid="iq-expression">
              <div className="iq-expression-row"><span className="iq-label">Condition</span><code className="mono">{p.expression.canonical || p.expression.text}</code></div>
              {p.expression.summary && <div className="iq-expression-row"><span className="iq-label">Reads as</span><span>{p.expression.summary}</span></div>}
              {p.expression.errors.map((e, i) => <p key={`e${i}`} className="iq-error" data-testid="iq-error"><Icon name="warning" size={12} /> {e.message}</p>)}
              {p.expression.warnings.map((w, i) => <p key={`w${i}`} className="iq-warning"><Icon name="warning" size={12} /> {w.message}</p>)}
            </div>
          )}
          {p.descriptions.length > 0 && (
            <ul className="iq-changes" data-testid="iq-changes">
              {p.descriptions.map((d, i) => <li key={i}>{d}</li>)}
            </ul>
          )}
          {p.errors.map((e, i) => <p key={i} className="iq-error" data-testid="iq-error"><Icon name="warning" size={12} /> {e}</p>)}
          {p.warnings.map((w, i) => <p key={i} className="iq-warning" data-testid="iq-warning"><Icon name="warning" size={12} /> {w}</p>)}
          {turn.reviewing && p.expression?.condition && (
            <div className="iq-review" data-testid="iq-review">
              <div className="iq-label">Structure</div>
              <RuleTree def={def} c={p.expression.condition} depth={0} />
            </div>
          )}
          {turn.reviewing && !p.expression?.condition && p.changes.length > 0 && (
            <div className="iq-review" data-testid="iq-review">
              <div className="iq-label">Change</div>
              <pre className="iq-json mono">{JSON.stringify(p.changes.map((c) => c.kind === "add_question" ? { ...c, question: { id: c.question.id, code: c.question.code, type: c.question.type, variant: c.question.variant, text: c.question.text, options: c.question.options?.map((o) => o.label) } } : c), null, 2)}</pre>
            </div>
          )}
          {turn.state === "open" && (
            <div className="iq-actions">
              <button type="button" className={`iq-btn${turn.reviewing ? " on" : ""}`} onClick={onReview} data-testid="iq-review-btn" disabled={!p.changes.length}>Review Logic</button>
              <span className="iq-spacer" />
              <button type="button" className="iq-btn" onClick={onCancel} data-testid="iq-cancel">Cancel</button>
              <button type="button" className="iq-btn primary" onClick={onApply} disabled={blocked || readOnly} data-testid="iq-apply" title={blocked ? "Fix the problems above first" : readOnly ? "Read-only" : "Apply this change (undoable)"}>Apply</button>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

/** the condition as nested groups — the structured view the brief asks for */
function RuleTree({ def, c, depth }: { def: SurveyDefinition; c: Condition; depth: number }) {
  if (c.type === "rule") return <code className="iq-rule mono">{formatCondition(def, c)}</code>;
  const label = c.op === "and" ? "ALL of" : c.op === "or" ? "ANY of" : c.children.length > 1 ? "NONE of" : "NOT";
  return (
    <div className={`iq-group ${c.op}`} data-depth={depth}>
      <span className="iq-op">{label}</span>
      <div className="iq-group-body">
        {c.children.map((k, i) => <RuleTree key={i} def={def} c={k} depth={depth + 1} />)}
      </div>
    </div>
  );
}

/** a microphone — inline, since the icon set has none */
function MicIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8" />
    </svg>
  );
}

/** the toast after an Apply (or a retried save): what is true, with the number the server gave it */
function toastApplied(s: { surveyDbId: string; toast(msg: string, kind?: "ok" | "err"): void }, n: number | null, save: SaveView | undefined, message?: string, retry = false) {
  const as = n ? `AI change ${changeNumber(n)}` : "one change (the history could not number it)";
  const lead = message ? `${message} ` : "";
  if (!save || save.state === "saving") s.toast(`${lead}Applied as ${as}. Undo from History, or ⌘Z.`);
  else if (save.state === "saved") s.toast(retry ? `Saved ${as}.` : `${lead}Applied and saved as ${as}. Undo from History, or ⌘Z.`);
  else if (save.state === "sandbox") s.toast(`${lead}Applied as ${as} — the sandbox saves nothing. Undo from History, or ⌘Z.`);
  else s.toast(`${retry ? "Still not saved" : `Applied as ${as}, but NOT saved`} — ${save.message}. Try saving again from the card.`, "err");
}
