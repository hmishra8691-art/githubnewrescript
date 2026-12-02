import type { Scene, SceneKind, StoryReport } from "./types.js";
import { composeReport, sceneTiming, voiceoverFor } from "./qa.js";
import type { Measurer } from "./measure.js";

/**
 * THE TWO-MINUTE SUMMARY (Level 5 roadmap R12, Phase 3 — 2026-12-02): a narrated cut of a story report that fits a
 * length, with respondent quotes where consent allows.
 *
 * A story report already renders as a narrated video. What it did not have is a SHORT one: a full story runs as
 * long as its scenes, and cutting it by hand means choosing scenes and trimming narration against a stopwatch.
 * `summaryCut` does that choosing, and says what it left out and why:
 *
 *   which scenes   the title and closing; then the summary, the recommendations and conclusions, the limitations,
 *                  and the findings, strongest evidence first, until the length is used. Method, sample and
 *                  objective scenes are left out: a summary says what was found.
 *   the narration  each scene's own words (its voice-over, or its title and text), cut at a sentence end to a word
 *                  limit. NOTHING IS REWORDED, so no number is said that the story does not already show.
 *   the length     estimated from the narration at a speaking rate; the real length is set when the voice is
 *                  generated, and the video's own pacing (`targetDurationSec`) holds it to the target.
 *   the quotes     a quote is planned as FOOTAGE only when the participant's recording consent is recorded as given
 *                  and the quote is timed in a recording; otherwise as a text card with the speaker anonymised, or
 *                  left out (`withoutConsent`). The same rule as the highlight reel (reportvideo/reel.ts).
 *
 * WHAT THE VIDEO SHOWS OF A QUOTE: a card with the words. The story renderer draws scenes, not recordings, so a
 * footage clip is not spliced into this video; it is listed (`clips`) for the highlight reel, which does cut
 * footage. The result says so.
 *
 * The result is an ordinary story report, so it is edited, checked, narrated and rendered like any other.
 */
export interface ClipOffer {
  excerptId: string; quote: string; speaker?: string;
  /** the participant's recorded consent to being recorded; only `true` allows footage */
  consent?: { recording?: boolean } | null;
  /** the quote has a time range in a recording that is available */
  timed?: boolean; hasMedia?: boolean;
  /** the scene the quote supports, when known */
  sceneId?: string;
}
export interface SummaryOptions { seconds?: number; wpm?: number; clips?: ClipOffer[]; withoutConsent?: "card" | "skip"; maxClips?: number; showSpeakers?: boolean }
export interface SummaryScene { sceneId: string; kind: SceneKind | "quote"; title: string; seconds: number; words: number; why: string; trimmed: boolean }
export interface SummaryClip { excerptId: string; mode: "footage" | "card" | "skip"; shownAs: "card" | "none"; afterSceneId: string | null; seconds: number; speaker: string; reason: string }
export interface SummaryCut {
  report: StoryReport;
  target: number; seconds: number;
  scenes: SummaryScene[];
  dropped: { sceneId: string; title: string; why: string }[];
  clips: SummaryClip[];
  notes: string[];
}

