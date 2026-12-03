"use client";
import { ImportIntelligence } from "./ImportIntelligence";
import React from "react";
import { ImportTests } from "./ImportTests";
import type { SurveyDefinition } from "@rescript/schema";
import { Icon } from "../ui/Icon";
import { ImportReview } from "./ImportReview";
import { formatCharge, type ReviewLine } from "../../lib/import/chat";

/**
 * THE IMPORT CARD — one file's way through the Super Intelligent import
 * (the import brief §2, §15–§17, §33–§35, §39), as a turn in the Intelligent
 * conversation:
 *
 *   estimating → ESTIMATE      what the file is (by content), how big, what it
 *                              would cost; choose the scope and the target
 *   running    → PREVIEW       detected → created, confidence, risks by
 *                              severity, the source → Rescript map; the
 *                              actual charge
 *              → created / merged / cancelled
 *
 * Nothing is written until the programmer presses Create project (a new,
 * separate project) or Add to this survey (one undoable edit, beside what is
 * there — nothing overwritten). The card only renders; IntelligentView owns
 * the requests.
 */

export type ImportScope = "full" | "structure" | "questions";
export interface ImportIssue { location: string; type: string; severity: "high" | "medium" | "low" | "info"; message: string; suggestion?: string; autoAttempted: boolean; refs?: string[] }
interface Stats { questions: number; blocks: number; pages: number; pageBreaks: number; embeddedFields: number; hiddenVariables: number; displayLogic: number; skipLogic: number; branches: number; randomizers: number; loops: number; quotas: number; validations: number; customLogic: number }
/** measured per-feature fidelity (packages/import report.ts `ImportFidelity`) */
export interface FeatureFidelity { feature: string; label: string; detected: number; imported: number; partial: number; unsupported: number; examples: { partial: string[]; unsupported: string[] }; reasons: string[] }
export interface ImportFidelity {
  features: FeatureFidelity[];
  totals: { detected: number; imported: number; partial: number; unsupported: number };
  importedPct: number | null;
  unresolved: { location: string; ref: string; kind: string; message: string }[];
  assets: { url: string; location: string; role: string; hosting: string; risk: "ok" | "platform_hosted" | "no_url" }[];
  languages: { code: string; strings: number }[];
  elements: { type: string; count: number; handled: "read" | "ignored" | "unsupported"; note?: string }[];
}
/** what the engine found when it checked and walked the result (packages/import verify.ts) */
export interface ImportVerification {
  structure: { checked: number; ok: number; findings: { level: "error" | "warning"; sourceId: string; message: string }[] };
  runtime: { walks: { strategy: string; seed: number; pages: number; questions: number; end: string | null; loops: number; error: string | null }[]; placed: number; reached: number; unreachable: { id: string; code: string; reason: "by_source" | "no_walk" }[]; unanswerable: { id: string; code: string; message: string }[]; errors: string[]; endStatuses: string[] };
  analysis: { variablesKept: number; variablesRenamed: { source: string; rescript: string }[]; codesKept: number; codesChanged: { question: string; source: string; rescript: string }[]; rowsKept: number };
  /** I8: behavioural equivalence — the source's rules run on the engine, met and not met (apart from structure) */
  behaviour?: ImportBehaviour;
  /** synthetic respondents for carried lists, masks, loops and pipes (packages/import dynamicSim.ts) */
  dynamics?: ImportDynamicSimulation;
  ok: boolean;
}
export interface ImportDynamicSimulation {
  scenarios: { id: string; feature: string; target: string; scenario: string; result: "pass" | "fail"; expected: string; observed: string }[];
  passed: number; failed: number; error?: string;
}
/** the dynamic relationships, checked and self-corrected (packages/import reconstruct.ts) */
export type ImportReconCategory = "reconstructed" | "alternative" | "confirm" | "partial" | "unsupported";
export interface ImportReconstruction {
  items: { category: ImportReconCategory; feature: string; location: string; questionId?: string; original: string; interpretation: string; implementation: string; why: string; action?: string }[];
  counts: Record<ImportReconCategory, number>;
  byFeature: Record<string, Record<ImportReconCategory, number>>;
  passes: number;
}
export interface ImportBehaviour {
  scenarios: { id: string; rule: string; kind: string; met: boolean; given: string[]; result: "pass" | "fail" | "not_testable" | "not_run"; observed: string }[];
  passed: number; failed: number; notTestable: number; notRun: number; error?: string;
}
export interface ImportReport {
  source: { platform: string; format: string; fileName: string; title?: string; label: string; reasons: string[] };
  scope: ImportScope; detected: Stats; created: Stats | null;
  converted: ImportIssue[]; review: ImportIssue[]; risks: Record<"high" | "medium" | "low" | "info", ImportIssue[]>;
  confidence: Record<string, number>; validation: { errors: number; warnings: number; deployable: boolean } | null;
  merge?: { unchanged: string[]; changed: { source: string; rescript: string; differences: string[] }[]; added: string[] };
  summary: string[]; audit: string[]; ok: boolean;
  fidelity?: ImportFidelity;
  /** I5: the decisions the source left open */
  clarifications?: ImportClarification[];
  reconstruction?: ImportReconstruction;
  /** I5: quota counts carried over and each language version checked */
  fieldState?: ImportFieldState | null;
}
export interface ImportFieldState {
  quotas: { quotaId: string; quota: string; cells: number; maximum: number; carried: number; cellsWithCounts: number; full: { label: string; carried: number; maximum: number }[]; sources: string[] }[];
  quotaCountsNote: string | null;
  languages: { code: string; total: number; translated: number; percent: number; missingCount: number; missing: string[]; staleCount: number; invalid: { label: string; kind: string; message: string }[]; complete: boolean }[];
  languagesNote: string | null;
}
export interface ImportDecision { id: string; type: string; [k: string]: unknown }
export interface ImportClarification {
  id: string; kind: string; question: string; evidence: string; location: string; questionId?: string;
  recommended: { label: string; decision: ImportDecision } | null; because?: string; suggestedBy?: "rules" | "ai";
  alternatives: { label: string; decision: ImportDecision }[];
}
export interface ImportJob {
  fileName: string;
  size: number;
  stage: "estimating" | "estimated" | "running" | "ready" | "failed" | "creating" | "created" | "merged" | "cancelled" | "rolled_back";
  scope: ImportScope;
  into: "new" | "merge";
  detection?: { format: string; platform: string; label: string; confidence: string; reasons: string[] };
  workload?: { questions: number; logicRules: number; customLogic: number; ambiguous: number; aiRequests: number } | null;
  title?: string | null;
  estimate?: { import: { customerCharge: number }; deepAnalysis: { requests: number; customerCharge: number; unavailable?: boolean }; currency: string };
  actual?: { customerCharge: number; currency: string };
  definition?: SurveyDefinition | null;
  report?: ImportReport;
  mapping?: { kind: string; source: string; rescript: string; reason?: string }[];
  verification?: ImportVerification | { error: string } | null;
  error?: string;
  createdId?: string;
  panel?: "issues" | "map" | "fidelity" | null;
  /** the survey as it was when a merge was previewed — applied only onto that */
  basedOn?: SurveyDefinition;
  /** I4: the import session this run was recorded as (history, the file for 90 days, rollback) */
  sessionId?: string;
  sessionExpiresAt?: string;
  sessionNote?: string;
  rollingBack?: boolean;
  /** I11: what earlier imports taught, as it applies to this one */
  learned?: { available: boolean; note?: string; lessons: number; usedOnQuestions: number; hints: { sentence: string; questions: { id: string; code: string }[] }[] };
  /** I5: the option chosen per clarification (index into [recommended, ...alternatives]) */
  answers?: Record<string, number>;
  deciding?: boolean;
  suggesting?: boolean;
  /** I7: the blocks chosen for the last re-run (absent = all), whether the review is open, the server's switches */
  blocks?: string[];
  /** every block the source has (from the first run) — a selection's report lists only the chosen ones */
  allBlocks?: { id: string; title: string; questions: number }[];
  reviewOpen?: boolean;
  features?: { review: boolean };
  suggested?: { suggested: number; asked: number } | null;
  /** 2026-11-13: the orchestrated import — stages, understanding, plain questions, final report (when the server ran it) */
  intelligence?: import("@rescript/import").IntelligenceView | null;
  /** the last round's outcome: how many answers were applied, and the ones refused with why */
  decided?: { applied: number; rejected: { id: string; reason: string }[] };
}

