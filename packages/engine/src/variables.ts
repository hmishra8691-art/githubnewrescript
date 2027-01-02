import { fixedAlternativesOf } from "./conjointFixed.js";
import { gridScaleOptions } from "./gridAxes.js";
import { kitColumns } from "./componentKit.js";
import { isVideoRecording } from "./videoRecording.js";
import { maxdiffOptOutsOf, MAXDIFF_OPT_OUT_MEANING } from "./maxdiffOptOut.js";
import { GAMIFICATION_VARIABLES } from "./gamification.js";
import { IAT_VARIABLES } from "./iatScore.js";
import { dontKnowEnabled } from "./dontKnow.js";
import type { SurveyDefinition, Question, VariableDef, FlowNode } from "@rescript/schema";
import { questionZooms, zoomParadataKey } from "./mediaZoom.js";
import { beforeAfterKeys } from "./beforeAfter.js";
import { ladderParadataKeys } from "./priceLadder.js";
import { shelfParadataKeys } from "./shelf.js";
import { clickAreasOf, clickTagsOf, clickTargetOf, OUTSIDE_AREA } from "./clickAreas.js";
import { highlightTagsOf, passageTokens, MAX_HIGHLIGHT_SENTENCES } from "./textHighlight.js";
import { sortModeOf } from "./cardSort.js";
const PILE_NOTE = "A listed pile is its label; a pile the respondent made is its name with capitals, accents, punctuation and a plural s folded away; an unnamed pile is blank.";
import { treeOf, treeTargetsOf, TREE_OUTCOME_LABELS } from "./treeTest.js";
import { isDialQuestion } from "./dialRating.js";
import { journeyHalf, journeyStagesOf, journeyTouchpointsOf, journeyScoreLabel, journeySkipAllowed, journeyNotesOf } from "./journeyMap.js";
import { prototypeOf, PROTO_OUTCOME_LABELS, siteAsksUrl, siteSuccessOf } from "./prototypeTest.js";
import {
  directChildLoops, directQuestionIdsInLoop, loopNodes, loopVariableNames, maxLoopIterations,
  possibleLoopItems, type LoopFlowNode,
} from "./loops.js";
import { listFillVariableNames, listFillItemsAreRows } from "./listFill.js";
import { otherOptions, otherRows, otherColumnFor, rowOtherCode } from "./otherSpecify.js";
import { fieldDataType } from "./fields.js";
import { questionAi, voiceOn } from "./aiConversation.js";
import { embeddedCatalog } from "./embedded.js";
import { stripHtmlText } from "./html.js";
import { withOptionUniverse } from "./optionUniverse.js";
import { optionColumn, rowColumn, cellColumn, indexColumn, type SuffixPatterns } from "./derivedNames.js";
import { randomizerOrderVariable, questionOrderVariable, recordedAxes } from "./displayOrder.js";
import { randomizerVariable, armVariableBase } from "./exactBalance.js";

/*
 * VALUE LABELS ARE PLAIN TEXT. A code's label goes into the CSV dictionary,
 * the XLSX value-labels sheet, SPSS syntax and the analytics legend — none of
 * which render HTML — so the markup a rich option label carries is removed
 * here, once, and a picture-only option reads as its alt text.
 */
const valueLabel = (label: string) => (label.includes("<") ? stripHtmlText(label) : label);

/**
 * Variable / Data Dictionary generator (requirement §9).
 * Derives the full variable list from the programmed survey so the
 * dictionary is always consistent with the instrument.
 */

function valueMap(q: { options: { code: string | number; label: string; value?: string | number }[] }): {
  codes: (string | number)[];
  labels: Record<string, string>;
  exportValues?: Record<string, string | number>;
} {
  const codes = q.options.map((o) => o.code);
  const labels: Record<string, string> = {};
  for (const o of q.options) labels[String(o.code)] = valueLabel(o.label);
  const ev = exportValuesOf(q.options);
  return { codes, labels, ...(ev ? { exportValues: ev } : {}) };
}

/** code → export value, only when at least one option sets a value different from its code */
function exportValuesOf(options: { code: string | number; value?: string | number }[]): Record<string, string | number> | undefined {
  if (!options.some((o) => o.value !== undefined && o.value !== "" && String(o.value) !== String(o.code))) return undefined;
  const out: Record<string, string | number> = {};
  for (const o of options) out[String(o.code)] = o.value !== undefined && o.value !== "" ? o.value : o.code;
  return out;
}

function pageLocator(def: SurveyDefinition): Map<string, { pageId: string; sectionId?: string }> {
  const map = new Map<string, { pageId: string; sectionId?: string }>();
  const walk = (nodes: FlowNode[], section?: string): void => {
    for (const n of nodes) {
      if (n.type === "page") {
        for (const qid of n.questionIds) map.set(qid, { pageId: n.id, sectionId: section });
      } else if (n.type === "section" || n.type === "block") {
        walk(n.children, n.type === "section" ? (n.title ?? n.id) : section);
      } else if (n.type === "branch") {
        for (const b of n.branches) walk(b.children, section);
        if (n.otherwise) walk(n.otherwise, section);
      } else if (n.type === "loop" || n.type === "randomizer") {
        walk(n.children, section);
      }
    }
  };
  walk(def.flow);
  return map;
}

/* through the one stripper, so MSO residue goes whole and a logo-only label reads as its alt text */
const strip = (html: string) => stripHtmlText(html).replace(/\{\{[^}]*\}\}/g, "…").trim();

/** Rows for dictionary purposes: static rows, or the carry-forward source's
 *  full option universe when rows are dynamic. */
function dictionaryRows(q: Question, all?: Question[]): Question["rows"] {
  if (q.rows.length || !q.carryForward || q.carryForward.into !== "rows") return q.rows;
  const src = all?.find((x) => x.id === q.carryForward!.sourceQuestionId);
  if (!src) return q.rows;
  return src.options.map((o) => ({
    code: o.code,
    label: o.label,
    flags: [],
    validation: [],
    required: false,
  }));
}

