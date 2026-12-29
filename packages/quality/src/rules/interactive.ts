import type { Question, SurveyDefinition } from "@rescript/schema";
import { clickPointsOf, timelineReactionsOf, highlightMarksOf, passageTokens, isDialQuestion, dialSamplesOf, treeResult, storedDesignVersion, protoResult, siteAnswerOf, journeyAnswerOf, journeyStagesOf } from "@rescript/engine";
import type { FlagDraft, RuleContext } from "../types.js";

/**
 * CHECKS WRITTEN FOR A QUESTION TYPE (December 2026 audit, P0).
 *
 * The general rules read speed, grids, open ends and devices. None of them looked inside a ranking, a constant
 * sum, a choice task, a click question, a video reaction or a recording — the questions that cost the most to
 * field. Each rule here names a way of getting through one of those without doing it:
 *
 *   ranking.display_order   the list handed back in the order it was shown
 *   allocation.lazy         every constant sum dumped on one item or split exactly evenly
 *   choice.same_position    the same position picked in almost every choice task
 *   choice.always_none      "none of these" in every conjoint task
 *   click.repeated_point    every click on one spot, or the same spot on several images
 *   click.dead_centre       clicks on the exact centre of the image
 *   media.rapid_taps        a burst of video reactions no viewer produces
 *   recording.empty         a recorded answer with nothing in it
 *   highlight.everything    nearly the whole passage of a Text Highlighter marked
 *   media.flat_dial         a video watched through with the dial never moved (December 2026, P2)
 *   tree.gave_up_unopened   a tree test given up without opening a single item (December 2026, P2)
 *   proto.gave_up_unclicked a prototype test given up without a click (December 2026, P3)
 *   site.finished_instantly a website task reported finished after next to no time away (P3)
 *   journey.flat            a long journey map with the same score at every stage (P3)
 *
 * Grids of sorting gestures (card sorts, swipe decks, buckets) are `matrix_single` questions and are already read
 * by the straight-lining rules; they need nothing new.
 */

const isRandomised = (q: Question) => !!q.randomization?.enabled;
const answered = (ctx: RuleContext, q: Question) => ctx.response.answers[q.id];

/* ------------------------------------------------------------ ranking */

function rankingRule(ctx: RuleContext, out: FlagDraft[]) {
  const id = "ranking.display_order";
  if (!ctx.enabled(id)) return;
  const minItems = ctx.param<number>(id, "minItems");
  const hit: Question[] = []; let eligible = 0;
  for (const q of ctx.def.questions) {
    if (q.type !== "ranking" && q.type !== "image_ranking") continue;
    /* a shuffled list was shown in an order this rule cannot see; the listed order means nothing for it */
    if (isRandomised(q) || !ctx.applies(id, q.id)) continue;
    const a = answered(ctx, q);
    if (!Array.isArray(a) || a.length < minItems) continue;
    eligible++;
    const listed = q.options.map((o) => String(o.code)).filter((c) => a.map(String).includes(c));
    if (listed.length === a.length && listed.every((c, i) => c === String(a[i]))) hit.push(q);
  }
  if (!hit.length) return;
  const need = ctx.param<number>(id, "minQuestions");
  const all = hit.length === eligible;
  out.push({
    ruleId: id,
    observed: `${hit.length} of ${eligible} ranking question${eligible === 1 ? "" : "s"} returned in the order listed (${hit.map((q) => q.code).join(", ")})`,
    expected: "an order of the respondent's own",
    explanation: "The items were ranked exactly as they were listed, which is what pressing Next without ranking produces.",
    questionIds: hit.map((q) => q.id),
    /* one ranking in listed order can be a real opinion; several, all of them, is a habit */
    ...(hit.length < need || !all ? { role: "informational" as const, intensity: 0.5, caveat: hit.length < need ? `fewer than ${need} ranking questions` : "not every ranking question" } : {}),
  });
}

/* ------------------------------------------------------------ allocation */

