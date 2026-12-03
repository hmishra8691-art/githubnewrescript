import type { SurveyDefinition, Question } from "@rescript/schema";
import { readSource } from "./sources.js";
import { mapCanonical } from "./map.js";

/**
 * EXPORT ADAPTERS (Level 5 roadmap I10, Phase 3 — 2026-12-03).
 *
 * The importer brings a questionnaire in from another platform. These take one OUT, so that a survey built here is
 * not held here: a Qualtrics survey file (QSF), a Decipher survey XML, and a Triple-S definition (the interchange
 * standard for the data's variables).
 *
 *   exportSurvey(def, format)   the file, what went into it, and the LOSS LIST: every part of the survey that is
 *                               not in the file, or is in it in a weaker form, named with where it is
 *   verifyExport(def, result)   the file read back with this platform's own importer and compared with the
 *                               survey: questions, types, answers and their codes, which questions carry logic
 *
 * WHAT IS WRITTEN: single and multiple choice, drop-downs, grids of single or multiple choice, numbers and text
 * with their common checks, text shown to the respondent, required answers, shuffled answers, exclusive and
 * "other, specify" answers, pages, and logic that is a comparison of answers joined by all-AND or all-OR (display
 * logic, screen-outs, simple skips). Answer CODES are kept (QSF recode values, Decipher row values, Triple-S codes).
 *
 * WHAT IS NOT: anything else. A question type with no counterpart is written as a text placeholder that says so;
 * a condition that cannot be written is left OFF and reported as lost, never approximated, because a rule that
 * is nearly right routes real respondents wrongly. Quotas, scripts, timers, calculations, piping beyond a
 * question's answer, loops other than over chosen answers, and translations are reported, not written.
 *
 * THE FILES HAVE NOT BEEN LOADED INTO QUALTRICS OR DECIPHER. They follow the structure this platform's importer
 * reads from those platforms' exports, and `verifyExport` proves only that round trip. Pure.
 */
export type ExportFormat = "qsf" | "decipher" | "triples";
export interface ExportLoss { where: string; what: string; kind: "lost" | "weaker" }
export interface SurveyExport {
  format: ExportFormat; fileName: string; mime: string; text: string;
  written: { questions: number; placeholders: number; logic: number; pages: number };
  losses: ExportLoss[];
  sentence: string;
}
export const EXPORT_FORMATS: { id: ExportFormat; label: string; extension: string; carries: string }[] = [
  { id: "qsf", label: "Qualtrics survey file (QSF)", extension: "qsf", carries: "questions, answers and codes, pages, blocks, display logic, screen-outs, simple skips, shuffled answers, embedded data" },
  { id: "decipher", label: "Decipher survey XML", extension: "xml", carries: "questions, answers and codes, pages, conditions, terminations, shuffled rows" },
  { id: "triples", label: "Triple-S definition (XML)", extension: "sss", carries: "the variables, their labels and codes; no routing (the standard has none)" },
];

type Cond = { type?: string; op?: string; operator?: string; value?: unknown; source?: { kind?: string; ref?: string }; children?: Cond[] };
type Node = { type?: string; id?: string; title?: string; questionIds?: string[]; children?: Node[]; branches?: { id?: string; label?: string; when?: Cond; children: Node[] }[]; otherwise?: Node[]; status?: string; fields?: { name?: string; source?: string; value?: string }[]; show?: number; evenPresentation?: boolean; source?: { kind?: string; questionId?: string } };

const plain = (s: string | undefined) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const xml = (s: string | number | undefined) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const TEXTUAL = /^(html|descriptive|text_block|info|content)/;
const CHOICE = new Set(["single_select", "dropdown", "multi_select", "multi_dropdown"]);
const isMulti = (q: Question) => /^multi/.test(q.type);
const qName = (q: Question) => q.variableName || q.code || q.id;
const flag = (o: { flags?: string[] }, f: string) => !!o.flags?.includes(f);
const pipes = (text: string | undefined) => [...String(text ?? "").matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)].map((m) => m[1]!);

/** parts of the survey no adapter writes, counted once */
function commonLosses(def: SurveyDefinition): ExportLoss[] {
  const out: ExportLoss[] = [];
  const d = def as unknown as { quotas?: unknown[]; scripts?: unknown[]; calculations?: unknown[]; localization?: { languages?: unknown[] }; listFills?: unknown[] };
  const n = (v: unknown[] | undefined) => (Array.isArray(v) ? v.length : 0);
  if (n(d.quotas)) out.push({ where: "Quotas", what: `${n(d.quotas)} quota${n(d.quotas) === 1 ? "" : "s"} not written: set them up again on the other platform.`, kind: "lost" });
  if (n(d.scripts)) out.push({ where: "Scripts", what: `${n(d.scripts)} custom script${n(d.scripts) === 1 ? "" : "s"} not written: this platform's script API does not exist elsewhere.`, kind: "lost" });
  if (n(d.calculations)) out.push({ where: "Calculations", what: `${n(d.calculations)} calculated variable${n(d.calculations) === 1 ? "" : "s"} not written.`, kind: "lost" });
  if (n(d.localization?.languages) > 1) out.push({ where: "Translations", what: `Only the source language is written; ${n(d.localization?.languages) - 1} translation${n(d.localization?.languages) - 1 === 1 ? "" : "s"} are not.`, kind: "lost" });
  return out;
}

