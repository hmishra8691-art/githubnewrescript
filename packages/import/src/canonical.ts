/**
 * THE CANONICAL SURVEY MODEL — what every source becomes before it becomes Rescript.
 *
 *   Qualtrics QSF ─┐
 *   Decipher XML ──┤
 *   Word / PDF ────┼──► CanonicalSurvey ──► map.ts ──► SurveyDefinition
 *   Excel / CSV ───┤         (this file)      (one mapper, every source)
 *   text ──────────┘
 *
 * An adapter's only job is to read its format into these shapes, keeping the
 * SOURCE's identifiers (QID15, q1, "Country") and saying, for every element,
 * how sure it is. It never builds Rescript objects and never invents what the
 * source does not say: an instruction it cannot read becomes a `raw`
 * expression and an issue, not a guess.
 *
 * The model is deliberately closer to "what a survey IS" than to any one
 * platform: a question has a kind, options with codes, a display condition,
 * skips; the flow is blocks, pages, branches, randomizers, loops, embedded
 * data and ends. Anything a platform has beyond that is carried as `custom`
 * (with its code and the references found in it) so the report can say
 * exactly what was not reproduced.
 */

export type SourceFormat = "qsf" | "decipher" | "docx" | "xlsx" | "csv" | "pdf" | "text" | "json" | "sav" | "triples" | "sps" | "surveymonkey" | "alchemer" | "forsta" | "unknown";
export type SourcePlatform = "qualtrics" | "decipher" | "document" | "spreadsheet" | "rescript" | "surveymonkey" | "alchemer" | "forsta" | "unknown";

/** how sure the adapter is about one element (UI upgrade §23) */
export type Confidence = "confirmed" | "high" | "review" | "ambiguous" | "unsupported";

export type CanonicalKind =
  | "single" | "multi" | "dropdown" | "multi_dropdown"
  | "text" | "textarea" | "numeric" | "date" | "time" | "email"
  | "matrix_single" | "matrix_multi" | "matrix_text" | "matrix_numeric" | "matrix_dropdown" | "matrix_mixed"
  | "ranking" | "slider" | "constant_sum" | "nps" | "stars"
  | "descriptive" | "hidden" | "calculated" | "file_upload" | "signature" | "hotspot" | "conjoint" | "maxdiff" | "acbc" | "bucket"
  | "unknown";

export interface CanonicalOption {
  /** the source's id for the choice: Qualtrics choice id "3", Decipher row label "r3" */
  sourceId: string;
  /** the code written to the data: a recode value, a Decipher value, a printed number */
  code: string | number;
  label: string;
  exclusive?: boolean;
  otherSpecify?: boolean;
  /** kept in place when options are randomized */
  anchor?: boolean;
  displayLogic?: CExpr;
}

export interface CanonicalRow { sourceId: string; code: string; label: string; displayLogic?: CExpr; /** the row has its own text box (a grid row "Other, specify") */ otherSpecify?: boolean }

/** a column of a mixed grid (a Qualtrics side-by-side): its own answer type and, for a choice column, its own choices */
export interface CanonicalColumn { sourceId: string; label: string; responseType: "single" | "multi" | "dropdown" | "text" | "numeric"; options: CanonicalOption[] }

/** choices taken from another question's answer (Qualtrics carry-forward, Decipher `rowsFrom`) */
export interface CanonicalCarryForward {
  /** the source question's SOURCE id */
  questionId: string;
  filter: "selected" | "notSelected" | "displayed" | "all";
  /** where the carried items land in this question */
  into: "options" | "rows";
  /** a GRID source: carry its rows that were answered with this scale point (its source id) */
  answer?: string;
  /** a GRID source: carry the rows it showed that were NOT answered with this scale point (its source id) */
  notAnswer?: string;
}

/**
 * Option randomization beyond a plain shuffle: which choices keep their
 * position (anchors, by source id), how many of the random ones are shown,
 * and which the source never displays at all.
 */