const words = (s: string) => (s.trim().match(/\S+/g) ?? []).length;
const ABBREVIATION = /(?:^|\s)(?:vs|e\.g|i\.e|approx|no|incl|excl|etc|fig|st|mr|mrs|ms|dr)\.$/i;
/** sentences: split after . ! ? followed by a space and a capital, a digit or an opening quote. A decimal point and "vs." are not sentence ends. */
function sentencesOf(text: string): string[] {
  const parts = text.split(/(?<=[.!?][)”"']?)\s+(?=[A-Z0-9“"'(])/);
  const out: string[] = [];
  for (const p of parts) { if (out.length && ABBREVIATION.test(out[out.length - 1])) out[out.length - 1] += ` ${p}`; else if (p.trim()) out.push(p.trim()); }
  return out;
}
/** whole sentences up to `max` words; the first sentence is always kept whole */
export function trimNarration(text: string, max: number): { text: string; trimmed: boolean } {
  const all = sentencesOf(text.replace(/\s+/g, " ").trim());
  if (!all.length) return { text: "", trimmed: false };
  const kept: string[] = [all[0]];
  let n = words(all[0]);
  for (const s of all.slice(1)) { const w = words(s); if (n + w > max) break; kept.push(s); n += w; }
  return { text: kept.join(" "), trimmed: kept.length < all.length };
}

const RANK: Partial<Record<SceneKind, number>> = { summary: 1, recommendations: 2, conclusions: 2, limitations: 2.6, finding: 3, comparison: 3, statistic: 3, hypotheses: 3, kpis: 3.2, wave: 3.2, themes: 3.2 };
const EVIDENCE: Record<string, number> = { significant: 0, mixed: 0.2, descriptive: 0.4, not_significant: 0.6, exploratory: 0.8 };
const WORD_LIMIT: Partial<Record<SceneKind, number>> = { summary: 60, recommendations: 50, conclusions: 50, limitations: 30 };
const LEFT_OUT: Partial<Record<SceneKind, string>> = { method: "method", sample: "sample", objective: "objective", section: "a section divider", appendix_table: "an appendix table" };
const PAD = 1.6;

export function summaryCut(report: StoryReport, opts: SummaryOptions = {}): SummaryCut {
  const target = Math.min(600, Math.max(30, Math.round(opts.seconds ?? 120)));
  const wpm = Math.min(200, Math.max(110, opts.wpm ?? 150));
  const secondsFor = (text: string) => Math.max(4, Math.round(((words(text) / wpm) * 60 + PAD) * 10) / 10);
  const main = report.scenes.filter((s) => s.section === "main");
  const notes: string[] = [];
  const dropped: SummaryCut["dropped"] = [];
  const chosen = new Map<string, { scene: Scene; text: string; trimmed: boolean; why: string }>();
  let used = 0;
  const take = (s: Scene, text: string, trimmed: boolean, why: string) => { chosen.set(s.id, { scene: s, text, trimmed, why }); used += secondsFor(text); };

  /* the frame: the title and the closing, said as they are */
  const title = main.find((s) => s.kind === "title"), closing = [...main].reverse().find((s) => s.kind === "closing");
  for (const s of [title, closing]) if (s) { const t = trimNarration(voiceoverFor(s), 25); take(s, t.text, t.trimmed, s.kind === "title" ? "the opening" : "the close"); }

  /* the quotes: decided before the scenes, so their time is kept for them */
  const withoutConsent = opts.withoutConsent ?? "card";
  const maxClips = Math.max(0, Math.min(6, opts.maxClips ?? 3));
  const labels = new Map<string, string>();
  const clips: SummaryClip[] = [];
  const quoteBudget = target * 0.25;
  let quoteSeconds = 0, shown = 0;
  for (const c of opts.clips ?? []) {
    const quote = c.quote.replace(/\s+/g, " ").trim();
    const consented = c.consent?.recording === true;
    const speaker = opts.showSpeakers && consented && c.speaker ? c.speaker : (labels.get(c.speaker ?? c.excerptId) ?? (labels.set(c.speaker ?? c.excerptId, `Participant ${labels.size + 1}`), labels.get(c.speaker ?? c.excerptId)!));
    const base = { excerptId: c.excerptId, afterSceneId: null as string | null, speaker };
    const skip = (reason: string) => clips.push({ ...base, mode: "skip", shownAs: "none", seconds: 0, reason });
    if (!quote) { skip("the item has no quote"); continue; }
    if (words(quote) > 40) { skip("the quote is over 40 words, too long for a summary"); continue; }
    if (!consented && withoutConsent === "skip") { skip("no recording consent is recorded for this participant; the summary leaves such quotes out"); continue; }
    const secs = secondsFor(`${speaker} said: ${quote}`);
    if (shown >= maxClips) { skip(`the summary shows at most ${maxClips} quote${maxClips === 1 ? "" : "s"}`); continue; }
    if (quoteSeconds + secs > quoteBudget) { skip("over the quarter of the summary kept for quotes"); continue; }
    const why = !consented ? "no recording consent is recorded for this participant" : !c.hasMedia ? "the recording is not available" : !c.timed ? "the quote has no time range in the recording" : "";
    clips.push({ ...base, mode: why ? "card" : "footage", shownAs: "card", seconds: secs, reason: why ? `${why}: a text card, the speaker anonymised` : "consented recording, timed quote: footage in the highlight reel; a text card in this video" });
    quoteSeconds += secs; shown++;
  }
  used += quoteSeconds;

  /* the content, most important first; what does not fit whole is tried at one sentence, then dropped */
  const ranked = main.map((s, i) => ({ s, i, rank: RANK[s.kind] })).filter((x): x is { s: Scene; i: number; rank: number } => x.rank !== undefined && !chosen.has(x.s.id))
    .map((x) => ({ ...x, rank: x.rank + (x.rank >= 3 ? (EVIDENCE[x.s.evidence ?? ""] ?? 0.5) : 0) - (x.s.emphasis === "focus" ? 0.3 : 0) }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i);
  for (const { s } of ranked) {
    const full = trimNarration(voiceoverFor(s), WORD_LIMIT[s.kind] ?? 45);
    const why = s.kind === "summary" ? "the summary" : s.kind === "recommendations" || s.kind === "conclusions" ? `the ${s.kind}` : s.kind === "limitations" ? "what limits the findings" : `a finding${s.evidence ? ` (${s.evidence.replace(/_/g, " ")})` : ""}`;
    if (!full.text) { dropped.push({ sceneId: s.id, title: s.title, why: "it has nothing to say aloud" }); continue; }
    if (used + secondsFor(full.text) <= target) { take(s, full.text, full.trimmed, why); continue; }
    const short = trimNarration(full.text, 1);
    if (short.text !== full.text && used + secondsFor(short.text) <= target) { take(s, short.text, true, `${why}, its first sentence`); continue; }
    dropped.push({ sceneId: s.id, title: s.title, why: `over the ${target} second length` });
  }
  for (const s of main) if (!chosen.has(s.id) && LEFT_OUT[s.kind] && !dropped.some((d) => d.sceneId === s.id)) dropped.push({ sceneId: s.id, title: s.title, why: `${LEFT_OUT[s.kind]}: a summary says what was found, not how` });

  /* where each quote goes: after the scene it supports, else after the first finding, else before the close */
  const order = main.filter((s) => chosen.has(s.id));
  const firstFinding = order.find((s) => (RANK[s.kind] ?? 0) >= 3) ?? order.find((s) => s.kind === "summary") ?? order[0] ?? null;
  for (const c of clips) if (c.shownAs === "card") { const offer = (opts.clips ?? []).find((o) => o.excerptId === c.excerptId); c.afterSceneId = offer?.sceneId && chosen.has(offer.sceneId) ? offer.sceneId : firstFinding?.id ?? null; }

  const quoteScene = (c: SummaryClip): Scene => {
    const quote = (opts.clips ?? []).find((o) => o.excerptId === c.excerptId)!.quote.replace(/\s+/g, " ").trim();
    return { id: `quote-${c.excerptId}`.slice(0, 80), kind: "themes", section: "main", kicker: "In their words", title: `“${quote}”`, body: c.speaker, voiceover: `${c.speaker} said: ${quote}`, visual: { type: "none" }, layout: "text", emphasis: "standard", motion: { enter: "fade", chart: "none", transition: "inherit" }, duration: "auto", notes: { sources: [], footnotes: [], caveats: [] }, locked: [] };
  };
  const scenes: Scene[] = [];
  const listed: SummaryScene[] = [];
  const cards = clips.filter((c) => c.shownAs === "card");
  const push = (s: Scene, text: string, trimmed: boolean, why: string, kind: SummaryScene["kind"]) => { scenes.push(s); listed.push({ sceneId: s.id, kind, title: s.title, seconds: secondsFor(text), words: words(text), why, trimmed }); };
  const placeCards = (after: string | null) => { for (const c of cards.filter((x) => x.afterSceneId === after)) { const q = quoteScene(c); push(q, q.voiceover!, false, c.reason, "quote"); } };
  placeCards(null);
  for (const s of order) {
    const c = chosen.get(s.id)!;
    /* the narration is the scene's own words, cut; nothing else about the scene changes */
    push({ ...s, voiceover: c.text, duration: "auto" }, c.text, c.trimmed, c.why, s.kind);
    placeCards(s.id);
  }

  const seconds = Math.round(listed.reduce((a, s) => a + s.seconds, 0) * 10) / 10;
  if (!order.some((s) => (RANK[s.kind] ?? 0) >= 3)) notes.push("No finding fitted the length. Lengthen the summary, or shorten the story's summary scene.");
  if (seconds < target * 0.6) notes.push(`The story has about ${Math.round(seconds)} seconds to say at this pace, so the summary is shorter than ${target} seconds.`);
  if (clips.some((c) => c.mode === "footage")) notes.push("Quotes with consented, timed recordings are shown here as text cards. Their footage is cut by the highlight reel, not by this video.");
  if (clips.some((c) => c.mode === "card")) notes.push("Quotes without recorded consent, or without a timed recording, are text cards with the speaker anonymised.");
  notes.push(`Lengths are estimated at ${wpm} words a minute; the real length is set when the narration is generated.`);
  return {
    report: { ...report, subtitle: report.subtitle, scenes, design: { ...report.design, video: { ...report.design.video, targetDurationSec: target, narration: true, subtitles: true } }, outputs: { pptx: false, video: true } },
    target, seconds, scenes: listed, dropped, clips, notes,
  };
}

/**
 * THE CUT, HELD TO ITS LENGTH ON SCREEN. `summaryCut` budgets by what is SAID. A scene also has to stay up long
 * enough to be READ (its chart labels and numbers), and that can be longer than its narration, so a cut that fits by
 * ear can run over on screen. This lays the cut out as the video will be, adds up each scene's shortest readable
 * time (the renderer's own `sceneTiming`, with the narration estimated at the speaking rate), and cuts again with a
 * smaller budget until the video fits. `videoSeconds` is that measured length.
 */
export function summaryCutFitted(report: StoryReport, measurer: Measurer, opts: SummaryOptions = {}): SummaryCut & { videoSeconds: number; fitted: boolean } {
  const wpm = Math.min(200, Math.max(110, opts.wpm ?? 150));
  const measure = (cut: SummaryCut) => {
    const composed = composeReport(cut.report, measurer, "video");
    const total = composed.pages.reduce((sum, p) => { const scene = cut.report.scenes[p.sceneIndex]; const spoken = ((scene.voiceover ?? "").trim().match(/\S+/g) ?? []).length / wpm * 60; return sum + sceneTiming(p, scene, cut.report, spoken || undefined).minimum; }, 0);
    return Math.round(total * 10) / 10;
  };
  let cut = summaryCut(report, opts);
  const target = cut.target;
  let video = measure(cut), budget = target;
  for (let i = 0; i < 8 && video > target && budget > 30; i++) {
    budget = Math.max(30, Math.floor(budget - Math.max(3, video - target)));
    const next = summaryCut(report, { ...opts, seconds: budget });
    cut = { ...next, target, report: { ...next.report, design: { ...next.report.design, video: { ...next.report.design.video, targetDurationSec: target } } }, dropped: next.dropped.map((d) => ({ ...d, why: d.why.replace(`over the ${budget} second length`, `over the ${target} second length`) })) };
    video = measure(cut);
  }
  const fitted = video <= target;
  return { ...cut, videoSeconds: video, fitted, notes: [...(fitted ? [] : [`At the shortest readable pace this summary runs ${video} seconds, over the ${target} asked for. Lengthen it, or shorten the story's scenes.`]), ...cut.notes.filter((n) => !/^Lengths are estimated/.test(n)), `The length on screen (${video} s) counts the time each scene needs to be read as well as said, with narration at ${wpm} words a minute; the real length is set when the narration is generated.`] };
}
