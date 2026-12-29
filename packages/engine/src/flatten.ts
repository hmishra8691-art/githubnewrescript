import { fixedAlternativesOf, isFixedOtherKey, FIXED_OTHER_SUFFIX } from "./conjointFixed.js";
import { flattenKitAnswer } from "./componentKit.js";
import { isVideoRecording, videoAnswerTranscript } from "./videoRecording.js";
import { maxdiffTaskOptOut } from "./maxdiffOptOut.js";
import { dontKnowEnabled, responseStatus } from "./dontKnow.js";
import type { SurveyDefinition, Question } from "@rescript/schema";
import { isCascading, cascadeParentOf, CASCADE_PARENT_SUFFIX } from "./cascade.js";
import { isQuiz, quizCorrectValue } from "./quizKey.js";
import { optionColumn, rowColumn, cellColumn, indexColumn, type SuffixPatterns } from "./derivedNames.js";
import { loopKeySuffix, type LoopContext, type ResponseState } from "./state.js";
import { otherBoxCodes, otherTextFor, otherColumnFor, otherKeyFor, legacyOtherKey } from "./otherSpecify.js";
import { directChildLoops, directQuestionIdsInLoop, loopNodes, loopVariablePrefix, type LoopFlowNode } from "./loopModel.js";
import { designFor, designVersionFor, shuffleAlternatives } from "./designVersion.js";
import { isGeoAnswer, hasCoordinates, geoText, round6 } from "./geo.js";
import { clickAreaColumns, clickAreasOf, clickDetailColumns } from "./clickAreas.js";
import { highlightColumns } from "./textHighlight.js";
import { treeColumns } from "./treeTest.js";
import { journeyColumns } from "./journeyMap.js";
import { protoColumns, siteColumns } from "./prototypeTest.js";
import { sortModeOf, placementOf } from "./cardSort.js";
import { dialColumns, isDialQuestion, withoutDialSamples } from "./dialRating.js";
import { isAcbcAnswer } from "./acbc.js";
import { withOptionUniverse } from "./optionUniverse.js";
import { DUAL_SUFFIX, isDualKey } from "./conjointSuite.js";

export type FlatVars = Record<string, unknown>;

/**
 * Flatten the response state into the exported variable map.
 * This is the same naming the Variable Dictionary documents:
 *   single/numeric/text        VAR            scalar
 *   multi                      VAR            array of codes
 *                              VAR_<code>     0/1 per option
 *   matrix_*                   VAR_<row>      scalar / array per row
 *   composite                  <colStem>_<row>  per cell
 *   allocation                 VAR_<code>     numeric per option
 *   ranking                    VAR_<code>     rank position (1..n)
 *   lists                      VAR_1..VAR_n
 *   other specify              VAR_other
 */
export interface FlattenOptions {
  /**
   * Where the platform lives, e.g. `https://studio.example.com`. A recording
   * stored in Cloudflare is kept in the answer as the stable `/api/media/<id>`
   * — behind a sign-in, not a bearer credential — and an export is opened
   * outside the platform, so the path is made absolute here. Legacy signed
   * URLs and anything else pass through untouched.
   */
  mediaBaseUrl?: string | null;
  /**
   * The survey's derived-column naming scheme (§44). `flattenVariables` fills
   * this from `def.variableNaming` so that this file and `variables.ts`
   * compose their names the same way — the two used to spell the suffixes out
   * separately, and a disagreement meant answers written at interview time
   * that reached no export.
   */
  naming?: SuffixPatterns;
}