export function questionVariables(
  q: Question,
  loc?: { pageId: string; sectionId?: string },
  all?: Question[],
  /**
   * The survey's design files. Needed only by anchored MaxDiff (§17), whose
   * extra variable is a property of the DESIGN rather than of the question —
   * the generator decides whether a follow-up is asked. Optional so that
   * every existing caller, including the question-type registry's hook, keeps
   * working; a caller that does not pass it simply describes a standard
   * MaxDiff question, which is what every design before this was.
   */
  designs?: { id: string; kind?: string; config?: Record<string, unknown>; file?: { columns?: string[]; rows?: Record<string, unknown>[] } }[],
  /**
   * The survey's derived-column naming scheme (§44). Optional, and omitted by
   * every existing caller — the question-type registry, the g* tests — so
   * they all keep the platform's own suffixes. `buildDerivedVariables` passes
   * `def.variableNaming` through.
   */
  naming?: SuffixPatterns,
): VariableDef[] {
  /* a carried list's columns are its source's codes (optionUniverse.ts): declared here, written by flatten.ts */
  q = withOptionUniverse(q, all);
  const rows = dictionaryRows(q, all);
  const base = {
    questionId: q.id,
    questionCode: q.code,
    questionText: strip(q.text),
    pageId: loc?.pageId,
    sectionId: loc?.sectionId,
    hidden: q.settings.hidden || q.type === "hidden",
    derived: q.type === "calculated",
    responseType: q.type,
  };
  const out: VariableDef[] = [];
  const push = (v: Partial<VariableDef> & Pick<VariableDef, "name" | "label" | "dataType">) =>
    out.push({
      valueCodes: [],
      valueLabels: {},
      ...base,
      ...v,
    } as VariableDef);

  /*
   * AN IMAGE SELECT IS SINGLE OR MULTIPLE, AND THE TWO FILES DISAGREED.
   *
   * This file grouped `image_select` with single_select; `flatten.ts` groups
   * it with multi_select and writes one 0/1 flag per option. So a
   * multiple-choice image question had its flags written at interview time
   * and declared nowhere — and since every exporter builds its columns from
   * this dictionary, they reached no delivered file. The researcher got one
   * column of `a;b` instead of the per-option columns every crosstab needs.
   *
   * Found by `namingParity.test.ts`, which compares what this file declares
   * against what the runtime actually writes.
   */
  const imageMulti = q.type === "image_select" && (q.settings?.maxSelections ?? 1) !== 1;

  switch (q.type) {
    case "single_select":
    case "dropdown":
    case "image_select": {
      if (imageMulti) {
        for (const opt of q.options ?? []) {
          push({
            name: optionColumn(q.variableName, opt.code, naming),
            label: `${q.code} — ${opt.label}`,
            dataType: "numeric",
            valueCodes: [0, 1],
            valueLabels: { "0": "Not selected", "1": "Selected" },
            optionCode: String(opt.code),
          });
        }
        break;
      }
      const { codes, labels, exportValues } = valueMap(q);
      push({ name: q.variableName, label: strip(q.text) || q.code, dataType: "numeric", valueCodes: codes, valueLabels: labels, ...(exportValues ? { exportValues } : {}) });
      break;
    }
    case "multi_select":
    case "multi_dropdown": {
      const { labels } = valueMap(q);
      for (const opt of q.options) {
        push({
          name: optionColumn(q.variableName, opt.code, naming),
          label: `${q.code} — ${opt.label}`,
          dataType: "numeric",
          valueCodes: [0, 1],
          valueLabels: { "0": "Not selected", "1": "Selected" },
          optionCode: String(opt.code),
        });
      }
      void labels;
      break;
    }
    case "numeric":
    case "slider":
    case "nps":
      push({ name: q.variableName, label: strip(q.text) || q.code, dataType: "numeric" });
      break;
    case "open_text":
    case "long_text":
      push({ name: q.variableName, label: strip(q.text) || q.code, dataType: "text" });
      break;
    case "date":
      push({ name: q.variableName, label: strip(q.text) || q.code, dataType: "date" });
      break;
    case "time":
      push({ name: q.variableName, label: strip(q.text) || q.code, dataType: "time" });
      break;
    case "numeric_list":
    case "text_list": {
      if (q.rows.length > 0) {
        // labeled form fields — one variable per row, typed by fieldType
        for (const row of q.rows) {
          push({
            name: rowColumn(q.variableName, row.code, naming),
            label: `${q.code} — ${strip(row.label)}`,
            dataType: fieldDataType(row.fieldType ?? (q.type === "numeric_list" ? "number" : "text")),
            rowCode: String(row.code),
          });
        }
      } else {
        const n = q.settings.listCount ?? 1;
        for (let i = 1; i <= n; i++) {
          push({
            name: indexColumn(q.variableName, i, naming),
            label: `${q.code} — item ${i}`,
            dataType: q.type === "numeric_list" ? "numeric" : "text",
          });
        }
      }
      break;
    }
    case "ranking":
    case "image_ranking": {
      for (const opt of q.options) {
        push({
          name: optionColumn(q.variableName, opt.code, naming),
          label: `${q.code} — rank of ${opt.label}`,
          dataType: "numeric",
          optionCode: String(opt.code),
        });
      }
      break;
    }
    case "allocation": {
      for (const opt of q.options) {
        push({
          name: optionColumn(q.variableName, opt.code, naming),
          label: `${q.code} — ${opt.label}${q.settings.sumUnit ? ` (${q.settings.sumUnit})` : ""}`,
          dataType: "numeric",
          optionCode: String(opt.code),
        });
      }
      push({ name: `${q.variableName}_total`, label: `${q.code} — total`, dataType: "numeric", derived: true });
      break;
    }
    case "matrix_single":
    case "matrix_dropdown": {
      /* the one rule (gridAxes.gridScaleOptions): `options` is the scale; a first column's list only when there are none */
      const colOpts = gridScaleOptions(q);
      const labels: Record<string, string> = {};
      for (const o of colOpts) labels[String(o.code)] = valueLabel(o.label);
      const scaleValues = exportValuesOf(colOpts);
      /*
       * An OPEN or HYBRID card sort (cardSort.ts) stores the pile each card went to, and a pile the respondent made
       * is its name ("own:Green things") — text, with no fixed list of values. Declared as such, so a statistics
       * package does not read the names as missing numbers.
       */
      const openSort = q.type === "matrix_single" && sortModeOf(q) !== "closed";
      for (const row of rows) {
        push({
          name: rowColumn(q.variableName, row.code, naming),
          label: `${q.code} — ${row.label}`,
          ...(openSort
            ? { dataType: "text" as const, notes: "The pile this card was put in: one of the listed piles by its code, or own:<the name the respondent gave their pile>." }
            : { dataType: "numeric" as const, valueCodes: colOpts.map((o) => o.code), valueLabels: labels, ...(scaleValues ? { exportValues: scaleValues } : {}) }),
          rowCode: String(row.code),
        });
      }
      /* the same pile as a CATEGORY: the researcher's pile by its label, a respondent's by its folded name — "Fruit", "fruits" and "FRUIT." are one value — so a crosstab, a filter or a test can read it */
      if (openSort) for (const row of rows) push({ name: `${rowColumn(q.variableName, row.code, naming)}_PILE`, label: `${q.code} — ${strip(row.label)}: pile (names folded)`, dataType: "text", notes: PILE_NOTE });
      break;
    }
    case "matrix_multi": {
      /* the one rule (gridAxes.gridScaleOptions): `options` is the scale; a first column's list only when there are none */
      const colOpts = gridScaleOptions(q);
      for (const row of rows) {
        for (const opt of colOpts) {
          push({
            name: cellColumn(q.variableName, row.code, opt.code, naming),
            label: `${q.code} — ${row.label} / ${opt.label}`,
            dataType: "numeric",
            valueCodes: [0, 1],
            valueLabels: { "0": "Not selected", "1": "Selected" },
            rowCode: String(row.code),
            optionCode: String(opt.code),
          });
        }
      }
      break;
    }
    case "matrix_numeric": {
      for (const row of rows) {
        push({ name: rowColumn(q.variableName, row.code, naming), label: `${q.code} — ${row.label}`, dataType: "numeric", rowCode: String(row.code) });
      }
      break;
    }
    case "matrix_text": {
      for (const row of rows) {
        push({ name: rowColumn(q.variableName, row.code, naming), label: `${q.code} — ${row.label}`, dataType: "text", rowCode: String(row.code) });
      }
      break;
    }
    case "composite":
    case "custom_table": {
      // one variable per row × column — each column with its own type/codes
      for (const col of q.columns) {
        const dt =
          col.responseType === "numeric" || col.responseType === "slider"
            ? "numeric"
            : col.responseType === "date"
              ? "date"
              : col.responseType === "time"
                ? "time"
                : col.responseType === "single" || col.responseType === "dropdown"
                  ? "numeric"
                  : "text";
        for (const row of rows) {
          if (col.responseType === "multi" || col.responseType === "multi_dropdown") {
            for (const opt of col.options) {
              push({
                name: `${col.variableStem}_${row.code}_${opt.code}`,
                label: `${q.code} — ${row.label} / ${col.label} / ${opt.label}`,
                dataType: "numeric",
                valueCodes: [0, 1],
                valueLabels: { "0": "Not selected", "1": "Selected" },
                rowCode: String(row.code),
                columnId: col.id,
                optionCode: String(opt.code),
              });
            }
          } else {
            const labels: Record<string, string> = {};
            for (const o of col.options) labels[String(o.code)] = valueLabel(o.label);
            push({
              name: `${col.variableStem}_${row.code}`,
              label: `${q.code} — ${row.label} / ${col.label}`,
              dataType: dt,
              valueCodes: col.options.map((o) => o.code),
              valueLabels: labels,
              rowCode: String(row.code),
              columnId: col.id,
              derived: !!col.expression,
            });
          }
        }
      }
      break;
    }
    case "hotspot": {
      const points = Math.max(1, Math.min(q.settings.maxSelections ?? 1, 20));
      for (let i = 1; i <= points; i++) {
        push({ name: `${q.variableName}_${i}_X`, label: `${q.code} — point ${i} X (%)`, dataType: "numeric" });
        push({ name: `${q.variableName}_${i}_Y`, label: `${q.code} — point ${i} Y (%)`, dataType: "numeric" });
      }
      {
        /* what each click carries beyond its place (clickAreas.ts): its time, its tag, the time to the first, a count per tag, the first-click hit */
        const tags = clickTagsOf(q);
        for (let i = 1; i <= points; i++) {
          push({ name: `${q.variableName}_${i}_T`, label: `${q.code} — point ${i} seconds to click`, dataType: "numeric", notes: "Seconds from the image being shown to this click (browser clock)." });
          if (tags.length) push({ name: `${q.variableName}_${i}_TAG`, label: `${q.code} — point ${i} tag`, dataType: "text", valueCodes: tags.map((t) => t.code), valueLabels: Object.fromEntries(tags.map((t) => [t.code, t.label])) });
        }
        push({ name: `${q.variableName}_FIRST_T`, label: `${q.code} — seconds to the first click`, dataType: "numeric" });
        for (const t of tags) push({ name: `${q.variableName}_TAG_${t.code}_N`, label: `${q.code} — clicks tagged “${t.label}”`, dataType: "numeric" });
        const target = clickTargetOf(q);
        if (target) push({ name: `${q.variableName}_HIT`, label: `${q.code} — first click on “${target.label}”`, dataType: "numeric", valueCodes: [0, 1], valueLabels: { 0: "Missed", 1: "Hit" }, notes: "First-click test: 1 when the first click fell inside the target area." });
      }
      {
        /* areas of interest: ordinary coded variables a crosstab can read (clickAreas.ts) */
        const areas = clickAreasOf(q);
        for (const a of areas) {
          push({ name: `${q.variableName}_A_${a.code}`, label: `${q.code} — clicked “${a.label}”`, dataType: "numeric", valueCodes: [0, 1], valueLabels: { 0: "Not clicked", 1: "Clicked" }, notes: "1 when any click fell inside the area." });
        }
        if (areas.length) {
          push({
            name: `${q.variableName}_FIRST`, label: `${q.code} — area of the first click`, dataType: "text",
            valueCodes: [...areas.map((a) => a.code), OUTSIDE_AREA],
            valueLabels: { ...Object.fromEntries(areas.map((a) => [a.code, a.label])), [OUTSIDE_AREA]: "Outside every area" },
          });
        }
      }
      break;
    }
    case "geo": {
      /*
       * One text column with the place as the respondent gave it ("lat,lng"
       * or the address), then typed components. Radius only in radius mode,
       * address parts only in address mode — the columns say what was asked.
       */
      const mode = q.settings.geoMode === "address" || q.settings.geoMode === "radius" ? q.settings.geoMode : "pin";
      push({ name: q.variableName, label: strip(q.text) || q.code, dataType: "text", notes: "The place as given: the address, or \"lat,lng\"" });
      push({ name: `${q.variableName}_LAT`, label: `${q.code} — latitude`, dataType: "numeric" });
      push({ name: `${q.variableName}_LNG`, label: `${q.code} — longitude`, dataType: "numeric" });
      push({ name: `${q.variableName}_ACCURACY_M`, label: `${q.code} — device location accuracy (m)`, dataType: "numeric", notes: "Only when the respondent used their device location" });
      if (mode === "radius") push({ name: `${q.variableName}_RADIUS_M`, label: `${q.code} — radius (m)`, dataType: "numeric" });
      if (mode === "address") {
        for (const [suffix, lab] of [["CITY", "city"], ["REGION", "region / state"], ["COUNTRY", "country"], ["POSTAL", "postal code"]] as const) {
          push({ name: `${q.variableName}_${suffix}`, label: `${q.code} — ${lab}`, dataType: "text" });
        }
      }
      push({ name: `${q.variableName}_SOURCE`, label: `${q.code} — how the place was given`, dataType: "text",
        valueCodes: ["pin", "device", "search", "typed"], valueLabels: { pin: "Pin on the map", device: "Device location", search: "Address search", typed: "Typed address" } });
      break;
    }
    case "acbc_task": {
      /*
       * ACBC exports the decisions, not the machinery: the BYO level per
       * attribute, the winning concept's level per attribute, the confirmed
       * rules, the screening counts, and the full transcript as JSON for
       * re-analysis. Attributes come from the design's configuration.
       */
      const design = designs?.find((d) => d.id === q.settings.designRef);
      const attrs = ((design?.config as { attributes?: { name: string }[] } | undefined)?.attributes ?? []).map((a) => a.name);
      for (const a of attrs) push({ name: `${q.variableName}_BYO_${a.replace(/[^A-Za-z0-9]+/g, "_")}`, label: `${q.code} — build-your-own: ${a}`, dataType: "text" });
      for (const a of attrs) push({ name: `${q.variableName}_WINNER_${a.replace(/[^A-Za-z0-9]+/g, "_")}`, label: `${q.code} — tournament winner: ${a}`, dataType: "text" });
      push({ name: `${q.variableName}_UNACCEPTABLE`, label: `${q.code} — unacceptable levels confirmed`, dataType: "text", notes: "attribute=level, | separated" });
      push({ name: `${q.variableName}_MUSTHAVE`, label: `${q.code} — must-have levels confirmed`, dataType: "text", notes: "attribute=level, | separated" });
      push({ name: `${q.variableName}_SCREENED`, label: `${q.code} — concepts screened`, dataType: "numeric" });
      push({ name: `${q.variableName}_ACCEPTED`, label: `${q.code} — concepts marked a possibility`, dataType: "numeric" });
      push({ name: `${q.variableName}_ROUNDS`, label: `${q.code} — tournament rounds`, dataType: "numeric" });
      /* F4 2026-10-22: the winner's summed price, when the design has one */
      const acfg = (design?.config ?? {}) as { priceBase?: unknown; priceIncrements?: unknown[] };
      if (acfg.priceBase != null || acfg.priceIncrements?.length) push({ name: `${q.variableName}_WINNER_PRICE`, label: `${q.code} — tournament winner: summed price`, dataType: "numeric" });
      push({ name: `${q.variableName}_JSON`, label: `${q.code} — full ACBC transcript (JSON)`, dataType: "text", notes: "BYO, every screen with concepts and verdicts, rules, every tournament round and choice" });
      break;
    }
    case "hidden":
      push({ name: q.variableName, label: strip(q.text) || q.code, dataType: "text", hidden: true });
      break;
    case "calculated":
      push({ name: q.variableName, label: strip(q.text) || q.code, dataType: "numeric", derived: true });
      break;
    case "embedded_data":
      push({ name: q.variableName, label: strip(q.text) || q.code, dataType: "text" });
      break;
    case "html":
      break; // display-only, no variables
    case "conjoint_task":
    case "maxdiff_task": {
      // one choice variable per task row of the referenced design
      push({ name: `${q.variableName}_TASKS`, label: `${q.code} — task responses`, dataType: "text", notes: "One column per task expanded at export from the design file." });
      /*
       * WHICH VERSION (block) OF THE DESIGN THIS RESPONDENT ANSWERED.
       *
       * Without it a multi-version design is unanalysable: the rows a
       * respondent saw cannot be recovered, so their choices cannot be
       * matched to the concepts that produced them. The analysis has always
       * looked for this column (`<VAR>_VERSION`); nothing declared or filled
       * it until the version was actually assigned at fielding.
       */
      push({ name: `${q.variableName}_VERSION`, label: `${q.code} — design version shown`, dataType: "text",
        notes: "The design block this respondent answered. Derived from their response seed, so it is reproducible from the stored response." });
      /*
       * ANCHORED MAXDIFF (§17): one dual-response answer per task, and it is
       * DATA, not a rendering detail. Without a declared variable the anchor
       * would be stored inside the task answer and invisible to the variable
       * dictionary, the exports and anybody reading the data outside this
       * platform — which is how a question a respondent answered comes to be
       * missing from the file the client receives.
       */
      /*
       * ONE COLUMN PER TASK, DECLARED FROM THE DESIGN. "_TASKS … expanded at
       * export" above was a note, not an implementation: no exporter ever
       * expanded it, so task answers reached no CSV. The design file knows
       * how many tasks a version has and, for a menu, which items are on it,
       * so the columns are declared here and filled by flattenVariables:
       *   CBC      VAR_T<n>            the alternative chosen (none = alternatives + 1)
       *   MaxDiff  VAR_T<n>_BEST / _WORST   item index
       *   Menu     VAR_T<n>_<item> 0/1, VAR_T<n>_NONE 0/1, VAR_T<n>_TOTAL
       */
      {
        const design = designs?.find((d) => d.id === q.settings.designRef);
        const rows = (design?.file?.rows ?? []) as Record<string, unknown>[];
        const v1 = rows.filter((r) => String(r.version ?? "1") === "1");
        const tasks = [...new Set(v1.map((r) => String(r.task)))];
        for (const t of tasks) {
          if (q.type === "maxdiff_task") {
            /*
             * MD-P1: a best-only design has no worst column; a practice task
             * (task 0, `practice` = 1) is labelled as one; and the item index
             * carries its item label, so a labelled export (SPSS, values=label)
             * says which item was picked.
             */
            const mdCfg = (design?.config ?? {}) as { responseMode?: string };
            const practice = v1.some((r) => String(r.task) === t && Number(r.practice) === 1);
            const taskName = practice ? "practice task (not analysed)" : `task ${t}`;
            const itemLabels: Record<string, string> = {};
            for (const r of rows) if (r.item_index != null) itemLabels[String(r.item_index)] = strip(String(r.item_label ?? r.item_index));
            const itemCodes = Object.keys(itemLabels).map(Number).sort((a, b) => a - b);
            push({ name: `${q.variableName}_T${t}_BEST`, label: `${q.code} — ${taskName} best (item index)`, dataType: "numeric",
              ...(itemCodes.length ? { valueCodes: itemCodes, valueLabels: itemLabels } : {}) });
            if (mdCfg.responseMode !== "best_only") {
              push({ name: `${q.variableName}_T${t}_WORST`, label: `${q.code} — ${taskName} worst (item index)`, dataType: "numeric",
                ...(itemCodes.length ? { valueCodes: itemCodes, valueLabels: itemLabels } : {}) });
            }
            // METHOD-04: one anchor column per task (all / some / none) when the design is anchored
            if ((design?.config as { anchored?: boolean } | undefined)?.anchored) {
              push({ name: `${q.variableName}_T${t}_ANCHOR`, label: `${q.code} — ${taskName} anchor (all / some / none important)`, dataType: "text",
                valueCodes: ["all", "some", "none"],
                notes: "The dual-response follow-up asked after this set. Places the utility scale's zero point." });
            }
            // 2026-11-10: the task opt-out (None of these / No preference / I cannot choose), when the design offers one
            const optOuts = maxdiffOptOutsOf(design?.config);
            if (optOuts.length) {
              push({ name: `${q.variableName}_T${t}_OPTOUT`, label: `${q.code} — ${taskName} opt-out`, dataType: "text",
                valueCodes: optOuts.map((o) => o.kind), valueLabels: Object.fromEntries(optOuts.map((o) => [o.kind, o.label])),
                notes: `Set when the respondent chose an opt-out instead of a best${mdCfg.responseMode === "best_only" ? "" : " and a worst"} for this set; BEST${mdCfg.responseMode === "best_only" ? " is" : " and WORST are"} then empty. ${optOuts.map((o) => `${o.kind} = ${MAXDIFF_OPT_OUT_MEANING[o.kind]}`).join("; ")}. Opted-out sets are not choice observations.` });
            }
            // METHOD-14: what the respondent actually saw, top to bottom (the design's own `position` is re-shuffled per respondent)
            push({ name: `${q.variableName}_T${t}_ORDER`, label: `${q.code} — ${taskName} shown order (item indices, top to bottom)`, dataType: "text",
              notes: "Item indices in the order this respondent saw them, joined by '|'. Use it to test position effects." });
          } else if (design?.kind === "cva") {
            /* F4 2026-10-22: rating-based conjoint — one rating per task (a pair's rating: low = left, high = right) */
            const cfg = (design.config ?? {}) as { mode?: string; scaleMin?: number; scaleMax?: number };
            const paired = cfg.mode === "paired";
            const holdout = v1.some((r) => String(r.task) === t && Number(r.is_holdout) === 1);
            push({ name: `${q.variableName}_T${t}`, label: `${q.code} — ${holdout ? "holdout " : ""}${paired ? "pair" : "profile"} ${t} rating`, dataType: "numeric",
              notes: paired ? `Preference between the two profiles of the pair, ${cfg.scaleMin ?? 1} = strongly prefer the left (alt 1) … ${cfg.scaleMax ?? 9} = strongly prefer the right (alt 2).` : `Rating of the profile on the ${cfg.scaleMin ?? 0}–${cfg.scaleMax ?? 10} scale.` });
          } else if (design?.kind === "menu") {
            const items = v1.filter((r) => String(r.task) === t).sort((a, b) => Number(a.item) - Number(b.item));
            for (const it of items) {
              push({ name: `${q.variableName}_T${t}_${it.item}`, label: `${q.code} — task ${t}: ${strip(String(it.item_label ?? it.item))} chosen`, dataType: "numeric",
                valueCodes: [0, 1], valueLabels: { "0": "Not chosen", "1": "Chosen" }, optionCode: String(it.item) });
            }
            push({ name: `${q.variableName}_T${t}_NONE`, label: `${q.code} — task ${t}: bought nothing`, dataType: "numeric", valueCodes: [0, 1], valueLabels: { "0": "No", "1": "Yes" } });
            push({ name: `${q.variableName}_T${t}_TOTAL`, label: `${q.code} — task ${t}: bundle total`, dataType: "numeric", derived: true });
          } else {
            push({ name: `${q.variableName}_T${t}`, label: `${q.code} — task ${t} choice (alternative)`, dataType: "numeric",
              notes: "The design alternative chosen (the design file's `alt`, not the screen position); the None option, when offered, is alternatives + 1" });
            // conjoint audit 2026-10-17: what this respondent saw, top to bottom — the position randomisation, recorded
            push({ name: `${q.variableName}_T${t}_ORDER`, label: `${q.code} — task ${t} shown order (design alternatives, top to bottom)`, dataType: "text",
              notes: "Design alternative numbers in the order this respondent saw them, joined by '|' (None last). Use it to test position effects; the stacked choice export has the same as a `position` column." });
            /* 2026-11-10: fixed alternatives — which alternative numbers they are, and the typed text of a "specify" one */
            const fixedAlts = fixedAlternativesOf(design?.config);
            if (fixedAlts.some((f) => f.specify)) {
              push({ name: `${q.variableName}_T${t}_OTHER`, label: `${q.code} — task ${t}: what the respondent typed for “${fixedAlts.find((f) => f.specify)!.label}”`, dataType: "text",
                notes: "The respondent's own words for a fixed “specify” alternative. Text only: it is not an attribute level and is not in the choice model." });
            }
            /* F4 2026-10-22: dual-response None — the follow-up, one column per task */
            if ((design?.config as { dualResponseNone?: boolean } | undefined)?.dualResponseNone === true) {
              push({ name: `${q.variableName}_T${t}_BUY`, label: `${q.code} — task ${t}: would buy the chosen option`, dataType: "numeric",
                valueCodes: [0, 1], valueLabels: { "0": "No", "1": "Yes" }, notes: "Dual-response None: 0 = would not buy the option chosen in the forced choice (the None response)." });
            }
          }
        }
      }
      break;
    }
    case "annotation": {
      push({ name: `${q.variableName}_PINS`, label: `${q.code} — number of pins`, dataType: "numeric" });
      push({ name: `${q.variableName}_STROKES`, label: `${q.code} — number of strokes`, dataType: "numeric" });
      push({ name: `${q.variableName}_JSON`, label: `${q.code} — marks (JSON)`, dataType: "text",
        notes: "Pins as {x,y,comment} percentages and strokes as point lists." });
      break;
    }
    case "journey_map": {
      /* the columns `journeyColumns` writes, in its order (journeyMap.ts) */
      const half = journeyHalf(q), stages = journeyStagesOf(q), tps = journeyTouchpointsOf(q);
      const codes = Array.from({ length: half * 2 + 1 }, (_, i) => i - half);
      const yn = { valueCodes: [0, 1], valueLabels: { 0: "No", 1: "Yes" } };
      for (const st of stages) {
        push({ name: `${q.variableName}_${st.code}`, label: `${q.code} — ${st.label}: how it felt`, dataType: "numeric", valueCodes: codes, valueLabels: Object.fromEntries(codes.map((c) => [c, journeyScoreLabel(c, half)])), rowCode: st.code });
        if (journeySkipAllowed(q)) push({ name: `${q.variableName}_${st.code}_NA`, label: `${q.code} — ${st.label}: did not go through this stage`, dataType: "numeric", ...yn });
        for (const t of tps) push({ name: `${q.variableName}_${st.code}_TP_${t.code}`, label: `${q.code} — ${st.label}: used ${t.label}`, dataType: "numeric", ...yn });
        if (journeyNotesOf(q) !== "off") push({ name: `${q.variableName}_${st.code}_NOTE`, label: `${q.code} — ${st.label}: what happened`, dataType: "text" });
      }
      push({ name: `${q.variableName}_MEAN`, label: `${q.code} — mean over the stages scored`, dataType: "numeric" });
      const stageLabels = { valueCodes: stages.map((s) => s.code), valueLabels: Object.fromEntries(stages.map((s) => [s.code, s.label])) };
      push({ name: `${q.variableName}_LOW`, label: `${q.code} — the lowest stage`, dataType: "text", ...stageLabels });
      push({ name: `${q.variableName}_HIGH`, label: `${q.code} — the highest stage`, dataType: "text", ...stageLabels });
      break;
    }
    case "prototype_test": {
      const p = prototypeOf(q);
      const hasGoals = p.goals.length > 0;
      const yn = (yes: string, no: string) => ({ valueCodes: [0, 1], valueLabels: { 0: no, 1: yes } });
      push({ name: `${q.variableName}_STALE`, label: `${q.code} — answered against an earlier prototype`, dataType: "numeric", ...yn("Earlier prototype", "Current prototype") });
      push({ name: `${q.variableName}_OUTCOME`, label: `${q.code} — outcome`, dataType: "text", valueCodes: Object.keys(PROTO_OUTCOME_LABELS), valueLabels: { ...PROTO_OUTCOME_LABELS } });
      if (hasGoals) {
        push({ name: `${q.variableName}_SUCCESS`, label: `${q.code} — reached a goal screen`, dataType: "numeric", ...yn("Success", "Stopped elsewhere or gave up") });
        push({ name: `${q.variableName}_DIRECT`, label: `${q.code} — by the shortest way, with no misclick`, dataType: "numeric", ...yn("Direct", "Not direct") });
      }
      push({ name: `${q.variableName}_LAST`, label: `${q.code} — the screen they ended on`, dataType: "text", valueCodes: p.screens.map((x) => x.name), valueLabels: {} });
      push({ name: `${q.variableName}_FIRST`, label: `${q.code} — where the first click on the start screen led`, dataType: "text", valueCodes: [...p.screens.map((x) => x.name), "(misclick)"], valueLabels: {} });
      push({ name: `${q.variableName}_SCREENS`, label: `${q.code} — screens seen, counting returns`, dataType: "numeric" });
      push({ name: `${q.variableName}_CLICKS`, label: `${q.code} — clicks`, dataType: "numeric" });
      push({ name: `${q.variableName}_MISCLICKS`, label: `${q.code} — clicks that hit no link`, dataType: "numeric" });
      push({ name: `${q.variableName}_SECONDS`, label: `${q.code} — seconds to finish`, dataType: "numeric" });
      push({ name: `${q.variableName}_PATH`, label: `${q.code} — screens in order (codes)`, dataType: "text" });
      push({ name: `${q.variableName}_MISSES`, label: `${q.code} — misclicks by screen (code:count)`, dataType: "text" });
      break;
    }
    case "site_task": {
      push({ name: `${q.variableName}_OUTCOME`, label: `${q.code} — what the respondent said`, dataType: "text", valueCodes: ["done", "gave_up"], valueLabels: { done: "Said they finished", gave_up: "Gave up" } });
      push({ name: `${q.variableName}_DONE`, label: `${q.code} — said they finished (self-reported)`, dataType: "numeric", valueCodes: [0, 1], valueLabels: { 0: "No", 1: "Yes" } });
      push({ name: `${q.variableName}_OPENED`, label: `${q.code} — times the website was opened`, dataType: "numeric" });
      push({ name: `${q.variableName}_AWAY_SECONDS`, label: `${q.code} — seconds away from the survey after opening the site`, dataType: "numeric" });
      push({ name: `${q.variableName}_SECONDS`, label: `${q.code} — seconds on the question`, dataType: "numeric" });
      if (siteAsksUrl(q)) {
        push({ name: `${q.variableName}_URL`, label: `${q.code} — the address they ended on (pasted)`, dataType: "text" });
        if (siteSuccessOf(q)) push({ name: `${q.variableName}_URL_OK`, label: `${q.code} — the pasted address shows the task was completed`, dataType: "numeric", valueCodes: [0, 1], valueLabels: { 0: "No", 1: "Yes" } });
      }
      break;
    }
    case "tree_test": {
      /* the columns `treeColumns` writes (treeTest.ts) */
      const tree = treeOf(q);
      const hasTargets = treeTargetsOf(q, tree).length > 0;
      const yn = (yes: string, no: string) => ({ valueCodes: [0, 1], valueLabels: { 0: no, 1: yes } });
      push({ name: `${q.variableName}_STALE`, label: `${q.code} — answered against an earlier tree`, dataType: "numeric", ...yn("Earlier tree", "Current tree") });
      push({ name: `${q.variableName}_OUTCOME`, label: `${q.code} — outcome`, dataType: "text", valueCodes: Object.keys(TREE_OUTCOME_LABELS), valueLabels: { ...TREE_OUTCOME_LABELS } });
      if (hasTargets) {
        push({ name: `${q.variableName}_SUCCESS`, label: `${q.code} — found a right place`, dataType: "numeric", ...yn("Success", "Failure or gave up") });
        push({ name: `${q.variableName}_FIRST_OK`, label: `${q.code} — first click on the way to a right place`, dataType: "numeric", ...yn("Right start", "Wrong start") });
      }
      push({ name: `${q.variableName}_DIRECT`, label: `${q.code} — went straight there`, dataType: "numeric", ...yn("Direct", "With a detour, or gave up") });
      push({ name: `${q.variableName}_CHOSEN`, label: `${q.code} — where they said they would look`, dataType: "text" });
      push({ name: `${q.variableName}_CHOSEN_ID`, label: `${q.code} — where they said they would look (position in the tree)`, dataType: "text" });
      push({ name: `${q.variableName}_FIRST`, label: `${q.code} — top-level item clicked first`, dataType: "text", valueCodes: tree.roots.map((id) => tree.byId.get(id)!.label), valueLabels: {} });
      push({ name: `${q.variableName}_CLICKS`, label: `${q.code} — items opened`, dataType: "numeric" });
      push({ name: `${q.variableName}_SECONDS`, label: `${q.code} — seconds to answer`, dataType: "numeric" });
      push({ name: `${q.variableName}_PATH`, label: `${q.code} — items opened, in order (ids)`, dataType: "text" });
      break;
    }
    case "text_highlight": {
      /* the columns `highlightColumns` writes (textHighlight.ts) — counts, the marked words, the comments, a flag per sentence */
      const passage = passageTokens(q);
      push({ name: `${q.variableName}_N`, label: `${q.code} — number of highlights`, dataType: "numeric" });
      push({ name: `${q.variableName}_WORDS`, label: `${q.code} — words highlighted`, dataType: "numeric" });
      push({ name: `${q.variableName}_TEXT`, label: `${q.code} — highlighted text`, dataType: "text", notes: "The marked passages in reading order, separated by “ | ”." });
      push({ name: `${q.variableName}_NOTES`, label: `${q.code} — comments on highlights`, dataType: "text", notes: "“marked words: comment”, separated by “ | ”." });
      push({ name: `${q.variableName}_JSON`, label: `${q.code} — highlights (JSON)`, dataType: "text", notes: "Each mark is {s, e, tag?, note?}: the first and last word positions in the passage." });
      push({ name: `${q.variableName}_STALE`, label: `${q.code} — answered against an earlier text`, dataType: "numeric", valueCodes: [0, 1], valueLabels: { 0: "Current text", 1: "Earlier text" }, notes: "1 when the passage was edited after this answer was given; its marks are not mapped onto the new text." });
      for (const t of highlightTagsOf(q)) push({ name: `${q.variableName}_${t.code}_N`, label: `${q.code} — highlights tagged “${t.label}”`, dataType: "numeric" });
      for (const s of passage.sentences.slice(0, MAX_HIGHLIGHT_SENTENCES)) {
        push({ name: `${q.variableName}_S${s.index + 1}`, label: `${q.code} — highlighted: “${s.text.length > 60 ? s.text.slice(0, 57) + "…" : s.text}”`, dataType: "numeric", valueCodes: [0, 1], valueLabels: { 0: "Not highlighted", 1: "Highlighted" } });
      }
      break;
    }
    case "media_timeline": {
      push({ name: `${q.variableName}_N`, label: `${q.code} — number of reactions`, dataType: "numeric" });
      push({ name: `${q.variableName}_JSON`, label: `${q.code} — reactions (JSON)`, dataType: "text",
        notes: "Each reaction is {t: seconds, code} — code is the option chosen, or 1 for a plain tap. In dial mode each entry is {t: seconds, d: dial position 0–100}." });
      if (isDialQuestion(q)) {
        push({ name: `${q.variableName}_DIAL_N`, label: `${q.code} — dial positions recorded`, dataType: "numeric" });
        push({ name: `${q.variableName}_DIAL_MEAN`, label: `${q.code} — mean dial position (0–100)`, dataType: "numeric" });
        push({ name: `${q.variableName}_DIAL_MIN`, label: `${q.code} — lowest dial position`, dataType: "numeric" });
        push({ name: `${q.variableName}_DIAL_MAX`, label: `${q.code} — highest dial position`, dataType: "numeric" });
        push({ name: `${q.variableName}_DIAL_MOVES`, label: `${q.code} — times the dial changed`, dataType: "numeric" });
      }
      for (const o of q.options ?? []) {
        push({ name: `${q.variableName}_${o.code}_N`, label: `${q.code} — ${strip(o.label)} count`, dataType: "numeric" });
      }
      break;
    }
    case "upload": {
      const n = Math.max(1, q.settings.maxFiles ?? 1);
      for (let i = 1; i <= n; i++) {
        const stem = n === 1 ? q.variableName : `${q.variableName}_${i}`;
        push({ name: `${stem}_URL`, label: `${q.code} — file ${n === 1 ? "" : i + " "}URL`.replace("  ", " "), dataType: "text" });
        push({ name: `${stem}_NAME`, label: `${q.code} — file ${n === 1 ? "" : i + " "}name`.replace("  ", " "), dataType: "text" });
        push({ name: `${stem}_SIZE`, label: `${q.code} — file ${n === 1 ? "" : i + " "}size (bytes)`.replace("  ", " "), dataType: "numeric" });
      }
      /* Q7: a recorded video answer's transcript — what an analyst reads, codes and searches */
      if (isVideoRecording(q)) {
        push({ name: `${q.variableName}_TRANSCRIPT`, label: `${q.code} — what was said (transcript of the video)`, dataType: "text" });
        push({
          name: `${q.variableName}_TRANSCRIPT_SOURCE`, label: `${q.code} — transcript source`, dataType: "text",
          valueCodes: ["provider", "manual", "none"],
          valueLabels: { provider: "Transcribed automatically", manual: "Typed or corrected", none: "Not transcribed" },
        });
      }
      break;
    }
    /*
     * VIDEO INTERVIEW. The base variable is the TRANSCRIPT, because that is
     * what an analyst reads, codes and searches — a URL in the first column
     * would make the data file useless to the person it is for. Everything
     * else hangs off it: the recording, how long they spoke, and the proof
     * the question was actually heard before it was answered.
     */
    case "video_interview": {
      push({ name: q.variableName, label: `${q.code} — transcript`, dataType: "text" });
      push({ name: `${q.variableName}_AUDIO_URL`, label: `${q.code} — recording URL`, dataType: "text" });
      push({ name: `${q.variableName}_DURATION_S`, label: `${q.code} — answer length (seconds)`, dataType: "numeric" });
      push({ name: `${q.variableName}_RETAKES`, label: `${q.code} — re-records`, dataType: "numeric" });
      push({
        name: `${q.variableName}_TRANSCRIPT_SOURCE`, label: `${q.code} — transcript source`, dataType: "text",
        valueCodes: ["provider", "browser", "manual", "none"],
        valueLabels: { provider: "Transcribed automatically", browser: "Respondent's own device", manual: "Typed or corrected", none: "Not transcribed" },
      });
      if (q.settings.interviewVideo?.url) {
        push({ name: `${q.variableName}_VIDEO_COMPLETED`, label: `${q.code} — watched the question through`, dataType: "numeric", valueCodes: [0, 1], valueLabels: { 0: "No", 1: "Yes" } });
        push({ name: `${q.variableName}_WATCHED_S`, label: `${q.code} — seconds of the question actually played`, dataType: "numeric" });
        push({ name: `${q.variableName}_WATCHED_PCT`, label: `${q.code} — percent of the question watched`, dataType: "numeric" });
        push({ name: `${q.variableName}_REPLAYS`, label: `${q.code} — times the question was replayed`, dataType: "numeric" });
      }
      break;
    }
    case "repeating_group": {
      // array of records → VAR_<i>_<row> up to the cap
      const n = Math.max(1, q.settings.maxRepeats ?? 10);
      push({ name: `${q.variableName}_N`, label: `${q.code} — number of entries`, dataType: "numeric" });
      for (let i = 1; i <= n; i++) {
        for (const r of q.rows ?? []) {
          push({
            name: `${q.variableName}_${i}_${r.code}`,
            label: `${q.code} — entry ${i}: ${strip(r.label)}`,
            dataType: r.fieldType && ["number", "decimal", "integer", "currency"].includes(r.fieldType) ? "numeric" : "text",
          });
        }
      }
      break;
    }
    case "experiment": {
      push({
        name: q.variableName, label: strip(q.text) || `${q.code} — assigned arm`, dataType: "text",
        valueLabels: Object.fromEntries((q.settings.arms ?? []).map((a) => [String(a.code), a.label])),
      });
      break;
    }
    case "custom_component": {
      /* P9: a component from a kit declares what it stores, so it gets real columns; without a kit, one text column as before */
      if (!q.kit?.answer) { push({ name: q.variableName, label: strip(q.text) || q.code, dataType: "text" }); break; }
      for (const c of kitColumns(q.kit.answer)) {
        const label = c.suffix ? `${q.code} — ${c.label}` : strip(q.text) || q.code;
        if (c.flagFor !== undefined) push({ name: `${q.variableName}${c.suffix}`, label, dataType: "numeric", valueCodes: [0, 1], valueLabels: { "0": "Not selected", "1": "Selected" }, optionCode: c.flagFor });
        else if (c.codes) push({ name: `${q.variableName}${c.suffix}`, label, dataType: c.dataType, valueCodes: c.codes.map((x) => (c.dataType === "numeric" ? Number(x.code) : String(x.code))), valueLabels: Object.fromEntries(c.codes.map((x) => [String(x.code), x.label])) });
        else push({ name: `${q.variableName}${c.suffix}`, label, dataType: c.dataType });
      }
      break;
    }
    default:
      push({ name: q.variableName, label: strip(q.text) || q.code, dataType: "text" });
  }

  /*
   * "OTHER, SPECIFY" — DECLARED ONCE, FOR EVERY QUESTION TYPE.
   *
   * This used to live inside the single-select and multi-select arms of the
   * switch, in two identical copies. `flatten.ts:110` writes the column for
   * EVERY question that has a flagged option — it is outside the type switch
   * there — so on a ranking, an allocation or any of the four matrix
   * families the respondent typed a verbatim, it was validated, stored and
   * written at interview time, and declared nowhere.
   *
   * Every exporter builds its columns from this dictionary. So those answers
   * reached no delivered file, silently, in both directions: nothing warned
   * the programmer and nothing warned the client. Open ends are the most
   * expensive data a survey collects.
   *
   * Declaring it here mirrors the runtime's own structure, which is the
   * point — the two files can no longer disagree about WHICH questions have
   * the column, only about a name, and `namingParity.test.ts` watches that.
   *
   * ONE COLUMN PER BOX. `.some(...)` once declared a single `VAR_other` no
   * matter how many flagged options a question carried, so three respondent
   * answers arrived in the export as one. The first flagged option keeps
   * `VAR_other` so existing exports and syntax files still line up.
   */
  for (const o of otherOptions(q)) {
    push({
      name: otherColumnFor(q, o.code),
      label: `${q.code} — ${strip(String(o.label ?? "Other"))} (specify)`,
      dataType: "text",
      optionCode: String(o.code),
    });
  }
  /* and a grid row's box (07-10 review, see `otherRows`) */
  for (const r of otherRows(q)) {
    push({
      name: otherColumnFor(q, rowOtherCode(r.code)),
      label: `${q.code} — ${strip(String(r.label ?? "Other"))} (specify)`,
      dataType: "text",
      rowCode: String(r.code),
    });
  }

  // ---- gamified / experimental families (variant batch) ----
  // Side data stored beside the answer under `<id>__<suffix>` (see
  // variants/shared.tsx setSide) needs a column of its own, or a quiz score
  // and a reaction time would be captured and then never exported.
  if (q.options.some((o) => o.meta?.correct) || (q.variant === "gamified.quiz" && ((q.assessment?.correct?.length ?? 0) > 0 || !!q.assessment?.withheld))) {
    push({
      name: `${q.variableName}_CORRECT`, label: `${q.code} — answered correctly`,
      dataType: "numeric", valueCodes: [0, 1], valueLabels: { "0": "Incorrect", "1": "Correct" },
      derived: true,
    });
  }
  // keyed to the variant, not to `timeLimitSeconds`: other families use a time
  // limit for other things (a media stimulus, a page clock) and must not
  // silently gain two reaction-time columns
  if (q.variant === "gamified.timed") {
    push({ name: `${q.variableName}_RT`, label: `${q.code} — response time (ms)`, dataType: "numeric", derived: true });
    push({
      name: `${q.variableName}_TIMEOUT`, label: `${q.code} — ran out of time`,
      dataType: "numeric", valueCodes: [0, 1], valueLabels: { "0": "Answered in time", "1": "Timed out" },
      derived: true,
    });
  }
  if (q.settings.expectedCodes?.length) {
    push({
      name: `${q.variableName}_PASSED`, label: `${q.code} — attention check passed`,
      dataType: "numeric", valueCodes: [0, 1], valueLabels: { "0": "Failed", "1": "Passed" },
      derived: true,
    });
  }
  if (q.variant === "experimental.reaction_time") {
    for (const row of rows) {
      push({
        name: `${q.variableName}_${row.code}_RT`,
        label: `${q.code} — ${strip(row.label)} response time (ms)`,
        dataType: "numeric", rowCode: String(row.code), derived: true,
      });
    }
  }
  if (q.variant === "gamified.matching" && rows.some((r) => r.meta?.answer != null)
    && !q.options.some((o) => o.meta?.correct)) {
    push({ name: `${q.variableName}_CORRECT`, label: `${q.code} — pairs matched correctly`, dataType: "numeric", derived: true });
  }
  /*
   * FOLLOW-UP PROBES are declared up front from `maxProbes`, like loop
   * iterations: `Q5_PROBE_n` holds the n-th follow-up answer and
   * `Q5_PROBE_n_Q` the wording that was asked — which the analyst must see
   * when the wording was generated per respondent (probe.ts).
   */
  /* AQ-08 cascading dropdown: the parent of the answered child, derived from the definition (cascade.ts) */
  if (q.variant === "single_select.cascading_dropdown") {
    const parents = ((q.settings as { cascadeParents?: { code: string | number; label: string }[] }).cascadeParents ?? []);
    push({ name: `${q.variableName}_PARENT`, label: `${q.code} — ${(q.settings as { cascadeParentLabel?: string }).cascadeParentLabel ?? "parent"}`, dataType: typeof parents[0]?.code === "number" ? "numeric" : "text", derived: true,
      notes: `The first list's choice the answer belongs to: ${parents.slice(0, 8).map((p) => `${p.code} = ${p.label}`).join(", ")}${parents.length > 8 ? ", …" : ""}` });
  }
  /* "I don't know" beside an open-text or numeric answer (dontKnow.ts): its own 0/1 column, the answer column untouched */
  if (dontKnowEnabled(q)) {
    push({ name: `${q.variableName}_DK`, label: `${q.code} — don't know`, dataType: "numeric", valueCodes: [0, 1],
      valueLabels: { "0": "Answered", "1": "Don't know" }, derived: true,
      notes: `1 = the respondent chose “${q.settings.dontKnowLabel ?? "I don't know"}” (${q.variableName} is then empty); 0 = they answered; blank = not asked or left unanswered` });
  }
  /* a rating's optional comment ("Allow Additional Comment" — Video Rating, October 2026 review) */
  if (q.settings?.allowComment) {
    push({ name: `${q.variableName}_COMMENT`, label: `${q.code} — comment`, dataType: "text",
      notes: q.settings.commentPrompt ? `Answer to “${q.settings.commentPrompt}”` : "The respondent's optional comment" });
  }
  if (q.probe) {
    for (let n = 1; n <= q.probe.maxProbes; n++) {
      push({ name: `${q.variableName}_PROBE_${n}`, label: `${q.code} — follow-up ${n}`, dataType: "text",
        notes: `Answer to follow-up probe ${n} on ${q.code}` });
      push({ name: `${q.variableName}_PROBE_${n}_Q`, label: `${q.code} — follow-up ${n} wording`, dataType: "text",
        notes: `The exact follow-up question asked${q.probe.prompt ? "" : " (written per respondent)"}` });
    }
  }
  return out;
}

