import type { SurveyDefinition } from "@rescript/schema";
import {
  clickPointsOf, clickAreasOf, areaOfPoint, timelineReactionsOf, imageMarksOf,
  passageTokens, highlightMarksOf, markText, OUTSIDE_AREA, isSortQuestion, dialSamplesOf, treeOf, treeResult, treeLabelPath, prototypeOf, protoResult,
} from "@rescript/engine";
import type { ResponseStateLike } from "./csv.js";
import { csvRow } from "./csvCell.js";

/**
 * THE INTERACTION FILE (December 2026 audit, P1) — one row per thing a respondent DID in an interactive question:
 * a click on an image, a reaction to a video or a dial position during it, a highlight in a text, a pin or a
 * stroke on an image, a card put in a pile, an item opened in a tree test. The wide data file has these as numbered columns (`H_1_X`, `H_2_X`, …) or as JSON; anybody analysing them
 * outside the platform wants them long, as the choice files for conjoint and MaxDiff already are.
 *
 * One layout for all five, so a single file can be filtered by KIND. A column that does not apply to a kind is
 * empty. Positions are percentages of the image; times are seconds; a highlight's START / END are word positions
 * in the passage (first word = 1).
 */
export const INTERACTION_LONG_COLUMNS = [
  "RESP_ID", "SESSION_ID", "QUESTION", "KIND", "SEQ", "X", "Y", "SECONDS", "CODE", "LABEL", "AREA", "START", "END", "TEXT", "COMMENT",
] as const;
export type InteractionRow = Record<(typeof INTERACTION_LONG_COLUMNS)[number], string | number>;

const blank = (): InteractionRow => Object.fromEntries(INTERACTION_LONG_COLUMNS.map((c) => [c, ""])) as InteractionRow;
const strip = (s: unknown) => String(s ?? "").replace(/<[^>]+>/g, "").trim();

const isSort = (def: SurveyDefinition, qid: string): boolean => { const q = def.questions.find((x) => x.id === qid); return !!q && isSortQuestion(q); };

