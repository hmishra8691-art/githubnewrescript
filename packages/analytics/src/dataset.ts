/**
 * THE DATASET: stored responses → analysable cases.
 *
 * The analytics engine never sees a database. The API route streams the
 * survey's responses (already narrowed by environment / status / soft-delete
 * through `apps/studio/lib/responseData.ts`) into `buildDataset`, and every
 * analysis reads columns from the result. Column naming is the Variable
 * Dictionary's (`flattenVariables`) — the same names the researcher sees in
 * the data grid and the export — so an analysis of `Q5_2` means exactly what
 * the export's `Q5_2` means. Filters and segments are ordinary survey
 * `Condition`s evaluated by the survey engine itself (`matchesResponseCondition`),
 * so a filter can never disagree with the logic that produced the data.
 */
import { categoricalValues, numericValues } from "./columns.js";
import type { Condition, SurveyDefinition, Question, VariableDef } from "@rescript/schema";
import { buildVariableDictionary, flattenVariables, matchesResponseCondition, rowToState, type ResponseRow } from "@rescript/engine";
import type { DatasetSpec, SegmentDef, WeightingSpec } from "./types.js";
import { rimWeights } from "./stats/multivariate.js";

/** A response row as the analytics route receives it (a superset of the engine's ResponseRow). */
export interface AnalyticsRow extends ResponseRow {
  id?: string;
  respondent_code?: string | null;
  is_test?: boolean;
  completed_at?: string | null;
  quality?: { classification?: string; qualityScore?: number; riskScore?: number; flags?: unknown } | null;
  review_status?: string | null;
  /** §23 — the supplier this respondent came from (migration 0012). */
  sample_source?: string | null;
  /**
   * R7 — the version this response was collected under. NOT NULL in the
   * database since migration 0001; optional here only because the row types
   * are also used by callers that select a narrower column list.
   */
  version_id?: string | null;
}

export type VariableRole = "categorical" | "multi" | "numeric" | "scale" | "text" | "date" | "system" | "complex";

export interface VariableMeta {
  name: string;
  label: string;
  /** the option / row label alone, for battery items (“Speed” rather than “Q9 — rank of Speed”) */
  itemLabel?: string;
  role: VariableRole;
  questionId?: string;
  questionCode?: string;
  questionType?: string;
  /** code frame, when categorical / scale */
  categories?: { code: string; label: string }[];
  /** for a matrix / composite / option-flag column */
  rowCode?: string;
  optionCode?: string;
  derived: boolean;
  hidden: boolean;
  sectionId?: string;
  /** a question programmed as NPS (type `nps`, or an NPS variant of a single choice) */
  nps?: boolean;
  /** inside a loop: the loop, and which pass of it this column holds (Q7_3 → 3) */
  loopId?: string;
  loopVar?: string;
  iteration?: number;
  /** a sentence about how the column was made (Q7: coded answers — how many codes a person reviewed) */
  note?: string;
}

export interface Case {
  id: string;
  code: string | null;
  status: string;
  environment: "TEST" | "LIVE";
  startedAt: string | null;
  completedAt: string | null;
  durationSec: number | null;
  quality: { classification: string; qualityScore: number | null; riskScore: number | null } | null;
  /** exported variable map */
  vars: Record<string, unknown>;
  /** raw answers keyed by question id — for conjoint / maxdiff / text objects */
  answers: Record<string, unknown>;
  calculated: Record<string, unknown>;
  embedded: Record<string, unknown>;
  flags: string[];
  weight: number;
}

export interface Dataset {
  def: SurveyDefinition;
  variables: VariableMeta[];
  byName: Map<string, VariableMeta>;
  cases: Case[];
  /** before dataset-level exclusions (status / quality) */
  total: number;
  weighted: boolean;
  weightInfo?: { efficiency: number; designEffect: number; min: number; max: number; converged: boolean } | null;
  /**
   * Set when the loader hit its row ceiling, so every result built from this
   * dataset can say that it is computed on a prefix of the study rather than
   * the study. Absent means the whole response set is present.
   */
  truncatedAt?: number;
  /**
   * What the plan's own variables could not be computed as (a top box with no
   * ordered scale, a segment under the readable base) — raised when the
   * dataset was built with `withPlannedVariables`, and carried onto any result
   * that reads one of the variables named.
   */
  warnings?: string[];
  spec: DatasetSpec;
  /** what the data was when this dataset was built (the loader's stamp: response count and newest change) — recorded on every result */
  dataVersion?: string;
  /** the questionnaire version / draft revision the responses were read through */
  surveyVersion?: string;
}