const ROWS: [keyof Stats, string][] = [
  ["questions", "Questions"], ["blocks", "Blocks"], ["pageBreaks", "Page breaks"], ["embeddedFields", "Embedded variables"], ["hiddenVariables", "Hidden variables"],
  ["displayLogic", "Display logic"], ["skipLogic", "Skip rules"], ["branches", "Branches"], ["randomizers", "Randomizers"], ["loops", "Loops"], ["quotas", "Quotas"], ["validations", "Validation rules"],
];
const SCOPES: { id: ImportScope; label: string; about: string }[] = [
  { id: "full", label: "Full migration", about: "questions, structure, logic, quotas" },
  { id: "structure", label: "Structure only", about: "questions, blocks, pages, loops, embedded data — no logic" },
  { id: "questions", label: "Questions only", about: "questions and their options, one page each" },
];
const CONF: [string, string][] = [["confirmed", "Confirmed"], ["high", "High confidence"], ["review", "Needs review"], ["ambiguous", "Ambiguous"], ["unsupported", "Unsupported"]];

export function ImportCard({ job, onPatch, onRun, onCreate, onMerge, onCancel, onReviewAfter, onRollback, onDecide, onAnswer, onSuggest, onRerun, readOnly, sandbox }: {
  job: ImportJob;
  onPatch(p: Partial<ImportJob>): void;
  onRun(): void; onCreate(): void; onMerge(): void; onCancel(): void; onReviewAfter(): void; onRollback?(): void;
  onDecide?(decisions: ImportDecision[]): void;
  /** 2026-11-13: answer the orchestrated import's questions in place */
  onAnswer?(answers: import("@rescript/import").ClarificationAnswer[]): void;
  onSuggest?(): void;
  onRerun?(blocks: string[] | undefined): void;
  readOnly: boolean; sandbox: boolean;
}) {
  const cur = job.estimate?.currency ?? "USD";
  const r = job.report;
  const done = job.stage === "created" || job.stage === "merged";
  const rolledBack = job.stage === "rolled_back";
  return (
    <article className={`iq-turn ${done ? "applied" : job.stage === "cancelled" || rolledBack ? "cancelled" : "open"}`} data-testid="iq-import" data-stage={job.stage} data-format={job.detection?.format ?? ""}>
      <div className="iq-said"><Icon name="upload" size={13} /> <span>Import <b>{job.fileName}</b> <span className="iqi-dim">({(job.size / 1024).toFixed(job.size < 10240 ? 1 : 0)} KB)</span></span></div>
      <div className={`iq-card proposal${job.stage === "failed" ? " blocked" : ""}`}>
        <div className="iq-card-head">
          <span className="iq-kicker">{KICKER[job.stage]}</span>
          {job.detection && <span className="iq-source" data-testid="iqi-detected" title={job.detection.reasons.join(" · ")}>{job.detection.label}</span>}
          {job.detection && <span className="iqi-dim" data-testid="iqi-detect-confidence">detected by content · {job.detection.confidence} confidence</span>}
        </div>

        {(job.stage === "estimating" || job.stage === "running" || job.stage === "creating") && <div className="iq-thinking" data-testid="iqi-busy"><span className="iq-dot" /><span className="iq-dot" /><span className="iq-dot" /></div>}
        {job.error && <p className="iq-error" data-testid="iqi-error" role="alert"><Icon name="warning" size={12} /> {job.error}</p>}

        {job.stage === "estimated" && job.workload && (
          <>
            {job.title && <p className="iq-summary" data-testid="iqi-title">“{job.title}”</p>}
            <p className="iqi-work" data-testid="iqi-workload">
              {job.workload.questions} questions · {job.workload.logicRules} logic rules · {job.workload.customLogic} custom code item{job.workload.customLogic === 1 ? "" : "s"}{job.workload.ambiguous ? ` · ${job.workload.ambiguous} ambiguous instruction${job.workload.ambiguous === 1 ? "" : "s"}` : ""}
            </p>
            <fieldset className="iqi-choice" data-testid="iqi-scope">
              <legend className="iq-label">Scope — what to migrate</legend>
              {SCOPES.map((s) => (
                <label key={s.id} className={job.scope === s.id ? "on" : ""}>
                  <input type="radio" name={`scope-${job.fileName}`} checked={job.scope === s.id} onChange={() => onPatch({ scope: s.id })} data-testid={`iqi-scope-${s.id}`} />
                  <span><b>{s.label}</b> <span className="iqi-dim">{s.about}</span></span>
                </label>
              ))}
            </fieldset>
            <fieldset className="iqi-choice" data-testid="iqi-into">
              <legend className="iq-label">Into</legend>
              <label className={job.into === "new" ? "on" : ""}><input type="radio" name={`into-${job.fileName}`} checked={job.into === "new"} onChange={() => onPatch({ into: "new" })} data-testid="iqi-into-new" /> <span><b>A new project</b> <span className="iqi-dim">this survey is not touched</span></span></label>
              <label className={job.into === "merge" ? "on" : ""}><input type="radio" name={`into-${job.fileName}`} checked={job.into === "merge"} onChange={() => onPatch({ into: "merge" })} data-testid="iqi-into-merge" disabled={readOnly} /> <span><b>This survey</b> <span className="iqi-dim">added beside what is here — nothing overwritten; identical questions are not duplicated</span></span></label>
            </fieldset>
            {job.estimate && (
              <div className="iqi-cost" data-testid="iqi-estimate">
                <span className="iq-label">Estimated cost</span>
                <span data-testid="iqi-estimate-import">Import: <b>{formatCharge(job.estimate.import.customerCharge, cur)}</b> <span className="iqi-dim">— reading and reconstruction are deterministic; no AI is used</span></span>
                {job.estimate.deepAnalysis.requests > 0 && (
                  <span data-testid="iqi-estimate-deep">Deep custom logic analysis (optional, after import): {job.estimate.deepAnalysis.unavailable ? <span className="iqi-dim">no language model is configured on this Studio</span> : <><b>≈ {formatCharge(job.estimate.deepAnalysis.customerCharge, cur)}</b> <span className="iqi-dim">for {job.estimate.deepAnalysis.requests} item{job.estimate.deepAnalysis.requests === 1 ? "" : "s"}, each run only when you ask</span></>}</span>
                )}
              </div>
            )}
            <div className="iq-actions">
              <span className="iq-spacer" />
              <button type="button" className="iq-btn" onClick={onCancel} data-testid="iqi-cancel">Cancel</button>
              <button type="button" className="iq-btn primary" onClick={onRun} data-testid="iqi-run">Analyze &amp; preview</button>
            </div>
          </>
        )}

        {r && (job.stage === "ready" || job.stage === "creating" || done || job.stage === "cancelled") && (
          <>
            {/* 2026-11-13: with the orchestrated import, its stages and questions come first — right under the headline; the detail tables follow */}
            {r.summary.slice(0, job.intelligence ? 2 : r.summary.length).map((line, i) => <p key={i} className={i === 0 ? "iq-summary" : "iqi-line"} data-testid="iqi-summary">{line}</p>)}
            {job.stage === "ready" && job.intelligence && <ImportIntelligence data={job.intelligence} busy={job.deciding} canAnswer={!!job.sessionId && !!onAnswer} onAnswer={(a) => onAnswer?.(a)} />}
            {job.stage !== "ready" && job.intelligence?.final && <p className="iqi-line" data-testid="iqx-final-line">{job.intelligence.final.headline}</p>}
            <table className="iqi-table" data-testid="iqi-preview">
              <thead><tr><th /><th>Detected</th><th>Created</th></tr></thead>
              <tbody>
                {ROWS.filter(([k]) => r.detected[k] || r.created?.[k]).map(([k, label]) => (
                  <tr key={k} data-row={k}><td>{label}</td><td className="mono">{r.detected[k]}</td><td className="mono">{r.created ? r.created[k] : "—"}</td></tr>
                ))}
              </tbody>
            </table>
            <div className="iqi-badges" data-testid="iqi-confidence">
              {CONF.filter(([k]) => r.confidence[k]).map(([k, label]) => <span key={k} className={`iqi-badge c-${k}`} data-level={k}>{label} <b>{r.confidence[k]}</b></span>)}
              <span className="iqi-sep" />
              {(["high", "medium", "low"] as const).map((sv) => <span key={sv} className={`iqi-badge r-${sv}`} data-testid={`iqi-risk-${sv}`}>{sv} risk <b>{r.risks[sv].length}</b></span>)}
            </div>
            {r.fidelity && (r.fidelity.totals.detected > 0 || job.verification) && <FidelityBar f={r.fidelity} verification={job.verification} />}
            {r.fieldState && (r.fieldState.quotas.length > 0 || r.fieldState.languages.length > 0) && <FieldStatePanel f={r.fieldState} />}
            {job.actual && <p className="iqi-dim" data-testid="iqi-actual">Charged for this import: <b>{formatCharge(job.actual.customerCharge, job.actual.currency)}</b>{job.estimate ? ` (estimated ${formatCharge(job.estimate.import.customerCharge, cur)})` : ""}</p>}

            {job.sessionId && <p className="iqi-dim" data-testid="iqi-session">Recorded in the import history{job.sessionExpiresAt ? ` · the file is kept until ${new Date(job.sessionExpiresAt).toLocaleDateString()}` : ""}{job.sessionNote ? ` · ${job.sessionNote}` : ""}</p>}
            {!job.sessionId && job.sessionNote && <p className="iqi-dim" data-testid="iqi-session">{job.sessionNote}</p>}
            {/* 2026-11-13: the orchestrated import shows its own stages and questions; the earlier question list stays for a merge, which has no orchestrated run */}
{job.stage === "ready" && !!job.learned?.hints.length && (
              <div className="iqi-clarify" data-testid="iqi-learned">
                <p className="iqi-clarify-q">From your earlier imports</p>
                <ul>{job.learned.hints.map((h) => <li key={h.sentence} data-testid="iqi-learned-hint">{h.sentence}</li>)}</ul>
                <p className="iqi-dim">Nothing was changed for you: these are the kinds of question you have usually re-typed after an import.</p>
              </div>
            )}
            {job.sessionId && job.into === "new" && (job.stage === "ready" || job.stage === "created") && job.definition && <ImportTests sessionId={job.sessionId} projectId={job.stage === "created" ? job.createdId ?? null : null} />}
                        {job.stage === "ready" && !job.intelligence && !!r.clarifications?.length && <Clarifications job={job} items={r.clarifications} onPatch={onPatch} onDecide={onDecide} onSuggest={onSuggest} />}
            {job.stage === "ready" && job.decided && <p className="iqi-dim" data-testid="iqi-decided">{job.decided.applied} answer{job.decided.applied === 1 ? "" : "s"} applied; the preview was re-analysed{job.decided.rejected.length ? ` · refused: ${job.decided.rejected.map((x) => x.reason).join("; ")}` : ""}.</p>}
            {job.reviewOpen && <ImportReview job={job} onClose={() => onPatch({ reviewOpen: false })} onRerun={(b) => onRerun?.(b)} renderQuestions={() => <Clarifications job={job} items={r.clarifications ?? []} onPatch={onPatch} onDecide={onDecide} onSuggest={onSuggest} />} />}
            {job.blocks?.length ? <p className="iqi-dim" data-testid="iqi-blocks-note">Only {job.blocks.length} selected block{job.blocks.length === 1 ? "" : "s"} are in this preview.</p> : null}
            {job.panel === "issues" && <IssueList report={r} />}
            {job.panel === "map" && job.mapping && <MapTable mapping={job.mapping} />}
            {job.panel === "fidelity" && r.fidelity && <FidelityDetail f={r.fidelity} verification={job.verification} />}

            <div className="iq-actions">
              <button type="button" className={`iq-btn${job.panel === "issues" ? " on" : ""}`} onClick={() => onPatch({ panel: job.panel === "issues" ? null : "issues" })} data-testid="iqi-issues-btn">Review issues ({r.review.length})</button>
              {job.stage === "ready" && job.sessionId && job.features?.review !== false && <button type="button" className="iq-btn" onClick={() => onPatch({ reviewOpen: true })} data-testid="iqi-review-open">Open full review</button>}
              {r.fidelity && (r.fidelity.totals.detected > 0 || job.verification) && <button type="button" className={`iq-btn${job.panel === "fidelity" ? " on" : ""}`} onClick={() => onPatch({ panel: job.panel === "fidelity" ? null : "fidelity" })} data-testid="iqi-fidelity-btn">Fidelity report</button>}
              <button type="button" className={`iq-btn${job.panel === "map" ? " on" : ""}`} onClick={() => onPatch({ panel: job.panel === "map" ? null : "map" })} data-testid="iqi-map-btn">Source → Rescript map</button>
              <span className="iq-spacer" />
              {job.stage === "ready" && <button type="button" className="iq-btn" onClick={onCancel} data-testid="iqi-cancel">Cancel</button>}
              {job.stage === "ready" && job.into === "new" && (
                <button type="button" className="iq-btn primary" onClick={onCreate} disabled={!job.definition || sandbox} data-testid="iqi-create" title={sandbox ? "The sandbox cannot create projects — sign in to the Studio" : "Create a new project from this import"}>Create project</button>
              )}
              {job.stage === "ready" && job.into === "merge" && (
                <button type="button" className="iq-btn primary" onClick={onMerge} disabled={!job.definition || readOnly} data-testid="iqi-merge" title={readOnly ? "Read-only" : "Add the imported questions and structure to this survey (undoable)"}>Add to this survey</button>
              )}
              {job.stage === "created" && job.createdId && <a className="iq-btn primary" href={`/studio/${job.createdId}?mode=intelligent`} data-testid="iqi-open">Open the new project</a>}
              {job.stage === "merged" && <button type="button" className="iq-btn primary" onClick={onReviewAfter} data-testid="iqi-review-after">What needs review?</button>}
              {done && job.sessionId && onRollback && <button type="button" className="iq-btn" onClick={onRollback} disabled={job.rollingBack || (job.stage === "merged" && readOnly)} data-testid="iqi-rollback" title={job.stage === "created" ? "Delete the project this import created (refused once it has responses)" : "Restore the survey as it was before this import"}>{job.rollingBack ? "Rolling back…" : "Roll back this import"}</button>}
            </div>
          </>
        )}
        {job.stage === "failed" && (
          <div className="iq-actions"><span className="iq-spacer" /><button type="button" className="iq-btn" onClick={onCancel} data-testid="iqi-cancel">Dismiss</button></div>
        )}
      </div>
    </article>
  );
}