export function interactionRows(def: SurveyDefinition, states: ResponseStateLike[]): InteractionRow[] {
  const rows: InteractionRow[] = [];
  for (const state of states) {
    const who = { RESP_ID: state.respondentId ?? "", SESSION_ID: state.sessionId ?? "" };
    for (const q of def.questions) {
      const value = (state.answers ?? {})[q.id];
      if (value == null) continue;
      const head = { ...blank(), ...who, QUESTION: q.code };
      if (q.type === "hotspot") {
        const areas = clickAreasOf(q);
        clickPointsOf(value).forEach((p, i) => {
          const tag = p.tag ? q.options.find((o) => String(o.code) === p.tag) : undefined;
          rows.push({ ...head, KIND: "click", SEQ: i + 1, X: p.x, Y: p.y, SECONDS: p.t ?? "", CODE: p.tag ?? "", LABEL: tag ? strip(tag.label) : "", AREA: areas.length ? areaOfPoint(areas, p)?.label ?? OUTSIDE_AREA : "" });
        });
      } else if (q.type === "media_timeline") {
        timelineReactionsOf(value).forEach((r, i) => {
          const o = q.options.find((x) => String(x.code) === r.code);
          rows.push({ ...head, KIND: "reaction", SEQ: i + 1, SECONDS: Math.round(r.t * 10) / 10, CODE: r.code, LABEL: o ? strip(o.label) : "" });
        });
        /* a dial trace: one row per recorded moment, the position in CODE (0–100), the clip in TEXT when not the first */
        dialSamplesOf(value).forEach((d, i) => rows.push({ ...head, KIND: "dial", SEQ: i + 1, SECONDS: d.t, CODE: d.d, TEXT: d.v ? `clip ${d.v + 1}` : "" }));
      } else if (q.type === "tree_test") {
        /* a tree test: one row per item opened, in order, then one for where they stopped (or that they gave up) */
        const tree = treeOf(q);
        const r = treeResult(q, value, tree);
        if (!r.answered || r.stale) continue;
        r.path.forEach((id, i) => rows.push({ ...head, KIND: "tree_open", SEQ: i + 1, CODE: id, LABEL: tree.byId.has(id) ? treeLabelPath(tree, id) : "" }));
        rows.push({ ...head, KIND: "tree_answer", SEQ: r.path.length + 1, SECONDS: r.seconds ?? "", CODE: r.chosen ?? "", LABEL: r.chosen ? treeLabelPath(tree, r.chosen) : "", TEXT: r.outcome ?? "" });
      } else if (q.type === "prototype_test") {
        /* a prototype test: one row per click (the screen it was on in CODE, where it led in LABEL, "misclick" in TEXT when nowhere), then how it ended */
        const proto = prototypeOf(q);
        const r = protoResult(q, value, proto);
        if (!r.answered || r.stale) continue;
        r.trail.forEach((c, i) => rows.push({ ...head, KIND: "proto_click", SEQ: i + 1, X: c.x, Y: c.y, CODE: c.s, LABEL: c.to ? proto.byCode.get(c.to)?.name ?? c.to : "", TEXT: c.to ? "" : "misclick" }));
        rows.push({ ...head, KIND: "proto_end", SEQ: r.trail.length + 1, SECONDS: r.seconds ?? "", CODE: r.last ?? "", LABEL: r.last ? proto.byCode.get(r.last)?.name ?? "" : "", TEXT: r.outcome ?? "" });
      } else if (q.type === "text_highlight") {
        const passage = passageTokens(q);
        const { marks } = highlightMarksOf(q, value, passage);
        marks.forEach((m, i) => {
          const o = m.tag ? q.options.find((x) => String(x.code) === m.tag) : undefined;
          rows.push({ ...head, KIND: "highlight", SEQ: i + 1, CODE: m.tag ?? "", LABEL: o ? strip(o.label) : "", START: m.s + 1, END: m.e + 1, TEXT: markText(passage, m), COMMENT: m.note ?? "" });
        });
      } else if (q.type === "annotation") {
        const areas = clickAreasOf(q);
        const marks = imageMarksOf(value);
        marks.pins.forEach((p, i) => rows.push({ ...head, KIND: "pin", SEQ: i + 1, X: p.x, Y: p.y, AREA: areas.length ? areaOfPoint(areas, p)?.label ?? OUTSIDE_AREA : "", COMMENT: p.comment ?? "" }));
        /* a stroke is one row: where it starts, and how many points it has */
        marks.strokes.forEach((s, i) => rows.push({ ...head, KIND: "stroke", SEQ: i + 1, X: s[0].x, Y: s[0].y, AREA: areas.length ? areaOfPoint(areas, s[0])?.label ?? OUTSIDE_AREA : "", TEXT: `${s.length} points` }));
      } else if (isSort(def, q.id) && typeof value === "object" && !Array.isArray(value)) {
        q.rows.forEach((r, i) => {
          const pile = (value as Record<string, unknown>)[String(r.code)];
          if (pile == null || pile === "") return;
          const o = q.options.find((x) => String(x.code) === String(pile));
          rows.push({ ...head, KIND: "placement", SEQ: i + 1, CODE: String(pile), LABEL: o ? strip(o.label) : "", TEXT: strip(r.label) });
        });
      }
    }
  }
  return rows;
}

/** The interaction file as CSV (formula-guarded like every CSV the platform writes). */
export function interactionLongCSV(def: SurveyDefinition, states: ResponseStateLike[], opts: { bom?: boolean } = {}): string {
  const rows = interactionRows(def, states);
  const lines = [csvRow(INTERACTION_LONG_COLUMNS), ...rows.map((r) => csvRow(INTERACTION_LONG_COLUMNS.map((c) => r[c])))];
  return (opts.bom ? "\uFEFF" : "") + lines.join("\n") + "\n";
}