/** the flow as an ordered list of what an adapter can place; whatever it cannot is reported by the caller */
function questionsOf(nodes: Node[] | undefined): string[] {
  const out: string[] = [];
  for (const n of nodes ?? []) { out.push(...(n.questionIds ?? [])); out.push(...questionsOf(n.children)); for (const b of n.branches ?? []) out.push(...questionsOf(b.children)); out.push(...questionsOf(n.otherwise)); }
  return out;
}

/* =================================================================== QSF */

export function exportQsf(def: SurveyDefinition): SurveyExport {
  const losses = commonLosses(def);
  const lose = (where: string, what: string, kind: ExportLoss["kind"] = "lost") => losses.push({ where, what, kind });
  const qid = new Map(def.questions.map((q, i) => [q.id, `QID${i + 1}`]));
  const byId = new Map(def.questions.map((q) => [q.id, q]));
  /* a choice's key in the file is its position; its code travels as the recode value */
  const choiceKey = (q: Question, code: unknown) => { const i = (q.options ?? []).findIndex((o) => String(o.code) === String(code)); return i < 0 ? null : i + 1; };
  let logic = 0, placeholders = 0;

  const expr = (c: Cond, where: string): Record<string, unknown>[] | null => {
    if (c.type === "group") {
      if (c.op !== "and" && c.op !== "or") return null;
      const parts: Record<string, unknown>[] = [];
      for (const ch of c.children ?? []) { if (ch.type === "group") return null; const p = expr(ch, where); if (!p) return null; parts.push(...p); }
      return parts.map((p, i) => (i === 0 ? p : { ...p, Conjuction: c.op === "and" ? "And" : "Or" }));
    }
    if (c.type !== "rule" || !c.source?.ref) return null;
    const op = c.operator ?? "";
    if (c.source.kind === "embedded") {
      if ((op !== "eq" && op !== "ne") || c.value === undefined || Array.isArray(c.value)) return null;
      return [{ LogicType: "EmbeddedField", LeftOperand: c.source.ref, Operator: op === "eq" ? "EqualTo" : "NotEqualTo", RightOperand: String(c.value), Type: "Expression", Description: `If ${c.source.ref} Is ${op === "eq" ? "" : "Not "}Equal to ${String(c.value)}` }];
    }
    if (c.source.kind !== "question") return null;
    const q = byId.get(c.source.ref), id = qid.get(c.source.ref);
    if (!q || !id || !CHOICE.has(q.type)) return null;
    const positive = op === "selected" || op === "eq" || op === "in", negative = op === "notSelected" || op === "ne";
    if (!positive && !negative) return null;
    const values = Array.isArray(c.value) ? c.value : [c.value];
    if (!values.length || (negative && values.length > 1)) return null;
    const out: Record<string, unknown>[] = [];
    for (const [i, v] of values.entries()) {
      const k = choiceKey(q, v);
      if (k === null) return null;
      const loc = `q://${id}/SelectableChoice/${k}`;
      out.push({ LogicType: "Question", QuestionID: id, QuestionIsInLoop: "no", ChoiceLocator: loc, Operator: positive ? "Selected" : "NotSelected", QuestionIDFromLocator: id, LeftOperand: loc, Type: "Expression", Description: `If ${qName(q)} ${k} Is ${positive ? "" : "Not "}Selected`, ...(i > 0 ? { Conjuction: "Or" } : {}) });
    }
    return out;
  };
  const booleanExpr = (c: Cond | undefined, where: string): Record<string, unknown> | null => {
    if (!c) return null;
    /* several values of one answer inside an AND would need brackets the flat form does not have */
    if (c.type === "group" && c.op === "and" && (c.children ?? []).some((ch) => Array.isArray(ch.value) && ch.value.length > 1)) return null;
    const parts = expr(c, where);
    if (!parts) return null;
    logic++;
    return { 0: { ...Object.fromEntries(parts.map((p, i) => [i, p])), Type: "If" }, Type: "BooleanExpression" };
  };
  const text = (q: Question): string => {
    let t = String(q.text ?? "");
    for (const p of pipes(t)) {
      const target = def.questions.find((x) => qName(x) === p || x.code === p);
      const id = target ? qid.get(target.id) : undefined;
      if (target && id) t = t.replace(new RegExp(`\\{\\{\\s*${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\}\\}`, "g"), CHOICE.has(target.type) ? `\${q://${id}/ChoiceGroup/SelectedChoices}` : `\${q://${id}/ChoiceTextEntryValue}`);
      else lose(qName(q), `The pipe {{${p}}} is left as written: it has no Qualtrics counterpart here.`, "weaker");
    }
    return t;
  };

  const elements: Record<string, unknown>[] = [];
  const sq = (q: Question): Record<string, unknown> => {
    const id = qid.get(q.id)!;
    const where = qName(q);
    const base: Record<string, unknown> = { QuestionID: id, QuestionText: text(q), DataExportTag: where, Language: [], DataVisibility: { Private: false, Hidden: false } };
    const settings: Record<string, unknown> = { ForceResponse: q.required ? "ON" : "OFF", ForceResponseType: "ON", Type: "None" };
    const v = (q.validation ?? []) as { kind: string; value?: number }[];
    const choices = () => {
      const opts = q.options ?? [];
      return { Choices: Object.fromEntries(opts.map((o, i) => [i + 1, { Display: o.label, ...(flag(o, "exclusive") ? { ExclusiveAnswer: true } : {}), ...(flag(o, "other_specify") ? { TextEntry: "true" } : {}) }])), ChoiceOrder: opts.map((_, i) => i + 1), RecodeValues: Object.fromEntries(opts.map((o, i) => [i + 1, String(o.code)])) };
    };
    let p: Record<string, unknown>;
    if (q.type === "single_select") p = { QuestionType: "MC", Selector: "SAVR", SubSelector: "TX", ...choices() };
    else if (q.type === "dropdown") p = { QuestionType: "MC", Selector: "DL", ...choices() };
    else if (q.type === "multi_select" || q.type === "multi_dropdown") {
      p = { QuestionType: "MC", Selector: "MAVR", SubSelector: "TX", ...choices() };
      if (q.type === "multi_dropdown") lose(where, "A multi-select drop-down is written as checkboxes.", "weaker");
      const min = v.find((x) => x.kind === "min_selections")?.value;
      if (min) { settings.Type = "MinChoices"; settings.MinChoices = String(min); }
    } else if (q.type === "matrix_single" || q.type === "matrix_multi") {
      const rows = q.rows ?? [], opts = q.options ?? [];
      p = { QuestionType: "Matrix", Selector: "Likert", SubSelector: q.type === "matrix_single" ? "SingleAnswer" : "MultipleAnswer",
        Choices: Object.fromEntries(rows.map((r, i) => [i + 1, { Display: r.label }])), ChoiceOrder: rows.map((_, i) => i + 1),
        Answers: Object.fromEntries(opts.map((o, i) => [i + 1, { Display: o.label }])), AnswerOrder: opts.map((_, i) => i + 1), RecodeValues: Object.fromEntries(opts.map((o, i) => [i + 1, String(o.code)])),
        ChoiceDataExportTags: Object.fromEntries(rows.map((r, i) => [i + 1, `${where}_${r.code}`])) };
      if (rows.some((r, i) => String(r.code) !== String(i + 1))) lose(where, "The grid's row codes are written as export tags; Qualtrics numbers the rows itself.", "weaker");
    } else if (q.type === "numeric") {
      const min = v.find((x) => x.kind === "min_value")?.value, max = v.find((x) => x.kind === "max_value")?.value;
      p = { QuestionType: "TE", Selector: "SL" };
      Object.assign(settings, { Type: "ContentType", ContentType: "ValidNumber", ValidNumber: { Min: min === undefined ? "" : String(min), Max: max === undefined ? "" : String(max), NumDecimals: v.some((x) => x.kind === "integer") ? "0" : "" } });
    } else if (q.type === "open_text") {
      p = { QuestionType: "TE", Selector: "SL" };
      if (v.some((x) => x.kind === "email")) Object.assign(settings, { Type: "ContentType", ContentType: "ValidEmail" });
    } else if (q.type === "long_text") p = { QuestionType: "TE", Selector: "ESTB" };
    else if (TEXTUAL.test(q.type)) p = { QuestionType: "DB", Selector: "TB" };
    else {
      placeholders++;
      lose(where, `A “${q.type.replace(/_/g, " ")}” question has no counterpart in this adapter: a text placeholder is written in its place.`);
      p = { QuestionType: "DB", Selector: "TB", QuestionText: `[Not exported: ${q.type.replace(/_/g, " ")} question ${where}] ${plain(q.text)}` };
    }
    const known = new Set(["min_selections", "min_value", "max_value", "integer", "email"]);
    for (const x of v) if (!known.has(x.kind)) lose(where, `The check “${x.kind.replace(/_/g, " ")}” is not written.`);
    const r = q.randomization as { enabled?: boolean; scope?: string } | undefined;
    if (r?.enabled && CHOICE.has(q.type)) p.Randomization = { Type: "All" };
    else if (r?.enabled) lose(where, "Its randomisation is not written.");
    if (q.displayLogic) {
      const dl = booleanExpr(q.displayLogic as Cond, where);
      if (dl) p.DisplayLogic = { ...dl, inPage: false };
      else lose(where, "Its display logic is not a plain AND or OR of answers, so it is NOT written: in the file this question is always shown.");
    }
    const skips: Record<string, unknown>[] = [];
    for (const [i, sk] of ((q.skipLogic ?? []) as { when?: Cond; target?: { kind?: string; ref?: string; questionId?: string } }[]).entries()) {
      const w = sk.when;
      const own = w?.type === "rule" && w.source?.kind === "question" && w.source.ref === q.id && (w.operator === "selected" || w.operator === "eq") && !Array.isArray(w.value) ? choiceKey(q, w.value) : null;
      const to = sk.target?.kind === "end" || sk.target?.kind === "terminate" ? "ENDOFSURVEY" : qid.get(sk.target?.ref ?? sk.target?.questionId ?? "");
      if (own && to && CHOICE.has(q.type)) { skips.push({ SkipLogicID: i + 1, ChoiceLocator: `q://${id}/SelectableChoice/${own}`, Condition: "Selected", SkipToDestination: to, ...(to === "ENDOFSURVEY" ? { SkipToDestinationType: "EndOfSurvey" } : {}) }); logic++; }
      else lose(where, "A skip rule that is not “when this answer is chosen, go to a question or the end” is NOT written.");
    }
    if (skips.length) p.SkipLogic = skips;
    return { ...base, ...p, Validation: { Settings: settings } };
  };

  /* blocks and flow */
  const blocks: Record<string, unknown>[] = [];
  let flowN = 1, blockN = 0, pages = 0;
  const fid = () => `FL_${++flowN}`;
  const placed = new Set<string>();
  const block = (title: string, pagesOf: string[][], options: Record<string, unknown> = {}): Record<string, unknown> => {
    const id = `BL_${++blockN}`;
    const els: Record<string, unknown>[] = [];
    pagesOf.forEach((ids, i) => { if (i > 0) els.push({ Type: "Page Break" }); pages++; for (const q of ids) if (qid.has(q)) { els.push({ Type: "Question", QuestionID: qid.get(q) }); placed.add(q); } });
    blocks.push({ Type: blocks.length ? "Standard" : "Default", Description: title, ID: id, BlockElements: els, Options: options });
    return { Type: "Block", ID: id, FlowID: fid() };
  };
  const walk = (nodes: Node[]): Record<string, unknown>[] => {
    const out: Record<string, unknown>[] = [];
    let run: Node[] = [];
    const flush = () => { if (run.length) { out.push(block(run[0]!.title || `Block ${blockN + 1}`, run.map((p) => p.questionIds ?? []))); run = []; } };
    for (const n of nodes) {
      if (n.type === "page") { run.push(n); continue; }
      flush();
      if (n.type === "block" || n.type === "section" || n.type === "group") {
        const kids = n.children ?? [];
        if (kids.every((k) => k.type === "page")) out.push(block(n.title || `Block ${blockN + 1}`, kids.map((p) => p.questionIds ?? [])));
        else out.push(...walk(kids));
      } else if (n.type === "embedded_data") {
        out.push({ Type: "EmbeddedData", FlowID: fid(), EmbeddedData: (n.fields ?? []).filter((f) => f.name).map((f) => ({ Description: f.name, Type: f.source === "static" ? "Custom" : "Recipient", Field: f.name, VariableType: "String", Value: f.source === "static" ? f.value ?? "" : "" })) });
        for (const f of n.fields ?? []) if (f.source && f.source !== "static" && f.source !== "url") lose(`Embedded data ${f.name}`, `Its source (“${f.source}”) is not written: the field is declared without a value.`, "weaker");
      } else if (n.type === "branch") {
        for (const arm of n.branches ?? []) {
          const be = booleanExpr(arm.when, arm.label ?? n.title ?? "branch");
          const flow = walk(arm.children ?? []);
          if (be) out.push({ Type: "Branch", FlowID: fid(), Description: arm.label ?? n.title ?? "Branch", BranchLogic: be, Flow: flow });
          else {
            const ends = (arm.children ?? []).some((c) => c.type === "end");
            lose(`Branch ${arm.label ?? n.title ?? n.id ?? ""}`.trim(), ends ? "Its condition cannot be written, and it ends the interview, so the WHOLE branch is left out: nobody is screened out by it in the file." : "Its condition cannot be written, so its questions are written WITHOUT it: in the file everyone gets them.");
            if (!ends) out.push(...flow);
          }
        }
        if (n.otherwise?.length) { lose(`Branch ${n.title ?? n.id ?? ""}`.trim(), "Its “otherwise” part is written unconditionally: Qualtrics has no else arm.", "weaker"); out.push(...walk(n.otherwise)); }
      } else if (n.type === "end") {
        if (n.status && n.status !== "complete") out.push({ Type: "EndSurvey", FlowID: fid(), Options: { Advanced: "true", ScreenOutResponse: "true" } });
      } else if (n.type === "randomizer") {
        const kids = walk(n.children ?? []);
        out.push({ Type: "Randomizer", FlowID: fid(), SubSet: n.show ?? kids.length, EvenPresentation: n.evenPresentation !== false, Flow: kids });
      } else if (n.type === "loop") {
        const src = n.source?.kind === "question" ? qid.get(n.source.questionId ?? "") : undefined;
        const kids = (n.children ?? []).filter((k) => k.type === "page");
        if (src && kids.length === (n.children ?? []).length) out.push(block(n.title || "Loop", kids.map((p) => p.questionIds ?? []), { Looping: "Question", LoopingOptions: { QID: src, ChoiceLocator: `q://${src}/ChoiceGroup/SelectedChoices`, Randomization: "None" } }));
        else { lose(`Loop ${n.title ?? n.id ?? ""}`.trim(), "It is not a loop over the chosen answers of one question, so its questions are written ONCE, without the loop."); out.push(...walk(n.children ?? [])); }
      } else if (n.type === "quota_check") {
        /* counted in the common losses */
      } else {
        lose(`Flow element ${n.type ?? "?"}${n.title ? ` “${n.title}”` : ""}`, "It has no counterpart in this adapter; anything inside it is written without it.");
        out.push(...walk(n.children ?? []));
      }
    }
    flush();
    return out;
  };
  const flow = walk(def.flow as Node[]);
  const loose = def.questions.filter((q) => !placed.has(q.id));
  if (loose.length) lose("Questions outside the flow", `${loose.length} question${loose.length === 1 ? " is" : "s are"} not on any page and ${loose.length === 1 ? "is" : "are"} not written: ${loose.slice(0, 8).map(qName).join(", ")}${loose.length > 8 ? "…" : ""}.`);
  const sv = "SV_export";
  elements.push({ SurveyID: sv, Element: "BL", PrimaryAttribute: "Survey Blocks", Payload: blocks });
  elements.push({ SurveyID: sv, Element: "FL", PrimaryAttribute: "Survey Flow", Payload: { Type: "Root", FlowID: "FL_1", Flow: flow, Properties: { Count: flowN } } });
  for (const q of def.questions) if (placed.has(q.id)) { const payload = sq(q); elements.push({ SurveyID: sv, Element: "SQ", PrimaryAttribute: qid.get(q.id), SecondaryAttribute: plain(String(payload.QuestionText ?? "")).slice(0, 40), Payload: payload }); }
  elements.push({ SurveyID: sv, Element: "SO", PrimaryAttribute: "Survey Options", Payload: { BackButton: "false", Header: "" } });
  const file = { SurveyEntry: { SurveyID: sv, SurveyName: def.meta.title, SurveyLanguage: "EN", SurveyStatus: "Inactive" }, SurveyElements: elements };
  return finish("qsf", def, JSON.stringify(file, null, 1), "application/json", { questions: placed.size - placeholders, placeholders, logic, pages }, losses);
}

