import { test } from "node:test";
import assert from "node:assert/strict";
import { BOARD_NOTE, boardChanges, synthesisBoard, type BoardSource } from "./board.js";
import type { QualCode, QualExcerpt, QualSegment, QualState, QualTheme } from "./types.js";

/* four interviews; each line is one participant turn. Excerpts are added per test. */
const TURNS: Record<string, string[]> = {
  i1: ["The price went up twice this year.", "Support never answers the phone."],
  i2: ["It got too expensive for what you get.", "The app keeps logging me out."],
  i3: ["I do not mind the price, it is fair.", "Support fixed my problem in one call."],
  i4: ["Prices are fine. The app is the real issue."],
};
const segments: QualSegment[] = Object.entries(TURNS).flatMap(([src, lines]) => [
  { id: "m", sourceKind: "transcript" as const, sourceId: src, index: 0, speaker: "Moderator", role: "moderator" as const, text: "Tell me about your provider." },
  ...lines.map((text, i) => ({ id: `s${i + 1}`, sourceKind: "transcript" as const, sourceId: src, index: i + 1, speaker: `P-${src}`, role: "participant" as const, text })),
]);
const sources: BoardSource[] = [{ id: "i1", title: "Interview 1", at: "2026-11-01" }, { id: "i2", title: "Interview 2", at: "2026-11-02" }, { id: "i3", title: "Interview 3", at: "2026-11-03" }, { id: "i4", title: "Interview 4", at: "2026-11-04" }];
const theme = (id: string, name: string, status: QualTheme["status"] = "human_reviewed"): QualTheme => ({ id, name, status });
const code = (id: string, name: string, themeId: string | null): QualCode => ({ id, name, definition: name, themeId, status: "human_reviewed", origin: "inductive" });
let n = 0;
function ex(src: string, seg: string, codeId: string, quote: string, extra: Partial<QualExcerpt> = {}): QualExcerpt {
  const s = segments.find((x) => x.sourceId === src && x.id === seg)!;
  const at = s.text.indexOf(quote);
  if (at < 0) throw new Error(`“${quote}” not in ${src}/${seg}`);
  return { id: `e${++n}`, codeId, sourceKind: "transcript", sourceId: src, segmentId: seg, speaker: s.speaker, charStart: at, charEnd: at + quote.length, quote, coder: "ana", status: "human_reviewed", ...extra };
}
const state = (excerpts: QualExcerpt[], extra: { themes?: QualTheme[]; codes?: QualCode[] } = {}): QualState => ({
  codebook: { version: 1, method: "inductive", relationships: [], themes: [theme("price", "Price and value"), theme("support", "Customer support"), theme("app", "The app", "ai_suggested"), ...(extra.themes ?? [])], codes: [code("c-price", "Price rise", "price"), code("c-support", "Support unreachable", "support"), code("c-app", "App logs out", "app"), ...(extra.codes ?? [])] },
  excerpts,
});
const all = () => [
  ex("i1", "s1", "c-price", "price went up twice"), ex("i1", "s2", "c-support", "Support never answers"),
  ex("i2", "s1", "c-price", "too expensive"), ex("i2", "s2", "c-app", "keeps logging me out"),
  ex("i3", "s1", "c-price", "I do not mind the price", { negativeCase: true }), ex("i3", "s2", "c-support", "Support fixed my problem", { negativeCase: true }),
  ex("i4", "s1", "c-price", "Prices are fine", { negativeCase: true }), ex("i4", "s1", "c-app", "The app is the real issue"),
];

test("standing: established, contested, one interview only, and a model's theme stays not reviewed", () => {
  const b = synthesisBoard(state(all()), segments, sources);
  const by = Object.fromEntries(b.themes.map((t) => [t.themeId, t]));
  assert.equal(b.interviews, 4);
  assert.equal(b.coded, 4);
  /* price: 2 interviews for, 2 with evidence against → contested */
  assert.equal(by.price.standing, "contested");
  assert.deepEqual([by.price.sources, by.price.counter.sources, by.price.counter.excerpts], [2, 2, 2]);
  assert.match(by.price.sentence, /^Raised in 2 of 4 interviews, first in Interview 1 and most recently in Interview 2\. 2 excerpts from 2 interviews run against it\.$/);
  assert.deepEqual(by.price.counter.quotes.map((q) => q.source), ["Interview 3", "Interview 4"]);
  /* support: one for, one against → contested too (half as many against as for) */
  assert.equal(by.support.standing, "contested");
  /* the app: two interviews, but nobody has reviewed it */
  assert.equal(by.app.standing, "not_reviewed");
  assert.equal(by.app.sources, 2);
  assert.match(by.app.sentence, /Suggested by the model and not yet reviewed\.$/);
  assert.equal(b.themes[0].standing, "contested", "what needs attention is first");
  assert.equal(b.note, BOARD_NOTE);
});