/** Build the full dictionary for a survey definition. */
/**
 * WHAT THE PROGRAMMER SAID ABOUT A VARIABLE, OVER WHAT THE SURVEY IMPLIES.
 *
 * The dictionary is derived: a name, a label and a set of value labels fall
 * out of the question that produces them, which is right almost always and
 * occasionally wrong. A grid row labelled "I would recommend it to a friend"
 * is a fine question and a terrible column header; a 1–5 scale exported as
 * "1".."5" needs its words back before anyone can read a crosstab.
 *
 * `def.variables` is where a programmer says so. It has been in the schema
 * since the first release and NOTHING read it — the dictionary was rebuilt
 * from the questions every time and the overrides were silently discarded,
 * which is why "variable management" was read-only. Overrides are matched by
 * name, apply to exports and analysis because both read this dictionary, and
 * never invent a variable: an override for a name the survey does not produce
 * is reported by `lintVariables` rather than conjuring a column.
 */
function applyOverrides(def: SurveyDefinition, derived: VariableDef[]): VariableDef[] {
  const overrides = new Map((def.variables ?? []).map((v) => [v.name, v]));
  if (overrides.size === 0) return derived;
  return derived.map((v) => {
    const o = overrides.get(v.name);
    if (!o) return v;
    /*
     * Only the fields a programmer is allowed to restate, and only the ones
     * they actually filled in. Everything structural stays derived, so an
     * override can never lie about where a variable comes from or what shape
     * its answers are — and an override that says nothing leaves the entry
     * byte-identical, which is what makes "is this row edited?" answerable.
     */
    const out = { ...v };
    if (o.label?.trim()) out.label = o.label;
    if (Object.keys(o.valueLabels ?? {}).length) out.valueLabels = { ...v.valueLabels, ...o.valueLabels };
    if (o.hidden === true) out.hidden = true;
    if (o.notes?.trim()) out.notes = o.notes;

    /*
     * DELIVERY PROPERTIES (§44, phase 2) — the first structural fields an
     * override may set, because unlike the rest they describe the delivered
     * file rather than the questionnaire, and there is nothing in the
     * questionnaire to derive them from.
     *
     * `name` remains NOT overridable and is still only the match key. An
     * override cannot rename a column: renaming has to rewrite every
     * reference to the old name, which is `renameVariable`'s job, not a
     * silent substitution at dictionary-build time. `exportName` is how you
     * change the delivered column without touching the logic.
     */
    if ((o.missingValues ?? []).length) out.missingValues = [...(o.missingValues ?? [])];
    if (o.exportName?.trim()) out.exportName = o.exportName.trim();
    if (o.measure) out.measure = o.measure;
    return out;
  });
}

