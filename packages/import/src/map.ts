import { SurveyDefinition, PanelConfig, Localization, LanguageConfig, resolveVariant, type Condition, type FlowNode, type Question, type ImportMapEntry, type Quota } from "@rescript/schema";
import { reconstruct, type Reconstruction } from "./reconstruct.js";
import { rowColumn, runQualityCheck, listBlocks, constantCondition, recordTranslation, codeGate, gateReason, ensureBranchNames, reviewSurvey, validateUxScript, runnableUxScript, compileStyle, scopeCss } from "@rescript/engine";
import type {
  CanonicalSurvey, CanonicalQuestion, CanonicalQuota, CanonicalOption, CanonicalRow, CExpr, CFlow, CSkipTarget, Issue, CanonicalKind, CanonicalEmbeddedField, InventoryItem,
} from "./canonical.js";
import { plainText, canonicalStats, exprHasRaw, type CanonicalStats } from "./canonical.js";
import { analyzeQualtricsJs, type JsMigration } from "./jsMigrate.js";
import { wrapQualtricsScript } from "./qualtricsRuntime.js";
import { translateQualtricsCss, splitTopLevel } from "./qualtricsCss.js";
import type { QualtricsCompatConfig } from "@rescript/engine";

/**
 * THE RESCRIPT MAPPING ENGINE (§5–§9, §15, §24–§25, §27, §31).
 *
 * One function turns ANY canonical survey into a Rescript SurveyDefinition —
 * so a fix here is a fix for every source. It keeps identity where it can:
 *
 *   question ids   QID15 stays QID15; a clash becomes QID15_Imported, recorded
 *   variables      the export tag / label stays the variable name; an invalid
 *                  one (spaces, a leading digit) is made valid, recorded
 *   option codes   the recode value / printed code is the Rescript code; the
 *                  source choice id is how logic finds it
 *   block ids      BL_3pT stays BL_3pT
 *
 * and it rebuilds the ARCHITECTURE — blocks, pages, page breaks, branches,
 * randomizers, groups, loops, embedded data, quota checks, ends — not a flat
 * list of questions.
 *
 * Nothing is guessed. A condition with any part the adapter could not read is
 * not converted at all (half a condition means something else); the question
 * keeps its source logic in its notes and the report says so. Every renamed
 * identifier, every approximation and every dropped element is an issue.
 *
 * Pure and dependency-light: it runs in the browser (the preview) and on the
 * server alike, and the result is validated by the engine before it is
 * returned — `SurveyDefinition.parse`, then `runQualityCheck`.
 */

export type ImportScope = "full" | "structure" | "questions";

export interface MapOptions {
  /** the project the definition is for */
  surveyId: string;
  /** merge into this survey instead of making a new one (§27) */
  existing?: SurveyDefinition | null;
  scope?: ImportScope;
  /** ISO time, injectable for tests */
  now?: string;
  /** id minter for new nodes (arms, pages) — the Studio passes its own */
  uid?: (prefix: string) => string;
}

export interface MergeSummary {
  /** imported questions identical to one already in the survey — not imported again; logic points at the existing one */
  unchanged: string[];
  /** same variable, different content — imported as a renamed copy, for review */
  changed: { source: string; existing: string; imported: string; differences: string[] }[];
  added: string[];
}

export interface QuestionConfidence { id: string; code: string; source: string; level: CanonicalQuestion["confidence"]; notes: string[] }

/** a reference the source makes that the imported survey cannot satisfy — a question, choice, block, field or quota that is not there */
export interface UnresolvedReference { location: string; ref: string; kind: "question" | "choice" | "row" | "block" | "embedded" | "quota" | "loop" | "piping"; message: string }

export interface MapResult {
  def: SurveyDefinition | null;
  mapping: ImportMapEntry[];
  issues: Issue[];
  created: CanonicalStats;
  confidence: QuestionConfidence[];
  merge?: MergeSummary;
  quality: { errors: string[]; warnings: string[]; deployable: boolean } | null;
  /** what the mapper attempted and how each attempt ended — see InventoryItem */
  inventory: InventoryItem[];
  unresolved: UnresolvedReference[];
  /** I3: what each imported JavaScript does and what it becomes here (jsMigrate.ts) */
  jsMigrations: (JsMigration & { questionId: string | null; scriptName: string })[];
  /** 2026-11-02: the dynamic relationships, checked, self-corrected and explained (reconstruct.ts) */
  reconstruction?: Reconstruction;
}

/* ------------------------------------------------------------ kind → Rescript type */

/** the quality engine's open-end checks a source "AI text analysis" validation stands for (2026-12-10) */
export const OPEN_END_CHECKS = ["openend.gibberish", "openend.generic", "openend.too_short", "openend.repeated", "openend.pasted", "openend.machine"] as const;

const KIND: Record<CanonicalKind, { type: string; variant?: string }> = {
  single: { type: "single_select", variant: "single_select.radio" },
  multi: { type: "multi_select", variant: "multi_select.checkbox" },
  dropdown: { type: "dropdown", variant: "single_select.dropdown" },
  multi_dropdown: { type: "multi_dropdown", variant: "multi_select.dropdown" },
  text: { type: "open_text", variant: "text.single_line" },
  textarea: { type: "long_text", variant: "text.multi_line" },
  email: { type: "open_text", variant: "text.email" },
  numeric: { type: "numeric", variant: "numeric.open" },
  date: { type: "date", variant: "datetime.date" },
  time: { type: "time", variant: "datetime.time" },
  matrix_single: { type: "matrix_single", variant: "matrix.single" },
  matrix_multi: { type: "matrix_multi", variant: "matrix.multi" },
  matrix_text: { type: "matrix_text" },
  matrix_numeric: { type: "numeric_list", variant: "list.numeric_list" },
  matrix_dropdown: { type: "matrix_dropdown" },
  matrix_mixed: { type: "composite", variant: "matrix.mixed" },
  ranking: { type: "ranking", variant: "ranking.drag" },
  slider: { type: "slider", variant: "slider.single" },
  stars: { type: "numeric", variant: "single_select.stars" },
  constant_sum: { type: "allocation", variant: "allocation.constant_sum" },
  nps: { type: "nps", variant: "single_select.nps" },
  descriptive: { type: "html", variant: "content.html" },
  hidden: { type: "hidden", variant: "calculated.hidden" },
  calculated: { type: "calculated", variant: "calculated.value" },
  file_upload: { type: "upload", variant: "upload.file" },
  signature: { type: "upload", variant: "upload.signature" },
  bucket: { type: "matrix_single", variant: "dragdrop.buckets" },
  hotspot: { type: "hotspot", variant: "hotspot.click" },
  conjoint: { type: "conjoint_task", variant: "conjoint.cbc" },
  maxdiff: { type: "maxdiff_task", variant: "maxdiff.best_worst" },
  /* METHOD-13: an adaptive conjoint carries its attributes, not a design file — it maps like the other choice tasks */
  acbc: { type: "acbc_task", variant: "conjoint.acbc" },
  unknown: { type: "html", variant: "content.html" },
};

/** the Rescript type each canonical kind lands on — read by the question-type registry-completeness test (METHOD-13) */
export const CANONICAL_KIND_TYPES: Readonly<Record<CanonicalKind, { type: string; variant?: string }>> = KIND;

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const safeIdent = (s: string) => { let t = s.trim().replace(/[^A-Za-z0-9_]+/g, "_").replace(/_{2,}/g, "_").replace(/^_+|_+$/g, ""); if (!t) t = "V"; if (/^\d/.test(t)) t = `Q${t}`; return t; };

