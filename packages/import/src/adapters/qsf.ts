import { QSF_TYPE_GUIDANCE } from "../mappingDecision.js";
import type {
  CanonicalSurvey, CanonicalQuestion, CanonicalOption, CanonicalRow, CanonicalValidation, CanonicalSkip, CanonicalCustom,
  CanonicalEmbeddedField, CanonicalQuota, CFlow, CExpr, CRef, COp, CLoop, CanonicalKind, Issue, InventoryItem, CanonicalAsset,
  CanonicalSurveyOptions,
} from "../canonical.js";
import { applyRecode, recogniseQualtricsJs } from "../jsPatterns.js";
import { videoGateOf } from "../qualtricsRuntime.js";
import { plainText, exprHasRaw } from "../canonical.js";

/**
 * QUALTRICS QSF → CANONICAL (§4–§9).
 *
 * A QSF is JSON: `SurveyEntry` (name, language) and `SurveyElements`, a flat
 * list tagged by `Element`:
 *
 *   SQ   one question — type, selector, text, choices, recodes, export tag,
 *        validation, display logic, skip logic, JavaScript
 *   BL   the blocks — their questions in order, "Page Break" markers, and
 *        block options (question randomization, Loop & Merge)
 *   FL   the Survey Flow — blocks, embedded data, branches, randomizers,
 *        groups, end-of-survey elements, in the order the respondent meets them
 *   QO   quotas — a condition, a limit, an action
 *   QG   quota groups; SO survey options (back button, progress bar, header)
 *
 * Every other element kind (PROJ, STAT, RS, SC scoring, PL …) is counted in
 * `elements` and reported as ignored — the file's table of contents, so a
 * reader can see what was there and not read. Loss is never silent: what
 * is read incompletely goes into the inventory as "partial", what cannot be
 * reproduced as "unsupported", each with the reason.
 *
 * Everything the source identifies keeps its identity: QID15 stays QID15,
 * the export tag stays the variable name, a choice keeps its id AND its
 * recode value (the recode is what the data carries, so it becomes the
 * Rescript option code; the id is what logic refers to, so the mapper
 * translates through it).
 *
 * Logic is read into the canonical expression tree. Qualtrics writes a
 * condition as numbered sets of numbered expressions with `Conjuction`
 * (sic — the misspelling is Qualtrics') on every expression after the
 * first; AND binds tighter than OR, which is how the Qualtrics editor
 * evaluates it. An expression of a kind this adapter does not read — a
 * GeoIP rule, a device-type rule, a scoring category — becomes `raw` with
 * Qualtrics' own description, and an issue.
 */

type Json = Record<string, any>;
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.values(v as object) : []) as T[];
const str = (v: unknown) => (v === undefined || v === null ? "" : String(v));
const truthy = (v: unknown) => v === true || v === "true" || v === "ON" || v === 1 || v === "1";

/** the element kinds a QSF carries and what this reader does with each — the ones it does not read are still listed */
const ELEMENT_KINDS: Record<string, { handled: "read" | "ignored" | "unsupported"; note: string }> = {
  SQ: { handled: "read", note: "questions" }, BL: { handled: "read", note: "blocks" }, FL: { handled: "read", note: "survey flow" },
  QO: { handled: "read", note: "quotas" }, QG: { handled: "read", note: "quota groups" }, SO: { handled: "read", note: "survey options" },
  QC: { handled: "ignored", note: "question counts — derived, not needed" }, RS: { handled: "ignored", note: "response sets — not part of the questionnaire" },
  PROJ: { handled: "ignored", note: "project category — not part of the questionnaire" }, STAT: { handled: "ignored", note: "survey statistics — not part of the questionnaire" },
  PL: { handled: "ignored", note: "preview link — not part of the questionnaire" }, SCO: { handled: "read", note: "scoring — a category's Score piped into an embedded field is computed there from the graded answers; the categories are not kept as such" },
  /* 2026-12-08: "SC" is not scoring (that is SCO). Its payload is { ID: "Screen-Out", FL_22: 599, QO_…: 42 }: how many respondents each end of survey and quota has screened out so far — a fieldwork counter, like CS */
  SC: { handled: "ignored", note: "screen-out counts of the source's fieldwork — not part of the questionnaire" }, TR: { handled: "ignored", note: "translation statistics" },
  CS: { handled: "ignored", note: "survey-level counts" }, NT: { handled: "ignored", note: "notes" }, TB: { handled: "unsupported", note: "table of contents" },
};