function allocationRule(ctx: RuleContext, out: FlagDraft[]) {
  const id = "allocation.lazy";
  if (!ctx.enabled(id)) return;
  const kinds: { q: Question; how: "one item" | "even split" }[] = []; let eligible = 0;
  for (const q of ctx.def.questions) {
    if (q.type !== "allocation" || !ctx.applies(id, q.id)) continue;
    const a = answered(ctx, q);
    if (!a || typeof a !== "object" || Array.isArray(a)) continue;
    const vals = q.options.map((o) => Number((a as Record<string, unknown>)[String(o.code)] ?? 0)).map((v) => (Number.isFinite(v) ? v : 0));
    const total = vals.reduce((s, v) => s + v, 0);
    if (vals.length < 3 || total <= 0) continue;
    eligible++;
    if (vals.filter((v) => v > 0).length === 1) kinds.push({ q, how: "one item" });
    else if (vals.every((v) => v === vals[0])) kinds.push({ q, how: "even split" });
  }
  if (!kinds.length) return;
  const need = ctx.param<number>(id, "minQuestions");
  const all = kinds.length === eligible;
  out.push({
    ruleId: id,
    observed: kinds.map((k) => `${k.q.code}: ${k.how}`).join("; "),
    expected: "an allocation that weighs the items",
    explanation: "Every point went to a single item, or the points were split exactly evenly — the two quickest ways to reach the required total.",
    questionIds: kinds.map((k) => k.q.id),
    ...(kinds.length < need || !all ? { role: "informational" as const, intensity: 0.5, caveat: kinds.length < need ? `fewer than ${need} allocation questions` : "not every allocation question" } : {}),
  });
}

/* ------------------------------------------------------------ choice tasks */

type Row = Record<string, unknown>;
const designRows = (def: SurveyDefinition, q: Question): Row[] => {
  const ref = (q.settings as { designRef?: string }).designRef;
  const d = def.designs.find((x) => x.id === ref) as { file?: { rows?: Row[] } } | undefined;
  return Array.isArray(d?.file?.rows) ? d!.file!.rows! : [];
};
const versionsOf = (rows: Row[]) => new Set(rows.map((r) => String(r.version ?? "1")));

/** the position (1-based, as shown) chosen in each answered task, or null when it cannot be known */
export function chosenPositions(def: SurveyDefinition, q: Question, answer: unknown, calculated?: Record<string, unknown> | null): { positions: number[]; none: number; tasks: number } | null {
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) return null;
  const a = answer as Record<string, unknown>;
  const rows = designRows(def, q);
  const positions: number[] = []; let none = 0, tasks = 0;
  if (q.type === "conjoint_task") {
    for (const [task, v] of Object.entries(a)) {
      const alt = Number(v);
      if (!Number.isFinite(alt)) continue;
      tasks++;
      const row = rows.find((r) => String(r.task) === task && Number(r.alt) === alt);
      if (row && Number(row.none_option) === 1) { none++; continue; }
      positions.push(alt);
    }
    return { positions, none, tasks };
  }
  if (q.type === "maxdiff_task") {
    /*
     * Which item sat where depends on the version shown. With several versions the one this respondent was given is
     * read from the response (`<VAR>_VERSION`, stored when the design balances its versions exactly — the default
     * since a design is picked); where the response does not carry it, position is unknown and the rule does not guess.
     */
    if (!rows.length) return null;
    let mine = rows;
    if (versionsOf(rows).size !== 1) {
      const version = storedDesignVersion(q, calculated);
      if (!version || !versionsOf(rows).has(version)) return null;
      mine = rows.filter((r) => String(r.version ?? "1") === version);
    }
    for (const [task, v] of Object.entries(a)) {
      const best = (v as { best?: unknown })?.best;
      if (best == null || best === "") continue;
      const shown = mine.filter((r) => String(r.task) === task);
      const at = shown.findIndex((r) => String(r.item_index) === String(best));
      if (at < 0) continue;
      tasks++; positions.push(at + 1);
    }
    return { positions, none, tasks };
  }
  return null;
}