/* ------------------------------------------------------------ variable metadata */

const SCALE_TYPES = new Set(["slider", "nps", "matrix_numeric"]);
const NUMERIC_TYPES = new Set(["numeric", "numeric_list", "allocation", "slider", "nps", "calculated", "matrix_numeric"]);
const TEXT_TYPES = new Set(["open_text", "long_text", "text_list", "matrix_text"]);
const COMPLEX_TYPES = new Set(["conjoint_task", "maxdiff_task", "acbc_task", "hotspot", "annotation", "media_timeline", "text_highlight", "tree_test", "prototype_test", "site_task", "journey_map", "upload", "repeating_group", "custom_component", "custom_table"]);

function roleFor(v: VariableDef, q: Question | undefined): VariableRole {
  if (v.responseType === "system") return "system";
  const t = q?.type ?? v.responseType;
  if (v.optionCode != null && (t === "multi_select" || t === "multi_dropdown" || t === "image_select" || t === "matrix_multi")) return "categorical"; // 0/1 flag
  if (t === "multi_select" || t === "multi_dropdown" || t === "matrix_multi") return "multi";
  if (t === "image_select" && ((q?.settings?.maxSelections ?? 1) as number) > 1) return "multi";
  /* P9: a custom component from a kit declares what it stores, so its columns are ordinary ones (engine componentKit.ts) */
  if (t === "custom_component" && q?.kit?.answer) return v.valueCodes.length ? "categorical" : v.dataType === "numeric" ? "numeric" : "text";
  /*
   * THE READABLE PARTS OF AN INTERACTIVE ANSWER (December 2026 audit). A click question's area flags and first-click
   * area are coded variables, and a video question's reaction counts are numbers: a crosstab, a test and a filter
   * read them like any other. Only the raw coordinates and the JSON stay "complex".
   */
  /* a journey's columns are ordinary ones: a score per stage (a scale), flags, notes (text), the lowest stage (a category) */
  if (t === "journey_map") {
    if (v.rowCode != null && v.valueCodes.length >= 3) return "scale";
    if (v.name.endsWith("_MEAN")) return "numeric";
    if (v.valueCodes.length) return "categorical";
    return v.dataType === "numeric" ? "numeric" : "text";
  }
  if (t === "hotspot" || t === "media_timeline" || t === "annotation" || t === "text_highlight" || t === "tree_test" || t === "prototype_test" || t === "site_task") {
    if (v.valueCodes.length) return "categorical";
    if (v.dataType === "numeric" && !/_\d+_[XY]$/.test(v.name)) return "numeric";
    /* a highlighter's marked words and its comments are text a theme or sentiment analysis can read */
    if (t === "text_highlight" && v.dataType === "text" && !v.name.endsWith("_JSON")) return "text";
    /* where a tree-test respondent ended up is a category to count, though it has no fixed list */
    if (t === "tree_test" && (v.name.endsWith("_CHOSEN") || v.name.endsWith("_CHOSEN_ID"))) return "categorical";
    /* the path is text to read, not a second "question" in the lists that offer a question to analyse */
    if ((t === "tree_test" || t === "prototype_test" || t === "site_task") && v.dataType === "text") return "text";
  }
  if (COMPLEX_TYPES.has(t)) return "complex";
  /* an open card sort's pile as a category (engine flatten: VAR_<card>_PILE) — its values come from the data */
  if (t === "matrix_single" && v.dataType === "text" && v.name.endsWith("_PILE")) return "categorical";
  /* a Q-SORT's pile is a score (−k … +k), whatever the end piles are called (engine bucketRules.ts) */
  if (t === "matrix_single" && v.valueCodes.length >= 3 && (q?.settings as { bucketExact?: boolean } | undefined)?.bucketExact === true && v.valueCodes.every((c) => Number.isFinite(Number(c)))) return "scale";
  if (v.dataType === "date" || v.dataType === "time") return "date";
  if (v.valueCodes.length && (t === "single_select" || t === "dropdown" || t === "matrix_single" || t === "matrix_dropdown" || t === "image_select")) {
    // an ordered numeric code frame is a scale (Likert), a text code frame is nominal
    const numeric = v.valueCodes.every((c) => Number.isFinite(Number(c)));
    return numeric && v.valueCodes.length >= 3 && v.valueCodes.length <= 11 && looksOrdinal(v) ? "scale" : "categorical";
  }
  if (t === "ranking" || t === "image_ranking") return "numeric";
  if (SCALE_TYPES.has(t)) return "scale";
  if (NUMERIC_TYPES.has(t) || v.dataType === "numeric") return v.valueCodes.length ? "categorical" : "numeric";
  if (TEXT_TYPES.has(t) || v.dataType === "text") return v.valueCodes.length ? "categorical" : "text";
  if (v.dataType === "boolean") return "categorical";
  return "text";
}