export interface CanonicalRandomization {
  anchorsTop: string[];
  anchorsBottom: string[];
  /** show only this many of the randomized choices */
  pick?: number;
  /** choices the source keeps in its data map but never shows */
  undisplayed: string[];
  /** the source's own words for the scheme, for the report */
  sourceType: string;
}

/** an image, video or file the source refers to — carried by reference, never fetched */
export interface CanonicalAsset {
  url: string;
  /** "QID5", "QID5 · option 2", "survey header" */
  location: string;
  /** what it is attached to */
  role: "question_text" | "option_image" | "row_label" | "graphic" | "header" | "other";
  /** hosted by the source platform (breaks when that account closes) / a library id with no URL / an external host */
  hosting: "platform" | "library_id" | "external" | "embedded";
}

/** survey-level options the source carries that Rescript has a home for */
export interface CanonicalSurveyOptions {
  backButton?: boolean;
  progressBar?: "none" | "text" | "verbose";
  nextLabel?: string;
  backLabel?: string;
  /** a page of single-answer questions moves on by itself once they are answered */
  autoAdvance?: boolean;
  /** false: one response per respondent (Qualtrics "prevent multiple submissions") */
  allowRetake?: boolean;
  /** the link challenges a visitor that looks automated */
  botChallenge?: boolean;
  /** where a respondent who completes is sent, when the survey ends by redirect */
  endRedirect?: string;
}

export interface CanonicalValidation {
  kind: "min_value" | "max_value" | "min_length" | "max_length" | "min_selections" | "max_selections" | "integer" | "email" | "phone" | "zip" | "url" | "pattern" | "sum_equals" | "date_min" | "date_max" | "condition";
  value?: number | string;
  message?: string;
  /** `condition`: what must HOLD for the answer to be accepted (the source's own rule, read as a condition) */
  must?: CExpr;
}

/**
 * A condition, source-neutral.
 *
 *   ref      a question (optionally one of its options, rows, columns), an
 *            embedded field, a loop field or a quota — by SOURCE id
 *   op       what is compared: selected / notSelected / eq / ne / gt / … /
 *            answered / unanswered / displayed / contains
 *   group    AND / OR / NOT
 *   raw      source text the adapter could not read — never evaluated,
 *            always reported
 */
export type CExpr =
  | { t: "group"; op: "and" | "or" | "not"; children: CExpr[] }
  | { t: "cmp"; ref: CRef; op: COp; value?: string | number | (string | number)[]; value2?: string | number; /** `value` is text with pipes in it, resolved when the condition is read */ piped?: boolean }
  | { t: "raw"; text: string; language: "qualtrics" | "python" | "javascript" | "text"; refs: string[]; reason: string }
  | { t: "const"; value: boolean };

export type COp =
  | "selected" | "notSelected" | "displayed" | "notDisplayed"
  | "eq" | "ne" | "gt" | "gte" | "lt" | "lte"
  | "answered" | "unanswered" | "contains" | "notContains" | "matches" | "in" | "notIn" | "countGte" | "countLte" | "countEq"
  /** a ranking: the choice named by `ref.choice` is ranked at position `value` */
  | "rankEquals";

export interface CRef {
  kind: "question" | "embedded" | "loop" | "quota" | "behavior" | "unknown";
  /** source id: QID15, q3, a field name, a loop field; for "behavior": "elapsed" (seconds since the start) or "device" */
  id: string;
  /** a choice's SOURCE id (translated to its code by the mapper) */
  choice?: string;
  /** a matrix row's source id */
  row?: string;
  /** a matrix column's source id */
  col?: string;
  /** a grid: read the NUMBER OF ROWS answered with this scale point (its source id) instead of an answer */
  rowsWith?: string;
  /** kind "loop" with `choice`: the question whose choice ids are the loop's iteration keys (absent: the keys are the static items' own codes) */
  of?: string;
}