function choiceRules(ctx: RuleContext, out: FlagDraft[]) {
  for (const q of ctx.def.questions) {
    if (q.type !== "conjoint_task" && q.type !== "maxdiff_task") continue;
    const got = chosenPositions(ctx.def, q, answered(ctx, q), ctx.response.calculated);
    if (!got) continue;
    const pid = "choice.same_position";
    if (ctx.enabled(pid) && ctx.applies(pid, q.id) && got.positions.length >= ctx.param<number>(pid, "minTasks")) {
      const counts = new Map<number, number>();
      for (const p of got.positions) counts.set(p, (counts.get(p) ?? 0) + 1);
      const [pos, n] = [...counts.entries()].sort((x, y) => y[1] - x[1])[0];
      const share = n / got.positions.length;
      if (share >= ctx.param<number>(pid, "sameShare")) {
        out.push({
          ruleId: pid,
          observed: `position ${pos} chosen in ${n} of ${got.positions.length} ${q.type === "maxdiff_task" ? "best-worst" : "choice"} tasks of ${q.code}`,
          expected: `under ${Math.round(ctx.param<number>(pid, "sameShare") * 100)}% in one position`,
          explanation: "The same position on the screen was picked in almost every task, whatever was shown there. The design rotates what appears in each position, so a real preference does not follow one.",
          questionIds: [q.id],
        });
      }
    }
    const nid = "choice.always_none";
    if (ctx.enabled(nid) && ctx.applies(nid, q.id) && q.type === "conjoint_task" && got.tasks >= ctx.param<number>(nid, "minTasks") && got.none === got.tasks) {
      out.push({
        ruleId: nid,
        observed: `“none” chosen in all ${got.tasks} tasks of ${q.code}`,
        expected: "at least one product chosen",
        explanation: "Every task was answered with the none option. This can be a real refusal of the whole category; it also carries no information for the model, so the respondent adds nothing to the utilities.",
        questionIds: [q.id],
      });
    }
  }
}

/* ------------------------------------------------------------ clicks */

function clickRules(ctx: RuleContext, out: FlagDraft[]) {
  const per: { q: Question; pts: { x: number; y: number; k?: 1 }[] }[] = [];
  for (const q of ctx.def.questions) {
    if (q.type !== "hotspot") continue;
    const pts = clickPointsOf(answered(ctx, q));
    if (pts.length) per.push({ q, pts });
  }
  if (!per.length) return;
  const rid = "click.repeated_point";
  if (ctx.enabled(rid)) {
    const tol = ctx.param<number>(rid, "tolerance");
    const near = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol;
    const within = per.filter((p) => ctx.applies(rid, p.q.id) && p.pts.length >= ctx.param<number>(rid, "minClicks") && p.pts.every((x) => near(x, p.pts[0])));
    /* the same spot on DIFFERENT images: each question's first click compared */
    const firsts = per.filter((p) => ctx.applies(rid, p.q.id));
    const across = firsts.length >= ctx.param<number>(rid, "minQuestions") && firsts.every((p) => near(p.pts[0], firsts[0].pts[0]));
    if (within.length || across) {
      out.push({
        ruleId: rid,
        observed: [within.length ? `all clicks on one spot in ${within.map((p) => p.q.code).join(", ")}` : "", across ? `the same spot (${Math.round(firsts[0].pts[0].x)}%, ${Math.round(firsts[0].pts[0].y)}%) clicked first on ${firsts.length} different images` : ""].filter(Boolean).join("; "),
        expected: "clicks that follow the image",
        explanation: "The clicks landed on one point regardless of what the image shows — the pointer was left where it was.",
        questionIds: [...new Set([...within.map((p) => p.q.id), ...(across ? firsts.map((p) => p.q.id) : [])])],
      });
    }
  }
  const cid = "click.dead_centre";
  if (ctx.enabled(cid)) {
    const tol = ctx.param<number>(cid, "tolerance");
    /* a point placed with the keyboard starts from the centre of the image by design (`k`); it is not what this rule is about */
    const centred = per.filter((p) => ctx.applies(cid, p.q.id) && p.pts.some((x) => !x.k && Math.abs(x.x - 50) <= tol && Math.abs(x.y - 50) <= tol));
    if (centred.length) {
      const need = ctx.param<number>(cid, "minQuestions");
      out.push({
        ruleId: cid,
        observed: `a click on the exact centre of the image in ${centred.map((p) => p.q.code).join(", ")}`,
        expected: "a click placed by hand",
        explanation: "A script that clicks an element clicks its centre, to a fraction of a percent. A hand almost never does.",
        questionIds: centred.map((p) => p.q.id),
        ...(centred.length < need ? { role: "informational" as const, intensity: 0.5, caveat: `seen on fewer than ${need} images` } : {}),
      });
    }
  }
}

/* ------------------------------------------------------------ video reactions */