/**
 * A numeric code frame is only a SCALE when its labels say so: labels that are
 * the codes themselves ("1"…"5"), or agreement / satisfaction / likelihood
 * wording, or consecutive codes with an explicit ordered vocabulary. "1 North,
 * 2 South, 3 East" stays nominal.
 */
const ORDINAL_WORDS = /\b(strongly|somewhat|agree|disagree|satisf|dissatisf|likely|unlikely|never|rarely|sometimes|often|always|very|extremely|not at all|neutral|neither|poor|fair|good|excellent|low|high|important|unimportant|daily|weekly|monthly|yearly|definitely|probably)\b/i;
function looksOrdinal(v: VariableDef): boolean {
  const labels = v.valueCodes.map((c) => v.valueLabels[String(c)] ?? String(c));
  if (labels.every((l, i) => l.trim() === String(v.valueCodes[i]))) return true;
  const hits = labels.filter((l) => ORDINAL_WORDS.test(l)).length;
  return hits >= Math.ceil(labels.length / 2);
}

/*
 * THE CODES HERE MUST BE THE DATABASE'S OWN.
 *
 * `_status` declared `screened_out`; the enum on `responses.status` is
 * `screened` (`0001_core_schema.sql:132`), and every view filters on that.
 * So every status banner showed a "Screened out" row at n = 0 beside an
 * unlabelled row called `screened` — screen-outs fell out of the code frame
 * in every analysis. `screened_out` appeared nowhere else in the repository;
 * nothing mapped it.
 */
const SYSTEM_VARIABLES: VariableMeta[] = [
  { name: "_status", label: "Response status", role: "categorical", derived: true, hidden: false, categories: [{ code: "complete", label: "Complete" }, { code: "in_progress", label: "In progress" }, { code: "terminated", label: "Terminated" }, { code: "quota_full", label: "Quota full" }, { code: "screened", label: "Screened out" }] },
  { name: "_environment", label: "Environment", role: "categorical", derived: true, hidden: false, categories: [{ code: "TEST", label: "Test" }, { code: "LIVE", label: "Production" }] },
  { name: "_duration", label: "Duration (seconds)", role: "numeric", derived: true, hidden: false },
  { name: "_started_date", label: "Start date", role: "date", derived: true, hidden: false },
  { name: "_started_week", label: "Start week", role: "categorical", derived: true, hidden: false },
  { name: "_started_month", label: "Start month", role: "categorical", derived: true, hidden: false },
  /*
   * §23. Deliberately WITHOUT a fixed category list: the suppliers are
   * whatever the links in the field actually carried, and enumerating them
   * here would mean a source nobody declared disappeared from the banner —
   * which is precisely the source a researcher most needs to see. The
   * crosstab derives the categories from the data, as it does for
   * `_started_week`.
   *
   * This is the dimension that answers the questions fieldwork is judged on:
   * incidence by supplier, and whether one source's answers look different
   * from everyone else's.
   */
  { name: "_sample_source", label: "Sample source", role: "categorical", derived: true, hidden: false },
  { name: "_quality_class", label: "Quality classification", role: "categorical", derived: true, hidden: false },
  { name: "_quality_score", label: "Quality score", role: "numeric", derived: true, hidden: false },
  { name: "_risk_score", label: "Risk score", role: "numeric", derived: true, hidden: false },
];