export function readQsf(text: string, fileName: string, fp: string): CanonicalSurvey {
  const issues: Issue[] = [];
  const inventory: InventoryItem[] = [];
  const assets: CanonicalAsset[] = [];
  let qsf: Json;
  try { qsf = JSON.parse(text.replace(/^\uFEFF/, "")); } catch (e) {
    return empty(fileName, fp, [{ location: fileName, type: "parse", severity: "high", message: `The QSF is not valid JSON: ${(e as Error).message}`, autoAttempted: false }]);
  }
  const entry: Json = qsf.SurveyEntry ?? {};
  /* I8 (invalid-QSF corpus): a file that is JSON but not shaped like an export is said so, never imported as an empty survey in silence */
  if (!Array.isArray(qsf?.SurveyElements)) {
    return empty(fileName, fp, [{ location: fileName, type: "parse", severity: "high", message: qsf?.SurveyElements === undefined ? "The QSF has no SurveyElements — it is not a complete Qualtrics export." : "The QSF's SurveyElements is not a list — the file is damaged or was edited by hand.", suggestion: "Export the survey from Qualtrics again (Tools → Import/Export → Export Survey).", autoAttempted: false }]);
  }
  const elements: Json[] = arr(qsf.SurveyElements);
  const byType = (t: string) => elements.filter((e) => e.Element === t);
  matrixRows = new Map(byType("SQ").filter((e) => str(e.Payload?.QuestionType) === "Matrix" && e.Payload?.Choices && typeof e.Payload.Choices === "object").map((e) => [str(e.Payload.QuestionID ?? e.PrimaryAttribute), (Array.isArray(e.Payload.ChoiceOrder) && e.Payload.ChoiceOrder.length ? e.Payload.ChoiceOrder.map(String) : Object.keys(e.Payload.Choices))] as [string, string[]]));
  gridScale = new Map(); choiceRecodes = new Map(); loopSourceOf = new Map();
  for (const e of byType("SQ")) {
    const P: Json = e.Payload ?? {}; const id = str(P.QuestionID ?? e.PrimaryAttribute);
    const rec: Json = P.RecodeValues && typeof P.RecodeValues === "object" ? P.RecodeValues : {};
    if (str(P.QuestionType) === "Matrix" && P.Answers && typeof P.Answers === "object") {
      const order = Array.isArray(P.AnswerOrder) && P.AnswerOrder.length ? P.AnswerOrder.map(String) : Object.keys(P.Answers);
      gridScale.set(id, order.map((a: string) => ({ id: a, recode: numOr(rec[a], numOr(a, NaN)) })));
    } else if (P.Choices && typeof P.Choices === "object") {
      choiceRecodes.set(id, new Map(Object.keys(P.Choices).map((c) => [c, numOr(rec[c], numOr(c, NaN))] as [string, number])));
      /* a carried choice is addressed as "x<id>" and recoded under that key */
      for (const [k, v] of Object.entries(rec)) if (/^x/.test(k)) choiceRecodes.get(id)!.set(k, numOr(v, NaN));
    }
  }
  for (const el of byType("BL")) for (const b of arr<Json>(el.Payload)) {
    const lo: Json = b?.Options?.LoopingOptions ?? {};
    if (b?.ID && b?.Options?.Looping && str(b.Options.Looping) !== "None") loopSourceOf.set(str(b.ID), str(b.Options.Looping) === "Question" && lo.QID ? str(lo.QID) : null);
  }
  /* the table of contents: every element kind, counted, with what became of it */
  const kindCounts = new Map<string, number>();
  for (const e of elements) kindCounts.set(str(e.Element) || "?", (kindCounts.get(str(e.Element) || "?") ?? 0) + 1);
  const elementTable = [...kindCounts].map(([type, count]) => ({ type, count, ...(ELEMENT_KINDS[type] ?? { handled: "ignored" as const, note: "an element kind this reader does not know" }) }));
  for (const e of elementTable) if (e.handled === "unsupported") issues.push({ location: `${e.type} element`, type: "unsupported", severity: "medium", message: `The file carries ${e.count} ${e.type} element${e.count === 1 ? "" : "s"} (${e.note.split(" — ")[0]}); Rescript has no equivalent, so ${e.count === 1 ? "it was" : "they were"} not reproduced.`, suggestion: e.note.split(" — ")[1], autoAttempted: false });

  /* ------------------------------------------------------------ questions */
  const questions = new Map<string, CanonicalQuestion>();
  const qsfQ = new Map<string, Json>();
  for (const el of byType("SQ")) {
    const p: Json = el.Payload ?? {};
    const qid = str(p.QuestionID ?? el.PrimaryAttribute);
    if (!qid) continue;
    qsfQ.set(qid, p);
  }
  const languages = new Set<string>();
  for (const [qid, p] of qsfQ) questions.set(qid, readQuestion(qid, p, issues, inventory, assets, languages));
  /* a choice question with no choices at all (and none carried forward) cannot be answered — said, not left to the respondent to find */
  for (const [qid, p] of qsfQ) {
    const q = questions.get(qid)!;
    if (p.QuestionType === "MC" && ["single", "multi", "dropdown", "multi_dropdown"].includes(q.kind) && !q.options.length && !p.DynamicChoices) issues.push({ location: qid, type: "structure", severity: "high", message: `${q.variable} is a choice question with no choices in the file — respondents could not answer it.`, suggestion: "Add its answers in Studio.", autoAttempted: false, refs: [qid] });
  }

  /*
   * A grid whose rows are carried from another question has that question's items as rows ("x" + id in a locator).
   * 2026-12-10: every carry-forward locator is read, not three of them — the text-entry form, "unselected for answer
   * N", a source that is itself a grid (its ROWS are what is carried, not its scale) and a source that is itself
   * carried ("xx" + id). Conditions on such a grid named rows the import said the grid did not have.
   */
  carriedGrids = new Set([...qsfQ].filter(([, p]) => str(p.QuestionType) === "Matrix" && str(p.DynamicChoices?.Locator)).map(([qid]) => qid));
  const itemIds = (qid: string, depth = 0): string[] => {
    const q = questions.get(qid), p = qsfQ.get(qid);
    if (!q || !p || depth > 4) return [];
    const isGrid = str(p.QuestionType) === "Matrix";
    const own = isGrid ? (matrixRows.get(qid) ?? q.rows.map((r) => r.sourceId)) : q.options.map((o) => o.sourceId);
    if (own.length) return own;
    const from = /q:\/\/(QID\d+)\/ChoiceGroup\//.exec(str(p.DynamicChoices?.Locator))?.[1];
    return from && from !== qid ? itemIds(from, depth + 1).map((id) => `x${id}`) : [];
  };
  for (const [qid, p] of qsfQ) {
    if (matrixRows.get(qid)?.length || str(p.QuestionType) !== "Matrix") continue;
    const from = /q:\/\/(QID\d+)\/ChoiceGroup\//.exec(str(p.DynamicChoices?.Locator))?.[1];
    const ids = from && from !== qid ? itemIds(from).map((id) => `x${id}`) : [];
    if (ids.length) matrixRows.set(qid, ids);
  }

  // logic, now that every question exists
  for (const [qid, p] of qsfQ) {
    const q = questions.get(qid)!;
    const grid = /^matrix|^bucket$/.test(q.kind) || (q.kind === "text" && q.rows.length > 0) || (q.kind === "numeric" && q.rows.length > 0);
    if (p.DisplayLogic) q.displayLogic = readLogic(p.DisplayLogic, `${qid} · display logic`, issues);
    /*
     * A choice's own display logic. In a grid the Qualtrics "Choices" are the
     * ROWS (the statements) and the "Answers" are the columns, so a choice
     * condition belongs to the row — attaching it to the option with the same
     * number, as this used to, hid the wrong thing.
     */
    for (const [cid, c] of Object.entries<Json>(p.Choices ?? {})) {
      if (!c?.DisplayLogic) continue;
      const e = readLogic(c.DisplayLogic, `${qid} · choice ${cid} display logic`, issues);
      if (grid) { const r = q.rows.find((x) => x.sourceId === cid); if (r) r.displayLogic = e; }
      else { const o = q.options.find((x) => x.sourceId === cid); if (o) o.displayLogic = e; }
    }
    for (const [aid, a] of Object.entries<Json>(p.Answers ?? {})) {
      if (!a?.DisplayLogic || !grid) continue;
      const o = q.options.find((x) => x.sourceId === aid); if (o) o.displayLogic = readLogic(a.DisplayLogic, `${qid} · answer ${aid} display logic`, issues);
    }
    for (const s of arr<Json>(p.SkipLogic)) {
      const sk = readSkip(qid, s, issues);
      if (sk) q.skips.push(sk);
    }
    /* carry-forward: choices taken from another question's answer — a first-class Rescript feature, so it is carried as one */
    if (p.DynamicChoices?.Locator) {
      const loc = str(p.DynamicChoices.Locator);
      const m = /q:\/\/(QID\d+)\/(\w+)/.exec(loc);
      if (m) {
        /* the filter is the locator's LAST part (`q://QID1/ChoiceGroup/SelectedChoices`); reading the part after the QID found "ChoiceGroup" and carried every choice */
        const tail = loc.slice(loc.indexOf(m[1]) + m[1].length);
        const filter = /Unselected|NotSelected/.test(tail) ? "notSelected" : /Selected/.test(tail) ? "selected" : /Displayed/.test(tail) ? "displayed" : "all";
        /* `SelectedChoicesForAnswer/3` on a grid: the ROWS that were answered 3 — not "the selected choices" of a choice question */
        const forAnswer = /(?:^|\/)SelectedChoicesForAnswer\/([\w-]+)/.exec(tail)?.[1];
        /* `UnselectedChoicesForAnswer/3` (2026-12-10): the rows shown that were NOT answered 3 — it was read as "the rows not selected", which a grid does not have */
        const notForAnswer = /UnselectedChoicesForAnswer\/([\w-]+)/.exec(tail)?.[1];
        q.carryForward = { questionId: m[1], filter, into: grid ? "rows" : "options", ...(forAnswer !== undefined ? { answer: forAnswer } : {}), ...(notForAnswer !== undefined ? { notAnswer: notForAnswer } : {}) };
        q.notes.push(`choices carried forward from ${m[1]} (${tail.replace(/^\//, "")})`);
        if (!questions.has(m[1])) { issues.push({ location: `${qid} · carry-forward`, type: "reference", severity: "high", message: `${q.variable} carries choices forward from ${m[1]}, which is not in the file.`, autoAttempted: false, refs: [qid, m[1]] }); inventory.push({ feature: "carry_forward", sourceId: qid, status: "unsupported", note: `source ${m[1]} missing` }); }
      } else { issues.push({ location: `${qid} · carry-forward`, type: "unsupported", severity: "medium", message: `${q.variable} carries choices forward from “${loc}”, a locator this import does not read.`, suggestion: "Set the carry-forward source in Studio.", autoAttempted: false, refs: [qid] }); inventory.push({ feature: "carry_forward", sourceId: qid, status: "unsupported", note: loc }); }
    }
    /*
     * A grid whose SCALE POINTS come from another question (`DynamicAnswers`). The rows can be carried here; the
     * scale cannot yet, so the grid would arrive with only the scale points written on it (often none) and every
     * condition on a carried one would name an answer that does not exist. Said once, on the question.
     */
    if (grid && p.DynamicAnswers?.Locator) {
      const loc = str(p.DynamicAnswers.Locator);
      const from = /q:\/\/(QID\d+)\//.exec(loc)?.[1];
      /*
       * 2026-12-08: a grid's scale IS its option list here, and an option list can be carried. So a grid whose scale
       * comes from another question, and whose rows are its own, carries that question's choices as its scale — the
       * same carry-forward a choice question has. Only a grid that carries BOTH its rows and its scale still cannot
       * (a question has one carry-forward), and says so.
       */
      if (from && !q.carryForward && questions.has(from)) {
        const tail = loc.slice(loc.indexOf(from) + from.length);
        const filter = /Unselected|NotSelected/.test(tail) ? "notSelected" : /Selected/.test(tail) ? "selected" : /Displayed/.test(tail) ? "displayed" : "all";
        const forAnswer = /SelectedChoicesForAnswer\/([\w-]+)/.exec(tail)?.[1];
        q.carryForward = { questionId: from, filter, into: "options", ...(forAnswer !== undefined ? { answer: forAnswer } : {}) };
        q.notes.push(`scale points carried forward from ${from} (${tail.replace(/^\//, "")})`);
        inventory.push({ feature: "carry_forward", sourceId: `${qid} scale`, status: "imported", note: `scale points carried from ${from}` });
      } else {
        issues.push({ location: `${qid} · carried scale`, type: "unsupported", severity: "high", message: `${q.variable} takes its scale points (columns) from ${from ?? "another question"}${q.carryForward ? " and its rows from another question as well. A question carries one list here, so the rows are carried and" : ", which is not in the file, so"} it has only the ${q.options.length} scale point${q.options.length === 1 ? "" : "s"} written on it.`, suggestion: `Add the scale points by hand, or split the grid.`, autoAttempted: false, refs: [qid] });
        inventory.push({ feature: "carry_forward", sourceId: `${qid} scale`, status: "unsupported", note: `scale points carried from ${from ?? "another question"}` });
      }
    }
  }

  /* scoring, now that carry-forward is known (a graded choice can be a carried one: "x17" is choice 17 of the source) */
  readScoring(qsfQ, questions, byType("SCO"));
  /* a category's Score piped into a text (“You scored ${gr://SC_1/Score}”): worked out where the text is shown, from the graded answers */
  for (const q of questions.values()) {
    q.text = withScores(q.text);
    for (const o of q.options) o.label = withScores(o.label);
    for (const r of q.rows) r.label = withScores(r.label);
    if (/\$\{gr:\/\//.test(`${q.text} ${q.options.map((o) => o.label).join(" ")} ${q.rows.map((r) => r.label).join(" ")}`)) { inventory.push({ feature: "piping", sourceId: `${q.sourceId} scoring`, status: "unsupported", note: "a scoring category the file does not define" }); issues.push({ location: `${q.sourceId} · piping`, type: "unsupported", severity: "medium", message: `${q.variable} pipes the score of a scoring category the file does not define; the text shows the pipe as written.`, autoAttempted: false, refs: [q.sourceId] }); }
  }
  /* ------------------------------------------------------------ question JavaScript that is a known pattern */
  convertKnownJs(questions, qsfQ, issues, inventory);
  /* ------------------------------------------------------------ blocks */
  interface QBlock { id: string; description: string; type: string; pages: string[][]; options: Json }
  const blocks = new Map<string, QBlock>();
  let trashed = 0;
  const trashIds: string[] = [];
  const perPage = (() => { const n = Number(byType("SO")[0]?.Payload?.QuestionsPerPage); return Number.isInteger(n) && n > 0 ? n : 0; })();
  for (const el of byType("BL")) {
    for (const b of arr<Json>(el.Payload)) {
      const id = str(b.ID);
      if (!id) continue;
      if (b.Type === "Trash") { for (const x of arr<Json>(b.BlockElements)) if (x.Type === "Question" && x.QuestionID) { trashed++; trashIds.push(str(x.QuestionID)); } continue; }
      const pages: string[][] = [[]];
      for (const be of arr<Json>(b.BlockElements)) {
        if (be.Type === "Page Break") { if (pages[pages.length - 1].length) pages.push([]); }
        else if (be.Type === "Question" && be.QuestionID && questions.has(str(be.QuestionID))) pages[pages.length - 1].push(str(be.QuestionID));
        else if (be.Type === "Question" && be.QuestionID) issues.push({ location: `${id} · ${str(be.QuestionID)}`, type: "reference", severity: "high", message: `Block “${str(b.Description) || id}” places question ${str(be.QuestionID)}, which is not in the file — it was not imported.`, suggestion: "Export the survey again; if the question was deleted in Qualtrics, nothing is lost.", autoAttempted: false, refs: [str(be.QuestionID)] });
      }
      if (pages.length > 1 && pages[pages.length - 1].length === 0) pages.pop();
      /* the survey option "N questions per page" breaks every page that has more, where the author put no break */
      if (perPage > 0) { const cut: string[][] = []; for (const pg of pages) { if (pg.length <= perPage) cut.push(pg); else for (let i = 0; i < pg.length; i += perPage) cut.push(pg.slice(i, i + perPage)); } pages.splice(0, pages.length, ...cut); }
      blocks.set(id, { id, description: str(b.Description), type: str(b.Type), pages, options: b.Options ?? {} });
    }
  }
  // a trashed question is not part of the survey (unless a live block also holds it)
  for (const id of trashIds) if (![...blocks.values()].some((b) => b.pages.some((pg) => pg.includes(id)))) {
    questions.delete(id);
    /* nothing the trash held is an element of the survey — not a question, not its assets, not its options in the inventory */
    for (let i = inventory.length - 1; i >= 0; i--) if (inventory[i].sourceId === id || inventory[i].sourceId.startsWith(`${id} `)) inventory.splice(i, 1);
    for (let i = assets.length - 1; i >= 0; i--) if (assets[i].location === id || assets[i].location.startsWith(`${id} `)) assets.splice(i, 1);
  }
  if (trashed) issues.push({ location: "Trash block", type: "dropped", severity: "info", message: `${trashed} question${trashed === 1 ? " was" : "s were"} in the Qualtrics trash and ${trashed === 1 ? "was" : "were"} not imported.`, autoAttempted: false });

  /* ------------------------------------------------------------ flow */
  const flowEl = byType("FL")[0]?.Payload ?? {};
  const usedBlocks = new Set<string>();
  const readFlow = (items: Json[], path: string): CFlow[] => {
    const out: CFlow[] = [];
    for (const f of items) {
      const fid = str(f.FlowID || f.ID || `${path}.${out.length}`);
      switch (f.Type) {
        case "Block": case "Standard": case "Default": {
          const b = blocks.get(str(f.ID));
          if (!b) { issues.push({ location: `Flow · ${fid}`, type: "reference", severity: "medium", message: `The Survey Flow names block ${f.ID}, which is not in the file.`, autoAttempted: false }); break; }
          usedBlocks.add(b.id);
          out.push(blockNode(b, questions, issues));
          break;
        }
        case "EmbeddedData": {
          const fields: CanonicalEmbeddedField[] = arr<Json>(f.EmbeddedData).map((e) => embeddedField(e, fid, issues)).filter((x): x is CanonicalEmbeddedField => !!x);
          out.push({ t: "embedded", sourceId: fid, fields });
          break;
        }
        case "Branch": {
          const when = f.BranchLogic ? readLogic(f.BranchLogic, `Flow · Branch ${fid}`, issues) : { t: "const", value: true } as CExpr;
          out.push({ t: "branch", sourceId: fid, when, children: readFlow(arr(f.Flow), fid), description: plainText(f.Description) || undefined });
          break;
        }
        case "Randomizer": case "BlockRandomizer": {
          /* a BlockRandomizer is a randomizer whose children are blocks — the same thing to Rescript */
          const show = Number(f.SubSet);
          out.push({ t: "randomizer", sourceId: fid, show: Number.isFinite(show) && show > 0 ? show : undefined, even: truthy(f.EvenPresentation), children: readFlow(arr(f.Flow), fid) });
          if (f.Type === "BlockRandomizer") inventory.push({ feature: "block_randomizer", sourceId: fid, status: "imported" });
          break;
        }
        case "Group": out.push({ t: "group", sourceId: fid, title: str(f.Description) || undefined, children: readFlow(arr(f.Flow), fid) }); break;
        case "EndSurvey": {
          const o: Json = f.Options ?? {};
          const status = truthy(o.ScreenOutResponse) ? "screened" : "complete";
          /* a library message (EOSM_…) is not in the file — say so instead of writing its id where a sentence should be */
          /* the redirect's own piping (a panel id) in the canonical form, so it is piped at the end like any other text */
          out.push({ t: "end", sourceId: fid, status, redirectUrl: o.EOSRedirectURL ? qsfText(str(o.EOSRedirectURL)) : undefined });
          if (o.EOSMessage) issues.push({ location: `Flow · EndSurvey ${fid}`, type: "dropped", severity: "low", message: `The end-of-survey message ${o.EOSMessage} lives in the Qualtrics message library, which the file does not include; the end uses Rescript's default message.`, suggestion: "Paste the message into the end element in Architect.", autoAttempted: false });
          break;
        }
        case "Root": out.push(...readFlow(arr(f.Flow), fid)); break;
        default:
          out.push({ t: "unsupported", sourceId: fid, sourceType: str(f.Type), detail: plainText(f.Description) || JSON.stringify(f).slice(0, 200) });
          inventory.push({ feature: "flow_element", sourceId: fid, status: "unsupported", note: str(f.Type) });
          /* an element that WRAPS other elements (an Authenticator, a Table of Contents) still has children the respondent meets — read them, flat, so nothing behind it is lost */
          if (Array.isArray(f.Flow) && f.Flow.length) { out.push(...readFlow(arr(f.Flow), fid)); issues.push({ location: `Flow · ${f.Type} ${fid}`, type: "converted", severity: "medium", message: `The ${arr(f.Flow).length} element${arr(f.Flow).length === 1 ? "" : "s"} inside the ${f.Type} were imported in its place, without it.`, autoAttempted: true }); }
          issues.push({ location: `Flow · ${f.Type} ${fid}`, type: "unsupported", severity: f.Type === "WebService" || f.Type === "Authenticator" ? "high" : "medium", message: `A Qualtrics ${f.Type} element has no Rescript equivalent and was not reproduced.`, suggestion: f.Type === "WebService" ? "Recreate the call as an embedded-data expression or a custom script." : f.Type === "Authenticator" ? "Use the project's access settings (panel links, invitations) instead." : undefined, autoAttempted: false });
      }
    }
    return out;
  };
  let flow = readFlow(arr(flowEl.Flow), "FL");
  // blocks not in the flow: Qualtrics does not show them; keep them visible to the programmer, at the end, flagged
  for (const b of blocks.values()) {
    if (usedBlocks.has(b.id) || !b.pages.some((p) => p.length)) continue;
    issues.push({ location: `Block ${b.description || b.id}`, type: "structure", severity: "low", message: `Block “${b.description || b.id}” is not in the Survey Flow, so respondents never see it. It was imported at the end, hidden behind a branch that never applies.`, suggestion: "Place it in the flow in Architect, or delete it.", autoAttempted: true });
    flow.push({ t: "branch", sourceId: `unused_${b.id}`, when: { t: "const", value: false }, children: [blockNode(b, questions, issues)], description: "Not in the Qualtrics Survey Flow" });
  }
  if (!flow.length && blocks.size) flow = [...blocks.values()].map((b) => blockNode(b, questions, issues));

  /* ------------------------------------------------------------ quotas */
  const quotas: CanonicalQuota[] = [];
  /* cross quotas whose CELLS a condition reads one by one ("cell 0 has not been met"): each such cell must keep its own count */
  const cellRead = new Set<string>();
  { const seek = (v: Json): void => { if (!v || typeof v !== "object") return; if (str(v.LogicType) === "Quota" && str(v.QuotaType) === "Cross" && /^\d+$/.test(str(v.SubQuotaID))) cellRead.add(str(v.QuotaID)); for (const k of Object.keys(v)) seek(v[k]); }; seek(elements as unknown as Json); }
  for (const el of byType("QO")) {
    const p: Json = el.Payload ?? {};
    const id = str(p.ID ?? el.PrimaryAttribute);
    const limit = Number(p.Occurrences ?? p.Count ?? 0);
    /*
     * I5: Qualtrics names the target `Occurrences` and the current count `Count`. An export taken mid-field can carry
     * the count; most exports leave it null or 0. A count is read only beside a target, so a `Count` that is the
     * only number (older exports used it as the target) is never mistaken for completes.
     */
    const achievedRaw = p.Occurrences !== undefined && p.Occurrences !== null ? Number(p.Count) : NaN;
    const achieved = Number.isFinite(achievedRaw) && achievedRaw > 0 ? Math.floor(achievedRaw) : undefined;
    const action = str(p.QuotaAction);
    /*
     * A CROSS QUOTA (2026-11-11). `Logic` is a list of dimensions and the export carries the cells already worked
     * out (`CrossLogicDef`: one condition and one target per combination). That is Rescript's multi-cell quota:
     * one quota named as the source names it, one cell per combination. It was read as a single condition, which
     * is not what a list of dimensions is, and every such quota was reported as unreadable.
     */
    const cells = p.LogicType === "Cross" ? arr<Json>(p.CrossLogicDef).filter((c) => c && c.Logic) : [];
    /* a quota the source itself marks as broken (its condition names no question) counts nobody: not imported, said once */
    if (/q:\/\/undefined\//.test(JSON.stringify(p.Logic ?? ""))) { issues.push({ location: `Quota ${p.Name ?? id}`, type: "dropped", severity: "medium", message: `Quota “${p.Name ?? id}” has invalid logic in the source (its condition names no question), so it counts nobody there; it was not imported.`, autoAttempted: true }); continue; }
    if (cells.length) {
      const onFull = /End/i.test(action) ? "terminate" as const : /Redirect/i.test(action) ? "redirect" as const : "continue" as const;
      const before = issues.length;
      for (const [i, c] of cells.entries()) {
        const label = [...str(c.Description).matchAll(/<span class="LeftOpDesc">([\s\S]*?)<\/span>/g)].map((m) => plainText(m[1])).filter(Boolean).join(" × ") || `Cell ${i + 1}`;
        quotas.push({ sourceId: `${id}_c${i}`, name: label.slice(0, 120), limit: Math.round(Number(c.Occurrences) || 0), when: readLogic(c.Logic, `Quota ${p.Name ?? id} · cell ${label}`, issues), onFull, ...(Number(c.Count) > 0 ? { achieved: Math.floor(Number(c.Count)) } : {}), ...(cellRead.has(id) ? {} : { group: { id, name: str(p.Name) || id, limit: Number.isFinite(limit) ? limit : 0 } }) });
        if (cellRead.has(id)) quotas[quotas.length - 1].name = `${str(p.Name) || id} · ${label}`.slice(0, 120);
      }
      const fractional = cells.some((c) => !Number.isInteger(Number(c.Occurrences)));
      issues.push({ location: `Quota ${p.Name ?? id}`, type: "converted", severity: issues.length > before ? "medium" : "low", message: `Cross quota “${p.Name ?? id}” (${limit} in all) was imported as ${cellRead.has(id) ? `${cells.length} quotas, one per cell (the survey flow reads its cells one by one, so each keeps its own count)` : `one quota with ${cells.length} cells`}, each with its own condition and target${fractional ? "; targets that were fractions in the source are rounded to whole respondents" : ""}.`, suggestion: "Check the cell targets in the Quotas tab.", autoAttempted: true });
      continue;
    }
    quotas.push({
      sourceId: id, name: str(p.Name) || id, limit: Number.isFinite(limit) ? limit : 0,
      when: p.Logic ? readLogic(p.Logic, `Quota ${p.Name ?? id}`, issues) : { t: "const", value: true },
      onFull: /End/i.test(action) ? "terminate" : /Redirect/i.test(action) ? "redirect" : "continue",
      ...(achieved !== undefined ? { achieved } : {}),
    });
    if (p.LogicType && p.LogicType !== "Simple") issues.push({ location: `Quota ${p.Name ?? id}`, type: "converted", severity: "medium", message: `Quota “${p.Name ?? id}” is a ${p.LogicType} quota; it was imported as one cell with its condition.`, suggestion: "Check its cells in the Quotas tab.", autoAttempted: true });
  }
  /*
   * QUOTA GROUPS. A Qualtrics group bundles quotas that are read together
   * ("Gender": Male, Female). Rescript's own shape for that is one quota with
   * a cell per member, so a group becomes exactly that. Membership is read
   * from the group (its quota list) or from the quota (its group id),
   * whichever the export carries.
   */
  for (const el of byType("QG")) {
    const g: Json = el.Payload ?? {};
    const gid = str(g.ID ?? el.PrimaryAttribute);
    const gname = str(g.Name ?? el.SecondaryAttribute) || gid;
    const listed = [...arr<Json>(g.Quotas), ...arr<Json>(g.QuotaIDs), ...arr<Json>(g.Members)].map((x) => str(typeof x === "object" && x ? (x.ID ?? x.QuotaID) : x));
    const members = quotas.filter((q) => listed.includes(q.sourceId)
      || byType("QO").some((qo) => str(qo.Payload?.ID ?? qo.PrimaryAttribute) === q.sourceId && [qo.Payload?.QuotaGroupID, qo.Payload?.QuotaGroup, qo.Payload?.GroupID].map(str).includes(gid)));
    for (const m of members) m.group = { id: gid, name: gname };
    issues.push(members.length
      ? { location: `Quota group ${gname}`, type: "converted", severity: "low", message: `Quota group “${gname}” was imported as one quota with ${members.length} cell${members.length === 1 ? "" : "s"}.`, suggestion: "Check its cells and its full action in the Quotas tab — Qualtrics' cross-quota options (place in one / all) are not carried.", autoAttempted: true }
      : { location: `Quota group ${gname}`, type: "unsupported", severity: "medium", message: `Quota group “${gname}” lists no quota this import recognised; its quotas were imported one by one.`, autoAttempted: false });
  }

  /* ------------------------------------------------------------ survey options, survey-level JS / header */
  const custom: CanonicalCustom[] = [];
  const so: Json = byType("SO")[0]?.Payload ?? {};
  if (typeof so.Header === "string" && /<script/i.test(so.Header)) custom.push({ language: "javascript", code: so.Header, location: "survey header", role: "survey-wide JavaScript in the header", refs: refsIn(so.Header) });
  for (const c of custom) { issues.push({ location: c.location, type: "custom_logic", severity: "high", message: "Survey-wide JavaScript in the look & feel header has no Rescript equivalent.", suggestion: "Analyze it in Intelligent mode, or rewrite it as a custom script.", autoAttempted: false, refs: c.refs }); inventory.push({ feature: "custom_js", sourceId: c.location, status: "unsupported", note: "kept, disabled" }); }
  for (const u of imageUrls(str(so.Header)).concat(imageUrls(str(so.Footer)))) assets.push(asset(u, "survey header", "header"));
  const options: CanonicalSurveyOptions = {};
  if (so.BackButton !== undefined) { options.backButton = truthy(so.BackButton); inventory.push({ feature: "survey_option", sourceId: "BackButton", status: "imported" }); }
  if (so.ProgressBarDisplay !== undefined) { const pb = str(so.ProgressBarDisplay); options.progressBar = pb === "None" || pb === "" ? "none" : /Verbose/.test(pb) ? "verbose" : "text"; inventory.push({ feature: "survey_option", sourceId: "ProgressBarDisplay", status: "imported" }); }
  if (typeof so.NextButton === "string" && so.NextButton.trim()) { options.nextLabel = plainText(so.NextButton).slice(0, 40); inventory.push({ feature: "survey_option", sourceId: "NextButton", status: "imported" }); }
  if (typeof so.PreviousButton === "string" && so.PreviousButton.trim()) { options.backLabel = plainText(so.PreviousButton).slice(0, 40); inventory.push({ feature: "survey_option", sourceId: "PreviousButton", status: "imported" }); }
  /*
   * THE OTHER SURVEY OPTIONS (2026-12-08). Seven keys used to be listed as "no equivalent" whenever they were present
   * at all — so "PublicSurvey", "No" and "None", which are Qualtrics' defaults, were 860 findings across 134 files,
   * and the options that do something were not read. Each key is now one of: carried to the setting that does the
   * same here; the default, which needs nothing; or reported with what it did in the source.
   */
  const opt = (sourceId: string, status: "imported" | "partial" | "unsupported", note?: string) => inventory.push({ feature: "survey_option", sourceId, status, ...(note ? { note } : {}) });
  const on = (v: unknown) => truthy(v) || /^(yes|on)$/i.test(str(v));
  if (perPage > 0) opt("QuestionsPerPage", "imported", `pages are broken every ${perPage} question${perPage === 1 ? "" : "s"}`);
  if (so.BallotBoxStuffingPrevention !== undefined) {
    /* one response per respondent is what a survey does here unless retakes are allowed */
    options.allowRetake = !on(so.BallotBoxStuffingPrevention);
    const behave = str(so.BallotBoxStuffingPreventionBehavior);
    if (on(so.BallotBoxStuffingPrevention) && behave === "Redirect" && typeof so.BallotBoxStuffingPreventionURL === "string" && so.BallotBoxStuffingPreventionURL) opt("BallotBoxStuffingPrevention", "partial", "a second visit is refused, but is not sent to the source's redirect address");
    else opt("BallotBoxStuffingPrevention", "imported", on(so.BallotBoxStuffingPrevention) ? "one response per respondent" : "retakes allowed");
  }
  if (so.RecaptchaV3 !== undefined) { options.botChallenge = options.botChallenge || on(so.RecaptchaV3); opt("RecaptchaV3", "imported", on(so.RecaptchaV3) ? "the survey link's own bot challenge is switched on (it is not reCAPTCHA)" : undefined); }
  if (str(so.SurveyTermination) === "Redirect" && typeof so.EOSRedirectURL === "string" && so.EOSRedirectURL.trim()) {
    const url = qsfText(so.EOSRedirectURL.trim());
    if (unconvertedPiping(url).length) opt("SurveyTermination", "partial", "the end-of-survey redirect has piping that could not be converted");
    else { options.endRedirect = url; opt("SurveyTermination", "imported", "the survey ends by redirecting"); }
  } else if (str(so.SurveyTermination) === "DisplayMessage") opt("SurveyTermination", "partial", "the end message is in the Qualtrics message library, not in the file; the standard end page is shown");
  if (on(so.SaveAndContinue)) opt("SaveAndContinue", "imported", "a respondent who returns resumes where they left");
  if (str(so.PartialData) && !/^no$/i.test(str(so.PartialData))) opt("PartialData", "partial", `incomplete responses are kept as they are given; the source closed them after “${str(so.PartialData).replace(/^\+/, "")}”`);
  /*
   * 2026-12-09: auto-advance IS a setting of the survey (engine autoNext.ts, `branding.layout.autoAdvance`): a page
   * whose questions each take one answer moves on once they are answered. The first reading of this option said the
   * survey had no such behaviour; that was wrong — the option was simply not carried.
   */
  if (on(so.Autoadvance) || on(so.AutoadvancePages)) { options.autoAdvance = true; opt("Autoadvance", "imported", "a page of single-answer questions moves on once they are answered"); }
  if (on(so.AnonymizeResponse)) opt("AnonymizeResponse", "unsupported", "anonymized responses — set what is collected in the project's settings");
  if (str(so.SurveyProtection) && str(so.SurveyProtection) !== "PublicSurvey") opt("SurveyProtection", "unsupported", `survey access “${str(so.SurveyProtection)}” — set the link's access mode by hand`);
  if (on(so.PasswordProtection)) opt("PasswordProtection", "unsupported", "a survey password — set the link's access to “password” and choose one");
  if (on(so.ResponseSummary)) opt("ResponseSummary", "unsupported", "a summary of the respondent's answers at the end");
  if (str(so.SurveyExpiration) && !/^none$/i.test(str(so.SurveyExpiration)) && so.SurveyExpiration !== null) opt("SurveyExpiration", "unsupported", "the survey's opening and closing dates are not in the file — set the fieldwork window by hand");
  if (on(so.RelevantID)) opt("RelevantID", "unsupported", "Qualtrics' own fraud score (RelevantID) is not available — conditions on its fields read the survey's own fraud and duplicate measures, and the project's quality checks apply");
  if (on(so.DetectDuplicateRespondents)) opt("DetectDuplicateRespondents", "unsupported", "Qualtrics' duplicate-respondent detection across surveys");

  /* the look and feel's own CSS, and any <style> the header carries: read by the mapper against this survey's page (qualtricsCss.ts) */
  const lookCss = [typeof so.CustomStyles?.customCSS === "string" ? so.CustomStyles.customCSS : "", ...[...str(so.Header).matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1])].map((x) => x.trim()).filter(Boolean).join("\n");

  return {
    source: { platform: "qualtrics", format: "qsf", fileName, title: str(entry.SurveyName) || undefined, language: str(entry.SurveyLanguage) || undefined, fingerprint: fp },
    ...(lookCss ? { lookCss } : {}),
    questions: [...questions.values()], flow, embedded: [], quotas, custom, issues,
    assets, languages: [...languages].sort(), options, inventory, elements: elementTable,
  };
}

function empty(fileName: string, fp: string, issues: Issue[]): CanonicalSurvey {
  return { source: { platform: "qualtrics", format: "qsf", fileName, fingerprint: fp }, questions: [], flow: [], embedded: [], quotas: [], custom: [], issues, inventory: [], assets: [], elements: [] };
}

/* ------------------------------------------------------------ assets */

/** every image URL in a piece of HTML */
export function imageUrls(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) out.push(m[1]);
  return out;
}
const asset = (url: string, location: string, role: CanonicalAsset["role"]): CanonicalAsset => ({
  url, location, role,
  hosting: /^IM_[A-Za-z0-9]+$/.test(url) ? "library_id" : /qualtrics\.com|\/ControlPanel\/Graphic\.php|\/CP\/Graphic\.php/i.test(url) ? "platform" : "external",
});

/* ------------------------------------------------------------ question */

function readQuestion(qid: string, p: Json, issues: Issue[], inventory: InventoryItem[] = [], assets: CanonicalAsset[] = [], languages: Set<string> = new Set()): CanonicalQuestion {
  const type = str(p.QuestionType), sel = str(p.Selector), sub = str(p.SubSelector);
  const val: Json = p.Validation?.Settings ?? {};
  const notes: string[] = [];
  const custom: CanonicalCustom[] = [];
  let confidence: CanonicalQuestion["confidence"] = "confirmed";
  const q: CanonicalQuestion = {
    sourceId: qid, variable: str(p.DataExportTag) || qid, text: qsfText(str(p.QuestionText)), kind: "unknown", sourceType: [type, sel, sub].filter(Boolean).join("/"),
    options: [], rows: [], required: val.ForceResponse === "ON", validation: [], skips: [], custom, confidence, notes,
  };
  /* images in the question text: kept in the HTML, listed as assets so the report can say where they are hosted */
  for (const u of imageUrls(str(p.QuestionText))) assets.push(asset(u, qid, "question_text"));
  /*
   * A choice label that is an image (a Qualtrics "graphic" choice) becomes an
   * option with `imageUrl` — the picture Rescript options already carry — and
   * the alt text or the remaining words as its label.
   */
  const optionImage = (cid: string, html: string): { label: string; imageUrl?: string } => {
    const urls = imageUrls(html);
    if (!urls.length) return { label: qsfText(html) };
    const alt = /\balt\s*=\s*["']([^"']*)["']/i.exec(html)?.[1];
    const rest = plainText(html.replace(/<img\b[^>]*>/gi, ""));
    assets.push(asset(urls[0], `${qid} · option ${cid}`, "option_image"));
    return { label: qsfText(rest || alt || `Image ${cid}`), imageUrl: urls[0] };
  };
  if (val.ForceResponse === "RequestResponse") notes.push("Qualtrics “request response” (soft required) — imported as optional");
  const order = (ids: unknown, obj: Json | undefined): string[] => { const o = arr<unknown>(ids).map(str).filter((x) => obj && x in obj); return o.length ? o : Object.keys(obj ?? {}); };
  const recode: Json = p.RecodeValues ?? {};
  const choices = (): CanonicalOption[] => order(p.ChoiceOrder, p.Choices).map((cid) => {
    const c: Json = p.Choices[cid] ?? {};
    const code = recode[cid] !== undefined && recode[cid] !== "" ? recode[cid] : cid;
    const img = optionImage(cid, str(c.Display));
    return {
      sourceId: cid, code: /^-?\d+$/.test(str(code)) ? Number(code) : str(code), label: img.label, ...(img.imageUrl ? { imageUrl: img.imageUrl } : {}),
      ...(truthy(c.ExclusiveAnswer) ? { exclusive: true } : {}), ...(truthy(c.TextEntry) ? { otherSpecify: true } : {}),
    } as CanonicalOption;
  });
  const answers = (): CanonicalOption[] => order(p.AnswerOrder, p.Answers).map((aid) => {
    const a: Json = p.Answers[aid] ?? {};
    const rv: Json = p.RecodeValues ?? {};
    const code = rv[aid] ?? aid;
    return { sourceId: aid, code: /^-?\d+$/.test(str(code)) ? Number(code) : str(code), label: qsfText(str(a.Display)), ...(truthy(a.ExclusiveAnswer) ? { exclusive: true } : {}) };
  });
  const rowsFromChoices = (): CanonicalRow[] => order(p.ChoiceOrder, p.Choices).map((cid) => ({ sourceId: cid, code: str(p.ChoiceDataExportTags?.[cid] || cid), label: qsfText(str(p.Choices[cid]?.Display)), ...(type === "Matrix" && truthy(p.Choices[cid]?.TextEntry) ? { otherSpecify: true } : {}) }));
  const set = (kind: CanonicalKind) => { q.kind = kind; };

  switch (type) {
    case "MC": {
      q.options = choices();
      if (/^(SAVR|SAHR|SACOL|SB|NPS|TB)$/.test(sel) || sel === "") set(sel === "NPS" ? "nps" : "single");
      else if (/^(MAVR|MAHR|MACOL|MSB)$/.test(sel)) set("multi");
      else if (sel === "DL") set("dropdown");
      else { set("single"); notes.push(`selector ${sel} imported as a single choice`); confidence = "review"; }
      if (sel === "NPS") q.options = [];
      break;
    }
    case "TE": {
      const ct = str(val.ContentType);
      if (sel === "FORM") { set("text"); q.rows = rowsFromChoices(); notes.push("a form of several text fields"); }
      else if (ct === "ValidNumber" || ct === "ValidNumericRange") set("numeric");
      else if (ct === "ValidEmail") set("email");
      else if (ct === "ValidDate") set("date");
      else set(sel === "SL" || sel === "PW" ? "text" : "textarea");
      if (sel === "PW") notes.push("a password field — imported as a plain text field");
      break;
    }
    case "Matrix": {
      q.rows = rowsFromChoices();
      q.options = answers();
      if (sel === "Likert" && sub === "MultipleAnswer") set("matrix_multi");
      else if (sel === "Likert" && sub === "DL") set("matrix_dropdown");
      /*
       * 2026-12-09: a text matrix or a constant-sum matrix with SEVERAL columns is a mixed grid whose columns all take
       * text (or a number) — the shape a side-by-side has. It used to be imported as a one-field-a-row grid, which
       * drew one field where the source had three to six and lost the rest.
       */
      else if ((sel === "TE" || sel === "CS") && q.options.length > 1) {
        set("matrix_mixed");
        q.columns = q.options.map((o) => ({ sourceId: o.sourceId, label: o.label, responseType: sel === "TE" ? "text" as const : "numeric" as const, options: [] }));
        q.options = [];
        notes.push(sel === "TE" ? "a text matrix with several columns — a mixed grid of text columns" : "a constant-sum matrix with several columns — a mixed grid of number columns");
        if (sel === "CS") { confidence = "review"; issues.push({ location: qid, type: "converted", severity: "medium", message: `${q.variable} is a constant-sum matrix with ${q.columns.length} columns; every column is here, as numbers, but the total each must add up to is not enforced.`, suggestion: "Add a column total rule in Studio if the totals matter.", autoAttempted: true, refs: [qid] }); }
      }
      else if (sel === "TE") set("matrix_text");
      else if (sel === "CS") { set("matrix_numeric"); notes.push("a constant-sum matrix"); confidence = "review"; }
      else if (sel === "MaxDiff") { set("maxdiff"); confidence = "review"; notes.push("a Qualtrics MaxDiff matrix — Rescript MaxDiff runs from a design; the items were kept as rows"); }
      else if (sel === "RO") { set("ranking"); confidence = "review"; notes.push("a rank-order matrix imported as a ranking of the rows"); q.options = q.rows.map((r) => ({ sourceId: r.sourceId, code: /^\d+$/.test(r.code) ? Number(r.code) : r.code, label: r.label })); q.rows = []; }
      else if (sel === "Bipolar") { set("matrix_single"); q.variantHint = "matrix.semantic"; notes.push("a bipolar matrix imported as a semantic-differential grid"); }
      else if (sel === "Profile") { set("matrix_single"); confidence = "review"; notes.push("a profile matrix — Qualtrics lets each row carry its own answer set; the shared columns were imported"); issues.push({ location: qid, type: "converted", severity: "medium", message: `${q.variable} is a profile matrix; it was imported as a single-answer grid with one shared set of columns.`, autoAttempted: true, refs: [qid] }); }
      else { set("matrix_single"); if (sel !== "Likert") { notes.push(`matrix selector ${sel} imported as a single-answer grid`); confidence = "review"; } }
      if (sel === "Likert" && sub === "SingleAnswer") q.variantHint = "matrix.likert";
      /* a required grid requires every row — that is what Qualtrics "force response" means on a matrix */
      break;
    }
    case "Slider": {
      const cfg: Json = p.Configuration ?? {};
      const opts = choices();
      if (sel === "STAR") { set("stars"); q.settings = { minValue: 1, maxValue: Number(cfg.StarCount ?? 5) }; }
      else if (opts.length <= 1) { set("slider"); q.settings = { minValue: Number(cfg.CSSliderMin ?? 0), maxValue: Number(cfg.CSSliderMax ?? 100) }; }
      else { set("matrix_numeric"); q.rows = rowsFromChoices(); q.settings = { minValue: Number(cfg.CSSliderMin ?? 0), maxValue: Number(cfg.CSSliderMax ?? 100) }; notes.push(`${opts.length} sliders imported as a numeric grid`); confidence = "review"; }
      break;
    }
    case "RO": set("ranking"); q.options = choices(); break;
    case "CS": { set("constant_sum"); q.options = choices(); const total = Number(p.Validation?.Settings?.ChoiceTotal ?? p.Configuration?.CSTotal); if (Number.isFinite(total) && total > 0) q.validation.push({ kind: "sum_equals", value: total }); break; }
    case "DB": {
      set("descriptive"); q.required = false;
      /* a graphic block: the picture is a library id or a URL — carried as an image in the text, and listed as an asset */
      if (sel === "GRB" || p.Graphic) {
        const ref = str(p.GraphicUrl || p.Graphic);
        if (ref) {
          const a = asset(ref, qid, "graphic"); assets.push(a);
          const src = a.hosting === "library_id" ? "" : ref;
          q.text = `${q.text}${q.text ? "\n" : ""}${src ? `<p><img src="${src}" alt="${plainText(str(p.GraphicDescription)) || "Image"}" /></p>` : `<p><em>[Image ${ref}${p.GraphicDescription ? ` — ${plainText(str(p.GraphicDescription))}` : ""} from the Qualtrics library — upload it here]</em></p>`}`;
          if (a.hosting === "library_id") { confidence = "review"; notes.push(`graphic ${ref} is a Qualtrics library id with no URL in the file`); }
        }
      }
      break;
    }
    case "FileUpload": set("file_upload"); break;
    case "Draw": set("signature"); if (sel !== "Signature") { notes.push(`a Qualtrics ${type}/${sel} imported as a signature field`); confidence = "review"; } break;
    case "PGR": {
      /* pick, group and rank: items dragged into named groups — Rescript's bucket grid (rows = items, options = groups) */
      set("bucket"); confidence = "review";
      q.rows = rowsFromChoices();
      q.options = arr<unknown>(p.Groups).map((g, i) => ({ sourceId: String(i + 1), code: i + 1, label: plainText(str(g)) || `Group ${i + 1}` }));
      notes.push("a pick-group-rank question imported as a bucket sort: the rank within each group is not carried");
      issues.push({ location: qid, type: "converted", severity: "medium", message: `${q.variable} is a pick, group and rank question; it was imported as a drag-into-groups grid. The order within each group is not recorded.`, suggestion: "Add a ranking question per group if the order matters.", autoAttempted: true, refs: [qid] });
      break;
    }
    case "HeatMap": case "HotSpot": set("hotspot"); confidence = "review"; notes.push(`a Qualtrics ${type} — the image regions must be redrawn`); break;
    case "Timing": case "Meta":
      set("hidden"); q.required = false; confidence = "review";
      if (type === "Timing") {
        /* "enable submit after" / "auto-advance after" — S4b's native page timer carries both; 0 means off in Qualtrics */
        const cfg: Json = p.Configuration ?? {};
        const minS = Math.round(Number(cfg.MinSeconds ?? 0)), maxS = Math.round(Number(cfg.MaxSeconds ?? 0));
        const pageTimer: Record<string, number> = {};
        if (Number.isFinite(minS) && minS >= 1) pageTimer.minSeconds = Math.min(minS, 3600);
        if (Number.isFinite(maxS) && maxS >= 1) pageTimer.limitSeconds = Math.min(maxS, 3600);
        if (Object.keys(pageTimer).length) { q.settings = { ...(q.settings ?? {}), pageTimer }; notes.push(`a page timer with ${pageTimer.minSeconds ? `Next after ${pageTimer.minSeconds} s` : ""}${pageTimer.minSeconds && pageTimer.limitSeconds ? " and " : ""}${pageTimer.limitSeconds ? `auto-advance after ${pageTimer.limitSeconds} s` : ""} — a native page timer; the hidden variable keeps its place in the data map`); }
      }
      notes.push(type === "Timing" ? "a page timer — Rescript records page timings itself; kept as a hidden variable for the data map" : "browser metadata — Rescript records user agent and device itself; kept as a hidden variable");
      break;
    case "SBS": {
      /*
       * Side by side: the shared Choices are the rows; each AdditionalQuestion
       * is a column with its own answer type and its own answers. Rescript's
       * mixed grid (composite, matrix.mixed) is exactly that shape, so every
       * column comes across — the data columns are named <variable>_<column>_<row>
       * where Qualtrics wrote <variable>#<column>_<row>.
       */
      q.rows = rowsFromChoices();
      const aq = Object.entries<Json>(p.AdditionalQuestions ?? {}).sort((a, b) => Number(a[0]) - Number(b[0]));
      if (!aq.length) { set("matrix_single"); q.options = answers(); confidence = "review"; notes.push("a side-by-side question with no columns in the file — imported as a single grid"); break; }
      set("matrix_mixed");
      q.columns = aq.map(([cid, c]) => {
        const ct = str(c.QuestionType), cs = str(c.Selector);
        const responseType = ct === "TE" ? (str(c.Validation?.Settings?.ContentType) === "ValidNumber" ? "numeric" : "text") : /^(MAVR|MAHR|MACOL|MSB)$/.test(cs) ? "multi" : cs === "DL" ? "dropdown" : "single";
        const ansOrder = arr<unknown>(c.AnswerOrder).map(str).filter((x) => c.Answers && x in c.Answers);
        const ids = ansOrder.length ? ansOrder : Object.keys(c.Answers ?? {});
        const options: CanonicalOption[] = responseType === "text" || responseType === "numeric" ? [] : ids.map((aid) => { const rv = c.RecodeValues?.[aid]; const code = rv !== undefined && rv !== "" ? rv : aid; return { sourceId: aid, code: /^-?\d+$/.test(str(code)) ? Number(code) : str(code), label: qsfText(str(c.Answers?.[aid]?.Display)) }; });
        if (!options.length && responseType !== "text" && responseType !== "numeric") notes.push(`column ${cid} has no answers in the file`);
        return { sourceId: cid, label: qsfText(str(c.QuestionText)) || `Column ${cid}`, responseType, options };
      });
      notes.push(`a side-by-side question with ${aq.length} column${aq.length === 1 ? "" : "s"} — imported as a mixed grid; data columns are <variable>_<column>_<row>`);
      break;
    }
    case "Captcha":
      /*
       * 2026-12-10: a captcha question is a check at a place the author chose. It becomes the survey's own
       * verification question there (engine verification.ts): a word drawn as a picture that the respondent types,
       * and the page does not move on until it matches. (2026-12-09 had made it a hidden variable and switched on
       * the link's challenge, which runs somewhere else and needs keys the project may not have.)
       */
      set("text"); q.required = true;
      q.settings = { ...(q.settings ?? {}), verification: { kind: "typed", onFail: "block" } };
      if (!plainText(q.text)) q.text = "Please confirm you are a person.";
      notes.push("a captcha — imported as a verification question (a word to type from a picture)");
      issues.push({ location: qid, type: "converted", severity: "low", message: `${q.variable} is a Qualtrics captcha. It is now a verification question in the same place: the respondent types a word shown as a picture, and cannot continue until it matches. It is the survey's own check, not reCAPTCHA.`, suggestion: "Preview the page. The link's bot challenge can be switched on as well, in the deployment's access settings.", autoAttempted: true, refs: [qid] });
      break;
    case "DD": case "HL":
      set("unknown"); confidence = "unsupported";
      issues.push({ location: qid, type: "unsupported", severity: "high", message: `${q.variable} is a Qualtrics ${q.sourceType} question. ${QSF_TYPE_GUIDANCE[type].note}`, suggestion: type === "DD" ? "Rebuild it as single.cascade (two levels) or one dropdown per level." : "Rebuild it as a Text Highlighter (Text / Open End): paste the passage and add the categories as its tags.", autoAttempted: false, refs: [qid] });
      break;
    default:
      set("unknown"); confidence = "unsupported";
      issues.push({ location: qid, type: "unsupported", severity: "high", message: `${q.variable} is a Qualtrics ${q.sourceType} question, which has no Rescript equivalent.`, suggestion: "Rebuild it in Studio; a placeholder keeps its position.", autoAttempted: false, refs: [qid] });
  }
  inventory.push({ feature: "question", sourceId: qid, status: q.kind === "unknown" ? "unsupported" : (confidence as string) === "review" || (confidence as string) === "ambiguous" ? "partial" : "imported", note: q.kind === "unknown" ? q.sourceType : notes[notes.length - 1] });

  /* hidden from respondents, kept in the data (DataVisibility) */
  if (truthy(p.DataVisibility?.Hidden)) { q.settings = { ...(q.settings ?? {}), hidden: true }; notes.push("hidden from respondents in Qualtrics (DataVisibility) — hidden here too"); }

  /* a default answer: a pre-selected choice, or prefilled text */
  const dc: Json = p.DefaultChoices ?? {};
  if (Object.keys(dc).length) {
    const picked = Object.entries<Json>(dc).filter(([, v]) => v && (truthy(v.Selected) || typeof v.Text === "string" && v.Text !== "" || typeof v.Value === "string" && v.Value !== ""));
    if (picked.length) {
      let value: unknown;
      if (type === "TE") value = str(picked[0][1].Text ?? picked[0][1].Value);
      else if (q.kind === "multi") value = picked.map(([cid]) => q.options.find((o) => o.sourceId === cid)?.code ?? cid);
      else if (q.kind === "single" || q.kind === "dropdown" || q.kind === "nps") value = q.options.find((o) => o.sourceId === picked[0][0])?.code ?? picked[0][0];
      if (value !== undefined) { q.settings = { ...(q.settings ?? {}), defaultValue: value }; inventory.push({ feature: "default_value", sourceId: qid, status: "imported" }); }
      else { inventory.push({ feature: "default_value", sourceId: qid, status: "unsupported", note: `a default on a ${q.sourceType}` }); notes.push("the Qualtrics default answer was not carried for this type"); }
    }
  }

  /* layout and formatting the schema has a home for */
  const cfg: Json = p.Configuration ?? {};
  if (truthy(cfg.RepeatHeaders) || (typeof cfg.RepeatHeaders === "string" && /^(middle|top|both)$/i.test(cfg.RepeatHeaders))) q.settings = { ...(q.settings ?? {}), headerRepeat: "auto" };
  if (cfg.LabelPosition && /^(SIDE|LEFT)$/i.test(str(cfg.LabelPosition))) q.settings = { ...(q.settings ?? {}), fieldLabelPosition: "left" };
  else if (cfg.LabelPosition && /^(TOP|ABOVE)$/i.test(str(cfg.LabelPosition))) q.settings = { ...(q.settings ?? {}), fieldLabelPosition: "above" };
  if (type === "Slider") {
    const nd = Number(cfg.NumDecimals); if (Number.isFinite(nd) && nd > 0) q.settings = { ...(q.settings ?? {}), decimalPlaces: Math.min(10, nd) };
    if (cfg.GridLines !== undefined || cfg.SnapToGrid !== undefined) notes.push("slider grid lines / snapping are not carried");
    if (truthy(cfg.NotApplicable)) notes.push("the slider's “not applicable” option was not carried");
  }

  /* validation */
  const vt = str(val.Type);
  if (vt === "ContentType") {
    const ct = str(val.ContentType);
    if (ct === "ValidNumber" || ct === "ValidNumericRange") {
      const n: Json = val.ValidNumber ?? {};
      if (n.Min !== undefined && n.Min !== "") q.validation.push({ kind: "min_value", value: Number(n.Min) });
      if (n.Max !== undefined && n.Max !== "") q.validation.push({ kind: "max_value", value: Number(n.Max) });
      if (str(n.NumDecimals) === "0") q.validation.push({ kind: "integer" });
      else if (Number.isFinite(Number(n.NumDecimals)) && str(n.NumDecimals) !== "") q.settings = { ...(q.settings ?? {}), decimalPlaces: Math.min(10, Number(n.NumDecimals)) };
    } else if (ct === "ValidEmail") q.validation.push({ kind: "email" });
    else if (/URL/i.test(ct)) q.validation.push({ kind: "url" });
    else if (/Phone/.test(ct)) q.validation.push({ kind: "phone" });
    else if (/Zip/.test(ct)) q.validation.push({ kind: "zip" });
    else if (ct === "ValidDate") { /* the type carries it */ }
    else if (ct === "ValidTextOnly") q.validation.push({ kind: "pattern", value: "^[^0-9]*$" });
    else if (ct) { notes.push(`content validation ${ct} was not carried`); issues.push({ location: `${qid} · validation`, type: "validation", severity: "medium", message: `${q.variable} uses Qualtrics content validation “${ct}”, which has no direct equivalent.`, suggestion: "Add a pattern rule in Studio.", autoAttempted: false, refs: [qid] }); inventory.push({ feature: "validation", sourceId: `${qid} ${ct}`, status: "unsupported", note: `content validation ${ct}` }); }
    if (ct === "ValidDate" && val.ValidDate?.DateFormat) { notes.push(`date format ${str(val.ValidDate.DateFormat)} — Rescript formats dates by the respondent's locale`); inventory.push({ feature: "validation", sourceId: `${qid} ValidDate`, status: "partial", note: "the date format is the locale's, not the fixed Qualtrics format" }); }
  } else if (vt === "MinChoices" || vt === "MaxChoices" || vt === "ChoiceRange" || vt === "ExactChoices") {
    const mn = Number(val.MinChoices), mx = Number(val.MaxChoices);
    if (Number.isFinite(mn) && mn > 0) q.validation.push({ kind: "min_selections", value: mn });
    if (Number.isFinite(mx) && mx > 0) q.validation.push({ kind: "max_selections", value: mx });
  } else if (vt === "CharRange" || vt === "TextLength") {
    const mn = Number(val.MinChars), mx = Number(val.MaxChars);
    if (Number.isFinite(mn) && mn > 0) q.validation.push({ kind: "min_length", value: mn });
    if (Number.isFinite(mx) && mx > 0) q.validation.push({ kind: "max_length", value: mx });
  } else if (vt === "MinChar" || vt === "TotalChar") {
    /* "at least N characters", and with TotalChar "at most M" as well */
    const mn = Number(val.MinChars), mx = Number(val.TotalChars);
    if (Number.isFinite(mn) && mn > 0) q.validation.push({ kind: "min_length", value: mn });
    if (vt === "TotalChar" && Number.isFinite(mx) && mx > 0) q.validation.push({ kind: "max_length", value: mx });
    if (!q.validation.some((v) => v.kind === "min_length" || v.kind === "max_length")) inventory.push({ feature: "validation", sourceId: `${qid} ${vt}`, status: "unsupported", note: `validation type ${vt} with no length` });
  } else if (vt === "CustomValidation") {
    /*
     * 2026-12-08: a custom validation IS a condition — "accept the answer when this holds" — over the same locators
     * display logic uses. It was kept as a note and never enforced. It is now a condition rule on the question; the
     * mapper turns "must hold" into the rule's "fails when".
     */
    const logic = val.CustomValidation?.Logic;
    const expr = logic ? readLogic(logic, `${qid} · custom validation`, issues) : undefined;
    const msg = plainText(str(val.CustomValidation?.Message?.description ?? ""));
    if (expr && !exprHasRaw(expr)) q.validation.push({ kind: "condition", must: expr, ...(msg ? { message: msg } : {}) });
    else {
      custom.push({ language: "qualtrics", code: JSON.stringify(logic ?? val.CustomValidation ?? {}), location: qid, role: "custom validation", refs: [...new Set(JSON.stringify(logic ?? {}).match(/QID\d+/g) ?? [])] });
      issues.push({ location: `${qid} · validation`, type: "custom_logic", severity: "medium", message: `${q.variable} has Qualtrics custom validation that could not be read as a condition; it is kept in the question's notes and is not enforced.`, suggestion: "Recreate it as a Condition validation rule in Studio.", autoAttempted: !!expr, refs: [qid] });
      inventory.push({ feature: "validation", sourceId: `${qid} CustomValidation`, status: "unsupported", note: "custom validation kept in the question's notes" });
    }
  } else if (vt === "AllRanks" || vt === "ChoicesTotal" || vt === "ForceResponse") {
    /* carried by the type itself: a required ranking ranks everything, a constant sum reads ChoiceTotal above */
    if (vt === "AllRanks" && !q.required) { notes.push("“all ranks” without force response — imported as optional"); inventory.push({ feature: "validation", sourceId: `${qid} AllRanks`, status: "partial", note: "rank-all is enforced only when the question is required" }); }
  } else if (vt === "AITextAnalysis") {
    /* carried below, with the same setting on any other validation type */
  } else if (vt && vt !== "None") {
    notes.push(`validation type ${vt} was not carried`);
    inventory.push({ feature: "validation", sourceId: `${qid} ${vt}`, status: "unsupported", note: `validation type ${vt}` });
  }

  /*
   * 2026-12-10 — "AI TEXT ANALYSIS" on a text answer: Qualtrics reads the answer for nonsense. The counterpart here is
   * the quality engine's open-end checks (gibberish, generic, too short, pasted, machine-like); the mapper switches
   * them on for the survey. They flag the response for the reviewer — they do not stop the respondent on the page.
   * On a number, an e-mail address or a postcode the setting has nothing to read and is dropped.
   */
  const ai = str(val.AITextAnalysis);
  if (ai && !/^(off|none|false|0)$/i.test(ai)) {
    const texty = (q.kind === "text" || q.kind === "textarea") && !(vt === "ContentType" && str(val.ContentType));
    if (texty) {
      q.settings = { ...(q.settings ?? {}), openEndChecks: true };
      notes.push("Qualtrics AI text analysis — the survey's open-end quality checks read this answer");
      inventory.push({ feature: "validation", sourceId: `${qid} AITextAnalysis`, status: "partial", note: "the open-end quality checks flag the answer for review; they do not stop the respondent on the page" });
    } else inventory.push({ feature: "validation", sourceId: `${qid} AITextAnalysis`, status: "imported", note: "nothing for it to read on this answer type; the content validation applies" });
  }

  /*
   * 2026-12-10 — AN INSTRUCTED-RESPONSE ATTENTION CHECK: a single-choice question whose text is an instruction naming
   * exactly one of its own answers ("For this question, please select “Blue”"). Deliberately narrow: a question that
   * asks something (it has a question mark) with an "if none apply, select None" hint is not one.
   */
  if ((q.kind === "single" || q.kind === "dropdown") && q.options.length >= 2) {
    const want = instructedAnswer(plainText(q.text), q.options.map((o) => ({ id: o.sourceId, label: plainText(o.label) })));
    if (want) {
      q.attentionCheck = { kind: "instruction", expected: [want] };
      notes.push("recognised as an attention check (an instructed response)");
      issues.push({ location: qid, type: "converted", severity: "low", message: `${q.variable} reads as an attention check: its text tells the respondent which answer to select. It is marked as one, so the quality checks count a wrong answer against the response.`, suggestion: "Confirm it is an attention check; remove the mark in the question's quality settings if it is not.", autoAttempted: true, refs: [qid] });
    }
  }

  /* option randomization: a plain shuffle, or the advanced scheme — fixed positions, a random subset, undisplayed choices */
  const rt = str(p.Randomization?.Type);
  if (rt === "All") { q.randomizeOptions = true; inventory.push({ feature: "randomization", sourceId: qid, status: "imported" }); }
  else if (rt === "Advanced" && p.Randomization?.Advanced) {
    const adv: Json = p.Randomization.Advanced;
    const fixed = arr<unknown>(adv.FixedOrder).map(str);
    const randAt = fixed.indexOf("RAND"), randLast = fixed.lastIndexOf("RAND");
    const anchorsTop = randAt >= 0 ? fixed.slice(0, randAt).filter((x) => x !== "RAND") : [];
    const anchorsBottom = randLast >= 0 ? fixed.slice(randLast + 1).filter((x) => x !== "RAND") : [];
    const between = randAt >= 0 ? fixed.slice(randAt, randLast + 1).filter((x) => x !== "RAND") : [];
    const subset = Number(adv.TotalRandSubset ?? adv.RandomSubSetCount);
    const undisplayed = arr<unknown>(adv.Undisplayed).map(str);
    q.randomizeOptions = true;
    q.randomization = { anchorsTop, anchorsBottom, pick: Number.isFinite(subset) && subset > 0 ? subset : undefined, undisplayed, sourceType: "Advanced" };
    const partial = between.length > 0 || (Number.isFinite(subset) && subset > 0 && arr<unknown>(adv.RandomSubSet).length > 0 && arr<unknown>(adv.RandomSubSet).length !== (q.options.length - anchorsTop.length - anchorsBottom.length - undisplayed.length));
    if (between.length) notes.push(`${between.length} choice${between.length === 1 ? "" : "s"} fixed between randomized groups — imported as randomized`);
    inventory.push({ feature: "randomization", sourceId: qid, status: partial ? "partial" : "imported", note: partial ? "fixed positions between randomized groups, or a subset drawn from part of the list" : undefined });
    if (partial) issues.push({ location: `${qid} · randomization`, type: "converted", severity: "low", message: `${q.variable}'s advanced randomization has fixed choices between randomized ones, or draws its subset from part of the list; the anchors at the top and bottom, the subset size and the undisplayed choices were carried, the rest as a shuffle.`, autoAttempted: true, refs: [qid] });
  }
  else if (rt && rt !== "None") { q.randomizeOptions = true; notes.push(`option randomization “${rt}” imported as a plain shuffle`); inventory.push({ feature: "randomization", sourceId: qid, status: "partial", note: rt }); }

  /* JavaScript: kept, flagged — unless it is only Qualtrics' empty template */
  const js = typeof p.QuestionJS === "string" ? p.QuestionJS : "";
  if (js && !isEmptyJsTemplate(js)) {
    custom.push({ language: "javascript", code: js, location: qid, role: "question JavaScript", refs: refsIn(js) });
    issues.push({ location: `${qid} · JavaScript`, type: "custom_logic", severity: "high", message: `${q.variable} runs custom JavaScript, which has no direct Rescript equivalent. The code is kept, disabled, in Scripts.`, suggestion: "Ask “what could not be migrated?” in Intelligent mode and press Analyze to see what it does and get a proposed rebuild.", autoAttempted: false, refs: [qid, ...refsIn(js)] });
    confidence = confidence === "confirmed" ? "review" : confidence;
    inventory.push({ feature: "custom_js", sourceId: qid, status: "unsupported", note: "kept, disabled" });
  }
  q.confidence = confidence;

  /*
   * TRANSLATIONS. A multilingual QSF carries, on every question, a `Language`
   * map: language code → the question's text, choices and answers in that
   * language. They are kept by SOURCE id here and keyed by Rescript code in
   * the mapper, so a translated choice stays attached to its recode.
   */
  const lang: Json = p.Language && typeof p.Language === "object" && !Array.isArray(p.Language) ? p.Language : {};
  for (const [code, t] of Object.entries<Json>(lang)) {
    if (!t || typeof t !== "object") continue;
    const lc = code.toLowerCase();
    const table: Record<string, string> = {};
    if (typeof t.QuestionText === "string" && t.QuestionText.trim()) table.text = qsfText(t.QuestionText);
    for (const [cid, c] of Object.entries<Json>(t.Choices ?? {})) if (c && typeof c.Display === "string" && c.Display.trim()) table[`choice:${cid}`] = qsfText(c.Display);
    for (const [aid, a] of Object.entries<Json>(t.Answers ?? {})) if (a && typeof a.Display === "string" && a.Display.trim()) table[`answer:${aid}`] = qsfText(a.Display);
    if (!Object.keys(table).length) continue;
    languages.add(lc);
    q.translations = { ...(q.translations ?? {}), [lc]: table };
  }

  /* piping the reader could not turn into a Rescript token is left verbatim — and reported, so nothing is silently wrong on the page */
  for (const tok of unconvertedPiping([q.text, ...q.options.map((o) => o.label), ...q.rows.map((r) => r.label)].join(" "))) {
    inventory.push({ feature: "piping", sourceId: `${qid} ${tok}`, status: "unsupported", note: tok });
    issues.push({ location: `${qid} · piping`, type: "unsupported", severity: "medium", message: `${q.variable} pipes “${tok}”, which has no Rescript equivalent; the text shows it as written.`, suggestion: "Replace it with a Rescript piping token or plain text in Studio.", autoAttempted: false, refs: [qid] });
  }
  if (q.instruction === undefined && p.QuestionDescription && plainText(p.QuestionDescription) !== plainText(p.QuestionText)) { /* the description is Qualtrics' own summary, not an instruction */ }
  return q;
}

/** the `${…}` tokens still in a text after `qsfPiping` */
export function unconvertedPiping(text: string): string[] {
  /* "$" before a converted token is a price ("${{ed.PRICE}}"), not a pipe; `$e{…}` left over is math that could not be read */
  return [...new Set((text.match(/\$e?\{(?!\{)[^}]*\}/g) ?? []))];
}

/** Qualtrics' default JS body: addOnload / addOnReady / addOnUnload with only comments inside */
export function isEmptyJsTemplate(js: string): boolean {
  const stripped = js.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")
    .replace(/Qualtrics\.SurveyEngine\.addOn(?:load|Ready|Unload|PageSubmit)\s*\(\s*function\s*\([^)]*\)\s*\{\s*\}\s*\)\s*;?/g, "");
  /* a stray word in the JavaScript box ("false", "null") is not a script: there is no call in it for any page to run */
  return !stripped.trim() || (stripped.trim().length < 40 && !/[({=]/.test(stripped));
}

/** QIDs and embedded field names a piece of code mentions */
function refsIn(code: string): string[] {
  const out = new Set<string>(code.match(/QID\d+/g) ?? []);
  for (const m of code.matchAll(/e:\/\/Field\/([\w.-]+)/g)) out.add(m[1]);
  for (const m of code.matchAll(/(?:get|set)EmbeddedData\s*\(\s*["']([\w.-]+)["']/g)) out.add(m[1]);
  return [...out];
}

/**
 * Qualtrics piping → canonical piping. `{{@QID}}` is resolved to the
 * Rescript code by the mapper; embedded and loop fields map directly.
 */
export function qsfPiping(html: string): string {
  return html
    .replace(/\$\{q:\/\/(QID\d+)\/ChoiceGroup\/SelectedChoices(?:TextEntry)?\}/g, "{{@$1}}")
    .replace(/\$\{q:\/\/(QID\d+)\/SelectedChoices\}/g, "{{@$1}}")
    .replace(/\$\{q:\/\/(QID\d+)\/ChoiceTextEntryValue\}/g, "{{@$1}}")
    /* the text typed beside ONE choice: an "other, specify" box, a form's field, a grid row's own box — the mapper knows which */
    .replace(/\$\{q:\/\/(QID\d+)\/ChoiceTextEntryValue\/(\w+)\}/g, "{{@$1[#$2].typed}}")
    .replace(/\$\{q:\/\/(QID\d+)\/ChoiceNumericEntryValue\/(\w+)\}/g, "{{@$1[#$2]}}")
    .replace(/\$\{q:\/\/(QID\d+)\/ChoiceGroup\/SelectedAnswers\/(\w+)\}/g, "{{@$1[#$2].label}}")
    /* the recode of what was chosen: in one grid row, or in the question */
    .replace(/\$\{q:\/\/(QID\d+)\/SelectedAnswerRecode\/(\w+)\}/g, "{{@$1[#$2].value}}")
    .replace(/\$\{q:\/\/(QID\d+)\/(?:ChoiceGroup\/)?SelectedChoicesRecode\}/g, "{{@$1.value}}")
    .replace(/\$\{q:\/\/(QID\d+)\/ChoiceGroup\/SelectedChoicesCount\}/g, "{{@$1.count}}")
    .replace(/\$\{q:\/\/(QID\d+)\/ChoiceGroup\/DisplayedChoices\}/g, "{{@$1.displayed}}")
    .replace(/\$\{q:\/\/(QID\d+)\/ChoiceGroup\/UnselectedChoices\}/g, "{{@$1.unselected}}")
    .replace(/\$\{q:\/\/(QID\d+)\/ChoiceDescription\/(\w+)\}/g, "{{@$1.option.$2}}")
    .replace(/\$\{q:\/\/(QID\d+)\/QuestionText\}/g, "{{@$1.text}}")
    /* a field's name may hold spaces and punctuation, written as they are or percent-encoded; "Field" in either case */
    .replace(/\$\{e:\/\/Field\/([^{}]+)\}/gi, (_, f: string) => `{{ed.${embeddedRefName(f)}}}`)
    .replace(/\$\{qo:\/\/(QO_\w+)\/QuotaCount\}/g, "{{quota.@$1.count}}")
    .replace(/\$\{gr:\/\/(SC_\w+)\/Score\}/g, "{{score.@$1}}")
    .replace(/\$\{rand:\/\/int\/(-?\d+):(-?\d+)\}/g, "{{random.int($1,$2)}}")
    .replace(/\$\{lm:\/\/Field\/1\}/g, "{{loop.label}}")
    .replace(/\$\{lm:\/\/Field\/(\d+)\}/g, "{{loop.field$1}}")
    .replace(/\$\{lm:\/\/CurrentLoopNumber\}/g, "{{loop.index}}");
}

/** an embedded field's name as a pipe writes it → the name the survey's field has */
export function embeddedRefName(raw: string): string {
  let f = raw.trim();
  try { f = decodeURIComponent(f); } catch { /* not percent-encoded */ }
  return f.replace(/[^\w]/g, "_");
}

/**
 * QUALTRICS MATH, `$e{ … }` (2026-12-08). A flow sets a field to `$e{ e://Field/n + 1 }`, a text shows
 * `$e{ ${e://Field/price} - 10 }`. The reader did not know the form at all: the counter was stored as that text and
 * every later condition on it compared against a string. Inside the braces a source may be written bare
 * (`e://Field/x`, `q://QID1/ChoiceTextEntryValue`) or piped (`${…}`); both become the survey's own references.
 *
 * Returns the text with each `$e{…}` replaced by `open + expression + close`, or null when a brace never closes.
 */
function mathSegments(text: string, wrap: (expr: string) => string): { text: string; count: number; whole: string | null } | null {
  let out = "", at = 0, count = 0, whole: string | null = null;
  for (;;) {
    const i = text.indexOf("$e{", at);
    if (i < 0) { out += text.slice(at); break; }
    let depth = 0, j = i + 2;
    for (; j < text.length; j++) { if (text[j] === "{") depth++; else if (text[j] === "}") { depth--; if (depth === 0) break; } }
    if (j >= text.length) return null;
    const inner = text.slice(i + 3, j)
      .replace(/(^|[^{\w/])((?:e|q|qo|gr|rand|lm):\/\/[^\s+\-*%()<>=!,]+)/g, (_m, pre: string, src: string) => `${pre}\${${src}}`);
    /* Qualtrics math is arithmetic: an answer typed as text ("10002") is a number in it, not text to be joined on */
    const expr = qsfPiping(inner).replace(/&nbsp;|\u00a0/g, " ").replace(/\s+/g, " ").trim().replace(/\{\{@[^{}]+\}\}/g, (t) => `number(${t})`);
    if (i === 0 && j === text.length - 1) whole = expr;
    out += text.slice(at, i) + wrap(expr);
    at = j + 1; count++;
  }
  return { text: out, count, whole };
}

/** piping and math in a TEXT the respondent reads: each `$e{…}` becomes an inline expression */
export function qsfText(html: string): string {
  if (!html.includes("$e{")) return qsfPiping(html);
  const m = mathSegments(html, (e) => `{{expr: ${e}}}`);
  return m ? qsfPiping(m.text) : qsfPiping(html);
}

/**
 * The value a flow gives an embedded field. One `$e{…}` and nothing else is an expression; one pipe and nothing
 * else copies that source; anything else is text with pipes in it, which the survey fills in where the flow sets it.
 */
export function qsfFieldValue(value: string): { source: "expression" | "static"; value: string; overAnswers?: boolean } {
  const v = value.trim();
  if (v.includes("$e{")) {
    const m = mathSegments(v, (e) => `{{expr: ${e}}}`);
    if (m) {
      /* a quota's count is a pipe, not a name an expression can read: such a value stays text with an inline expression */
      if (m.whole !== null && !/\{\{(?:quota|random)\./.test(m.whole)) return { source: "expression", value: m.whole, overAnswers: true };
      return { source: "static", value: qsfPiping(m.text) };
    }
  }
  const converted = qsfPiping(v);
  if (/^\{\{(?:@\w+|ed\.\w+)\}\}$/.test(converted)) return { source: "expression", value: converted };
  return { source: "static", value: converted };
}

/* ------------------------------------------------------------ logic */

/**
 * QUALTRICS' OWN RESPONDENT FIELDS, READ AS THE SURVEY'S OWN MEASURES (2026-12-10).
 *
 * A Qualtrics survey branches on fields its platform fills: a reCAPTCHA score, the RelevantID fraud and duplicate
 * scores, the ballot-box flag, the time since the start, the channel, the language. Imported as plain embedded
 * fields nothing ever filled them, so every such branch — "screen out when the fraud score is 30 or more" — read an
 * empty value and never acted. Each is a behaviour value here (schema timer.ts BEHAVIOR_SOURCES), filled during the
 * interview from what this platform itself observes. They are NOT the Qualtrics numbers: the scale is matched
 * (0–1, 0–130, 0–100) so the file's thresholds keep their meaning, and the report says what stands behind each.
 * A comparison the measure cannot answer (a channel other than preview, "is empty") is left as the field it was.
 */
function ownMeasure(field: string, op: COp, right: string | number | undefined): { expr: CExpr; what: string; limit: string } | null {
  const cmp = (id: string, o: COp, value: string | number): CExpr => ({ t: "cmp", ref: { kind: "behavior", id }, op: o, value });
  const numeric = typeof right === "number" && (op === "eq" || op === "ne" || op === "gt" || op === "gte" || op === "lt" || op === "lte");
  const truth = (): boolean | null => {
    if (op !== "eq" && op !== "ne") return null;
    const v = String(right ?? "").trim().toLowerCase();
    const yes = v === "true" || v === "1" || v === "yes" ? true : v === "false" || v === "0" || v === "no" ? false : null;
    return yes === null ? null : op === "eq" ? yes : !yes;
  };
  switch (field) {
    case "Q_TotalDuration":
      return numeric ? { expr: cmp("elapsed", op, right as number), what: "the seconds since the interview started", limit: "It counts while the page is open, as the Qualtrics field does." } : null;
    case "Q_RecaptchaScore":
      return numeric ? { expr: cmp("human_score", op, right as number), what: "the survey's own human score (1 = no doubt, 0 = automated)", limit: "It is this platform's session-doubt measure, not Google's reCAPTCHA score, and it has little evidence on the first pages of an interview." } : null;
    case "Q_RelevantIDFraudScore":
      return numeric ? { expr: cmp("fraud_score", op, right as number), what: "the survey's own fraud score (0–130, higher is worse)", limit: "It is built from this platform's doubt measure and its duplicate signal, not from RelevantID." } : null;
    case "Q_RelevantIDDuplicateScore":
      return numeric ? { expr: cmp("duplicate_score", op, right as number), what: "the survey's own duplicate score (100 when this browser has finished the survey before, else 0)", limit: "It recognises the same browser only; the quality checks look for other duplicates after the interview." } : null;
    case "Q_RelevantIDDuplicate": case "Q_BallotBoxStuffing": {
      const t = truth();
      return t === null ? null : { expr: cmp("duplicate", t ? "eq" : "ne", "true"), what: "whether this browser has finished the survey before", limit: "It recognises the same browser only; the quality checks look for other duplicates after the interview." };
    }
    case "Q_CHL":
      return (op === "eq" || op === "ne") && String(right ?? "").trim().toLowerCase() === "preview" ? { expr: cmp("channel", op, "preview"), what: "whether the survey is open in preview", limit: "Other Qualtrics channels (email, anonymous link, QR) have no counterpart and stay as the field." } : null;
    case "Q_Language":
      return (op === "eq" || op === "ne") && typeof right === "string" && right.trim() ? { expr: cmp("language", op, right.trim().toLowerCase()), what: "the language the interview is shown in", limit: "Language codes are compared in lower case; check the code matches the survey's languages." } : null;
    default: return null;
  }
}

const OPS: Record<string, COp> = {
  Selected: "selected", NotSelected: "notSelected", Displayed: "displayed", NotDisplayed: "notDisplayed",
  EqualTo: "eq", NotEqualTo: "ne", GreaterThan: "gt", GreaterThanOrEqual: "gte", LessThan: "lt", LessThanOrEqual: "lte",
  Empty: "unanswered", NotEmpty: "answered", Contains: "contains", DoesNotContain: "notContains", MatchesRegex: "matches",
  Is: "eq", IsNot: "ne",
};

/**
 * A Qualtrics BooleanExpression → CExpr. Sets are numbered objects; inside
 * a set, expressions are numbered and carry `Conjuction` (sic) from the
 * second on. AND binds tighter than OR.
 */
/**
 * QUESTION JAVASCRIPT THAT IS A KNOWN PATTERN (jsPatterns.ts) BECOMES NATIVE BEHAVIOUR (2026-11-11).
 *
 * The commonest Qualtrics script by far codes a HIDDEN question: "tick every choice this question shows, hide it,
 * press Next", or "tick here whatever was ticked there". Here that is a hidden question with auto-punch rules, so
 * the script is not needed at all — and, unlike the script, the rules also run in the server's replay.
 *
 * What the question "shows" is known without running anything: its own choices' display logic, or — when its
 * choices are carried from another question — that question's selected choices (`SelectedChoices`), the rows of a
 * grid answered with one column (`SelectedChoicesForAnswer/N`), or the items ranked at one position
 * (`ChoicesWithValuesEqual?v=N`). Each becomes a choice of the hidden question with the condition under which the
 * source would have shown it. Anything else leaves the script as it was: kept, disabled, reported.
 */
function convertKnownJs(questions: Map<string, CanonicalQuestion>, qsfQ: Map<string, Json>, issues: Issue[], inventory: InventoryItem[]): void {
  const jsOf = (q: CanonicalQuestion) => q.custom.find((c) => c.language === "javascript" && c.role === "question JavaScript");
  const settle = (qid: string, q: CanonicalQuestion, how: "converted" | "dropped", detail: string, severity: Issue["severity"] = "info") => {
    const cu = jsOf(q)!;
    cu.converted = detail;
    const at = issues.findIndex((i) => i.location === `${qid} · JavaScript` && i.type === "custom_logic");
    const line: Issue = { location: `${qid} · JavaScript`, type: how, severity, message: `${q.variable}: ${detail}`, autoAttempted: true, refs: [qid] };
    if (at >= 0) issues[at] = line; else issues.push(line);
    const inv = inventory.find((i) => i.feature === "custom_js" && i.sourceId === qid);
    if (inv) { inv.status = "imported"; inv.note = detail; }
    if (q.confidence === "review" && !q.notes.some((n) => /review/i.test(n))) q.confidence = "confirmed";
  };
  /** the choices a question can show, each with the condition under which it shows; null when that cannot be told */
  type Shown = { sourceId: string; code: string | number; label: string; when?: CExpr };
  const shownBy = (qid: string, depth = 0): Shown[] | null => {
    const q = questions.get(qid);
    if (!q || depth > 4) return null;
    const loc = str(qsfQ.get(qid)?.DynamicChoices?.Locator);
    if (!loc) return q.options.length ? q.options.map((o) => ({ sourceId: o.sourceId, code: o.code, label: o.label, ...(o.displayLogic ? { when: o.displayLogic } : {}) })) : null;
    const m = /^q:\/\/(QID\d+)\/ChoiceGroup\/(SelectedChoicesTextEntry|SelectedChoices|SelectedChoicesForAnswer\/([\w-]+)|ChoicesWithValuesEqual\?v=(\d+))$/.exec(loc);
    const src = m ? questions.get(m[1]) : undefined;
    if (!m || !src) return null;
    /* the source's own list: its choices, or — for a grid or a carried list — what IT can show, whatever the conditions */
    const srcCarried = !!qsfQ.get(m[1])?.DynamicChoices?.Locator;
    const list = srcCarried ? shownBy(m[1], depth + 1) : (m[3] !== undefined ? src.rows.map((r) => ({ sourceId: r.sourceId, code: /^-?\d+$/.test(r.code) ? Number(r.code) : r.code, label: r.label })) : src.options.map((o) => ({ sourceId: o.sourceId, code: o.code, label: o.label })));
    if (!list?.length) return null;
    const idIn = (id: string) => (srcCarried ? `x${id}` : id);
    return list.map((it): Shown => ({
      sourceId: it.sourceId, code: it.code, label: it.label,
      when: m[3] !== undefined ? { t: "cmp", ref: { kind: "question", id: m[1], row: idIn(it.sourceId), choice: m[3] }, op: "selected" }
        : m[4] !== undefined ? { t: "cmp", ref: { kind: "question", id: m[1], choice: idIn(it.sourceId) }, op: "rankEquals", value: Number(m[4]) }
        : { t: "cmp", ref: { kind: "question", id: m[1], choice: idIn(it.sourceId) }, op: "selected" },
    }));
  };
  const hide = (q: CanonicalQuestion) => { q.settings = { ...(q.settings ?? {}), hidden: true }; q.required = false; };
  const found = [...questions].map(([qid, q]) => ({ qid, q, cu: jsOf(q) })).filter((x) => x.cu).map((x) => ({ ...x, pattern: recogniseQualtricsJs(x.cu!.code) }));

  /*
   * 2026-12-08: "keep Next hidden until the video has ended" (with or without a guard against seeking ahead) is a
   * setting of the question here — the survey holds Next for a video in the question's text itself. Read from
   * what the script touches, not from one spelling of it (qualtricsRuntime.ts videoGateOf).
   */
  for (const { qid, q, cu } of found) {
    const gate = cu ? videoGateOf(cu.code) : null;
    if (!gate) continue;
    q.settings = { ...(q.settings ?? {}), requireComplete: true, ...(gate.seekGuard ? { allowSeek: false } : {}) };
    settle(qid, q, "converted", `the script that keeps Next hidden until the video has played to the end${gate.seekGuard ? " and returns a respondent who seeks ahead" : ""} became a setting of the question: Next is held until the video in the question's text (or, when it has none, on the page) has ended${gate.seekGuard ? ", and seeking past the furthest point watched is undone" : ""}. A video that cannot play does not hold the page.${gate.resumesOnPause ? " The script also restarted the video whenever it was paused; that is not reproduced — a respondent may pause, and Next still waits for the end." : ""} The code is kept, switched off, for reference.`, gate.resumesOnPause ? "low" : "info");
  }
  /* first the questions that tick what they show: their choices become fixed, which the unions below read */
  for (const { qid, q, pattern } of found) {
    if (q.custom.some((c) => c.converted)) continue;
    if (pattern?.kind !== "select_displayed" || !["single", "multi", "dropdown", "multi_dropdown"].includes(q.kind)) continue;
    const shown = shownBy(qid);
    if (!shown) continue;
    const carried = !!qsfQ.get(qid)?.DynamicChoices?.Locator;
    if (carried) { q.options = shown.map((x) => ({ sourceId: x.sourceId, code: x.code, label: x.label })); delete q.carryForward; }
    q.punches = shown.map((x) => ({ option: x.sourceId, ...(x.when ? { when: x.when } : {}) }));
    hide(q);
    settle(qid, q, "converted", `the script that ticks every choice the question shows, hides it and presses Next became a hidden question with ${shown.length} auto-punch rule${shown.length === 1 ? "" : "s"}${carried ? " (its carried choices are now its own, each with the condition it was carried under)" : ""}. The code is kept, switched off, for reference.`);
  }
  for (const { qid, q, pattern } of found) {
    if (!pattern || q.custom.some((c) => c.converted)) continue;
    if (pattern.kind === "recode_union") {
      const rules: NonNullable<CanonicalQuestion["punches"]> = [];
      let ok = q.options.length > 0;
      for (const s of pattern.sources) {
        const src = questions.get(s.qid);
        if (!src?.options.length) { ok = false; break; }
        for (const o of src.options) {
          const target = q.options.find((t) => String(t.code) === applyRecode(o.code, s.transform));
          /* a recode this question does not have: the script's call does nothing there either */
          if (target) rules.push({ option: target.sourceId, when: { t: "cmp", ref: { kind: "question", id: s.qid, choice: o.sourceId }, op: "selected" } });
        }
      }
      if (!ok || !rules.length) continue;
      q.punches = rules;
      hide(q);
      settle(qid, q, "converted", `the script that ticks here what was selected in ${pattern.sources.map((s) => questions.get(s.qid)?.variable ?? s.qid).join(", ")} (by recode) became a hidden question with ${rules.length} auto-punch rules. The code is kept, switched off, for reference.`);
    } else if (pattern.kind === "css_only") {
      settle(qid, q, "dropped", "its script only adds a stylesheet to the Qualtrics page (" + pattern.css.replace(/\s+/g, " ").trim().slice(0, 80) + "); it has no effect here, where the layout is the survey theme's. The code is kept, switched off.");
    } else if (pattern.kind === "input_prefix") {
      settle(qid, q, "dropped", `its script writes “${pattern.text}” before text boxes on the Qualtrics page${q.kind === "text" || q.kind === "numeric" || q.rows.length ? "; add it as the field's prefix if it is wanted" : "; this question has no text box, so it did nothing"}. The code is kept, switched off.`, q.kind === "text" || q.kind === "numeric" || q.rows.length ? "low" : "info");
    } else if (pattern.kind === "only_shown" && !pattern.rank && (q.kind === "single" || q.kind === "dropdown") && q.options.length > 1 && q.options.length <= 16 && q.options.every((o) => o.displayLogic)) {
      /* when exactly one choice is shown, it is chosen — the choice shown when its own condition holds and no other's does */
      q.punches = q.options.map((o) => ({ option: o.sourceId, when: { t: "group", op: "and", children: [o.displayLogic!, ...q.options.filter((x) => x !== o).map((x): CExpr => ({ t: "group", op: "not", children: [x.displayLogic!] }))] } }));
      settle(qid, q, "converted", "the script that chooses the only choice shown became auto-punch rules: when exactly one choice is shown it is already selected. The source also hid the question and pressed Next in that case; here the page is still shown, with the answer in place.", "medium");
    }
  }
  /* "rank the only item first, hide, press Next" is what the engine itself does for a required ranking with one item (engine singleOption.ts) */
  for (const { qid, q, pattern } of found) {
    if (pattern?.kind !== "only_shown" || !pattern.rank || q.kind !== "ranking" || !q.required || q.custom.some((c) => c.converted)) continue;
    settle(qid, q, "converted", "the script that ranks the only item shown first, hides the question and presses Next is not needed: a required ranking that shows one item is answered and passed over by the survey engine itself. The code is kept, switched off, for reference.");
  }
  /* the rest: said precisely, still for a person */
  for (const { qid, q, pattern } of found) {
    if (!pattern || q.custom.some((c) => c.converted)) continue;
    const at = issues.findIndex((i) => i.location === `${qid} · JavaScript` && i.type === "custom_logic");
    if (at < 0) continue;
    if (pattern.kind === "video_gate") issues[at] = { ...issues[at], message: `${q.variable}: its script keeps Next hidden until the video has played to the end and stops the respondent seeking ahead. That is not reproduced: Next is available at once. The code is kept, disabled, in Scripts.`, suggestion: "Use a video question with “must watch to the end”, or give the page a timer with a minimum time equal to the video's length." };
    else if (pattern.kind === "only_shown") issues[at] = { ...issues[at], severity: "medium", message: `${q.variable}: when only one item is shown, its script ${pattern.rank ? "ranks it first" : "chooses it"}, hides the question and presses Next. That is not reproduced: the respondent answers the one item themselves, and the data is the same. The code is kept, disabled, in Scripts.`, suggestion: "Nothing is needed for the data; add a condition to skip the page if the extra click matters." };
    else if (pattern.kind === "select_displayed" || pattern.kind === "recode_union") issues[at] = { ...issues[at], message: `${q.variable}: its script codes this hidden question from other answers, but ${pattern.kind === "select_displayed" ? "what the question shows could not be worked out from the file" : "a question it reads has no fixed choices"}, so it was not converted. The code is kept, disabled, in Scripts.`, suggestion: "Add auto-punch rules to the question and hide it." };
  }
}

/** the rows of each grid question, by QID — set while a QSF is being read, for conditions that speak of "any row" */
let matrixRows = new Map<string, string[]>();
/** the grids whose rows are carried from another question (2026-12-10): which rows a respondent gets is known only in the interview */
let carriedGrids = new Set<string>();
/**
 * THE 134-FILE CORPUS (2026-12-08). Three more things a condition can say that need the target question's own shape:
 *   - `SelectedAnswerRecode/<row>` compares the RECODE of the answer chosen in a grid row ("rated above 2"), so the
 *     grid's scale points and their recodes are kept;
 *   - on a plain choice question the same locator reads one choice's recode when it is selected;
 *   - `BL_x,8 = lm://CurrentLoop` names an iteration by its key, which is a choice id of the question the block loops over.
 */
let gridScale = new Map<string, { id: string; recode: number }[]>();
let choiceRecodes = new Map<string, Map<string, number>>();
let loopSourceOf = new Map<string, string | null>();
const numOr = (v: unknown, d: number) => (v !== undefined && v !== null && /^-?\d+(\.\d+)?$/.test(String(v).trim()) ? Number(v) : d);
const cmpNum = (op: COp, a: number, b: number) => (op === "eq" ? a === b : op === "ne" ? a !== b : op === "gt" ? a > b : op === "gte" ? a >= b : op === "lt" ? a < b : op === "lte" ? a <= b : null);

export function readLogic(logic: Json, location: string, issues: Issue[]): CExpr {
  const sets = Object.keys(logic).filter((k) => /^\d+$/.test(k)).sort((a, b) => Number(a) - Number(b)).map((k) => logic[k]);
  const setExprs: { conj: string; e: CExpr }[] = [];
  for (const set of sets) {
    const items = Object.keys(set ?? {}).filter((k) => /^\d+$/.test(k)).sort((a, b) => Number(a) - Number(b)).map((k) => set[k]);
    const parts: { conj: string; e: CExpr }[] = items.map((x, i) => ({ conj: i === 0 ? "And" : str(x.Conjuction || x.Conjunction || "And"), e: readExpression(x, location, issues) }));
    const e = joinAndOr(parts);
    /*
     * 2026-12-10: HOW TWO CONDITION SETS ARE JOINED is the later set's `Type`: "ElseIf" is the builder's "Or If",
     * "AndIf" its "And If". It was read from a `Conjuction` field a set does not carry, so every "Or If" was taken as
     * AND — 652 sets in 48 of the 134 corpus files. A branch "country A and brand X, OR country B and brand Y" became
     * one that needs both, which no respondent can meet; nothing reported it, because the result was well-formed.
     */
    const setType = str(set?.Type);
    setExprs.push({ conj: setType === "ElseIf" ? "Or" : setType === "AndIf" ? "And" : str(set?.Conjuction || set?.Conjunction || items[0]?.Conjuction || items[0]?.Conjunction || "And"), e });
  }
  if (!setExprs.length) return { t: "const", value: true };
  if (setExprs.length) setExprs[0].conj = "And";
  return joinAndOr(setExprs);
}

function joinAndOr(parts: { conj: string; e: CExpr }[]): CExpr {
  const ors: CExpr[][] = [[]];
  for (const p of parts) {
    if (/^or$/i.test(p.conj) && ors[ors.length - 1].length) ors.push([]);
    ors[ors.length - 1].push(p.e);
  }
  const ands = ors.map((a) => (a.length === 1 ? a[0] : { t: "group" as const, op: "and" as const, children: a }));
  return ands.length === 1 ? ands[0] : { t: "group", op: "or", children: ands };
}

/**
 * A comparison against a piped value (2026-12-08). `RightOperand: "${q://QID3/ChoiceTextEntryValue}"` was compared
 * as that literal text, so "the zip list of this state contains the zip typed" was never true and a branch per state
 * never ran. The right-hand side is now the survey's own pipe, resolved when the condition is read.
 */
function readExpression(x: Json, location: string, issues: Issue[]): CExpr {
  const e = readExpressionPlain(x, location, issues);
  if (e.t === "cmp" && typeof e.value === "string" && /\$e?\{/.test(e.value)) {
    const text = qsfText(e.value);
    if (!unconvertedPiping(text).length) return { ...e, value: text, piped: true };
    issues.push({ location, type: "converted", severity: "high", message: `A condition compares against “${e.value}”, a piped value that could not be converted; it compares against that text as written.`, suggestion: "Rewrite the comparison in Studio.", autoAttempted: false });
  }
  return e;
}

function readExpressionPlain(x: Json, location: string, issues: Issue[]): CExpr {
  const lt = str(x.LogicType);
  const op = OPS[str(x.Operator)];
  const desc = plainText(x.Description) || `${lt} ${x.Operator ?? ""}`;
  const raw = (reason: string): CExpr => {
    const refs = [...new Set(`${x.ChoiceLocator ?? ""} ${x.LeftOperand ?? ""} ${x.QuestionID ?? ""}`.match(/QID\d+/g) ?? [])];
    issues.push({ location, type: "custom_logic", severity: "high", message: `A condition could not be converted: “${desc}” (${reason}).`, suggestion: "Rebuild this condition in the Logic builder.", autoAttempted: true, refs });
    return { t: "raw", text: desc, language: "qualtrics", refs, reason };
  };
  if (lt === "Quota") {
    /* "quota X has been met" / "has not been met": `eq 1` is full, `ne 1` is not full; the mapper turns it into a count against the quota's limit */
    const o = str(x.Operator);
    const full = /Not/i.test(o) ? false : /Full|Met|Reached/i.test(o) || op === "eq" || op === "selected" ? true : op === "ne" || op === "notSelected" ? false : null;
    if (full === null) return raw(`a quota condition with operator ${o}`);
    /* one cell of a cross quota (`SubQuotaID`) is that cell: "cell 0 has not been met" */
    const cell = str(x.QuotaType) === "Cross" && /^\d+$/.test(str(x.SubQuotaID)) ? `_c${str(x.SubQuotaID)}` : "";
    return { t: "cmp", ref: { kind: "quota", id: `${str(x.QuotaID || x.LeftOperand).replace(/^qo:\/\//, "").replace(/\/.*$/, "")}${cell}` }, op: full ? "eq" : "ne", value: 1 };
  }
  /* the device class is a native behaviour source: "mobile" / "tablet" / "desktop" */
  if (lt === "DeviceType") {
    const cls = str(x.LeftOperand).toLowerCase();
    const not = /not/i.test(str(x.Operator));
    if (!["mobile", "tablet", "desktop"].includes(cls)) return raw(`a device type “${cls}”`);
    issues.push({ location, type: "converted", severity: "low", message: `A condition on the device type (${not ? "is not" : "is"} ${cls}) reads the device class recorded for the respondent. A tablet is its own class here, so it counts as “not mobile”.`, autoAttempted: true });
    return { t: "cmp", ref: { kind: "behavior", id: "device" }, op: not ? "ne" : "eq", value: cls };
  }
  /* a literal the builder leaves behind ("If False") */
  if (lt === "BooleanValue") return { t: "const", value: /^true$/i.test(str(x.Value)) };
  if (!op) return raw(`operator ${x.Operator ?? "?"} is not supported`);
  const right = x.RightOperand === undefined || x.RightOperand === "" ? undefined : /^-?\d+(\.\d+)?$/.test(str(x.RightOperand)) ? Number(x.RightOperand) : str(x.RightOperand);
  if (lt === "Question") {
    const loc = str(x.ChoiceLocator || x.LeftOperand);
    /* an older export writes a grid cell with no part name: `q://QID22/1/4` is row 1, answer 4 */
    const legacy = /^q:\/\/(QID\d+)\/(x?\d+)\/(\d+)$/.exec(loc);
    const m = legacy ? [loc, legacy[1], "SelectableChoice", legacy[2], legacy[3]] : /^q:\/\/(QID\d+)\/([A-Za-z]+)(?:\/([\w-]+))?(?:\/([\w-]+))?/.exec(loc);
    if (!m) {
      /*
       * 2026-12-09: ONE COLUMN of a side-by-side question — `q://QID9%232/SelectableChoice/4/1` is "row 4 of column 2
       * was answered 1". The side-by-side is imported as one mixed grid whose columns keep their numbers, so this is
       * a cell of that grid: row, column, and the column's own answer.
       */
      const sbs = /^q:\/\/(QID\d+)(?:%23|#)(\d+)\/SelectableChoice\/(x?\d+)\/(\d+)$/.exec(loc);
      if (sbs && (op === "selected" || op === "notSelected")) return { t: "cmp", ref: { kind: "question", id: sbs[1], row: sbs[3], col: sbs[2], choice: sbs[4] }, op };
      return raw(/^q:\/\/QID\d+(?:%23|#)/.test(loc) ? "it reads a side-by-side column in a form that is not read (only “row R of column C was answered A”)" : "the question locator is not recognised");
    }
    const [, qid, part, a, b] = m as string[];
    const ref: CRef = { kind: "question", id: qid };
    switch (part) {
      case "SelectableChoice":
        /*
         * On a GRID the locator has two parts, row then answer: `SelectableChoice/4/1` is "row 4 was answered 1". Reading
         * only the first part made it "choice 4 is selected" — a row id taken for a scale point, which either named a
         * scale point that happens to share the number (a wrong condition, silently) or none at all.
         */
        if (a && b && matrixRows.has(qid)) { ref.row = a; ref.choice = b; }
        else if (a === "Group") return raw("a pick-group-and-rank condition on a group");
        else if (a) ref.choice = a;
        return { t: "cmp", ref, op: op === "eq" ? "selected" : op === "ne" ? "notSelected" : op };
      case "SelectedChoicesCount": case "ChoiceCount": {
        /* "the respondent selected N / more than N / fewer than N choices" — a count condition Rescript evaluates itself */
        const n = typeof right === "number" ? right : Number(right);
        if (!Number.isFinite(n)) return raw("a choice-count condition without a number");
        if (op === "eq") return { t: "cmp", ref, op: "countEq", value: n };
        if (op === "gte") return { t: "cmp", ref, op: "countGte", value: n };
        if (op === "lte") return { t: "cmp", ref, op: "countLte", value: n };
        if (op === "gt") return { t: "cmp", ref, op: "countGte", value: n + 1 };
        if (op === "lt") return { t: "cmp", ref, op: "countLte", value: n - 1 };
        return raw(`a choice-count condition with operator ${x.Operator}`);
      }
      case "DisplayableQuestion": return op === "displayed" || op === "notDisplayed" ? { t: "cmp", ref, op } : raw("a question-displayed condition with an unexpected operator");
      case "ChoiceDisplayed": if (a) ref.choice = a; return { t: "cmp", ref, op: op === "selected" || op === "eq" ? "displayed" : op === "notSelected" || op === "ne" ? "notDisplayed" : op };
      case "ChoiceTextEntryValue": if (a && b && matrixRows.has(qid)) { ref.row = a; ref.col = b; return { t: "cmp", ref, op: op === "selected" ? "answered" : op === "notSelected" ? "unanswered" : op, ...(right !== undefined ? { value: right } : {}) }; } if (a) { ref.choice = a; issues.push({ location, type: "converted", severity: "low", message: `A condition reads the text typed into choice ${a} of ${qid}; it was converted to a condition on the question's answer.`, autoAttempted: true, refs: [qid] }); } return { t: "cmp", ref, op, ...(right !== undefined ? { value: right } : {}) };
      case "ChoiceNumericEntryValue": if (a) ref.row = a; if (a && b) ref.col = b; return { t: "cmp", ref, op, ...(right !== undefined ? { value: right } : {}) };
      case "SelectableAnswer": if (a) ref.row = a; if (b) ref.choice = b; return { t: "cmp", ref, op: op === "eq" ? "selected" : op };
      case "SelectedAnswerCount": {
        /* a grid: "answer A was chosen in at least one row" (≥ 1) or "in no row" (= 0) — a statement about each row, written as that */
        const rows = matrixRows.get(qid) ?? [];
        const n = typeof right === "number" ? right : Number(right);
        const any = (op === "gte" && n === 1) || (op === "gt" && n === 0);
        const none = (op === "eq" && n === 0) || (op === "lt" && n === 1) || (op === "lte" && n === 0);
        if (!a || !Number.isFinite(n)) return raw("a count of rows with one answer, without the answer or the number");
        /*
         * 2026-12-10: the rows of a grid can come from another question, and which rows a respondent gets is known
         * only in the interview. The count does not need them: "rows answered A ≥ 5" is counted by the engine over the
         * rows that respondent has. (It was refused: 11 conditions in the corpus, 12 in one survey seen since.) The
         * same goes for a grid whose rows are known but are a carried list — "all of them" cannot be a fixed number.
         */
        const carriedRows = carriedGrids.has(qid);
        if (!rows.length || carriedRows) return ["eq", "ne", "gt", "gte", "lt", "lte"].includes(op) ? { t: "cmp", ref: { kind: "question", id: qid, rowsWith: a }, op, value: n } : raw(`a count of rows with operator ${x.Operator}`);
        const all = (op === "eq" || op === "gte") && n === rows.length, notAll = (op === "ne" || op === "lt") && n === rows.length;
        /* any other number is a count the engine makes itself: "rows answered A ≥ 5" */
        if (!any && !none && !all && !notAll) return ["eq", "ne", "gt", "gte", "lt", "lte"].includes(op) ? { t: "cmp", ref: { kind: "question", id: qid, rowsWith: a }, op, value: n } : raw(`a count of rows with operator ${x.Operator}`);
        const each = (sel: boolean): CExpr[] => rows.map((r): CExpr => ({ t: "cmp", ref: { kind: "question", id: qid, row: r, choice: a }, op: sel ? "selected" : "notSelected" }));
        if (all) return { t: "group", op: "and", children: each(true) };
        if (notAll) return { t: "group", op: "or", children: each(false) };
        return { t: "group", op: any ? "or" : "and", children: each(any) };
      }
      case "SelectedAnswerRecode": {
        if (!a) return raw("an answer-recode condition without a row or choice");
        if (op === "displayed" || op === "notDisplayed") { if (matrixRows.has(qid)) ref.row = a; else ref.choice = a; return { t: "cmp", ref, op }; }
        if (op === "answered" || op === "unanswered") { if (matrixRows.has(qid)) { ref.row = a; return { t: "cmp", ref, op }; } ref.choice = a; return { t: "cmp", ref, op: op === "answered" ? "selected" : "notSelected" }; }
        if (typeof right !== "number") return raw("an answer-recode condition compared with something that is not a number");
        const scale = gridScale.get(qid);
        if (scale) {
          /* the row's answer satisfies the comparison exactly when it is one of the scale points whose recode does */
          const hit = scale.filter((sp) => Number.isFinite(sp.recode) && cmpNum(op, sp.recode, right) === true);
          if (scale.some((sp) => !Number.isFinite(sp.recode)) || cmpNum(op, 0, 0) === null) return raw("an answer-recode condition on a scale whose recodes are not all numbers");
          if (!hit.length) return { t: "const", value: false };
          const one = (sp: { id: string }): CExpr => ({ t: "cmp", ref: { kind: "question", id: qid, row: a, choice: sp.id }, op: "selected" });
          return hit.length === 1 ? one(hit[0]) : { t: "group", op: "or", children: hit.map(one) };
        }
        /* a choice question: the choice's own recode, when it is selected; nothing when it is not */
        const rc = choiceRecodes.get(qid)?.get(a);
        if (rc === undefined || !Number.isFinite(rc)) return raw("an answer-recode condition on a choice with no numeric recode");
        const ok = cmpNum(op, rc, right);
        if (ok === null) return raw(`an answer-recode condition with operator ${x.Operator}`);
        ref.choice = a;
        return ok ? { t: "cmp", ref, op: "selected" } : { t: "const", value: false };
      }
      case "QuestionText": case "QuestionScore": return raw(`a ${part} condition`);
      default: return raw(`the locator part ${part} is not supported`);
    }
  }
  if (lt === "EmbeddedField") {
    const field = str(x.LeftOperand).replace(/^e:\/\/Field\//, "");
    if (!field) return raw("no embedded field named");
    const own = ownMeasure(field, op, right);
    if (own) {
      issues.push({ location, type: "converted", severity: "low", message: `A condition on the Qualtrics field ${field} now reads ${own.what}. ${own.limit}`, suggestion: "Check the threshold suits the survey's own measure.", autoAttempted: true });
      return own.expr;
    }
    return { t: "cmp", ref: { kind: "embedded", id: field }, op, ...(right !== undefined ? { value: right } : {}) };
  }
  if (lt === "LoopAndMerge") {
    /* "this is iteration 8": the left side names the block and the iteration's key, the right side is the current loop */
    const it = /^(BL_\w+),\s*(\w+)$/.exec(str(x.LeftOperand));
    if (it && /^lm:\/\/CurrentLoop$/.test(str(x.RightOperand))) {
      if (op !== "eq" && op !== "ne") return raw(`a current-loop condition with operator ${x.Operator}`);
      const of = loopSourceOf.get(it[1]);
      if (of === undefined) return raw(`it asks which loop iteration this is, of a block (${it[1]}) that is not in the file or does not loop`);
      return { t: "cmp", ref: { kind: "loop", id: "code", choice: it[2], ...(of ? { of } : {}) }, op };
    }
  }
  if (lt === "LoopAndMerge" || lt === "LoopAndMergeField") return { t: "cmp", ref: { kind: "loop", id: str(x.LeftOperand).replace(/^lm:\/\/Field\//, "field") }, op, ...(right !== undefined ? { value: right } : {}) };
  return raw(`a ${lt || "?"} condition has no Rescript equivalent`);
}

function readSkip(qid: string, s: Json, issues: Issue[]): CanonicalSkip | null {
  const loc = str(s.ChoiceLocator || s.Locator);
  const m = /^q:\/\/(QID\d+)\/([A-Za-z]+)(?:\/([\w-]+))?/.exec(loc);
  const cond = str(s.Condition);
  const op = OPS[cond];
  const dest = str(s.SkipToDestination);
  const to = dest === "ENDOFSURVEY" ? { kind: "end" as const, status: "complete" as const }
    : dest === "ENDOFBLOCK" ? { kind: "end_of_block" as const }
    : /^QID\d+$/.test(dest) ? { kind: "question" as const, id: dest }
    : null;
  if (!to) { issues.push({ location: `${qid} · skip logic`, type: "reference", severity: "medium", message: `A skip to “${dest}” could not be read.`, autoAttempted: false, refs: [qid] }); return null; }
  let when: CExpr;
  /* a skip that carries a whole BooleanExpression (newer exports) is read in full, AND / OR and all */
  if (s.Logic && typeof s.Logic === "object") {
    when = readLogic(s.Logic, `${qid} · skip logic`, issues);
  } else if (m && op) {
    const ref: CRef = { kind: "question", id: m[1] };
    if (m[2] === "SelectableChoice" && m[3]) ref.choice = m[3];
    when = { t: "cmp", ref, op: m[2] === "ChoiceTextEntryValue" ? (op === "selected" ? "answered" : op) : op, ...(s.RightOperand !== undefined ? { value: s.RightOperand } : {}) };
  } else {
    when = { t: "raw", text: `${cond} ${loc}`, language: "qualtrics", refs: [qid], reason: "the skip condition is not recognised" };
    issues.push({ location: `${qid} · skip logic`, type: "custom_logic", severity: "high", message: `A skip condition could not be converted (“${cond}” on ${loc}).`, suggestion: "Rebuild it in the Skip logic section.", autoAttempted: true, refs: [qid] });
  }
  return { when, to };
}

/* ------------------------------------------------------------ blocks & flow */

function blockNode(b: { id: string; description: string; pages: string[][]; options: Json }, questions: Map<string, CanonicalQuestion>, issues: Issue[]): CFlow {
  const o = b.options ?? {};
  const node: Extract<CFlow, { t: "block" }> = { t: "block", sourceId: b.id, title: b.description || undefined, pages: b.pages.filter((p) => p.length) };
  if (!node.pages.length) node.pages = [[]];
  const rq = str(o.RandomizeQuestions);
  if (rq && rq !== "false" && rq !== "None") {
    node.randomizeQuestions = true;
    if (rq !== "true" && rq !== "RandomWithXPerPage") issues.push({ location: `Block ${b.description || b.id}`, type: "converted", severity: "medium", message: `Block “${b.description || b.id}” randomizes its questions (“${rq}”); imported as a plain shuffle of its pages.`, autoAttempted: true });
  }
  const looping = str(o.Looping);
  if (looping && looping !== "None") {
    const lo: Json = o.LoopingOptions ?? {};
    let loop: CLoop | undefined;
    if (looping === "Question" && lo.QID) {
      const locator = str(lo.ChoiceLocator);
      loop = { kind: "question", questionId: str(lo.QID), filter: /Unselected|NotSelected/.test(locator) ? "notSelected" : /Selected/.test(locator) ? "selected" : /Displayed/.test(locator) ? "displayed" : "all", loopVar: "item", randomize: str(lo.Randomization) === "All" };
    } else if (looping === "Static" || lo.Static) {
      const rows = Object.entries<Json>(lo.Static ?? {}).sort((a, c) => Number(a[0]) - Number(c[0]));
      const width = Math.max(1, ...rows.map(([, r]) => Object.keys(r ?? {}).length));
      loop = {
        kind: "static", loopVar: "item", randomize: str(lo.Randomization) === "All",
        fieldNames: Array.from({ length: width }, (_, k) => (k === 0 ? "label" : `field${k + 1}`)),
        items: rows.map(([code, r]) => ({ code, label: str(r?.["1"]), fields: Object.fromEntries(Object.entries<unknown>(r ?? {}).map(([k, v]) => [k === "1" ? "label" : `field${k}`, str(v)])) })),
      };
    }
    if (loop) node.loop = loop;
    else issues.push({ location: `Block ${b.description || b.id}`, type: "unsupported", severity: "high", message: `Block “${b.description || b.id}” uses Loop & Merge (“${looping}”) in a form that could not be read.`, suggestion: "Wrap the block in a loop in Architect.", autoAttempted: false });
  }
  void questions;
  return node;
}

/**
 * QUALTRICS SCORING (2026-12-02, I2's unexplained scenarios). A scoring category gives some answers a grade
 * (GradingData on the question: a choice, or a matrix row and column), and `${gr://SC_…/Score}` is the sum of the
 * grades of what the respondent chose. Surveys copy it into an embedded field and branch or show questions on it
 * ("Score_Q17_1 ≥ 1"). It was kept as the literal text, so every such condition was false and the questions behind
 * it could never be shown. A field whose whole value is one category's Score now becomes that sum, as an expression
 * over the graded answers. Unanswered counts 0 (what Qualtrics does with IgnoreNullValues).
 */
type ScoreTerm = { qid: string; row?: string | number; code: string | number; grade: number };
let scoreTerms = new Map<string, ScoreTerm[]>();

function readScoring(qsfQ: Map<string, Json>, questions: Map<string, CanonicalQuestion>, sco: Json[]): void {
  scoreTerms = new Map();
  /* a carried choice is "x" + its id in the question it comes from (once per step of a chain); its answer is that question's code */
  const carried = (q: CanonicalQuestion, cid: string, into: "rows" | "options", depth = 0): string | number | undefined => {
    if (depth > 8 || !q.carryForward || q.carryForward.into !== into || !cid.startsWith("x")) return undefined;
    const src = questions.get(q.carryForward.questionId);
    if (!src) return undefined;
    const id = cid.slice(1);
    return src.options.find((o) => o.sourceId === id)?.code ?? carried(src, id, "options", depth + 1);
  };
  for (const el of sco) for (const c of arr<Json>(el.Payload?.ScoringCategories)) if (c?.ID) scoreTerms.set(str(c.ID), []);
  for (const [qid, p] of qsfQ) {
    const q = questions.get(qid);
    if (!q) continue;
    for (const g of arr<Json>(p.GradingData)) {
      for (const [sc, raw] of Object.entries<unknown>(g?.Grades ?? {})) {
        const grade = Number(raw);
        if (!Number.isFinite(grade) || grade === 0) continue;
        const cid = str(g.ChoiceID), aid = g.AnswerID != null ? str(g.AnswerID) : "";
        let term: ScoreTerm | null = null;
        if (aid) {
          const row = q.rows.find((r) => r.sourceId === cid)?.code ?? carried(q, cid, "rows"), col = q.options.find((o) => o.sourceId === aid);
          if (row !== undefined && col) term = { qid, row, code: col.code, grade };
        } else {
          const code = q.options.find((x) => x.sourceId === cid)?.code ?? carried(q, cid, "options");
          if (code !== undefined) term = { qid, code, grade };
        }
        if (!scoreTerms.has(sc)) scoreTerms.set(sc, []);
        if (term) scoreTerms.get(sc)!.push(term);
      }
    }
  }
}

/**
 * `{{score.@SC_x}}` (left by `qsfPiping`) → the category's Score as an expression over the graded answers: inside an
 * inline expression it is a bracketed term; on its own in a text it is an inline expression. A category the file
 * does not define is put back as the pipe it was, so it is reported and not silently shown as nothing.
 */
function withScores(text: string): string {
  if (!text.includes("{{score.@")) return text;
  const term = (sc: string, alone: boolean): string => { const e = scoreExpression(sc); return e === null ? (alone ? `\${gr://${sc}/Score}` : "0") : alone ? `{{expr: ${e}}}` : `(${e})`; };
  return text
    .replace(/\{\{expr:((?:[^{}]|\{\{[^{}]*\}\})*)\}\}/g, (_w, body: string) => `{{expr:${body.replace(/\{\{score\.@(\w+)\}\}/g, (_m, sc: string) => term(sc, false))}}}`)
    .replace(/\{\{score\.@(\w+)\}\}/g, (_m, sc: string) => term(sc, true));
}

/** the expression for one category's Score, or null when the file declares no such category */
function scoreExpression(sc: string): string | null {
  const terms = scoreTerms.get(sc);
  if (!terms) return null;
  if (!terms.length) return "0";
  return terms.map((t) => `if({{@${t.qid}${t.row !== undefined ? `[${t.row}]` : ""}}} == "${String(t.code).replace(/["\\]/g, "\\$&")}", ${t.grade}, 0)`).join(" + ");
}

/** the answer an instruction names, when the text is an instruction and names exactly one of the answers; else null */
export function instructedAnswer(text: string, options: { id: string; label: string }[]): string | null {
  if (!text || text.includes("?") || text.length > 400) return null;
  const norm = (x: string) => x.toLowerCase().replace(/[“”"'‘’.,!]/g, "").replace(/\s+/g, " ").trim();
  const re = /\b(?:select|choose|pick|mark|click(?:\s+on)?|answer|check)\s+(?:the\s+(?:option|answer|response|word|box|number)\s+)?(?:that says\s+|labell?ed\s+)?[“"'‘]?(.{1,60}?)[”"'’]?(?=\s+(?:for|in|on|as|to|here|from|below|so)\b|[.,;!]|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    /* "if you …, select X" is a hint, not an instruction */
    if (/\bif\b[^.!;]*$/i.test(text.slice(0, m.index))) continue;
    const want = norm(m[1]);
    const hits = options.filter((o) => norm(o.label) === want);
    if (want && hits.length === 1) return hits[0].id;
  }
  return null;
}

function embeddedField(e: Json, fid: string, issues: Issue[]): CanonicalEmbeddedField | null {
  const name = str(e.Field || e.Description);
  if (!name) return null;
  const value = str(e.Value);
  const vt = str(e.VariableType);
  const dataType: CanonicalEmbeddedField["dataType"] = /Date/i.test(vt) ? "date" : /Scale|Number/i.test(vt) ? "decimal" : "string";
  if (!value) return { name, source: "url", dataType, sourceType: str(e.Type) || "Custom" };
  const score = /^\s*\$\{gr:\/\/(SC_\w+)\/Score\}\s*$/.exec(value);
  const expr = score ? scoreExpression(score[1]) : null;
  if (expr !== null) return { name, source: "expression", value: expr, dataType: dataType === "string" ? "decimal" : dataType, sourceType: str(e.Type), expressionOverAnswers: true };
  if (/\$e?\{/.test(value)) {
    /* a value worked out from other answers or fields: math is an expression, text with pipes is filled in by the flow */
    const fv0 = qsfFieldValue(value);
    /* scores inside math are bracketed terms of the expression; in a text each is its own inline expression */
    const fv = { ...fv0, value: fv0.source === "expression" ? fv0.value.replace(/\{\{score\.@(\w+)\}\}/g, (_m, sc: string) => { const e = scoreExpression(sc); return e === null ? "0" : `(${e})`; }) : withScores(fv0.value), ...(fv0.source === "expression" && fv0.value.includes("{{score.@") ? { overAnswers: true } : {}) };
    if (unconvertedPiping(fv.value).length) issues.push({ location: `Flow · ${fid} · ${name}`, type: "converted", severity: "medium", message: `Embedded field ${name} is set from “${value}”, which contains piping that could not be converted.`, suggestion: "Rewrite the value as a Rescript expression.", autoAttempted: true });
    return { name, source: fv.source, value: fv.value, dataType: fv.overAnswers && dataType === "string" ? "decimal" : dataType, sourceType: str(e.Type), ...(fv.overAnswers ? { expressionOverAnswers: true } : {}) };
  }
  return { name, source: "static", value, dataType, sourceType: str(e.Type) };
}