function reactionRule(ctx: RuleContext, out: FlagDraft[]) {
  const id = "media.rapid_taps";
  if (!ctx.enabled(id)) return;
  const burst = ctx.param<number>(id, "burst");
  const hit: { q: Question; n: number }[] = [];
  for (const q of ctx.def.questions) {
    if (q.type !== "media_timeline" || !ctx.applies(id, q.id)) continue;
    const rs = timelineReactionsOf(answered(ctx, q));
    if (rs.length < burst) continue;
    let worst = 0;
    for (let i = 0; i < rs.length; i++) { let j = i; while (j < rs.length && rs[j].t - rs[i].t <= 1) j++; worst = Math.max(worst, j - i); }
    if (worst >= burst) hit.push({ q, n: worst });
  }
  if (!hit.length) return;
  out.push({
    ruleId: id,
    observed: hit.map((h) => `${h.n} reactions within one second in ${h.q.code}`).join("; "),
    expected: `fewer than ${burst} in any second`,
    explanation: "A burst of reactions inside a single second of video is tapping, not reacting to what is on screen.",
    questionIds: hit.map((h) => h.q.id),
  });
}

/* ------------------------------------------------------------ recordings */

const isRecording = (q: Question) => q.type === "upload" && (q.variant === "media.video_recording" || q.variant === "media.screen_recording" || q.variant === "media.audio_recording");

function recordingRule(ctx: RuleContext, out: FlagDraft[]) {
  const id = "recording.empty";
  if (!ctx.enabled(id)) return;
  const minBytes = ctx.param<number>(id, "minKb") * 1024;
  const hit: { q: Question; why: string }[] = [];
  for (const q of ctx.def.questions) {
    if (!isRecording(q) || !ctx.applies(id, q.id)) continue;
    const a = answered(ctx, q);
    const files = (Array.isArray(a) ? a : a ? [a] : []) as { size?: unknown; transcript?: { text?: unknown; source?: unknown } }[];
    if (!files.length) continue;
    const f = files[0];
    const size = Number(f?.size);
    const t = f?.transcript;
    if (Number.isFinite(size) && size > 0 && size < minBytes) hit.push({ q, why: `${Math.max(1, Math.round(size / 1024))} KB` });
    /* transcribed automatically and nothing was heard: the recording ran, nobody spoke */
    else if (t && t.source === "provider" && typeof t.text === "string" && t.text.trim() === "") hit.push({ q, why: "nothing was said" });
  }
  if (!hit.length) return;
  out.push({
    ruleId: id,
    observed: hit.map((h) => `${h.q.code}: ${h.why}`).join("; "),
    expected: `a recording of at least ${ctx.param<number>(id, "minKb")} KB with speech in it`,
    explanation: "The recorded answer is too small to hold an answer, or its transcript is empty.",
    questionIds: hit.map((h) => h.q.id),
  });
}

/* ------------------------------------------------------------ text highlighter */

function highlightRule(ctx: RuleContext, out: FlagDraft[]) {
  const id = "highlight.everything";
  if (!ctx.enabled(id)) return;
  const hit: { q: Question; share: number }[] = [];
  for (const q of ctx.def.questions) {
    if (q.type !== "text_highlight" || !ctx.applies(id, q.id)) continue;
    const passage = passageTokens(q);
    if (passage.tokens.length < ctx.param<number>(id, "minWords")) continue;
    const { marks, stale } = highlightMarksOf(q, answered(ctx, q), passage);
    if (stale || !marks.length) continue;
    const words = marks.reduce((t, m) => t + (m.e - m.s + 1), 0);
    const share = words / passage.tokens.length;
    if (share >= ctx.param<number>(id, "share")) hit.push({ q, share });
  }
  if (!hit.length) return;
  out.push({
    ruleId: id,
    observed: hit.map((h) => `${Math.round(h.share * 100)}% of the text highlighted in ${h.q.code}`).join("; "),
    expected: `under ${Math.round(ctx.param<number>(id, "share") * 100)}% of the words`,
    explanation: "Nearly the whole passage was marked, which says nothing about which part stands out.",
    questionIds: hit.map((h) => h.q.id),
  });
}

/* ------------------------------------------------------------ dial rating, tree test (P2) */

function dialRule(ctx: RuleContext, out: FlagDraft[]) {
  const id = "media.flat_dial";
  if (!ctx.enabled(id)) return;
  const min = ctx.param<number>(id, "minSamples");
  const hit: { q: Question; n: number }[] = [];
  for (const q of ctx.def.questions) {
    if (!isDialQuestion(q) || !ctx.applies(id, q.id)) continue;
    const s = dialSamplesOf(answered(ctx, q));
    if (s.length >= min && s.every((x) => x.d === s[0].d)) hit.push({ q, n: s.length });
  }
  if (!hit.length) return;
  out.push({
    ruleId: id,
    observed: hit.map((h) => `the dial never moved over ${h.n} recorded moments of ${h.q.code}`).join("; "),
    expected: "at least one change of position",
    explanation: "The video played with the dial left where it was, so the trace says nothing about how the respondent felt from moment to moment.",
    questionIds: hit.map((h) => h.q.id),
  });
}