export type CSkipTarget =
  | { kind: "question"; id: string }
  | { kind: "block"; id: string }
  | { kind: "end_of_block" }
  | { kind: "end"; status: "complete" | "screened" | "quota_full" | "terminated" }
  | { kind: "url"; url: string };

export interface CanonicalSkip { when: CExpr; to: CSkipTarget; label?: string }

export interface CanonicalCustom {
  /** "javascript" (Qualtrics QuestionJS), "python" (Decipher exec / validate / cond), "text" (a document instruction) */
  language: "javascript" | "python" | "qualtrics" | "text";
  code: string;
  /** where it lives: a question id, "flow", a block id */
  location: string;
  /** what it is for, as the source says: "question JavaScript", "exec", "validate", "skip instruction" */
  role: string;
  /** source identifiers found in the code — questions, fields, choices */
  refs: string[];
  /** set when the importer rebuilt what the code does with native features (or found it does nothing here): what it became, in words */
  converted?: string;
}

export interface CanonicalQuestion {
  sourceId: string;
  /** the variable/export name the source uses (Qualtrics DataExportTag, Decipher label) */
  variable: string;
  /** a display code when the source has one distinct from the variable (a printed "Q5") */
  code?: string;
  text: string;
  instruction?: string;
  kind: CanonicalKind;
  /** the source's own type words, for the report: "MC/SAVR", "radio", "Select all that apply" */
  sourceType: string;
  options: CanonicalOption[];
  rows: CanonicalRow[];
  /** only a mixed grid has these — see CanonicalColumn */
  columns?: CanonicalColumn[];
  required: boolean;
  validation: CanonicalValidation[];
  displayLogic?: CExpr;
  skips: CanonicalSkip[];
  randomizeOptions?: boolean;
  /** anchors, subsets and undisplayed choices — present only when the source said more than "shuffle" */
  randomization?: CanonicalRandomization;
  carryForward?: CanonicalCarryForward;
  /** a Rescript variant the adapter knows is the closest fit (a bipolar matrix → matrix.semantic); the mapper uses it when it matches the kind's base type */
  variantHint?: string;
  /** translations of this question's text, options and rows: language → key ("text", "instruction", "opt:<sourceId>", "row:<sourceId>") → text */
  translations?: Record<string, Record<string, string>>;
  settings?: Record<string, unknown>;
  /** the question is an attention check: `expected` are the SOURCE ids of the answers that pass */
  attentionCheck?: { kind: "instruction"; expected: string[] };
  /** a calculated / hidden question's expression, in the source language */
  expression?: string;
  /**
   * HOW A HIDDEN QUESTION IS CODED: each entry selects one of the question's own options (by source id) when its
   * condition holds. Read from the source's assignment code by shape (Decipher <exec>: `H.val = H.r2.index`),
   * never by running it. The mapper writes them as the question's native auto-punch rules.
   */
  punches?: { option: string; when?: CExpr }[];
  custom: CanonicalCustom[];
  confidence: Confidence;
  /** why the confidence is what it is */
  notes: string[];
  /** 2026-11-13: what a person wrote ABOUT this question that is neither respondent text nor an instruction the reader turned into logic — kept verbatim */
  sourceNotes?: string[];
}

export interface CanonicalEmbeddedField {
  name: string;
  source: "url" | "panel" | "static" | "expression";
  value?: string;
  dataType?: "string" | "integer" | "decimal" | "boolean" | "date" | "datetime" | "url";
  /** the source's own description of the field */
  sourceType?: string;
  /**
   * The value is an expression whose `{{@ID}}` / `{{@ID[row]}}` tokens are ANSWERS to read (the mapper writes each
   * as the question's variable, or the matrix row's column), not text piped into a fixed value. Set by an adapter
   * that built the expression itself (a Qualtrics scoring category's Score).
   */
  expressionOverAnswers?: boolean;
}

