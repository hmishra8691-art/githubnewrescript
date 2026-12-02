import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { buildDataset } from "../dataset.js";
import { def as base, synthRows } from "../analyses/fixture.js";
import { withCodedVariables } from "../codedVariables.js";
import { draftSegmentGuide, mergeCodedVariables, participantLinks, outcomeCandidates, proposeSegments, recontactVariable, segmentCases, segmentMembers, themesToCases } from "./quantToQual.js";
import { QualStudy } from "@rescript/schema";
import type { QualExcerpt, QualSegment, QualState } from "./types.js";

/* the synthetic study (women more satisfied than men), with a recontact question: every third person says yes */
const def = SurveyDefinition.parse({ ...structuredClone(base), questions: [...structuredClone(base.questions), { id: "q_recontact", code: "Q20", variableName: "RECONTACT", type: "single_select", text: "May we contact you again for a follow-up interview?", options: [{ code: 1, label: "Yes" }, { code: 2, label: "No" }] }] });
const rows = synthRows(400).map((r, i) => ({ ...r, answers: { ...(r.answers as Record<string, unknown>), q_recontact: i % 3 === 0 ? 1 : 2 } }));
const ds = buildDataset(def, rows as never, { spec: { environment: "LIVE", dataset: "all" } });
const bare = buildDataset(base, synthRows(400), { spec: { environment: "LIVE", dataset: "all" } });

test("the outcome is a rating the survey asked: NPS first, then scales", () => {
  const c = outcomeCandidates(ds).map((v) => v.name);
  assert.equal(c[0], "NPS");
  assert.ok(c.includes("SAT"));
  assert.ok(!c.includes("GENDER") && !c.includes("AGE") && !c.some((n) => n.startsWith("_")));
});

