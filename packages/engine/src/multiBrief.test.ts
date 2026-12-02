import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { applySurveyActions } from "./surveyActions.js";
import { assembleBrief, citeText, type BriefSource } from "./multiBrief.js";

/* A14 (2026-12-02): a brief read from several inputs together, every line cited. */
const past = SurveyDefinition.parse({
  meta: { id: "w1", code: "W1", title: "Wave 1", version: "1" },
  questions: [
    { id: "s_age", code: "S1", variableName: "AGE", type: "single_select", text: "Which age group are you in?", options: [{ code: "1", label: "18 to 34" }, { code: "2", label: "35 to 54" }, { code: "3", label: "55 or older" }], required: true },
    { id: "s_gen", code: "S2", variableName: "GENDER", type: "single_select", text: "Your gender", options: [{ code: "1", label: "Woman" }, { code: "2", label: "Man" }], required: true },
    { id: "q_nps", code: "Q5", variableName: "NPS", type: "nps", text: "How likely are you to recommend Aurora to a friend?", required: true },
    { id: "q_open", code: "Q6", variableName: "WHY", type: "long_text", text: "Why did you give that score?" },
  ],
  flow: [{ type: "page", id: "p1", questionIds: ["s_age", "s_gen", "q_nps", "q_open"] }, { type: "end", id: "e", status: "complete" }],
});
const briefDoc: BriefSource = { id: "d1", name: "Client brief.docx", kind: "document", text: "Aurora customer study, wave 2. The objective is to understand what drives recommendation among Aurora customers. We need 1,000 completed responses among customers in India, with age and gender quotas. NPS is the key measure. A 12-minute survey, finished in 3 weeks." };
const quest: BriefSource = { id: "q1", name: "Wave 1 questionnaire", kind: "questionnaire", def: past };
const data: BriefSource = { id: "x1", name: "Wave 1 data", kind: "dataset", n: 800, variables: [{ name: "AGE", label: "Age group", categories: [{ code: "1", label: "18 to 34", count: 400 }, { code: "2", label: "35 to 54", count: 300 }, { code: "3", label: "55 or older", count: 100 }] }, { name: "NPS", label: "Recommend" }] };

test("one document: each fact carries the source and the words it was read from", () => {
  const b = assembleBrief([briefDoc]);
  const f = (k: string) => b.facts.find((x) => x.key === k)!;
  assert.equal(f("sampleSize").value, 1000);
  assert.match(f("sampleSize").cites[0].where, /1,000 completed responses/);
  assert.equal(f("sampleSize").cites[0].source, "Client brief.docx");
  assert.match(String(f("objective").value), /^Understand what drives recommendation/);
  assert.deepEqual(f("quotaDimensions").value, ["age", "gender"]);
  assert.equal(f("loiMinutes").value, 12);
  assert.equal(f("timelineDays").value, 21);
  assert.ok((f("methods").value as string[]).includes("nps"));
  assert.equal(b.ready, true);
  assert.equal(b.projectType?.type, "nps_drivers");
  assert.match(citeText(f("sampleSize").cites), /Client brief\.docx \(“/);
  for (const x of b.facts) assert.ok(x.cites.length > 0 && x.cites.every((c) => c.where.length > 0), x.key);
});

test("together: the past questionnaire's questions are offered for the quotas and the method, the past data's composition as targets — each cited, none applied", () => {
  const b = assembleBrief([briefDoc, quest, data]);
  assert.deepEqual(b.reuse.map((r) => `${r.for}:${r.questionCode}`), ["the age quota:S1", "the gender quota:S2", "nps:Q5"]);
  assert.equal(b.reuse[2].cites[0].source, "Wave 1 questionnaire");
  assert.match(b.reuse[2].cites[0].where, /^Q5: “How likely/);
  assert.equal(b.quotaOffers.length, 1, "gender has no variable in the data: nothing is offered for it");
  const age = b.quotaOffers[0];
  assert.deepEqual([age.dimension, age.variable, age.n], ["age", "AGE", 800]);
  assert.deepEqual(age.shares.map((s) => s.share), [50, 37.5, 12.5]);
  assert.match(age.caution, /ACHIEVED, not the population/);
  assert.equal(age.cites[0].source, "Wave 1 data");
  /* the actions record the design only; no quota is created from the offer */
  assert.deepEqual(b.actions.map((a) => a.op), ["set_research"]);
  const r = applySurveyActions(past, b.actions);
  assert.deepEqual(r.errors, []);
  assert.equal(r.def.research?.sampleSize, 1000);
  assert.deepEqual(r.def.research?.sources, ["Client brief.docx"]);
  assert.ok(!(r.def.quotas ?? []).length);
});

test("two sources that disagree are a conflict with both citations, and that fact is not recorded; lists from several documents add up", () => {
  const email: BriefSource = { id: "d2", name: "Email from the client", kind: "document", text: "Following up on the Aurora study: we now need 800 completes among customers in India and Germany, with region quotas too. A survey of 12 minutes." };
  const b = assembleBrief([briefDoc, email]);
  const c = b.conflicts.find((x) => x.key === "sampleSize")!;
  assert.deepEqual(c.values.map((v) => v.value), [1000, 800]);
  assert.deepEqual(c.values.map((v) => v.cites[0].source), ["Client brief.docx", "Email from the client"]);
  assert.match(c.ask, /say which holds/);
  assert.equal(b.ready, false);
  assert.equal((b.actions[0] as { sampleSize?: number }).sampleSize, undefined, "a disputed fact is not recorded");
  assert.deepEqual(b.facts.find((f) => f.key === "markets")!.value, ["India", "Germany"]);
  assert.deepEqual(b.facts.find((f) => f.key === "quotaDimensions")!.value, ["age", "gender", "region"]);
  assert.equal(b.facts.find((f) => f.key === "loiMinutes")!.cites.length, 2, "agreeing sources are one fact with both citations");
});

test("what no source states is a gap; stimuli become the concepts and point to a concept test", () => {
  const stim = (i: number, label: string): BriefSource => ({ id: `s${i}`, name: `${label}.png`, kind: "stimulus", label, mediaType: "image", url: `https://example.com/${i}.png` });
  const b = assembleBrief([stim(1, "Oat latte"), stim(2, "Cold brew"), stim(3, "Chai")]);
  assert.deepEqual(b.gaps.map((g) => g.key), ["objective", "population", "sampleSize"]);
  assert.equal(b.ready, false);
  assert.deepEqual(b.concepts.map((c) => c.label), ["Oat latte", "Cold brew", "Chai"]);
  assert.equal(b.concepts[0].cites[0].source, "Oat latte.png");
  assert.equal(b.projectType?.type, "concept_test");
  assert.deepEqual(b.actions, []);
  assert.equal(assembleBrief([]).sources.length, 0);
});