/** Variable names an override mentions that the survey does not produce. */
export function unknownVariableOverrides(def: SurveyDefinition): string[] {
  const produced = new Set(buildDerivedVariables(def).map((v) => v.name));
  return (def.variables ?? []).map((v) => v.name).filter((n) => n && !produced.has(n));
}

function voiceBase(q: Question, loc?: { pageId: string; sectionId?: string }): VariableDef {
  return {
    name: "", label: "", dataType: "text", valueCodes: [], valueLabels: {},
    questionId: q.id, questionCode: q.code, questionText: strip(q.text), pageId: loc?.pageId, sectionId: loc?.sectionId,
    hidden: false, derived: true, responseType: q.type,
  } as VariableDef;
}

export function buildVariableDictionary(def: SurveyDefinition): VariableDef[] {
  return applyOverrides(def, buildDerivedVariables(def));
}

/*
 * ONE DERIVATION PER CHECK (P1, 2026-11-27). The quality check reaches the derived dictionary from four places (the
 * logic lint, the variable lint, the override check, the dependency index), each deriving it again from the same
 * survey — about 3 ms each on 500 questions. Inside `withDerivedVariablesCached` the first derivation is kept for the
 * survey object and the others get a copy of the list. Only for read-only passes over a survey nobody edits meanwhile;
 * outside one, every call derives afresh as before.
 */