test("segments are found in the data, each with its numbers; a group that is too small is not proposed", () => {
  const p = proposeSegments(ds, { outcome: "SAT" });
  assert.equal(p.outcome!.name, "SAT");
  assert.deepEqual(p.outcome!.scale, [1, 5]);
  const by = Object.fromEntries(p.segments.map((s) => [s.kind, s]));
  /* every count is the count of cases the rule selects */
  for (const s of p.segments) { assert.equal(segmentCases(ds, s).length, s.n, s.label); assert.ok(s.numbers.every((x) => s.why.includes(String(x))), s.why); }
  assert.match(by.low.why, /^\d+ of 400 \(\d+%\) answered 2 or lower on a 1 to 5 scale; the average is \d(\.\d)?\./);
  assert.equal(by.low.rules[0].words, "Overall satisfaction is 2 or lower");
  /* the planted effect: men score lower, and the gap holds up */
  assert.equal(by.lowest_group.label, "Gender: Male");
  assert.match(by.lowest_group.why, /^Male average \d\.\d on Overall satisfaction against \d\.\d for everyone else \(Welch's t, p < 0\.001; n = \d+\)/);
  assert.match(by.mixed_signals.label, /^High on Overall satisfaction, low on /);
  /* nothing is proposed from too few answers */
  const few = proposeSegments({ ...ds, cases: ds.cases.slice(0, 5) }, { outcome: "SAT" });
  assert.deepEqual(few.segments, []);
  assert.match(few.notes[0], /has 5 answers: too few to pick a group from/);
  const strict = proposeSegments(ds, { outcome: "SAT", minN: 390 });
  assert.equal(strict.segments.length, 0);
  assert.ok(strict.notes.some((n) => /under the 390 needed to recruit from/.test(n)));
});

test("only people who said yes to being contacted again can be invited; without that question, nobody", () => {
  const seg = proposeSegments(ds, { outcome: "SAT" }).segments.find((s) => s.kind === "low")!;
  assert.deepEqual(recontactVariable(ds), { name: "RECONTACT", label: "May we contact you again for a follow-up interview?", yes: ["1"] });
  const m = segmentMembers(ds, seg);
  assert.equal(m.cases.length, seg.n);
  assert.ok(m.invitable.length > 0 && m.invitable.length < m.cases.length);
  for (const id of m.invitable) assert.equal(String(ds.cases.find((c) => c.id === id)!.vars.RECONTACT), "1");
  assert.match(m.sentence, /^\d+ of the \d+ people in this group said yes to “May we contact you again for a follow-up interview\?” and can be invited\.$/);
  const none = segmentMembers(bare, proposeSegments(bare, { outcome: "SAT" }).segments.find((s) => s.kind === "low")!);
  assert.deepEqual(none.invitable, []);
  assert.equal(none.consent, null);
  assert.match(none.sentence, /none can be invited: the survey has no question asking permission to be contacted again/);
});

test("the guide is a valid draft for the segment, says where it came from, and never reads the score back", () => {
  const seg = proposeSegments(ds, { outcome: "SAT" }).segments.find((s) => s.kind === "low")!;
  const g = draftSegmentGuide(seg, { outcomeLabel: "Overall satisfaction", related: ["Quality", "Value"], minutes: 45 });
  const parsed = QualStudy.safeParse(g);
  assert.ok(parsed.success, parsed.success ? "" : JSON.stringify(parsed.error.issues.slice(0, 3)));
  assert.equal(g.kind, "interview");
  assert.equal(g.durationMinutes, 45);
  assert.match(g.protocol!, /^A first draft, written from the survey's results for the group “Low on Overall satisfaction”/);
  assert.deepEqual(g.screening.map((s) => s.criterion), ["In the survey: Overall satisfaction is 2 or lower"]);
  assert.deepEqual(g.sections.map((s) => s.kind), ["opening", "warm_up", "main", "main", "main", "closing"]);
  assert.ok(g.sections.some((s) => s.questions.some((q) => /How does quality come into it for you\?/.test(q.text))));
  const asked = g.sections.flatMap((s) => s.questions.map((q) => q.text)).join(" ");
  assert.ok(!/\d/.test(asked), "no survey number is put to the participant");
  assert.equal(g.sections.reduce((a, s) => a + (s.minutes ?? 0), 0), 45, "the sections add up to the length");
});

test("themes come back to the cases as 0/1 columns for the interviewed, missing for everyone else", () => {
  const [a, b, c] = ds.cases;
  const seg = (src: string, id: string, speaker: string, text: string): QualSegment => ({ id, sourceKind: "transcript", sourceId: src, index: 1, speaker, role: "participant", text });
  const segments = [seg("t1", "s1", "P1", "The price went up twice."), seg("t2", "s1", "P2", "Support never answers."), seg("t2", "s2", "P3", "It is too expensive."), seg("t3", "s1", "P9", "Nobody linked me.")];
  const ex = (id: string, codeId: string, src: string, segId: string, speaker: string, quote: string, extra: Partial<QualExcerpt> = {}): QualExcerpt => ({ id, codeId, sourceKind: "transcript", sourceId: src, segmentId: segId, speaker, charStart: 0, charEnd: quote.length, quote, coder: "ana", status: "human_reviewed", ...extra });
  const state: QualState = {
    codebook: { version: 1, method: "inductive", relationships: [],
      themes: [{ id: "th1", name: "Price & value", status: "human_reviewed" }, { id: "th2", name: "Support", status: "human_reviewed" }, { id: "th3", name: "Model's idea", status: "ai_suggested" }],
      codes: [{ id: "c1", name: "Price", definition: "", themeId: "th1", status: "human_reviewed", origin: "inductive" }, { id: "c2", name: "Support", definition: "", themeId: "th2", status: "human_reviewed", origin: "inductive" }, { id: "c3", name: "Idea", definition: "", themeId: "th3", status: "ai_suggested", origin: "inductive" }] },
    excerpts: [ex("e1", "c1", "t1", "s1", "P1", "The price went up twice."), ex("e2", "c2", "t2", "s1", "P2", "Support never answers."), ex("e3", "c1", "t2", "s2", "P3", "It is too expensive."), ex("e4", "c3", "t1", "s1", "P1", "The price"), ex("e5", "c1", "t3", "s1", "P9", "Nobody linked me.")],
  };
  const j = themesToCases(state, segments, [{ sourceId: "t1", caseId: a.id }, { sourceId: "t2", speaker: "P2", caseId: b.id }, { sourceId: "t2", speaker: "P3", caseId: c.id }]);
  assert.deepEqual(j.variables.map((v) => v.name), ["QUAL_INTERVIEWED", "QUAL_PRICE_VALUE", "QUAL_SUPPORT"], "the unreviewed theme gives no column");
  assert.deepEqual(j.values.get(a.id), { QUAL_INTERVIEWED: 1, QUAL_PRICE_VALUE: 1, QUAL_SUPPORT: 0 });
  assert.deepEqual(j.values.get(b.id), { QUAL_INTERVIEWED: 1, QUAL_PRICE_VALUE: 0, QUAL_SUPPORT: 1 }, "a group's speakers are kept apart");
  assert.deepEqual(j.values.get(c.id), { QUAL_INTERVIEWED: 1, QUAL_PRICE_VALUE: 1, QUAL_SUPPORT: 0 });
  assert.equal(j.linked, 3);
  assert.deepEqual(j.unlinkedSources, ["t3"]);
  const joined = withCodedVariables(ds, j);
  assert.equal(joined.cases.find((x) => x.id === a.id)!.vars.QUAL_PRICE_VALUE, 1);
  assert.equal(joined.cases[10].vars.QUAL_PRICE_VALUE, null, "not interviewed is missing, never 0");
  assert.equal(joined.byName.get("QUAL_SUPPORT")!.label, "Raised in their interview: Support");
  /* with no links there are no columns at all */
  assert.deepEqual(themesToCases(state, segments, []).variables, []);
  /* merged with the coded open-ended answers */
  const other = { variables: [{ name: "Q11_CODED", label: "x", role: "categorical" as const, derived: true, hidden: false }], values: new Map([[a.id, { Q11_CODED: 1 }]]), questions: [] };
  const merged = mergeCodedVariables(other, j)!;
  assert.deepEqual(merged.variables.map((v) => v.name), ["Q11_CODED", "QUAL_INTERVIEWED", "QUAL_PRICE_VALUE", "QUAL_SUPPORT"]);
  assert.deepEqual(merged.values.get(a.id), { Q11_CODED: 1, QUAL_INTERVIEWED: 1, QUAL_PRICE_VALUE: 1, QUAL_SUPPORT: 0 });
  assert.equal(mergeCodedVariables(null, themesToCases(state, segments, [])), null);
});

test("a voice is linked to a case by its label, a lone voice to the lone participant, and nothing else is guessed", () => {
  const caseOf = (code: string) => ({ LIVE_1: "r1", LIVE_2: "r2" } as Record<string, string>)[code];
  assert.deepEqual(participantLinks("t1", [{ label: "Anna", caseCode: "LIVE_1" }, { label: "Ben" }, { label: "Cho", caseCode: "LIVE_2" }], ["anna", "Ben", "Cho "], caseOf), [{ sourceId: "t1", speaker: "anna", caseId: "r1" }, { sourceId: "t1", speaker: "Cho ", caseId: "r2" }]);
  assert.deepEqual(participantLinks("t2", [{ label: "P1", caseCode: "LIVE_1" }], ["Respondent"], caseOf), [{ sourceId: "t2", caseId: "r1" }], "one participant, one voice");
  assert.deepEqual(participantLinks("t3", [{ label: "P1", caseCode: "LIVE_1" }, { label: "P2", caseCode: "LIVE_2" }], ["Speaker 1", "Speaker 2"], caseOf), [], "two voices that match no label are not guessed");
  assert.deepEqual(participantLinks("t4", [{ label: "P1", caseCode: "NOPE" }], ["P1"], caseOf), [], "a code no response has links nothing");
});