test("after each interview: what it added, and a count of quiet interviews that is not called proof", () => {
  const b = synthesisBoard(state(all()), segments, sources);
  assert.deepEqual(b.steps.map((s) => [s.step, s.title, s.newCodes, s.newThemes]), [
    [1, "Interview 1", ["Price rise", "Support unreachable"], ["Price and value", "Customer support"]],
    [2, "Interview 2", ["App logs out"], ["The app"]],
    [3, "Interview 3", [], []],
    [4, "Interview 4", [], []],
  ]);
  assert.equal(b.saturation.quietFor, 2);
  assert.equal(b.saturation.lastNewAt, 2);
  assert.match(b.saturation.sentence, /^No new code in the last 2 interviews \(the last was added in interview 2\)\. A sign of saturation for this group and this guide, not proof of it\.$/);
  assert.equal(b.steps[2].counterEvidence, 2);
  assert.match(b.sinceLast!.sentence, /^Interview 4 added more evidence for The app; counter-evidence on Price and value\.$/);
  /* the order is by date, not by the order given */
  const shuffled = synthesisBoard(state(all()), segments, [sources[3], sources[1], sources[0], sources[2]]);
  assert.deepEqual(shuffled.steps.map((s) => s.title), ["Interview 1", "Interview 2", "Interview 3", "Interview 4"]);
  /* too few to say */
  const two = synthesisBoard(state(all().filter((e) => e.sourceId === "i1" || e.sourceId === "i2")), segments, sources.slice(0, 2));
  assert.match(two.saturation.sentence, /^2 interviews coded: too few to say/);
  assert.match(synthesisBoard(state([]), segments, sources).saturation.sentence, /No interview has been coded yet/);
});

test("it updates with the coding: the next interview changes the standing, and the change is listed", () => {
  const first = all().filter((e) => e.sourceId === "i1" || e.sourceId === "i2");
  const before = synthesisBoard(state(first), segments, sources.slice(0, 2));
  assert.equal(before.themes.find((t) => t.themeId === "price")!.standing, "established", "2 of 2 interviews");
  assert.equal(before.themes.find((t) => t.themeId === "support")!.standing, "single_source");
  const after = synthesisBoard(state(all()), segments, sources);
  assert.notEqual(after.fingerprint, before.fingerprint);
  const changes = boardChanges(before, after);
  assert.ok(changes.includes("2 interviews more coded."));
  assert.ok(changes.includes("Price and value: established → contested."));
  assert.ok(changes.includes("Customer support: one interview only → contested."));
  assert.deepEqual(boardChanges(after, synthesisBoard(state(all()), segments, sources)), []);
  assert.deepEqual(boardChanges(null, after), []);
});

test("open questions: objectives nobody has spoken to, thin and contested themes, uncoded sources, loose codes", () => {
  const st = state([...all().filter((e) => e.sourceId !== "i4"), ex("i2", "s2", "c-loose", "The app")], { codes: [code("c-loose", "Stray remark", null)] });
  const b = synthesisBoard(st, segments, sources, { objectives: ["How do customers judge price and value?", "What would make them switch provider?"] });
  const kinds = b.openQuestions.map((q) => q.kind);
  assert.equal(b.coded, 3);
  const obj = b.openQuestions.filter((q) => q.kind === "objective_uncovered");
  assert.equal(obj.length, 1);
  assert.match(obj[0].text, /No theme yet shares words with the objective “What would make them switch provider\?”/);
  assert.ok(kinds.includes("contested") && kinds.includes("not_reviewed") && kinds.includes("source_uncoded") && kinds.includes("codes_without_theme"), kinds.join());
  assert.match(b.openQuestions.find((q) => q.kind === "source_uncoded")!.text, /1 source not coded yet \(Interview 4\): the board does not include it\./);
  assert.match(b.openQuestions.find((q) => q.kind === "codes_without_theme")!.text, /1 code in use belongs to no theme \(Stray remark\)/);
  /* an evidence-checked judgement, when there is one, replaces the word match */
  const judged = synthesisBoard(st, segments, sources, { objectives: ["How do customers judge price and value?"], judged: [{ objective: "How do customers judge price and value?", status: "partial" }] });
  assert.match(judged.openQuestions.find((q) => q.kind === "objective_uncovered")!.text, /Only one source speaks to/);
  /* a single-source theme asks to be probed or dropped */
  const thin = synthesisBoard(state([ex("i1", "s1", "c-price", "price went up twice"), ex("i2", "s2", "c-app", "keeps logging me out"), ex("i1", "s2", "c-support", "Support never answers"), ex("i2", "s1", "c-support", "what you get")]), segments, sources.slice(0, 2));
  assert.match(thin.openQuestions.find((q) => q.kind === "single_source")!.text, /“Price and value” rests on one interview \(Interview 1\)\. Probe it in the next, or let it go\./);
});

test("rejected excerpts and moderator turns are not evidence; a theme with none says so", () => {
  const b = synthesisBoard(state([ex("i1", "s1", "c-price", "price went up twice", { status: "rejected" }), ex("i1", "s2", "c-support", "Support never answers")]), segments, sources.slice(0, 1));
  const price = b.themes.find((t) => t.themeId === "price")!;
  assert.equal(price.sources, 0);
  assert.equal(price.sentence, "No interview coded so far raises “Price and value”.");
  assert.equal(b.steps[0].excerpts, 1);
});