/** `/api/media/<id>` made absolute; every other URL as it was. */
export function exportMediaUrl(url: unknown, opts?: FlattenOptions): string {
  const u = typeof url === "string" ? url : "";
  if (!u) return "";
  if (/^\/api\/media\/[^/?#]+(?:\/[^/?#]+)?$/.test(u) && opts?.mediaBaseUrl) return `${opts.mediaBaseUrl.replace(/\/+$/, "")}${u}`;
  return u;
}

export function flattenVariables(def: SurveyDefinition, state: ResponseState, options: FlattenOptions = {}): FlatVars {
  /* one merge, so no call site can forget the naming scheme */
  const opts: FlattenOptions = { ...options, naming: options.naming ?? def.variableNaming };
  const out: FlatVars = {};

  /*
   * LOOP ITERATIONS LAND IN POSITIONAL COLUMNS — `Q7_1`, `Q7_2`, … — the
   * columns the dictionary declares up front (§29, §37). Position n's item is
   * read from `LOOP_<VAR>_ITEM_n_CODE`, which `runCalculations` writes into
   * `state.calculated` on every trigger and which is stored with the response,
   * so an export of a finished response needs no re-resolution.
   *
   * This replaces the `Q7_<code>` naming, which never reached an export at all
   * (the dictionary did not know those names) and collided with a multi-select's
   * own `Q7_<optionCode>` flag columns. The old spelling is kept ONLY as a
   * fallback for a response stored before the loop variables existed, so those
   * rows keep flattening to what they flattened to before.
   */
  const placed = placeLoopAnswers(def, state, out, opts);

  /*
   * The design block each respondent answered.
   *
   * Derived from their seed rather than stored (see designVersion.ts), which
   * is why it is written here rather than by whatever wrote the answer: it is
   * a fact about the response, available the moment the seed is, and every
   * export, dataset and analysis reads it through this function.
   */
  for (const q of def.questions) {
    if (q.type !== "conjoint_task" && q.type !== "maxdiff_task") continue;
    const design = designFor(def, q);
    if (!design) continue;
    /*
     * Conjoint audit 2026-10-17: without a seed there is no version to derive.
     * `designVersionFor(…, undefined)` hashed the question id alone and gave
     * EVERY respondent the same, made-up version — which is what the XLSX
     * export (it passed no seed) wrote for multi-version designs. Blank is
     * honest; a guessed version attaches choices to concepts nobody saw.
     */
    // a bigint seed may arrive from the database as a numeric string; null / "" / non-numeric is no seed
    const seedNum = state.seed == null || (state.seed as unknown) === "" ? NaN : Number(state.seed);
    if (!Number.isFinite(seedNum)) continue;
    out[`${q.variableName}_VERSION`] = designVersionFor(q, design.rows, seedNum, state.calculated);
  }

  /*
   * Every answer entry grouped by its question (plain + loop-suffixed), once. The per-question filter over every
   * answer this replaces was O(questions × answers) on each call — and the runtime calls this on every page, so a
   * 150-question survey spent most of a walk here. Same entries, same order.
   */
  const entriesByQuestion = new Map<string, [string, unknown][]>();
  for (const [k, v] of Object.entries(state.answers)) {
    const at = k.indexOf("@");
    const base = at < 0 ? k : k.slice(0, at);
    let list = entriesByQuestion.get(base);
    if (!list) entriesByQuestion.set(base, (list = []));
    list.push([k, v]);
  }
  for (const q0 of def.questions) {
    /* a carried list writes its source's codes as columns, as variables.ts declares them (optionUniverse.ts) */
    const q = withOptionUniverse(q0, def.questions);
    // every answer entry for this question (plain + loop-suffixed)
    const entries = entriesByQuestion.get(q.id) ?? [];
    for (const [key, value] of entries) {
      if (placed.has(key)) continue;
      // legacy fallback for loop answers whose loop variables are absent
      const loopSuffix = key.includes("@") ? `_${key.split("@").slice(1).join("_")}` : "";
      if (q.type === "conjoint_task" || q.type === "maxdiff_task") flattenTasks(def, q, value, `${q.variableName}${loopSuffix}`, out, state.seed);
      else flattenQuestion(q, value, `${q.variableName}${loopSuffix}`, out, opts);
    }
    /*
     * "Other, specify" — ONE COLUMN PER BOX, the question's own iteration
     * only. The loop pass below writes the per-iteration columns; reading a
     * loop-suffixed key here would put one iteration's text in the flat
     * column as well.
     *
     * A question with three flagged options collects three different brands
     * and now exports three; before per-option keys it exported one, because
     * all three boxes wrote to the same place. The FIRST flagged option keeps
     * `VAR_other` so last month's export still lines up beside this one.
     */
    // options' boxes, then grid rows' (`VAR_<row>_other`, see `otherRows`)
    for (const code of otherBoxCodes(q)) {
      const text = otherTextFor(state, q, code, null);
      if (!text) continue;
      out[otherColumnFor(q, code)] = text;
      placed.add(otherKeyFor(q.id, code, null));
    }
    placed.add(legacyOtherKey(q.id, null));

    // AQ-08 cascading dropdown: the parent of the stored child, derived from the DEFINITION (not the posted __parent)
    if (isCascading(q)) {
      const parent = cascadeParentOf(q, state.answers[q.id]);
      if (parent !== null) out[`${q.variableName}_PARENT`] = parent;
      placed.add(`${q.id}${CASCADE_PARENT_SUFFIX}`);
    }

    /*
     * "I don't know" (dontKnow.ts): VAR_DK = 1 when chosen, 0 when the question was answered, blank when neither —
     * the answer column itself never holds the choice. Only on a question that offers it, so no other export grows.
     */
    if (dontKnowEnabled(q)) {
      const status = responseStatus(state, q, null);
      if (status !== "unanswered") out[`${q.variableName}_DK`] = status === "dont_know" ? 1 : 0;
    }

    // a rating's optional comment: `<id>__comment` → VAR_COMMENT (Video Rating, "Allow Additional Comment")
    const comment = state.answers[`${q.id}__comment`];
    if (typeof comment === "string" && comment.trim()) out[`${q.variableName}_COMMENT`] = comment;

    // voice: `<id>__voice` → VAR_VOICE_TRANSCRIPT / _CONFIDENCE / _REPEATS / _CLARIFICATIONS (aiConversation.ts)
    const voice = state.answers[`${q.id}__voice`] as { transcript?: string; confidence?: number; repeats?: number; clarifications?: number } | undefined;
    if (voice && typeof voice === "object") {
      if (voice.transcript) out[`${q.variableName}_VOICE_TRANSCRIPT`] = voice.transcript;
      if (typeof voice.confidence === "number") out[`${q.variableName}_VOICE_CONFIDENCE`] = Math.round(voice.confidence * 100) / 100;
      if (typeof voice.repeats === "number") out[`${q.variableName}_VOICE_REPEATS`] = voice.repeats;
      if (typeof voice.clarifications === "number") out[`${q.variableName}_VOICE_CLARIFICATIONS`] = voice.clarifications;
    }

    // follow-up probes: `<id>__probe_n` / `__probe_n_q` → VAR_PROBE_n / VAR_PROBE_n_Q (probe.ts)
    for (let n = 1; n <= 5; n++) {
      const prompt = state.answers[`${q.id}__probe_${n}_q`];
      if (prompt === undefined) break;
      out[`${q.variableName}_PROBE_${n}_Q`] = prompt;
      out[`${q.variableName}_PROBE_${n}`] = state.answers[`${q.id}__probe_${n}`] ?? null;
    }

    // ---- gamified / experimental families (variant batch) ----
    // Side answers live beside the answer exactly like `__other` above:
    // `<id>__correct`, `__rt`, `__timeout`, `__passed`. A reaction-time map
    // (`{rowCode: ms}`) spreads to one column per row, matching the
    // dictionary's VAR_<row>_RT.
    for (const [suffix, stem] of [
      ["correct", "CORRECT"], ["passed", "PASSED"], ["timeout", "TIMEOUT"], ["rt", "RT"],
    ] as const) {
      const side = state.answers[`${q.id}__${suffix}`];
      if (side === undefined) continue;
      if (suffix === "rt" && side && typeof side === "object" && !Array.isArray(side)) {
        for (const [row, ms] of Object.entries(side as Record<string, unknown>)) {
          out[`${q.variableName}_${row}_RT`] = ms;
        }
      } else {
        out[`${q.variableName}_${stem}`] = side;
      }
    }
    /* D14: a quiz's _CORRECT is graded HERE from the key the stored definition holds (assessment, else the legacy
       meta.correct) — the browser's __correct is only a fallback for a definition without a key (quizKey.ts) */
    if (isQuiz(q)) {
      const graded = quizCorrectValue(q, state.answers[q.id]);
      if (graded !== undefined) out[`${q.variableName}_CORRECT`] = graded;
    }
  }

  for (const [k, v] of Object.entries(state.calculated)) out[k] = v;
  for (const [k, v] of Object.entries(state.embedded)) out[k] = v;
  return out;
}

/**
 * DESIGN-TASK ANSWERS → the per-task columns the dictionary declares
 * (variables.ts): CBC `VAR_T<n>`, MaxDiff `VAR_T<n>_BEST/_WORST`, Menu
 * `VAR_T<n>_<item>` 0/1 + `_NONE` + `_TOTAL`. Items and prices come from the
 * design rows of the version this respondent answered, so a bundle total is
 * computed from the prices they actually saw.
 */
function flattenTasks(def: SurveyDefinition, q: Question, value: unknown, varName: string, out: FlatVars, seed?: number): void {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const design = def.designs.find((d) => d.id === q.settings.designRef);
  const vals = value as Record<string, unknown>;
  const isMenu = design?.kind === "menu";
  /* F4 2026-10-22: rating-based (CVA) tasks hold a rating; a dual-response CBC holds "<task>_buy" beside the choice */
  const isCva = design?.kind === "cva";
  const isDual = design?.kind === "conjoint" && (design?.config as { dualResponseNone?: boolean } | undefined)?.dualResponseNone === true;
  const rows = (design?.file?.rows ?? []) as Record<string, unknown>[];
  // the version this respondent answered was written above from the seed (designVersion.ts)
  const version = String(out[`${varName}_VERSION`] ?? out[`${q.variableName}_VERSION`] ?? "1");
  for (const [task, v] of Object.entries(vals)) {
    if (v == null || v === "") continue;
    /* 2026-11-10: the text typed for a fixed "specify" alternative — its own column, never a choice */
    if (design?.kind === "conjoint" && isFixedOtherKey(task) && fixedAlternativesOf(design.config).some((f) => f.specify)) { const t = String(v).trim(); if (t) out[`${varName}_T${task.slice(0, -FIXED_OTHER_SUFFIX.length)}_OTHER`] = t; continue; }
    if (isDual && isDualKey(task)) { out[`${varName}_T${task.slice(0, -DUAL_SUFFIX.length)}_BUY`] = v === "yes" ? 1 : v === "no" ? 0 : String(v); continue; }
    if (isCva) { const n = Number(v); out[`${varName}_T${task}`] = Number.isFinite(n) ? n : String(v); continue; }
    if (q.type === "maxdiff_task") {
      const bw = v as { best?: unknown; worst?: unknown };
      if (bw.best != null) out[`${varName}_T${task}_BEST`] = Number(bw.best);
      if (bw.worst != null) out[`${varName}_T${task}_WORST`] = Number(bw.worst);
      // 2026-11-10: a set answered with an opt-out the design offers — the kind, and no best / worst
      const optOut = maxdiffTaskOptOut(design?.config, v);
      if (optOut) out[`${varName}_T${task}_OPTOUT`] = optOut;
      // METHOD-04: the anchor answer (all / some / none) — one column per task
      const anchor = (v as { anchor?: unknown }).anchor;
      if (anchor != null && anchor !== "") out[`${varName}_T${task}_ANCHOR`] = String(anchor);
      // METHOD-14: the order this respondent saw the items in. The renderer rolls it from
      // (seed, question, task) via shuffleAlternatives, so it is recomputed, not stored.
      // a null / "" seed is no seed (the response predates seeds, or the store lost it): no order is invented
      const mdSeed = seed == null || (seed as unknown) === "" ? NaN : Number(seed);
      if (Number.isFinite(mdSeed)) {
        const shown = shuffleAlternatives(
          rows.filter((r) => String(r.version ?? "1") === version && String(r.task) === task),
          mdSeed,
          `${q.id}:${task}`,
        );
        if (shown.length) out[`${varName}_T${task}_ORDER`] = shown.map((r, i) => String(r.item_index ?? i)).join("|");
      }
    } else if (isMenu) {
      const chosen = Array.isArray(v) ? v.map(String) : [];
      const items = rows.filter((r) => String(r.version ?? "1") === version && String(r.task) === task);
      let total = 0;
      for (const it of items) {
        const picked = Number(it.required) === 1 || chosen.includes(String(it.item));
        out[`${varName}_T${task}_${it.item}`] = picked && !chosen.includes("none") ? 1 : 0;
        if (picked && !chosen.includes("none") && Number.isFinite(Number(it.price_value))) total += Number(it.price_value);
      }
      out[`${varName}_T${task}_NONE`] = chosen.includes("none") ? 1 : 0;
      out[`${varName}_T${task}_TOTAL`] = chosen.includes("none") ? 0 : Math.round(total * 100) / 100;
    } else {
      const n = Number(v);
      out[`${varName}_T${task}`] = Number.isFinite(n) ? n : String(v);
      // conjoint audit 2026-10-17: the CBC shown order — design alternative numbers top to bottom
      // (None last), recomputed from the seed exactly as the renderer rolls it
      const seedNum = seed == null || (seed as unknown) === "" ? NaN : Number(seed);
      if (Number.isFinite(seedNum) && out[`${varName}_VERSION`] != null) {
        const shown = shuffleAlternatives(
          rows.filter((r) => String(r.version ?? "1") === version && String(r.task) === task),
          seedNum,
          `${q.id}:${task}`,
        );
        if (shown.length) out[`${varName}_T${task}_ORDER`] = shown.map((r, i) => String(r.alt ?? i + 1)).join("|");
      }
    }
  }
}

function flattenQuestion(q: Question, value: unknown, varName: string, out: FlatVars, opts: FlattenOptions = {}): void {
  if (value === undefined) return;

  switch (q.type) {
    case "multi_select":
    case "multi_dropdown":
    case "image_select": {
      /*
       * A single-choice image select is a SINGLE answer, and writing it as a
       * one-element array with a full set of 0/1 flags disagreed with what
       * `variables.ts` declares for it. The flags were written and never
       * exported; the value itself survived only because a one-element array
       * happens to serialise like its element.
       *
       * The two files now agree: single behaves like single_select,
       * multiple keeps the flags — and those flags are now declared, so a
       * multiple-choice image question finally reaches the export properly.
       */
      if (q.type === "image_select" && (q.settings?.maxSelections ?? 1) === 1) {
        out[varName] = Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
        break;
      }
      const arr = Array.isArray(value) ? value : value == null ? [] : [value];
      out[varName] = arr;
      for (const opt of q.options) {
        out[optionColumn(varName, opt.code, opts.naming)] = arr.some((v) => String(v) === String(opt.code)) ? 1 : 0;
      }
      break;
    }
    case "ranking":
    case "image_ranking": {
      const arr = Array.isArray(value) ? value : [];
      out[varName] = arr;
      arr.forEach((code, i) => {
        out[optionColumn(varName, code as string, opts.naming)] = i + 1;
      });
      break;
    }
    case "allocation": {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        let total = 0;
        for (const [code, v] of Object.entries(value as Record<string, unknown>)) {
          out[optionColumn(varName, code, opts.naming)] = v;
          const n = Number(v);
          if (Number.isFinite(n)) total += n;
        }
        out[`${varName}_total`] = total;
      }
      break;
    }
    case "numeric_list":
    case "text_list": {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        // labeled form fields: keyed by row code
        for (const [rc, v] of Object.entries(value as Record<string, unknown>)) {
          out[rowColumn(varName, rc, opts.naming)] = v;
        }
      } else {
        const arr = Array.isArray(value) ? value : [];
        out[varName] = arr;
        arr.forEach((v, i) => {
          out[indexColumn(varName, i + 1, opts.naming)] = v;
        });
      }
      break;
    }
    case "matrix_single":
    case "matrix_numeric":
    case "matrix_text":
    case "matrix_dropdown":
    case "slider": {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        for (const [row, v] of Object.entries(value as Record<string, unknown>)) {
          out[rowColumn(varName, row, opts.naming)] = v;
        }
        /* an open or hybrid sort: the pile again, as a category (variables.ts declares the same columns) */
        if (q.type === "matrix_single" && sortModeOf(q) !== "closed") {
          for (const row of q.rows ?? []) {
            const x = placementOf(q, (value as Record<string, unknown>)[String(row.code)]);
            out[`${rowColumn(varName, row.code, opts.naming)}_PILE`] = !x ? "" : !x.own ? x.label : x.key.startsWith("own:#") || x.key === "own:" ? "" : x.key.slice(4);
          }
        }
      } else {
        out[varName] = value;
      }
      break;
    }
    case "matrix_multi": {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        for (const [row, v] of Object.entries(value as Record<string, unknown>)) {
          const arr = Array.isArray(v) ? v : v == null ? [] : [v];
          out[rowColumn(varName, row, opts.naming)] = arr;
          for (const col of q.columns.length ? q.columns : []) {
            for (const opt of col.options) {
              out[cellColumn(varName, row, opt.code, opts.naming)] = arr.some(
                (x) => String(x) === String(opt.code),
              )
                ? 1
                : 0;
            }
          }
          for (const opt of q.options) {
            out[cellColumn(varName, row, opt.code, opts.naming)] = arr.some(
              (x) => String(x) === String(opt.code),
            )
              ? 1
              : 0;
          }
        }
      }
      break;
    }
    case "hotspot": {
      // array of {x, y} percentages -> VAR_<i>_X / VAR_<i>_Y
      const pts = Array.isArray(value) ? (value as { x: number; y: number }[]) : [];
      pts.forEach((pt, i) => {
        out[`${varName}_${i + 1}_X`] = Math.round((Number(pt?.x) || 0) * 10) / 10;
        out[`${varName}_${i + 1}_Y`] = Math.round((Number(pt?.y) || 0) * 10) / 10;
      });
      /* areas of interest (clickAreas.ts): a flag per area and the first click's area, derived from the same clicks */
      Object.assign(out, clickAreaColumns(varName, clickAreasOf(q), value));
      Object.assign(out, clickDetailColumns(q, varName, value));
      break;
    }
    case "geo": {
      if (!isGeoAnswer(value)) break;
      const text = geoText(value);
      if (text) out[varName] = text;
      if (hasCoordinates(value)) { out[`${varName}_LAT`] = round6(value.lat); out[`${varName}_LNG`] = round6(value.lng); }
      if (typeof value.accuracy === "number") out[`${varName}_ACCURACY_M`] = Math.round(value.accuracy);
      if (typeof value.radiusM === "number") out[`${varName}_RADIUS_M`] = Math.round(value.radiusM);
      const a = value.address;
      if (a) {
        if (a.city) out[`${varName}_CITY`] = a.city;
        if (a.region) out[`${varName}_REGION`] = a.region;
        if (a.country) out[`${varName}_COUNTRY`] = a.country;
        if (a.postal) out[`${varName}_POSTAL`] = a.postal;
      }
      if (value.source) out[`${varName}_SOURCE`] = value.source;
      break;
    }
    case "acbc_task": {
      if (!isAcbcAnswer(value)) break;
      const safe = (a: string) => a.replace(/[^A-Za-z0-9]+/g, "_");
      for (const [a, l] of Object.entries(value.byo)) out[`${varName}_BYO_${safe(a)}`] = l;
      if (value.winner) for (const [a, l] of Object.entries(value.winner.profile)) out[`${varName}_WINNER_${safe(a)}`] = l;
      out[`${varName}_UNACCEPTABLE`] = value.unacceptable.filter((r) => r.confirmed).map((r) => `${r.attribute}=${r.level}`).join("|");
      out[`${varName}_MUSTHAVE`] = value.mustHave.filter((r) => r.confirmed).map((r) => `${r.attribute}=${r.level}`).join("|");
      out[`${varName}_SCREENED`] = value.screens.reduce((n, s) => n + s.concepts.length, 0);
      out[`${varName}_ACCEPTED`] = value.screens.reduce((n, s) => n + Object.values(s.verdicts).filter((v) => v === "yes").length, 0);
      out[`${varName}_ROUNDS`] = value.tournament.filter((r) => r.chosen).length;
      /* F4 2026-10-22: the winner's summed price, when the design shows one */
      if (value.winner && typeof value.winner.price === "number") out[`${varName}_WINNER_PRICE`] = value.winner.price;
      out[`${varName}_JSON`] = JSON.stringify(value);
      break;
    }
    case "annotation": {
      const v = (value ?? {}) as { pins?: unknown[]; strokes?: unknown[] };
      const pins = Array.isArray(v.pins) ? v.pins : [];
      const strokes = Array.isArray(v.strokes) ? v.strokes : [];
      out[`${varName}_PINS`] = pins.length;
      out[`${varName}_STROKES`] = strokes.length;
      out[`${varName}_JSON`] = pins.length || strokes.length ? JSON.stringify({ pins, strokes }) : "";
      break;
    }
    case "journey_map": { Object.assign(out, journeyColumns(q, varName, value)); break; }
    case "prototype_test": { Object.assign(out, protoColumns(q, varName, value)); break; }
    case "site_task": { Object.assign(out, siteColumns(q, varName, value)); break; }
    case "tree_test": {
      Object.assign(out, treeColumns(q, varName, value));
      break;
    }
    case "text_highlight": {
      Object.assign(out, highlightColumns(q, varName, value));
      break;
    }
    case "media_timeline": {
      const every = Array.isArray(value) ? (value as { t: number; code?: unknown }[]) : [];
      const arr = withoutDialSamples(every);
      out[`${varName}_N`] = arr.length;
      out[`${varName}_JSON`] = every.length ? JSON.stringify(every) : "";
      if (isDialQuestion(q)) Object.assign(out, dialColumns(q, varName, every));
      for (const o of q.options ?? []) {
        out[`${varName}_${o.code}_N`] = arr.filter((r) => String(r?.code) === String(o.code)).length;
      }
      break;
    }
    case "upload": {
      const files = Array.isArray(value) ? value : value ? [value] : [];
      const n = Math.max(1, q.settings.maxFiles ?? 1);
      for (let i = 0; i < n; i++) {
        const f = files[i] as { url?: string; name?: string; size?: number } | undefined;
        const stem = n === 1 ? varName : indexColumn(varName, i + 1, opts.naming);
        out[`${stem}_URL`] = exportMediaUrl(f?.url, opts);
        out[`${stem}_NAME`] = f?.name ?? "";
        out[`${stem}_SIZE`] = f?.size ?? "";
      }
      /* Q7: a recorded video answer carries what was said — the transcript of its audio track (videoRecording.ts) */
      if (isVideoRecording(q)) {
        const t = videoAnswerTranscript(value);
        out[`${varName}_TRANSCRIPT`] = t?.text ?? "";
        out[`${varName}_TRANSCRIPT_SOURCE`] = t ? (t.source ?? "provider") : (files.length ? "none" : "");
      }
      break;
    }
    /* the columns declared by `questionVariables`'s `video_interview` case,
       in the same order and with the same names — the two are asserted equal */
    case "video_interview": {
      const a = (value ?? {}) as {
        watch?: { completed?: boolean; watchedSeconds?: number; percent?: number; replays?: number };
        audio?: { url?: string; durationSeconds?: number; retakes?: number };
        transcript?: { text?: string; source?: string };
      };
      out[varName] = (a.transcript?.text ?? "").trim();
      out[`${varName}_AUDIO_URL`] = exportMediaUrl(a.audio?.url, opts);
      out[`${varName}_DURATION_S`] = a.audio?.durationSeconds ?? "";
      out[`${varName}_RETAKES`] = a.audio?.retakes ?? "";
      out[`${varName}_TRANSCRIPT_SOURCE`] = a.transcript?.source ?? "";
      if (q.settings.interviewVideo?.url) {
        /* absent is not the same as "did not watch", so an untouched question
           exports blank rather than a 0 an analyst would count */
        out[`${varName}_VIDEO_COMPLETED`] = a.watch ? (a.watch.completed ? 1 : 0) : "";
        out[`${varName}_WATCHED_S`] = a.watch?.watchedSeconds ?? "";
        out[`${varName}_WATCHED_PCT`] = a.watch?.percent ?? "";
        out[`${varName}_REPLAYS`] = a.watch?.replays ?? "";
      }
      break;
    }
    case "repeating_group": {
      const entries = Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
      const n = Math.max(1, q.settings.maxRepeats ?? 10);
      out[`${varName}_N`] = entries.length;
      for (let i = 0; i < n; i++) {
        for (const r of q.rows ?? []) {
          out[`${varName}_${i + 1}_${r.code}`] = entries[i]?.[String(r.code)] ?? "";
        }
      }
      break;
    }
    case "composite":
    case "custom_table": {
      // { rowCode: { columnId: cellValue } } -> `${column.variableStem}_${row}`
      if (value && typeof value === "object" && !Array.isArray(value)) {
        for (const [row, cells] of Object.entries(value as Record<string, unknown>)) {
          if (!cells || typeof cells !== "object") continue;
          for (const [colId, v] of Object.entries(cells as Record<string, unknown>)) {
            const col = q.columns.find((c) => c.id === colId);
            const stem = col?.variableStem ?? `${varName}_${colId}`;
            if (col && (col.responseType === "multi" || col.responseType === "multi_dropdown")) {
              const arr = Array.isArray(v) ? v : v == null ? [] : [v];
              out[`${stem}_${row}`] = arr;
              for (const opt of col.options) {
                out[`${stem}_${row}_${opt.code}`] = arr.some(
                  (x) => String(x) === String(opt.code),
                )
                  ? 1
                  : 0;
              }
            } else {
              out[`${stem}_${row}`] = v;
            }
          }
        }
      }
      break;
    }
    case "custom_component":
      /* P9: the columns the kit's answer declares (variables.ts declares the same ones) */
      if (q.kit?.answer) flattenKitAnswer(q.kit.answer, value, varName, out);
      else out[varName] = value;
      break;
    default:
      out[varName] = value;
  }
}

