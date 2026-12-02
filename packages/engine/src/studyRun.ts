import type { SurveyDefinition } from "@rescript/schema";
import type { ToolRisk } from "./toolRegistry.js";
import { reviewSurvey } from "./surveyReview.js";

/**
 * THE STUDY RUN (Level 5 roadmap A11, Phase 3 — 2026-12-02).
 *
 * One tracked object for a study's whole life — design, programming, testing, soft launch, fieldwork, cleaning,
 * analysis, reporting — with a CHECKPOINT each time a stage's exit test passes, so a study can be resumed (where it
 * stands and what waits for a person), audited (every checkpoint, decision and approval, with who and when) and
 * compared (two runs, stage by stage).
 *
 * AUTONOMY is a setting with four levels:
 *
 *   ask_everything            every step that changes anything waits for a person
 *   checkpoints               steps inside a stage run; moving to the next stage waits for a person
 *   run_to_fieldwork          design, programming and testing run through; moving into the soft launch and every
 *                             stage after it waits for a person
 *   run_until_spend_or_publish everything runs except what spends money, publishes, deletes data for good or sends
 *                             data outside
 *
 * At EVERY level, spending, publishing, irreversible deletion and sending data outside wait for an explicit
 * approval. That is not a default a setting can lower: `decideStep` answers "ask" for those whatever the level, and
 * a run cannot be created or changed to skip it.
 *
 * Pure: the run is data, every function returns a new run, the clock and the facts are passed in. What only the
 * server knows (completes, the survey live, open review cases, plans run, deliverables) arrives as `StudyFacts`, and
 * a fact nobody supplied is a gate that does not pass, never one that does.
 */
export const STUDY_STAGES = ["design", "programming", "testing", "soft_launch", "fieldwork", "cleaning", "analysis", "reporting"] as const;
export type StudyStage = (typeof STUDY_STAGES)[number];
export const STAGE_NAMES: Record<StudyStage, string> = { design: "Design", programming: "Programming", testing: "Testing", soft_launch: "Soft launch", fieldwork: "Fieldwork", cleaning: "Cleaning", analysis: "Analysis", reporting: "Reporting" };

export type Autonomy = "ask_everything" | "checkpoints" | "run_to_fieldwork" | "run_until_spend_or_publish";
export const AUTONOMY_LEVELS: { id: Autonomy; name: string; says: string }[] = [
  { id: "ask_everything", name: "Ask me everything", says: "Every step that changes anything waits for you." },
  { id: "checkpoints", name: "Ask at each stage", says: "Steps inside a stage run; moving to the next stage waits for you." },
  { id: "run_to_fieldwork", name: "Run until fieldwork", says: "Design, programming and testing run through; moving into the soft launch, and each stage after it, waits for you." },
  { id: "run_until_spend_or_publish", name: "Run until spend or publish", says: "Everything runs except spending money, publishing, deleting data for good or sending data outside." },
];
/** what waits for an explicit approval at every level */
export const ALWAYS_EXPLICIT: readonly ToolRisk[] = ["spend", "publish", "destructive_data", "external"];