export function mapCanonical(c: CanonicalSurvey, opts: MapOptions): MapResult {
  const scope = opts.scope ?? "full";
  const logic = scope === "full";
  const structure = scope !== "questions";
  const now = opts.now ?? new Date().toISOString();
  let seq = 0;
  const uid = opts.uid ?? ((p: string) => `${p}_${Date.now().toString(36)}${(seq++).toString(36)}`);
  const issues: Issue[] = [];
  const mapping: ImportMapEntry[] = [];
  const inventory: InventoryItem[] = [];
  const unresolved: UnresolvedReference[] = [];
  const existing = opts.existing ?? null;

  /* ------------------------------------------------------------ names already taken */
  const takenIds = new Set<string>(), takenCodes = new Set<string>(), takenVars = new Set<string>(), takenNodes = new Set<string>(), takenFields = new Set<string>();
  if (existing) {
    for (const q of existing.questions) { takenIds.add(q.id); takenCodes.add(q.code.toUpperCase()); takenVars.add(q.variableName.toUpperCase()); }
    const walk = (ns: FlowNode[]) => { for (const n of ns) { takenNodes.add(n.id); const k = n as { children?: FlowNode[]; branches?: { id: string; children: FlowNode[] }[]; otherwise?: FlowNode[] }; if (k.children) walk(k.children); if (k.branches) for (const b of k.branches) { takenNodes.add(b.id); walk(b.children); } if (k.otherwise) walk(k.otherwise); if (n.type === "embedded_data") for (const f of n.fields) takenFields.add(f.name.toUpperCase()); } };
    walk(existing.flow as FlowNode[]);
  }
  const unique = (base: string, taken: Set<string>, upper = false): string => {
    const key = (s: string) => (upper ? s.toUpperCase() : s);
    if (!taken.has(key(base))) { taken.add(key(base)); return base; }
    let n = 1; let cand = `${base}_Imported`;
    while (taken.has(key(cand))) cand = `${base}_Imported${++n}`;
    taken.add(key(cand));
    return cand;
  };
  const nodeId = (src: string) => unique(safeIdent(src), takenNodes);

  /* ------------------------------------------------------------ merge: what already exists */
  let merge: MergeSummary | undefined;
  const reuse = new Map<string, Question>(); // source id → existing question
  if (existing) {
    merge = { unchanged: [], changed: [], added: [] };
    const byVar = new Map(existing.questions.map((q) => [q.variableName.toUpperCase(), q]));
    for (const cq of c.questions) {
      const ex = byVar.get(safeIdent(cq.variable).toUpperCase());
      if (!ex) continue;
      const diffs: string[] = [];
      if (plainText(ex.text) !== plainText(cq.text)) diffs.push("text");
      const exOpts = (ex.options ?? []).map((o) => `${o.code}=${plainText(o.label)}`).join("|");
      const inOpts = cq.options.map((o) => `${o.code}=${plainText(o.label)}`).join("|");
      if (exOpts !== inOpts) diffs.push("options");
      if (ex.type !== KIND[cq.kind].type) diffs.push("type");
      if (!diffs.length) { reuse.set(cq.sourceId, ex); merge.unchanged.push(cq.sourceId); }
      else merge.changed.push({ source: cq.sourceId, existing: ex.code, imported: "", differences: diffs });
    }
  }

  /* ------------------------------------------------------------ questions */
  const idOf = new Map<string, string>(); // source question id → rescript id
  const qBySource = new Map(c.questions.map((q) => [q.sourceId, q]));
  const built: Question[] = [];
  const scripts: Record<string, unknown>[] = [];
  /**
   * Custom code as a Rescript script — ENABLED: FALSE, always. It is kept so
   * nothing the source did is lost and so it can be analysed (§9–§12); it is
   * never run, because code written for another platform's runtime (or in
   * another language entirely) cannot be assumed to mean anything here.
   */
  const jsMigrations: MapResult["jsMigrations"] = [];
  const migratedScripts: Record<string, unknown>[] = [];
  const nativeTimers: { questionId: string; minSeconds: number; location: string }[] = [];
  const jsStatus = new Map<string, { status: InventoryItem["status"]; note: string }>();
  /*
   * 2026-12-08: a question's Qualtrics JavaScript that uses only what the script layer provides RUNS — as a UX
   * behaviour on its question, switched on (qualtricsRuntime.ts). It is checked against the finished survey below
   * and switched off again, with the reason, if the survey-script check refuses it.
   */
  const runtimeScripts: { behaviorId: string; questionId: string; location: string; variable: string; body: string; config: QualtricsCompatConfig; names: string[]; fields: string[]; uses: string[]; styles: string[]; computed: boolean; strands?: boolean }[] = [];
  const scriptFor = (cu: CanonicalSurvey["custom"][number], questionId: string | null, own?: { code: string; kind: QualtricsCompatConfig["kind"]; choices: QualtricsCompatConfig["choices"]; rows?: [string, string][] }) => {
    /* S0b D3: the code gate's verdict travels with it, so whoever reviews it sees it before switching it on (it cannot be switched on while it fails) */
    const gate = codeGate(cu.code, "logic");
    const verdict = gate.ok ? "Script check: passes. " : `Script check: refused — ${gateReason(gate)}. `;
    const name = `Imported ${cu.language} · ${cu.role}${questionId ? "" : ` · ${cu.location}`}`.slice(0, 120);
    /*
     * I3: Qualtrics JavaScript is READ (never run) for what it does: a translated logic script when every call has
     * an equivalent (kept switched off), a native setting when the code is a known pattern, the reasons otherwise.
     */
    let migration = "";
    if (cu.language === "javascript" && c.source.platform === "qualtrics") {
      const read = analyzeQualtricsJs(cu.code, cu.location, (qid) => qBySource.get(qid)?.variable);
      /* the adapter already rebuilt this script's behaviour with native features (qsf.ts convertKnownJs): that is the verdict */
      /* a script a native setting already reproduces WHOLE (a minimum time on the page, and nothing else) stays that setting; one that also writes fields runs as written, so the writes happen too */
      const wholeNative = read.verdict === "native" && !read.writes.embedded.length;
      const wrapped = !cu.converted && !wholeNative && questionId && cu.role !== "header" ? wrapQualtricsScript(cu.code, { qid: cu.location.split(/\s|·/)[0], id: questionId, ...(own ?? {}) }) : null;
      const runs = wrapped?.ok ? `it runs as a survey script on its question, through the Qualtrics script layer (${wrapped.uses!.join(", ")})` : "";
      if (wrapped?.ok && questionId) runtimeScripts.push({ behaviorId: uid("ux_qjs"), questionId, location: cu.location, variable: qBySource.get(cu.location.split(/\s|·/)[0])?.variable ?? cu.location, body: wrapped.body!, config: { qid: cu.location.split(/\s|·/)[0], id: questionId, code: own?.code ?? "", kind: own?.kind ?? "other", choices: own?.choices ?? [], ...(own?.rows?.length ? { rows: own.rows } : {}), ids: {}, codes: {} }, names: wrapped.names!, fields: wrapped.fields!, uses: wrapped.uses!, styles: wrapped.styles ?? [], computed: !!wrapped.computedFields, strands: !!wrapped.strands });
      const a: typeof read = cu.converted ? { ...read, verdict: "native", translated: undefined, native: { kind: "rules", detail: cu.converted }, summary: `Native: ${cu.converted}` }
        : wrapped?.ok ? { ...read, verdict: "native", translated: undefined, native: { kind: "rules", detail: runs }, summary: `Runs: ${runs}.` }
        : wrapped && read.verdict !== "native" ? { ...read, summary: `${read.summary} Not run as it is, because it ${wrapped.reasons!.join("; and it ")}.` } : read;
      jsMigrations.push({ ...a, questionId, scriptName: name });
      migration = `Migration: ${a.summary} `;
      if (a.translated?.gate.ok) migratedScripts.push({
        id: uid("script"), name: `Migrated JS · ${cu.role}${questionId ? "" : ` · ${cu.location}`} (review)`.slice(0, 120),
        scope: questionId ? "question" : "survey", ...(questionId ? { ref: questionId } : {}), event: a.translated.event, code: a.translated.code, enabled: false, origin: "import",
        notes: `Script check: passes. Translated from the Qualtrics JavaScript in “${name}” by the importer; not executed. Review it, then switch it on.`.slice(0, 1000),
      });
      if (a.native?.kind === "page_timer" && questionId) nativeTimers.push({ questionId, minSeconds: a.native.minSeconds, location: cu.location });
      jsStatus.set(cu.location, a.verdict === "native" && a.native?.kind === "rules" ? { status: "imported", note: a.native.detail } : a.verdict === "native" && a.native?.kind === "page_timer" ? { status: "imported", note: `reproduced by a native page timer (${a.native.minSeconds} s minimum); code kept, disabled` } : a.verdict === "compatible" ? { status: "partial", note: "translated script attached, switched off for review" } : { status: "unsupported", note: `kept, disabled — ${a.verdict}` });
    }
    return {
      id: uid("script"), name,
      scope: questionId ? "question" : "survey", ...(questionId ? { ref: questionId } : {}),
      event: /submit/i.test(cu.role + cu.code.slice(0, 200)) ? "on_submit" : "on_load",
      code: cu.code, enabled: false, origin: "import",
      notes: `${verdict}Imported from ${c.source.platform} (${cu.location}); not executed. ${migration}${cu.refs.length ? `Reads ${cu.refs.join(", ")}. ` : ""}Analyse it in Intelligent mode, then rebuild it as Rescript logic.`.slice(0, 1000),
    };
  };
  /*
   * A choice of a CARRIED-FORWARD question is the source's choice (2026-11-02): Qualtrics names it "x" + the
   * source's choice id ("q://QID4/SelectableChoice/x2" on a question carrying QID2's choices), and the carried
   * question usually has no choices of its own. It resolves through the carry-forward chain to the source's code —
   * the code the carried option keeps at runtime — instead of being dropped as "no such choice".
   */
  const optionCode = (qs: string, choice: string, depth = 0): string | number | undefined => {
    const q = qBySource.get(qs);
    const own = q?.options.find((o) => o.sourceId === choice)?.code;
    if (own !== undefined || !q?.carryForward || depth > 5) return own;
    const m = /^x(.+)$/.exec(choice);
    return carriedCode(q.carryForward.questionId, m ? m[1] : choice, depth + 1);
  };
  /* what is carried FROM a grid is its rows ("the brands rated Good"): the item's code is the row's, not the scale point that shares its number */
  const carriedCode = (from: string, id: string, depth: number): string | number | undefined => {
    const src = qBySource.get(from);
    if (src && /^matrix/.test(src.kind) && depth <= 6) { const row = src.rows.find((r) => r.sourceId === id)?.code; if (row !== undefined) return row; if (src.carryForward?.into === "rows") { const mm = /^x(.+)$/.exec(id); return carriedCode(src.carryForward.questionId, mm ? mm[1] : id, depth + 1); } return undefined; }
    return optionCode(from, id, depth);
  };
  /* a grid whose ROWS are carried from another question: the row is that question's choice, under the code it has there */
  const rowCode = (qs: string, row: string): string | undefined => {
    const q = qBySource.get(qs);
    const own = q?.rows.find((r) => r.sourceId === row)?.code;
    if (own !== undefined || !q?.carryForward || q.carryForward.into !== "rows") return own;
    const m = /^x(.+)$/.exec(row);
    const c = carriedCode(q.carryForward.questionId, m ? m[1] : row, 1);
    return c === undefined ? undefined : String(c);
  };
  const confidence: QuestionConfidence[] = [];
  /* quota ids and limits by SOURCE id — decided before any condition is built, because branches and display logic may read a quota */
  const quotaIdOf = new Map<string, string>();
  const quotaLimitOf = new Map<string, number>();
  const quotaCellOf = new Map<string, string>();
  {
    const takenQ = new Set<string>(existing?.quotas.map((q) => q.id) ?? []);
    const groupIds = new Map<string, string>();
    const groupCells = new Map<string, Set<string>>();
    for (const cq of c.quotas) {
      let id: string;
      if (cq.group) { id = groupIds.get(cq.group.id) ?? unique(safeIdent(cq.group.id), takenQ); groupIds.set(cq.group.id, id); }
      else id = unique(safeIdent(cq.sourceId), takenQ);
      quotaIdOf.set(cq.sourceId, id);
      quotaLimitOf.set(cq.sourceId, cq.limit);
      /* the cell it will be, named now: a condition or a pipe that reads ONE member of a group reads that cell */
      if (cq.group) { const taken = (groupCells.get(id) ?? groupCells.set(id, new Set()).get(id)!); const cid = unique(`${id}_${safeIdent(cq.sourceId)}`, taken); taken.add(cid); quotaCellOf.set(cq.sourceId, cid); }
      /* a cross quota is read, in a condition, by its own id: "is it full" is its whole count against its whole target */
      if (cq.group?.limit !== undefined && !quotaIdOf.has(cq.group.id)) { quotaIdOf.set(cq.group.id, id); quotaLimitOf.set(cq.group.id, cq.group.limit); }
    }
  }

  /*
   * A multiple-choice question's answers are columns named <variable>_<code>. A later question that is NAMED like
   * one of those columns (the source's AQ5 with choices 1, 2 beside questions AQ5_1, AQ5_2) would write the same
   * column, so those names are taken before any question is named.
   */
  for (const cq of c.questions) if (cq.kind === "multi" || cq.kind === "multi_dropdown") for (const o of cq.options) { const derived = `${safeIdent(cq.variable)}_${o.code}`.toUpperCase(); if (c.questions.some((x) => x !== cq && safeIdent(x.variable).toUpperCase() === derived)) takenVars.add(derived); }

  for (const cq of c.questions) {
    const ex = reuse.get(cq.sourceId);
    if (ex) { idOf.set(cq.sourceId, ex.id); mapping.push({ kind: "question", source: cq.sourceId, rescript: ex.id, reason: "already in the survey, identical — not imported again" }); continue; }
    const baseId = safeIdent(cq.sourceId);
    const id = unique(baseId, takenIds);
    const varBase = safeIdent(cq.variable);
    const variableName = unique(varBase, takenVars, true);
    const code = unique(safeIdent(cq.code ?? cq.variable), takenCodes, true);
    idOf.set(cq.sourceId, id);
    mapping.push({ kind: "question", source: cq.sourceId, rescript: id, ...(id !== cq.sourceId ? { reason: id !== baseId ? "id already used in this survey" : "not a valid identifier" } : {}) });
    if (variableName !== cq.variable) {
      mapping.push({ kind: "variable", source: cq.variable, rescript: variableName, reason: variableName !== varBase ? "variable name already used in this survey" : "not a valid variable name" });
      issues.push({ location: cq.sourceId, type: "renamed", severity: variableName !== varBase ? "medium" : "low", message: `Variable ${cq.variable} is ${variableName} here (${variableName !== varBase ? "the name was already used in this survey" : "the original is not a valid variable name"}).`, suggestion: "The source → Rescript map keeps the original name for exports and re-imports.", autoAttempted: true, refs: [cq.sourceId] });
    }
    if (id !== cq.sourceId && id !== baseId) issues.push({ location: cq.sourceId, type: "renamed", severity: "low", message: `Question ${cq.sourceId} is ${id} here: the id was already used in this survey.`, autoAttempted: true, refs: [cq.sourceId] });
    const ch = merge?.changed.find((x) => x.source === cq.sourceId);
    if (ch) { ch.imported = code; issues.push({ location: cq.sourceId, type: "structure", severity: "medium", message: `${cq.variable} already exists here as ${ch.existing}, with different ${ch.differences.join(" and ")}. The imported version was added as ${code} so nothing was overwritten.`, suggestion: "Compare the two and delete the one you do not want.", autoAttempted: true, refs: [cq.sourceId] }); }
    else if (merge) merge.added.push(cq.sourceId);

    const k = KIND[cq.kind];
    /* the adapter's closer variant is used only when the registry agrees it belongs to this base type — never a variant the renderer would refuse */
    const hinted = cq.variantHint && resolveVariant(cq.variantHint)?.baseType === k.type ? cq.variantHint : undefined;
    const cs = cq.settings ?? {};
    const num = (key: string) => (typeof cs[key] === "number" ? { [key]: cs[key] } : {});
    const q: Record<string, unknown> = {
      id, code, variableName, type: k.type, ...(hinted ? { variant: hinted } : k.variant ? { variant: k.variant } : {}),
      text: cq.text, required: cq.required && cq.kind !== "descriptive" && cq.kind !== "hidden" && cq.kind !== "calculated",
      options: [], rows: [], columns: [], validation: [], skipLogic: [], listLogic: [],
      settings: {
        readOnly: cs.readOnly === true, hidden: cs.hidden === true, ...num("minValue"), ...num("maxValue"), ...num("decimalPlaces"),
        /* a calculated / hidden value's expression (document behaviour, 2026-11-17); question references are resolved to variable names below */
        ...(cq.expression && (cq.kind === "calculated" || cq.kind === "hidden") ? { expression: cq.expression } : {}),
        /* a constant sum's target, from its "must add to N" rule — the renderer draws the running total against it */
        ...(cq.kind === "constant_sum" && cq.validation.some((v) => v.kind === "sum_equals" && typeof v.value === "number") ? { sumTarget: cq.validation.find((v) => v.kind === "sum_equals")!.value as number } : {}),
        ...(cs.defaultValue !== undefined ? { defaultValue: cs.defaultValue } : {}),
        /* a video in the question's text must be watched to the end (a Qualtrics video-gate script, qualtricsRuntime.ts videoGateOf) */
        ...(cs.requireComplete === true ? { requireComplete: true, ...(cs.allowSeek === false ? { allowSeek: false } : {}) } : {}),
        ...(cs.headerRepeat === "auto" || cs.headerRepeat === "off" || typeof cs.headerRepeat === "number" ? { headerRepeat: cs.headerRepeat } : {}),
        ...(cs.fieldLabelPosition === "left" || cs.fieldLabelPosition === "above" || cs.fieldLabelPosition === "right" ? { fieldLabelPosition: cs.fieldLabelPosition } : {}),
        /* "I don't know" (engine dontKnow.ts): only where the source asked for it, and only on a type that can carry it */
        ...(cs.dontKnow === true && (k.type === "open_text" || k.type === "long_text" || k.type === "numeric") ? { dontKnow: true, ...(typeof cs.dontKnowLabel === "string" && cs.dontKnowLabel ? { dontKnowLabel: cs.dontKnowLabel } : {}) } : {}),        /* a verification question (engine verification.ts) — what a source captcha becomes */
        ...(cs.verification && (k.type === "open_text" || k.type === "long_text") ? { verification: cs.verification } : {}),
      },
    };
    if (cq.instruction) q.instruction = cq.instruction;
    if (cs.dontKnow === true && !(k.type === "open_text" || k.type === "long_text" || k.type === "numeric")) issues.push({ location: cq.sourceId, type: "converted", severity: "low", message: `${cq.variable} asks for a “don't know” choice, which Rescript offers natively on open-text and numeric questions only; on this ${k.type.replace(/_/g, " ")} question add a “Don't know” answer instead.`, autoAttempted: false, refs: [cq.sourceId] });
    if (cq.kind === "unknown") q.text = `<p><strong>Not migrated:</strong> ${cq.sourceType} question ${cq.sourceId} (“${plainText(cq.text).slice(0, 120)}”). Rebuild it here.</p>`;
    // options, with exclusive / other-specify / anchor flags; duplicate codes made unique
    const seenCodes = new Set<string>();
    const opts = cq.options.map((o: CanonicalOption, i: number) => {
      let codeV: string | number = o.code;
      if (seenCodes.has(String(codeV))) { const nc = `${codeV}_${i + 1}`; issues.push({ location: `${cq.sourceId} · option ${o.sourceId}`, type: "renamed", severity: "medium", message: `${cq.variable} has two options coded ${codeV}; the second is ${nc} here.`, autoAttempted: true, refs: [cq.sourceId] }); codeV = nc; }
      seenCodes.add(String(codeV));
      if (String(codeV) !== o.sourceId) mapping.push({ kind: "option", source: `${cq.sourceId}/${o.sourceId}`, rescript: `${code}=${codeV}` });
      const flags: string[] = [];
      /* 2026-11-10: "exclusive" belongs to a multiple-choice answer (choosing it clears the others). On a single choice
         every answer already is, and the flag would be a setting that question type does not offer (reported as a leftover). */
      if (o.exclusive && k.type !== "single_select" && k.type !== "dropdown") flags.push("exclusive");
      if (o.otherSpecify) flags.push("other_specify");
      if (o.anchor) flags.push(i >= cq.options.length / 2 ? "anchor_bottom" : "anchor_top");
      const rnd = cq.randomization;
      if (rnd?.anchorsTop.includes(o.sourceId) && !flags.includes("anchor_top")) flags.push("anchor_top");
      if (rnd?.anchorsBottom.includes(o.sourceId) && !flags.includes("anchor_bottom")) flags.push("anchor_bottom");
      const img = (o as { imageUrl?: string }).imageUrl;
      return { code: codeV, label: o.label, flags, ...(img ? { imageUrl: img } : {}), ...(rnd?.undisplayed.includes(o.sourceId) ? { logic: { visibility: "always_hide" } } : {}) };
    });
    if (cq.kind === "matrix_mixed" && cq.columns?.length) {
      q.columns = cq.columns.map((col) => {
        const seen = new Set<string>();
        return {
          id: safeIdent(`c${col.sourceId}`), label: col.label, responseType: col.responseType, variableStem: safeIdent(`${variableName}_${col.sourceId}`),
          options: col.options.map((o, j) => { let cv: string | number = o.code; if (seen.has(String(cv))) cv = `${cv}_${j + 1}`; seen.add(String(cv)); return { code: cv, label: o.label, flags: [] }; }),
          validation: [], readOnly: false, flags: [],
        };
      });
      mapping.push(...cq.columns.map((col) => ({ kind: "variable" as const, source: `${cq.variable}#${col.sourceId}`, rescript: safeIdent(`${variableName}_${col.sourceId}`), reason: "a side-by-side column: Qualtrics writes <variable>#<column>, Rescript <variable>_<column>" })));
    } else if (cq.kind === "matrix_numeric" && opts.length) {
      // a numeric grid with columns: Rescript's matrix_numeric carries them as numeric columns
      q.type = "matrix_numeric"; delete q.variant;
      q.columns = opts.map((o) => ({ id: safeIdent(`c_${o.code}`), label: o.label, responseType: "numeric", variableStem: safeIdent(`${variableName}_${o.code}`), options: [], validation: [], readOnly: false, flags: [] }));
    } else q.options = opts;
    /* an attention check the adapter recognised: the answers that pass, as this question's own codes */
    if (cq.attentionCheck && Array.isArray(q.options)) {
      const expected = cq.attentionCheck.expected.map((sid) => opts[cq.options.findIndex((o) => o.sourceId === sid)]?.code).filter((x): x is string | number => x !== undefined);
      if (expected.length) q.attentionCheck = { kind: cq.attentionCheck.kind, expected, severity: "high", riskPoints: 25, qualityPenalty: 20 };
    }
    q.rows = cq.rows.map((r) => ({ code: r.code, label: r.label, flags: r.otherSpecify ? ["other_specify"] : [], validation: [], required: false }));
    if (cq.kind === "text" && cq.rows.length) { q.type = "text_list"; q.variant = "list.text_list"; }
    if (cq.kind === "numeric" && cq.rows.length) { q.type = "numeric_list"; q.variant = "list.numeric_list"; }
    // validation
    /* a `condition` rule is attached once every question exists (it may read another question) — see CUSTOM VALIDATION below */
    for (const v of cq.validation) if (v.kind !== "condition") (q.validation as unknown[]).push({ kind: v.kind, ...(v.value !== undefined ? { value: v.value } : {}), ...(v.message ? { message: v.message } : {}) });
    if (cq.randomizeOptions) q.randomization = { enabled: true, scope: cq.rows.length && /matrix/.test(cq.kind) ? "rows" : "options", method: "shuffle", ...(cq.randomization?.pick ? { pick: cq.randomization.pick } : {}) };
    /* carry-forward: the source question is resolved once every id is known (below) */
    // notes carry what the source said and could not be reproduced
    const notes = [...cq.notes];
    // custom code is preserved, never run: a DISABLED script on the question (see `scripts` below)
    for (const cu of cq.custom) { notes.push(`custom ${cu.language} (${cu.role}) kept, disabled, in Scripts`); scripts.push(scriptFor(cu, id, { code, kind: cq.kind === "single" || cq.kind === "dropdown" ? "single" : cq.kind === "multi" || cq.kind === "multi_dropdown" ? "multi" : (cq.kind === "text" || cq.kind === "textarea" || cq.kind === "numeric") && !cq.rows.length ? "text" : (cq.kind === "text" || cq.kind === "numeric") ? "form" : cq.kind === "matrix_single" ? "grid" : cq.kind === "matrix_multi" ? "gridMulti" : "other", rows: cq.rows.map((r): [string, string] => [r.sourceId, String(r.code)]), choices: Array.isArray(q.options) ? cq.options.map((o, i): [string, string | number, string | number] => [o.sourceId, (opts[i] as { code: string | number }).code, o.code]) : [] })); }
    /* 2026-11-13: a note the source wrote about the question travels with it, verbatim, as the programmer's note */
    for (const sn of cq.sourceNotes ?? []) notes.push(`Note in the source: “${sn}”`);
    if (notes.length) q.notes = `Imported from ${c.source.platform} ${cq.sourceId} (${cq.sourceType}).\n${notes.join("\n")}`;
    if (cq.kind === "hidden" && cq.settings?.sourceKind) q.notes = `${q.notes ?? ""}\nThe source question was a ${String(cq.settings.sourceKind)}; it is hidden from respondents.`.trim();
    if ((cq.kind === "conjoint" || cq.kind === "maxdiff" || cq.kind === "acbc") && cq.options.length === 0 && cq.rows.length) q.options = cq.rows.map((r) => ({ code: r.code, label: r.label, flags: [] }));
    if (cq.kind === "conjoint" || cq.kind === "maxdiff" || cq.kind === "acbc") issues.push({ location: cq.sourceId, type: "converted", severity: "high", message: `${cq.variable} is a ${cq.kind === "maxdiff" ? "MaxDiff" : cq.kind === "acbc" ? "adaptive conjoint (ACBC)" : "conjoint"} exercise. Rescript runs these from an experimental design, which the source file does not carry; the items were kept.`, suggestion: "Attach a design in the Designs tab.", autoAttempted: true, refs: [cq.sourceId] });
    built.push(q as unknown as Question);
    confidence.push({ id, code, source: cq.sourceId, level: cq.confidence, notes: cq.notes });
  }

  /* ------------------------------------------------------------ conditions */
  const describe = (e: CExpr): string => e.t === "raw" ? e.text : e.t === "const" ? String(e.value) : e.t === "cmp" ? `${e.ref.id}${e.ref.choice ? `/${e.ref.choice}` : ""} ${e.op} ${e.value ?? ""}`.trim() : `(${e.children.map(describe).join(` ${e.op.toUpperCase()} `)})`;
  /* ------------------------------------------------------------ piping: {{@QID}} → {{CODE}} */
  /* looked up when a pipe is resolved, not once: the flow's fields are built before the last questions have their codes fixed */
  const builtOf = (src: string): Question | undefined => { const id = idOf.get(src); return id ? built.find((b) => b.id === id) ?? existing?.questions.find((e) => e.id === id) : undefined; };
  /** a choice or row named by its SOURCE id (`#4`) or already by its code → the code it has here */
  const rowCodeOf = (srcQ: CanonicalQuestion | undefined, key: string): { code: string; row?: CanonicalRow; option?: CanonicalOption } => {
    if (!key.startsWith("#")) return { code: key };
    const k = key.slice(1);
    const row = srcQ?.rows.find((r) => r.sourceId === k), option = srcQ?.options.find((o) => o.sourceId === k);
    return { code: String(row?.code ?? option?.code ?? k), row, option };
  };
  /** an answer as an EXPRESSION names it: the variable, or one row's column of a grid or list */
  const answerName = (src: string, key: string | undefined): string | null => {
    const q = builtOf(src);
    if (!q) return null;
    if (key === undefined) return q.variableName;
    const code = rowCodeOf(qBySource.get(src), key).code;
    return q.rows.some((r) => String(r.code) === code) ? rowColumn(q.variableName, code) : null;
  };
  const pipeNote = (where: string, m: string, ok: boolean, note?: string) => inventory.push({ feature: "piping", sourceId: `${where} ${m}`, status: ok ? "imported" : "unsupported", ...(note ? { note } : {}) });
  const pipe = (s0: string | undefined, where: string): string | undefined => s0
    /* inside an inline expression an answer is a NAME, not a pipe */
    ?.replace(/\{\{expr:((?:[^{}]|\{\{[^{}]*\}\})*)\}\}/g, (whole, body: string) => {
      let bad = "";
      const out = body.replace(/\{\{@(\w+)(?:\[([^\]]+)\])?(?:\.(?:value|typed))?\}\}/g, (m: string, src: string, key?: string) => { const n = answerName(src, key); if (n === null) bad = bad || src; return n ?? "0"; });
      if (bad) { issues.push({ location: where, type: "reference", severity: "medium", message: `A calculation in the text reads ${bad}, which is not in the imported survey; that part counts as 0.`, autoAttempted: true, refs: [bad] }); unresolved.push({ location: where, ref: bad, kind: "piping", message: `A calculation in the text reads ${bad}, which is not in the imported survey.` }); }
      pipeNote(where, whole.slice(0, 60), !bad, bad ? `${bad} missing` : "a calculation, worked out where it is shown");
      return `{{expr:${out}}}`;
    })
    .replace(/\{\{quota\.@(\w+)\.count\}\}/g, (m, qo: string) => {
      const id = quotaIdOf.get(qo);
      const cell = quotaCellOf.get(qo);
      pipeNote(where, m, !!id, !id ? `${qo} missing` : undefined);
      if (!id) { issues.push({ location: where, type: "reference", severity: "medium", message: `A piped quota count refers to ${qo}, which is not in the imported survey.`, autoAttempted: true }); return "0"; }
      return cell ? `{{quota.${id}.${cell}.count}}` : `{{quota.${id}.count}}`;
    })
    .replace(/\{\{@(\w+)((?:\[[^\]]*\])?(?:\.[\w.]+)?)\}\}/g, (m, src: string, rest0: string) => {
    const code = builtOf(src)?.code;
    if (!code) {
      issues.push({ location: where, type: "reference", severity: "low", message: `Piped text refers to ${src}, which is not in the imported survey.`, autoAttempted: true, refs: [src] });
      unresolved.push({ location: where, ref: src, kind: "piping", message: `Piped text refers to ${src}, which is not in the imported survey.` });
      pipeNote(where, m, false, `${src} missing`);
      return `[${src}]`;
    }
    const srcQ = qBySource.get(src);
    let rest = rest0;
    const keyed = /^\[([^\]]*)\](.*)$/.exec(rest0);
    if (keyed) {
      const hit = rowCodeOf(srcQ, keyed[1]);
      if (keyed[2] === ".typed") {
        /* the text typed beside one choice: a list's field is that row's answer; anywhere else it is that choice's "specify" box */
        const isList = (srcQ?.kind === "text" || srcQ?.kind === "numeric") && !!hit.row;
        const box = hit.option?.otherSpecify || hit.row?.otherSpecify;
        if (!isList && !box) {
          issues.push({ location: where, type: "unsupported", severity: "medium", message: `Piped text reads what was typed beside choice ${keyed[1].replace("#", "")} of ${src}, which has no text box in the imported question.`, suggestion: "Give that choice an “other, specify” box, or remove the pipe.", autoAttempted: false, refs: [src] });
          pipeNote(where, m, false, "that choice has no text box");
          return "";
        }
        rest = isList ? `[${hit.code}]` : `[${hit.code}].other`;
      } else rest = `[${hit.code}]${keyed[2]}`;
    }
    /* a choice's wording, or a question's text, is a fact of the source — written in, as the words themselves */
    const optM = /^\.option\.(\w+)$/.exec(rest);
    if (optM) { const o = srcQ?.options.find((x) => x.sourceId === optM[1]) ?? srcQ?.rows.find((x) => x.sourceId === optM[1]); pipeNote(where, m, !!o, o ? "choice wording written in" : "choice missing"); return o ? plainText(o.label) : `[${src} choice ${optM[1]}]`; }
    if (rest === ".text") { pipeNote(where, m, true, "question wording written in"); return plainText(srcQ?.text ?? ""); }
    const mapped = rest === ".displayed" ? ".displayed" : rest === ".unselected" ? ".remaining" : rest;
    pipeNote(where, m, true);
    return `{{${code}${mapped}}}`;
  });
  const cond = (e: CExpr | undefined, location: string): Condition | null => {
    if (!e) return null;
    if (exprHasRaw(e)) return null; // the adapter already reported the unreadable part; half a condition is not the condition
    const walk = (x: CExpr): Condition | null => {
      /* A constant is written as a real rule (`1 = 1` / `0 = 1`), not as an
       * empty group: empty groups are VACUOUS (skipped by the evaluator), so
       * NOT(empty) read as true — an "always false" branch (Qualtrics blocks
       * not in the flow) showed to everyone — and an "always" skip or
       * terminate would read as "not configured yet". */
      if (x.t === "const") return constantCondition(x.value);
      if (x.t === "group") { const kids = x.children.map(walk); if (kids.some((k) => !k)) return null; return { type: "group", op: x.op, children: kids as Condition[] } as Condition; }
      if (x.t === "raw") return null;
      const r = x.ref;
      /* a comparison against a PIPED value ("the zip typed in Q3", "the field total"): the survey resolves it when the condition is read */
      const piped = (v: unknown): unknown => (x.piped && typeof v === "string" ? { $pipe: pipe(v, location) ?? v } : v);
      const rule = (source: Record<string, unknown>, operator: string, value?: unknown, value2?: unknown): Condition => ({ type: "rule", source, operator, ...(value !== undefined ? { value: piped(value) } : {}), ...(value2 !== undefined ? { value2 } : {}) } as unknown as Condition);
      if (r.kind === "embedded") return rule({ kind: "embedded", ref: r.id }, opName(x.op), x.value);
      /* seconds since the interview started, or the device class — native behaviour sources */
      if (r.kind === "behavior") return rule({ kind: "behavior", ref: r.id }, opName(x.op), x.value);
      if (r.kind === "loop" && r.choice !== undefined) {
        /* "this is iteration K": K is a choice of the question looped over, so the iteration's code is that choice's code */
        const code = r.of ? optionCode(r.of, r.choice) : r.choice;
        if (code === undefined) { issues.push({ location, type: "reference", severity: "high", message: `A condition names loop iteration ${r.choice} of ${r.of}, which has no such choice.`, autoAttempted: true, refs: r.of ? [r.of] : [] }); return null; }
        return rule({ kind: "loop", ref: "code" }, opName(x.op), String(code));
      }
      if (r.kind === "loop") return rule({ kind: "loop", ref: r.id === "field1" ? "label" : r.id }, opName(x.op), x.value);
      if (r.kind === "quota") {
        /*
         * "quota X is full": Rescript reads a quota source as its current
         * count, so "full" is "count ≥ its limit" and "not full" is "count <
         * its limit" — the same test the quota check itself makes. The quota
         * must be one this import created (or the survey already has).
         */
        const qq = quotaIdOf.get(r.id);
        const lim = quotaLimitOf.get(r.id);
        if (!qq || lim === undefined) { issues.push({ location, type: "reference", severity: "high", message: `A condition reads quota ${r.id}, which is not in the imported survey.`, autoAttempted: true, refs: [r.id] }); unresolved.push({ location, ref: r.id, kind: "quota", message: `A condition reads quota ${r.id}, which is not in the imported survey.` }); return null; }
        const full = !(x.op === "ne" || x.op === "notSelected");
        const grouped = c.quotas.find((z) => z.sourceId === r.id)?.group;
        const cellId = grouped ? quotaCellOf.get(r.id) : undefined;
        inventory.push({ feature: "quota_logic", sourceId: location, status: "imported", ...(cellId ? { note: "reads its own cell of the quota group" } : {}) });
        return rule({ kind: "quota", ref: qq, ...(cellId ? { rowCode: cellId } : {}) }, full ? "gte" : "lt", lim);
      }
      if (r.kind !== "question") { issues.push({ location, type: "custom_logic", severity: "high", message: `A condition on ${r.kind} ${r.id} has no Rescript equivalent.`, autoAttempted: true, refs: [r.id] }); return null; }
      const qid = idOf.get(r.id);
      if (!qid) { issues.push({ location, type: "reference", severity: "high", message: `A condition refers to ${r.id}, which is not in the imported survey.`, suggestion: "Check whether the question was in the trash or another block.", autoAttempted: true, refs: [r.id] }); unresolved.push({ location, ref: r.id, kind: "question", message: `A condition refers to ${r.id}, which is not in the imported survey.` }); return null; }
      const src: Record<string, unknown> = { kind: "question", ref: qid };
      if (r.rowsWith !== undefined) {
        const cc = optionCode(r.id, r.rowsWith);
        if (cc === undefined) { issues.push({ location, type: "reference", severity: "high", message: `A condition counts the rows of ${r.id} answered ${r.rowsWith}, which is not one of its answers.`, autoAttempted: true, refs: [r.id] }); return null; }
        return rule({ ...src, count: { of: "matching", scope: "rows", responseIn: [String(cc)] } }, opName(x.op), x.value);
      }
      if (r.row) {
        const rc = rowCode(r.id, r.row);
        const sq = qBySource.get(r.id);
        /* the "row" of a ranking or an allocation is one of its ITEMS (2026-12-08): "item 3 is ranked in the top 2", "item 3 was given more than 0" */
        const item = rc === undefined ? optionCode(r.id, r.row) : undefined;
        if (rc) {
          src.rowCode = rc;
          /* a numeric grid's cell: the column is the source answer, kept as the column the grid has here */
          if (r.col !== undefined) { const col = (built.find((b) => b.id === qid)?.columns as { id: string }[] | undefined)?.find((c) => c.id === safeIdent(`c${r.col}`) || c.id === safeIdent(`c_${optionCode(r.id, r.col!) ?? r.col}`)); if (col) src.columnId = col.id; else { issues.push({ location, type: "reference", severity: "high", message: `A condition reads column ${r.col} of row ${r.row} of ${r.id}, which the imported grid does not have.`, autoAttempted: true, refs: [r.id] }); return null; } }
          /* a cell of a mixed grid answered with one of ITS COLUMN's answers (a side-by-side): that column's own code */
          if (r.col !== undefined && r.choice !== undefined && src.columnId) {
            const cc = sq?.columns?.find((c) => c.sourceId === r.col)?.options.find((o) => o.sourceId === r.choice)?.code;
            if (cc === undefined) { issues.push({ location, type: "reference", severity: "high", message: `A condition names answer ${r.choice} of column ${r.col} of ${r.id}, which that column does not have.`, autoAttempted: true, refs: [r.id] }); return null; }
            return rule(src, x.op === "notSelected" ? "ne" : "eq", cc);
          }
        } else if (item !== undefined && sq?.kind === "ranking") {
          const n = Number(x.value);
          if (!Number.isFinite(n)) { issues.push({ location, type: "custom_logic", severity: "high", message: `A condition compares the rank of an item of ${r.id} with “${String(x.value)}”, which is not a number.`, autoAttempted: true, refs: [r.id] }); return null; }
          const not = (c: Condition): Condition => ({ type: "group", op: "not", children: [c] } as unknown as Condition);
          switch (x.op) {
            case "eq": return rule(src, "rankEquals", item, n);
            case "ne": return not(rule(src, "rankEquals", item, n));
            case "lte": return rule(src, "rankedTopN", item, n);
            case "lt": return n <= 1 ? constantCondition(false) : rule(src, "rankedTopN", item, n - 1);
            case "gt": return rule(src, "rankGreaterThan", item, n);
            case "gte": return rule(src, "rankGreaterThan", item, n - 1);
            default: issues.push({ location, type: "custom_logic", severity: "high", message: `A condition on the rank of an item of ${r.id} uses “${x.op}”, which a rank cannot be tested with.`, autoAttempted: true, refs: [r.id] }); return null;
          }
        } else if (item !== undefined) src.rowCode = String(item);
        else { issues.push({ location, type: "reference", severity: "medium", message: `A condition names row ${r.row} of ${r.id}, which has no such row.`, autoAttempted: true, refs: [r.id] }); unresolved.push({ location, ref: `${r.id}/${r.row}`, kind: "row", message: `A condition names row ${r.row} of ${r.id}, which has no such row.` }); return null; }
      }
      let op = x.op;
      if (op === "displayed" || op === "notDisplayed") {
        /*
         * WAS IT DISPLAYED (2026-12-08). The survey has this operator: a choice or a grid row that was on the
         * respondent's screen, whatever they answered. It used to be converted to "selected", which is a different
         * question — the commonest use is "shown but not chosen". A QUESTION is asked with the same operator: it
         * was displayed when its own display logic let it through AND the respondent was on its page.
         */
        const sq = qBySource.get(r.id);
        if (r.choice || src.rowCode) {
          /* on a grid, "row R, answer A was displayed" is about the row: the scale is the same for every row */
          const cc = src.rowCode ?? (r.choice ? optionCode(r.id, r.choice) ?? rowCode(r.id, r.choice) : undefined);
          if (cc === undefined) { issues.push({ location, type: "reference", severity: "high", message: `A condition asks whether choice ${r.choice} of ${r.id} was displayed, and it has no such choice.`, autoAttempted: true, refs: [r.id] }); return null; }
          delete src.rowCode;
          return rule(src, op, cc);
        }
        /* 2026-12-09: the operator now knows whether the respondent reached the question's page (engine flow.ts, the shown-questions record), so every question is asked with it — required or not, answerable or not */
        void sq;
        return rule(src, op);
      }
      if (op === "rankEquals") {
        const cc = r.choice ? optionCode(r.id, r.choice) : undefined;
        if (cc === undefined) { issues.push({ location, type: "reference", severity: "high", message: `A condition reads the rank of choice ${r.choice ?? "?"} of ${r.id}, which has no such choice.`, autoAttempted: true, refs: [r.id] }); return null; }
        return rule(src, "rankEquals", cc, x.value);
      }
      /* a FIELD of a form ("what was typed in field 3"): the list's row, read as that row's own answer */
      const listRow = r.choice && !src.rowCode ? (() => { const sq = qBySource.get(r.id); return sq && (sq.kind === "text" || sq.kind === "numeric") ? sq.rows.find((w) => w.sourceId === r.choice) : undefined; })() : undefined;
      if (listRow) {
        /* a typed field compared as a NUMBER ("more than 5"): the field's value, read as a number, in an expression */
        if (op === "gt" || op === "gte" || op === "lt" || op === "lte") { const vn = built.find((b) => b.id === qid)?.variableName; if (vn) return rule({ kind: "expr", ref: `number(${rowColumn(vn, String(listRow.code))})` }, op, x.value); }
        src.rowCode = String(listRow.code);
        return rule(src, op === "selected" ? "answered" : op === "notSelected" ? "unanswered" : opName(op), x.value);
      }
      if (r.choice) {
        const cc = optionCode(r.id, r.choice);
        if (cc === undefined) { issues.push({ location, type: "reference", severity: "high", message: `A condition refers to choice ${r.choice} of ${r.id}, which has no such choice.`, autoAttempted: true, refs: [r.id] }); unresolved.push({ location, ref: `${r.id}/${r.choice}`, kind: "choice", message: `A condition refers to choice ${r.choice} of ${r.id}, which has no such choice.` }); return null; }
        if (op === "selected" || op === "notSelected") return rule(src, op, cc);
        if (op === "eq" || op === "ne") return rule(src, op === "eq" ? "selected" : "notSelected", cc);
        return rule(src, opName(op), x.value ?? cc);
      }
      if (op === "countGte" || op === "countLte" || op === "countEq") {
        const vn = built.find((b) => b.id === qid)?.variableName ?? r.id;
        return rule({ kind: "expr", ref: `COUNT(${vn})` }, op === "countGte" ? "gte" : op === "countLte" ? "lte" : "eq", x.value);
      }
      if (op === "in" || op === "notIn") {
        const vals = (Array.isArray(x.value) ? x.value : [x.value]).map((v) => optionCode(r.id, String(v)) ?? v);
        return rule(src, op, vals);
      }
      /* a typed answer compared as a NUMBER (a zip between two bounds): open text has no “greater than”, so the answer is read as a number in an expression */
      if ((op === "gt" || op === "gte" || op === "lt" || op === "lte") && !src.rowCode) { const sq = qBySource.get(r.id); const vn = built.find((b) => b.id === qid)?.variableName; if (vn && sq && (sq.kind === "text" || sq.kind === "textarea") && !sq.rows.length) return rule({ kind: "expr", ref: `number(${vn})` }, op, x.value); }
      let value = x.value;
      // a value spoken as a choice id resolves to its code
      if (typeof value !== "undefined" && !Array.isArray(value) && !x.piped) { const cc = optionCode(r.id, String(value)); if (cc !== undefined && (op === "eq" || op === "ne")) return rule(src, op === "eq" ? "selected" : "notSelected", cc); }
      return rule(src, opName(op), value);
    };
    return walk(e);
  };
  const reportUnconverted = (e: CExpr | undefined, location: string, what: string) => {
    // …unless the reader already reported exactly the part it could not read: one problem, one line in the report
    const raws: string[] = [];
    const collect = (x: CExpr) => { if (x.t === "raw") raws.push(x.text); else if (x.t === "group") x.children.forEach(collect); };
    if (e) collect(e);
    const reported = raws.length > 0 && raws.every((t) => c.issues.some((i) => i.severity === "high" && i.message.includes(t)));
    if (e && exprHasRaw(e) && !reported) issues.push({ location, type: "custom_logic", severity: "high", message: `${what} was not converted, because part of it could not be read: ${describe(e)}.`, suggestion: "Rebuild it in the Logic builder. The source logic is kept in the question's notes.", autoAttempted: true });
  };

  /*
   * CUSTOM VALIDATION (2026-12-08). The source says what must HOLD; a condition rule says when the answer FAILS, so
   * the rule's check is the negation. It needs logic import: without it the questions have no conditions at all.
   */
  if (logic) for (const cq of c.questions) for (const v of cq.validation) {
    if (v.kind !== "condition" || !v.must) continue;
    const q = built.find((b) => b.id === idOf.get(cq.sourceId));
    if (!q) continue;
    const loc = `${cq.sourceId} · custom validation`;
    const check = cond({ t: "group", op: "not", children: [v.must] }, loc);
    if (!check) {
      reportUnconverted(v.must, loc, `${cq.variable}'s custom validation`);
      q.notes = `${q.notes ?? ""}\nSource custom validation (not converted, not enforced): ${describe(v.must)}`.trim();
      inventory.push({ feature: "validation", sourceId: `${cq.sourceId} CustomValidation`, status: "unsupported", note: "its condition could not be converted" });
      continue;
    }
    (q.validation as unknown[]).push({ kind: "condition", check, message: v.message || "Please check your answer." });
    inventory.push({ feature: "validation", sourceId: `${cq.sourceId} CustomValidation`, status: "imported", note: "a condition rule on the question" });
    issues.push({ location: loc, type: "converted", severity: "low", message: `${cq.variable}'s custom validation is now a condition rule on the question${v.message ? "" : "; the source's message is in its message library, not in the file, so a general one is shown"}.`, ...(v.message ? {} : { suggestion: "Write the message the respondent should see." }), autoAttempted: true, refs: [cq.sourceId] });
  }

  /* auto-punch rules read from the source's assignment code (CanonicalQuestion.punches): native rules on the hidden question */
  if (logic) {
    for (const cq of c.questions) {
      if (!cq.punches?.length) continue;
      const q = built.find((b) => b.id === idOf.get(cq.sourceId)) as unknown as { id: string; punches?: unknown[] } | undefined;
      if (!q) continue;
      const rules: unknown[] = [];
      let lost = 0;
      for (const [i, p] of cq.punches.entries()) {
        const code = optionCode(cq.sourceId, p.option);
        const when = p.when ? cond(p.when, `${cq.sourceId} · auto-punch ${i + 1}`) : null;
        if (code === undefined || (p.when && !when)) { lost++; continue; }
        rules.push({ id: `${q.id}_p${i + 1}`, source: { kind: "codes", codes: [String(code)] }, action: "select", mapping: [], ignoreUnmatched: true, recompute: "always", mode: "if", ...(when ? { when } : {}) });
      }
      if (rules.length) q.punches = rules;
      if (lost) issues.push({ location: cq.sourceId, type: "custom_logic", severity: "high", message: `${lost} of the ${cq.punches.length} rules that code ${cq.variable} could not be written (a question or answer they read is not in the imported survey).`, suggestion: "Add them in the question's Auto-punch tab.", autoAttempted: true, refs: [cq.sourceId] });
    }
  }

  if (logic) {
    for (const cq of c.questions) {
      const q = built.find((b) => b.id === idOf.get(cq.sourceId));
      if (!q) continue;
      const loc = `${cq.sourceId} · display logic`;
      const dl = cond(cq.displayLogic, loc);
      if (dl) q.displayLogic = dl;
      else if (cq.displayLogic) { reportUnconverted(cq.displayLogic, loc, `${cq.variable}'s display logic`); q.notes = `${q.notes ?? ""}\nSource display logic (not converted): ${describe(cq.displayLogic)}`.trim(); }
      inventory.push({ feature: "display_logic", sourceId: cq.sourceId, status: dl ? "imported" : "unsupported", note: dl ? undefined : cq.displayLogic ? describe(cq.displayLogic) : undefined });
      if (!cq.displayLogic) inventory.pop();
      cq.options.forEach((o, i) => {
        if (!o.displayLogic) return;
        const oc = cond(o.displayLogic, `${cq.sourceId} · option ${o.sourceId} display logic`);
        if (oc && q.options?.[i]) (q.options[i] as { visibleIf?: Condition }).visibleIf = oc;
        else if (!oc) reportUnconverted(o.displayLogic, `${cq.sourceId} · option ${o.sourceId} display logic`, `The display logic of option ${o.sourceId} of ${cq.variable}`);
        inventory.push({ feature: "option_logic", sourceId: `${cq.sourceId} · option ${o.sourceId}`, status: oc ? "imported" : "unsupported" });
      });
      cq.rows.forEach((r, i) => {
        if (!r.displayLogic) return;
        const rc = cond(r.displayLogic, `${cq.sourceId} · row ${r.sourceId} display logic`);
        if (rc && q.rows?.[i]) (q.rows[i] as { visibleIf?: Condition }).visibleIf = rc;
        else if (!rc) reportUnconverted(r.displayLogic, `${cq.sourceId} · row ${r.sourceId} display logic`, `The display logic of row ${r.sourceId} of ${cq.variable}`);
        inventory.push({ feature: "option_logic", sourceId: `${cq.sourceId} · row ${r.sourceId}`, status: rc ? "imported" : "unsupported" });
      });
    }
  }
  /* carry-forward, a first-class Rescript feature: the choices of this question come from another's answer */
  for (const cq of c.questions) {
    if (!cq.carryForward) continue;
    const q = built.find((b) => b.id === idOf.get(cq.sourceId));
    if (!q) continue;
    const src = idOf.get(cq.carryForward.questionId);
    if (!src) { unresolved.push({ location: `${cq.sourceId} · carry-forward`, ref: cq.carryForward.questionId, kind: "question", message: `${cq.variable} carries choices forward from ${cq.carryForward.questionId}, which is not in the imported survey.` }); if (!c.inventory?.some((i) => i.feature === "carry_forward" && i.sourceId === cq.sourceId)) inventory.push({ feature: "carry_forward", sourceId: cq.sourceId, status: "unsupported", note: "source question missing" }); continue; }
    const filter = cq.carryForward.filter === "notSelected" ? "not_selected" : cq.carryForward.filter === "displayed" ? "displayed" : cq.carryForward.filter === "all" ? "all" : "selected";
    /* "the rows answered with this scale point": the grid's answered rows, kept where that column was chosen */
    const col = cq.carryForward.answer !== undefined ? optionCode(cq.carryForward.questionId, cq.carryForward.answer) : undefined;
    if (cq.carryForward.answer !== undefined && col === undefined) issues.push({ location: `${cq.sourceId} · carry-forward`, type: "reference", severity: "high", message: `${cq.variable} carries the rows of ${cq.carryForward.questionId} answered with answer ${cq.carryForward.answer}, which that question does not have; every answered row is carried.`, autoAttempted: true, refs: [cq.sourceId] });
    const notCol = cq.carryForward.notAnswer !== undefined ? optionCode(cq.carryForward.questionId, cq.carryForward.notAnswer) : undefined;
    if (cq.carryForward.notAnswer !== undefined && notCol === undefined) issues.push({ location: `${cq.sourceId} · carry-forward`, type: "reference", severity: "high", message: `${cq.variable} carries the rows of ${cq.carryForward.questionId} not answered with answer ${cq.carryForward.notAnswer}, which that question does not have; every row shown is carried.`, autoAttempted: true, refs: [cq.sourceId] });
    (q as { carryForward?: unknown }).carryForward = { sourceQuestionId: src, filter: cq.carryForward.answer !== undefined ? "answered_rows" : cq.carryForward.notAnswer !== undefined ? "displayed" : filter, ...(col !== undefined ? { columns: [col] } : {}), ...(notCol !== undefined ? { notColumns: [notCol] } : {}), into: cq.carryForward.into, keepOwn: (cq.carryForward.into === "rows" ? (q.rows?.length ?? 0) : (q.options?.length ?? 0)) > 0 };
    mapping.push({ kind: "question", source: `${cq.sourceId} carry-forward`, rescript: `${q.id} ← ${src}` });
    inventory.push({ feature: "carry_forward", sourceId: cq.sourceId, status: "imported" });
  }

  /* ------------------------------------------------------------ flow */
  const flowMap = new Map<string, string>(); // source flow id → rescript node id
  const blockOfQuestion = new Map<string, string>(); // rescript question id → rescript block/page id
  const skipEndOfBlock: { q: Question; idx: number; blockNode: string }[] = [];
  const buildFlow = (fs: CFlow[]): FlowNode[] => {
    const out: FlowNode[] = [];
    for (const f of fs) {
      switch (f.t) {
        case "block": {
          const pages = f.pages.map((p) => p.map((sid) => idOf.get(sid)).filter((x): x is string => !!x && !reuse.has(c.questions.find((q) => idOf.get(q.sourceId) === x)?.sourceId ?? "")));
          const nonEmpty = pages.filter((p) => p.length);
          if (!nonEmpty.length) break;
          const bid = nodeId(f.sourceId);
          flowMap.set(f.sourceId, bid);
          mapping.push({ kind: "block", source: f.sourceId + (f.title ? ` (${f.title})` : ""), rescript: bid });
          let node: FlowNode;
          if (nonEmpty.length === 1) node = { type: "page", id: bid, ...(f.title ? { title: f.title } : {}), questionIds: nonEmpty[0] } as FlowNode;
          else {
            const children = nonEmpty.map((p, i) => ({ type: "page", id: nodeId(`${bid}_p${i + 1}`), questionIds: p }) as FlowNode);
            node = { type: "block", id: bid, ...(f.title ? { title: f.title } : {}), children } as FlowNode;
          }
          for (const p of nonEmpty) for (const qid of p) blockOfQuestion.set(qid, bid);
          if (structure && f.randomizeQuestions) {
            const pagesOf = node.type === "page" ? [node] : (node as { children: FlowNode[] }).children;
            if (pagesOf.every((p) => (p as { questionIds: string[] }).questionIds.length === 1) && pagesOf.length > 1) {
              const rnd = { type: "randomizer", id: nodeId(`${bid}_random`), children: pagesOf } as FlowNode;
              node = node.type === "page" ? rnd : ({ ...(node as object), children: [rnd] } as FlowNode);
              inventory.push({ feature: "randomizer", sourceId: `${f.sourceId} questions`, status: "imported" });
            } else {
              inventory.push({ feature: "randomizer", sourceId: `${f.sourceId} questions`, status: "unsupported", note: "question order inside a page cannot be randomized" });
              issues.push({ location: `Block ${f.title ?? f.sourceId}`, type: "converted", severity: "medium", message: `Block “${f.title ?? f.sourceId}” randomizes the order of its questions. Rescript randomizes pages, not questions on one page, so the order was left fixed.`, suggestion: "Put each question on its own page and wrap the pages in a randomizer, if the order must vary.", autoAttempted: true });
            }
          }
          if (structure && f.loop) {
            const lp = f.loop;
            const lid = nodeId(`${bid}_loop`);
            const loopVar = IDENT.test(lp.loopVar) ? lp.loopVar : "item";
            let source: Record<string, unknown> | null = null;
            let references: Record<string, unknown> | undefined;
            if (lp.kind === "question" && lp.questionId) {
              const qid = idOf.get(lp.questionId);
              if (qid) source = { kind: "question", questionId: qid, ...(lp.filter && lp.filter !== "all" ? { filter: lp.filter } : { filter: "all" }) };
              else issues.push({ location: `Loop on ${f.title ?? f.sourceId}`, type: "reference", severity: "high", message: `The loop repeats over ${lp.questionId}, which is not in the imported survey.`, autoAttempted: true });
            } else if (lp.kind === "static") {
              source = { kind: "static", items: (lp.items ?? []).map((it) => ({ code: String(it.code), label: it.label })) };
              const names = (lp.fieldNames ?? []).map((n) => (IDENT.test(n) ? n : safeIdent(n))).filter((n) => n !== "label");
              if (names.length) {
                references = { columns: names.map((name) => ({ name })), values: Object.fromEntries((lp.items ?? []).map((it) => [String(it.code), Object.fromEntries(names.map((n) => [n, it.fields?.[n] ?? it.fields?.[n.replace(/^field/, "")] ?? ""]))])) };
              }
            }
            if (source) {
              node = { type: "loop", id: lid, title: f.title ? `Loop: ${f.title}` : "Loop", loopVar, source, ...(references ? { references } : {}), ...(lp.randomize ? { order: { kind: "random" } } : {}), children: [node] } as unknown as FlowNode;
              mapping.push({ kind: "loop", source: `${f.sourceId} loop`, rescript: lid });
              inventory.push({ feature: "loop", sourceId: f.sourceId, status: "imported" });
            } else { inventory.push({ feature: "loop", sourceId: f.sourceId, status: "unsupported", note: lp.kind === "question" ? `loops over ${lp.questionId}, which is missing` : "unreadable" }); if (lp.kind === "question" && lp.questionId) unresolved.push({ location: `Loop on ${f.title ?? f.sourceId}`, ref: lp.questionId, kind: "loop", message: `The loop repeats over ${lp.questionId}, which is not in the imported survey.` }); }
          }
          out.push(node);
          break;
        }
        case "embedded": {
          if (!structure) break;
          const fields = f.fields.map((x) => embField(x)).filter((x): x is NonNullable<typeof x> => !!x);
          if (!fields.length) break;
          const id = nodeId(f.sourceId);
          flowMap.set(f.sourceId, id);
          mapping.push({ kind: "embedded", source: f.sourceId, rescript: id });
          out.push({ type: "embedded_data", id, fields } as FlowNode);
          break;
        }
        case "branch": {
          const children = buildFlow(f.children);
          if (!structure) { out.push(...children); break; }
          const id = nodeId(f.sourceId);
          flowMap.set(f.sourceId, id);
          mapping.push({ kind: "branch", source: f.sourceId, rescript: id });
          let when = logic ? cond(f.when, `Flow · branch ${f.sourceId}`) : null;
          if (!when) {
            if (logic && f.when) reportUnconverted(f.when, `Flow · branch ${f.sourceId}`, `The condition of branch “${f.description ?? f.sourceId}”`);
            when = { type: "group", op: "and", children: [] } as Condition;
            if (logic && exprHasRaw(f.when)) issues.push({ location: `Flow · branch ${f.sourceId}`, type: "custom_logic", severity: "high", message: `Branch “${f.description ?? f.sourceId}” now applies to everyone, because its condition could not be converted.`, suggestion: "Set its condition in Architect before fielding.", autoAttempted: true });
            if (logic) inventory.push({ feature: "branch", sourceId: f.sourceId, status: "unsupported", note: "condition not converted — applies to everyone" });
          } else inventory.push({ feature: "branch", sourceId: f.sourceId, status: "imported" });
          out.push({ type: "branch", id, ...(f.description ? { title: f.description.slice(0, 120) } : {}), branches: [{ id: nodeId(`${id}_arm`), label: f.description?.slice(0, 80), when, children }], otherwise: [] } as unknown as FlowNode);
          break;
        }
        case "randomizer": {
          const children = buildFlow(f.children);
          if (!structure) { out.push(...children); break; }
          const id = nodeId(f.sourceId);
          mapping.push({ kind: "randomizer", source: f.sourceId, rescript: id });
          inventory.push({ feature: "randomizer", sourceId: f.sourceId, status: "imported" });
          out.push({ type: "randomizer", id, ...(f.show ? { show: f.show } : {}), ...(f.even ? { evenPresentation: true } : {}), children } as FlowNode);
          break;
        }
        case "group": {
          const children = buildFlow(f.children);
          if (!structure) { out.push(...children); break; }
          const id = nodeId(f.sourceId);
          mapping.push({ kind: "group", source: f.sourceId, rescript: id });
          out.push({ type: "section", id, ...(f.title ? { title: f.title } : {}), children } as FlowNode);
          break;
        }
        case "end": {
          if (!structure) break;
          const id = nodeId(f.sourceId);
          mapping.push({ kind: "end", source: f.sourceId, rescript: id });
          out.push({ type: "end", id, status: f.status, ...(f.message ? { message: f.message } : {}), ...(f.redirectUrl ? { redirectUrl: f.redirectUrl } : {}) } as FlowNode);
          break;
        }
        case "quota_check": break; // placed after quotas are built
        case "unsupported": break;
      }
    }
    return out;
  };
  const embField = (x: CanonicalEmbeddedField) => {
    const name = IDENT.test(x.name) ? x.name : safeIdent(x.name);
    /*
     * A field that is already there and is named again WITH A VALUE is being SET at that point of the flow
     * ("cell = 1" inside a branch) — the commonest thing a Qualtrics flow does. It was "merged into the existing
     * field", which dropped the assignment and left the branch empty. Only a second DECLARATION (no value) merges.
     */
    const again = takenFields.has(name.toUpperCase());
    const assigns = x.source !== "url" && x.source !== "panel" && x.value !== undefined && x.value !== "";
    if (again && !assigns) { issues.push({ location: `Embedded ${x.name}`, type: "renamed", severity: "low", message: `Embedded variable ${x.name} already exists in this survey; the imported one was merged into it.`, autoAttempted: true }); inventory.push({ feature: "embedded", sourceId: x.name, status: "imported", note: "merged into the existing field" }); return null; }
    takenFields.add(name.toUpperCase());
    if (!again) inventory.push({ feature: "embedded", sourceId: x.name, status: x.source === "expression" && x.value && /\{\{@/.test(x.value) && !/^\{\{@(\w+)\}\}$/.test(x.value.trim()) ? "partial" : "imported", note: x.source === "expression" && x.value && /\{\{@/.test(x.value) && !/^\{\{@(\w+)\}\}$/.test(x.value.trim()) ? "set from piping imported as a fixed value" : undefined });
    if (again) { /* already in the map */ }
    else if (name !== x.name) mapping.push({ kind: "embedded", source: x.name, rescript: name, reason: "not a valid variable name" });
    else mapping.push({ kind: "embedded", source: x.name, rescript: name });
    let value = x.value;
    let source = x.source;
    if (source === "expression" && value && x.expressionOverAnswers) {
      /* an expression the adapter built over answers: each token is the answer itself (the variable, or a matrix row's column) */
      const missing: string[] = [];
      value = value.replace(/\{\{@(\w+)(?:\[([^\]]+)\])?(?:\.(?:value|typed))?\}\}/g, (whole, sid: string, row?: string) => {
        const n = answerName(sid, row);
        if (n === null) { missing.push(row === undefined ? sid : `${sid}[${row.replace("#", "")}]`); return whole; }
        return n;
      });
      if (missing.length) {
        issues.push({ location: `Embedded ${x.name}`, type: "converted", severity: "medium", message: `Embedded variable ${x.name} is computed from answers to ${[...new Set(missing)].slice(0, 4).join(", ")}, which were not imported; it was imported as a fixed value.`, suggestion: "Rewrite its value as an expression in Architect.", autoAttempted: true });
        source = "static";
      } else {
        const it = inventory.find((i) => i.feature === "embedded" && i.sourceId === x.name);
        if (it) { it.status = "imported"; it.note = /\bif\(/.test(value) ? "computed from the graded answers (a Qualtrics scoring category's Score)" : "computed where the flow sets it (Qualtrics math)"; }
      }
    } else if (source === "expression" && value) {
      const one = /^\{\{@(\w+)\}\}$/.exec(value.trim());
      if (one && idOf.has(one[1])) value = built.find((b) => b.id === idOf.get(one[1]))?.variableName ?? value;
    } else if (source === "static" && value && /\{\{(?:@|quota\.@|expr:)/.test(value)) {
      /* text with pipes in it: the survey fills them in where the flow sets the field */
      value = pipe(value, `Embedded ${x.name}`) ?? value;
      const it = inventory.find((i) => i.feature === "embedded" && i.sourceId === x.name);
      if (it) { it.status = "imported"; it.note = "text with piped values, filled in where the flow sets it"; }
    }
    if (value && /\$e?\{(?!\{)[^}]*\}/.test(value) && /\$e\{|\$\{\w+:\/\//.test(value)) {
      /* a Qualtrics-only pipe (a random number, a date) is not an expression Rescript can evaluate: kept as the text it was, and said so */
      source = "static";
      const it = inventory.find((i) => i.feature === "embedded" && i.sourceId === x.name);
      if (it) { it.status = "partial"; it.note = `set from “${value}”, which Rescript cannot evaluate — imported as fixed text`; }
    }
    const dataType = x.dataType && x.dataType !== "string" ? x.dataType : undefined;
    return { name, source, ...(value !== undefined ? { value } : {}), ...(dataType ? { dataType } : {}) };
  };

  let flow = buildFlow(c.flow);
  if (structure && c.embedded.length) {
    const fields = c.embedded.map(embField).filter((x): x is NonNullable<typeof x> => !!x);
    if (fields.length) { const id = nodeId("embedded_sample"); flow.unshift({ type: "embedded_data", id, title: "Sample / URL variables", fields } as FlowNode); }
  }
  // questions the flow does not place (a flat document, a quick scope) — one page each, in order
  const placed = new Set<string>([...blockOfQuestion.keys()]);
  const loose = built.filter((q) => !placed.has(q.id));
  if (loose.length) {
    if (!structure || !c.flow.length) for (const q of loose) { const id = nodeId(`p_${q.id}`); flow.push({ type: "page", id, questionIds: [q.id] } as FlowNode); blockOfQuestion.set(q.id, id); }
    else issues.push({ location: "flow", type: "structure", severity: "low", message: `${loose.length} question${loose.length === 1 ? " is" : "s are"} not placed on any page by the source flow: ${loose.slice(0, 8).map((q) => q.code).join(", ")}${loose.length > 8 ? "…" : ""}.`, suggestion: "Place them in Architect, or delete them.", autoAttempted: false });
  }

  /*
   * A source PAGE TIMER (a Qualtrics Timing question with "enable submit after"
   * or "auto-advance after") becomes S4b's native timer on the page that holds
   * it: minSeconds = submit after, limitSeconds + advance = auto-advance. The
   * clock is hidden (Qualtrics shows none unless the survey adds one). The
   * hidden variable stays for the data map.
   */
  for (const cq of c.questions) {
    const pt = cq.settings?.pageTimer as { minSeconds?: number; limitSeconds?: number } | undefined;
    const rid = idOf.get(cq.sourceId);
    if (!pt || !rid) continue;
    const page = findPage(flow, rid);
    if (!page) { inventory.push({ feature: "timer", sourceId: cq.sourceId, status: "unsupported", note: "the timing question is not on a page" }); continue; }
    if ((page as { timer?: unknown }).timer) { issues.push({ location: cq.sourceId, type: "converted", severity: "low", message: `${cq.variable} is a second page timer on one page; the first one was kept.`, autoAttempted: true, refs: [cq.sourceId] }); inventory.push({ feature: "timer", sourceId: cq.sourceId, status: "partial", note: "second timer on one page" }); continue; }
    (page as { timer?: unknown }).timer = { show: "hidden", onTimeout: "advance", ...(pt.limitSeconds ? { limitSeconds: pt.limitSeconds } : {}), ...(pt.minSeconds ? { minSeconds: pt.minSeconds } : {}) };
    inventory.push({ feature: "timer", sourceId: cq.sourceId, status: "imported", note: `page timer${pt.minSeconds ? ` · Next after ${pt.minSeconds} s` : ""}${pt.limitSeconds ? ` · advances after ${pt.limitSeconds} s` : ""}` });
  }

  /* I3: a JavaScript that only holds Next back for N seconds = a native minimum time on that page */
  for (const nt of nativeTimers) {
    const page = findPage(flow, nt.questionId) as { timer?: Record<string, unknown> } | null;
    if (!page) continue;
    if (page.timer?.minSeconds) { issues.push({ location: nt.location, type: "converted", severity: "low", message: `The JavaScript on ${nt.location} holds Next for ${nt.minSeconds} s, but the page already has a ${String(page.timer.minSeconds)} s minimum; that one was kept.`, autoAttempted: true, refs: [nt.location] }); continue; }
    page.timer = { show: "hidden", onTimeout: "advance", ...(page.timer ?? {}), minSeconds: nt.minSeconds };
    issues.push({ location: nt.location, type: "converted", severity: "low", message: `The JavaScript on ${nt.location} hid Next for ${nt.minSeconds} s; that is now the page's native minimum time (the code is kept, switched off).`, autoAttempted: true, refs: [nt.location] });
  }

  /* ------------------------------------------------------------ quotas */
  const quotas: Quota[] = [];
  /* I5: completes the source had already reached in a cell travel with it, said once per quota */
  const sourceLabel = `${c.source.platform === "qualtrics" ? "Qualtrics" : c.source.platform} export${c.source.fileName ? ` (${c.source.fileName})` : ""}`.slice(0, 200);
  const carriedOf = (cq: CanonicalQuota) => (cq.achieved && cq.achieved > 0 ? { carried: { count: Math.floor(cq.achieved), source: sourceLabel } } : {});
  if (logic) {
    for (const cq of c.quotas) {
      const when = cond(cq.when, `Quota ${cq.name}`);
      if (!when) { reportUnconverted(cq.when, `Quota ${cq.name}`, `Quota “${cq.name}”`); inventory.push({ feature: "quota", sourceId: cq.sourceId, status: "unsupported", note: "its condition could not be converted" }); continue; }
      inventory.push({ feature: "quota", sourceId: cq.sourceId, status: cq.onFull === "redirect" && !cq.redirectUrl ? "partial" : "imported", note: cq.onFull === "redirect" && !cq.redirectUrl ? "redirect without a URL" : undefined });
      /* a member of a source quota GROUP is a cell of the group's one quota */
      if (cq.group) {
        const gq = quotas.find((q) => (q as { __group?: string }).__group === cq.group!.id);
        if (gq) {
          const cid = quotaCellOf.get(cq.sourceId) ?? unique(`${gq.id}_${safeIdent(cq.sourceId)}`, new Set(gq.cells.map((x) => x.id)));
          gq.cells.push({ id: cid, label: cq.name, when, limit: cq.limit, limitType: "count", ...carriedOf(cq) } as never);
          mapping.push({ kind: "quota", source: cq.sourceId, rescript: gq.id });
          continue;
        }
      }
      const id = quotaIdOf.get(cq.sourceId) ?? unique(safeIdent(cq.group ? cq.group.id : cq.sourceId), new Set([...(existing?.quotas.map((q) => q.id) ?? []), ...quotas.map((q) => q.id)]));
      mapping.push({ kind: "quota", source: cq.sourceId, rescript: id });
      quotas.push({ id, name: cq.group ? cq.group.name : cq.name, mode: "hard", cells: [{ id: (cq.group && quotaCellOf.get(cq.sourceId)) || `${id}_cell`, label: cq.name, when, limit: cq.limit, limitType: "count", ...carriedOf(cq) }], onFull: { kind: cq.onFull === "continue" ? "flag" : cq.onFull }, countStatus: ["complete"], ...(cq.group ? { __group: cq.group.id } : {}) } as unknown as Quota);
    }
    for (const q of quotas) delete (q as { __group?: string }).__group;
    if (quotas.length) {
      // a quota is checked once the answers it reads are known: after the last block that asks them
      const reads = (q: Quota) => { const s = new Set<string>(); const w = (x: Condition) => { const g = x as { type: string; children?: Condition[]; source?: { kind: string; ref: string } }; if (g.children) g.children.forEach(w); else if (g.source?.kind === "question") s.add(g.source.ref); }; for (const cell of q.cells) w(cell.when); return s; };
      const topIndex = (qid: string) => flow.findIndex((n) => JSON.stringify(n).includes(`"${qid}"`));
      const endAt = flow.findIndex((n) => n.type === "end");
      const groups = new Map<number, string[]>();
      for (const q of quotas) { const idx = Math.max(-1, ...[...reads(q)].map(topIndex)); const at = idx >= 0 ? idx + 1 : endAt >= 0 ? endAt : flow.length; (groups.get(at) ?? groups.set(at, []).get(at)!).push(q.id); }
      for (const at of [...groups.keys()].sort((a, b) => b - a)) flow.splice(at, 0, { type: "quota_check", id: nodeId(`quota_check_${at}`), quotaIds: groups.get(at)!, onFull: { kind: "terminate" } } as FlowNode);
    }
  }

  /* ------------------------------------------------------------ skip logic (targets need the flow) */
  if (logic) {
    const blocksInOrder = () => listBlocks(flow as unknown[]);
    for (const cq of c.questions) {
      const q = built.find((b) => b.id === idOf.get(cq.sourceId));
      if (!q) continue;
      for (const sk of cq.skips) {
        const loc = `${cq.sourceId} · skip logic`;
        const when = cond(sk.when, loc);
        if (!when) { reportUnconverted(sk.when, loc, `A skip rule on ${cq.variable}`); q.notes = `${q.notes ?? ""}\nSource skip (not converted): ${sk.label ?? describe(sk.when)}`.trim(); inventory.push({ feature: "skip_logic", sourceId: cq.sourceId, status: "unsupported", note: describe(sk.when) }); continue; }
        const target = skipTarget(sk.to, q, blocksInOrder, idOf, flowMap, blockOfQuestion);
        if (!target) { issues.push({ location: loc, type: "reference", severity: "high", message: `A skip on ${cq.variable} goes to ${JSON.stringify(sk.to)}, which is not in the imported survey.`, autoAttempted: true, refs: [cq.sourceId] }); unresolved.push({ location: loc, ref: "id" in sk.to ? sk.to.id : sk.to.kind, kind: sk.to.kind === "block" ? "block" : "question", message: `A skip on ${cq.variable} goes to a destination that is not in the imported survey.` }); inventory.push({ feature: "skip_logic", sourceId: cq.sourceId, status: "unsupported", note: "destination missing" }); continue; }
        (q.skipLogic as unknown[]).push({ id: uid("sk"), ...(sk.label ? { label: sk.label.slice(0, 120) } : {}), when, target });
        inventory.push({ feature: "skip_logic", sourceId: cq.sourceId, status: "imported" });
      }
    }
  }

  /* expressions name questions by VARIABLE: a {{@SRC}} in a calculated expression or a cross-question check becomes that question's variable name */
  const varOf = new Map<string, string>();
  for (const [src, id] of idOf) { const q = built.find((b) => b.id === id) ?? existing?.questions.find((e) => e.id === id); if (q) varOf.set(src, q.variableName); }
  const exprRefs = (s: string, where: string): string => s.replace(/\{\{@(\w+)\}\}/g, (_m, src: string) => {
    const v = varOf.get(src);
    if (v) return v;
    issues.push({ location: where, type: "reference", severity: "medium", message: `An expression refers to ${src}, which is not in the imported survey.`, autoAttempted: true, refs: [src] });
    unresolved.push({ location: where, ref: src, kind: "piping", message: `An expression refers to ${src}, which is not in the imported survey.` });
    return "0";
  });
  for (const q of built) {
    const st = q.settings as Record<string, unknown> | undefined;
    if (st && typeof st.expression === "string" && st.expression.includes("{{@")) st.expression = exprRefs(st.expression, `${q.code} expression`);
    if (st && typeof st.defaultValue === "string" && st.defaultValue.includes("{{@")) st.defaultValue = pipe(st.defaultValue, `${q.code} default value`);
    for (const v of (q.validation ?? []) as { kind: string; value?: unknown }[]) if (v.kind === "custom_expression" && typeof v.value === "string" && v.value.includes("{{@")) v.value = exprRefs(v.value, `${q.code} validation`);
  }
  for (const q of built) {
    q.text = pipe(q.text, q.code) ?? "";
    for (const o of q.options ?? []) o.label = pipe(o.label, `${q.code} options`) ?? "";
    for (const r of q.rows ?? []) r.label = pipe(r.label, `${q.code} rows`) ?? "";
    /* 2026-11-02: piping in the instruction, the description and a validation message too — the same tokens, the same resolution */
    if (q.instruction) q.instruction = pipe(q.instruction, `${q.code} instruction`);
    if (q.description) q.description = pipe(q.description, `${q.code} description`);
    for (const v of q.validation ?? []) if (typeof (v as { message?: unknown }).message === "string") (v as { message?: string }).message = pipe((v as { message?: string }).message, `${q.code} validation message`);
  }
  /* …and an end's redirect address (a panel id passed back): piped at the end, percent-encoded (engine redirect.ts) */
  const pipeEnds = (ns: FlowNode[]) => { for (const n of ns as (FlowNode & { redirectUrl?: string; children?: FlowNode[]; branches?: { children: FlowNode[] }[]; otherwise?: FlowNode[] })[]) { if (n.type === "end" && n.redirectUrl) n.redirectUrl = pipe(n.redirectUrl, "End redirect"); if (n.children) pipeEnds(n.children); for (const b of n.branches ?? []) pipeEnds(b.children); if (n.otherwise) pipeEnds(n.otherwise); } };
  pipeEnds(flow);

  /* ------------------------------------------------------------ an end, always */
  if (!flow.some((n) => n.type === "end") || flow[flow.length - 1]?.type !== "end") {
    /* a survey that ends by redirect: the respondent who reaches the end of the flow is sent there (an end the flow already has keeps its own) */
    const to = c.options?.endRedirect ? pipe(c.options.endRedirect, "End of survey redirect") : undefined;
    if (!existing) flow.push({ type: "end", id: nodeId("end_complete"), status: "complete", ...(to ? { redirectUrl: to } : {}) } as FlowNode);
  }

  /* ------------------------------------------------------------ assemble */
  // survey-level custom code (a Decipher top-level exec, a Qualtrics header script): kept the same way
  for (const cu of c.custom) scripts.push(scriptFor(cu, null));
  scripts.push(...migratedScripts);
  function adjustJs(i: InventoryItem): InventoryItem { const j = i.feature === "custom_js" ? jsStatus.get(i.sourceId) : undefined; return j ? { ...i, ...j } : i; }
  const qidOf = (refs: string[] | undefined, location: string): string | undefined => {
    for (const r of [...(refs ?? []), location.split(/\s|·/)[0]]) { const id = idOf.get(r); if (id) return id; }
    return undefined;
  };
  const review = sortIssues([...c.issues, ...issues]).filter((i) => i.severity === "high" || (i.severity === "medium" && i.type !== "converted")).slice(0, 300)
    .map((i) => ({ location: i.location, type: i.type, severity: i.severity, message: i.message, ...(i.suggestion ? { suggestion: i.suggestion } : {}), ...(i.refs?.length ? { refs: i.refs } : {}), ...(qidOf(i.refs, i.location) ? { questionId: qidOf(i.refs, i.location) } : {}) }));
  const record = { id: uid("import"), platform: c.source.platform, format: c.source.format, fileName: c.source.fileName, fingerprint: c.source.fingerprint, importedAt: now, scope, mode: existing ? "merge" : "new", map: mapping.filter((e) => (e.kind !== "option" && e.kind !== "row") || e.reason), review };
  /*
   * TRANSLATIONS, keyed the way the Studio's localization keys them (q:<id>:text,
   * q:<id>:opt:<code>, q:<id>:row:<code>) and recorded through the engine's own
   * writer, so each entry carries the source hash and is "outdated" the moment
   * the source text is edited — exactly as a translation typed here would be.
   */
  const translated: { lang: string; key: string; text: string; source: string }[] = [];
  for (const cq of c.questions) {
    if (!cq.translations) continue;
    const q = built.find((b) => b.id === idOf.get(cq.sourceId));
    if (!q) continue;
    for (const [lang, table] of Object.entries(cq.translations)) {
      for (const [key, text] of Object.entries(table)) {
        if (key === "text") translated.push({ lang, key: `q:${q.id}:text`, text: pipe(text, `${q.code} (${lang})`) ?? text, source: q.text });
        else if (key.startsWith("choice:") || key.startsWith("answer:")) {
          const sid = key.slice(key.indexOf(":") + 1);
          const isRowKind = /^matrix|^bucket$/.test(cq.kind) || ((cq.kind === "text" || cq.kind === "numeric") && cq.rows.length > 0);
          const asRow = key.startsWith("choice:") && isRowKind;
          const row = asRow ? cq.rows.find((r) => r.sourceId === sid) : undefined;
          const opt = !asRow ? cq.options.find((o) => o.sourceId === sid) : undefined;
          const rrow = row ? (q.rows ?? []).find((r) => String(r.code) === String(row.code)) : undefined;
          const ropt = opt ? (q.options ?? []).find((o) => String(o.code) === String(opt.code) || String(o.code).startsWith(`${opt.code}_`)) : undefined;
          if (rrow) translated.push({ lang, key: `q:${q.id}:row:${rrow.code}`, text: pipe(text, `${q.code} (${lang})`) ?? text, source: rrow.label });
          else if (ropt) translated.push({ lang, key: `q:${q.id}:opt:${ropt.code}`, text: pipe(text, `${q.code} (${lang})`) ?? text, source: ropt.label });
          else inventory.push({ feature: "translation", sourceId: `${cq.sourceId} ${lang} ${key}`, status: "unsupported", note: "no such choice in the imported question" });
        }
      }
    }
  }
  const openEndAsked = c.questions.filter((x) => x.settings?.openEndChecks === true);
  const openEndChecked = openEndAsked.length > 0;
  if (openEndChecked) issues.push({ location: "survey · quality", type: "converted", severity: "low", message: `${openEndAsked.length} text question${openEndAsked.length === 1 ? " uses" : "s use"} Qualtrics AI text analysis. The survey's open-end quality checks (gibberish, generic, too short, repeated, pasted, machine-like) are switched on for that. They flag a response for review after the interview; they do not ask the respondent to rewrite the answer on the page.`, suggestion: "Review the flagged answers in the quality report.", autoAttempted: true, refs: openEndAsked.slice(0, 20).map((x) => x.sourceId) });
  let raw: unknown;
  if (existing) {
    const ex = structuredClone(existing) as SurveyDefinition;
    const endAt = (ex.flow as FlowNode[]).findIndex((n, i, all) => n.type === "end" && i === all.length - 1);
    const at = endAt >= 0 ? endAt : ex.flow.length;
    (ex.flow as FlowNode[]).splice(at, 0, ...flow.filter((n) => n.type !== "end"));
    ex.questions = [...ex.questions, ...built];
    ex.quotas = [...ex.quotas, ...quotas];
    ex.imports = [...(ex.imports ?? []), record as never];
    ex.scripts = [...(ex.scripts ?? []), ...scripts] as never;
    /* a merge switches the open-end checks on only where the survey has not said otherwise about a rule */
    if (openEndChecked) { const eq = ((ex as { quality?: { rules?: Record<string, unknown> } }).quality ??= {} as never) as { rules?: Record<string, unknown> }; eq.rules = { ...Object.fromEntries(OPEN_END_CHECKS.map((id) => [id, { enabled: true }])), ...(eq.rules ?? {}) }; }
    raw = ex;
  } else {
    const so = c.options ?? {};
    const branding: Record<string, unknown> = {};
    if (so.backButton !== undefined || so.nextLabel || so.backLabel) branding.buttons = { ...(so.backButton !== undefined ? { showBack: so.backButton } : {}), ...(so.nextLabel ? { nextLabel: so.nextLabel } : {}), ...(so.backLabel ? { backLabel: so.backLabel } : {}) };
    if (so.progressBar) branding.layout = { progressBar: so.progressBar === "none" ? "none" : "top", ...(so.progressBar === "verbose" ? { progressStyle: "percent" } : {}) };
    if (so.autoAdvance) branding.layout = { ...((branding.layout as Record<string, unknown> | undefined) ?? {}), autoAdvance: true };
    /* survey options that are deployment settings here: one response per respondent, the link's bot challenge */
    const access: Record<string, unknown> = { ...(so.allowRetake !== undefined ? { allowRetake: so.allowRetake } : {}), ...(so.botChallenge ? { botChallenge: true } : {}) };
    raw = {
      ...(openEndChecked ? { quality: { enabled: true, rules: Object.fromEntries(OPEN_END_CHECKS.map((id) => [id, { enabled: true }])) } } : {}),
      ...(Object.keys(access).length ? { deployment: { access } } : {}),
      meta: { id: opts.surveyId, code: safeIdent(c.source.title ?? c.source.fileName.replace(/\.[^.]+$/, "")).slice(0, 40).toUpperCase(), title: c.source.title || c.source.fileName.replace(/\.[^.]+$/, ""), version: "1.0" },
      questions: built, flow, quotas, imports: [record], scripts, ...(Object.keys(branding).length ? { branding } : {}),
      ...(c.source.language ? { localization: { sourceLanguage: c.source.language.toLowerCase(), languages: [] } } : {}),
    };
  }
  /* the languages, then every translated string, through the engine's writer (a merge keeps what the survey already has) */
  if (translated.length) {
    const r = raw as { localization?: Localization };
    let loc: Localization = Localization.parse(r.localization ?? (c.source.language ? { sourceLanguage: c.source.language.toLowerCase() } : {}));
    const langs = [...new Set(translated.map((t) => t.lang))].filter((l) => l !== loc.sourceLanguage);
    for (const l of langs) if (!loc.languages.some((x) => x.code === l)) loc = { ...loc, languages: [...loc.languages, LanguageConfig.parse({ code: l, status: "in_review" })] };
    for (const t of translated) if (langs.includes(t.lang)) { loc = recordTranslation(loc, t.lang, t.key, t.text, t.source, { origin: "import", now }); inventory.push({ feature: "translation", sourceId: `${t.key} ${t.lang}`, status: "imported" }); }
    r.localization = loc;
  }
  /* sample suppliers the source carries (CanonicalSurvey.vendors): the survey's own vendor list, one entry each, never replacing one that is there */
  if (structure && c.vendors?.length) {
    const r = raw as { panels?: { key: string }[] };
    const have = new Set((r.panels ?? []).map((p) => p.key));
    const added: string[] = [];
    for (const v of c.vendors) {
      let key = (v.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || `vendor_${v.sourceId}`).slice(0, 28);
      for (let n = 2; have.has(key); n++) key = `${key.replace(/_\d+$/, "")}_${n}`;
      const p = PanelConfig.safeParse({ key, preset: "custom", label: v.name.slice(0, 80), idParam: v.idParam, params: v.params.filter((x) => Object.values(v.redirects).some((u) => u?.includes(`{{${x}}}`))).map((param) => ({ param })), redirects: v.redirects, targets: ["survey"], notes: `Imported from the source's sample source ${v.sourceId}.` });
      if (!p.success) { issues.push({ location: `Vendor ${v.name}`, type: "validation", severity: "medium", message: `The supplier ${v.name} could not be set up from the source: ${p.error.issues[0]?.message ?? "invalid"}.`, suggestion: "Add it with “add vendor” in Intelligent mode.", autoAttempted: true }); continue; }
      have.add(key);
      (r.panels ??= []).push(p.data);
      added.push(`${v.name} (${Object.keys(v.redirects).join(", ")})`);
    }
    if (added.length) issues.push({ location: "Vendors", type: "converted", severity: "info", message: `${added.length} sample supplier${added.length === 1 ? "" : "s"} set up with return links: ${added.join("; ")}. Survey ends without their own redirect return each respondent to their supplier.${added.length > 1 ? " With more than one supplier, each entry link carries the supplier's code (see Vendors)." : ""}`, autoAttempted: true });
  }
  /*
   * THE LOOK AND FEEL'S CUSTOM CSS (2026-12-08): translated to this survey's page rule by rule, then given to the
   * survey's own CSS gate one rule at a time, so one rule the gate refuses does not cost the rest.
   */
  if (c.lookCss && !existing) {
    const t = translateQualtricsCss(c.lookCss, (qid) => idOf.get(qid));
    const meta = (raw as { meta: SurveyDefinition["meta"] }).meta;
    let css = "", refused = 0;
    const rules = t.css ? splitTopLevel(t.css) : [];
    for (const rule of rules) { const g = scopeCss({ meta } as Pick<SurveyDefinition, "meta">, { kind: "survey" }, rule, "import_look"); if (g.errors.length || css.length + rule.length > 20000) { refused++; t.dropped.push({ selector: rule.slice(0, 60), reason: g.errors[0] ?? "the style would be too long" }); } else css += rule; }
    const carried = rules.length - refused;
    if (css) {
      const r = raw as { ux?: { styles?: unknown[]; animations?: unknown[]; behaviors?: unknown[] } };
      r.ux = { styles: [...(r.ux?.styles ?? []), { id: uid("ux_look"), label: "Imported look and feel CSS", target: { kind: "survey" }, rules: [], css, createdAt: now }], animations: r.ux?.animations ?? [], behaviors: r.ux?.behaviors ?? [] };
    }
    const left = t.dropped.length;
    inventory.push({ feature: "custom_css", sourceId: "look and feel", status: !carried ? "unsupported" : left ? "partial" : "imported", note: `${carried} rule${carried === 1 ? "" : "s"} carried${left ? `, ${left} selector${left === 1 ? "" : "s"} left out` : ""}` });
    if (carried) issues.push({ location: "Look and feel · custom CSS", type: "converted", severity: "low", message: `${carried} rule${carried === 1 ? "" : "s"} of the survey's custom CSS ${carried === 1 ? "is" : "are"} now a survey-wide style, with Qualtrics' page names translated to this survey's.`, suggestion: "Look at the survey in preview; the style is under Styles and behaviours.", autoAttempted: true });
    if (left) issues.push({ location: "Look and feel · custom CSS", type: "unsupported", severity: carried ? "low" : "medium", message: `${left} selector${left === 1 ? "" : "s"} of the custom CSS ${left === 1 ? "was" : "were"} left out: ${[...new Set(t.dropped.map((d) => `${d.selector} (${d.reason})`))].slice(0, 6).join("; ")}${left > 6 ? "…" : ""}.`, suggestion: "Restyle those parts under Styles and behaviours if they matter here.", autoAttempted: false });
  }
  /* the scripts that run: one UX behaviour each, on its question; and the embedded fields they write that the flow does not declare */
  if (runtimeScripts.length) {
    const r = raw as { ux?: { styles?: unknown[]; animations?: unknown[]; behaviors?: unknown[] }; embeddedData?: { name: string; label?: string }[]; flow?: unknown[] };
    /* a <style> the script wrote out in full is the survey's own style now, scoped to the question the script is on */
    const scriptStyles = runtimeScripts.flatMap((x) => x.styles.map((css, i) => ({ id: `${x.behaviorId}_css${i + 1}`, label: `Styles from the script on ${x.variable}`.slice(0, 160), target: { kind: "question", questionId: x.questionId }, rules: [], css: css.slice(0, 20000), createdAt: now })));
    r.ux = { styles: [...(r.ux?.styles ?? []), ...scriptStyles], animations: r.ux?.animations ?? [], behaviors: [...(r.ux?.behaviors ?? []), ...runtimeScripts.map((x) => ({
      id: x.behaviorId, label: `Qualtrics script · ${x.variable}`.slice(0, 160), target: { kind: "question", questionId: x.questionId }, effects: [], script: x.body, enabled: true,
      /* run inside the Qualtrics script layer (engine qualtricsCompat.ts), which is told where this question and the ones the code names are here */
      compat: { kind: "qualtrics", config: { ...x.config, ids: Object.fromEntries([[x.config.qid, x.questionId], ...x.names.flatMap((n): [string, string][] => (idOf.get(n) ? [[n, idOf.get(n)!]] : []))]), rowsOf: Object.fromEntries(x.names.flatMap((n): [string, Record<string, string>][] => { const sq = qBySource.get(n); if (!sq || !idOf.get(n)) return []; const list = sq.rows.length ? sq.rows : sq.options; return list.length ? [[n, Object.fromEntries(list.map((r) => [r.sourceId, String(r.code)]))]] : []; })), codes: Object.fromEntries(x.names.flatMap((n): [string, string][] => { const b = built.find((y) => y.id === idOf.get(n)); return b ? [[n, String(b.code)]] : []; })) } },
      notes: `Imported from Qualtrics (${x.location}) and run as written, through the Qualtrics script layer: ${x.uses.join(", ")}.`.slice(0, 600), createdAt: now,
    }))] };
    const declared = new Set<string>((r.embeddedData ?? []).map((e) => e.name));
    const walk = (nodes: unknown[]) => { for (const n of nodes as { type?: string; fields?: { name?: string }[]; children?: unknown[]; branches?: { children: unknown[] }[]; otherwise?: unknown[] }[]) { if (n?.type === "embedded_data") for (const f of n.fields ?? []) if (f?.name) declared.add(f.name); if (n?.children) walk(n.children); for (const b of n?.branches ?? []) walk(b.children); if (n?.otherwise) walk(n.otherwise); } };
    walk(r.flow ?? []);
    const added: string[] = [];
    for (const x of runtimeScripts) for (const f of x.fields) if (!declared.has(f)) { declared.add(f); (r.embeddedData ??= []).push({ name: f, label: `Written by the script on ${x.variable}` }); added.push(f); }
    if (added.length) issues.push({ location: "Embedded data", type: "inferred", severity: "info", message: `${added.length} embedded field${added.length === 1 ? "" : "s"} that question scripts write ${added.length === 1 ? "was" : "were"} not declared in the source's flow and ${added.length === 1 ? "is" : "are"} declared here so the value is stored: ${added.slice(0, 12).join(", ")}${added.length > 12 ? "…" : ""}.`, autoAttempted: true });
  }
  const parsed = SurveyDefinition.safeParse(raw);
  const all = [...c.issues, ...issues];
  if (!parsed.success) {
    all.push(...parsed.error.issues.slice(0, 10).map((i): Issue => ({ location: i.path.join("."), type: "validation", severity: "high", message: `The imported survey did not pass the schema: ${i.message}`, autoAttempted: false })));
    return { def: null, mapping, issues: sortIssues(all), created: canonicalStats(c), confidence, merge, quality: null, inventory: [...(c.inventory ?? []).map(adjustJs), ...inventory], unresolved, jsMigrations };
  }
  const def = parsed.data;
  /*
   * Each wrapped script against the finished survey. One the survey-script check refuses is switched off and says
   * why; one that passes takes the place of "kept, disabled" in the report.
   */
  for (const x of runtimeScripts) {
    const b = def.ux?.behaviors.find((y) => y.id === x.behaviorId);
    if (!b) continue;
    /* the author's code is what the check reads; the whole of what the frame runs must also parse */
    const check = validateUxScript(b.script ?? "", def, { compat: "qualtrics" });
    if (!check.errors.length) { try { new Function("rs", runnableUxScript(b)); } catch (e) { check.errors.push(`with the script layer it does not parse: ${(e as Error).message}`); } }
    const at = all.findIndex((i) => i.location === `${x.location} · JavaScript` && /runs custom JavaScript/.test(i.message));
    if (check.errors.length) {
      b.enabled = false;
      b.notes = `Switched off: the survey-script check refuses it — ${check.errors.slice(0, 3).join("; ")}.`.slice(0, 600);
      jsStatus.set(x.location, { status: "partial", note: `wrapped for the script layer, but the survey-script check refuses it (${check.errors[0]}); kept switched off` });
      const m = jsMigrations.find((j) => j.location === x.location);
      if (m) { m.verdict = "partial"; m.native = undefined; m.summary = `Partial: it uses only what the script layer provides, but the survey-script check refuses it — ${check.errors.slice(0, 2).join("; ")}.`; }
      if (at >= 0) all[at] = { ...all[at], message: `${x.variable} runs custom JavaScript that could run here as written, but the survey-script check refuses it (${check.errors[0]}). It is kept, switched off.` };
      continue;
    }
    if (at >= 0) all[at] = { ...all[at], type: "converted", severity: "low", message: `${x.variable}: its JavaScript runs here as written, as a script on the question (${x.uses.join(", ")}).`, suggestion: "Test the question in preview; the script is under Styles and behaviours.", autoAttempted: true };
    /* its styles: one the survey's CSS check refuses is left out (it would be dropped at run time anyway), and said */
    for (const st of (def.ux?.styles ?? []).filter((y) => y.id.startsWith(`${x.behaviorId}_css`))) {
      const c = compileStyle(def, st);
      if (!c.errors.length) continue;
      def.ux!.styles = def.ux!.styles.filter((y) => y.id !== st.id);
      all.push({ location: `${x.location} · JavaScript`, type: "converted", severity: "medium", message: `${x.variable}: the styles its script adds could not be carried over (${c.errors[0]}), so what the script builds is shown unstyled.`, suggestion: "Add the styles under Styles and behaviours.", autoAttempted: true, refs: [x.questionId] });
    }
    if (x.strands) all.push({ location: `${x.location} · JavaScript`, type: "converted", severity: "medium", message: `${x.variable}: its script can take the Next button away and nothing in it brings Next back (in Qualtrics too — usually a guard for data that is missing). A respondent it applies to stays on that page.`, suggestion: "Run the question in preview with the data the script expects, and without it.", autoAttempted: true, refs: [x.questionId] });
    if (x.computed) all.push({ location: `${x.location} · JavaScript`, type: "converted", severity: "medium", message: `${x.variable}: its script writes embedded fields whose names it works out as it runs. Each is stored only if the survey declares a field of that name; one it does not declare is skipped and noted in the script log.`, suggestion: "Run the question in preview and check the script log for “was not stored”; declare any field it names in the flow's Embedded Data.", autoAttempted: true, refs: [x.questionId] });
  }
  /* 2026-11-07: every imported branch (a source's branch / splitter) gets a name and every path a label from its condition, unique in the survey — renameable afterwards like any other */
  ensureBranchNames(def);
  /* 2026-11-02: every dynamic relationship checked against the runtime, corrected with native features where the first mapping cannot behave as the source intended, re-checked, explained (reconstruct.ts) */
  let reconstruction: Reconstruction | undefined;
  try { reconstruction = reconstruct(c, def, idOf); }
  catch (e) { all.push({ location: "reconstruction", type: "validation", severity: "medium", message: `The reconstruction check could not run: ${(e as Error).message}`, autoAttempted: false }); }
  /* post-migration validation (§31): the engine's own quality check — references, flow, variables, logic */
  let quality: MapResult["quality"] = null;
  try {
    const qc = runQualityCheck(def);
    const found = qc.areas.flatMap((a) => a.issues.map((i) => ({ ...i, area: a.label })));
    const imported = new Set(built.map((b) => b.id));
    // in a merge, report what the import touched — the survey's own older warnings are not the import's
    const relevant = found.filter((i) => !existing || !i.questionId || imported.has(i.questionId));
    const where = (i: (typeof found)[number]) => `${i.area}${i.questionCode ? ` · ${i.questionCode}` : ""}`;
    quality = { errors: relevant.filter((i) => i.level === "error").map((i) => `${where(i)}: ${i.message}`), warnings: relevant.filter((i) => i.level !== "error").map((i) => `${where(i)}: ${i.message}`), deployable: qc.deployable };
    for (const i of relevant.filter((x) => x.level === "error").slice(0, 60)) all.push({ location: where(i), type: "validation", severity: "high", message: i.message, autoAttempted: false, ...(i.questionId ? { refs: [i.questionId] } : {}) });
    for (const i of relevant.filter((x) => x.level !== "error").slice(0, 60)) all.push({ location: where(i), type: "validation", severity: "low", message: i.message, autoAttempted: false, ...(i.questionId ? { refs: [i.questionId] } : {}) });
  } catch (e) { all.push({ location: "validation", type: "validation", severity: "medium", message: `The quality check could not run: ${(e as Error).message}`, autoAttempted: false }); }
  /*
   * THE QUESTIONNAIRE'S OWN CONTRADICTIONS (audit 2026-11-17, P1-02). The Studio's "review my survey" already finds
   * conditions that can never be true, questions no one reaches, overlapping or gapped answer ranges and scales
   * that disagree inside a block — but only when someone asks for a review after the import. A specification that
   * contradicts itself is found here, at import, beside everything else the review screen lists.
   */
  try {
    const rv = reviewSurvey(def);
    const imported = new Set(built.map((b) => b.id));
    const seen = new Set(all.map((i) => i.message));
    const codeOfId = new Map(def.questions.map((q) => [q.id, q.code]));
    /*
     * 2026-12-10: questions the import itself PARKED — a block that is not in the source's flow is kept at the end
     * behind a branch that never applies, and said once, on the block. The review then called every question in it
     * "can never be shown", as a high finding: 492 of the 988 high findings on the 134 corpus files, about a thing
     * that is true of the source and already reported.
     */
    const parked = new Set<string>();
    const park = (ns: readonly unknown[], inside: boolean) => { for (const n of ns as { id?: string; type?: string; questionIds?: string[]; children?: unknown[]; branches?: { children?: unknown[] }[] }[]) { const here = inside || (n.type === "branch" && String(n.id ?? "").startsWith("unused_")); if (here) for (const id of n.questionIds ?? []) parked.add(id); for (const b of n.branches ?? []) park(b.children ?? [], here); park(n.children ?? [], here); } };
    park(def.flow, false);
    for (const f of rv.findings) {
      const ofImport = !existing || f.questionIds.length === 0 || f.questionIds.some((id) => imported.has(id));
      const kept = f.severity === "critical" ? ["logic", "reachability", "options", "structure"].includes(f.category) : f.severity === "warning" && ["logic", "options", "scales"].includes(f.category);
      /* a question the source hides on purpose (a hidden variable, a "hidden" setting) is not one that "can never be shown" by mistake */
      const deliberate = f.questionIds.length > 0 && f.questionIds.every((id) => { const q = def.questions.find((x) => x.id === id); return !!q && (q.type === "hidden" || q.type === "calculated" || q.type === "embedded_data" || (q.settings as { hidden?: boolean } | undefined)?.hidden === true); });
      if (f.questionIds.length > 0 && f.questionIds.every((id) => parked.has(id))) continue;
      if (!ofImport || !kept || deliberate || seen.has(f.message)) continue;
      seen.add(f.message);
      const codes = f.questionIds.map((id) => codeOfId.get(id) ?? id);
      all.push({ location: `Review${codes.length ? ` · ${codes.slice(0, 4).join(", ")}` : ""}`, type: "structure", severity: f.severity === "critical" ? "high" : "medium", message: f.message, ...(f.suggestion ? { suggestion: f.suggestion } : {}), autoAttempted: false, ...(f.questionIds.length ? { refs: f.questionIds } : {}) });
    }
  } catch (e) { all.push({ location: "review", type: "validation", severity: "low", message: `The questionnaire review could not run: ${(e as Error).message}`, autoAttempted: false }); }
  return { def, mapping, issues: sortIssues(all), created: createdStats(def, built, existing), confidence, merge, quality, inventory: [...(c.inventory ?? []).map(adjustJs), ...inventory], unresolved, jsMigrations, ...(reconstruction ? { reconstruction } : {}) };
}

function opName(op: string): string {
  return ({ selected: "selected", notSelected: "notSelected", eq: "eq", ne: "ne", gt: "gt", gte: "gte", lt: "lt", lte: "lte", answered: "answered", unanswered: "unanswered", contains: "contains", notContains: "notContains", matches: "matches", in: "in", notIn: "notIn" } as Record<string, string>)[op] ?? "eq";
}

function skipTarget(to: CSkipTarget, q: Question, blocks: () => ReturnType<typeof listBlocks>, idOf: Map<string, string>, flowMap: Map<string, string>, blockOf: Map<string, string>): Record<string, unknown> | null {
  switch (to.kind) {
    case "question": { const id = idOf.get(to.id); return id ? { kind: "question", ref: id } : null; }
    case "block": { const id = flowMap.get(to.id) ?? idOf.get(to.id); if (!id) return null; return idOf.has(to.id) ? { kind: "question", ref: id } : { kind: "block", ref: id }; }
    case "end": return to.status === "complete" ? { kind: "end" } : { kind: "terminate", status: to.status };
    case "url": return { kind: "url", ref: to.url };
    case "end_of_block": {
      const mine = blockOf.get(q.id);
      const list = blocks();
      const i = list.findIndex((b) => b.id === mine || b.pages.some((p) => p.node.id === mine));
      const next = i >= 0 ? list[i + 1] : undefined;
      if (!next) return { kind: "end" };
      return { kind: next.wrapped ? "block" : "page", ref: next.id };
    }
  }
}

function createdStats(def: SurveyDefinition, built: Question[], existing: SurveyDefinition | null): CanonicalStats {
  const ids = new Set(built.map((q) => q.id));
  const mine = (n: FlowNode) => !existing || !JSON.stringify(existing.flow).includes(`"id":"${n.id}"`);
  let blocks = 0, pages = 0, breaks = 0, emb = 0, branches = 0, rand = 0, loops = 0;
  const walk = (ns: FlowNode[]) => { for (const n of ns) { if (!mine(n)) continue; const k = n as { children?: FlowNode[]; branches?: { children: FlowNode[] }[] }; if (n.type === "embedded_data") emb += n.fields.length; if (n.type === "branch") branches++; if (n.type === "randomizer") rand++; if (n.type === "loop") loops++; if (k.children) walk(k.children); if (k.branches) for (const b of k.branches) walk(b.children); } };
  walk(def.flow as FlowNode[]);
  for (const b of listBlocks(def.flow as unknown[])) { if (!b.pages.some((p) => p.node.questionIds.some((q) => ids.has(q)))) continue; blocks++; pages += b.pages.length; breaks += b.pages.length - 1; }
  const qs = def.questions.filter((q) => ids.has(q.id));
  return {
    questions: qs.filter((q) => q.type !== "html").length, blocks, pages, pageBreaks: breaks, embeddedFields: emb,
    hiddenVariables: qs.filter((q) => q.type === "hidden" || q.type === "calculated").length,
    displayLogic: qs.filter((q) => q.displayLogic).length + qs.reduce((n, q) => n + (q.options ?? []).filter((o) => o.visibleIf).length, 0),
    skipLogic: qs.reduce((n, q) => n + (q.skipLogic?.length ?? 0), 0), branches, randomizers: rand, loops,
    quotas: def.quotas.length - (existing?.quotas.length ?? 0), customLogic: 0, validations: qs.reduce((n, q) => n + (q.validation?.length ?? 0), 0),
  };
}

const SEV = { high: 0, medium: 1, low: 2, info: 3 } as const;
export function sortIssues(xs: Issue[]): Issue[] { return [...xs].sort((a, b) => SEV[a.severity] - SEV[b.severity]); }

export type { CanonicalStats };

/** the page node (anywhere in the tree) whose questionIds hold this question */
function findPage(nodes: FlowNode[], qid: string): FlowNode | null {
  for (const n of nodes) {
    const k = n as { type: string; questionIds?: string[]; children?: FlowNode[]; branches?: { children: FlowNode[] }[]; otherwise?: FlowNode[] };
    if (k.type === "page" && k.questionIds?.includes(qid)) return n;
    if (k.children) { const f = findPage(k.children, qid); if (f) return f; }
    if (k.branches) for (const b of k.branches) { const f = findPage(b.children, qid); if (f) return f; }
    if (k.otherwise) { const f = findPage(k.otherwise, qid); if (f) return f; }
  }
  return null;
}