export function variableMetadata(def: SurveyDefinition): VariableMeta[] {
  const qById = new Map(def.questions.map((q) => [q.id, q]));
  const out: VariableMeta[] = [];
  for (const v of buildVariableDictionary(def)) {
    if (v.responseType === "system") continue;
    const q = v.questionId ? qById.get(v.questionId) : undefined;
    const role = roleFor(v, q);
    const categories = v.valueCodes.length
      ? v.valueCodes.map((c) => ({ code: String(c), label: v.valueLabels[String(c)] ?? String(c) }))
      : role === "categorical" && v.optionCode != null ? [{ code: "0", label: "Not selected" }, { code: "1", label: "Selected" }] : undefined;
    const itemLabel = q && v.optionCode != null ? q.options.find((o) => String(o.code) === String(v.optionCode))?.label
      : q && v.rowCode != null ? q.rows.find((r) => String(r.code) === String(v.rowCode))?.label : undefined;
    out.push({
      name: v.name, label: v.label || v.name, itemLabel: itemLabel ? strip(itemLabel) : undefined, role, questionId: v.questionId, questionCode: v.questionCode, questionType: q?.type ?? v.responseType,
      categories, rowCode: v.rowCode, optionCode: v.optionCode, derived: v.derived, hidden: v.hidden, sectionId: v.sectionId,
      ...(q && (q.type === "nps" || /(^|\.)nps$/.test(String((q as { variant?: string }).variant ?? ""))) ? { nps: true } : {}),
      ...(v.loopId ? { loopId: v.loopId, loopVar: v.loopVar, ...(typeof v.iteration === "number" ? { iteration: v.iteration } : {}) } : {}),
    });
  }
  /*
   * QUESTION-LEVEL ENTRIES THE DICTIONARY DOES NOT DECLARE. A multi-select is
   * exported as `VAR_<code>` flags, but `flattenVariables` also writes `VAR`
   * as the array of chosen codes — the natural thing to crosstab or TURF. A
   * ranking or allocation has only per-option columns; the analyses want the
   * whole battery by the question's name. Insert those heads before their
   * children so a picker shows the question, then its parts.
   */
  const named = new Set(out.map((v) => v.name));
  const heads: { at: number; meta: VariableMeta }[] = [];
  for (const q of def.questions) {
    if (named.has(q.variableName)) continue;
    const first = out.findIndex((v) => v.questionId === q.id);
    if (first < 0) continue;
    const isMulti = q.type === "multi_select" || q.type === "multi_dropdown" || (q.type === "image_select" && ((q.settings?.maxSelections ?? 1) as number) > 1);
    const isBattery = q.type === "ranking" || q.type === "image_ranking" || q.type === "allocation" || q.type.startsWith("matrix_") || q.type === "composite";
    /* an interactive question (clicks, video reactions) is picked by its own name for its own analysis */
    const isInteractive = q.type === "hotspot" || q.type === "media_timeline" || q.type === "text_highlight" || q.type === "annotation" || q.type === "tree_test" || q.type === "prototype_test" || q.type === "journey_map" || q.type === "site_task";
    if (!isMulti && !isBattery && !isInteractive) continue;
    heads.push({ at: first, meta: {
      name: q.variableName, label: `${q.code} — ${strip(q.text)}`, role: isMulti ? "multi" : "complex", questionId: q.id, questionCode: q.code, questionType: q.type,
      categories: isMulti ? q.options.map((o) => ({ code: String(o.code), label: o.label })) : undefined, derived: false, hidden: false, sectionId: out[first].sectionId,
    } });
  }
  for (const h of heads.sort((a, b) => b.at - a.at)) out.splice(h.at, 0, h.meta);
  return [...out, ...SYSTEM_VARIABLES];
}

const strip = (html: string) => html.replace(/<[^>]*>/g, "").replace(/\{\{[^}]*\}\}/g, "…").trim();

/* ------------------------------------------------------------ cases */