function treeRule(ctx: RuleContext, out: FlagDraft[]) {
  const id = "tree.gave_up_unopened";
  if (!ctx.enabled(id)) return;
  const need = ctx.param<number>(id, "minQuestions");
  const hit: Question[] = [];
  for (const q of ctx.def.questions) {
    if (q.type !== "tree_test" || !ctx.applies(id, q.id)) continue;
    const r = treeResult(q, answered(ctx, q));
    if (r.answered && !r.stale && r.outcome === "gave_up" && r.clicks === 0) hit.push(q);
  }
  if (hit.length < need) return;
  out.push({
    ruleId: id,
    observed: `gave up without opening any item in ${hit.map((q) => q.code).join(", ")}`,
    expected: "at least one item of the menu opened before giving up",
    explanation: "Giving up before looking anywhere is skipping the task, not failing to find the answer.",
    questionIds: hit.map((q) => q.id),
  });
}

/* ------------------------------------------------------------ prototype test, website task, journey map (P3) */

function taskRules(ctx: RuleContext, out: FlagDraft[]) {
  /* a prototype given up before a single click anywhere on it */
  const pid = "proto.gave_up_unclicked";
  if (ctx.enabled(pid)) {
    const hit = ctx.def.questions.filter((q) => { if (q.type !== "prototype_test" || !ctx.applies(pid, q.id)) return false; const r = protoResult(q, answered(ctx, q)); return r.answered && !r.stale && r.outcome === "gave_up" && r.clicks === 0; });
    if (hit.length >= ctx.param<number>(pid, "minQuestions")) out.push({
      ruleId: pid,
      observed: `gave up without clicking anywhere in ${hit.map((q) => q.code).join(", ")}`,
      expected: "at least one click on the design before giving up",
      explanation: "Giving up before trying anything is skipping the task, not being stuck in the design.",
      questionIds: hit.map((q) => q.id),
    });
  }
  /* a website task reported finished after next to no time away from the survey */
  const sid = "site.finished_instantly";
  if (ctx.enabled(sid)) {
    const min = ctx.param<number>(sid, "minSeconds");
    const hit = ctx.def.questions.map((q) => ({ q, a: q.type === "site_task" && ctx.applies(sid, q.id) ? siteAnswerOf(answered(ctx, q)) : null })).filter((x) => x.a && x.a.outcome === "done" && x.a.away < min);
    if (hit.length) out.push({
      ruleId: sid,
      observed: hit.map((h) => `said the task of ${h.q.code} was finished after ${Math.round(h.a!.away)} second(s) away from the survey`).join("; "),
      expected: `at least ${min} seconds on the website`,
      explanation: "The website was open for too short a time to have done the task there; the report that it was finished cannot be relied on.",
      questionIds: hit.map((h) => h.q.id),
    });
  }
  /* a journey whose every stage has the same score */
  const jid = "journey.flat";
  if (ctx.enabled(jid)) {
    const min = ctx.param<number>(jid, "minStages");
    const hit = ctx.def.questions.filter((q) => {
      if (q.type !== "journey_map" || !ctx.applies(jid, q.id)) return false;
      const a = journeyAnswerOf(q, answered(ctx, q));
      const scores = journeyStagesOf(q).map((st) => a[st.code]?.s).filter((x): x is number => x != null);
      return scores.length >= min && scores.every((x) => x === scores[0]);
    });
    if (hit.length) out.push({
      ruleId: jid,
      observed: `every stage of ${hit.map((q) => q.code).join(", ")} was given the same score`,
      expected: "some difference between the stages of a journey",
      explanation: "A long journey scored identically at every stage is more often a column of clicks than an experience with no ups or downs. It is a weak sign on its own.",
      questionIds: hit.map((q) => q.id),
    });
  }
}

export function interactiveRules(ctx: RuleContext): FlagDraft[] {
  const out: FlagDraft[] = [];
  rankingRule(ctx, out);
  allocationRule(ctx, out);
  choiceRules(ctx, out);
  clickRules(ctx, out);
  reactionRule(ctx, out);
  recordingRule(ctx, out);
  highlightRule(ctx, out);
  dialRule(ctx, out);
  treeRule(ctx, out);
  taskRules(ctx, out);
  return out;
}