/* ------------------------------------------------------------ loops */

/**
 * Place every loop-scoped answer in its positional column and return the
 * answer keys that were placed, so the caller can skip them.
 *
 * Works from the loop VARIABLES rather than from the answer keys: position n
 * is whatever `LOOP_<VAR>_ITEM_n_CODE` says ran n-th, which is how a randomised
 * loop still exports as `Q7_1..Q7_N` with the `_CODE` column saying which item
 * each position held. Nested loops recurse with the outer position prefixed:
 * `Q9_2_1` is the first inner iteration of the second outer one, and the inner
 * loop's own variables are prefixed by the outer item (`loopVariablePrefix`).
 */
function placeLoopAnswers(def: SurveyDefinition, state: ResponseState, out: FlatVars, opts: FlattenOptions = {}): Set<string> {
  const placed = new Set<string>();
  const byId = new Map(def.questions.map((q) => [q.id, q]));

  const place = (node: LoopFlowNode, parent: LoopContext | null, positionPrefix: string) => {
    const prefix = loopVariablePrefix(node, parent);
    const count = Number(state.calculated[`${prefix}_COUNT`]);
    if (!Number.isFinite(count)) return; // no loop variables: legacy fallback applies
    const questionIds = directQuestionIdsInLoop(node);
    const children = directChildLoops(node);
    for (let n = 1; n <= count; n++) {
      const code = state.calculated[`${prefix}_ITEM_${n}_CODE`];
      if (code == null) continue;
      const ctx: LoopContext = { loopVar: node.loopVar, loopId: node.id, code: String(code), label: "", index: n, parent };
      const suffix = loopKeySuffix(ctx);
      const position = `${positionPrefix}_${n}`;
      for (const qid of questionIds) {
        const q = byId.get(qid);
        if (!q) continue;
        const key = `${qid}${suffix}`;
        if (state.answers[key] === undefined) continue;
        flattenQuestion(withOptionUniverse(q, def.questions), state.answers[key], `${q.variableName}${position}`, out, opts);
        placed.add(key);
        /* the same per-box columns, inside the iteration's own prefix */
        for (const code of otherBoxCodes(q)) {
          const text = otherTextFor(state, q, code, ctx);
          if (!text) continue;
          const stem = otherColumnFor(q, code).slice(q.variableName.length);  // "_other" | "_other_97" | "_r5_other"
          out[`${q.variableName}${position}${stem}`] = text;
          placed.add(otherKeyFor(q.id, code, ctx));
        }
        placed.add(`${key}__other`);
      }
      for (const child of children) place(child, ctx, position);
    }
  };

  for (const { node, ancestors } of loopNodes(def)) {
    if (ancestors.length === 0) place(node, null, "");
  }
  return placed;
}