/* =============================================================== Decipher */

export function exportDecipher(def: SurveyDefinition): SurveyExport {
  const losses = commonLosses(def);
  const lose = (where: string, what: string, kind: ExportLoss["kind"] = "lost") => losses.push({ where, what, kind });
  const used = new Set<string>();
  const label = new Map<string, string>();
  for (const q of def.questions) { let l = qName(q).replace(/[^A-Za-z0-9_]/g, "_"); if (!/^[A-Za-z]/.test(l)) l = `q${l}`; let n = l, i = 2; while (used.has(n.toLowerCase())) n = `${l}_${i++}`; used.add(n.toLowerCase()); label.set(q.id, n); }
  const byId = new Map(def.questions.map((q) => [q.id, q]));
  const rowLabel = (q: Question, code: unknown) => { const i = (q.options ?? []).findIndex((o) => String(o.code) === String(code)); return i < 0 ? null : `r${i + 1}`; };
  let logic = 0, placeholders = 0, pages = 0;

  const cond = (c: Cond | undefined, top = true): string | null => {
    if (!c) return null;
    if (c.type === "group") {
      if (c.op !== "and" && c.op !== "or") return null;
      const parts = (c.children ?? []).map((ch) => cond(ch, false));
      if (!parts.length || parts.some((p) => !p)) return null;
      const s = parts.join(` ${c.op} `);
      return top ? s : `(${s})`;
    }
    if (c.type !== "rule" || c.source?.kind !== "question" || !c.source.ref) return null;
    const q = byId.get(c.source.ref), l = label.get(c.source.ref);
    if (!q || !l) return null;
    const op = c.operator ?? "";
    if (CHOICE.has(q.type)) {
      const positive = op === "selected" || op === "eq" || op === "in", negative = op === "notSelected" || op === "ne";
      if (!positive && !negative) return null;
      const values = Array.isArray(c.value) ? c.value : [c.value];
      const rs = values.map((v) => rowLabel(q, v));
      if (!rs.length || rs.some((r) => !r)) return null;
      const s = rs.map((r) => `${l}.${r}`).join(" or ");
      return negative ? `not (${s})` : rs.length > 1 && !top ? `(${s})` : s;
    }
    if (q.type === "numeric" && ["eq", "ne", "gt", "gte", "lt", "lte"].includes(op) && Number.isFinite(Number(c.value))) {
      const sym: Record<string, string> = { eq: "==", ne: "!=", gt: ">", gte: ">=", lt: "<", lte: "<=" };
      return `${l}.ival ${sym[op]} ${Number(c.value)}`;
    }
    return null;
  };
  const condAttr = (c: Cond | undefined, where: string, what: string): string => {
    if (!c) return "";
    const s = cond(c);
    if (s) { logic++; return ` cond="${xml(s)}"`; }
    lose(where, what);
    return "";
  };
  const text = (q: Question): string => {
    let t = String(q.text ?? "");
    for (const p of pipes(t)) {
      const target = def.questions.find((x) => qName(x) === p || x.code === p);
      if (target && label.get(target.id)) t = t.split(`{{${p}}}`).join(`[pipe: ${label.get(target.id)}]`);
      else lose(qName(q), `The pipe {{${p}}} is left as written.`, "weaker");
    }
    return t;
  };
  const lines: string[] = [];
  const placed = new Set<string>();
  const question = (q: Question, extraCond?: Cond) => {
    placed.add(q.id);
    const l = label.get(q.id)!, where = qName(q);
    const v = (q.validation ?? []) as { kind: string; value?: number }[];
    const both: Cond | undefined = q.displayLogic && extraCond ? { type: "group", op: "and", children: [extraCond, q.displayLogic as Cond] } : ((q.displayLogic as Cond | undefined) ?? extraCond);
    const c = condAttr(both, where, "Its condition is not a plain AND or OR of answers, so it is NOT written: in the file this question is always shown.");
    const opt = ` optional="${q.required ? 0 : 1}"`;
    const r = q.randomization as { enabled?: boolean } | undefined;
    const shuffle = r?.enabled ? ' shuffle="rows"' : "";
    const title = `  <title>${xml(text(q))}</title>`;
    const rows = (q.options ?? []).map((o, i) => (flag(o, "exclusive") ? `  <noanswer label="r${i + 1}" value="${xml(o.code)}">${xml(o.label)}</noanswer>` : `  <row label="r${i + 1}" value="${xml(o.code)}"${flag(o, "other_specify") ? ' open="1" openSize="25"' : ""}>${xml(o.label)}</row>`));
    for (const x of v) if (!["min_selections", "min_value", "max_value", "integer", "email"].includes(x.kind)) lose(where, `The check “${x.kind.replace(/_/g, " ")}” is not written.`);
    if (q.type === "single_select") lines.push(`<radio label="${l}"${opt}${c}${shuffle}>`, title, ...rows, "</radio>");
    else if (q.type === "dropdown") lines.push(`<select label="${l}"${opt}${c}>`, title, ...(q.options ?? []).map((o, i) => `  <choice label="ch${i + 1}" value="${xml(o.code)}">${xml(o.label)}</choice>`), "</select>");
    else if (q.type === "multi_select" || q.type === "multi_dropdown") { const min = v.find((x) => x.kind === "min_selections")?.value; lines.push(`<checkbox label="${l}"${min ? ` atleast="${min}"` : ""}${c}${shuffle}>`, title, ...rows, "</checkbox>"); }
    else if (q.type === "matrix_single" || q.type === "matrix_multi") {
      const tag = q.type === "matrix_single" ? "radio" : "checkbox";
      lines.push(`<${tag} label="${l}"${q.type === "matrix_single" ? opt : ""}${c}${shuffle}>`, title, ...(q.rows ?? []).map((row, i) => `  <row label="r${i + 1}">${xml(row.label)}</row>`), ...(q.options ?? []).map((o, i) => `  <col label="c${i + 1}" value="${xml(o.code)}">${xml(o.label)}</col>`), `</${tag}>`);
      if ((q.rows ?? []).some((row, i) => String(row.code) !== String(i + 1))) lose(where, "The grid's row codes are not written; rows are labelled r1, r2 … in order.", "weaker");
    } else if (q.type === "numeric") {
      const min = v.find((x) => x.kind === "min_value")?.value, max = v.find((x) => x.kind === "max_value")?.value;
      lines.push(`<number label="${l}" size="6"${opt}${min !== undefined && max !== undefined ? ` verify="range(${min},${max})"` : ""}${c}>`, title, "</number>");
      if ((min === undefined) !== (max === undefined)) lose(where, "A range with only one end is not written (Decipher's range check takes both).");
    } else if (q.type === "open_text") lines.push(`<text label="${l}"${opt}${v.some((x) => x.kind === "email") ? ' verify="email"' : ""}${c}>`, title, "</text>");
    else if (q.type === "long_text") lines.push(`<textarea label="${l}"${opt}${c}>`, title, "</textarea>");
    else if (TEXTUAL.test(q.type)) lines.push(`<html label="${l}"${c}>${xml(text(q))}</html>`);
    else { placeholders++; lose(where, `A “${q.type.replace(/_/g, " ")}” question has no counterpart in this adapter: a text placeholder is written in its place.`); lines.push(`<html label="${l}">[Not exported: ${xml(q.type.replace(/_/g, " "))} question ${xml(where)}] ${xml(plain(q.text))}</html>`); }
    for (const sk of (q.skipLogic ?? []) as { when?: Cond; target?: { kind?: string; ref?: string; questionId?: string } }[]) {
      const s = cond(sk.when);
      const to = sk.target?.kind === "end" || sk.target?.kind === "terminate" ? "end" : label.get(sk.target?.ref ?? sk.target?.questionId ?? "");
      if (s && to === "end") { lines.push(`<term label="t_${l}_${lines.length}" cond="${xml(s)}">Screened out at ${xml(where)}</term>`); logic++; }
      else if (s && to) { lines.push(`<goto target="${to}" cond="${xml(s)}"/>`); logic++; }
      else lose(where, "A skip rule that cannot be written as a condition on answers is NOT written.");
    }
  };
  let term = 0;
  const walk = (nodes: Node[], under?: Cond) => {
    for (const n of nodes) {
      if (n.type === "page") { if (pages++ > 0) lines.push("<suspend/>"); for (const id of n.questionIds ?? []) { const q = byId.get(id); if (q) question(q, under); } }
      else if (n.type === "block" || n.type === "section" || n.type === "group") walk(n.children ?? [], under);
      else if (n.type === "branch") {
        for (const arm of n.branches ?? []) {
          const both: Cond | undefined = under && arm.when ? { type: "group", op: "and", children: [under, arm.when] } : (arm.when ?? under);
          const s = cond(both);
          const ends = (arm.children ?? []).find((c) => c.type === "end" && c.status !== "complete");
          if (!s) {
            lose(`Branch ${arm.label ?? n.title ?? n.id ?? ""}`.trim(), ends ? "Its condition cannot be written, and it ends the interview, so the WHOLE branch is left out: nobody is screened out by it in the file." : "Its condition cannot be written, so its questions are written WITHOUT it: in the file everyone gets them.");
            if (!ends) walk((arm.children ?? []).filter((c) => c.type !== "end"), under);
            continue;
          }
          /* the questions before the end carry the condition; then the termination */
          walk((arm.children ?? []).filter((c) => c.type !== "end"), both);
          if (ends) { lines.push(`<term label="t_${++term}" cond="${xml(s)}">${xml(arm.label ?? n.title ?? "Screened out")}</term>`); logic++; }
        }
        if (n.otherwise?.length) { lose(`Branch ${n.title ?? n.id ?? ""}`.trim(), "Its “otherwise” part is written without a condition.", "weaker"); walk(n.otherwise, under); }
      } else if (n.type === "end" || n.type === "quota_check") { /* a final end is the end of the file; quotas are in the common losses */ }
      else if (n.type === "embedded_data") { for (const f of n.fields ?? []) if (f.name) lose(`Embedded data ${f.name}`, "Not written: declare it as a sample-source variable in Decipher."); }
      else if (n.type === "loop") { lose(`Loop ${n.title ?? n.id ?? ""}`.trim(), "Its questions are written ONCE, without the loop."); walk(n.children ?? [], under); }
      else if (n.type === "randomizer") { lose(`Randomizer ${n.title ?? n.id ?? ""}`.trim(), "Its parts are written in a fixed order, all of them."); walk(n.children ?? [], under); }
      else { lose(`Flow element ${n.type ?? "?"}`, "It has no counterpart in this adapter; anything inside it is written without it."); walk(n.children ?? [], under); }
    }
  };
  walk(def.flow as Node[]);
  const loose = def.questions.filter((q) => !placed.has(q.id));
  if (loose.length) lose("Questions outside the flow", `${loose.length} question${loose.length === 1 ? " is" : "s are"} not on any page and ${loose.length === 1 ? "is" : "are"} not written.`);
  const out = [`<?xml version="1.0" encoding="UTF-8"?>`, `<survey alt="${xml(def.meta.title)}" name="Survey" state="testing" compat="153" builderCompatible="1" xmlns:builder="http://decipherinc.com/builder" xmlns:ss="http://decipherinc.com/ss">`, ...lines, "</survey>", ""].join("\n");
  return finish("decipher", def, out, "application/xml", { questions: placed.size - placeholders, placeholders, logic, pages }, losses);
}