/** the survey flow — the architecture, not just the questions (§6) */
export type CFlow =
  | { t: "block"; sourceId: string; title?: string; pages: string[][]; randomizeQuestions?: boolean; displayLogic?: CExpr; loop?: CLoop }
  | { t: "embedded"; sourceId: string; fields: CanonicalEmbeddedField[] }
  | { t: "branch"; sourceId: string; when: CExpr; children: CFlow[]; description?: string }
  | { t: "randomizer"; sourceId: string; show?: number; even?: boolean; children: CFlow[] }
  | { t: "group"; sourceId: string; title?: string; children: CFlow[] }
  | { t: "end"; sourceId: string; status: "complete" | "screened" | "quota_full" | "terminated"; message?: string; redirectUrl?: string }
  | { t: "quota_check"; sourceId: string; quotaIds: string[] }
  | { t: "unsupported"; sourceId: string; sourceType: string; detail: string };

export interface CLoop {
  /** "question": over a question's selected (or displayed / all) choices; "static": over a list */
  kind: "question" | "static";
  questionId?: string;
  filter?: "selected" | "notSelected" | "displayed" | "all";
  items?: { code: string; label: string; fields?: Record<string, string> }[];
  /** names for the reference columns a static loop carries (Qualtrics Loop & Merge fields, Decipher loopvars) */
  fieldNames?: string[];
  loopVar: string;
  randomize?: boolean;
}

export interface CanonicalQuota {
  sourceId: string;
  name: string;
  limit: number;
  when: CExpr;
  onFull: "terminate" | "continue" | "redirect";
  redirectUrl?: string;
  /** I5: completes the source had already counted in this quota when it was exported (fieldwork moved mid-field) */
  achieved?: number;
  /**
   * A source-platform quota GROUP this quota belongs to (Qualtrics QG). The
   * mapper turns a group into ONE Rescript quota whose cells are its members
   * — the multi-cell quota Rescript already has — instead of dropping it.
   */
  group?: { id: string; name: string; /** the whole quota's own target, when the group IS one source quota (a cross quota) that conditions read by its id */ limit?: number };
}

/**
 * THE SOURCE-FEATURE INVENTORY (QSF brief §5–§6): one line per element the
 * source carries, saying what became of it. The adapter records the items
 * it decides alone (an unsupported question type, a flow element with no
 * equivalent, an asset, a piping token); the mapper records every item it
 * attempts (a condition, a skip, a quota, a loop) with the outcome it
 * reached. The report counts these — detected, imported, partial,
 * unsupported — per feature, so the fidelity it states is measured, not
 * estimated.
 */
export type InventoryFeature =
  | "question" | "option" | "row" | "validation" | "display_logic" | "option_logic" | "skip_logic" | "branch" | "randomizer"
  | "block_randomizer" | "loop" | "embedded" | "quota" | "quota_logic" | "carry_forward" | "randomization" | "piping" | "translation"
  | "asset" | "custom_js" | "custom_css" | "flow_element" | "survey_option" | "default_value" | "timer";
export type InventoryStatus = "imported" | "partial" | "unsupported";
export interface InventoryItem {
  feature: InventoryFeature;
  /** the source id or location: "QID5", "QID5 · option 2", "FL_4", "${rand://int/1:10}" */
  sourceId: string;
  status: InventoryStatus;
  /** what was lost or changed when it is not "imported" */
  note?: string;
}

export interface Issue {
  /** where: "QID15", "QID15 · display logic", "Flow · Branch FL_4", "row 12 of Sheet1" */
  location: string;
  /** what kind of problem */
  type: "unsupported" | "custom_logic" | "ambiguous" | "converted" | "renamed" | "dropped" | "inferred" | "reference" | "validation" | "structure" | "parse";
  severity: "high" | "medium" | "low" | "info";
  message: string;
  suggestion?: string;
  /** whether an automatic conversion was attempted */
  autoAttempted: boolean;
  /** the source ids it concerns, for filtering and for the custom-logic selector */
  refs?: string[];
  /** I5: the programming instruction behind an ambiguous issue, so the clarification engine can ask about it */
  instruction?: PendingInstruction;
}