function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export function rowToCase(def: SurveyDefinition, row: AnalyticsRow): Case {
  const state = rowToState(def, row);
  const vars = flattenVariables(def, state);
  const started = row.started_at ? new Date(row.started_at) : null;
  const completed = row.completed_at ? new Date(row.completed_at) : null;
  const duration = started && completed ? Math.max(0, (completed.getTime() - started.getTime()) / 1000) : null;
  const q = row.quality ?? null;
  vars._status = row.status ?? "complete";
  vars._environment = row.is_test ? "TEST" : "LIVE";
  vars._duration = duration;
  vars._started_date = started ? started.toISOString().slice(0, 10) : null;
  vars._started_week = started ? isoWeek(started) : null;
  vars._started_month = started ? started.toISOString().slice(0, 7) : null;
  /*
   * "(none)" rather than null: a respondent who arrived on a link with no
   * source is a real case with a real answer to "where did this come from",
   * and a null would drop them out of every source banner — making the
   * columns sum to less than the base for no visible reason. Same label the
   * fieldwork table and the Data filter use.
   */
  vars._sample_source = row.sample_source ?? "(none)";
  vars._quality_class = q?.classification ?? null;
  vars._quality_score = q?.qualityScore ?? null;
  vars._risk_score = q?.riskScore ?? null;
  return {
    id: row.id ?? row.session_id ?? "",
    code: row.respondent_code ?? null,
    status: row.status ?? "complete",
    environment: row.is_test ? "TEST" : "LIVE",
    startedAt: row.started_at ?? null,
    completedAt: row.completed_at ?? null,
    durationSec: duration,
    quality: q ? { classification: q.classification ?? "UNKNOWN", qualityScore: q.qualityScore ?? null, riskScore: q.riskScore ?? null } : null,
    vars,
    answers: (row.answers ?? {}) as Record<string, unknown>,
    calculated: (row.calculated ?? {}) as Record<string, unknown>,
    embedded: (row.embedded ?? {}) as Record<string, unknown>,
    flags: Array.isArray(row.flags) ? (row.flags as string[]) : [],
    weight: 1,
  };
}

/* ------------------------------------------------------------ build */

export interface BuildOptions {
  spec: DatasetSpec;
  filter?: Condition | null;
  weighting?: WeightingSpec | null;
  /*
   * R7 — the variable list and the per-response definition, when a study
   * spans more than one version. Absent means what it has always meant: one
   * definition describes everything, which is true until a version is cut.
   */
  versioned?: {
    variables: VariableMeta[];
    defFor: (row: AnalyticsRow) => SurveyDefinition;
  };
}

/**
 * "CLEAN" HAS TO MEAN ONE THING.
 *
 * It did not. The export excluded anything the researcher marked REMOVE and
 * admitted anything they marked KEEP (`inDataset`, in @rescript/exporters);
 * analytics did not read `review_status` at all and went by the classification
 * alone. So the researcher's own decisions were honoured by the file they
 * delivered and ignored by every crosstab, NPS and report deck built from the
 * same study — two deliverables that disagree, with nothing on screen to
 * explain it.
 *
 * This is `inDataset`'s rule, stated for an analytics row. It is deliberately
 * not an import: `@rescript/analytics` does not depend on the exporters, and a
 * dependency in that direction would be the wrong shape. The two are kept
 * honest by `dataset.test.ts`, which asserts they agree case for case.
 *
 * The one deliberate difference stays: a `custom` dataset NAMES the
 * classifications to keep here, where the export names the ones to drop. Both
 * of them drop REMOVE.
 */
export function inAnalyticsDataset(row: AnalyticsRow, spec: DatasetSpec): boolean {
  if (spec.dataset === "all") return true;
  /* a response the researcher binned is in no dataset but the raw one */
  if (row.review_status === "REMOVE") return false;
  /* …and one they explicitly kept is in every other one, whatever it scored */
  if (row.review_status === "KEEP") return true;
  const cls = row.quality?.classification ?? null;
  if (spec.dataset === "clean") return !cls || cls === "CLEAN";
  if (spec.qualityClasses?.length) return spec.qualityClasses.includes(cls ?? "UNKNOWN");
  return true;
}