let derivedScope: WeakMap<object, VariableDef[]> | null = null;
export function withDerivedVariablesCached<T>(f: () => T): T {
  if (derivedScope) return f();
  derivedScope = new WeakMap();
  try { return f(); } finally { derivedScope = null; }
}

/** The dictionary the survey implies, before any programmer override. */
export function buildDerivedVariables(def: SurveyDefinition): VariableDef[] {
  if (!derivedScope) return deriveVariables(def);
  let hit = derivedScope.get(def);
  if (!hit) { hit = deriveVariables(def); derivedScope.set(def, hit); }
  return hit.slice();
}

function deriveVariables(def: SurveyDefinition): VariableDef[] {
  const loc = pageLocator(def);
  const out: VariableDef[] = [];

  /*
   * QUESTIONS INSIDE A LOOP ARE DECLARED ONCE PER ITERATION (§29, §37) —
   * `Q7_1 … Q7_N`, N being the most iterations the definition allows — so the
   * export has the same columns before the first respondent and after the
   * last. A question inside a loop used to get one plain `Q7` row, which no
   * answer ever filled, while its real values sat under names the dictionary
   * had never heard of and were dropped from every CSV.
   *
   * A loop whose size the definition cannot know (a count from a variable, a
   * list from a variable) keeps the plain row, annotated, so the question at
   * least appears; its answers remain reachable by code and the lint says why
   * there are no positional columns.
   */
  const loopOf = new Map<string, { chain: LoopFlowNode[]; positions: number[][] }>();
  const declareLoop = (node: LoopFlowNode, chain: LoopFlowNode[], positionsSoFar: number[][]) => {
    const max = maxLoopIterations(def, node);
    const positions: number[][] = [];
    if (max != null) {
      for (const prefix of positionsSoFar.length ? positionsSoFar : [[]]) {
        for (let n = 1; n <= max; n++) positions.push([...prefix, n]);
      }
    }
    for (const qid of directQuestionIdsInLoop(node)) loopOf.set(qid, { chain: [...chain, node], positions });
    for (const child of directChildLoops(node)) declareLoop(child, [...chain, node], positions);
  };
  for (const { node, ancestors } of loopNodes(def)) {
    if (ancestors.length === 0) declareLoop(node, [], []);
  }

  for (const q of def.questions) {
    const inLoop = loopOf.get(q.id);
    if (!inLoop || inLoop.positions.length === 0) {
      const base = questionVariables(q, loc.get(q.id), def.questions, def.designs, def.variableNaming);
      if (inLoop) {
        const innermost = inLoop.chain[inLoop.chain.length - 1];
        for (const v of base) {
          v.loopId = innermost.id; v.loopVar = innermost.loopVar;
          v.notes = `${v.notes ? `${v.notes} — ` : ""}inside loop "${innermost.loopVar}", whose size is not fixed by the definition: stored per iteration, no positional columns declared`;
        }
      }
      out.push(...base);
      /*
       * VOICE TRANSCRIPTS beside the normalised answer (AI conversational
       * survey, interaction voice / text+voice, transcript stored): what was
       * heard, how sure the recogniser was, how often the respondent asked for
       * a repeat or a clarification. Research auditability: the export shows
       * "I'd say Apple and maybe Samsung" next to APPLE=1, SAMSUNG=1.
       */
      const ai = questionAi(def, q);
      if (voiceOn(ai) && ai.voice.interaction.transcript === "store" && !["html", "hidden", "calculated", "embedded_data"].includes(q.type)) {
        out.push({ ...voiceBase(q, loc.get(q.id)), name: `${q.variableName}_VOICE_TRANSCRIPT`, label: `${q.code} — what was said (raw transcript)`, dataType: "text", notes: "Original voice transcript; the normalised answer is in the question's own columns" });
        out.push({ ...voiceBase(q, loc.get(q.id)), name: `${q.variableName}_VOICE_CONFIDENCE`, label: `${q.code} — speech recognition confidence (0–1)`, dataType: "numeric" });
        out.push({ ...voiceBase(q, loc.get(q.id)), name: `${q.variableName}_VOICE_REPEATS`, label: `${q.code} — times the question was repeated`, dataType: "numeric" });
        out.push({ ...voiceBase(q, loc.get(q.id)), name: `${q.variableName}_VOICE_CLARIFICATIONS`, label: `${q.code} — clarification prompts`, dataType: "numeric" });
      }
      continue;
    }
    const innermost = inLoop.chain[inLoop.chain.length - 1];
    for (const pos of inLoop.positions) {
      const suffix = pos.map((n) => `_${n}`).join("");
      // the SAME variable shapes as outside a loop, renamed per position, so a
      // multi-select still exports its 0/1 columns and a matrix its rows
      const renamed = { ...q, variableName: `${q.variableName}${suffix}` } as typeof q;
      for (const v of questionVariables(renamed, loc.get(q.id), def.questions, def.designs, def.variableNaming)) {
        out.push({
          ...v,
          loopId: innermost.id,
          loopVar: innermost.loopVar,
          iteration: pos[pos.length - 1],
          label: `${v.label} (${inLoop.chain.map((l, i) => `${l.loopVar} ${pos[i]}`).join(", ")})`,
          notes: `${v.notes ? `${v.notes} — ` : ""}iteration ${pos.join(".")} of loop "${inLoop.chain.map((l) => l.loopVar).join(" › ")}"`,
        });
      }
    }
  }
  for (const calc of def.calculations) {
    out.push({
      name: calc.targetVariable,
      label: calc.label ?? calc.targetVariable,
      dataType: calc.dataType === "text" ? "text" : calc.dataType === "boolean" ? "boolean" : "numeric",
      responseType: "calculation",
      derived: true,
      hidden: true,
      valueCodes: [],
      valueLabels: {},
      notes: `= ${calc.expression}`,
    });
  }
  /* S4c (RK-04 / RA-06 / RA-08): the stored display orders, design rows and experiment arms — columns in every export */
  out.push(...displayOrderVariables(def));
  /* S5a: gamification (POINTS, LEVEL, BADGES …) and the media paradata (ZOOMED_<CODE>, BA_<CODE>_*) — export columns */
  out.push(...s5aVariables(def));
  /*
   * SURVEY_LANGUAGE — which language version the respondent answered in.
   * Declared whenever the survey has more than its source language, stored in
   * the response's embedded data by the runtime, categorical in analytics so
   * completes and results can be compared across languages. Codes and option
   * codes are identical in every language; this is the only column a language
   * adds.
   */
  if (def.localization?.languages?.length) {
    const langs = [def.localization.sourceLanguage, ...def.localization.languages.map((l) => l.code).filter((c) => c !== def.localization!.sourceLanguage)];
    out.push({
      name: "SURVEY_LANGUAGE",
      label: "Survey language",
      dataType: "text",
      responseType: "embedded_data",
      derived: false,
      hidden: false,
      valueCodes: langs,
      valueLabels: Object.fromEntries(langs.map((c) => [c, def.localization!.languages.find((l) => l.code === c)?.name ?? c])),
      notes: "the language version the respondent answered in",
    });
  }
  /*
   * Embedded variables, from the CATALOG — the union of the survey-level
   * registry and every Embedded Data node in the flow. It used to be the
   * registry alone, which the Studio never writes, so a survey capturing
   * `?source=` produced a dictionary, an SPSS file and an analysis dataset
   * with no column for it: the value was collected and then invisible.
   */
  for (const ed of embeddedCatalog(def)) {
    out.push({
      name: ed.name,
      label: ed.label ?? ed.name,
      dataType: "text",
      responseType: "embedded_data",
      derived: false,
      hidden: true,
      valueCodes: [],
      valueLabels: {},
      /*
       * Auto and List fields (document 15/10/2026) are TEXT in the dictionary
       * on purpose: one column can hold 25 for one respondent and "02108" for
       * the next, and only text keeps both exactly. The note says so. Every
       * other field's entry is unchanged.
       */
      notes: ed.dataType === "auto"
        ? [ed.source, "Auto type — each value read for what it is (number, decimal, true/false, list or text); exported as text so identifiers such as 02108 keep their leading zero"].filter(Boolean).join(" · ")
        : ed.dataType === "list"
          ? [ed.source, "List — comma-separated items, exported as written"].filter(Boolean).join(" · ")
          : ed.source,
    });
  }
  /*
   * List Fill variables (§23, §34).
   *
   * They are declared here, from the configuration, rather than discovered
   * from data — so the dictionary, the CSV and XLSX exports and the SPSS
   * labels all carry a column for every allocated position from the moment
   * the list is configured, before a single respondent has run. A column that
   * only appears once someone happens to be allocated to it is how an export
   * silently changes shape between waves.
   */
  for (const lf of def.listFills) {
    const source = lf.source.kind === "question"
      ? def.questions.find((q) => q.id === (lf.source as { questionId: string }).questionId)
      : undefined;
    const codes = lf.options.length
      ? lf.options.map((o) => String(o.code))
      : (source ? (listFillItemsAreRows(source) ? source.rows : source.options) : []).map((o) => String(o.code));
    const labels: Record<string, string> = {};
    for (const code of codes) {
      const opt = lf.options.find((o) => String(o.code) === code);
      // a grid source's items are its rows: a row coded "1" must not borrow the scale point's label
      const items = source ? (listFillItemsAreRows(source) ? source.rows : source.options) : [];
      labels[code] = opt?.label ?? items.find((o) => String(o.code) === code)?.label ?? code;
    }
    for (const v of listFillVariableNames(lf, def)) {
      const positional = v.position != null ? ` — item ${v.position}` : "";
      out.push({
        name: v.name,
        label: `${lf.label ?? lf.name ?? lf.id} (List Fill)${positional}${
          v.kind === "code" ? " code" : v.kind === "count" ? " — number allocated" : v.kind === "position" ? " position" : ""
        }`,
        dataType: v.kind === "count" || v.kind === "position" ? "numeric" : "text",
        responseType: "list_fill",
        derived: true,
        hidden: true,
        // an item column's possible values are the option codes, so a
        // frequency table of "what did respondents get" is available directly
        valueCodes: v.kind === "code" ? codes : [],
        valueLabels: v.kind === "code" ? labels : {},
        sourceQuestion: source?.code,
        notes: `List Fill "${lf.name ?? lf.id}" — ${lf.selection.method}, ${lf.tracking.sampleLevel ? "sample-level allocation" : "per respondent"}`,
      });
    }
  }
  /*
   * THE LOOPS' OWN VARIABLES (§24, §36). LOOP_<VAR>_COUNT, _ITEM_n, _ITEM_n_CODE
   * and one per reference column — declared from the definition like the List
   * Fill columns above, and carrying `loopId` / `referenceColumn` so the
   * dictionary can show a reference as belonging to its loop rather than as a
   * survey-wide field (§36).
   */
  for (const { node, ancestors } of loopNodes(def)) {
    if (ancestors.length) continue; // nested loops' variables are per outer item, not positional
    const items = possibleLoopItems(def, node) ?? [];
    const codes = items.map((i) => i.code);
    const labels = Object.fromEntries(items.map((i) => [i.code, i.label]));
    const srcQ = node.source.kind === "question" ? def.questions.find((q) => q.id === (node.source as { questionId: string }).questionId) : undefined;
    for (const v of loopVariableNames(def, node)) {
      const col = v.referenceColumn ? node.references?.columns.find((c) => c.name === v.referenceColumn) : undefined;
      out.push({
        name: v.name,
        label: `Loop "${node.loopVar}"${v.iteration != null ? ` — item ${v.iteration}` : ""}${
          v.referenceColumn ? ` ${v.referenceColumn}` : /_CODE$/.test(v.name) ? " code" : v.iteration == null ? " — number of iterations" : ""
        }`,
        dataType: v.dataType === "number" ? "numeric" : v.dataType === "boolean" ? "boolean" : "text",
        responseType: "loop",
        derived: true,
        hidden: true,
        valueCodes: /_CODE$/.test(v.name) ? codes : [],
        valueLabels: /_CODE$/.test(v.name) ? labels : {},
        sourceQuestion: srcQ?.code,
        loopId: node.id,
        loopVar: node.loopVar,
        iteration: v.iteration,
        referenceColumn: v.referenceColumn,
        notes: v.referenceColumn
          ? `Reference column "${v.referenceColumn}"${col?.dataType ? ` (${col.dataType})` : ""} of loop "${node.loopVar}" — belongs to this loop only${col?.description ? `: ${col.description}` : ""}`
          : `Loop "${node.loopVar}" over ${describeLoopSource(def, node)}`,
      });
    }
  }
  // system variables
  for (const [name, label] of [
    ["RESP_ID", "Respondent ID"],
    ["SESSION_ID", "Session ID"],
    ["SURVEY_VERSION", "Survey version"],
    ["START_TIME", "Start time"],
    ["END_TIME", "End time"],
    ["STATUS", "Completion status"],
  ] as const) {
    out.push({
      name,
      label,
      dataType: "text",
      responseType: "system",
      derived: false,
      hidden: true,
      valueCodes: [],
      valueLabels: {},
    });
  }
  return out;
}