export type StageStatus = "not_started" | "in_progress" | "awaiting_approval" | "done";
export interface GateCheck { label: string; passed: boolean; detail: string }
export interface Checkpoint {
  id: string; stage: StudyStage; at: string;
  /** the definition the gate was read on (a short hash), so a later change is visible */
  defHash: string;
  checks: GateCheck[];
  passed: boolean;
  /** what happened to the stage: moved on by the autonomy level, held for a person, approved by one, or not passed */
  decision: "advanced_automatically" | "held_for_approval" | "approved" | "not_passed";
  by?: string;
}
export interface PendingApproval { id: string; kind: "advance_stage" | "step"; stage: StudyStage; what: string; risk?: ToolRisk; tool?: string; because: string; at: string }
export interface RunEvent { at: string; what: string; by?: string }
export interface StudyRun {
  version: 1;
  surveyId: string;
  autonomy: Autonomy;
  stage: StudyStage;
  stages: Record<StudyStage, { status: StageStatus; startedAt?: string; doneAt?: string }>;
  checkpoints: Checkpoint[];
  pending: PendingApproval[];
  log: RunEvent[];
  createdAt: string;
  updatedAt: string;
}
/** what only the server knows; a missing fact never passes a gate */
export interface StudyFacts {
  live?: boolean;
  completes?: number;
  /** completes wanted from the soft launch before fieldwork opens (default 20) */
  softLaunchTarget?: number;
  /** path coverage share, 0..100 */
  coverageShare?: number | null;
  /** warnings from the cognitive pre-test */
  pretestWarnings?: number;
  /** flagged responses nobody has decided on */
  awaitingReview?: number;
  /** analyses run from the plan */
  analysesRun?: number;
  /** deliverables produced (decks, reports, documents) */
  deliverables?: number;
}

const idx = (s: StudyStage) => STUDY_STAGES.indexOf(s);
const nextStage = (s: StudyStage): StudyStage | null => STUDY_STAGES[idx(s) + 1] ?? null;
/** a short, stable hash of the definition (FNV-1a over its JSON) */
export function definitionHash(def: SurveyDefinition): string {
  const s = JSON.stringify(def);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0") + s.length.toString(16);
}
const isAutonomy = (x: unknown): x is Autonomy => AUTONOMY_LEVELS.some((a) => a.id === x);

export function createStudyRun(surveyId: string, autonomy: Autonomy, now: Date, by?: string): StudyRun {
  if (!isAutonomy(autonomy)) throw new Error(`Unknown autonomy level “${String(autonomy)}”. One of: ${AUTONOMY_LEVELS.map((a) => a.id).join(", ")}.`);
  const at = now.toISOString();
  const stages = Object.fromEntries(STUDY_STAGES.map((s) => [s, { status: "not_started" as StageStatus }])) as StudyRun["stages"];
  stages.design = { status: "in_progress", startedAt: at };
  return { version: 1, surveyId, autonomy, stage: "design", stages, checkpoints: [], pending: [], log: [{ at, what: `Study run started at “${AUTONOMY_LEVELS.find((a) => a.id === autonomy)!.name}”.`, ...(by ? { by } : {}) }], createdAt: at, updatedAt: at };
}

export function setAutonomy(run: StudyRun, autonomy: Autonomy, now: Date, by?: string): StudyRun {
  if (!isAutonomy(autonomy)) throw new Error(`Unknown autonomy level “${String(autonomy)}”.`);
  if (autonomy === run.autonomy) return run;
  const at = now.toISOString();
  return { ...run, autonomy, updatedAt: at, log: [...run.log, { at, what: `Autonomy changed from “${AUTONOMY_LEVELS.find((a) => a.id === run.autonomy)!.name}” to “${AUTONOMY_LEVELS.find((a) => a.id === autonomy)!.name}”. Spending, publishing, deleting data for good and sending data outside still wait for an explicit approval.`, ...(by ? { by } : {}) }] };
}

/**
 * May this step run without asking? Spending, publishing, irreversible deletion and sending data outside: never.
 * Reading: always. Everything else by the level.
 */