/**
 * I5 — an instruction a reader could not turn into logic on its own: what kind of rule it is, its words, the
 * question it is attached to, and what part of it IS known (a skip's target, a condition's words, a variable name).
 */
export interface PendingInstruction {
  kind: "display" | "skip" | "skip_target" | "terminate" | "randomize" | "embedded" | "dynamic" | "prefill";
  text: string;
  questionId: string;
  /** a skip whose target is known but whose condition is not */
  target?: CSkipTarget;
  /** a rule whose condition words are known but whose target is not */
  condition?: string;
  /** an embedded field's name */
  name?: string;
  /** option source ids the instruction is about (the special options of a randomization) */
  options?: string[];
}

/**
 * A SAMPLE SUPPLIER the source carries: the URL variable that holds the supplier's id for the person, the other
 * variables it sends, and where each outcome returns to. `{{pid}}` stands for the id; `{{name}}` for another variable.
 */
export interface CanonicalVendor {
  sourceId: string;
  name: string;
  idParam: string;
  params: string[];
  redirects: { complete?: string; screenout?: string; quota_full?: string; terminate?: string };
}

/**
 * A COMPANION FILE THE SOURCE NEEDS AND THE EXPORT DOES NOT CARRY: Decipher's quota sheet, a data file an <exec>
 * looks answers up in. The import says which file, what it is for and which elements wait on it — one line per
 * file, not one finding per element — so the person knows exactly what to send.
 */
export interface RequiredFile {
  kind: "quota_sheet" | "data_file";
  /** the file's name as the source names it ("zipstate.dat"), or what it is ("quota sheet") */
  name: string;
  /** the key column a data file is read by, when the source says */
  key?: string;
  why: string;
  /** the questions, checkpoints and terminations that wait on it */
  neededFor: string[];
}

export interface CanonicalSurvey {
  source: {
    platform: SourcePlatform;
    format: SourceFormat;
    fileName: string;
    /** the survey's own name */
    title?: string;
    language?: string;
    /** a short stable hash of the file, so a re-import can be recognised (§26) */
    fingerprint: string;
  };
  questions: CanonicalQuestion[];
  /** the source's survey-wide custom CSS (look and feel), as written against the source's own page */
  lookCss?: string;
  flow: CFlow[];
  /** survey-level embedded fields not tied to a flow position (Decipher sample sources, a document's hidden list) */
  embedded: CanonicalEmbeddedField[];
  quotas: CanonicalQuota[];
  /** flow-level custom code (Decipher top-level exec, Qualtrics survey-level JS) */
  custom: CanonicalCustom[];
  issues: Issue[];
  /** companion files the source needs and the export does not carry — see RequiredFile */
  requiredFiles?: RequiredFile[];
  /** sample suppliers with their return links (Decipher <samplesource> with exits) */
  vendors?: CanonicalVendor[];
  /** images and files referred to, by reference — see CanonicalAsset */
  assets?: CanonicalAsset[];
  /** the languages the source carries translations for, beside `source.language` */
  languages?: string[];
  options?: CanonicalSurveyOptions;
  /** I5: clarifications already answered (or left for Studio) during this import — never asked again */
  decidedIds?: string[];
  /** what the adapter decided on its own — see InventoryItem; the mapper adds the rest */
  inventory?: InventoryItem[];
  /** the source's own element kinds and how many of each were seen, read or not — the file's table of contents */
  elements?: { type: string; count: number; handled: "read" | "ignored" | "unsupported"; note?: string }[];
  /**
   * DYNAMIC BEHAVIOUR READ FROM WORDS (2026-11-02, adapters/dynamics.ts): every carry-forward, mask, repeated list,
   * loop and pipe an instruction or a placeholder asked for — the words, what the reader understood, and how sure it
   * is. The reconstruction report (reconstruct.ts) explains each from here; a QSF states these structurally and
   * has none.
   */
  dynamics?: CanonicalDynamic[];
}