/** Detect duplicate variable names — Studio surfaces these as errors. */
export function lintVariables(def: SurveyDefinition): string[] {
  const seen = new Map<string, { owner: string; label: string }>();
  const problems: string[] = [];
  for (const name of unknownVariableOverrides(def)) {
    problems.push(
      `Variable override "${name}" does not match anything this survey produces — it may have been renamed. The override is ignored.`,
    );
  }
  /*
   * Ownership is the question ID, not its code.
   *
   * This compared codes, so it could see "Q3 and Q3" and conclude there was
   * nothing to report — which is precisely the case that hurts. A new
   * question is minted `Q${questions.length + 1}`, so deleting one of three
   * and adding another gives two DIFFERENT questions both coded and
   * variabled Q3. Ids stay unique, so the Studio and the runtime are fine;
   * the dataset is not. Both write `Q3`, and `Q3_other` — one respondent's
   * "Other, specify" text appears under both questions, which reads exactly
   * like the text leaking from one question into another.
   */
  for (const v of buildVariableDictionary(def)) {
    const owner = v.questionId ?? v.questionCode ?? v.responseType;
    const label = v.questionCode ?? v.responseType ?? owner;
    const prev = seen.get(v.name);
    if (prev && prev.owner !== owner) {
      problems.push(
        prev.label === label
          ? `Duplicate variable "${v.name}" — two different questions are both coded ${label}. They write the same columns, so one overwrites the other in every export. Rename one.`
          : `Duplicate variable "${v.name}" (${prev.label} and ${label})`,
      );
    }
    seen.set(v.name, { owner, label });
  }
  return problems;
}