/* =============================================================== Triple-S */

export function exportTripleS(def: SurveyDefinition): SurveyExport {
  const losses = commonLosses(def);
  const lose = (where: string, what: string, kind: ExportLoss["kind"] = "lost") => losses.push({ where, what, kind });
  const order = questionsOf(def.flow as Node[]);
  const byId = new Map(def.questions.map((q) => [q.id, q]));
  const lines: string[] = [];
  let ident = 0, pos = 1, written = 0, placeholders = 0;
  const variable = (type: string, name: string, lab: string, width: number, body: string[] = []) => {
    lines.push(`    <variable ident="${++ident}" type="${type}">`, `      <name>${xml(name)}</name>`, `      <label>${xml(lab)}</label>`, `      <position start="${pos}" finish="${pos + width - 1}"/>`, ...body.map((b) => `      ${b}`), "    </variable>");
    pos += width;
  };
  const values = (q: Question) => ["<values>", ...(q.options ?? []).map((o) => `  <value code="${xml(o.code)}">${xml(o.label)}</value>`), "</values>"];
  const width = (q: Question) => Math.max(1, ...(q.options ?? []).map((o) => String(o.code).length));
  for (const id of [...new Set(order)]) {
    const q = byId.get(id);
    if (!q || TEXTUAL.test(q.type)) continue;
    const name = qName(q), lab = plain(q.text);
    const numericCodes = (q.options ?? []).every((o) => /^-?\d+$/.test(String(o.code)));
    if ((q.type === "single_select" || q.type === "dropdown") && numericCodes) variable("single", name, lab, width(q), values(q));
    else if ((q.type === "multi_select" || q.type === "multi_dropdown") && numericCodes) variable("multiple", name, lab, (q.options ?? []).length, [...values(q).slice(0, 1), ...values(q).slice(1)]);
    else if (q.type === "matrix_single" && numericCodes) for (const r of q.rows ?? []) variable("single", `${name}_${r.code}`, `${lab}: ${plain(r.label)}`, width(q), values(q));
    else if (q.type === "numeric") {
      const v = (q.validation ?? []) as { kind: string; value?: number }[];
      const min = v.find((x) => x.kind === "min_value")?.value, max = v.find((x) => x.kind === "max_value")?.value;
      const w = Math.max(String(min ?? 0).length, String(max ?? 99999999).length);
      variable("quantity", name, lab, w, [`<values><range from="${min ?? 0}" to="${max ?? 10 ** w - 1}"/></values>`]);
      if (min === undefined || max === undefined) lose(name, "Triple-S needs a range for a quantity; one was assumed from the field width.", "weaker");
    } else if (q.type === "open_text" || q.type === "long_text") variable("character", name, lab, q.type === "long_text" ? 2000 : 255, [`<size>${q.type === "long_text" ? 2000 : 255}</size>`]);
    else { placeholders++; lose(name, CHOICE.has(q.type) || q.type === "matrix_single" ? "Its codes are not whole numbers, which Triple-S requires: the variable is not written." : `A “${q.type.replace(/_/g, " ")}” question has no Triple-S variable type here: it is not written.`); continue; }
    written++;
  }
  lose("Routing", "Triple-S describes the variables, not the questionnaire: no pages, conditions, required answers or randomisation are written.");
  const out = [`<?xml version="1.0" encoding="UTF-8"?>`, `<sss version="2.0">`, `  <survey>`, `    <name>${xml(def.meta.code ?? "SURVEY")}</name>`, `    <title>${xml(def.meta.title)}</title>`, `  <record ident="A">`, ...lines, `  </record>`, `  </survey>`, `</sss>`, ""].join("\n");
  return finish("triples", def, out, "application/xml", { questions: written, placeholders, logic: 0, pages: 0 }, losses);
}

