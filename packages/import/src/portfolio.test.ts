import { test } from "node:test";
import assert from "node:assert/strict";
import { assessFile, planPortfolio, PORTFOLIO_RATES, type PortfolioEntry } from "./portfolio.js";
import { qsfFixture, DECIPHER_FIXTURE } from "./fixtures.js";

/* I8 — a folder of surveys assessed with the importer itself, then planned as a whole. */
const enc = (v: unknown) => new TextEncoder().encode(typeof v === "string" ? v : JSON.stringify(v));
const entry = (fileName: string, texts: string[], over: Partial<PortfolioEntry> = {}): PortfolioEntry => ({
  fileName, sizeBytes: 100, fingerprint: fileName, label: "QSF", platform: "qualtrics", format: "qsf", title: null, tier: "ready", why: "All came across.",
  questions: texts.length, logicRules: 0, customLogic: 0, quotas: 0, loops: 0, confidence: { confirmed: texts.length }, reviewItems: 0, highRisks: 0, deployable: true, minutes: 30 + texts.length,
  texts: texts.map((t) => ({ k: t, t })), ...over,
});
const Q = (n: number, prefix = "question") => Array.from({ length: n }, (_, i) => `${prefix} number ${i + 1} about something`);

test("a real export is assessed with the importer's own counts, and nothing is kept", async () => {
  const e = await assessFile(enc(qsfFixture()), "brand.qsf");
  assert.equal(e.platform, "qualtrics");
  assert.ok(e.questions > 0);
  assert.ok(["ready", "review", "rebuild"].includes(e.tier), e.tier);
  assert.ok(Object.values(e.confidence).reduce((a, b) => a + b, 0) >= e.questions, "every question is in a confidence class");
  assert.ok(e.minutes >= PORTFOLIO_RATES.perSurvey);
  assert.ok(e.texts.length > 0 && e.texts.every((t) => t.t.length <= 90));
  const x = await assessFile(enc(DECIPHER_FIXTURE), "screener.xml");
  assert.equal(x.platform, "decipher");
  assert.notEqual(x.fingerprint, e.fingerprint);
});

test("a file that is not a questionnaire is unreadable, with the reason, and costs nothing", async () => {
  const e = await assessFile(new Uint8Array([1, 2, 3, 4, 250, 251, 252]), "logo.bin");
  assert.equal(e.tier, "unreadable");
  assert.equal(e.minutes, 0);
  assert.ok(e.why.length > 10);
});

test("the same bytes twice are one survey; the copy is set aside", () => {
  const a = entry("a.qsf", Q(10)), copy = { ...entry("a (1).qsf", Q(10)), fingerprint: "a.qsf" };
  const p = planPortfolio([a, copy]);
  assert.deepEqual(p.duplicates, [{ keep: "a.qsf", same: ["a (1).qsf"] }]);
  assert.equal(p.questions, 10);
  assert.match(p.sentence, /1 survey with 10 questions \(1 duplicate file set aside\)/);
});

test("files sharing most of their questions are a family; the others are imported after the first", () => {
  const w1 = entry("tracker-w1.qsf", Q(20)), w2 = entry("tracker-w2.qsf", [...Q(18), "a new question this wave about ads", "another new one about price"]);
  const other = entry("one-off.qsf", Q(12, "unrelated"));
  const p = planPortfolio([w1, w2, other]);
  assert.equal(p.families.length, 1);
  assert.deepEqual(p.families[0]!.files, ["tracker-w1.qsf", "tracker-w2.qsf"]);
  assert.ok(p.families[0]!.overlap >= 60);
  const second = p.steps.filter((x) => x.family).at(-1)!;
  assert.match(second.action, /after the first of its family, then run tracker continuity/);
  assert.equal(p.steps.find((x) => x.fileName === "one-off.qsf")!.family, null);
});

test("a question asked in three unrelated surveys is listed once, and a family counts as one survey", () => {
  const shared = "which of these best describes your household income before tax";
  const p = planPortfolio([entry("a.qsf", [...Q(8, "alpha"), shared]), entry("b.qsf", [...Q(8, "beta"), shared]), entry("c.qsf", [...Q(8, "gamma"), shared])]);
  assert.deepEqual(p.recurring, [{ text: shared, surveys: 3 }]);
  const fam = planPortfolio([entry("w1.qsf", [...Q(8), shared]), entry("w2.qsf", [...Q(8), shared]), entry("c.qsf", [...Q(8, "gamma"), shared])]);
  assert.deepEqual(fam.recurring, [], "two waves and one other survey are two units, not three");
});

test("the order is ready first, then review, then rebuild, with the hours added up", () => {
  const p = planPortfolio([
    entry("hard.qsf", Q(5, "h"), { tier: "rebuild", why: "Most has no equivalent.", minutes: 300 }),
    entry("mid.qsf", Q(5, "m"), { tier: "review", why: "It imports, with 2 questions to check.", minutes: 60 }),
    entry("easy.qsf", Q(5, "e"), { minutes: 30 }),
    entry("junk.bin", [], { tier: "unreadable", why: "Not a questionnaire.", minutes: 0, questions: 0 }),
  ]);
  assert.deepEqual(p.steps.map((x) => x.fileName), ["easy.qsf", "mid.qsf", "hard.qsf", "junk.bin"]);
  assert.deepEqual(p.byTier, { ready: 1, review: 1, rebuild: 1, unreadable: 1 });
  assert.equal(p.hours, 6.5);
  assert.match(p.sentence, /1 ready to import, 1 to import and review, 1 to rebuild, 1 unreadable\. About 6\.5 hours/);
  assert.equal(planPortfolio([]).sentence, "No files.");
});