/** "Q2 (selected)", "a static list of 5", "List Fill lf1" — for a dictionary note. */
export function describeLoopSource(def: SurveyDefinition, node: LoopFlowNode): string {
  const s = node.source;
  switch (s.kind) {
    case "question": {
      const q = def.questions.find((x) => x.id === s.questionId);
      return `${q?.code ?? s.questionId} (${s.filter ?? "selected"})`;
    }
    case "static": return `a static list of ${s.items.length}`;
    case "design": return `design file ${s.designId}`;
    case "listFill": return `List Fill ${def.listFills.find((l) => l.id === s.listFillId)?.name ?? s.listFillId}`;
    case "count": return typeof s.count === "number" ? `${s.count} iterations` : `a count from ${s.count.ref}`;
    case "variable": return `the list in ${s.ref}`;
    case "setExpression":
      return "a set expression";
  }
}


/**
 * The next free `Q<n>` for a new question — free as both a CODE and a
 * VARIABLE NAME, and checked against what the survey already holds rather
 * than against how many questions it has.
 *
 * Counting was the bug: `Q${questions.length + 1}` on a survey whose Q3 was
 * deleted mints a second Q3, and from then on two questions write the same
 * export columns.
 */
export function nextQuestionNaming(def: SurveyDefinition, prefix = "Q"): { code: string; variableName: string } {
  const taken = new Set<string>();
  for (const q of def.questions ?? []) {
    taken.add(String(q.code).toUpperCase());
    taken.add(String(q.variableName).toUpperCase());
  }
  let n = (def.questions?.length ?? 0) + 1;
  while (taken.has(`${prefix}${n}`.toUpperCase())) n++;
  return { code: `${prefix}${n}`, variableName: `${prefix}${n}` };
}