export function decideStep(run: Pick<StudyRun, "autonomy" | "stage">, step: { risk: ToolRisk; tool?: string; stage?: StudyStage }): { action: "auto" | "ask"; because: string } {
  const stage = step.stage ?? run.stage;
  if (ALWAYS_EXPLICIT.includes(step.risk)) return { action: "ask", because: `${step.tool ?? "This step"} ${step.risk === "spend" ? "spends money" : step.risk === "publish" ? "publishes to respondents" : step.risk === "external" ? "sends data outside the platform" : "deletes data for good"}; that always waits for your explicit approval, at every autonomy level.` };
  if (step.risk === "read") return { action: "auto", because: "Reading changes nothing." };
  switch (run.autonomy) {
    case "ask_everything": return { action: "ask", because: "Autonomy is “Ask me everything”." };
    case "checkpoints": return step.risk === "draft" || step.risk === "destructive_draft"
      ? { action: "auto", because: "A draft change inside the stage; it can be undone from the history." }
      : { action: "ask", because: "It changes collected data; at “Ask at each stage” that waits for you." };
    case "run_to_fieldwork": return idx(stage) < idx("soft_launch")
      ? { action: "auto", because: `The ${STAGE_NAMES[stage].toLowerCase()} stage runs through at “Run until fieldwork”.` }
      : step.risk === "draft" ? { action: "auto", because: "A draft change; it can be undone." } : { action: "ask", because: "From the soft launch on, changes to data wait for you at “Run until fieldwork”." };
    case "run_until_spend_or_publish": return { action: "auto", because: "It neither spends, publishes, deletes data for good nor sends data outside." };
  }
}

/** the exit test of a stage, read on the definition and the facts given */
export function stageGate(stage: StudyStage, def: SurveyDefinition, facts: StudyFacts): GateCheck[] {
  const r = (def as { research?: { objective?: string; hypotheses?: unknown[]; analysisPlan?: { crosstabs?: unknown[]; tests?: unknown[] }; sampleSize?: number } }).research ?? {};
  const known = (v: unknown) => v !== undefined && v !== null;
  const need = (label: string, v: number | undefined | null, min: number, unit: string): GateCheck => !known(v)
    ? { label, passed: false, detail: `Not known here (${unit} was not supplied), so the gate does not pass on its own.` }
    : { label, passed: (v as number) >= min, detail: `${v} ${unit}${(v as number) >= min ? "" : `; ${min} needed`}.` };
  switch (stage) {
    case "design": {
      const plan = (r.analysisPlan?.crosstabs?.length ?? 0) + (r.analysisPlan?.tests?.length ?? 0);
      return [
        { label: "An objective is recorded", passed: !!r.objective?.trim(), detail: r.objective?.trim() ? `“${r.objective.trim().slice(0, 80)}”` : "No objective in the research design." },
        { label: "Hypotheses are recorded", passed: (r.hypotheses?.length ?? 0) > 0, detail: `${r.hypotheses?.length ?? 0} hypothesis(es).` },
        { label: "An analysis plan exists", passed: plan > 0, detail: `${plan} planned table(s) and test(s).` },
      ];
    }
    case "programming": {
      const rev = reviewSurvey(def);
      const critical = rev.findings.filter((f) => f.severity === "critical");
      return [
        { label: "The survey has questions", passed: def.questions.length > 0, detail: `${def.questions.length} question(s).` },
        { label: "No critical finding in the review", passed: critical.length === 0, detail: critical.length ? critical.slice(0, 3).map((f) => f.message).join(" ") : "None." },
      ];
    }
    case "testing": return [
      need("Simulated respondents cover the paths", facts.coverageShare ?? undefined, 95, "% of logic goals met"),
      { label: "The pre-test raised no warning", passed: facts.pretestWarnings === 0, detail: known(facts.pretestWarnings) ? `${facts.pretestWarnings} warning(s).` : "Not known here (the pre-test was not run), so the gate does not pass on its own." },
    ];
    case "soft_launch": return [
      { label: "The survey is live", passed: facts.live === true, detail: facts.live === true ? "Live." : facts.live === false ? "Not live." : "Not known here." },
      need("The soft launch has its completes", facts.completes, facts.softLaunchTarget ?? 20, "live complete(s)"),
    ];
    case "fieldwork": return [need("The sample is complete", facts.completes, r.sampleSize && r.sampleSize > 0 ? r.sampleSize : Number.POSITIVE_INFINITY, r.sampleSize ? "live complete(s) against the planned sample" : "live complete(s) — no sample size is planned, so this needs a person")];
    case "cleaning": return [{ label: "No flagged response waits for a decision", passed: facts.awaitingReview === 0, detail: known(facts.awaitingReview) ? `${facts.awaitingReview} waiting.` : "Not known here." }];
    case "analysis": return [need("The plan's analyses have run", facts.analysesRun, 1, "analysis(es) run")];
    case "reporting": return [need("A deliverable is produced", facts.deliverables, 1, "deliverable(s)")];
  }
}

