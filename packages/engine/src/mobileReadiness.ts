import type { Question, SurveyDefinition } from "@rescript/schema";
import { effectiveScale } from "./scale.js";

/**
 * WHAT A PHONE WILL DO TO THIS SURVEY — READ FROM THE DEFINITION, NOT GUESSED (2027-01-01).
 *
 * The respondent app decides its phone layouts by rule: a numbered scale that does not fit one line is drawn one
 * point per row; a grid becomes one card per row; a semantic differential puts its poles above its points; every
 * control is at least a fingertip. Those rules are measured on every question type at nine widths by
 * `scripts/mobile-survey-audit.mjs`. This module is the other half: for ONE survey, which of its questions those
 * rules will change, and which of its own choices (a 60-cell grid, a fixed-width table pasted into a question, a
 * 20 MB photo) will make a phone hard work. It runs on the definition alone, so the Studio and Intelligent Mode can
 * state it as fact — and so neither has to claim anything about a device nobody tested.
 *
 * It does NOT render anything and is not a test: `problem` means "this will be wrong on a phone", `advice` means
 * "this works and will be laborious", `info` means "this is how it will be drawn".
 */
export type MobileSeverity = "problem" | "advice" | "info";
export interface MobileFinding { questionId: string; code: string; severity: MobileSeverity; rule: string; message: string }
export interface MobileReadiness { questions: number; findings: MobileFinding[]; counts: Record<MobileSeverity, number> }

/** the widest a one-line scale can be on a 360px phone: points of 42px with 6px gaps in about 300px of card */
const ONE_LINE_POINTS = 6;
const GRID_CELLS = 40;
const LONG_LIST = 12;
/** a file this size or smaller can be carried by the application when the browser cannot reach storage (RELAY_MAX_BYTES) */
const RELAY_MB = 4;

const text = (s: unknown): string => (typeof s === "string" ? s : "");
const plain = (s: unknown): string => text(s).replace(/<[^>]*>/g, "").trim();
const FIXED_WIDTH = /(?:\bwidth\s*=\s*["']?\s*(\d{3,})\b)|(?:\b(?:min-)?width\s*:\s*(\d{3,})px)/i;

export function mobileReadiness(def: SurveyDefinition): MobileReadiness {
  const findings: MobileFinding[] = [];
  const add = (q: Question, severity: MobileSeverity, rule: string, message: string) => findings.push({ questionId: q.id, code: q.code, severity, rule, message });

  for (const q of def.questions) {
    const opts = q.options ?? [], rows = q.rows ?? [], s = (q.settings ?? {}) as Record<string, unknown>;
    const variant = q.variant ?? "";

    /* content with a width of its own */
    for (const [where, html] of [["question text", q.text], ["instruction", q.instruction], ...opts.map((o) => ["an option", o.label] as [string, unknown]), ...rows.map((r) => ["a row", r.label] as [string, unknown])] as [string, unknown][]) {
      const m = FIXED_WIDTH.exec(text(html));
      const px = m ? Number(m[1] ?? m[2]) : 0;
      if (px > 320) { add(q, "problem", "fixed-width", `${q.code}: the ${where} contains content with a fixed width of ${px}px, wider than a phone screen — it will be cut off or force sideways scrolling. Remove the width or use a percentage.`); break; }
    }
    if (/<table[\s>]/i.test(text(q.text) + text(q.instruction))) add(q, "advice", "html-table", `${q.code}: a table is written into the question text; tables do not reflow on a phone. Put the content in a grid question or a list.`);

    if (q.type === "nps") {
      const { min, max } = effectiveScale(q, { min: 0, max: 10 });
      const points = max - min + 1;
      const labelled = Object.values((s.scalePointLabels ?? {}) as Record<string, string>).filter((x) => plain(x)).length;
      if (points > ONE_LINE_POINTS || labelled > 0) add(q, "info", "scale-vertical", `${q.code}: a ${points}-point scale${labelled ? ` with ${labelled} labelled point${labelled === 1 ? "" : "s"}` : ""} — on a phone it is drawn one point per row (${points} rows), each with its label beside it; on a wide screen it stays on one line.`);
    }

    const isGrid = /^matrix_/.test(q.type) || variant.startsWith("matrix.");
    if (isGrid && rows.length) {
      const across = variant === "matrix.semantic" ? opts.length : Math.max(opts.length, (q.columns ?? []).length);
      if (variant === "matrix.semantic") {
        if (across > 7) add(q, "advice", "semantic-points", `${q.code}: a semantic differential with ${across} points — on a phone all ${across} sit on one line between the two poles and each is narrower than a fingertip. Seven points or fewer fit.`);
        else add(q, "info", "semantic-stacked", `${q.code}: on a phone each pair is a card — the two poles above, the ${across} points in one line beneath.`);
      } else if (rows.length * Math.max(1, across) > GRID_CELLS) {
        add(q, "advice", "grid-size", `${q.code}: a grid of ${rows.length} rows × ${across} points. On a phone it becomes ${rows.length} cards of ${across} options each — about ${rows.length * across} rows of screen. Consider splitting it or showing fewer rows per page.`);
      } else if (across > 0) {
        add(q, "info", "grid-stacked", `${q.code}: on a phone this grid is drawn as ${rows.length} card${rows.length === 1 ? "" : "s"}, one per row, each with its ${across} options listed.`);
      }
    }

    if ((q.type === "single_select" || q.type === "multi_select") && opts.length > LONG_LIST && !/dropdown|search/.test(variant)) {
      add(q, "advice", "long-list", `${q.code}: ${opts.length} options in one list — a long scroll on a phone. A searchable dropdown keeps it to one screen.`);
    }
    const noAlt = opts.filter((o) => o.imageUrl && !plain(o.imageAlt) && !plain(o.label)).length;
    if (noAlt) add(q, "advice", "image-alt", `${q.code}: ${noAlt} option image${noAlt === 1 ? " has" : "s have"} neither a label nor alternative text — a respondent whose image fails to load on a slow connection sees nothing to choose.`);
    if ((q.type === "hotspot" || /^hotspot\./.test(variant) || variant === "image.annotation") && !plain(s.imageUrl)) {
      add(q, "problem", "image-missing", `${q.code}: this question needs an image and none is set — it cannot be answered.`);
    }
    if (q.type === "ranking" && opts.length > 8) add(q, "advice", "ranking-length", `${q.code}: ranking ${opts.length} items — on a phone each is moved with ↑ ↓ buttons or by dragging; more than 8 is slow. Consider "pick your top 3".`);

    if (q.type === "upload") {
      const cap = typeof s.maxSizeMb === "number" ? s.maxSizeMb : null;
      const photo = variant === "upload.photo" || variant === "upload.file";
      if (photo && (cap == null || cap > RELAY_MB)) {
        add(q, "info", "upload-size", `${q.code}: files up to ${cap == null ? "the platform limit" : `${cap} MB`} are accepted. A file over ${RELAY_MB} MB goes from the respondent's browser straight to storage, which only works when the storage bucket's CORS policy lists the survey's address; ${RELAY_MB} MB or less is carried by the platform either way. Phone photos are often 3–8 MB.`);
      }
    }
  }
  const counts = { problem: 0, advice: 0, info: 0 } as Record<MobileSeverity, number>;
  for (const f of findings) counts[f.severity]++;
  const order: MobileSeverity[] = ["problem", "advice", "info"];
  findings.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
  return { questions: def.questions.length, findings, counts };
}