/**
 * S4c — the variables a randomizer or a question writes about what was SHOWN (displayOrder.ts): `ORDER_<ID>` for every
 * randomizer that records (default), `RANDOMIZER_<ID>_ROW` for an exact Latin square / Williams randomizer,
 * `<VAR>_ORDER` / `_ROW_ORDER` / `_COL_ORDER` for a question with `settings.recordOrder`, `<VAR>_ARM` for an experiment
 * with exact arm balance. Declared for elements outside loops (inside a loop the names carry the iteration's codes and
 * are exported from the response like any other calculated value, unlabelled).
 */
function s5aVariables(def: SurveyDefinition): VariableDef[] {
  const out: VariableDef[] = [];
  const mk = (name: string, label: string, dataType: "numeric" | "text", responseType: "calculation" | "embedded_data", notes: string, valueLabels: Record<string, string> = {}): VariableDef =>
    ({ name, label, dataType, responseType, derived: true, hidden: true, valueCodes: Object.keys(valueLabels), valueLabels, notes } as VariableDef);
  /*
   * ONE LIST, NOT TWO (platform audit 2026-11-05). The names come from GAMIFICATION_VARIABLES and IAT_VARIABLES —
   * the constants the scoring modules write — and each column's description is looked up by that name in a
   * Record typed over the constant, so adding a variable to the scorer without a description here is a type
   * error rather than a column missing from every export.
   */
  const g = def.gamification;
  if (g && g.enabled !== false) {
    const levels = [...g.levels].sort((a, b) => a.minPoints - b.minPoints);
    const columns: Record<(typeof GAMIFICATION_VARIABLES)[number], [label: string, dataType: "numeric" | "text", notes: string, valueLabels?: Record<string, string>]> = {
      POINTS: ["Gamification — points", "numeric", `${g.points.perAnswer} per answer + ${g.points.perCorrect} per correct answer${g.points.customVariable ? ` + ${g.points.customVariable}` : ""}`],
      POINTS_ANSWERED: ["Gamification — questions answered", "numeric", "answered respondent-facing questions"],
      POINTS_CORRECT: ["Gamification — correct answers", "numeric", "correct by the answer key"],
      LEVEL: ["Gamification — level", "numeric", "1-based index of the level reached (0 = none)", Object.fromEntries([["0", "none"], ...levels.map((l, i) => [String(i + 1), l.name])])],
      LEVEL_NAME: ["Gamification — level name", "text", "the level reached"],
      BADGES: ["Gamification — badges earned", "text", `badge ids, comma-separated (${g.badges.map((b) => b.id).join(", ") || "none defined"})`],
    };
    for (const name of GAMIFICATION_VARIABLES) { const [label, dataType, notes, labels] = columns[name]; out.push(mk(name, label, dataType, "calculation", notes, labels)); }
  }
  /* S5c (SM-18): the IAT D-score of the tagged reaction-time blocks */
  if (def.questions.some((q) => (q.settings as { iatBlock?: { role?: string } }).iatBlock?.role)) {
    const columns: Record<(typeof IAT_VARIABLES)[number], [label: string, dataType: "numeric" | "text", notes: string, valueLabels?: Record<string, string>]> = {
      IAT_D: ["IAT D-score (Greenwald et al. 2003, D600)", "numeric", "(incompatible − compatible) / inclusive SD, averaged over the practice and test pairs; positive = faster on the compatible pairing; empty when excluded"],
      IAT_TRIALS: ["IAT — trials scored", "numeric", "trials ≤ 10,000 ms in the four blocks"],
      IAT_FAST_SHARE: ["IAT — share of trials under 300 ms", "numeric", "above 0.10 the respondent is excluded"],
      IAT_EXCLUDED: ["IAT — excluded (too many fast trials)", "numeric", "1 = excluded, 0 = scored", { "0": "scored", "1": "excluded" }],
    };
    for (const name of IAT_VARIABLES) { const [label, dataType, notes, labels] = columns[name]; out.push(mk(name, label, dataType, "calculation", notes, labels)); }
  }
  for (const q of def.questions) {
    if (questionZooms(q)) out.push(mk(zoomParadataKey(q.code || q.id), `${q.code} — image zoom opens`, "numeric", "embedded_data", "times the respondent opened the lightbox"));
    if (q.variant === "hotspot.shelf") {
      const k = shelfParadataKeys(q.code || q.id);
      out.push(mk(k.time, `${q.code} — shelf: seconds to find`, "numeric", "embedded_data", "from the shelf first shown to the pick (browser clock)"));
      out.push(mk(k.examined, `${q.code} — shelf: products examined`, "text", "embedded_data", "product codes in the order first looked at (hover / focus), comma-separated"));
      if ((q.settings as { shelf?: { secondPick?: boolean } }).shelf?.secondPick) out.push(mk(k.pick2, `${q.code} — shelf: second choice`, "text", "embedded_data", "the product chosen if the first were not there"));
    }
    if (q.variant === "numeric.price_ladder") {
      const k = ladderParadataKeys(q.code || q.id);
      out.push(mk(k.start, `${q.code} — price ladder: first price shown`, "numeric", "embedded_data", "the start price (middle, lowest, highest or random)"));
      out.push(mk(k.path, `${q.code} — price ladder: path`, "text", "embedded_data", "price:accepted (1/0) in the order asked, e.g. 15:1,20:0"));
    }
    if (q.variant === "comparison.before_after" && q.settings.recordPosition) {
      const k = beforeAfterKeys(q.code || q.id);
      out.push(mk(k.position, `${q.code} — before/after divider (last, %)`, "numeric", "embedded_data", "0 = all after, 100 = all before"));
      out.push(mk(k.dwellBefore, `${q.code} — seconds with the divider on the before side`, "numeric", "embedded_data", "divider at ≥ 50 %"));
      out.push(mk(k.dwellAfter, `${q.code} — seconds with the divider on the after side`, "numeric", "embedded_data", "divider below 50 %"));
    }
  }
  return out;
}

function displayOrderVariables(def: SurveyDefinition): VariableDef[] {
  const out: VariableDef[] = [];
  const mk = (name: string, label: string, notes: string): VariableDef => ({ name, label, dataType: "text", responseType: "calculation", derived: true, hidden: true, valueCodes: [], valueLabels: {}, notes } as VariableDef);
  const inLoop = new Set<string>();
  const walk = (nodes: readonly FlowNode[], loop: boolean) => {
    for (const n of nodes) {
      if (n.type === "page") { if (loop) for (const q of n.questionIds) inLoop.add(q); continue; }
      if (n.type === "randomizer" && !loop) {
        const kids = n.children.map((c) => `${c.id}${(c as { title?: string }).title ? `=${(c as { title?: string }).title}` : ""}`).join(", ");
        if (n.recordOrder !== false) out.push(mk(randomizerOrderVariable(n.id, null), `Order shown — randomizer ${n.title ?? n.id}`, `child ids in the order shown (${kids})`));
        if ((n.order === "latin_square" || n.order === "williams") && n.balance?.exact) out.push(mk(`${randomizerVariable(n.id, null)}_ROW`, `Design row — randomizer ${n.title ?? n.id} (${n.order})`, "the claimed row of the design, 1-based"));
      }
      const kids = (n as { children?: FlowNode[] }).children;
      if (kids) walk(kids, loop || n.type === "loop");
      if (n.type === "branch") { for (const b of n.branches) walk(b.children, loop); if (n.otherwise) walk(n.otherwise, loop); }
    }
  };
  walk(def.flow ?? [], false);
  for (const q of def.questions) {
    if (inLoop.has(q.id)) continue;
    for (const axis of recordedAxes(q)) out.push(mk(questionOrderVariable(q, axis), `${q.code} — ${axis} order shown`, `${axis === "options" ? "option" : axis === "rows" ? "row" : "column"} codes in displayed order`));
    if (q.type === "experiment" && (q.settings as { armBalance?: { exact?: boolean } } | undefined)?.armBalance?.exact) out.push(mk(`${armVariableBase(q)}_ARM`, `${q.code} — experiment arm (claimed)`, "the arm code claimed least-filled (weighted by the arms' weights)"));
  }
  return out;
}