function finish(format: ExportFormat, def: SurveyDefinition, text: string, mime: string, written: SurveyExport["written"], losses: ExportLoss[]): SurveyExport {
  const f = EXPORT_FORMATS.find((x) => x.id === format)!;
  const base = (def.meta.code || def.meta.title || "survey").replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "survey";
  const lost = losses.filter((l) => l.kind === "lost").length, weaker = losses.length - lost;
  const sentence = `${f.label}: ${written.questions} question${written.questions === 1 ? "" : "s"} written${written.logic ? ` with ${written.logic} rule${written.logic === 1 ? "" : "s"}` : ""}${written.placeholders ? `, ${written.placeholders} as a placeholder` : ""}. ${lost ? `${lost} thing${lost === 1 ? " is" : "s are"} NOT in the file` : "Nothing is left out"}${weaker ? `, ${weaker} in a weaker form` : ""}. It has not been loaded into the other platform.`;
  return { format, fileName: `${base}.${f.extension}`, mime, text, written, losses, sentence };
}

export function exportSurvey(def: SurveyDefinition, format: ExportFormat): SurveyExport {
  return format === "qsf" ? exportQsf(def) : format === "decipher" ? exportDecipher(def) : exportTripleS(def);
}

/* ============================================================ read it back */

export interface ExportCheck {
  readable: boolean;
  questions: { sent: number; readBack: number; same: number };
  differences: string[];
  sentence: string;
}