export function buildDataset(def: SurveyDefinition, rows: AnalyticsRow[], opts: BuildOptions): Dataset {
  const variables = opts.versioned?.variables ?? variableMetadata(def);
  const byName = new Map(variables.map((v) => [v.name, v]));
  const statuses = opts.spec.statuses?.length ? new Set(opts.spec.statuses) : new Set(["complete"]);
  let cases: Case[] = [];
  for (const row of rows) {
    if (opts.spec.environment === "TEST" && !row.is_test) continue;
    if (opts.spec.environment === "LIVE" && row.is_test) continue;
    if (!statuses.has(row.status ?? "complete")) continue;
    if (!inAnalyticsDataset(row, opts.spec)) continue;
    if (opts.filter && !matchesResponseCondition(def, opts.filter, row)) continue;
    /*
     * The response's OWN questionnaire. Reading a v1 interview through v2 is
     * how a relabelled option comes to rewrite what somebody said, and how a
     * question deleted after fieldwork disappears from the base it belongs
     * to — in the crosstab as much as in the delivered file.
     */
    cases.push(rowToCase(opts.versioned ? opts.versioned.defFor(row) : def, row));
  }
  const ds: Dataset = { def, variables, byName, cases, total: rows.length, weighted: false, spec: opts.spec, weightInfo: null };
  if (opts.weighting) applyWeighting(ds, opts.weighting);
  return ds;
}

export function applyWeighting(ds: Dataset, w: WeightingSpec): void {
  if (w.variable) {
    for (const c of ds.cases) { const v = Number(c.vars[w.variable]); c.weight = Number.isFinite(v) && v > 0 ? v : 0; }
    ds.weighted = true;
    const ws = ds.cases.map((c) => c.weight).filter((x) => x > 0);
    ds.weightInfo = ws.length ? summariseWeights(ws) : null;
    return;
  }
  if (w.rim?.length) {
    const targets = w.rim.map((r) => ({ variable: r.variable, targets: normaliseTargets(r.targets) }));
    const rows = ds.cases.map((c) => Object.fromEntries(targets.map((t) => [t.variable, c.vars[t.variable] == null ? null : String(c.vars[t.variable])])));
    const res = rimWeights(rows, targets, { cap: w.cap });
    ds.cases.forEach((c, i) => { c.weight = res.weights[i]; });
    ds.weighted = true;
    // `rimWeights` reports efficiency as a proportion; `weightInfo` — like the
    // variable-weight path above — carries a percent, which is what every
    // table, warning and KPI prints.
    ds.weightInfo = { efficiency: res.efficiency * 100, designEffect: res.designEffect, min: res.min, max: res.max, converged: res.converged };
  }
}

function normaliseTargets(t: Record<string, number>): Record<string, number> {
  const sum = Object.values(t).reduce((a, b) => a + b, 0);
  if (!sum) return t;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(t)) out[k] = v / sum;
  return out;
}

function summariseWeights(ws: number[]) {
  const n = ws.length, sum = ws.reduce((a, b) => a + b, 0), sq = ws.reduce((a, b) => a + b * b, 0);
  const eff = (sum * sum) / (n * sq);
  // a loop, not `Math.min(...ws)`: spreading a quarter-million weights overflows the call stack
  let min = Infinity, max = -Infinity;
  for (const x of ws) { if (x < min) min = x; if (x > max) max = x; }
  return { efficiency: eff * 100, designEffect: 1 / eff, min, max, converged: true };
}

/* ------------------------------------------------------------ subsets */

export function subset(ds: Dataset, cases: Case[]): Dataset {
  return { ...ds, cases };
}

export function filterDataset(ds: Dataset, condition: Condition | null | undefined): Dataset {
  if (!condition) return ds;
  const rows = ds.cases.filter((c) => matchesCase(ds.def, condition, c));
  return subset(ds, rows);
}

/*
 * A case is turned back into a row once, not once per filter.
 *
 * `matchesCase` reconstructed this object every call — and it is called per
 * case, per filter, per segment, per crosstab layer. A dataset with an
 * analysis filter and three segments rebuilt it four times for every
 * respondent to hand the evaluator the same seven fields each time.
 *
 * A WeakMap rather than a field on `Case`, so the cached row is invisible to
 * anything that reads, serialises or spreads a case, and is collected with it.
 */
const rowOfCase = new WeakMap<Case, Parameters<typeof matchesResponseCondition>[2]>();