/** whether moving past this stage needs a person at this level (spend and publish steps inside it ask on their own) */
function advanceNeedsPerson(autonomy: Autonomy, stage: StudyStage): boolean {
  if (autonomy === "ask_everything" || autonomy === "checkpoints") return true;
  if (autonomy === "run_to_fieldwork") return idx(stage) >= idx("testing");
  return false;
}

let seq = 0;
const newId = (p: string, now: Date) => `${p}_${now.getTime().toString(36)}${(seq++ % 1296).toString(36).padStart(2, "0")}`;

/**
 * Read the current stage's exit test and record a checkpoint. Passed: the run moves on, or holds for a person, as the
 * autonomy level says. Not passed: recorded as such, and the run stays where it is.
 */
export function checkpoint(run: StudyRun, def: SurveyDefinition, facts: StudyFacts, now: Date, by?: string): StudyRun {
  if (run.stages[run.stage].status === "done") return run;
  const at = now.toISOString();
  const checks = stageGate(run.stage, def, facts);
  const passed = checks.every((c) => c.passed);
  const hold = passed && advanceNeedsPerson(run.autonomy, run.stage);
  const cp: Checkpoint = { id: newId("cp", now), stage: run.stage, at, defHash: definitionHash(def), checks, passed, decision: !passed ? "not_passed" : hold ? "held_for_approval" : "advanced_automatically", ...(by ? { by } : {}) };
  let out: StudyRun = { ...run, checkpoints: [...run.checkpoints, cp], updatedAt: at };
  const name = STAGE_NAMES[run.stage];
  if (!passed) return { ...out, log: [...out.log, { at, what: `${name}: the exit test did not pass (${checks.filter((c) => !c.passed).map((c) => c.label.toLowerCase()).join("; ")}).`, ...(by ? { by } : {}) }] };
  if (hold) {
    if (out.pending.some((p) => p.kind === "advance_stage" && p.stage === run.stage)) return out;
    const next = nextStage(run.stage);
    out = { ...out, stages: { ...out.stages, [run.stage]: { ...out.stages[run.stage], status: "awaiting_approval" } }, pending: [...out.pending, { id: newId("ap", now), kind: "advance_stage", stage: run.stage, what: next ? `Move from ${name} to ${STAGE_NAMES[next]}` : `Close ${name} and the study`, because: `The exit test passed; at “${AUTONOMY_LEVELS.find((a) => a.id === run.autonomy)!.name}” moving on waits for you.`, at }] };
    return { ...out, log: [...out.log, { at, what: `${name}: the exit test passed; waiting for approval to move on.`, ...(by ? { by } : {}) }] };
  }
  return advance(out, now, by, "advanced_automatically");
}

function advance(run: StudyRun, now: Date, by: string | undefined, how: "advanced_automatically" | "approved"): StudyRun {
  const at = now.toISOString();
  const next = nextStage(run.stage);
  const stages = { ...run.stages, [run.stage]: { ...run.stages[run.stage], status: "done" as StageStatus, doneAt: at } };
  if (next) stages[next] = { status: "in_progress", startedAt: at };
  const what = `${STAGE_NAMES[run.stage]} done${how === "approved" ? " (approved)" : " (moved on by the autonomy level)"}${next ? `; ${STAGE_NAMES[next]} started.` : "; the study is complete."}`;
  return { ...run, stage: next ?? run.stage, stages, pending: run.pending.filter((p) => !(p.kind === "advance_stage" && p.stage === run.stage)), updatedAt: at, log: [...run.log, { at, what, ...(by ? { by } : {}) }] };
}