/**
 * The file read by this platform's own importer and compared with the survey. Questions are matched by variable
 * name. "Same" means the same type, the same answers with the same codes in the same order, the same number of
 * rows, and logic present where the survey has logic the adapter wrote. This says the file is coherent and that
 * nothing was dropped silently; it does not say the other platform will read it the same way.
 */
export async function verifyExport(def: SurveyDefinition, result: SurveyExport): Promise<ExportCheck> {
  const diffs: string[] = [];
  let back: SurveyDefinition | null = null;
  try {
    const src = await readSource(new TextEncoder().encode(result.text), result.fileName);
    back = src.canonical ? (mapCanonical(src.canonical, { surveyId: "export_check" }).def as SurveyDefinition | null) : null;
  } catch (e) { diffs.push(`The file could not be read back: ${(e as Error).message}`); }
  const lostAt = new Set(result.losses.map((l) => l.where));
  const sentQs = def.questions.filter((q) => !TEXTUAL.test(q.type));
  if (!back) return { readable: false, questions: { sent: sentQs.length, readBack: 0, same: 0 }, differences: diffs.length ? diffs : ["The file could not be read back as a questionnaire."], sentence: "The file could not be read back by this platform's importer." };
  const fold = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const byName = new Map(back.questions.map((q) => [fold(qName(q)), q]));
  let same = 0, found = 0;
  const family = (t: string) => (t === "dropdown" ? "single_select" : t === "multi_dropdown" ? "multi_select" : t === "long_text" && result.format === "triples" ? "open_text" : t);
  for (const q of sentQs) {
    const name = qName(q);
    if (result.format === "triples" && q.type === "matrix_single") { const rows = (q.rows ?? []).filter((r) => byName.has(fold(`${name}_${r.code}`))).length; if (rows === (q.rows ?? []).length && rows > 0) { found++; same++; } else if (!lostAt.has(name)) diffs.push(`${name}: ${rows} of ${(q.rows ?? []).length} grid rows were read back.`); continue; }
    const b = byName.get(fold(name));
    if (!b) { if (!lostAt.has(name)) diffs.push(`${name} is in the survey and was not read back from the file.`); continue; }
    found++;
    const problems: string[] = [];
    if (TEXTUAL.test(b.type)) { if (!lostAt.has(name)) problems.push(`was read back as text (${b.type}) where the survey has ${q.type}`); }
    else {
      if (family(b.type) !== family(q.type) && !(result.format === "triples" && /numeric|text/.test(q.type) && /numeric|text/.test(b.type))) problems.push(`type ${q.type} was read back as ${b.type}`);
      const a1 = (q.options ?? []).map((o) => `${o.code}=${plain(o.label)}`), a2 = (b.options ?? []).map((o) => `${o.code}=${plain(o.label)}`);
      if (CHOICE.has(q.type) || /^matrix/.test(q.type)) { if (a1.join("|") !== a2.join("|")) problems.push(`answers differ (sent ${a1.length}: ${a1.slice(0, 3).join(", ")}…; read back ${a2.length}: ${a2.slice(0, 3).join(", ")}…)`); }
      if (/^matrix/.test(q.type) && (q.rows ?? []).length !== (b.rows ?? []).length) problems.push(`${(q.rows ?? []).length} rows sent, ${(b.rows ?? []).length} read back`);
      if (result.format !== "triples" && q.displayLogic && !b.displayLogic && !lostAt.has(name)) problems.push("its display logic was written and not read back");
      if (result.format !== "triples" && !!q.required !== !!b.required) problems.push(`required: ${!!q.required} sent, ${!!b.required} read back`);
    }
    if (problems.length) diffs.push(`${name}: ${problems.join("; ")}.`); else if (!TEXTUAL.test(b.type)) same++;
  }
  const sent = sentQs.length;
  const sentence = `Read back with this platform's importer: ${found} of ${sent} question${sent === 1 ? "" : "s"} found, ${same} identical in type, answers and codes${diffs.length ? `; ${diffs.length} difference${diffs.length === 1 ? "" : "s"} listed` : ""}.`;
  return { readable: true, questions: { sent, readBack: found, same }, differences: diffs.slice(0, 200), sentence };
}