export interface CanonicalDynamic {
  feature: "carry_forward" | "mask" | "same_list" | "loop" | "pipe" | "loop_pipe" | "embedded_pipe";
  /** the question it applies to (source id) */
  questionId: string;
  /** the question it reads (source id), when it reads one */
  sourceId?: string;
  /** the words as the document wrote them */
  original: string;
  /** what the reader understood, in a sentence */
  interpretation: string;
  /** "high": the words name the source and the behaviour; "inferred": the source was "the previous question" or implied */
  confidence: "high" | "inferred";
}

/** FNV-1a over the bytes, base36 — a fingerprint, not a security hash */
export function fingerprint(bytes: Uint8Array): string {
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i++) { h ^= bytes[i]; h = Math.imul(h, 16777619); }
  return `${(h >>> 0).toString(36)}-${bytes.length.toString(36)}`;
}

/** every question id a CExpr reads */
export function exprRefs(e: CExpr | undefined, into: Set<string> = new Set()): Set<string> {
  if (!e) return into;
  if (e.t === "group") for (const c of e.children) exprRefs(c, into);
  else if (e.t === "cmp") into.add(e.ref.id);
  else if (e.t === "raw") for (const r of e.refs) into.add(r);
  return into;
}

/** true when some part of the expression could not be read */
export function exprHasRaw(e: CExpr | undefined): boolean {
  if (!e) return false;
  if (e.t === "raw") return true;
  if (e.t === "group") return e.children.some(exprHasRaw);
  return false;
}

/** strip tags and entities for a label */
export function plainText(html: string | undefined | null): string {
  return String(html ?? "")
    .replace(/<br\s*\/?>/gi, " ").replace(/<\/p>\s*<p[^>]*>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, " ").trim();
}

/** the counts the preview shows (§14) */
export interface CanonicalStats {
  questions: number;
  blocks: number;
  pages: number;
  pageBreaks: number;
  embeddedFields: number;
  hiddenVariables: number;
  displayLogic: number;
  skipLogic: number;
  branches: number;
  randomizers: number;
  loops: number;
  quotas: number;
  customLogic: number;
  validations: number;
}

export function canonicalStats(c: CanonicalSurvey): CanonicalStats {
  let blocks = 0, pages = 0, breaks = 0, emb = c.embedded.length, branches = 0, rand = 0, loops = 0;
  const walk = (fs: CFlow[]) => {
    for (const f of fs) {
      if (f.t === "block") { blocks++; pages += f.pages.length; breaks += Math.max(0, f.pages.length - 1); if (f.loop) loops++; if (f.randomizeQuestions) rand++; }
      else if (f.t === "embedded") emb += f.fields.length;
      else if (f.t === "branch") { branches++; walk(f.children); }
      else if (f.t === "randomizer") { rand++; walk(f.children); }
      else if (f.t === "group") walk(f.children);
    }
  };
  walk(c.flow);
  let display = 0, skip = 0, custom = c.custom.length, validations = 0;
  for (const q of c.questions) {
    if (q.displayLogic) display++;
    display += q.options.filter((o) => o.displayLogic).length;
    skip += q.skips.length;
    custom += q.custom.length;
    validations += q.validation.length;
  }
  return {
    questions: c.questions.filter((q) => q.kind !== "descriptive").length,
    blocks, pages, pageBreaks: breaks, embeddedFields: emb,
    hiddenVariables: c.questions.filter((q) => q.kind === "hidden" || q.kind === "calculated").length,
    displayLogic: display, skipLogic: skip, branches, randomizers: rand, loops, quotas: c.quotas.length,
    customLogic: custom, validations,
  };
}