/** a person approves one waiting item; approving a stage's move records it on the checkpoint */
export function approve(run: StudyRun, pendingId: string, now: Date, by: string): StudyRun {
  const p = run.pending.find((x) => x.id === pendingId);
  if (!p) throw new Error("Nothing is waiting with that id; it may already have been decided.");
  if (!by) throw new Error("An approval needs the person who gives it.");
  const at = now.toISOString();
  if (p.kind === "advance_stage") {
    if (p.stage !== run.stage) throw new Error("That approval is for a stage the run has already left.");
    const checkpoints = run.checkpoints.map((c, i, all) => (i === all.length - 1 && c.stage === p.stage && c.decision === "held_for_approval" ? { ...c, decision: "approved" as const, by } : c));
    return advance({ ...run, checkpoints }, now, by, "approved");
  }
  return { ...run, pending: run.pending.filter((x) => x.id !== pendingId), updatedAt: at, log: [...run.log, { at, what: `Approved: ${p.what}.`, by }] };
}

/** a step that must ask is put on the waiting list (the caller runs it once it is approved) */
export function requestStep(run: StudyRun, step: { tool: string; risk: ToolRisk; what: string }, now: Date): { run: StudyRun; decision: ReturnType<typeof decideStep>; pendingId: string | null } {
  const decision = decideStep(run, step);
  if (decision.action === "auto") return { run, decision, pendingId: null };
  const at = now.toISOString();
  const id = newId("ap", now);
  return { run: { ...run, pending: [...run.pending, { id, kind: "step", stage: run.stage, what: step.what, risk: step.risk, tool: step.tool, because: decision.because, at }], updatedAt: at }, decision, pendingId: id };
}

/** where to pick up: the stage, what waits, and the last checkpoint */
export function resumePoint(run: StudyRun): { stage: StudyStage; status: StageStatus; waiting: PendingApproval[]; lastCheckpoint: Checkpoint | null; complete: boolean } {
  const complete = run.stage === "reporting" && run.stages.reporting.status === "done";
  return { stage: run.stage, status: run.stages[run.stage].status, waiting: run.pending, lastCheckpoint: run.checkpoints[run.checkpoints.length - 1] ?? null, complete };
}

/** two runs side by side, stage by stage: how long each took, how many tries its gate needed, who approved */
export function compareRuns(a: StudyRun, b: StudyRun): { stage: StudyStage; a: StageSummary; b: StageSummary }[] {
  return STUDY_STAGES.map((s) => ({ stage: s, a: summary(a, s), b: summary(b, s) }));
}
export interface StageSummary { status: StageStatus; hours: number | null; tries: number; approvedBy: string | null }
function summary(run: StudyRun, s: StudyStage): StageSummary {
  const st = run.stages[s];
  const cps = run.checkpoints.filter((c) => c.stage === s);
  const hours = st.startedAt && st.doneAt ? Math.round(((Date.parse(st.doneAt) - Date.parse(st.startedAt)) / 3_600_000) * 10) / 10 : null;
  return { status: st.status, hours, tries: cps.length, approvedBy: cps.find((c) => c.decision === "approved")?.by ?? null };
}

/** a stored run, read defensively: anything that is not a run of this version is refused, never half-trusted */
export function readStudyRun(x: unknown): StudyRun | null {
  const r = x as StudyRun | null;
  if (!r || r.version !== 1 || !isAutonomy(r.autonomy) || !STUDY_STAGES.includes(r.stage) || !r.stages || !Array.isArray(r.checkpoints) || !Array.isArray(r.pending) || !Array.isArray(r.log)) return null;
  return r;
}