const KICKER: Record<ImportJob["stage"], string> = {
  estimating: "READING THE FILE", estimated: "IMPORT — ESTIMATE", running: "RECONSTRUCTING", ready: "IMPORT PREVIEW",
  failed: "IMPORT — COULD NOT READ", creating: "CREATING THE PROJECT", created: "IMPORTED — NEW PROJECT", merged: "IMPORTED INTO THIS SURVEY", cancelled: "IMPORT CANCELLED", rolled_back: "IMPORT ROLLED BACK",
};

function IssueList({ report }: { report: ImportReport }) {
  const groups = (["high", "medium", "low", "info"] as const).filter((s) => report.risks[s].length);
  if (!groups.length) return <p className="iqi-dim" data-testid="iqi-issues">Nothing to review — every element was migrated one-to-one.</p>;
  return (
    <div className="iq-review iqi-issues" data-testid="iqi-issues">
      {groups.map((sv) => (
        <section key={sv}>
          <div className="iq-label">{sv === "info" ? "Notes" : `${sv} risk`} · {report.risks[sv].length}</div>
          <ul>
            {report.risks[sv].slice(0, 200).map((i, n) => (
              <li key={n} data-severity={i.severity} data-type={i.type} data-testid="iqi-issue">
                <span className="iqi-loc mono">{i.location}</span> <span className="iqi-type">{i.type.replace(/_/g, " ")}</span>
                <div>{i.message}</div>
                {i.suggestion && <div className="iqi-dim">→ {i.suggestion}</div>}
                <div className="iqi-dim">{i.autoAttempted ? "An automatic conversion was attempted." : "Not converted automatically."}</div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------ fidelity: the measured line and the detailed view */

const isVerification = (v: ImportJob["verification"]): v is ImportVerification => !!v && !("error" in v);

function FidelityBar({ f, verification }: { f: ImportFidelity; verification: ImportJob["verification"] }) {
  const t = f.totals;
  const pct = (n: number) => `${Math.round((n / t.detected) * 100)}%`;
  const v = isVerification(verification) ? verification : null;
  const measured = t.detected > 0;
  return (
    <div className="iqi-fidelity" data-testid="iqi-fidelity" data-pct={f.importedPct ?? ""} data-verified={v ? String(v.ok) : verification && "error" in verification ? "error" : "none"}>
      {measured && (
        <div className="iqi-fid-bar" role="img" aria-label={`${t.imported} of ${t.detected} elements as-is, ${t.partial} changed, ${t.unsupported} not reproduced`} title={`${t.imported} as-is · ${t.partial} with a change · ${t.unsupported} not reproduced`}>
          <span className="imported" style={{ width: pct(t.imported) }} />
          <span className="partial" style={{ width: pct(t.partial) }} />
          <span className="unsupported" style={{ width: pct(t.unsupported) }} />
        </div>
      )}
      <div className="iqi-fid-line">
        {measured ? <span data-testid="iqi-fidelity-pct"><b>{f.importedPct}%</b> of {t.detected} source elements as-is</span> : <span className="iqi-dim" data-testid="iqi-fidelity-none">No source element was counted for fidelity — this source carries nothing the inventory tracks in this scope.</span>}
        {t.partial > 0 && <span className="iqi-dim">· {t.partial} with a change</span>}
        {t.unsupported > 0 && <span className="iqi-dim">· {t.unsupported} not reproduced</span>}
        {f.unresolved.length > 0 && <span className="iqi-fid-warn" data-testid="iqi-unresolved-count">· {f.unresolved.length} unresolved reference{f.unresolved.length === 1 ? "" : "s"}</span>}
        {v && <span className={`iqi-fid-verify${v.ok ? "" : " warn"}`} data-testid="iqi-verify">· engine check: {v.runtime.reached}/{v.runtime.placed} questions reached, {v.runtime.endStatuses.join(" / ") || "no end"}{v.structure.findings.some((x) => x.level === "error") ? `, ${v.structure.findings.filter((x) => x.level === "error").length} structural error${v.structure.findings.filter((x) => x.level === "error").length === 1 ? "" : "s"}` : ""}{v.runtime.errors.length ? `, ${v.runtime.errors.length} runtime error${v.runtime.errors.length === 1 ? "" : "s"}` : ""}</span>}
        {verification && "error" in verification && <span className="iqi-fid-warn" data-testid="iqi-verify">· {verification.error}</span>}
        {v?.behaviour && v.behaviour.scenarios.length > 0 && (
          <span className={`iqi-fid-verify${v.behaviour.failed ? " warn" : ""}`} data-testid="iqi-behaviour" data-passed={v.behaviour.passed} data-failed={v.behaviour.failed}>
            · behaviour: {v.behaviour.passed} of {v.behaviour.scenarios.length} logic scenarios behave as the source says{v.behaviour.failed ? `, ${v.behaviour.failed} do not` : ""}{v.behaviour.notTestable ? `, ${v.behaviour.notTestable} not testable` : ""}{v.behaviour.notRun ? `, ${v.behaviour.notRun} not run` : ""}
          </span>
        )}
        {v?.dynamics && (v.dynamics.scenarios.length > 0 || v.dynamics.error) && (
          <span className={`iqi-fid-verify${v.dynamics.failed || v.dynamics.error ? " warn" : ""}`} data-testid="iqi-dynamics" data-passed={v.dynamics.passed} data-failed={v.dynamics.failed}>
            · dynamic lists, loops and piping: {v.dynamics.error ? `not checked — ${v.dynamics.error}` : `${v.dynamics.passed} of ${v.dynamics.scenarios.length} respondent scenarios behave as expected${v.dynamics.failed ? `, ${v.dynamics.failed} do not` : ""}`}
          </span>
        )}
      </div>
    </div>
  );
}

function FidelityDetail({ f, verification }: { f: ImportFidelity; verification: ImportJob["verification"] }) {
  const v = isVerification(verification) ? verification : null;
  return (
    <div className="iq-review iqi-fid-detail" data-testid="iqi-fidelity-detail">
      <div className="iq-label">By feature — every source element, and what became of it</div>
      <div className="iqi-map-scroll">
        <table className="iqi-table">
          <thead><tr><th>Feature</th><th>Detected</th><th>As-is</th><th>Changed</th><th>Not reproduced</th><th>Why / where</th></tr></thead>
          <tbody>
            {f.features.map((x) => (
              <tr key={x.feature} data-feature={x.feature} data-testid="iqi-fidelity-row" data-imported={x.imported} data-detected={x.detected}>
                <td>{x.label}</td><td className="mono">{x.detected}</td><td className="mono">{x.imported}</td><td className="mono">{x.partial || ""}</td><td className="mono">{x.unsupported || ""}</td>
                <td className="iqi-dim">{[...(x.examples.unsupported.length ? [`not reproduced: ${x.examples.unsupported.join(", ")}`] : []), ...(x.examples.partial.length ? [`changed: ${x.examples.partial.join(", ")}`] : []), ...x.reasons].join(" · ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {f.unresolved.length > 0 && (
        <section data-testid="iqi-unresolved">
          <div className="iq-label">Unresolved references · {f.unresolved.length}</div>
          <ul>{f.unresolved.map((u, i) => <li key={i} data-testid="iqi-unresolved-row"><span className="iqi-loc mono">{u.location}</span> <span className="iqi-type">{u.kind} {u.ref}</span><div>{u.message}</div></li>)}</ul>
        </section>
      )}
      {f.assets.length > 0 && (
        <section data-testid="iqi-assets">
          <div className="iq-label">Images and files · {f.assets.length}</div>
          <ul>{f.assets.map((a, i) => <li key={i} data-risk={a.risk} data-testid="iqi-asset"><span className="iqi-loc mono">{a.location}</span> <span className="iqi-type">{a.role.replace(/_/g, " ")}</span><div className="mono">{a.url}</div><div className="iqi-dim">{a.risk === "ok" ? "External URL — carried as a reference; check it is reachable from the survey." : a.risk === "platform_hosted" ? "Hosted by the source platform — it stops resolving when that account closes. Download it and upload it here." : "A library id with no URL in the file — upload the image here."}</div></li>)}</ul>
        </section>
      )}
      {f.languages.length > 0 && <p className="iqi-dim" data-testid="iqi-languages">Translations imported for review: {f.languages.map((l) => `${l.code} (${l.strings} strings)`).join(", ")}.</p>}
      {f.elements.length > 0 && <p className="iqi-dim" data-testid="iqi-elements">File contents: {f.elements.map((e) => `${e.type} × ${e.count} (${e.handled})`).join(", ")}.</p>}
      {v && (
        <section data-testid="iqi-verification">
          <div className="iq-label">Engine verification</div>
          <p>Structure: {v.structure.ok} of {v.structure.checked} source elements match{v.structure.findings.length ? ` · ${v.structure.findings.length} finding${v.structure.findings.length === 1 ? "" : "s"}` : ""}. Data: {v.analysis.variablesKept} variable name{v.analysis.variablesKept === 1 ? "" : "s"} kept{v.analysis.variablesRenamed.length ? `, ${v.analysis.variablesRenamed.length} renamed (recorded in the map)` : ""}; {v.analysis.codesKept} choice code{v.analysis.codesKept === 1 ? "" : "s"} kept{v.analysis.codesChanged.length ? `, ${v.analysis.codesChanged.length} changed` : ""}; {v.analysis.rowsKept} row{v.analysis.rowsKept === 1 ? "" : "s"} kept.</p>
          {v.structure.findings.length > 0 && <ul>{v.structure.findings.map((x, i) => <li key={i} data-level={x.level} data-testid="iqi-verify-finding"><span className="iqi-loc mono">{x.sourceId}</span> <span className="iqi-type">{x.level}</span><div>{x.message}</div></li>)}</ul>}
          <p>Runtime: {v.runtime.walks.length} walks ({v.runtime.walks.map((w) => `${w.strategy}: ${w.pages} pages → ${w.end ?? "?"}`).join("; ")}). {v.runtime.reached} of {v.runtime.placed} questions reached.</p>
          {v.runtime.unreachable.length > 0 && <p className="iqi-dim" data-testid="iqi-unreachable">Not reached: {v.runtime.unreachable.map((u) => `${u.code} (${u.reason === "by_source" ? "not in the source flow" : "no walk got there"})`).join(", ")}.</p>}
          {v.runtime.unanswerable.length > 0 && <p className="iqi-dim" data-testid="iqi-unanswerable">The walker could not satisfy: {v.runtime.unanswerable.map((u) => `${u.code} — ${u.message}`).join("; ")}.</p>}
          {v.runtime.errors.length > 0 && <p className="iq-error" data-testid="iqi-runtime-error">{v.runtime.errors.join("; ")}</p>}
        </section>
      )}
      {v?.dynamics && v.dynamics.scenarios.length > 0 && (
        <section data-testid="iqi-dynamics-detail">
          <div className="iq-label">Dynamic behaviour — synthetic respondents (one answer, several, none, a changed answer; loops; pipes)</div>
          <div className="iqi-map-scroll">
            <table className="iqi-table">
              <thead><tr><th>Result</th><th>Question</th><th>Scenario</th><th>Expected</th><th>Engine</th></tr></thead>
              <tbody>
                {[...v.dynamics.scenarios].sort((a, b) => (a.result === "fail" ? 0 : 1) - (b.result === "fail" ? 0 : 1)).map((x) => (
                  <tr key={x.id} data-result={x.result} data-testid="iqi-dynamics-row">
                    <td className={x.result === "fail" ? "iq-error" : ""}>{x.result === "pass" ? "behaves" : "differs"}</td>
                    <td>{x.target} <span className="iqi-dim">{x.feature.replace(/_/g, " ")}</span></td>
                    <td className="iqi-dim">{x.scenario}</td>
                    <td className="iqi-dim mono">{x.expected}</td>
                    <td className="iqi-dim mono">{x.observed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {v?.behaviour && (
        <section data-testid="iqi-behaviour-detail">
          <div className="iq-label">Behaviour — each rule of the source, met and not met, run on the engine</div>
          {v.behaviour.error ? <p className="iq-error">{v.behaviour.error}</p> : v.behaviour.scenarios.length === 0 ? <p className="iqi-dim">The source has no display, skip or branch rule to test.</p> : (
            <div className="iqi-map-scroll">
              <table className="iqi-table">
                <thead><tr><th>Result</th><th>Rule</th><th>Scenario</th><th>Observed / why</th></tr></thead>
                <tbody>
                  {[...v.behaviour.scenarios].sort((a, b) => ["fail", "not_testable", "not_run", "pass"].indexOf(a.result) - ["fail", "not_testable", "not_run", "pass"].indexOf(b.result)).map((x) => (
                    <tr key={x.id} data-result={x.result} data-testid="iqi-behaviour-row">
                      <td className={x.result === "fail" ? "iq-error" : x.result === "pass" ? "" : "iqi-dim"}>{x.result === "pass" ? "behaves" : x.result === "fail" ? "differs" : x.result === "not_testable" ? "not testable" : "not run"}</td>
                      <td>{x.rule}</td>
                      <td className="iqi-dim">{x.met ? "met" : "not met"}{x.given.length ? ` — ${x.given.join(", ")}` : ""}</td>
                      <td className="iqi-dim">{x.observed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function MapTable({ mapping }: { mapping: NonNullable<ImportJob["mapping"]> }) {
  const [all, setAll] = React.useState(false);
  const rows = all ? mapping : mapping.filter((m) => m.kind !== "option" && m.kind !== "row");
  return (
    <div className="iq-review" data-testid="iqi-map">
      <label className="iqi-dim"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> include options and rows</label>
      <div className="iqi-map-scroll">
        <table className="iqi-table">
          <thead><tr><th>Kind</th><th>Source</th><th>Rescript</th><th>Why it differs</th></tr></thead>
          <tbody>
            {rows.slice(0, 1500).map((m, i) => <tr key={i} data-kind={m.kind} data-testid="iqi-map-row"><td>{m.kind}</td><td className="mono">{m.source}</td><td className="mono">{m.rescript}</td><td className="iqi-dim">{m.reason ?? ""}</td></tr>)}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ "what could not be migrated?" */

export interface ReviewScript { id: string; name: string; code: string; questionId?: string; questionCode?: string; state?: "idle" | "analyzing" | "done" | "failed"; explanation?: string; equivalent?: string; risk?: string; dependencies?: string[]; proposed?: boolean; error?: string; charge?: number }
export interface ReviewEntry { summary: string; lines: ReviewLine[]; scripts: ReviewScript[]; aiOff: boolean; estimate?: string }

export function ReviewCard({ text, entry, onSelect, onAnalyze }: { text: string; entry: ReviewEntry; onSelect(questionId: string): void; onAnalyze(scriptId: string): void }) {
  return (
    <article className="iq-turn applied" data-testid="iq-import-review">
      <div className="iq-said"><Icon name="user" size={13} /> <span>{text}</span></div>
      <div className="iq-card answer">
        <div className="iq-card-head"><span className="iq-kicker">MIGRATION REVIEW</span></div>
        <p className="iq-summary" data-testid="iqr-summary">{entry.summary}</p>
        {entry.lines.length > 0 && (
          <ul className="iqi-review-lines">
            {entry.lines.map((l, i) => (
              <li key={i} data-severity={l.severity} data-testid="iqr-line">
                {l.questionId ? <button type="button" className="iq-chip" onClick={() => onSelect(l.questionId!)} data-testid="iqr-go">{l.text}</button> : <span>{l.text}</span>}
              </li>
            ))}
          </ul>
        )}
        {entry.scripts.length > 0 && (
          <div className="iq-review" data-testid="iqr-scripts">
            <div className="iq-label">Custom logic kept as disabled scripts{entry.estimate ? ` · Deep analysis ≈ ${entry.estimate} each` : ""}</div>
            {entry.scripts.map((sc) => (
              <div key={sc.id} className="iqi-script" data-testid="iqr-script" data-state={sc.state ?? "idle"}>
                <div className="iqi-script-head">
                  <span className="mono">{sc.name}</span>
                  {sc.questionCode && <span className="iqi-dim">on {sc.questionCode}</span>}
                  <span className="iq-spacer" />
                  <button type="button" className="iq-btn" disabled={entry.aiOff || sc.state === "analyzing"} onClick={() => onAnalyze(sc.id)} data-testid="iqr-analyze" title={entry.aiOff ? "No language model is configured on this Studio" : "Ask the model what this code does and propose a Rescript rebuild — shown for review, never applied by itself"}>
                    <Icon name="sparkle" size={12} /> {sc.state === "analyzing" ? "Analyzing…" : sc.state === "done" ? "Analyze again" : "Analyze"}
                  </button>
                </div>
                <pre className="iq-json mono">{sc.code.slice(0, 1200)}</pre>
                {sc.error && <p className="iq-error" data-testid="iqr-error"><Icon name="warning" size={12} /> {sc.error}</p>}
                {sc.state === "done" && (
                  <div className="iqi-analysis" data-testid="iqr-analysis">
                    <p>{sc.explanation || "The model could not explain this code. Nothing was changed."}</p>
                    {sc.dependencies && sc.dependencies.length > 0 && <p className="iqi-dim">Reads: {sc.dependencies.join(", ")}</p>}
                    {sc.risk && <p className="iqi-dim">Risk: {sc.risk}</p>}
                    <p className="iqi-dim" data-testid="iqr-equivalent">{sc.proposed ? "A rebuild is proposed below — review it and press Apply if it is right." : "No faithful Rescript equivalent was proposed; rebuild it by hand."}{sc.charge ? ` · charged ${formatCharge(sc.charge)}` : ""}</p>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </article>
  );
}


/**
 * I4 — the last imports of this project (or the sandbox): file, when, what came of it. Read-only; a rollback
 * is offered on the import's own card, where its preview is.
 */
export interface ImportHistoryRow { id: string; fileName: string; format: string; status: string; into: string; createdAt: string; hasSource: boolean; reportDigest?: { questions?: number; editsLearnedAt?: string } }
interface LearnResult { already?: boolean; changes: { code: string; importedAs: string; now: string }[]; unchanged?: number; learned: number; available?: boolean; note?: string; error?: string }
const typeWord = (t: string) => t.replace(/_/g, " ");
export function ImportHistory({ surveyId, definition }: { surveyId: string; definition?: unknown }) {
  const [rows, setRows] = React.useState<ImportHistoryRow[] | null>(null);
  const [learn, setLearn] = React.useState<Record<string, LearnResult | "busy">>({});
  /* I11: the corrections made in this project since the import that created it, added to the workspace's tallies */
  const learnFrom = async (id: string) => {
    setLearn((p) => ({ ...p, [id]: "busy" }));
    try {
      const r = await fetch(`/api/import/sessions/${encodeURIComponent(id)}/learn`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ definition }) });
      const j = await r.json().catch(() => ({}));
      setLearn((p) => ({ ...p, [id]: r.ok ? (j as LearnResult) : { changes: [], learned: 0, error: String(j.error ?? `It could not be done (${r.status}).`) } }));
    } catch (e) { setLearn((p) => ({ ...p, [id]: { changes: [], learned: 0, error: (e as Error).message } })); }
  };
  const said = (x: LearnResult): string => x.error ? x.error
    : x.already ? "The corrections since this import were already learned."
    : !x.changes.length ? "No question's type was changed since the import, so there is nothing to learn."
    : x.available === false ? `${x.changes.length} correction${x.changes.length === 1 ? "" : "s"} found, not kept: ${x.note ?? "the store is not available"}`
    : `Learned from ${x.changes.length} correction${x.changes.length === 1 ? "" : "s"} (${x.changes.slice(0, 4).map((c) => `${c.code}: ${typeWord(c.importedAs)} to ${typeWord(c.now)}`).join("; ")}${x.changes.length > 4 ? "…" : ""}), beside ${x.unchanged ?? 0} left as imported. Later imports will point out questions of the same kind once this is your usual correction.`;
  React.useEffect(() => {
    let live = true;
    fetch(`/api/import/sessions?surveyId=${encodeURIComponent(surveyId)}&limit=5`).then((r) => r.json()).then((d) => { if (live) setRows(Array.isArray(d.sessions) ? d.sessions : []); }).catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [surveyId]);
  if (!rows?.length) return null;
  const word: Record<string, string> = { analyzed: "previewed", applied: "applied", rolled_back: "rolled back", failed: "could not be read", discarded: "cancelled" };
  return (
    <div className="iqi-history" data-testid="iq-import-history">
      <span className="iqi-dim">Recent imports</span>
      <ul>{rows.map((r) => <li key={r.id} data-testid="iq-import-history-row" data-status={r.status}>{r.status === "applied" && r.into === "new" && surveyId !== "sandbox" && definition !== undefined && !r.reportDigest?.editsLearnedAt && learn[r.id] === undefined && <button type="button" className="iq-btn" style={{ float: "right" }} onClick={() => void learnFrom(r.id)} data-testid="iq-import-learn" title="Add the question types you changed since this import to what later imports point out">Learn from my corrections</button>}{learn[r.id] && <div className="iqi-dim" data-testid="iq-import-learned">{learn[r.id] === "busy" ? "Comparing…" : said(learn[r.id] as LearnResult)}</div>}<b>{r.fileName}</b> <span className="iqi-dim">{new Date(r.createdAt).toLocaleString()} · {r.into === "merge" ? "into this survey" : "new project"} · {word[r.status] ?? r.status}{r.reportDigest?.questions ? ` · ${r.reportDigest.questions} questions` : ""}{r.hasSource ? " · file kept" : ""}</span></li>)}</ul>
    </div>
  );
}


/**
 * I5 — THE QUESTIONS THE SOURCE LEFT OPEN: one per decision, the recommended answer pre-selected (with why),
 * the alternatives, and "leave it". Apply sends the chosen decisions; the preview is re-analysed with them.
 */
function Clarifications({ job, items, onPatch, onDecide, onSuggest }: { job: ImportJob; items: ImportClarification[]; onPatch(p: Partial<ImportJob>): void; onDecide?(d: ImportDecision[]): void; onSuggest?(): void }) {
  const opts = (c: ImportClarification) => [...(c.recommended ? [c.recommended] : []), ...c.alternatives];
  /* a rule's recommendation is pre-selected; an AI suggestion is shown but waits for a person to pick it */
  const pick = (c: ImportClarification) => job.answers?.[c.id] ?? (c.recommended && c.suggestedBy !== "ai" ? 0 : -1);
  const unrecommended = items.filter((c) => !c.recommended).length;
  const chosen = items.map((c) => ({ c, i: pick(c) })).filter((x) => x.i >= 0);
  return (
    <div className="iqi-clarify" data-testid="iqi-clarify">
      <p className="iqi-clarify-head"><b>{items.length} question{items.length === 1 ? "" : "s"} for you</b> <span className="iqi-dim">— the file leaves these decisions open; nothing was guessed.</span></p>
      <ol>
        {items.map((c) => (
          <li key={c.id} data-testid="iqi-clarify-item" data-kind={c.kind}>
            <p className="iqi-clarify-q">{c.question}</p>
            {c.because && c.recommended && <p className="iqi-dim">Recommended{c.suggestedBy === "ai" ? " (AI suggestion — check it)" : ""}: {c.because}</p>}
            <div role="radiogroup" aria-label={c.question}>
              {opts(c).map((o, i) => (
                <label key={i} className="iqi-clarify-opt">
                  <input type="radio" name={`clar-${c.id}`} checked={pick(c) === i} onChange={() => onPatch({ answers: { ...(job.answers ?? {}), [c.id]: i } })} data-testid="iqi-clarify-option" />
                  {o.label}{i === 0 && c.recommended ? <span className="iqi-badge">recommended</span> : null}
                </label>
              ))}
            </div>
          </li>
        ))}
      </ol>
      {job.suggested && <p className="iqi-dim" data-testid="iqi-clarify-suggested">The AI suggested an answer for {job.suggested.suggested} of {job.suggested.asked} question{job.suggested.asked === 1 ? "" : "s"} without a recommendation — marked “AI suggestion”, not selected until you pick them.</p>}
      <div className="iq-actions">
        <span className="iqi-dim">{chosen.length} of {items.length} answered</span>
        {onSuggest && unrecommended > 0 && <button type="button" className="iq-btn" disabled={job.suggesting || !job.sessionId} onClick={onSuggest} data-testid="iqi-clarify-ai">{job.suggesting ? "Asking the AI…" : `Suggest answers with AI (${unrecommended})`}</button>}
        <span className="iq-spacer" />
        <button type="button" className="iq-btn primary" disabled={!onDecide || job.deciding || !chosen.length || !job.sessionId} onClick={() => onDecide?.(chosen.map(({ c, i }) => opts(c)[i].decision))} data-testid="iqi-clarify-apply" title={job.sessionId ? "Apply these answers and re-analyse the preview" : "This import was not recorded, so its answers cannot be applied — import the file again"}>{job.deciding ? "Re-analysing…" : "Apply answers"}</button>
      </div>
    </div>
  );
}

/** I5: what the import brought for fieldwork already under way (quota counts) and for its other languages, checked */
function FieldStatePanel({ f }: { f: ImportFieldState }) {
  return (
    <details className="iqi-history" data-testid="iqi-fieldstate">
      <summary>Quotas and languages</summary>
      {f.quotas.length > 0 && (
        <table className="iqi-table" data-testid="iqi-fieldstate-quotas">
          <thead><tr><th>Quota</th><th>Cells</th><th>Maximum</th><th>Carried over</th><th>Already full</th></tr></thead>
          <tbody>{f.quotas.map((q) => (
            <tr key={q.quotaId}><td>{q.quota}</td><td className="mono">{q.cells}</td><td className="mono">{q.maximum || "—"}</td>
              <td className="mono" title={q.sources.join("; ")}>{q.carried || "—"}</td><td>{q.full.map((x) => `${x.label} (${x.carried}/${x.maximum})`).join(", ") || "—"}</td></tr>
          ))}</tbody>
        </table>
      )}
      {f.quotaCountsNote && <p className="iqi-dim">{f.quotaCountsNote}</p>}
      {f.languages.map((l) => (
        <div key={l.code} data-testid="iqi-fieldstate-language" data-lang={l.code}>
          <p className="iqi-line"><b>{l.code}</b>: {l.translated} of {l.total} strings pass the check ({l.percent}%){l.complete ? " — complete" : ""}{l.staleCount ? ` · ${l.staleCount} out of date` : ""}</p>
          {l.missingCount > 0 && <p className="iqi-dim">Missing ({l.missingCount}): {l.missing.join(", ")}{l.missingCount > l.missing.length ? " …" : ""}</p>}
          {l.invalid.length > 0 && <ul>{l.invalid.map((i, k) => <li key={k}>{i.label}: {i.message}</li>)}</ul>}
        </div>
      ))}
      {f.languagesNote && <p className="iqi-dim">{f.languagesNote}</p>}
    </details>
  );
}