/** Evaluate a Condition on a built case — the same engine evaluator the survey ran. */
export function matchesCase(def: SurveyDefinition, condition: Condition, c: Case): boolean {
  let row = rowOfCase.get(c);
  if (!row) {
    row = { session_id: c.id, status: c.status, answers: c.answers, calculated: c.calculated, embedded: c.embedded, flags: c.flags, started_at: c.startedAt };
    rowOfCase.set(c, row);
  }
  return matchesResponseCondition(def, condition, row);
}

/** Split into named segments (a case may belong to several). */
export function segmentDatasets(ds: Dataset, segments: SegmentDef[] | undefined): { segment: SegmentDef; data: Dataset }[] {
  if (!segments?.length) return [];
  return segments.map((s) => ({ segment: s, data: filterDataset(ds, s.condition) }));
}

/* ------------------------------------------------------------ columns */

export function numericColumn(ds: Dataset, name: string): (number | null)[] {
  /* M1: read through the column store (columns.ts) — encoded once per dataset, a fresh array per call */
  return numericValues(ds, name);
}

export function categoricalColumn(ds: Dataset, name: string): (string | string[] | null)[] {
  return categoricalValues(ds, name);
}

export function textColumn(ds: Dataset, name: string): (string | null)[] {
  return ds.cases.map((c) => {
    const v = c.vars[name];
    if (v == null || v === "") return null;
    return typeof v === "string" ? v : Array.isArray(v) ? v.join(" ") : String(v);
  });
}

/**
 * Which cases answered at least one of `vars` — the respondents an analysis of those variables can actually use.
 * A skipped question and a non-finite number are not answers; a multi-select that was shown and left with nothing
 * ticked (an empty list) is in the base, as it is in a table's. Returns null when none of the
 * names is a variable of this dataset (the analysis is not about dataset variables, so no valid base is knowable).
 */
export function answeredCases(ds: Dataset, vars: string[]): boolean[] | null {
  const known = vars.filter((v) => ds.byName.has(v));
  if (!known.length) return null;
  const answered = ds.cases.map(() => false);
  for (const v of known) {
    const numeric = ds.byName.get(v)?.role === "numeric";
    const col = numeric ? numericColumn(ds, v) : categoricalColumn(ds, v);
    /* an empty list is a multi-select shown and left with nothing ticked: that respondent is in the base (STAT-1) */
    col.forEach((x, i) => { if (x != null) answered[i] = true; });
  }
  /* a zero-weight respondent is not part of the weighted sample, so is not in any base (S-13) */
  if (ds.weighted) ds.cases.forEach((c, i) => { if (!(c.weight > 0)) answered[i] = false; });
  return answered;
}

export function weights(ds: Dataset): number[] | undefined {
  return ds.weighted ? ds.cases.map((c) => c.weight) : undefined;
}

export function weightedN(ds: Dataset): number {
  return ds.weighted ? ds.cases.reduce((t, c) => t + c.weight, 0) : ds.cases.length;
}

/** Code frame for a variable, or derived from the data when none is programmed. */
export function categoriesOf(ds: Dataset, name: string): { code: string; label: string }[] {
  const meta = ds.byName.get(name);
  if (meta?.categories?.length) return meta.categories;
  const seen = new Set<string>();
  for (const v of categoricalColumn(ds, name)) {
    if (v == null) continue;
    for (const c of Array.isArray(v) ? v : [v]) seen.add(c);
  }
  return [...seen].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b)).map((c) => ({ code: c, label: c }));
}

export function labelOf(ds: Dataset, name: string): string {
  return ds.byName.get(name)?.label ?? name;
}

/** Short label for a battery item: the option / row text when there is one. */
export function itemLabelOf(ds: Dataset, name: string): string {
  const m = ds.byName.get(name);
  return m?.itemLabel ?? m?.label ?? name;
}

/** Numeric codes of an ordered scale (for top/bottom box, NPS etc.) */
export function scaleCodes(ds: Dataset, name: string): number[] {
  return categoriesOf(ds, name).map((c) => Number(c.code)).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
}

/** Variables sharing a question (matrix rows, option flags) — a "battery". */
export function battery(ds: Dataset, questionId: string): VariableMeta[] {
  return ds.variables.filter((v) => v.questionId === questionId && !v.derived && v.role !== "multi" && v.role !== "complex");
}

